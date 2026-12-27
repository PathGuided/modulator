import assert from 'node:assert/strict';
import { select } from './data.mjs';
import { grade, replay } from './replay.mjs';
import { hint } from './hints.mjs';

const expected = 'first\nchanged\nsecond\nsame\n';
assert.equal(grade(expected, expected), 'P');
for (const wrong of ['first\nsame\nsecond\nchanged\n', 'first\nsame\nsecond\nsame\n', expected + 'extra\n', null]) {
  assert.equal(grade(wrong, expected), 'F');
}
const source = 'const serviceA = true;\n  commonStep();\n  sendResponse();\n  queue();\n  notifyFirst();\n' +
  'const serviceB = true;\n  commonStep();\n  sendResponse();\n  queue();\n  notifySecond();\n' + '// filler\n'.repeat(300);
const selected = [
  { oldText: 'const serviceA = true;\n', newText: 'const serviceA = false;\n' },
  { oldText: '  sendResponse();\n', newText: '  retryResponse();\n' },
];
const ordinary = [...select()].find(row => row.rev === 'a386affa');
const adjacent = { source, selected, path: 'jobs.mjs' };
for (const [row, mark] of [[ordinary, 'P'], [adjacent, 'F']]) {
  const result = await replay(row);
  assert.equal(result.observations.stock.mark, mark);
  assert.equal(result.observations.shortest.mark, 'P');
}
const message = 'Found 2 occurrences of edits[1] in jobs.mjs. Each oldText must be unique.';
assert(hint(source, selected, message));
for (const [body, edits, error] of [
  [source, selected, 'Could not find edits[1]'],
  [source, selected, message.replace('2 occurrences', '3 occurrences')],
  [source + selected[0].oldText, selected, message],
  [source, [...selected, selected[0]], message],
  [source.replace('sendResponse', 'sendOther'), selected, message],
  [source, [{ ...selected[0], oldText: 'missing' }, selected[1]], message],
  [source.replace('serviceA', 'serviceA\r'), selected, message],
  [source.replace('notifyFirst', 'X'.repeat(2300)), selected, message],
]) assert.equal(hint(body, edits, error), null);
console.log('Two revised calibration inputs, four mutations and eight rejection cases passed.');

// Post-panel reversal. Compact choices can identify byte positions without
// telling a caller that was asked to change "safe" which function that is.
const { describeEditTarget } = await import('../../../src/edit-target.mjs');
const shorter = ['fast', 'safe'].map((name, i) =>
  'export function ' + name + '() {\n  commonStep();\n  sendResponse();\n  return ' + i + ';\n}\n').join('') +
  '// filler\n'.repeat(300) + selected[0].oldText;
const lexical = describeEditTarget(shorter, { edits: selected }, message).current;
const compact = hint(shorter, selected, message);
assert(lexical.includes('function safe()') && lexical.includes('function fast()'));
assert(compact && !/safe|fast/.test(compact));
console.log('Separate ownership check lost both enclosing function names.');
