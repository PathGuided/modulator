import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { compact, estimateTokens, isRecord } from '../../../src/harness/compaction.mjs';
import { assignments, score } from '../../trials/paired.mjs';

const task = { role: 'user', content: 'Keep the public API unchanged.' };
const text = value => ({ type: 'text', text: value });
const steps = Array.from({ length: 12 }, (_, i) => {
  const tag = ['operator', 'modulator second-look', 'operator'][i % 3];
  const decision = '[' + tag + '] Preserve module ' + (i + 1) + '.';
  const content = i % 2 === 0 ? decision : [text(decision)];
  return { decision, messages: [
    { role: 'user', content },
    { role: 'assistant', content: [text('Review module ' + (i + 1))] },
    { role: 'user', content: 'Check compatibility.' },
    { role: 'assistant', content: [text('Progress ' + 'x'.repeat(1250 + i))] },
  ] };
});

// An input adapter can lose or reorder messages before compact sees them.
// A record begins and ends with harness metadata. Interior blocks are steps.
function changeRecord(messages, change) {
  const record = messages.find(isRecord);
  if (record) {
    const blocks = record.content;
    record.content = [blocks[0], ...change(blocks.slice(1, -1)), blocks.at(-1)];
  }
  return messages;
}

const decision = m => m.role === 'user' && !isRecord(m) &&
  typeof m.content === 'string' && m.content.startsWith('[');
const clean = {
  current: messages => messages,
  'round-trip': messages => JSON.parse(JSON.stringify(messages)),
};
const faults = {
  'omit-prior': messages => messages.filter(m => !isRecord(m)),
  'flatten-prior': messages => messages.map(m => isRecord(m)
    ? { role: 'user', content: m.content.map(b => b.text).join('\n') } : m),
  'clip-prior': messages => changeRecord(messages, blocks => blocks.slice(-16)),
  'unique-prefix': messages => changeRecord(messages, blocks =>
    [...new Map(blocks.map(b => [b.text.split(']')[0], b])).values()]),
  'skip-review': messages => messages.filter(m => !decision(m) || !m.content.startsWith('[modulator second-look]')),
  'skip-array': messages => messages.filter(m => m.role !== 'user' || !Array.isArray(m.content) || isRecord(m)),
  'skip-operator': messages => messages.filter(m => !decision(m) || !m.content.startsWith('[operator]')),
  'clip-raw': messages => [messages[0], ...messages.slice(1).slice(-24)],
  'reverse-raw': messages => {
    const direct = messages.filter(decision);
    return messages.map(m => decision(m) ? direct.pop() : m);
  },
  'skip-first-array': messages => messages.filter((m, i) => i !== 1 || !Array.isArray(m.content) || isRecord(m)),
};

function retained(messages, expected) {
  const actual = messages.slice(1).flatMap(m => {
    if (m.role !== 'user') return [];
    const blocks = typeof m.content === 'string' ? [text(m.content)] : m.content;
    return blocks.map(b => b.text).filter(s => /^\[(operator|modulator second-look)\]/.test(s));
  });
  return isDeepStrictEqual(messages[0], task) && isDeepStrictEqual(actual, expected);
}

function exercise(adapter, arm) {
  let history, expected, first = null, tokens = 0;
  for (const [i, step] of steps.entries()) {
    if (!i || arm === 'fresh' || (arm === 'blocks' && i % 4 === 0)) {
      history = [task];
      expected = [];
    }
    history = history.concat(step.messages);
    expected.push(step.decision);
    tokens += estimateTokens(history);
    const output = compact(adapter(structuredClone(history)), { window: 4000 });
    assert.ok(output, 'expected a compaction');
    if (!retained(output.messages, expected)) first ??= i + 1;
    if (arm !== 'prefix') history = output.messages;
  }
  return { first, tokens };
}

const plan = JSON.parse(readFileSync(new URL('trials/restarts/plan.json', import.meta.url)));
const candidates = { ...clean, ...faults };
assert.deepEqual(Object.keys(candidates), plan.tasks);
const { jobs, planHash } = assignments(plan);
const outcomes = jobs.map(job => {
  const { first, tokens } = exercise(candidates[job.task], job.arm);
  const broken = Object.hasOwn(faults, job.task);
  return { ...job, first, tokens, mark: (first !== null) === broken ? 'P' : 'F', usd: 0 };
});
for (const task of plan.tasks) {
  const someFailure = outcomes.some(o => o.task === task && o.first !== null);
  assert.equal(someFailure, Object.hasOwn(faults, task), task);
}
const card = score(plan, { planHash, outcomes, date: new Date().toISOString().slice(0, 10) });
const diagnostics = card.scores.map(({ arm }) => {
  const rows = outcomes.filter(o => o.arm === arm);
  return {
    arm, tokens: rows.find(o => o.task === 'current').tokens,
    first: Object.fromEntries(rows.filter(o => Object.hasOwn(faults, o.task)).map(o => [o.task, o.first])),
  };
});
console.log(JSON.stringify({ card, diagnostics }, null, 2));
