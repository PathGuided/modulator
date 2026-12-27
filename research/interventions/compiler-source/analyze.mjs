import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments,score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { arms } from './preserve.mjs';
import { calibration,trial } from './reports.mjs';

const read = file => JSON.parse(readFileSync(new URL('./trials/gutters/'+file+'.json',import.meta.url)));
const plan = read('plan');
const { jobs,planHash } = assignments(plan);
assert.equal(planHash,'bdc29be9289bb183645dbacadbb477a4d64ccb7a32f010a509b363ed299a2b7f');
assert.deepEqual(arms,Object.keys(plan.arms));
const names = [...plan.cases,...calibration].map(([id]) => id);
assert.equal(new Set(names).size,names.length);
assert.equal(plan.tasks.length,plan.cases.length);
const rows = [];
for (const spec of plan.cases) rows.push(await trial(spec));
const outcomes = jobs.map(job => ({
  ...job,mark:rows[plan.tasks.indexOf(job.task)].outputs[job.arm].mark,usd:0,
}));
const report = score(plan,{planHash,date:'2026-12-27',outcomes});
for (const key of ['size','route','wanted']) report[key] = rows.map(r => r[key]);
const sum = values => values.reduce((a,b) => a+b,0);
const passes = row => [...row.marks].filter(m => m === 'P').length;
for (const row of report.scores) {
  for (const key of ['intact','wrong','kept','bytes']) row[key] = rows.map(r => r.outputs[row.arm][key]);
  console.error(row.arm,row.marks,passes(row),'complete source',sum(row.intact),
    'wrong',sum(row.wrong),'headers',sum(row.kept),'non-stored bytes',sum(row.bytes));
}
const [stock,spare,next,gutter] = report.scores;
const lost = gutter.intact.some((n,i) => n < stock.intact[i]);
const net = passes(gutter)-passes(stock);
const wins = [spare,next].every(r => passes(gutter) > passes(r));
const verdict = lost || net <= 0 ? 'retire' :
  wins && net >= 3 && !sum(gutter.wrong) ? 'advance' : 'hold';
console.error(verdict,'net',net);
if (process.argv.includes('--report')) console.log(JSON.stringify(report));
else {
  const stored = read('result');
  summarize(plan,stored);
  const { decision,finding,next:action,...evidence } = stored;
  assert.equal(decision,verdict);
  assert.deepEqual(evidence,report);
}
