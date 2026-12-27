import assert from 'node:assert/strict';
import { grade, observe } from './history.mjs';
import { arms } from './index.mjs';

const expected = { path: ':0:allocations.env', line: 3 };
assert.equal(grade(expected, expected), 'P');
assert.equal(grade(null, null), 'P');
for (const wrong of [null, { ...expected, line: 2 }, { ...expected, path: ':0:consumer.mjs' }, { ...expected, text: 'leak' }]) {
  assert.equal(grade(wrong, expected), 'F');
}
assert.equal(grade(expected, null), 'F');
for (const scenario of ['complete', 'mismatch']) {
  const result = await observe(['env', scenario]);
  assert.deepEqual(result.expected, scenario === 'complete' ? expected : null);
  for (const arm of arms) {
    assert.equal(grade(result.observed[arm], result.expected), scenario === 'mismatch' && arm === 'direct' ? 'F' : 'P');
  }
}
console.log('Clean reference and five mutations checked. Direct 1/2 in separate environment fixtures.');

// Same-size partial staging keeps the original coordinate usable.
for (const kind of ['ini', 'sql']) {
  const { observed, expected } = await observe([kind, 'partial-edit']);
  assert(expected);
  assert.equal(grade(observed.adjacent, expected), 'P');
  assert.equal(observed.index, null);
  assert.equal(observed.file, null);
}
