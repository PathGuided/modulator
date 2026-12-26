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

const extra = {
  'oldest-review': messages => changeRecord(messages, blocks => {
    const index = blocks.findIndex(b => b.text.startsWith('[modulator second-look]'));
    return blocks.filter((_, i) => i !== index);
  }),
  'clip-longer': messages => changeRecord(messages, blocks => blocks.slice(-24)),
  'reverse-record': messages => changeRecord(messages, blocks => blocks.reverse()),
  'drop-late-raw': messages => [messages[0], ...messages.slice(1).slice(-40)],
};

function exercise(adapter, arm, offset) {
  const sequence = steps.slice(offset).concat(steps.slice(0, offset));
  let history, expected, first = null, tokens = 0;
  for (const [i, step] of sequence.entries()) {
    if ((arm === 'mixed' && (i === 8 || i === 9)) || (arm === 'sensitivity' && i === 11)) {
      const prior = sequence.slice(0, i);
      history = [task, ...prior.flatMap(s => s.messages)];
      expected = prior.map(s => s.decision);
    }
    if (!i || arm === 'fresh' || (arm === 'sensitivity' && i === 1) ||
         (arm === 'mixed' && i >= 10) || (arm === 'blocks' && i % 4 === 0)) {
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

const sensitivity = process.argv.includes('--sensitivity');
const mixed = sensitivity || process.argv.includes('--mixed');
const trial = mixed ? 'mixed' : 'restarts';
const plan = JSON.parse(readFileSync(new URL('trials/' + trial + '/plan.json', import.meta.url)));
if (mixed) Object.assign(faults, extra);
const candidates = { ...clean, ...faults };
assert.deepEqual(Object.keys(candidates), plan.tasks);
const { jobs, planHash } = assignments(plan);
const outcomes = jobs.map(job => {
  const { first, tokens } = exercise(candidates[job.task], job.arm, job.repeat - 1);
  const broken = Object.hasOwn(faults, job.task);
  return { ...job, first, tokens, mark: (first !== null) === broken ? 'P' : 'F', usd: 0 };
});
for (const task of plan.tasks) {
  const someFailure = outcomes.some(o => o.task === task && o.first !== null);
  assert.equal(someFailure, Object.hasOwn(faults, task), task);
}
const card = score(plan, { planHash, outcomes, date: new Date().toISOString().slice(0, 10) });
// Keep post hoc checks outside the registered assignments and scorecard.
const arms = card.scores.map(row => row.arm);
if (sensitivity) {
  arms.push('sensitivity');
  for (const { task, repeat } of jobs.filter(job => job.arm === 'prefix')) {
    const result = exercise(candidates[task], 'sensitivity', repeat - 1);
    outcomes.push({ task, repeat, arm: 'sensitivity', ...result });
  }
}
const diagnostics = arms.map(arm => {
  const rows = outcomes.filter(o => o.arm === arm);
  if (mixed) {
    const counts = Object.keys(faults).map(name => [name, rows.filter(o => o.task === name && o.first !== null).length]);
    const baseline = outcomes.filter(o => o.arm === 'prefix');
    return {
      arm, detections: Object.fromEntries(counts),
      falseAlarms: rows.filter(o => Object.hasOwn(clean, o.task) && o.first !== null).length,
      losses: baseline.filter(b => b.first !== null && rows.some(o => o.repeat === b.repeat && o.task === b.task && o.first === null)).length,
      tokens: rows.filter(o => o.task === 'current').sort((a, b) => a.repeat - b.repeat).map(o => o.tokens),
    };
  }
  return {
    arm, tokens: rows.find(o => o.task === 'current').tokens,
    first: Object.fromEntries(rows.filter(o => Object.hasOwn(faults, o.task)).map(o => [o.task, o.first])),
  };
});
console.log(JSON.stringify({ card, diagnostics }, null, 2));
