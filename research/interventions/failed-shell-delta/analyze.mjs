import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { arms, message } from './detect.mjs';
import { history, grade, calibration } from './replay.mjs';

const read = file => JSON.parse(readFileSync(new URL('./trials/partial/' + file + '.json',import.meta.url)));
const plan = read('plan');
const { planHash, jobs } = assignments(plan);
assert.equal(planHash,'f43ac3428b1e87b16c82196d991e2a1bc228d0f5d22fe6a87301e40b7a9d0ab7');
assert.deepEqual(arms,Object.keys(plan.arms));
assert.equal(plan.tasks.length,plan.cases.length);
const refs = [...calibration,...plan.cases].map(([ref]) => ref);
assert.equal(new Set(refs).size,refs.length);
const rows = {};
const outcomes = jobs.map(job => {
  const { task, arm } = job;
  rows[task] ??= history(plan.cases[plan.tasks.indexOf(task)]);
  const { reports, expected } = rows[task];
  return { ...job, mark: grade(reports[arm],expected), usd: 0 };
});
const report = score(plan,{ planHash, date: '2026-12-27', outcomes });
report.expected = plan.tasks.map(id => rows[id].expected);
const difference = (a,b) => a.filter(file => !b.includes(file)).length;
for (const row of report.scores) {
  const answers = plan.tasks.map(id => rows[id].reports[row.arm]);
  row.missed = answers.map((a,i) => difference(report.expected[i],a));
  row.extra = answers.map((a,i) => difference(a,report.expected[i]));
  // Standardized envelope for comparing message length only.
  row.bytes = answers.map(a => Buffer.byteLength(message(a)));
  const total = a => a.reduce((x,y) => x+y,0);
  console.error(row.arm,row.marks,'missed', total(row.missed),'extra', total(row.extra),
    'bytes', total(row.bytes), 'max', Math.max(...row.bytes));
}
const stock = report.scores.find(row => row.arm === 'stock');
const content = report.scores.find(row => row.arm === 'content');
const passes = row => [...row.marks].filter(m => m === 'P').length;
const net = passes(content) - passes(stock);
const loss = [...stock.marks].some((m,i) => m === 'P' && content.marks[i] !== 'P');
const beats = report.scores.every(row => row === content || passes(content) > passes(row));
const decision = loss || content.extra.some(Boolean) || net <= 0 ? 'retire' :
  net >= 4 && beats ? 'advance' : 'hold';
console.error(decision,'net',net);
if (process.argv.includes('--report')) console.log(JSON.stringify(report));
else {
  const stored = read('result');
  summarize(plan,stored);
  const { decision: verdict, finding, next, ...evidence } = stored;
  assert.deepEqual(evidence,report);
  assert.equal(verdict,decision);
}
