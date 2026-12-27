// Post-screen challenge only. Kept separate from the registered marks.
import assert from 'node:assert/strict';
import { histories } from './histories.mjs';
import { replay } from './replay.mjs';

const original = histories.find(h => h.id === 'direct');
const shorthand = s => s.replace('x > cap', 'x > ({ cap }).cap');
const probe = { ...original, before: shorthand(original.before), after: shorthand(original.after) };
const { expected, received } = await replay(probe);
assert.deepEqual(expected, ['units']);
assert.deepEqual(received.resolved, ['prior', 'units']);
assert.deepEqual(received.closure, expected);

// This fallback was selected after seeing the failure. Its regression
// checks provide no independent confirmation.
for (const task of [probe, ...histories]) {
  const row = await replay(task, { conservative: true });
  assert.deepEqual(row.received.resolved, row.expected, task.id);
}
console.log('Reproduced incorrect retention on shorthand and checked the conservative fallback.');
