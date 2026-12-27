import assert from 'node:assert/strict';
import { grade, history, replay } from './grade.mjs';
import { edit } from './native.mjs';

const rate = 'price.mjs', ui = 'label.mjs';
const range = 'const range = { label: "2–5 days", days: 5 };\nconst retry = "wait–list";\n';
const narrow = history({ [rate]: range, [ui]: 'show(5);' }, [
  [ui, [['show(5)', 'show(6)']]],
  [rate, [['days: 5', 'days: 6'], ['wait–list', 'notify', 'wait-list']]],
]);
const clean = history({ 'status.mjs': 'export const state = "done";', 'en.mjs': 'title("done")' }, [
  ['status.mjs', [['"done"', '"ready"']]],
  ['en.mjs', [['"done"', '"ready"']]],
]);

const last = narrow.calls.at(-1);
const correct = new Map([[ui, Buffer.from('show(6);')], [rate, Buffer.from(
  'const range = { label: "2–5 days", days: 6 };\nconst retry = "notify";\n',
)]]);
assert.equal(grade(correct, last, true), 'pass');
for (const [file, original, mutated] of [
  [rate, '2–5', '2-5'], [rate, 'notify', 'wait–list'], [rate, 'days: 6', 'days: 5'],
  [rate, '\n', '\r\n'], [ui, 'show(6)', 'show(5)'],
]) {
  const bad = new Map(correct);
  bad.set(file, Buffer.from(bad.get(file).toString().replace(original, mutated)));
  assert.equal(grade(bad, last, true), 'wrong-write');
}
for (const arm of ['stock', 'strict', 'veto', 'retry']) {
  assert.equal((await replay(clean, arm)).mark, 'P');
  const { outcome } = await replay(narrow, arm);
  assert.equal(outcome, ({ stock: 'wrong-write', strict: 'refused', veto: 'refused', retry: 'pass' })[arm]);
}
const files = new Map(narrow.files);
await edit(files, last.call, 'stock');
assert.equal(files.get(rate).toString(), correct.get(rate).toString().replace('2–5', '2-5'));
const newer = Buffer.from('manual change');
files.set(rate, narrow.files.get(rate));
assert.equal(await edit(files, last.call, 'retry', () => files.set(rate, newer)), 'changed');
assert.equal(files.get(rate), newer);
console.log('Stock passed 1/2 calibration histories. Five wrong-write mutants rejected. Intervening change preserved.');

// Independent follow-up on a public case. Check that the unexpected change
// was present in Pi's diff and compare the two fixed character classes.
const { task } = await import('./cases.mjs');
const { loadHostPi } = await import('../../../src/adapters/pi/host-pi.mjs');
const { piAgent } = await loadHostPi();
const parser = task('path-regex');
const { call } = parser.calls.at(-1);
const probe = piAgent.createEditTool(process.cwd(), { operations: {
  access() {},
  readFile() { return parser.files.get(call.path); },
  writeFile() {},
} });
const { content, details } = await probe.execute('regex', call);
assert.match(content[0].text, /^Successfully replaced 2 block/);
assert(details.diff.split('\n').some(s => s.startsWith('-') && s.includes('[—–:(,-]')));
assert(details.diff.split('\n').some(s => s.startsWith('+') && s.includes('[--:(,-]')));
assert.deepEqual(['—', '4'].map(c => /[—–:(,-]/.test(c)), [true, false]);
assert.deepEqual(['—', '4'].map(c => /[--:(,-]/.test(c)), [false, true]);

// Out-of-scope challenge. A correct fuzzy edit can be refused when the tool
// accepts a spelling outside the guard's restricted set of aliases.
const drift = history({ 'keys.mjs': 'const code = "Ａ1";' }, [
  ['keys.mjs', [['Ａ1', 'B2', 'A1']]],
]);
assert.equal((await replay(drift, 'stock')).mark, 'P');
assert.equal((await replay(drift, 'retry')).outcome, 'refused');
console.log('The stock diff exposes a changed delimiter. A fullwidth letter costs one valid edit outside the screen.');
