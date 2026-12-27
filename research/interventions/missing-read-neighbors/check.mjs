import assert from 'node:assert/strict';
import { capture, grade } from './grade.mjs';
import { calibration } from './fixtures.mjs';

for (const arm of ['stock', 'signal', 'alphabetical', 'distance']) {
  const output = capture(arm, 'calibration');
  const ranks = Object.entries(calibration).map(([id, spec]) => grade(spec, output[id], arm).rank);
  console.log(arm, ranks);
  assert.equal(ranks.filter(Boolean).length, { stock: 0, signal: 1, alphabetical: 2, distance: 2 }[arm]);
  if (arm !== 'distance') continue;
  const row = output.single;
  assert.equal(ranks[0], 1);
  const check = message => grade(calibration.single, { ...row, message }, arm);
  for (const change of ['wrong.mjs', 'engine.mjs.map', '../engine.mjs']) {
    assert.throws(() => check(row.message.replace('engine.mjs', change)), assert.AssertionError);
  }
  assert.equal(check(row.message.replace('engine.mjs, ', '')).rank, 0);
}
assert.deepEqual(capture('distance', 'controls'), { success: true, offset: true });
