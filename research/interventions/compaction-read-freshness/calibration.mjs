import assert from 'node:assert/strict';
import { replay } from './replay.mjs';
import { grade, sibling, target } from './grade.mjs';

export function calibrate() {
  const reference = [[sibling], [sibling, target(20)], [sibling, target(25)]];
  const accepts = rows => ['edit', 'failed', 'long'].every((op, i) => grade(op, rows[i]) === 'P');
  assert.ok(accepts(reference));
  assert.ok(!accepts([[sibling, target(20)], reference[1], reference[2]]));
  assert.ok(!accepts(reference.map(row => row.filter(entry => entry !== sibling))));
  assert.ok(!accepts([reference[0], reference[1], [sibling, target(20), target(25)]]));
  assert.equal(grade('stable', replay('stable', 'seats').stock, 'seats'), 'P');
  assert.equal(grade('edit', replay('edit', 'hours').stock, 'hours'), 'F');
}

if (import.meta.main) calibrate();
