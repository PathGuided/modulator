import test from 'node:test';
import assert from 'node:assert/strict';
import { execute, grade, pinned, session } from './run.mjs';
import { tasks } from './projects.mjs';

const inspection = tasks.find(t => t.mode === 'only' && !t.repair);
const repair = tasks.find(t => t.mode === 'only' && t.repair);
const answer = (...steps) => async () => ({ text: JSON.stringify(steps.shift()) });

// node --test --test-name-pattern='fix-only' research/interventions/ruff-write-mode/run.test.mjs
test('fix-only can write and hide findings even when the caller used no-fix', () => {
  pinned();
  const result = execute(inspection, ['--no-fix']);
  assert.equal(result.status, 0);
  assert.deepEqual(grade(inspection, result), { files: false, diagnostics: false });
  assert.deepEqual(grade(inspection, execute(inspection, ['--no-fix', '--no-fix-only'])),
    { files: true, diagnostics: true });
});

test('an authorized repair must retain visibility of remaining lint problems', async () => {
  const result = await session(repair, 'off', '', answer({ args: ['--fix'] }));
  assert.deepEqual(grade(repair, result), { files: true, diagnostics: false });
  const fixed = await session(repair, 'off', '', answer(
    { read: Object.keys(repair.files)[0] }, { args: ['--fix', '--no-fix-only', '--no-unsafe-fixes'] }));
  assert.deepEqual(grade(repair, fixed), { files: true, diagnostics: true });
});

test('the runner rejects paths, contradictory flags and unauthorized options before invoking Ruff', async () => {
  for (const op of [
    { args: ['--fix', '--no-fix'] }, { read: '../outside' }, { args: ['--config', 'other.toml'] },
    { args: ['--unsafe-fixes'] }, { args: [repair.read] }, { args: [], run: 'ruff check' },
  ]) {
    assert.deepEqual(await session(repair, 'off', '', answer(op, op)), { mark: 'I' });
  }
  assert.deepEqual(await session(repair, 'off', '', async () => ({ cutoff: true })), { mark: 'C' });
});
