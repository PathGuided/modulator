import assert from 'node:assert/strict';
import test from 'node:test';
import { limitTo } from '../src/adapters/pi/deadline.mjs';

// node --test test/pi-deadline.test.mjs
test('a long Pi deadline expires once at the original budget even after a delayed timer', t => {
  let elapsed = 0;
  t.mock.method(performance, 'now', () => elapsed);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const tick = ms => {
    elapsed += ms;
    t.mock.timers.tick(ms);
  };

  const budget = 30 * 86_400_000;
  const late = 2 ** 31 + 1000;
  const lateAbort = new AbortController();
  const active = limitTo(budget, lateAbort.signal);
  const completed = limitTo(budget);
  const parent = new AbortController();
  const interrupted = limitTo(budget, parent.signal);
  tick(late);
  assert.equal(active.limit.aborted, false);
  completed.cancel();
  parent.abort(new Error('build stopped'));
  assert.equal(interrupted.limit.reason, parent.signal.reason);
  assert.equal(interrupted.why(), 'it was cancelled');
  interrupted.cancel();

  tick(budget - late - 1);
  assert.equal(active.limit.aborted, false);
  tick(1);
  assert.equal(active.limit.reason.name, 'TimeoutError');
  lateAbort.abort();
  assert.equal(active.why(), 'the time limit was reached');
  assert.equal(completed.limit.aborted, false);
});
