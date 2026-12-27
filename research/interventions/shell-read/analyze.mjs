import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { arms, suffix } from './detect.mjs';
import { grade, run } from './run.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/silent/' + name + '.json', import.meta.url)));
const plan = read('plan');
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '71ebc8e271f4909ce7d5f8824d637c2a9514e5e636dffa6eb2fe2cff5858494c');
assert.deepEqual(arms, Object.keys(plan.arms));
assert.equal(plan.tasks.length, plan.cases.length);
const observed = {}, outcomes = [];
for (const job of jobs) {
  const { task, arm } = job;
  const [kind, key] = plan.cases[plan.tasks.indexOf(task)];
  observed[task] ??= await run(task, kind);
  const names = observed[task][arm];
  outcomes.push({ ...job, mark: grade([...names], key), usd: 0 });
}
const report = score(plan, { planHash, date: '2026-12-27', outcomes });
const totals = {};
for (const row of report.scores) {
  row.missed = row.extra = row.bytes = 0;
  for (const [i, task] of plan.tasks.entries()) {
    const key = plan.cases[i][1];
    const names = observed[task][row.arm];
    row.missed += key.filter(name => !names.has(name)).length;
    row.extra += [...names].filter(name => !key.includes(name)).length;
    row.bytes += Buffer.byteLength(suffix(names));
  }
  totals[row.arm] = row.marks.split('P').length - 1;
  console.error(row.arm, row.marks, totals[row.arm], row.missed, row.extra, row.bytes);
}
const visible = report.scores.find(r => r.arm === 'visible');
const best = Math.max(...arms.filter(a => a !== 'visible').map(a => totals[a]));
const decision = visible.extra || totals.visible <= totals.changed ? 'retire' :
  totals.visible >= best + 2 && totals.visible >= totals.stock + 4 ? 'advance' : 'hold';
console.error(decision);
if (process.argv.includes('--report')) console.log(JSON.stringify(report, null, 2));
else {
  const result = read('result');
  summarize(plan, result);
  const { finding, next, decision: saved, ...expected } = result;
  assert.equal(saved, decision);
  assert.deepEqual(report, expected);
}
