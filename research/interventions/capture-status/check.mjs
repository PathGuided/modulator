import assert from 'node:assert/strict';
import { brief, calibration, regular } from './fixture.mjs';
import { capture, grade } from './grade.mjs';

assert.equal(Buffer.byteLength(regular), Buffer.byteLength(brief));
const original = capture('stock', true);
const flagged = capture('status', true);
const [clean, cut] = Object.keys(calibration);
const pass = (id, row) => grade(calibration[id], row);
assert.equal(Object.keys(calibration).filter(id => pass(id, original[id])).length, 1);
for (const id of [clean, cut]) {
  assert.ok(pass(id, flagged[id]));
  assert.equal(flagged[id].rest, original[id].rest);
}
assert.ok(!pass(clean, { ...flagged[clean], note: brief }));
assert.ok(!pass(cut, { ...flagged[cut], note: regular }));
assert.ok(!pass(cut, { ...flagged[cut], note: '' }));
assert.throws(() => pass(cut, { ...flagged[cut], artifact: flagged[clean].artifact }), assert.AssertionError);
console.log('Calibration 1/2 stock, 2/2 source flag. Rejected three bad notices and a mismatched artifact.');
