import assert from 'node:assert/strict';
import { compare, covered, witnesses } from './measure.mjs';
import { choose, render } from './preview.mjs';
import { calibration, runs } from './projects.mjs';

const data = runs(calibration);
const required = witnesses('AB', data);
const [a, b] = required.map(group => group[0]);
const row = r => 'Failed ' + r.name + ' | ' + r.pkg + '/' + r.location + ' | observed';
const supported = row(a) + '\n' + row(b);
assert.deepEqual(covered(supported, required), [true, true]);
for (const wrong of [{ name: b.name }, { pkg: 'elsewhere' }, { location: b.location }, { location: 'args_test.go:1' }]) {
  assert.deepEqual(covered(row({ ...a, ...wrong }) + '\n' + row(b), required), [false, true]);
}
assert.deepEqual(covered(row(a) + '\n' + row(a), required), [true, false]);
assert.deepEqual(covered(data.AB.stdout, required), [true, true]);
const marks = Object.values(calibration).map(pair => compare(pair, data));
assert.deepEqual(marks.map(m => m.unique), ['10', '11']);
assert.deepEqual(marks.map(m => m.diverse), ['11', '11']);

const partial = '{"Action":"output","Package":"p","Test":"TestOne","Output":"a_test.go:1: message"}';
assert.deepEqual(choose(partial, 'first'), []);
assert.deepEqual(choose(partial + '\n{"Action":"fail","Package":"q","Test":"TestOne"}', 'first'), []);
assert.deepEqual(choose(partial.slice(0, -2) + '\n{"Action":"fail","Package":"p","Test":"TestOne"}', 'first'), []);
console.log('Calibration and pairing checks passed.', marks);

// Post hoc native reversal. Two independent failures use the same helper,
// while the first also fails a later test through a different call site.
const probe = runs({ probe: 'MN' });
const reversal = compare('MN', probe);
assert.equal(reversal.unique, '11');
assert.equal(reversal.diverse, '10');
const ends = render(probe.MN.stdout, 'ends');
console.log('Unscored shared-helper reversal', reversal, 'first and last', covered(ends.preview, witnesses('MN', probe)));
