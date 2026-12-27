import assert from 'node:assert/strict';
import { grade, trial } from './workflow.mjs';
const target = 'diff --git a/a b/a\n@@ -1 +1 @@\n-1\n+2\n';
assert.equal(grade(target, target), 'P');
for (const faulty of [target.slice(1), target + target, target.replace('+2', '+3'), target.split('\n').reverse().join('\n')]) {
  assert.equal(grade(faulty, target), 'F');
}
const calibration = [['44d4c2c0', 'd49e9ae9'], ['73703ee4', '44d4c2c0']];
for (const [i, pair] of calibration.entries()) {
  const { chars, observations } = await trial(pair, ['stock', 'paged']);
  console.log(chars, observations);
  assert.equal(observations.stock.mark, 'FP'[i]);
  assert.equal(observations.paged.mark, 'P');
}
const { observations } = await trial(calibration[0], ['double', 'paged'], true);
console.log('Changing workspace', observations);
assert.equal(observations.double.mark, 'P');
assert.equal(observations.double.latest, 'F');
assert.equal(observations.paged.mark, 'F');
assert.equal(observations.paged.latest, 'F');
