// A fresh workload for the schedule proposed after the rotations experiment.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual as equal } from 'node:util';
import { compact, estimateTokens, isRecord } from '../../../src/harness/compaction.mjs';
import { assignments, score } from '../../trials/paired.mjs';

const plan = JSON.parse(readFileSync(new URL('trials/irregular/plan.json', import.meta.url)));
const { jobs, planHash } = assignments(plan);
const task = { role: 'user', content: 'Update the importer. Preserve user requirements.' };
const text = text => ({ type:'text', text });
const recordEdit = fn => history => history.map(m => isRecord(m) ?
  { ...m, content:[m.content[0], ...fn(m.content.slice(1,-1)), m.content.at(-1)] } : m);
const raw = m => m.role === 'user' && !isRecord(m);
const clean = { current: h => h, serialized: h => JSON.parse(JSON.stringify(h)) };
const faults = {
  'forget-head': recordEdit(blocks => blocks.slice(1)),
  'repeat-head': recordEdit(blocks => [blocks[0], ...blocks]),
  'strip-last': recordEdit(blocks => blocks.slice(0,-4)),
  'merge-blocks': recordEdit(blocks => [text(blocks.map(b => b.text).join(' '))]),
  'trim-wide': recordEdit(blocks => blocks.filter(b => !b.text.includes('∑'))),
  'reverse-raw': history => {
    const body = history.slice(1).filter(raw);
    return history.map((m,i) => i && raw(m) ? body.pop() : m);
  },
  'drop-long': h => h.length > 40 ? h.slice(0,1).concat(h.slice(5)) : h,
  'drop-first-array': h => h.filter((m,i) => !(i === 1 && raw(m) && Array.isArray(m.content))),
  'drop-list': h => h.filter(m => !raw(m) || !Array.isArray(m.content)),
  'drop-plain': h => h.filter((m,i) => !i || !raw(m) || Array.isArray(m.content) || !m.content.startsWith('[operator]')),
};
const candidates = { ...clean, ...faults };
assert.deepEqual(Object.keys(candidates), plan.tasks);

function history(seed) {
  let state = seed;
  const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  return Array.from({ length:12 }, (_, i) => {
    const role = random() < 0.3 ? 'modulator second-look' : 'operator';
    const rule = '[' + role + '] Preserve ' + (random() < 0.35 ? '∑' : 'sum') + ' field ' + i;
    const content = random() < 0.55 ? rule : [text(rule)];
    return { rule, messages: [
      { role:'user', content }, { role:'assistant', content:[text('Inspecting field ' + i)] },
      { role:'user', content:'Check the import.' },
      { role:'assistant', content:[text('Output ' + 'x'.repeat(1300 + Math.floor(800 * random())))] },
    ] };
  });
}

function run({arm, task:name, repeat}) {
  const steps = history(plan.seed + repeat * 7919);
  let input, expected, failed = false, tokens = 0;
  for (const [i, step] of steps.entries()) {
    if (arm === 'prefix' || i === 11) {
      input = [task, ...steps.slice(0,i).flatMap(s => s.messages)];
      expected = steps.slice(0,i).map(s => s.rule);
    } else if (i < 2) {
      input = [task];
      expected = [];
    }
    input = input.concat(step.messages);
    expected.push(step.rule);
    tokens += estimateTokens(input);
    const output = compact(candidates[name](structuredClone(input)), {window:4000});
    assert.ok(output);
    const actual = output.messages.slice(1).filter(m => m.role === 'user')
      .flatMap(m => typeof m.content === 'string' ? [m.content] : m.content.map(b => b.text))
      .filter(t => /^\[(operator|modulator second-look)\]/.test(t));
    if (!equal(task,output.messages[0]) || !equal(actual,expected)) failed = true;
    input = output.messages;
  }
  return { tokens, failed };
}

const results = jobs.map(job => {
  const { failed, tokens } = run(job);
  return { ...job, tokens, failed, mark: failed === Object.hasOwn(faults,job.task) ? 'P' : 'F', usd:0 };
});
const card = score(plan, { planHash, outcomes:results, date:new Date().toISOString().slice(0,10) });
const diagnostics = Object.keys(plan.arms).map(arm => {
  const rows = results.filter(r => r.arm === arm);
  return { arm,
    detections: Object.fromEntries(plan.tasks.map(name => [name, rows.filter(r => r.task === name && r.failed).length])),
    losses: rows.filter(r => !r.failed && results.some(s => s.arm === 'prefix' && s.task === r.task &&
      s.repeat === r.repeat && s.failed)).length,
    meanInput: rows.filter(r => r.task === 'current').reduce((s,r) => s+r.tokens,0)/plan.repeats };
});
console.log(JSON.stringify({ card, diagnostics },null,2));
