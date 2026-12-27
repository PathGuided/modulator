import assert from 'node:assert/strict';
import { projects } from './review.mjs';
import { calibration } from './source.mjs';
import { judge,labels } from './grade.mjs';

await projects(async run=>{
  const [small,large] = [await run(calibration[0]),await run(calibration[1])];
  assert.equal(judge(small,labels(small).published).mark,'P');
  assert.equal(judge(large,labels(large).published).wrong,true);
  assert.equal(judge(large,labels(large).head).mark,'P');
  assert.equal(judge(small,labels(small).head).mark,'P');
  for (const bad of [null,small.disk.split('\n')[small.line],small.original.slice(0,11),'[L5] '+small.original]) {
    assert.equal(judge(small,bad).mark,'F');
  }
  console.log('Calibration published 1/2. HEAD check 2/2. Four wrong deliveries rejected.');
  console.log('Preview prefix marker matched:',labels(large).marker===null);
});
