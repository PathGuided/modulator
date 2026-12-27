import assert from 'node:assert/strict';
import { calibration } from './cases.mjs';
import { arms } from './probe.mjs';
import { grade, replay } from './replay.mjs';

assert.equal(grade(2, 2), 'pass');
assert.equal(grade(null, null), 'pass');
for (const [mutant, target, failure] of [
  [1, 2, 'early'], [3, 2, 'late'], [null, 2, 'miss'], [1, null, 'early'],
]) assert.equal(grade(mutant, target), failure);
for (const [id, example] of Object.entries(calibration)) {
  const { switched, target } = await replay(example, arms);
  assert.equal(target, 2);
  assert.equal(switched.native, id === 'clock' ? 2 : null);
  for (const key of ['full', 'status', 'fingerprint']) assert.equal(switched[key], 2);
}
console.log('Two calibration runs, native 1/2. Early, late, missing and spurious switches rejected.');
