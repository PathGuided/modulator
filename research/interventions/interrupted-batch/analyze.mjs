import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments,score } from '../../trials/paired.mjs';
import { summarize } from '../../trials/registry.mjs';
import { arms } from './effects.mjs';
import { harness,calibration } from './workspace.mjs';

const read = file=>JSON.parse(readFileSync(new URL('./trials/continuation/'+file+'.json',import.meta.url)));
const plan = read('plan');
const { jobs,planHash } = assignments(plan);
assert.equal(planHash,'dd75e4aa5cd7dc2e66a1368094832a842dd7cc6f5f6983df7fc267a1cfa5fa6e');
assert.deepEqual(Object.keys(plan.arms),arms);
const stems = [...plan.cases,...calibration].map(([stem])=>stem);
assert.equal(new Set(stems).size,stems.length);
assert.equal(plan.tasks.length,plan.cases.length);

const rows = await harness(async run=>{
  const data = [];
  for (const spec of plan.cases) data.push(await run(spec));
  return data;
});
const outcomes = jobs.map(job=>({...job,usd:0,mark:rows[plan.tasks.indexOf(job.task)].scores[job.arm].mark}));
const summary = score(plan,{planHash,date:'2026-12-27',outcomes});
for (const key of ['disk','log','raw','restored','visible']) summary[key] = rows.map(x=>x[key]);
const sum = list=>list.reduce((a,b)=>a+b,0);
const passes = row=>[...row.marks].filter(x=>x==='P').length;
for (const row of summary.scores) {
  for (const key of ['names','bytes']) row[key] = rows.map(x=>x.scores[row.arm][key]);
  console.error(row.arm,row.marks,passes(row),'names',sum(row.names),'bytes',sum(row.bytes));
}
const [stock,,paths,snapshot,checked] = summary.scores;
const net = passes(checked)-passes(stock);
const silence = ['read','same','miss','complete'];
const failures = ['partial','late'];
const adequate = plan.cases.every(([,kind],i)=>
  (!silence.includes(kind) || checked.bytes[i]===0) &&
  (!failures.includes(kind) || checked.marks[i]==='P') &&
  checked.names[i]===paths.names[i]);
const decision = net<=0 ? 'retire' :
  net>=3 && passes(checked)>passes(snapshot) && adequate ? 'advance' : 'hold';
console.error('verdict',decision);
if (process.argv.includes('--report')) console.log(JSON.stringify(summary));
else {
  const stored = read('result');
  summarize(plan,stored);
  const {decision:expected,finding,next,...evidence} = stored;
  assert.equal(expected,decision);
  assert.deepEqual(evidence,summary);
}
