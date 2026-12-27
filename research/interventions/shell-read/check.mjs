import assert from 'node:assert/strict';
import { grade, run } from './run.mjs';

const key = ['go.mod'];
assert.equal(grade(key, key), 'P');
assert.equal(grade([], []), 'P');
for (const mutant of [[], ['quote.go'], ['go.mod', 'go.mod'], ['go.mod', 'quote.go']]) {
  assert.equal(grade(mutant, key), 'F');
}
const changed = await run('warmup', 'cal-change');
const clean = await run('control', 'cal-clean');
for (const [arm, marks] of [['stock', 'FP'], ['visible', 'PP']]) {
  assert.equal(grade([...changed[arm]], key) + grade([...clean[arm]], []), marks);
  console.log(arm, marks);
}

// Post-registration falsification, excluded from the frozen panel.
const literal = await run('literal', 'literal');
assert.deepEqual([...literal.changed], ['quote.go']);
assert.equal(grade([...literal.visible], ['quote.go']), 'F');
console.log('Confirmed separate limitation: identical text in a raw string masks the changed line.');
