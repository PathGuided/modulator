import assert from 'node:assert/strict';
import { tasks,fixture,target,alarms } from './shards.mjs';
import { needsReview } from './analyze.mjs';
for (const task of tasks) {
  const example=fixture(task), groups=example.rows.map(r=>r.jobs);
  const result=[[],[],[],[]];
  for (const {hot,slow,jobs} of example.rows) {
    const xs=[...jobs];
    const swap=(a,b)=>{ [xs[a],xs[b]]=[xs[b],xs[a]]; };
    const right=()=>xs.unshift(xs.pop());
    const left=()=>xs.push(xs.shift());
    switch(example.rule) {
      case 0: hot?right():left(); break;
      case 1: if (slow) {swap(0,3);swap(1,2);} else swap(0,2); break;
      case 2: if (hot) right(); if (slow) {swap(0,1);swap(2,3);} break;
      case 3: if (slow) swap(1,3); hot?left():right(); break;
    }
    xs.forEach((n,j)=>result[j].push(n));
  }
  assert.deepEqual(result.map(xs=>[...xs].sort((a,b)=>a-b)),target(example));
  assert.deepEqual(alarms(groups,result),{missing:false,unbalanced:false});
  const swapAcross=(j)=>{
    const copy=structuredClone(result);
    [copy[0][0],copy[1][j]]=[copy[1][j],copy[0][0]];
    return alarms(groups,copy);
  };
  assert.deepEqual(swapAcross(0),{missing:false,unbalanced:false});
  assert.deepEqual(swapAcross(1),{missing:false,unbalanced:true});
  result[0].pop();
  assert.equal(alarms(groups,result).missing,true);
}
console.log('Checked every migration against explicit slot operations and both kinds of swap.');

for (const task of tasks) {
  assert.equal(needsReview('full',task,{}),false);
  for (const missing of [true,false]) {
    for (const unbalanced of [true,false]) {
      const signal={missing,unbalanced};
      assert.equal(needsReview('inventory',task,signal),missing);
      assert.equal(needsReview('conserve',task,signal),missing||unbalanced);
    }
  }
}
