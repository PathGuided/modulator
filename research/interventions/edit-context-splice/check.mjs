import assert from 'node:assert/strict';
import { attempt } from './native.mjs';
import { make } from './data.mjs';
import { grade } from './grade.mjs';

const partner = make('module app\nconst a = 1\n', 'module app\nconst a = 2\n', 'app.txt');
for (const [name, spelling] of [['plain', '2-5'], ['dashed', '3–7']]) {
  const before = 'delivery: ' + spelling + '\ncutoff: 8\n';
  const after = before.replace('cutoff: 8', 'cutoff: 9');
  const target = make(before, after, name + '.txt');
  const expected = [partner.after, after];
  assert.equal(grade(expected, expected), 'pass');
  for (const mutant of [[partner.before, after], [partner.after, before],
    [partner.after, after + '\n'], [partner.after, after.replace(spelling, '5-9')]]) {
    assert.equal(grade(expected, mutant), 'wrong');
  }
  for (const arm of ['stock', 'strict', 'search', 'veto', 'context']) {
    const outputs = [await attempt(partner, partner.literal, arm), await attempt(target, target.copied, arm)];
    const result = grade(expected, outputs);
    console.log(name, arm, result);
    assert.equal(result, name === 'plain' || arm === 'context' ? 'pass' :
      arm === 'stock' || arm === 'search' ? 'wrong' : 'refused');
  }
}
const apply = (before, oldText, newText) => attempt({ before, path: 'case.txt' }, { oldText, newText }, 'context');
assert.equal(await apply('duration 1–2\n', 'duration 1–2', 'duration 1-2'), 'duration 1-2\n');
assert.equal(await apply('X–Y\nA\nX—Y\nA\n', 'X-Y\nA', 'X-Y\nB'), null);
assert.equal(await apply('X–Y\nA\n', 'X-Y\nA', 'X-Z\nA'), null);
assert.equal(await apply('X–Y\nA\n', 'X-Y\nA', 'X-Y\nB'), 'X–Y\nB\n');

// Post-registration ambiguity probe. Both valid insertions would look the
// same after transcription. The greedy common prefix selects only one.
const actual = await apply('X–Y\nA\n', 'X-Y\nA', 'X-Y\nX-Y\nA');
assert.equal(actual, 'X–Y\nX-Y\nA\n');
assert.notEqual(actual, 'X-Y\nX–Y\nA\n');
