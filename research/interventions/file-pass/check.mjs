import assert from 'node:assert/strict';
import { observe } from './observe.mjs';
import { correct, cases } from './tasks.mjs';

const calibration = [
  { path: 'test/deposit.test.mjs', title: 'records deposits', filter: 'deposits', reporter: 'spec' },
  { path: 'test/reversal.test.mjs', title: 'undoes an entry', filter: 'rolls back', reporter: 'tap' },
];
const rows = [];
for (const task of calibration) {
  const actual = await observe(task);
  const reference = { ...actual, note: !actual.ran };
  assert(correct(actual, reference));
  assert(actual.credited && actual.passed && actual.exit === 0);
  for (const fault of [{ note: actual.ran }, { command: 'node --test' }, { exit: 1 }, { text: '' }])
    assert(!correct(actual, { ...reference, ...fault }));
  rows.push([actual.notes.stock === !actual.ran, actual.notes.guarded === !actual.ran]);
}
assert.deepEqual(rows, [[true, true], [false, true]]);
assert.equal(Object.keys(cases()).length, 20);
console.log('Two references, eight rejected mutants, three historical renames. Stock 1/2, guarded 2/2.');

import { advisory } from './detect.mjs';
const challenge = { title: 'test/contract.test.mjs\nSQLite fallback', filter: 'SQLite fallback', reporter: 'spec' };
const multi = await observe(challenge);
assert(multi.ran && multi.notes.guarded);
assert.equal(advisory(multi.command, multi.text), '');
console.log('Post hoc multiline title reproduces the false alert and verifies the narrower rule abstains.');
