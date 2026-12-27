import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { arms } from './cone.mjs';
import { grade, replay } from './replay.mjs';
import cases from './cases.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/replay/' + name + '.json', import.meta.url)));
const plan = read('plan');
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '4cf4b2651e68464a7268715ed1cc7d7cdf4ceb38be3755172fd4abd937006717');
assert.deepEqual(plan.tasks, cases.map(spec => spec.id));
assert.deepEqual(arms, Object.keys(plan.arms));
const runs = new Map(), outcomes = [];
for (const job of jobs) {
  const spec = cases.find(c => c.id === job.task);
  if (!runs.has(spec)) runs.set(spec, await replay(spec));
  const { observations, expected } = runs.get(spec);
  outcomes.push({ ...job, mark: grade(observations[arms.indexOf(job.arm)].paths, expected), usd: 0 });
}
const result = score(plan, { planHash, date: '2026-12-27', outcomes });
const rows = cases.map(spec => runs.get(spec));
result.reached = rows.map(row => row.expected.length);
const diff = (a, b) => a.filter(path => !b.includes(path));
const paths = (row, arm) => row.observations[arms.indexOf(arm)].paths;
for (const record of result.scores) {
  record.extra = rows.map(row => diff(paths(row, record.arm), row.expected).length);
  record.missing = rows.map(row => diff(row.expected, paths(row, record.arm)).length);
  record.bytes = rows.reduce((n, row) => n + row.observations[arms.indexOf(record.arm)].bytes, 0);
}
const marks = arm => result.scores.find(r => r.arm === arm).marks;
const passes = arm => [...marks(arm)].filter(m => m === 'P').length;
const gain = passes('relative') - passes('stock');
const newErrors = rows.some((row, i) =>
  (marks('stock')[i] === 'P' && marks('relative')[i] === 'F') ||
  diff(diff(paths(row, 'relative'), row.expected), paths(row, 'stock')).length);
const decision = gain <= 0 ? 'retire' : gain >= 4 && !newErrors ? 'advance' : 'hold';
result.genuineDropped = rows.flatMap(row =>
  diff(paths(row, 'relative'), paths(row, 'direct')).filter(path => row.expected.includes(path))).length;
result.pursueDirect = passes('direct') >= passes('member') + 2 && !result.genuineDropped;
if (process.argv.includes('--report')) console.log(JSON.stringify({ ...result, decision }));
else {
  const { finding, next, decision: saved, ...expected } = read('result');
  summarize(plan, read('result'));
  assert.equal(saved, decision);
  assert.deepEqual(result, expected);
  console.log(decision, arms.map(passes));
}
