// Exploratory only. Keep each ticket's entire three-batch history together.
import assert from 'node:assert/strict';
import {assignments} from '../../trials/paired.mjs';
import {read as first} from './scope.mjs';
import {read as stable} from './revisions.mjs';
import {compare} from './replay.mjs';
import {read} from './change.mjs';
import {edited} from './refresh.mjs';

const initial=first('observations').outcomes;
const fresh=stable('observations').outcomes;
const updates=read('observations').outcomes;
const {tasks,models}=read('plan');
const {jobs}=assignments(stable('plan'));
const pct=x=>(100*x).toFixed(2);
const range=xs=>[Math.min(...xs),Math.max(...xs)].map(pct).join(' to ');
for(const model of models) {
  const counts=Array.from({length:tasks.length+1},()=>[]);
  for(let mask=0;mask<2**tasks.length;mask++) {
    const subset=tasks.filter((_,i)=>mask & (1<<i));
    const rows=updates.filter(r=>subset.includes(r.task));
    const histories=jobs.filter(j=>j.model===model).map(j=>edited(j,initial,fresh,rows));
    const {saved,reuse,direct}=compare(histories);
    assert.equal(direct.passes,12);
    assert.equal(reuse.passes,12);
    counts[subset.length].push(saved);
    if(!subset.length || subset.length===tasks.length) {
      const expected=read('result').byModel[model];
      assert.equal(saved,subset.length?expected.saved:expected.stableSavings);
      const dropped=stable('plan').tasks.map(id=>compare(histories.filter(r=>r.task!==id)).saved);
      console.log(model,subset.length,'changes, omit one ticket',range(dropped));
    }
  }
  counts.forEach((xs,i)=>console.log(i,range(xs),xs.filter(x=>x>=0.15).length+'/'+xs.length));
}
