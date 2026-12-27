import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments,score } from '../../trials/paired.mjs';
import { decide,exact } from './policy.mjs';
import plan from './trials/pilot/plan.json' with {type:'json'};

const {jobs,planHash}=assignments(plan);
assert.equal(planHash,'cd99392efe1a7581f8a9809d5ba28507329a297213eae46c1dd67c34061c78bb');
const read=name=>JSON.parse(readFileSync(new URL('./trials/pilot/'+name+'.json',import.meta.url)));
const {date,planHash:recorded,rows}=read('observations');
assert.equal(recorded,planHash);
assert.deepEqual(rows.map(r=>r.task),[...new Set(jobs.map(j=>j.task))]);
const counts={};
const outcomes=jobs.map(job=>{
  const row=rows.find(r=>r.task===job.task);
  const {versions,passed,correct}=row;
  assert(versions.every((v,i)=>Number.isInteger(v)&&v>=0&&v<=i&&versions[v]===v));
  assert.equal(versions.length,passed.length+5);
  assert.equal(passed.length,versions.slice(0,3).some(v=>v!==versions[3])?3:0);
  assert(correct.length===3&&correct.concat(passed).every(v=>typeof v==='boolean'));
  const {runs,claims}=decide(row,job.arm);
  const c=counts[job.arm]??={runs:0,missed:0,unknown:0};
  c.runs+=runs;
  if(!claims) c.unknown++;
  else c.missed+=claims.filter((pass,i)=>pass&&!correct[i]).length;
  return {...job,mark:exact(claims,correct)?'P':'F',usd:0};
});
const report={...score(plan,{date,planHash,outcomes}),counts};
if(process.argv.includes('--report')) console.log(JSON.stringify(report,null,2));
else {
  const saved=read('result');
  for(const [k,v] of Object.entries(report)) assert.deepEqual(saved[k],v);
  console.log(report.scores,counts);
}
