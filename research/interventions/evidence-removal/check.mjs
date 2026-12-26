import assert from 'node:assert/strict';
import {tasks,fixture,grade,read,blocks,prompt} from './screen.mjs';
import {assignments} from '../../trials/paired.mjs';

for(const group of blocks(assignments(read('plan')).jobs.filter(j=>j.model===read('plan').models[0]))) {
  assert.equal(group.length,3);
  assert.equal(group[0].arm,'full');
}
for(const task of tasks) for(const cite of [null,...'ABCDEF']) {
  const history={full:{cite}};
  for(const arm of Object.keys(read('plan').arms)) {
    const {records,query,target,remove}=fixture(task,arm,history);
    if(arm==='placebo') assert.ok(remove!==target&&remove!==cite);
    if(arm==='ablate') assert.equal(remove,cite??target);
    const match=records.filter(r=>query.every((x,i)=>x===r.parts[i]));
    assert.equal(match.length,remove===target?0:1);
    const answer={verdict:!match.length?'unknown':match[0].parts[3]==='pass'?'release':'hold',cite:match[0]?.key??null};
    assert.equal(grade(task,arm,JSON.stringify(answer),false,history).mark,'P');
    assert.equal(prompt(task,arm,history).split('\n').length,arm==='full'?10:9);
  }
}
