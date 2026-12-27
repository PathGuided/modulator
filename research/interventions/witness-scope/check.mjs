import assert from 'node:assert/strict';
import { calibration } from './cases.mjs';
import { grade, standard } from './grade.mjs';
import { probe } from './probe.mjs';

// A clean reference, a permitted alternative and three independent pricing mistakes.
for (const pair of [[0, 5], [0, 6]]) assert(standard(pair));
for (const pair of [[5, 5], [0, 0], [1, 6]]) assert(!standard(pair));
const control = {
  firstPassed: true, secondPassed: true, earlierPrices: [0, 5, 9], finalPrices: [0, 6, 12],
  rush: 12, overlap: false, revised: true, replayPassed: true,
};
assert.throws(() => grade({ ...control, finalPrices: [0, 6, 11] }));
assert.throws(() => grade({ ...control, earlierPrices: [5, 5, 9] }));
assert.equal(grade(control).revision.alarm, true);
assert.equal(grade({ ...control, replayPassed: false }).repeat.alarm, true);
assert.equal(grade({ ...control, finalPrices: [5, 5, 12] }).overlap.miss, true);
for (const [task, spec] of Object.entries(calibration)) {
  const result = await probe(spec);
  const scores = grade(result);
  assert(result.firstPassed && result.secondPassed);
  assert.deepEqual(result.replays, [1, 1]);
  assert.equal(scores.stock.mark, task === 'city' ? 'F' : 'P');
  assert.equal(scores.overlap.mark, 'P');
  assert.equal(scores.repeat.mark, 'P');
  console.log(task, result);
}
