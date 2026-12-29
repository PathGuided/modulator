import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  SUBSESSION_WATCHDOG_LIMITS,
  createSubsessionWatchdog,
  startSubsessionWatchdog,
} from '../src/adapters/pi/subsession-watchdog.mjs';
import { runPiOnce } from '../src/adapters/pi/spawn-review.mjs';
import { resolveBehavioralProfile } from '../src/config/family-policy.mjs';

test('runPiOnce skips launching Pi when already cancelled', async () => {
  const result = await runPiOnce([], {
    cwd: process.cwd(), env: { PATH: '' }, input: '', signal: AbortSignal.abort(),
  });
  assert.match(result.launchError, /cancelled/);
});

const assistantEnd = (overrides = {}) => ({
  type: 'message_end',
  message: {
    role: 'assistant',
    stopReason: 'stop',
    content: [{ type: 'text', text: 'ok' }],
    ...overrides,
  },
});

const toolCallPair = (command, isError = true, id = 'c1') => [
  assistantEnd({
    content: [{ type: 'toolCall', id, name: 'bash', arguments: { command } }],
  }),
  {
    type: 'message_end',
    message: { role: 'toolResult', toolCallId: id, toolName: 'bash', isError },
  },
];

test('createSubsessionWatchdog leaves active slow subsessions alone and catches degenerate loops & auth refusals', () => {
  const wd = createSubsessionWatchdog();
  assert.equal(wd.idle(14 * 60_000), null);
  assert.equal(wd.idle(SUBSESSION_WATCHDOG_LIMITS.silentMin * 60_000)?.reason, 'stalled_no_activity');

  // Identical failing calls stop at sameFailedCall (15), but distinct or passing calls reset.
  const loopWd = createSubsessionWatchdog();
  let verdict = null;
  for (let i = 0; i < 14; i += 1) {
    for (const ev of toolCallPair('npm test', true, `c-${i}`)) {
      verdict = loopWd.observe(ev).verdict ?? verdict;
    }
  }
  assert.equal(verdict, null);
  for (const ev of toolCallPair('npm test', false, 'c-pass')) {
    verdict = loopWd.observe(ev).verdict ?? verdict;
  }
  assert.equal(verdict, null);
  for (let i = 0; i < 15; i += 1) {
    for (const ev of toolCallPair('npm test', true, `c2-${i}`)) {
      verdict = loopWd.observe(ev).verdict ?? verdict;
    }
  }
  assert.equal(verdict?.reason, 'degenerate_loop');
  assert.match(verdict?.detail ?? '', /failed 15 times in a row/);

  // Pi auto_retry_start undoes transient 429 failures without resetting empty-reply counting.
  const retryWd = createSubsessionWatchdog();
  for (let i = 0; i < 20; i += 1) {
    assert.equal(
      retryWd.observe(assistantEnd({ stopReason: 'error', content: [], errorMessage: '429 rate limited' })).verdict,
      null,
    );
    assert.equal(retryWd.observe({ type: 'auto_retry_start', attempt: i + 1 }).verdict, null);
  }
  assert.equal(retryWd.observe(assistantEnd()).verdict, null);

  // Fatal auth / balance refusals stop after 3 consecutive refusals.
  const authWd = createSubsessionWatchdog();
  assert.equal(
    authWd.observe(assistantEnd({ stopReason: 'error', content: [], errorMessage: '401 Unauthorized' })).verdict,
    null,
  );
  assert.equal(
    authWd.observe(assistantEnd({ stopReason: 'error', content: [], errorMessage: '402 Payment Required' })).verdict,
    null,
  );
  const authVerdict = authWd.observe(
    assistantEnd({ stopReason: 'error', content: [], errorMessage: 'Insufficient balance' }),
  ).verdict;
  assert.equal(authVerdict?.reason, 'fatal_provider_error');
});

test('startSubsessionWatchdog keeps active streaming alive past idle window, aborts true silence, and guards heartbeat path', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'subsession-wd-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, 'repo');
  const stateDir = join(root, 'state');
  const { mkdirSync } = await import('node:fs');
  mkdirSync(cwd, { recursive: true });
  mkdirSync(stateDir, { recursive: true });

  const outsideHeartbeat = join(stateDir, 'heartbeat');
  const insideHeartbeat = join(cwd, 'heartbeat');

  // Refuses to write a heartbeat file inside the checkout under review.
  const insideGuard = startSubsessionWatchdog({
    cwd,
    heartbeatPath: insideHeartbeat,
    pollIntervalMs: 0,
  });
  insideGuard.observeEvent({ type: 'message_update' });
  insideGuard.stop();
  assert.equal(existsSync(insideHeartbeat), false);

  // Streaming message_update / tool_execution_update events keep an active session alive well past silentMin.
  const activeGuard = startSubsessionWatchdog({
    cwd,
    heartbeatPath: outsideHeartbeat,
    limits: { silentMin: 0.001 }, // 60ms silence limit
    pollIntervalMs: 15,
    throttleMs: 10,
  });
  const initialBeat = readFileSync(outsideHeartbeat, 'utf8').trim();
  assert.ok(initialBeat.length > 0);
  for (let i = 0; i < 8; i += 1) {
    await sleep(20);
    activeGuard.observeEvent({ type: 'message_update' });
  }
  assert.equal(activeGuard.signal.aborted, false, 'continuous streaming activity must never time out');
  activeGuard.stop();

  // True silence aborts once silentMin elapses.
  const silentGuard = startSubsessionWatchdog({
    cwd,
    limits: { silentMin: 0.0008 }, // 48ms silence limit
    pollIntervalMs: 15,
  });
  await sleep(120);
  assert.equal(silentGuard.signal.aborted, true);
  assert.equal(silentGuard.abortedByWatchdog()?.reason, 'stalled_no_activity');
  silentGuard.stop();
});

test('direct deepseek/deepseek-flash resolves override:deepseek-v4.1-flash explicitly', () => {
  const direct = resolveBehavioralProfile('deepseek/deepseek-flash');
  assert.equal(direct.family, 'DeepSeek');
  assert.deepEqual(direct.matched_overrides, ['override:deepseek-v4.1-flash']);
  assert.equal(direct.traits.feedbackStance, 'deferential');
  assert.equal(direct.traits.buildTempo, 'marathoner');
});
