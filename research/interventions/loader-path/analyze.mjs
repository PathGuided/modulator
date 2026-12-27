import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments,score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { arms } from './notice.mjs';
import { trial,calibration } from './stage.mjs';

const read = file => JSON.parse(readFileSync(new URL('./trials/staged/'+file+'.json',import.meta.url)));
const plan = read('plan');
const { jobs,planHash } = assignments(plan);
assert.equal(planHash,'707b7d129bb380fe0f3e0c57beab89238534b635afbaebec72747f55c4875449');
assert.deepEqual(arms,Object.keys(plan.arms));
const all = [...plan.cases,...calibration].map(([name]) => name);
assert.equal(new Set(all).size,all.length);
assert.equal(plan.cases.length,plan.tasks.length);
const rows = plan.cases.map(trial);
const outcomes = jobs.map(job => ({
  ...job, mark:rows[plan.tasks.indexOf(job.task)].outputs[job.arm].mark, usd:0,
}));
const report = score(plan,{planHash,date:'2026-12-27',outcomes});
report.identical = rows.map(r => r.expected).join('');
for (const result of report.scores) {
  const values = rows.map(r => r.outputs[result.arm]);
  result.suggestions = values.map(m => m.count).join('');
  result.bytes = values.map(v => v.bytes);
  result.useful = values.filter(v => v.count && v.mark === 'P').length;
  result.missed = values.filter((v,i) => rows[i].expected && v.mark !== 'P').length;
  result.falseLeads = values.reduce((n,v) => n + v.count,0) - result.useful;
  console.error(result.arm,result.marks,result.useful,result.missed,result.falseLeads,
    result.bytes.reduce((a,b) => a+b,0),Math.max(...result.bytes));
}
const get = arm => report.scores.find(r => r.arm === arm);
const passes = row => [...row.marks].filter(m => m === 'P').length;
const joined = get('joined');
const net = passes(joined) - passes(get('sibling'));
const best = report.scores.every(r => r === joined || passes(r) < passes(joined));
const verdict = passes(joined) <= passes(get('stock')) || net <= 0 ? 'retire' :
  best && joined.useful >= 4 && net >= 2 && joined.falseLeads <= 2 ? 'advance' : 'hold';
console.error('verdict',verdict,'net over sibling',net);
if (process.argv.includes('--report')) console.log(JSON.stringify(report));
else {
  const stored = read('result');
  summarize(plan,stored);
  const { decision,finding,next,...evidence } = stored;
  assert.equal(decision,verdict);
  assert.deepEqual(evidence,report);
}
