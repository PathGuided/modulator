import assert from 'node:assert/strict';
import { order, simulate } from './replay.mjs';

const queue = [
  {surprise:false,drift:false,ms:8,wrong:false},
  {surprise:false,drift:true,ms:5,wrong:true},
  {surprise:true,drift:false,ms:2,wrong:false},
  {surprise:true,drift:true,ms:3,wrong:true},
];
for (const [arm,expected] of Object.entries({
  fifo:[0,1,2,3], flagged:[1,2,3,0], tiers:[2,3,1,0],
})) {
  // Even reversed timing and grade hints cannot change dispatch.
  const replaced = queue.map(({surprise,drift,ms,wrong},i)=>({surprise,drift,ms:10-ms,wrong:!wrong,i}));
  assert.deepEqual(order(arm,replaced).map(r=>r.i),expected);
  assert.deepEqual(order(arm,queue),expected.map(i=>queue[i]));
}
// Two lanes complete jobs at 8, 5, 7 and 10. Half of 18/2 is 4.5 ms.
assert.deepEqual(simulate(queue,2),{correctionMs:15,pending:2,correctMeanMs:7.5,correctP90Ms:8,lastMs:10});
assert.deepEqual(simulate(queue,1),{correctionMs:31,pending:2,correctMeanMs:11.5,correctP90Ms:15,lastMs:18});
// An edit corrected exactly at the checkpoint is no longer pending.
assert.equal(simulate([{ms:5,wrong:true},{ms:5,wrong:false}],1).pending,0);
