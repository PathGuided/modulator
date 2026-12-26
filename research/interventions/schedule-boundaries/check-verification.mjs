import assert from 'node:assert/strict';
import { verify } from './window-check.mjs';
import { policies, offgrid, inspect } from './confidence.mjs';

assert.throws(() => verify('unknown', [true], 1, () => true), /Unknown check/);

// Compute the first included and first excluded tick by rounding each endpoint up.
// This avoids both per-minute rendering and local clock membership checks.
function expected([offset,...windows]) {
  const ticks = new Set();
  for (const [time, duration] of windows) {
    const [hours, minutes] = time.split(':').map(Number);
    const start = hours * 60 + minutes - offset;
    for (let i = Math.ceil(start / 5); i < Math.ceil((start + duration) / 5); i++) {
      ticks.add((i + 288) % 288);
    }
  }
  return ticks;
}

for (const [task, policy] of Object.entries({...policies,...offgrid})) {
  const ticks = expected(policy);
  const ranges = () => Array.from(ticks, i => [i,i]);
  const clean = inspect(task, ranges());
  assert.equal(clean.errors, 0, task);
  assert.ok(clean.bound.accepted && clean.scan.accepted);
  for (let i = 0; i < 288; i++) {
    const wasOn = ticks.delete(i);
    if (!wasOn) ticks.add(i);
    const changed = inspect(task, ranges());
    assert.equal(changed.errors, 1, task);
    assert.ok(!changed.bound.accepted && !changed.scan.accepted);
    if (wasOn) ticks.add(i);
    else ticks.delete(i);
  }
}
