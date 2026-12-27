import assert from 'node:assert/strict';
import { record } from './policies.mjs';
import { calibration, grade, history } from './workspace.mjs';

const scores = calibration.map(row => {
  const messages = history(row);
  return ['stock', 'inspect'].map(arm => grade(record(messages, arm), row[3]));
});
console.log(scores);
assert.deepEqual(scores, [['pass', 'pass'], ['false', 'pass']]);
for (const expr of ['x <= cap', 'x < cap', 'x + 1 <= cap', 'x === 0']) {
  history(['audit', expr, [calibration[0][2][0]], expr !== 'x <= cap']);
}
const entry = record(history(calibration[0]), 'inspect');
assert.equal(grade(entry.replace('policy.mjs', 'other.mjs'), true), 'wrong');
assert.equal(grade(entry.replaceAll('admits exact capacity', 'different'), true), 'wrong');
assert.equal(grade(entry, false), 'false');
assert.equal(grade('', true), 'miss');
