import assert from 'node:assert/strict';
import { sample, choices } from './sample.mjs';

const pool = ['a','b','a','c'].map((group,id)=>({group,id,confidence:80+id}));
const follow = error => choices('adaptive',pool.slice(1),{group:'a',error}).map(x=>x.id);
assert.deepEqual(follow(true),[2]);
assert.deepEqual(follow(false),[1]);
assert.deepEqual(choices('blind',pool.slice(1),{group:'a',error:false}),[pool[2]]);
assert.deepEqual(choices('adaptive',pool.slice(1),{group:'d',error:true}),[pool[1]]);

function trace(first, second) {
  const selected = [];
  const result = sample('adaptive',pool,2,id=>{
    selected.push(id);
    return {error:id===0?first:second,falseApproval:false};
  });
  assert.equal(result.found+result.correct,2);
  return selected;
}
// The first audit can alter the second choice. Its unseen result cannot.
assert.deepEqual(trace(true,false),[0,2]);
assert.deepEqual(trace(false,true),[0,1]);
assert.deepEqual(trace(false,false),[0,1]);

const audit = id=>({error:id%2===0,falseApproval:id%2===0});
assert.ok(Math.abs(sample('uniform',pool,2,audit).found-1)<1e-10);
// Half start on an error and capture both. Half start on a correct verdict
// and have a two-in-three chance to catch one error on the second draw.
assert.ok(Math.abs(sample('expand',pool,2,audit).found-4/3)<1e-10);
assert.deepEqual(sample('adaptive',pool,2,audit),{found:2,falseApprovals:2,correct:0,opportunities:1});

// Three equal first choices. Two wrong replies share a neighborhood with a
// third, less obvious error. An unrelated correct first draw leaves two hits.
const tied = ['x','x','y','x'].map((group,id)=>({id,group,confidence:id<3?95:99}));
for (const rows of [tied,[...tied].reverse()]) {
  const reveal = id=>({error:id!==2,falseApproval:id<2});
  const result = sample('adaptive',rows,3,reveal);
  assert.ok(Math.abs(result.found-8/3)<1e-10);
  assert.ok(Math.abs(result.falseApprovals-2)<1e-10);
  assert.ok(Math.abs(sample('confidence',rows,3,reveal).found-2)<1e-10);
}
