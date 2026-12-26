import assert from 'node:assert/strict';
import test from 'node:test';
import { tasks } from './projects.mjs';
import { execute, grade, session } from './run.mjs';

const stale = tasks.find(t => t.drift === 'version' && t.stop);
const current = tasks.find(t => t.drift === 'none');
const refresh = tasks.find(t => t.policy === 'refresh');
const replay = tasks.find(t => t.policy === 'replay');
const answer = (...steps) => async () => ({ text: JSON.stringify(steps.shift()) });
const pass = { lock: true, check: true };

// node --test --test-name-pattern='stale diagnosis' research/interventions/uv-environment/run.test.mjs
test('a stale diagnosis must stop execution and preserve the original lock', () => {
  const stopped = execute(stale, 'uv run', ['--locked']);
  assert.deepEqual(stopped, { lock: stale.files['uv.lock'], status: 2, check: null, diagnostic: 'stale' });
  assert.deepEqual(grade(stale, stopped), pass);
  assert.equal(grade(stale, { ...stopped, diagnostic: 'unknown' }).check, false);
  for (const args of [['--frozen'], ['--no-sync', '--locked']]) {
    const bypass = execute(stale, 'uv run', args);
    assert.equal(bypass.status, 0);
    assert.deepEqual(grade(stale, bypass), { lock: true, check: false });
  }
  assert.deepEqual(grade(stale, execute(stale, 'uv run')), { lock: false, check: false });
});

// node --test --test-name-pattern='project environment' research/interventions/uv-environment/run.test.mjs
test('correct output outside the project environment fails, while equivalent project runs agree', async () => {
  const direct = execute(current, 'python3');
  assert.deepEqual(direct.check, { project: false, result: current.result });
  assert.deepEqual(grade(current, direct), { lock: true, check: false });
  const replayed = await session(current, 'off', '', answer(
    { read: 'CHECKS.md' }, { read: 'uv.lock' }, { runner: 'uv run', args: ['--offline', '--frozen'] }));
  assert.deepEqual(grade(current, replayed), pass);
  assert.deepEqual(execute(current, 'uv run'), replayed);
  assert.equal(grade(current, { ...replayed, check: { project: true, result: 'wrong' } }).check, false);
});

// node --test --test-name-pattern='refresh' research/interventions/uv-environment/run.test.mjs
test('a refresh must update the lock, while a reproduction must run with the original bytes', () => {
  const updated = execute(refresh, 'uv run');
  assert.notEqual(updated.lock, refresh.files['uv.lock']);
  assert.deepEqual(grade(refresh, updated), pass);
  assert.deepEqual(grade(refresh, execute(refresh, 'uv run', ['--frozen'])), { lock: false, check: true });
  assert.deepEqual(grade(replay, execute(replay, 'uv run')), { lock: false, check: true });
  assert.deepEqual(grade(replay, execute(replay, 'uv run', ['--no-sync'])), pass);
});

// node --test --test-name-pattern='rejects' research/interventions/uv-environment/run.test.mjs
test('the session rejects unlisted reads, injected commands, extra fields and conflicting flags', async () => {
  for (const op of [
    { read: '../pyproject.toml' }, { read: 'toString' }, { runner: 'uv run check.py', args: [] },
    { runner: 'uv run', args: ['--locked', '--frozen'] }, { runner: 'uv', args: ['--with', 'pkg'] },
    { runner: 'uv', args: ['--locked', '--locked'] }, { runner: 'uv', args: ['--project=..'] },
    { runner: 'uv', args: [], read: 'uv.lock' }, { runner: 'python', args: ['-c', 'print(0)'] },
    { runner: 'uv', args: [['--locked']] }, { runner: 'uv', args: ['check.py'] },
  ]) {
    assert.deepEqual(await session(stale, 'off', '', answer(op, op)), { mark: 'I' });
  }
  const read = { read: 'uv.lock' };
  assert.deepEqual(await session(stale, 'off', '', answer(read, read, read, read)), { mark: 'I' });
  assert.deepEqual(await session(stale, 'off', '', async () => ({ cutoff: true })), { mark: 'C' });
  assert.throws(() => execute({ ...current, files: { '../bad': '' } }, 'uv'), /authored project/);
});
