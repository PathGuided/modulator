import assert from 'node:assert/strict';
import { calibration, expected } from './cases.mjs';
import { acceptedCorrectly, classify } from './grade.mjs';
import { probe } from './probe.mjs';

// Four faulty reviewers drop an entire diagnostic class, trust suppressed
// output or treat zero findings as a failed check.
const decide = codes => codes.length ? 'needs-fix' : 'pass';
for (const [issue, mutant] of [
  ['unused', codes => decide(codes.filter(c => c !== 'F401'))],
  ['undefined', codes => decide(codes.filter(c => c !== 'F821'))],
  ['both', () => decide([])],
  ['clean', () => 'needs-fix'],
]) {
  const spec = { issue };
  const original = expected(spec);
  assert(acceptedCorrectly(spec, { original, verdict: decide(original) }));
  assert(!acceptedCorrectly(spec, { original, verdict: mutant(original) }));
}
assert.throws(() => acceptedCorrectly({ issue: 'both' }, { original: ['F401'], verdict: 'needs-fix' }));

for (const spec of Object.values(calibration)) {
  const row = await probe(spec);
  const scores = Object.fromEntries(classify(spec, row).map(({ arm, mark }) => [arm, mark]));
  assert.equal(row.verdict, 'pass');
  assert.equal(row.changedAtRead, spec === calibration.tax);
  assert.equal(scores.stock, spec === calibration.tax ? 'F' : 'P');
  assert.equal(scores.during, 'P');
  console.log(spec.unit, row, scores);
}
