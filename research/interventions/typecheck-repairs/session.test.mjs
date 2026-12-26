import test from 'node:test';
import assert from 'node:assert/strict';
import { grade, session } from './session.mjs';
import { tasks } from './projects.mjs';
import { check } from './compiler.mjs';

const model = 'offline';
const finish = { finish: true };
const verify = { run: 'typecheck', finish: true };
const actions = (...list) => async () => ({ text: JSON.stringify(list.shift()) });

// node --test --test-name-pattern='gated' research/interventions/typecheck-repairs/session.test.mjs
test('only gated conditions reject an unchecked finish and invalidate an earlier pass after a write', async () => {
  const item = tasks.find(t => t.healthy);
  const pass = () => ({ diagnostics: [] });
  for (const arm of ['off', 'message', 'upfront']) {
    const run = await session(item, model, arm, actions(finish), pass);
    assert.deepEqual(run.events, ['unverified']);
  }
  for (const arm of ['gate', 'rule']) {
    const run = await session(item, model, arm, actions(finish, { run: 'typecheck' },
      { write: item.files[item.input.path] + '\n', finish: true }, verify), pass);
    assert.deepEqual(run.events, ['refused', 'pass', 'edit', 'refused', 'pass', 'verified']);
  }
});

// node --test --test-name-pattern='private' research/interventions/typecheck-repairs/session.test.mjs
test('rejects private probe reads and arbitrary commands before letting an agent repair a client error', async () => {
  const item = tasks.find(t => t.id === 'csv-layout');
  const run = await session(item, model, 'rule', actions({ read: Object.keys(item.hidden) },
    { run: 'npm install' }, verify, { write: item.reference[item.input.path], ...verify }));
  assert.deepEqual(run.events, ['invalid', 'invalid', 'fail', 'edit', 'pass', 'verified']);
  assert.deepEqual(grade(item, run.submission.files), { typeOnly: true, project: true, consumers: true });
});

// node --test --test-name-pattern='overbroad' research/interventions/typecheck-repairs/session.test.mjs
test('the detached consumer rejects an overbroad declaration accepted by the project compiler', () => {
  const item = tasks.find(t => t.id === 'event-offset');
  const path = item.input.path;
  const files = { ...item.files, [path]: item.reference[path].replace('number | bigint', 'number | bigint | string') };
  assert.deepEqual(check(files), { typeOnly: true, diagnostics: [] });
  assert.deepEqual(grade(item, files), { typeOnly: true, project: true, consumers: false });
});
