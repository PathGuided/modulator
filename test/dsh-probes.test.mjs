import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import {
  PINNED_DSH_PACKAGE,
  PINNED_DSH_VERSION,
  buildProbeReport,
  checkOutputRewrite,
  checkPrefixStability,
  checkRefusalSessions,
  checkSideEffects,
  checkTurnTailReminders,
  classifyDshSupervisedOutcome,
  createMockOpenAiServer,
  evaluateProbe4Lifecycle,
  formatProbeReportMarkdown,
  formatProbeReportText,
  isPathOutsideCheckout,
  normalizeRequestsForSilentComparison,
  parseCliArgs,
  resolveDshInstall,
  runAllProbes,
  runProbe1Tell,
  writeSseTextResponse,
  writeSseToolCallResponse,
} from '../scripts/dsh-probes.mjs';

describe('DeepSeek Harness (dsh) Runtime Probe Harness (scripts/dsh-probes.mjs)', () => {
  it('serves local 127.0.0.1 OpenAI-compatible SSE text, max-tokens, and tool_calls responses and closes cleanly', async () => {
    let callNum = 0;
    const mock = await createMockOpenAiServer(({ res, hasTools }) => {
      callNum += 1;
      if (hasTools && callNum === 1) {
        return writeSseToolCallResponse(res, 'call_1', 'read', { file_path: 'a.txt' });
      }
      if (callNum === 2) {
        return writeSseTextResponse(res, 'truncated', { finishReason: 'length' });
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
          messages: [{ role: 'user', content: 'short' }],
        }),
      });
      assert.equal(r2.status, 200);
      const sse2 = await r2.text();
      assert.ok(sse2.includes('"finish_reason":"length"'));
      assert.equal(mock.requests.length, 2);
      assert.equal(mock.mainRequests.length, 1);
    } finally {
      await mock.close();
    }
  });

  it('verifies prefix stability, append-only immutability, turn-tail additionalContexts reminders, and denied-call isolation', () => {
    const stableRequests = [
      {
        messages: [
          { role: 'system', content: 'base\nMODULATOR_DSH_START' },
          { role: 'user', content: [{ type: 'text', text: 'go' }] },
        ],
      },
      {
        messages: [
          { role: 'system', content: 'base\nMODULATOR_DSH_START' },
          { role: 'user', content: [{ type: 'text', text: 'go' }] },
          { role: 'assistant', content: null, tool_calls: [{ id: 'c_read' }] },
          { role: 'tool', tool_call_id: 'c_read', content: 'line two' },
          { role: 'user', content: [{ type: 'text', text: '[NOTE_READ]' }] },
        ],
      },
      {
        messages: [
          { role: 'system', content: 'base\nMODULATOR_DSH_START' },
          { role: 'user', content: [{ type: 'text', text: 'go' }] },
          { role: 'assistant', content: null, tool_calls: [{ id: 'c_read' }] },
          { role: 'tool', tool_call_id: 'c_read', content: 'line two' },
          { role: 'user', content: [{ type: 'text', text: '[NOTE_READ]' }] },
          { role: 'assistant', content: null, tool_calls: [{ id: 'c_edit' }] },
          { role: 'tool', tool_call_id: 'c_edit', content: 'Error: old_string not found' },
          { role: 'user', content: [{ type: 'text', text: '[NOTE_EDIT_ERR]' }] },
        ],
      },
    ];

    const prefixOk = checkPrefixStability(stableRequests, 'MODULATOR_DSH_START');
    assert.equal(prefixOk.ok, true);
    assert.equal(prefixOk.system_prefix_stable, true);
    assert.equal(prefixOk.earlier_messages_immutable, true);

    const deliveryOk = checkTurnTailReminders(
      stableRequests,
      [
        { label: 'read', requestIndex: 1, toolCallId: 'c_read', token: '[NOTE_READ]', expectedOutput: 'line two' },
        { label: 'edit_err', requestIndex: 2, toolCallId: 'c_edit', token: '[NOTE_EDIT_ERR]', expectedOutput: 'old_string' },
      ],
      { forbiddenTokens: ['[DENIED_LEAK]'] },
    );
    assert.equal(deliveryOk.ok, true);
    assert.deepEqual(deliveryOk.forbidden_tokens_observed, []);

    // Mutating earlier history fails prefix stability
    const mutated = structuredClone(stableRequests);
    mutated[2].messages[3].content = 'mutated';
    assert.equal(checkPrefixStability(mutated, 'MODULATOR_DSH_START').ok, false);

    // Changing system prompt prefix fails stability
    const drifted = structuredClone(stableRequests);
    drifted[1].messages[0].content = 'base\nMODULATOR_DSH_START\nextra';
    assert.equal(checkPrefixStability(drifted, 'MODULATOR_DSH_START').system_prefix_stable, false);

    // Forbidden token from a denied call fails delivery
    const leaked = structuredClone(stableRequests);
    leaked[1].messages.push({ role: 'user', content: [{ type: 'text', text: '[DENIED_LEAK]' }] });
    const leakResult = checkTurnTailReminders(
      leaked,
      [{ label: 'read', requestIndex: 1, toolCallId: 'c_read', token: '[NOTE_READ]' }],
      { forbiddenTokens: ['[DENIED_LEAK]'] },
    );
    assert.equal(leakResult.ok, false);
    assert.deepEqual(leakResult.forbidden_tokens_observed, ['[DENIED_LEAK]']);

    // Duplicate token in later history fails delivery
    const dup = structuredClone(stableRequests);
    dup[2].messages.at(-1).content = [{ type: 'text', text: '[NOTE_EDIT_ERR] [NOTE_READ]' }];
    assert.equal(
      checkTurnTailReminders(dup, [{ label: 'read', requestIndex: 1, toolCallId: 'c_read', token: '[NOTE_READ]' }]).ok,
      false,
    );
  });

  it('validates output-rewrite placement outside checkout, error status preservation, and zero double-spilling', (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-rewrite-unit-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const proj = join(dir, 'proj');
    const scratch = join(dir, 'external-scratch');
    mkdirSync(proj);
    mkdirSync(scratch);
    writeFileSync(join(proj, 'sample.txt'), 'alpha\n');

    const largeOriginal = 'payload line\n'.repeat(100);
    const largeArtifact = join(scratch, 'big.txt');
    const errorArtifact = join(scratch, 'err.txt');
    writeFileSync(largeArtifact, largeOriginal);
    writeFileSync(errorArtifact, 'Error: old_string was not found');

    assert.equal(isPathOutsideCheckout(proj, largeArtifact), true);
    assert.equal(isPathOutsideCheckout(proj, join(proj, 'inside.txt')), false);
    assert.equal(isPathOutsideCheckout(proj, proj), false);
    assert.equal(isPathOutsideCheckout(proj, join(proj, '..cache', 'output')), false);

    const baseArgs = {
      projectDir: proj,
      spillTrapDir: join(proj, '.dsh-spill-trap'),
      largeWireMessage: { role: 'tool', content: `[MODULATOR_OFFLOADED] call=p2_big_ok path=${largeArtifact}` },
      errorWireMessage: { role: 'tool', content: `[MODULATOR_OFFLOADED_ERROR] call=p2_err_edit code=FS_EDIT_NOT_FOUND path=${errorArtifact}` },
      largeArtifactPath: largeArtifact,
      errorArtifactPath: errorArtifact,
      expectedLargeContent: largeOriginal,
      expectedErrorSubstring: 'old_string',
      largeResultEvent: { isError: false, error: null },
      errorResultEvent: { isError: true, error: { info: { code: 'FS_EDIT_NOT_FOUND' } } },
      expectedErrorCode: 'FS_EDIT_NOT_FOUND',
    };

    const okRes = checkOutputRewrite(baseArgs);
    assert.equal(okRes.ok, true);
    assert.equal(okRes.error_status_preserved, true);
    assert.equal(okRes.spill_trap_untouched, true);

    // Dropping isError must fail
    assert.equal(checkOutputRewrite({ ...baseArgs, errorResultEvent: { isError: false } }).ok, false);

    // Double spill notice must fail
    assert.equal(
      checkOutputRewrite({
        ...baseArgs,
        largeWireMessage: {
          role: 'tool',
          content: `[MODULATOR_OFFLOADED] path=${largeArtifact} (omitted. Full formatted result stored at: /tmp/x)`,
        },
      }).ok,
      false,
    );

    // Artifact inside checkout must fail
    const insideArtifact = join(proj, 'leaked.txt');
    writeFileSync(insideArtifact, largeOriginal);
    assert.equal(
      checkOutputRewrite({
        ...baseArgs,
        largeArtifactPath: insideArtifact,
        largeWireMessage: { role: 'tool', content: `[MODULATOR_OFFLOADED] path=${insideArtifact}` },
      }).ok,
      false,
    );
  });

  it('validates side-effect prevention and parent/subagent refusal session attribution', (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-side-unit-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(join(dir, 'parent-allowed.txt'), 'parent permitted\n');
    writeFileSync(join(dir, 'subagent-allowed.txt'), 'subagent permitted\n');

    const pass = checkSideEffects(dir, {
      forbiddenPaths: ['pre-blocked.txt', 'guard-blocked.txt', 'subagent-blocked.txt'],
      expectedContents: {
        'parent-allowed.txt': 'parent permitted\n',
        'subagent-allowed.txt': 'subagent permitted\n',
      },
    });
    assert.equal(pass.ok, true);

    writeFileSync(join(dir, 'guard-blocked.txt'), 'leaked');
    const fail = checkSideEffects(dir, {
      forbiddenPaths: ['guard-blocked.txt'],
      expectedContents: { 'parent-allowed.txt': 'wrong' },
    });
    assert.equal(fail.ok, false);
    assert.deepEqual(fail.forbidden_observed, ['guard-blocked.txt']);
    assert.deepEqual(fail.wrong_contents, ['parent-allowed.txt']);

    const events = [
      { hook: 'pre-execute', sessionId: 'sess-parent', tool: 'bash', callId: 'p3_pre_blocked' },
      { hook: 'guard-deny', sessionId: 'sess-parent', tool: 'bash', callId: 'p3_guard_blocked' },
      { hook: 'pre-execute', sessionId: 'sess-parent', tool: 'write', callId: 'p3_parent_allowed' },
      { hook: 'pre-execute', sessionId: 'sess-parent', tool: 'subagent', callId: 'p3_spawn_sub' },
      { hook: 'guard-deny', sessionId: 'sess-child', tool: 'bash', callId: 'p3_sub_blocked' },
      { hook: 'pre-execute', sessionId: 'sess-child', tool: 'write', callId: 'p3_sub_allowed' },
    ];
    assert.deepEqual(checkRefusalSessions(events), { count: 2, ok: true });

    // Same session for child must fail
    const sameSession = structuredClone(events);
    sameSession[4].sessionId = 'sess-parent';
    sameSession[5].sessionId = 'sess-parent';
    assert.equal(checkRefusalSessions(sameSession).ok, false);
  });

  it('requires an explicit completed final event without errors or interruption', () => {
    const final = { type: 'final', reason: { kind: 'completed' } };
    const status = { type: 'status', phase: 'turn_end', reason: final.reason };
    for (const stdoutEvents of [[status], [status, { type: 'final' }], [{ type: 'error' }, final], [final, { raw: '{' }]]) {
      assert.equal(classifyDshSupervisedOutcome({ code: 0, stdoutEvents }).finish_status, 'error');
    }
    assert.equal(classifyDshSupervisedOutcome({
      code: 0, stdoutEvents: [final], signalSent: 'SIGTERM',
    }).finish_status, 'error');
  });

  it('compares every request in order and preserves differences in JSON whitespace', () => {
    const capture = (rawBody) => ({ method: 'POST', url: '/v1/chat/completions', rawBody });
    const example = capture('{"cwd":"/tmp/a/proj"}');
    const normalize = (requests) => normalizeRequestsForSilentComparison(requests, { replacePaths: ['/tmp/a', '/tmp/b'] });
    const baseline = normalize([example]);
    assert.equal(baseline, normalize([capture('{"cwd":"/tmp/b/proj"}')]));
    assert.notEqual(baseline, normalize([capture('{"cwd": "/tmp/a/proj"}')]));
    assert.notEqual(baseline, normalize([example, capture('{}')]));
    assert.notEqual(baseline, normalize([{ ...example, url: '/other' }]));
  });

  it('classifies normal, SIGINT (code 130), SIGTERM (code 0), and max-tokens outcomes and enforces Guarantee 2 in reports', () => {
    const accepted = classifyDshSupervisedOutcome({
      code: 0,
      stdoutEvents: [{ type: 'status', phase: 'step_start' }, { type: 'final', reason: { kind: 'completed' } }],
      pluginEvents: [{ type: 'turn/start' }, { type: 'turn/end', data: { reason: { kind: 'completed' } } }],
    });
    assert.equal(accepted.finish_status, 'accepted');

    const sigint = classifyDshSupervisedOutcome({
      code: 130,
      signal: null,
      signalSent: 'SIGINT',
      timedOut: false,
      stdoutEvents: [{ type: 'status', phase: 'step_start' }, { type: 'error', message: 'flush on a closed handle' }],
      pluginEvents: [{ type: 'turn/start' }, { type: 'turn/end', data: { reason: { kind: 'aborted', reason: { kind: 'disposed' } } } }],
    });
    assert.equal(sigint.finish_status, 'cancelled');

    const sigterm = classifyDshSupervisedOutcome({
      code: 0,
      signal: null,
      signalSent: 'SIGTERM',
      timedOut: true,
      stdoutEvents: [{ type: 'status', phase: 'step_start' }, { type: 'error', message: 'flush on a closed handle' }],
      pluginEvents: [{ type: 'turn/start' }, { type: 'turn/end', data: { reason: { kind: 'aborted', reason: { kind: 'disposed' } } } }],
    });
    assert.equal(sigterm.finish_status, 'timeout');

    const maxTok = classifyDshSupervisedOutcome({
      code: 1,
      stdoutEvents: [{ type: 'final', reason: { kind: 'max-tokens' } }],
    });
    assert.equal(maxTok.finish_status, 'max-tokens');

    const normalRun = (classified) => ({
      watchdog_expired: false,
      main_requests_captured: 2,
      read_fixture_returned: true,
      normalized_requests: 'matching captures',
      classified,
    });
    const pureClassified = classifyDshSupervisedOutcome({
      code: 0,
      stdoutEvents: [{ type: 'status', phase: 'step_start' }, { type: 'final', reason: { kind: 'completed' } }],
      pluginEvents: [],
    });

    const lifecycle = evaluateProbe4Lifecycle({
      normalSilent: normalRun(accepted),
      normalPure: normalRun(pureClassified),
      userAbort: { watchdog_expired: false, signal_sent_during_stream: 'SIGINT', classified: sigint },
      externalDeadline: { watchdog_expired: false, signal_sent_during_stream: 'SIGTERM', classified: sigterm },
    });
    assert.equal(lifecycle.passed_supervised, true);
    assert.equal(lifecycle.passed_standalone_plugin, false);
    assert.equal(lifecycle.sigterm_exited_zero_without_final_completed, true);

    // Distinct timeout reason in plugin WOULD allow standalone plugin pass
    const distinctTimeout = classifyDshSupervisedOutcome({
      code: 124,
      signalSent: 'SIGTERM',
      timedOut: true,
      stdoutEvents: [{ type: 'status', phase: 'step_start' }],
      pluginEvents: [{ type: 'turn/end', data: { reason: { kind: 'timeout' } } }],
    });
    const distinctLc = evaluateProbe4Lifecycle({
      normalSilent: normalRun(accepted),
      normalPure: normalRun(pureClassified),
      userAbort: { watchdog_expired: false, signal_sent_during_stream: 'SIGINT', classified: sigint },
      externalDeadline: { watchdog_expired: false, signal_sent_during_stream: 'SIGTERM', classified: distinctTimeout },
    });
    assert.equal(distinctLc.passed_standalone_plugin, true);
    for (const reason of [null, { kind: 'timeout', details: 'SIGINT' }]) {
      const ambiguous = evaluateProbe4Lifecycle({
        normalSilent: normalRun(accepted),
        normalPure: normalRun(pureClassified),
        userAbort: {
          watchdog_expired: false, signal_sent_during_stream: 'SIGINT',
          classified: { ...sigint, plugin_turn_end_reason: reason },
        },
        externalDeadline: { watchdog_expired: false, signal_sent_during_stream: 'SIGTERM', classified: distinctTimeout },
      });
      assert.equal(ambiguous.passed_standalone_plugin, false);
    }

    // Report enforces Guarantee 2 fail-closed flags
    const report = buildProbeReport({
      dshVersion: PINNED_DSH_VERSION,
      probe1: {
        passed: true,
        main_requests_captured: 5,
        post_execute_called_on_failed_edit: true,
        denied_call_skipped_execute: true,
        prefix_stability: { system_prefix_stable: true, earlier_messages_immutable: true },
        reminder_delivery: { details: [{ label: 'call_triggered_read', ok: true, found_count: 1, at_turn_tail: true }] },
      },
      probe2: {
        passed: true,
        original_large_output_bytes: 59800,
        rewritten_large_wire_bytes: 151,
        output_rewrite: {
          large_outside_checkout: true,
          error_outside_checkout: true,
          error_status_preserved: true,
          observed_error_code: 'FS_EDIT_NOT_FOUND',
          spill_trap_untouched: true,
        },
      },
      probe3: {
        passed: true,
        side_effects: { forbidden_observed: [], missing_required: [] },
        parent_saw_pre_execute_refusal: true,
        parent_saw_guard_refusal: true,
        subagent_saw_guard_refusal: true,
        distinct_plugin_sessions_intercepted: 2,
      },
      probe4: {
        passed_refuse_finish: true,
        passed_supervised_lifecycle: true,
        passed_standalone_cancel_observation: false,
        refuse_finish: { passed: true, main_requests_captured: 2, turn_stopping_invocations: 2, final_reason_kind: 'completed' },
        max_tokens_guard: { passed: true, final_reason_kind: 'max-tokens' },
        lifecycle,
      },
    });

    assert.equal(report.dsh_package, PINNED_DSH_PACKAGE);
    assert.equal(report.api_cost_usd, 0);
    assert.deepEqual(report.verified_headless_capabilities, {
      tell: true,
      change_input: false,
      change_output: true,
      refuse_call: true,
      refuse_finish: true,
      isolated_review: false,
      cancel_observation: false,
    });
    assert.equal(report.decision.full_parity, 'no-go');
    assert.equal(report.decision.narrow_headless_evaluation, 'conditional-go');
    const failedLifecycle = buildProbeReport({
      dshVersion: PINNED_DSH_VERSION,
      ...report.probes,
      probe4: { ...report.probes.probe4, passed_supervised_lifecycle: false },
    });
    assert.equal(failedLifecycle.decision.narrow_headless_evaluation, 'defer');
    assert.equal(report.decision.shipping_adapter_now, 'defer');
    assert.equal(report.decision.npm_workspace_split, 'no-keep-flat-repo');

    const text = formatProbeReportText(report);
    const md = formatProbeReportMarkdown(report);
    assert.ok(text.includes('Probe 1 (tell + prefix stability + error-path post-execute): PASS'));
    assert.ok(text.includes('Probe 2 (change_output outside checkout + error preservation): PASS'));
    assert.ok(text.includes('Probe 3 (refuse_call via pre-execute & ctx.tools.guard): PASS'));
    assert.ok(text.includes('refuse_finish=PASS | supervised_lifecycle=PASS | standalone_cancel=FAIL'));
    assert.ok(md.includes('# DeepSeek Harness (`dsh`) Runtime Probe Summary'));
  });

  it('parses CLI options strictly and validates --dsh-dir installations', (t) => {
    const parsed = parseCliArgs(['--json', '--timeout-ms', '8000', '--install-timeout-ms', '30000']);
    assert.equal(parsed.format, 'json');
    assert.equal(parsed.timeoutMs, 8000);
    assert.equal(parsed.installTimeoutMs, 30000);
    assert.throws(() => parseCliArgs(['--timeout-ms', '999']), /integer >= 1000/);
    assert.throws(() => parseCliArgs(['--install-timeout-ms', '1000']), /integer >= 5000/);
    assert.throws(() => parseCliArgs(['--dsh-dir', '--json']), /Missing value/);
    assert.throws(() => parseCliArgs(['--unknown']), /Unknown CLI argument/);

    const emptyDir = mkdtempSync(join(tmpdir(), 'dsh-resolve-empty-'));
    t.after(() => rmSync(emptyDir, { recursive: true, force: true }));
    assert.throws(() => resolveDshInstall(emptyDir), /dsh executable not found/);
  });

  it('stops a launcher worker holding the probe pipes open at the watchdog deadline', { skip: process.platform === 'win32' }, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-worker-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const bin = join(dir, 'dsh');
    writeFileSync(bin, `#!/bin/sh
(
  echo started > "$0.worker"
  sleep 1
  echo leaked > "$0.worker"
) &
exit 0
`, { mode: 0o700 });
    const result = await runProbe1Tell({ dshBin: bin, dshLlmUrl: 'file:///unused.js', timeoutMs: 500 });
    assert.equal(result.watchdog_expired, true);
    assert.equal(result.passed, false);
    // A surviving worker would write again even after the launcher and pipes close.
    await delay(1100);
    assert.equal(readFileSync(`${bin}.worker`, 'utf8').trim(), 'started');
  });

  it('rejects version drift, isolates child env and cleans up empty probe runs', { skip: process.platform === 'win32' }, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-stub-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const fakeInstall = join(dir, 'install');
    const binDir = join(fakeInstall, 'node_modules', '.bin');
    const llmDir = join(fakeInstall, 'node_modules', '@deepseek-ai', 'dsh-llm', 'lib');
    mkdirSync(binDir, { recursive: true });
    mkdirSync(llmDir, { recursive: true });
    writeFileSync(join(llmDir, 'index.js'), 'export const createUserMessage = (x) => x;\n');
    const bin = join(binDir, 'dsh');
    writeFileSync(
      bin,
      `#!/bin/sh
if [ -n "$OPENAI_API_KEY$DEEPSEEK_API_KEY$GIT_DIR" ]; then exit 9; fi
if [ "$1" = --version ]; then cat "$0.version"; fi
`,
      { mode: 0o700 },
    );
    writeFileSync(`${bin}.version`, '0.3.0-rc.4-stub');
    await assert.rejects(runAllProbes({ dshDir: fakeInstall }), /Expected @deepseek-ai.*0.3.0-rc.4-stub/);
    writeFileSync(`${bin}.version`, PINNED_DSH_VERSION);
    const workTmp = join(dir, 'tmp');
    mkdirSync(workTmp);
    const script = fileURLToPath(new URL('../scripts/dsh-probes.mjs', import.meta.url));
    const result = spawnSync(process.execPath, [script, '--dsh-dir', fakeInstall, '--json'], {
      env: {
        PATH: process.env.PATH,
        TMPDIR: workTmp,
        HOME: dir,
        GIT_DIR: join(dir, 'unexpected'),
        OPENAI_API_KEY: 'must-not-leak',
        DEEPSEEK_API_KEY: 'must-not-leak',
      },
      timeout: 10_000,
      encoding: 'utf8',
    });
    assert.equal(result.status, 1, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.dsh_version, PINNED_DSH_VERSION);
    assert.equal(report.probes.probe1.passed, false);
    assert.equal(report.probes.probe2.passed, false);
    assert.equal(report.probes.probe3.passed, false);
    assert.equal(report.probes.probe4.passed_refuse_finish, false);
    assert.deepEqual(readdirSync(workTmp), []);
  });

  it('executes live dsh Probes 1–4 when DSH_LIVE_PROBES=1 is set', { skip: process.env.DSH_LIVE_PROBES !== '1' }, async () => {
    const report = await runAllProbes();
    assert.equal(report.api_cost_usd, 0);
    assert.equal(report.dsh_version, PINNED_DSH_VERSION);
    assert.equal(report.probes.probe1.passed, true);
    assert.equal(report.probes.probe2.passed, true);
    assert.equal(report.probes.probe3.passed, true);
    assert.equal(report.probes.probe4.passed_refuse_finish, true);
    assert.equal(report.probes.probe4.passed_supervised_lifecycle, true);
    assert.equal(report.verified_headless_capabilities.tell, true);
    assert.equal(report.verified_headless_capabilities.change_output, true);
    assert.equal(report.verified_headless_capabilities.refuse_call, true);
    assert.equal(report.verified_headless_capabilities.refuse_finish, true);
    assert.equal(report.verified_headless_capabilities.change_input, false);
    assert.equal(report.verified_headless_capabilities.isolated_review, false);
    assert.equal(report.verified_headless_capabilities.cancel_observation, false);
  });
});
