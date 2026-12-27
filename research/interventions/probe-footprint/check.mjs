import assert from 'node:assert/strict';
import { measure } from './probe.mjs';
import { grade, checkObservation } from './grade.mjs';
for (const [i, id] of ['pilotOne', 'pilotTwo'].entries()) {
  const row = await measure(id, i);
  assert(checkObservation(id, row));
  assert.equal(grade(id, row, true), 'P');
  for (const m of [{ value: 5 }, { invalid: false }, { coverageBytes: 0 }, { extraMs: -1 }]) {
    assert.equal(grade(id, { ...row, ...m }, true), 'F');
  }
  assert.equal(grade(id, row, false), 'F');
  assert.equal(grade(id, row, row.decisions.overlap), i === 0 ? 'P' : 'F');
  assert.equal(grade(id, row, row.decisions.broad), 'P');
  console.log(id, row.decisions);
}
