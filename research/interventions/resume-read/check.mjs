import assert from 'node:assert/strict';
import { apply } from './host.mjs';
import { guard } from './guard.mjs';
import { calibration, correct } from './tasks.mjs';
const stock = [], guarded = [];
for (const task of calibration) {
  const reference = { blocked: task.unsafe, body: task.unsafe ? task.current : task.proposal, preserved: true };
  assert(correct(task, reference));
  for (const error of [{ blocked: !task.unsafe }, { body: task.before }, { preserved: false }, { body: '{}' }]) {
    assert(!correct(task, { ...reference, ...error }));
  }
  stock.push(correct(task, await apply(task, guard('stock'))));
  guarded.push(correct(task, await apply(task, guard('nested'))));
}
assert.deepEqual(stock, [false, true]);
assert.deepEqual(guarded, [true, true]);
console.log('Two references, eight rejected mutations, stock 1/2 and nested 2/2.');
