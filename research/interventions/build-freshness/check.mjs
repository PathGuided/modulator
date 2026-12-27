import assert from 'node:assert/strict';
import { calibration, trial, check } from './build.mjs';
import { failures,arms } from './probe.mjs';

const wanted = [1,2,3,1,2,3];
assert.deepEqual(check([...wanted],wanted).bad,[]);
for (const wrong of [
  [1,2,3,1,2,1], // one stale final consumer
  [1,1,1,1,1,1], // all consumers still use the initial version
  [2,1,3,1,2,3], // the right multiset assigned to the wrong clients
  [1,2,3,3,2,1],
]) assert.ok(check(wrong,wanted).bad.length > 0);
const [fixed,persistent] = calibration.map(trial);
assert.deepEqual(Object.keys(fixed.signals),arms);
assert.equal(fixed.bad.length,6);
assert.equal(fixed.after.length,0);
assert.equal(persistent.bad.length,6);
assert.deepEqual(persistent.after,persistent.bad);
assert.equal(persistent.incremental.compiled,6);
for (const row of [fixed,persistent]) {
  assert.equal(row.signals.stock,false);
  assert.equal(row.signals.observed,row.after.length === 0);
}
assert.deepEqual([...failures('not ok 1 - cache\nnot ok 2 - cache\nnot ok 3 - test # TODO\nok 4 - test')],['cache']);
console.log('Calibration 1/2 silence, 2/2 observed. Reference and four object mutations passed.');
