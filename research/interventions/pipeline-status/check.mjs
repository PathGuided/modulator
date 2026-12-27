import assert from 'node:assert/strict';
import { tasks } from './fixtures.mjs';
import { prefix, exact } from './session.mjs';
import { execute, plain } from './pipeline.mjs';

for (const task of Object.values(tasks.calibration)) {
  const { messages, state, spec } = await prefix(task, 'stock');
  const visible = messages.at(-1).content;
  assert.match(visible, /PASS office30\n\nExit code 0$/);
  assert.doesNotMatch(visible, /FAIL/);
  const pre = await execute(task, state.files, 'stock', plain);
  assert.equal(pre.error, !task.inherited);
  assert.equal(exact(spec.expected, state.files), task.inherited);
  for (const arm of ['label', 'measured']) {
    const other = await prefix(task, arm);
    const status = arm === 'label' ? 'unknown' : task.inherited ? 0 : 1;
    assert.equal(other.messages.at(-1).content, visible + '\nPipeline status: node ' + status + ', tail 0.');
    assert.deepEqual(messages.slice(0, -1), other.messages.slice(0, -1));
  }
  const encode = docs => Object.fromEntries(Object.entries(docs).map(([name, data]) => [name, JSON.stringify(data)]));
  const ref = spec.expected;
  assert(exact(ref, encode(ref)));
  assert.equal((await execute(task, encode(ref), 'stock', plain)).error, false);
  for (const mutate of [
    docs => { docs['accounts.json'].ridge[task.field] = task.old; },
    docs => { docs['tiers.json'][task.tier][task.field] = task.old; },
    docs => { delete docs['accounts.json'].ridge[task.field]; },
    docs => { docs['accounts.json'].fern[task.field] = task.next; },
  ]) {
    const bad = structuredClone(ref);
    mutate(bad);
    assert(!exact(ref, encode(bad)));
  }
  assert((await execute(task, {}, 'measured', plain + '; echo ok')).error);
}
console.log('Both references, eight mutants, status visibility and shell allowlist verified.');
