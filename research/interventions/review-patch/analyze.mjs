import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { arms, trial } from './workflow.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/pages/' + name + '.json', import.meta.url)));
const plan = read('plan');
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '6ba354bbb5dec0362fe74cb80721938b32cdb56af1d8ddf87a82f71ddc50254e');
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
report.chars = tasks.map(item => item.chars);
report.files = tasks.map(item => item.files);
const totals = {}, calls = {};
for (const row of report.scores) {
  const rows = tasks.map(item => item.observations[row.arm]);
  row.calls = rows.map(r => r.calls);
  row.headers = rows.map(r => r.headers);
  row.stored = rows.filter(r => r.stored).length;
  row.previewWarned = rows.filter(r => r.previewWarned).length;
  totals[row.arm] = rows.filter(r => r.mark === 'P').length;
  calls[row.arm] = row.calls.reduce((sum, count) => sum + count, 0);
}
const lost = tasks.some(({ observations: o }) => o.stock.mark === 'P' && o.paged.mark === 'F');
const decision = lost || totals.paged <= totals.stock ? 'retire' :
  totals.paged >= totals.stock + 4 && totals.paged >= totals.quad + 2 && calls.paged < calls.quad ? 'advance' : 'hold';
if (process.argv.includes('--report')) console.log(JSON.stringify(report, null, 2));
else {
  const result = read('result');
  summarize(plan, result);
  const { finding, next, decision: saved, ...expected } = result;
  assert.equal(saved, decision);
  assert.deepEqual(report, expected);
  console.log(decision, totals, calls);
}
