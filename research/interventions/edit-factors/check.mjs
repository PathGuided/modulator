import assert from 'node:assert/strict';
import { arms, expand } from './schema.mjs';
import { files, requests, apply, grade } from './replay.mjs';

const source = 'alpha\nanchor\nomega\n';
const expected = 'alpha\nmarker\nanchor\nomega\n';
assert.equal(grade(expected, expected), 'P');
for (const bad of [source, expected + 'marker\n', expected.replace('alpha', 'beta'), null]) {
  assert.equal(grade(bad, expected), 'F');
}
const pair = (oldText, newText) => ({ oldText, newText });
const path = 'source.mjs';
const valid = { before: 'alpha\n', remove: '', insert: 'marker\n', after: 'anchor\n' };
for (const invalid of [
  { ...valid, oldText: source }, { ...valid, after: undefined }, { ...valid, insert: null },
  { ...valid, before: '', after: '' }, { ...valid, remove: false }, {},
]) assert.throws(() => expand({ path, edits: [invalid] }));
assert.throws(() => expand({ path, edits: [valid], content: 'mixed' }));
assert.throws(() => expand({ path, edits: [] }));
assert.throws(() => expand({ path, edits: [valid] }, 'terse'));

// Repeated prefix and suffix ties and literal newlines need no special
// escaping. The native matcher alone decides ambiguous and overlapping cases.
for (const [input, edits, target] of [
  [source, [pair('alpha\nanchor\n', 'alpha\nmarker\nanchor\n')], expected],
  [source, [pair('alpha\n', ''), pair('omega\n', 'final\n')], 'anchor\nfinal\n'],
  ['a\na\n', [pair('a\na\n', 'a\na\na\n')], 'a\na\na\n'],
  ['a\na\n', [pair('a\n', 'b\n')], null],
  [source, [pair('alpha\nanchor', 'one'), pair('anchor\nomega', 'two')], null],
  ['é\r\n🚀', [pair('é\r\n🚀', 'é\r\n!')], 'é\r\n!'],
  ['<before>\n', [pair('<before>\n', '<before>\n<after>')], '<before>\n<after>'],
]) {
  const projected = requests({ path, edits });
  for (const arm of arms) {
    const { output } = await apply(input, projected[arm], arm);
    assert.equal(grade(output, target), 'P');
  }
}

// This shorthand intentionally does not accept the native legacy top-level pair.
assert.throws(() => expand({ path, ...pair('x', 'y') }));
for (const [commit, wanted] of [['b5bf9495', 'F'], ['2acf6627', 'P']]) {
  for (const arm of arms) {
    const marks = [];
    for (const { path, source, expected, one } of files(commit)) {
      const output = await apply(source, requests({ path, edits: one })[arm], arm);
      marks.push(grade(output.output, expected));
    }
    assert.equal(marks.includes('F') ? 'F' : 'P', wanted);
  }
}
console.log('Two calibration commits and collision, mutation and rejection checks passed.');
