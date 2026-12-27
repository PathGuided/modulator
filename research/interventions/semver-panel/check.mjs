import assert from 'node:assert/strict';
import { calibration, runs } from './projects.mjs';
import { bits, measure, witnesses } from './coverage.mjs';
import { select } from './preview.mjs';

const data = runs(calibration);
const required = witnesses('AB', data);
const [a, b] = required.map(rows => rows[0]);
const row = r => 'Failed ' + r.test + ' | ' + r.pkg + '/' + r.where + ' | message';
assert.equal(bits(data.AB.stdout, required), '11');
assert.equal(bits(row(a) + '\n' + row(b), required), '11');
for (const wrong of [{ pkg: 'other' }, { where: b.where }, { test: b.test }]) {
  assert.equal(bits(row({ ...a, ...wrong }) + '\n' + row(b), required), '01');
}
assert.equal(bits(row(a) + '\n' + row(a), required), '10');
const output = '{"Action":"output","Package":"p","Test":"Case","Output":"a_test.go:7: observed"}';
assert.deepEqual(select(output + '\n{"Action":"fail","Package":"q","Test":"Case"}', 'ends'), []);
assert.deepEqual(select(output.slice(0, -2) + '\n{"Action":"fail","Package":"p","Test":"Case"}', 'unique'), []);
const scores = Object.values(calibration).map(pair => measure(pair, data));
console.log(scores);
assert.deepEqual(scores.map(s => s.ends === '11'), [true, false]);
