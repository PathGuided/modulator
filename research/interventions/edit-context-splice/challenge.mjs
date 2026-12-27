// Post-study comparator. Remove unchanged lines and try the shorter literal
// replacement with the same native matcher. Never invent an insertion point.
import { attempt } from './native.mjs';
import { histories } from './data.mjs';
import { grade } from './grade.mjs';

function trim({ oldText, newText }) {
  const old = oldText.split('\n'), next = newText.split('\n');
  while (old.length && next.length && old[0] === next[0]) { old.shift(); next.shift(); }
  while (old.length && next.length && old.at(-1) === next.at(-1)) { old.pop(); next.pop(); }
  if (!old.join('\n') || !next.join('\n')) return null;
  return { oldText: old.join('\n'), newText: next.join('\n') };
}

let unsupported = 0;
const counts = { pass: 0, wrong: 0, refused: 0 };
for (const { other, target } of histories()) {
  const short = trim(target.copied);
  if (!short) unsupported++;
  const actual = [
    await attempt(other, other.literal, 'stock'),
    short && await attempt(target, short, 'stock'),
  ];
  counts[grade([other.after, target.after], actual)]++;
}
console.log({ counts, unsupported });

// A second independent direction of alignment can detect ambiguity.
// Reverse line order only, keeping all characters within each line intact.
import assert from 'node:assert/strict';
import { reconcile } from './guard.mjs';
const flip = s => s.split('\n').reverse().join('\n');
function consistent(source, edit) {
  const forward = reconcile(source, edit, 'context');
  const backward = reconcile(flip(source), {
    oldText: flip(edit.oldText), newText: flip(edit.newText),
  }, 'context');
  return Boolean(forward && backward && forward.expected === flip(backward.expected));
}
assert(!consistent('X–Y\nA\n', { oldText: 'X-Y\nA', newText: 'X-Y\nX-Y\nA' }));
const pairs = histories();
const agree = pairs.filter(({ target }) => consistent(target.before, target.copied));
console.log('Both directions agree', agree.length, 'of', pairs.length);
