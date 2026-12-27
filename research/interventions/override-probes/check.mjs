import assert from 'node:assert/strict';
import { measure, panels } from './probe.mjs';

const { higher, reverse, missing } = measure('check');
assert.deepEqual(higher, ['shared']);
assert.deepEqual(reverse, ['conflict', 'reverse', 'mask', 'empty']);
assert.deepEqual(missing, ['host', 'conflict', 'reverse', 'mask']);
const flags = (rows, arm) => rows.map(changes => panels[arm].some(key => changes.includes(key)));
assert.deepEqual(flags([higher, reverse], 'singles'), [true, false]);
assert.deepEqual(flags([higher, reverse], 'mixed'), [false, true]);
assert.deepEqual(flags([higher, reverse, missing], 'grid'), [true, true, true]);
assert.deepEqual(flags([[]], 'grid'), [false]);
console.log('Singletons 1/2, mixed 1/2. All three calibration mutations detected by the full grid.');
