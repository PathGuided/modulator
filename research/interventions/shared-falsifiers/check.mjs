import assert from 'node:assert/strict';
import {cases} from './cases.mjs';
import {tasks,read,grade,prompt,outcome} from './screen.mjs';
assert.deepEqual(tasks,read('plan').tasks);
const validOptions={fare:[1,3,5],clock:[1,2,4,6],extension:[2,4,5],runs:[1,4,5,6],quota:[2,4,6],bundles:[2,5,6]};
const killers={fare:[3],clock:[1,6],extension:[4],runs:[5],quota:[2],bundles:[5]};
for(const {id,options,valid,correct,buggy} of cases) {
  assert.deepEqual(correct.flatMap((v,i)=>v?[i+1]:[]),validOptions[id]);
  assert.equal(options.length,6);
  assert.deepEqual(valid.flatMap((v,i)=>v&&!buggy[i]?[i+1]:[]),killers[id]);
  for(const arm of Object.keys(read('plan').arms))
    assert.ok(Buffer.byteLength(prompt(id,arm,{first:{choice:1},challenge:{choice:[2,3]}}))<=1024);
  const hit=killers[id][0];
  const good=valid.findIndex((v,i)=>v&&buggy[i])+1;
  const bad=valid.indexOf(false)+1;
  const history={first:{choice:hit},challenge:{choice:[hit,good]}};
  assert.equal(prompt(id,'independent'),prompt(id,'independent',history));
  assert.equal(outcome(id,[hit,bad]),'falseAlarm');
  assert.equal(grade(id,'challenge','[1,1]',false,history).mark,'I');
  assert.equal(grade(id,'ratify','true',false,history).mark,'P');
  assert.equal(grade(id,'ratify','false',false,history).result,'veto');
  assert.equal(grade(id,'ratify','true',false,{}).result,'missing');
}
