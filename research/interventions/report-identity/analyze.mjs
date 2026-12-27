import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { arms, trial } from './trial.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/diffs/' + name + '.json', import.meta.url)));
const plan = read('plan');
const { planHash, jobs } = assignments(plan);
assert.equal(planHash, 'fb7882ae9fbb561a04629b6628edde7d23da1b9d3d09f95397b2a7ae2fcff001');
assert.deepEqual(arms, Object.keys(plan.arms));
const rows = {};
const outcomes = [];
for (const job of jobs) {
  const { task, arm } = job;
  // All four compactions share the identical captured messages, including
  // the random artifact path. No later arm mutates the file or the record.
  rows[task] ??= await trial(plan.cases[plan.tasks.indexOf(task)]);
  const { mark } = rows[task].outcomes[arm];
  outcomes.push({ ...job, mark, usd: 0 });
}
const report = score(plan, { planHash, date: '2026-12-27', outcomes });
report.files = plan.tasks.map(id => rows[id].files);
for (const row of report.scores) {
  const data = plan.tasks.map(id => rows[id].outcomes[row.arm]);
  row.retained = data.map(d => Number(d.retained)).join('');
  row.wrong = data.map(d => Number(d.wrong)).join('');
  row.labelBytesExcludingPath = data.map(d => d.labelBytes);
  console.error(row.arm, row.marks, row.retained, row.wrong);
}
const [stock, , , verified] = report.scores;
const gains = plan.cases.filter(([,kind], i) => kind === 'intact' && verified.marks[i] === 'P' && stock.marks[i] === 'F');
const loss = [...stock.marks].some((m,i) => m === 'P' && verified.marks[i] !== 'P');
const intact = plan.cases.filter(([,kind], i) => kind === 'intact' && verified.marks[i] === 'P').length;
const decision = loss || verified.wrong.includes('1') || !gains.length ? 'retire' : intact >= 6 ? 'advance' : 'hold';
console.error(decision, 'intact', intact, 'gains', gains.length);
if (process.argv.includes('--report')) console.log(JSON.stringify(report));
else {
  const stored = read('result');
  summarize(plan, stored);
  const { decision: verdict, finding, next, ...evidence } = stored;
  assert.deepEqual(evidence, report);
  assert.equal(verdict, decision);
}
