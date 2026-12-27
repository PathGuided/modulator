import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { compactOutput } from '../../../src/transforms/compact-output.mjs';
import { grade } from './grade.mjs';
import { preview } from './preview.mjs';
import { project, tasks } from './projects.mjs';

const read = key => JSON.parse(readFileSync(new URL('./trials/node-tap/' + key + '.json', import.meta.url)));
const plan = read('plan');
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '1cd0deca1d73d6e09bbd94adf440a6a5b882c404991c468234a851e7467141da');
assert.deepEqual(plan.tasks, Object.keys(tasks));
const locations = text => new Set([...text.matchAll(/\/((?:[A-E]|orders\.test)\.mjs:\d+:\d+)\)/g)].map(m => m[1]));
const observations = new Map();
const detail = {};
const outcomes = jobs.map(job => {
  const { arm, task } = job;
  if (!observations.has(task)) {
    const raw = project(task, tasks[task], 'ABCE');
    const lines = raw.text.split('\n').length;
    const bytes = Buffer.byteLength(raw.text);
    assert.ok((lines >= 121 || bytes >= 8193) && lines < 300 && bytes < 16384, task);
    assert.equal(grade(raw.text, raw.expected).mark, 'P', task);
    observations.set(task, raw);
  }
  const { text, expected } = observations.get(task);
  const output = preview(text, arm);
  assert.ok(output.trimEnd().split('\n').length <= 120 && Buffer.byteLength(output) <= 8192);
  const { mark, wrong, missing, absent } = grade(output, expected);
  const stock = locations(preview(text, 'stock'));
  assert.ok(stock.size > 0, task);
  const retained = locations(output);
  const lost = [...stock].filter(location => !retained.has(location)).length;
  const totals = detail[arm] ??= { wrong: 0, missingNames: 0, missingPairs: 0, lostLocations: 0 };
  totals.wrong += Number(wrong);
  totals.missingNames += missing;
  totals.missingPairs += absent;
  totals.lostLocations += lost;
  return { ...job, mark, usd: 0 };
});
const result = { ...score(plan, { planHash, date: '2026-12-27', outcomes }), detail };
const marks = Object.fromEntries(result.scores.map(row => [row.arm, row.marks]));
const count = arm => [...marks[arm]].filter(m => m === 'P').length;
const losses = [...marks.stock].some((m, i) => m === 'P' && marks.pairs[i] !== 'P');
const eligible = count('pairs') >= count('stock') + 2 && count('pairs') > count('frames') &&
  !losses && !detail.pairs.missingNames && !detail.pairs.lostLocations;
const decision = detail.pairs.wrong ? 'retire' : eligible ? 'advance' : 'hold';
if (process.argv.includes('--report')) {
  console.log(JSON.stringify(result, null, 2));
  console.error(decision);
} else {
  const stored = read('result');
  summarize(plan, stored);
  const { byModel, finding, next, ...saved } = stored;
  assert.deepEqual(result, saved);
  assert.equal(byModel[plan.models[0]].decision, decision);
  console.log({ marks, detail, decision });
  // Post hoc only. Would filling the head and tail with as much text as
  // the candidate actually used recover the same evidence?
  let windows = '';
  const addedBytes = [];
  for (const task of plan.tasks) {
    const { text, expected } = observations.get(task);
    const candidate = preview(text, 'pairs');
    const max_bytes = Buffer.byteLength(candidate);
    const max_lines = candidate.split('\n').length;
    const expanded = compactOutput({ text, is_error: true, exit_code: 1 }, {
      max_lines, max_bytes, head_lines: max_lines, tail_lines: max_lines,
    }).text;
    assert.ok(Buffer.byteLength(expanded) <= max_bytes && expanded.split('\n').length <= max_lines);
    windows += grade(expanded, expected).mark;
    addedBytes.push(max_bytes - Buffer.byteLength(preview(text, 'stock')));
  }
  console.log('Post hoc, expanded windows at excerpt limits', { windows, addedBytes });
}
