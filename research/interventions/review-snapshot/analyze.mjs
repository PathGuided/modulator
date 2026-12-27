import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { arms, trial } from './workflow.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/commits/' + name + '.json', import.meta.url)));
const plan = read('plan');
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, 'b8d2632ea0dea02f07dbb40455f4e61aafc61027d296c150409177f02f790532');
assert.deepEqual(arms, Object.keys(plan.arms));
assert.equal(plan.tasks.length, plan.cases.length);
const observed = {}, outcomes = [];
for (const job of jobs) {
  const { task, arm } = job;
  observed[task] ??= await trial(plan.cases[plan.tasks.indexOf(task)]);
  outcomes.push({ ...job, mark: observed[task].observations[arm].mark, usd: 0 });
}
const report = score(plan, { planHash, date: '2026-12-27', outcomes });
const tasks = plan.tasks.map(task => observed[task]);
report.bytes = tasks.map(item => item.bytes);
const totals = {}, calls = {}, bytes = {};
for (const row of report.scores) {
  const rows = tasks.map(item => item.observations[row.arm]);
  row.calls = rows.map(r => r.calls);
  row.commands = rows.map(r => r.commands);
  row.visible = rows.map(r => r.visible);
  row.currentMatchesAfterChange = rows.filter(r => r.current).length;
  totals[row.arm] = rows.filter(r => r.mark === 'P').length;
  calls[row.arm] = row.calls.reduce((sum, count) => sum + count, 0);
  bytes[row.arm] = row.visible.reduce((sum, count) => sum + count, 0);
}
const unsafe = tasks.some(({ observations: o }) => o.bound.mark !== 'P' || o.bound.commands !== 1);
const decision = unsafe ? 'retire' :
  calls.bound <= calls.bulk * 0.8 && bytes.bound < bytes.bulk && totals.bound >= totals.paged + 2
    && calls.bound <= calls.paged ? 'advance' : 'hold';
if (process.argv.includes('--report')) console.log(JSON.stringify(report, null, 2));
else {
  const result = read('result');
  summarize(plan, result);
  const { finding, next, decision: saved, ...expected } = result;
  assert.equal(saved, decision);
  assert.deepEqual(report, expected);
  console.log(decision, totals, calls, bytes);
}
