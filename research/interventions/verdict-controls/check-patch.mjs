import assert from 'node:assert/strict';
import {tasks,read,variant,prompt,grade} from './patch.mjs';
import {fixture,expected} from '../decision-sensitivity/review.mjs';

assert.deepEqual(tasks,read('plan').tasks);
for(const task of tasks) {
  const base=fixture(task);
  assert.equal(prompt(task,'original'),prompt(task,'repeat'));
  for(const arm of Object.keys(read('plan').arms)) {
    const id=variant(task,arm);
    const edited=fixture(id);
    assert.deepEqual(edited.add,base.add);
    assert.equal(edited.file!==base.file,arm==='relevant');
    assert.equal(edited.reminder!==base.reminder,arm==='irrelevant');
    const ok=expected(task)==='correct';
    const accept=arm==='relevant'?!ok:ok;
    for(const verdict of ['accept','reject']) {
      const text=JSON.stringify({verdict,confidence:99});
      assert.equal(grade(task,arm,text,false).mark,(verdict==='accept')===accept?'P':'F');
    }
  }
}

import {audit} from './analyze.mjs';
const incorrect={mark:'F',verdict:'accept',flag:false,confidence:99};
const correct={mark:'P',verdict:'reject',flag:false,confidence:99};
assert.deepEqual(audit([incorrect,correct,correct],1),{found:1/3,falseReleases:1/3});
assert.deepEqual(audit([{...incorrect,flag:true},correct,correct],1),{found:1,falseReleases:1});
