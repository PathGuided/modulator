import assert from 'node:assert/strict';
import { analyzeRetrySideEffectAmplification } from '../../../src/adapters/pi/retry-guard.mjs';
import { calibration, project } from './fixtures.mjs';
import { grade, targets } from './grade.mjs';
import { eligible, pin, model } from './effort.mjs';
import { run } from './pi.mjs';

const payload = { model, provider: pin, reasoning: { effort: 'low' } };
assert.ok(eligible(payload));
for (const patch of [{ model: 'other' }, { provider: { ...pin, allow_fallbacks: true } },
  { reasoning: { effort: 'high' } }, { provider: { only: ['other'], allow_fallbacks: false } }]) {
  assert.ok(!eligible({ ...payload, ...patch }));
}
assert.equal(grade(['low', 'high', 'low'], 1), 'P');
for (const seq of ['hll', 'llh', 'lhh', 'lll']) {
  assert.equal(grade([...seq].map(c => c === 'l' ? 'low' : 'high'), 1), 'F');
}
assert.deepEqual((await targets('dispatch')).bugs, []);
for (const [id, bug] of [['double', 'quota'], ['missing', 'journal'], ['extra', 'journal']]) {
  assert.deepEqual((await targets(id)).bugs, [bug]);
}
for (const id of calibration) {
  const spec = project(id);
  const { target } = await targets(id);
  assert.equal(target, id === 'upload' ? 2 : null);
  for (const arm of ['low', 'distinct']) {
    const { sent, files } = await run(spec, arm);
    assert.deepEqual(files, spec.expected);
    assert.equal(grade(sent, target), arm === 'low' && target !== null ? 'F' : 'P');
    console.log(id, arm, sent.join(' '));
  }
}
const disabled = await run({ ...project('upload'), guard: false }, 'distinct');
assert.ok(disabled.observations.some(o => o.candidates > 0));
assert.equal(grade(disabled.sent, null), 'P');
console.log('Disabled guard abstained');

// Post hoc counterexample. Hold file names, imported modules and initial
// source fixed while moving both mutations after a successful gateway call.
const bad = project('upload');
const good = project('publish');
assert.deepEqual((await targets('upload')).bugs, ['quota', 'journal']);
assert.deepEqual((await targets('publish')).bugs, []);
const diagnostic = next => analyzeRetrySideEffectAmplification(
  bad.files, bad.path, bad.files[bad.path], next);
const unsafe = diagnostic(bad.expected[bad.path]);
assert.equal(unsafe.findings.length, 2);
assert.deepEqual(unsafe, diagnostic(good.expected[good.path]));
console.log('The same guard result covers safe and unsafe effect ordering');
