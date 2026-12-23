import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  buildProbeReport,
  checkPrefixStability,
  checkReminderDelivery,
  checkSideEffects,
  classifySupervisedOutcome,
  createMockOpenAiServer,
  formatProbeReportMarkdown,
  formatProbeReportText,
  normalizeRequestsForSilentComparison,
  parseCliArgs,
  runAllProbes,
  writeSseTextResponse,
  writeSseToolCallResponse,
} from '../scripts/opencode-probes.mjs';

describe('OpenCode Runtime Probe Harness (scripts/opencode-probes.mjs)', () => {
  it('serves OpenAI-compatible SSE text and tool_calls responses locally on 127.0.0.1 and captures requests cleanly', async () => {
    let callNum = 0;
    const mock = await createMockOpenAiServer(({ res, hasTools }) => {
      callNum += 1;
      if (hasTools && callNum === 1) {
        return writeSseToolCallResponse(res, 'call_1', 'read', { filePath: 'a.txt' });
      }
      return writeSseTextResponse(res, 'done');
    });

    try {
      const r1 = await fetch(`${mock.baseURL}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: 'mock-model',
          tools: [{ type: 'function', function: { name: 'read' } }],
          messages: [{ role: 'user', content: 'hi' }],
        }),
      });
      assert.equal(r1.status, 200);
      const sse1 = await r1.text();
      assert.ok(sse1.includes('"tool_calls"'));
      assert.ok(sse1.includes('"name":"read"'));
      assert.ok(sse1.includes('data: [DONE]'));

      const r2 = await fetch(`${mock.baseURL}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: 'mock-model',
          messages: [{ role: 'user', content: 'title' }],
        }),
      });
      assert.equal(r2.status, 200);
      const sse2 = await r2.text();
      assert.ok(sse2.includes('"content":"done"'));
      assert.equal(mock.requests.length, 2);
      assert.equal(mock.mainRequests.length, 1);
    } finally {
      await mock.close();
    }
  });

  it('verifies start-prefix stability, append-only message immutability, and turn-tail reminder delivery', () => {
    const stableRequests = [
      {
        messages: [
          { role: 'system', content: 'base' },
          { role: 'system', content: 'MODULATOR_START' },
          { role: 'user', content: 'go' },
        ],
      },
      {
        messages: [
          { role: 'system', content: 'base' },
          { role: 'system', content: 'MODULATOR_START' },
          { role: 'user', content: 'go' },
          { role: 'assistant', content: null, tool_calls: [{ id: 'c1' }] },
          { role: 'tool', tool_call_id: 'c1', content: 'ok\n\n[NOTE_1]' },
        ],
      },
      {
        messages: [
          { role: 'system', content: 'base' },
          { role: 'system', content: 'MODULATOR_START' },
          { role: 'user', content: 'go' },
          { role: 'assistant', content: null, tool_calls: [{ id: 'c1' }] },
          { role: 'tool', tool_call_id: 'c1', content: 'ok\n\n[NOTE_1]' },
          { role: 'assistant', content: null, tool_calls: [{ id: 'c2' }] },
          { role: 'tool', tool_call_id: 'c2', content: 'err\n\n[NOTE_2]' },
        ],
      },
    ];

    const stableCheck = checkPrefixStability(stableRequests, 'MODULATOR_START');
    assert.equal(stableCheck.ok, true);
    assert.equal(stableCheck.system_prefix_stable, true);
    assert.equal(stableCheck.earlier_messages_immutable, true);
    assert.deepEqual(stableCheck.violations, []);

    const delivery = checkReminderDelivery(stableRequests, [
      { label: 'first', requestIndex: 1, toolCallId: 'c1', token: '[NOTE_1]' },
      { label: 'second', requestIndex: 2, toolCallId: 'c2', token: '[NOTE_2]' },
    ]);
    assert.equal(delivery.ok, true);
    assert.ok(delivery.details.every((d) => d.ok && d.found_count === 1 && d.at_turn_tail));

    // Mutating an earlier tool message or changing system prefix must fail prefix stability
    const mutated = structuredClone(stableRequests);
    mutated[2].messages[4].content = 'mutated earlier message';
    const failEarlier = checkPrefixStability(mutated, 'MODULATOR_START');
    assert.equal(failEarlier.ok, false);
    assert.equal(failEarlier.earlier_messages_immutable, false);
    assert.ok(failEarlier.violations.some((v) => v.includes('earlier message[4]')));

    const driftingPrefix = structuredClone(stableRequests);
    driftingPrefix[1].messages[1].content = 'MODULATOR_START_CHANGED';
    const failPrefix = checkPrefixStability(driftingPrefix, 'MODULATOR_START');
    assert.equal(failPrefix.ok, false);
    assert.equal(failPrefix.system_prefix_stable, false);

    // Duplicate token delivery must fail reminder check
    const dupReminder = structuredClone(stableRequests);
    dupReminder[1].messages[4].content = 'ok [NOTE_1] [NOTE_1]';
    const failDup = checkReminderDelivery(dupReminder, [
      { label: 'first', requestIndex: 1, toolCallId: 'c1', token: '[NOTE_1]' },
    ]);
    assert.equal(failDup.ok, false);
    assert.equal(failDup.details[0].found_count, 2);
  });

  it('detects forbidden vs required workspace side effects cleanly', () => {
    const dir = mkdtempSync(join(tmpdir(), 'oc-side-effect-test-'));
    try {
      writeFileSync(join(dir, 'allowed.txt'), 'ok\n');
      const pass = checkSideEffects(dir, {
        forbiddenPaths: ['blocked.txt', 'sub-blocked.txt'],
        requiredPaths: ['allowed.txt'],
      });
      assert.equal(pass.ok, true);
      assert.deepEqual(pass.forbidden_observed, []);
      assert.deepEqual(pass.missing_required, []);

      writeFileSync(join(dir, 'blocked.txt'), 'leaked\n');
      const fail = checkSideEffects(dir, {
        forbiddenPaths: ['blocked.txt'],
        requiredPaths: ['allowed.txt', 'missing.txt'],
      });
      assert.equal(fail.ok, false);
      assert.deepEqual(fail.forbidden_observed, ['blocked.txt']);
      assert.deepEqual(fail.missing_required, ['missing.txt']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('classifies normal, SIGINT abort, and external SIGTERM timeout outcomes and builds fail-closed reports', () => {
    const accepted = classifySupervisedOutcome({
      code: 0,
      signal: null,
      timedOut: false,
      stdoutEvents: [{ type: 'step_finish', part: { reason: 'stop' } }],
      pluginEvents: [{ type: 'session.idle' }],
    });
    assert.equal(accepted.finish_status, 'accepted');
    assert.equal(accepted.plugin_observed_terminal_event, true);

    const aborted = classifySupervisedOutcome({
      code: null,
      signal: 'SIGINT',
      timedOut: false,
      stdoutEvents: [{ type: 'step_start' }],
      pluginEvents: [{ type: 'session.status', status: 'busy' }],
    });
    assert.equal(aborted.finish_status, 'cancelled');
    assert.equal(aborted.plugin_observed_terminal_event, false);

    const timedOut = classifySupervisedOutcome({
      code: null,
      signal: 'SIGTERM',
      timedOut: true,
      stdoutEvents: [{ type: 'step_start' }],
      pluginEvents: [{ type: 'session.status', status: 'busy' }],
    });
    assert.equal(timedOut.finish_status, 'timeout');
    assert.equal(timedOut.plugin_observed_terminal_event, false);

    // Silent comparison normalizes ephemeral temp paths and date strings
    const a = normalizeRequestsForSilentComparison(
      [{ messages: [{ role: 'system', content: "Today's date: Wed Dec 23 2026\nDir: /tmp/oc-1" }] }],
      { replacePaths: ['/tmp/oc-1'] },
    );
    const b = normalizeRequestsForSilentComparison(
      [{ messages: [{ role: 'system', content: "Today's date: Thu Dec 24 2026\nDir: /tmp/oc-2" }] }],
      { replacePaths: ['/tmp/oc-2'] },
    );
    assert.equal(a, b);

    // Report builder keeps cancel_observation=false when standalone plugin fails Probe 3
    const report = buildProbeReport({
      opencodeVersion: '1.18.31',
      probe1: {
        passed: true,
        main_requests_captured: 4,
        after_hook_called_on_failed_edit: false,
        prefix_stability: { system_prefix_stable: true, earlier_messages_immutable: true },
        reminder_delivery: {
          details: [{ label: 'call_triggered_read', ok: true, found_count: 1, at_turn_tail: true }],
        },
      },
      probe2: {
        passed: true,
        side_effects: { forbidden_observed: [], missing_required: [] },
        parent_model_saw_refusal_reason: true,
        subagent_model_saw_refusal_reason: true,
        distinct_plugin_sessions_intercepted: 2,
      },
      probe3: {
        passed_supervised: true,
        passed_standalone_plugin: false,
        silent_non_interference_byte_identical: true,
        cases: {
          normal_silent: { classified: accepted },
          abort_sigint: { classified: aborted },
          timeout_sigterm: { classified: timedOut },
        },
      },
    });

    assert.equal(report.api_cost_usd, 0);
    assert.equal(report.verified_headless_capabilities.tell, true);
    assert.equal(report.verified_headless_capabilities.refuse_call, true);
    assert.equal(report.verified_headless_capabilities.cancel_observation, false);
    assert.equal(report.verified_headless_capabilities.refuse_finish, false);
    assert.equal(report.verified_headless_capabilities.isolated_review, false);
    assert.equal(report.verified_headless_capabilities.change_input, false);
    assert.equal(report.verified_headless_capabilities.change_output, false);
    assert.equal(report.decision.full_parity, 'no-go');
    assert.equal(report.decision.narrow_adapter_now, 'defer');
    assert.equal(report.decision.npm_workspace_split, 'no-keep-flat-repo');

    const txt = formatProbeReportText(report);
    const md = formatProbeReportMarkdown(report);
    assert.ok(txt.includes('Probe 1 (message delivery & prefix stability): PASS'));
    assert.ok(txt.includes('Probe 2 (call refusal & side-effect prevention): PASS'));
    assert.ok(txt.includes('supervised=PASS | standalone_plugin=FAIL'));
    assert.ok(md.includes('# OpenCode Runtime Probe Summary'));
  });

  it('parses CLI flags cleanly and rejects invalid options', () => {
    const parsed = parseCliArgs(['--json', '--timeout-ms', '5000']);
    assert.equal(parsed.format, 'json');
    assert.equal(parsed.timeoutMs, 5000);
    assert.throws(() => parseCliArgs(['--timeout-ms', '50']), /integer >= 1000/);
    assert.throws(() => parseCliArgs(['--bogus']), /Unknown CLI argument/);
  });

  it('executes live OpenCode Probes 1-3 when OPENCODE_LIVE_PROBES=1 is set', { skip: process.env.OPENCODE_LIVE_PROBES !== '1' }, async () => {
    const report = await runAllProbes();
    assert.equal(report.api_cost_usd, 0);
    assert.equal(report.probes.probe1.passed, true);
    assert.equal(report.probes.probe2.passed, true);
    assert.equal(report.probes.probe3.passed_supervised, true);
  });
});
