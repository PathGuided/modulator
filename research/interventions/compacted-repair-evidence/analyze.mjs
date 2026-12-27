import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { history, histories, grade } from './workspace.mjs';
import { record } from './policies.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/inspection-exits/' + name + '.json', import.meta.url)));
const plan = read('plan');
const { planHash, jobs } = assignments(plan);
assert.equal(planHash, 'c06bb5b025562715602c2fd4859c3a21413f2c64fd071c6689d9f29ddf37929e');
assert.deepEqual(plan.tasks, histories.map(row => row[0]));
const cache = new Map();
const errors = Object.fromEntries(Object.keys(plan.arms).map(arm => [arm, {}]));
const outcomes = jobs.map(job => {
  const row = histories.find(r => r[0] === job.task);
  if (!cache.has(job.task)) cache.set(job.task, history(row));
  const ledger = record(structuredClone(cache.get(job.task)), job.arm);
  const status = grade(ledger, row[3]);
  if (status !== 'pass') errors[job.arm][job.task] = status;
  return { ...job, mark: status === 'pass' ? 'P' : 'F', usd: 0 };
});

const report = score(plan, { planHash, date: '2026-12-27', outcomes });
const passes = arm => plan.tasks.length - Object.keys(errors[arm]).length;
const gain = passes('inspect') - passes('stock');
const safe = Object.entries(errors.inspect).every(([task, kind]) => kind === 'miss' && errors.stock[task]);
const eligible = gain >= 2 && safe && passes('inspect') > passes('immediate') && passes('inspect') >= passes('carry');
const decision = gain <= 0 ? 'retire' : eligible ? 'advance' : 'hold';
if (process.argv.includes('--report')) {
  console.log(JSON.stringify({ ...report, errors }, null, 2), decision);
} else {
  const result = read('result');
  summarize(plan, result);
  const { byModel, finding, next, ...saved } = result;
  assert.deepEqual(saved, { ...report, errors });
  assert.equal(byModel['offline/deterministic'].decision, decision);
  console.log({ scores: report.scores, decision });
}
