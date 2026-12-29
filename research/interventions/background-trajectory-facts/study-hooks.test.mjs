import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import test from 'node:test';
import { createStudyHooks } from './prototype/study-hooks.mjs';
import { TASKS } from './tasks.mjs';
import { applyPatchToDir, materializeGitWorkspace } from './workspace.mjs';

const treatment = 'background-trajectory-facts';
const pilot = 'multifile-shadow-trajectory-facts';
const refined = 'workhorse-trio-refined-shadow-facts';

// Replay the runner's Pi handlers in registration order without a model session.
async function episode(t, taskId, arm, trialId) {
  const task = TASKS.find(item => item.id === taskId);
  const cwd = materializeGitWorkspace(task.files);
  let hooks;
  t.after(async () => {
    try {
      await hooks?.dispose();
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
  hooks = createStudyHooks({ cwd, arm, trialId });
  const handlers = new Map();
  hooks.attachToPi({
    on(name, handler) {
      if (!handlers.has(name)) handlers.set(name, []);
      handlers.get(name).push(handler);
    },
  });
  async function emit(name, event) {
    for (const handler of handlers.get(name)) {
      const result = await handler(event, { cwd });
      if (result) event = { ...event, ...result };
    }
    return event;
  }
  await emit('session_start', { session_id: 'offline' });
  applyPatchToDir(cwd, task.naivePatch);
  const [path] = Object.keys(task.naivePatch);
  const edit = await emit('tool_result', { toolName: 'edit', input: { path }, content: [], isError: false });
  assert.deepEqual(edit.content, []);
  return {
    emit,
    finish: () => emit('agent_before_settle', { outcome: 'completed', entries: [], continue: false }),
    telemetry: hooks.telemetry,
  };
}

test('a broken caller triggers one finish hold and records the scheduled shadow check', async t => {
  const run = await episode(t, 'btf-01-barrel-discount', treatment, refined);
  assert.equal(run.telemetry().bgStats.scheduled, 1);
  await run.emit('tool_result', {
    toolName: 'bash', input: { command: 'node --test test/discount.test.mjs' }, exitCode: 0, content: [],
  });
  const finish = await run.finish();
  assert.equal(finish.continue, true);
  const packet = finish.entries.at(-1).content;
  assert.match(packet, /Shadow affected-test failures/);
  assert.match(packet, /src\/services\/invoice.mjs/);
  assert.doesNotMatch(packet, /- test\/discount.test.mjs \(/);
  assert.equal((await run.finish()).continue, false);
  await run.emit('session_shutdown', {});
  const { holds, cacheHit, finishWaitMs, bgStats } = run.telemetry();
  assert.equal(holds, 1);
  assert.equal(cacheHit, true);
  assert.ok(Number.isFinite(finishWaitMs));
  assert.equal(bgStats.completed, 1);
});

test('stock and cold-static controls never run the background worker', async t => {
  for (const arm of ['stock-build', 'cold-static-dump']) {
    const run = await episode(t, 'btf-01-barrel-discount', arm, refined);
    assert.equal((await run.finish()).continue, false);
    assert.equal(run.telemetry().bgStats, null);
  }
});

test('only the refined trial suppresses unread callers covered by a clean shadow run', async t => {
  const original = await episode(t, 'btf-07-clean-slug', treatment, pilot);
  assert.match((await original.finish()).entries.at(-1).content, /src\/text\/url.mjs/);
  const run = await episode(t, 'btf-07-clean-slug', treatment, refined);
  assert.equal((await run.finish()).continue, false);
  assert.equal(run.telemetry().bgStats.completed, 1);
});

test('reading the affected caller after the edit clears the pilot warning', async t => {
  const run = await episode(t, 'btf-07-clean-slug', treatment, pilot);
  const path = 'src/text/url.mjs';
  const text = TASKS.find(task => task.id === 'btf-07-clean-slug').files[path];
  await run.emit('tool_result', { toolName: 'read', input: { path }, content: [{ type: 'text', text }] });
  assert.equal((await run.finish()).continue, false);
  assert.equal(run.telemetry().bgStats.completed, 1);
});
