import assert from 'node:assert/strict';
import { assignments } from '../../trials/paired.mjs';
import { replay,panel } from './fixture.mjs';
import plan from './trials/pilot/plan.json' with {type:'json'};

const {jobs,planHash}=assignments(plan);
assert.equal(planHash,'cd99392efe1a7581f8a9809d5ba28507329a297213eae46c1dd67c34061c78bb');
assert.deepEqual(Object.keys(panel),plan.tasks);
const rows=[];
const date=new Date().toISOString().slice(0,10);
for(const task of new Set(jobs.map(j=>j.task))) {
  rows.push({task,...await replay(panel[task])});
  console.error(task);
}
console.log(JSON.stringify({date,planHash,rows},null,2));
