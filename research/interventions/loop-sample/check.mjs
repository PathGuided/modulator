import { examples } from './stress.mjs';
import assert from 'node:assert/strict';
import { pilot } from './calibrate.mjs';
import { run } from './run-check.mjs';
import { choices, correct } from './grade.mjs';

const stock = [], stack = [];
for (const task of pilot) {
  const before = run(task, false), after = run(task, true);
  const arms = choices(before, after);
  const reference = task.expected ? [task.expected.file] : [];
  assert(correct(task, after, reference));
  assert.deepEqual(after.tail[0] ?? null, task.expected);
  for (const [result, pick] of [
    [after, ['test/app.test.mjs']], [after, [...reference, 'absent.mjs']],
    [{ ...after, timeout: false }, reference], [{ ...after, text: 'error' }, reference],
    [after, ['test/app.test.mjs', 'test/run-all.mjs', 'src/' + task.name + '.mjs']],
  ]) assert(!correct(task, result, pick));
  stock.push(correct(task, before, arms.stock));
  stack.push(correct(task, after, arms.stack));
}
assert.deepEqual(stock, [false, true]);
assert.deepEqual(stack, [true, true]);
console.log('Two references, ten rejected mutations. Stock 1/2 and sampled 2/2.');

for (const task of examples) {
  const plain = run(task, false);
  const after = run(task, true);
  const arms = choices(plain, after);
  assert.equal(correct(task, plain, []), !task.expected);
  assert(correct(task, after, arms.stack));
  assert(!correct(task, { ...after, text: 'bad' }, arms.stack));
  assert(!correct(task, { ...after, timeout: !after.timeout }, arms.stack));
  assert(!correct(task, after, ['test/clock.test.mjs']));
}
console.log('Stress calibration 1/2 stock, 2/2 stack and six rejected mutations.');
