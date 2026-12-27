import assert from 'node:assert/strict';
import { project, calibration } from './projects.mjs';
import { grade } from './grade.mjs';
import { preview } from './preview.mjs';

for (const mutant of ['', 'A', 'B', 'C']) {
  const { expected } = project('reference', 'ABCE', mutant);
  assert.equal(expected.length, mutant ? 1 : 0);
}
let baseline = '';
for (const [id, pattern] of Object.entries(calibration)) {
  const { text, expected } = project(id, pattern, 'ABCE');
  assert.equal(grade(text, expected).mark, 'P');
  baseline += grade(preview(text, 'stock'), expected).mark;
  assert.equal(grade(preview(text, 'pairs'), expected).mark, 'P');
}
assert.equal(baseline, 'PF');

// Protect against accidental joins even if fragments look like valid fields.
const { text, expected } = project('guard', 'ABEEEEEE', 'ABCE');
assert.ok(preview(text, 'pairs').startsWith('[Assertion excerpts]\nnot ok 1 - guard order 10'));
const altered = [
  text.replace('  expected: 12\n', '  expected: 12\n  ...\n  ---\n'),
  text.replace('  actual: 8', ''),
  text.replace('  expected: 12', '  expected: 52'),
  text.replace('  actual: 8', '  actual: [8]'),
  text.replaceAll('guard order 13', 'guard order 10'),
];
for (const value of altered) {
  assert.notEqual(value, text);
  assert.ok(!preview(value, 'pairs').split('[compacted:')[0].includes('guard order 10'));
}
const sample = 'not ok 1 - guard order 10\n  expected: 12\n  actual: 8';
assert.equal(grade(sample, expected.slice(0, 1)).mark, 'P');
assert.equal(grade(sample, expected).mark, 'F');
for (const bad of [sample.replace('12', '52'), sample.replace('12', '8').replace('actual: 8', 'actual: 12'),
  sample + '\nnot ok 2 - guard order 13\n  expected: 52\n  actual: 8']) {
  assert.equal(grade(bad, expected).wrong, true);
}
console.log('Reference passed, three mutants rejected. Stock calibration 1/2. Pairing and grader controls passed.');
