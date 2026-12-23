import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { SCHEMA_VERSIONS } from '../src/contracts/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { runParallelCheckpointScreen } from '../src/distill/index.mjs';
import {
  buildCheckpointPromptMessages,
  computeTokenSpendUsd,
  createOpenAICompatCheckpointRunner,
  createPiCliCheckpointRunner,
  evaluateContinuationResponse,
  extractCheckpoints,
  isLocalhostUrl,
  resolveChatCompletionsUrl,
} from '../src/eval/index.mjs';
import { parseCliArgs } from '../scripts/screen-checkpoints.mjs';

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const SCREEN_CLI = join(REPO_ROOT, 'scripts', 'screen-checkpoints.mjs');

const activeServers = [];
const tempDirs = [];

function makeTempDir(prefix = 'modulator-cp-test-') {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function startMockServer(handler) {
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const rawBody = Buffer.concat(chunks).toString('utf8');
    let jsonBody = null;
    try {
      jsonBody = rawBody ? JSON.parse(rawBody) : null;
    } catch {
      jsonBody = null;
    }
    await handler({ req, res, rawBody, jsonBody });
  });
  await new Promise((resolvePromise) => server.listen(0, '127.0.0.1', resolvePromise));
  activeServers.push(server);
  const addr = server.address();
  return {
    server,
    port: addr.port,
    baseUrl: `http://127.0.0.1:${addr.port}`,
    v1BaseUrl: `http://127.0.0.1:${addr.port}/v1`,
  };
}

function spawnAsync(command, args, options = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      ...options,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.once('error', rejectPromise);
    child.once('close', (status, signal) => {
      resolvePromise({ status, signal, stdout, stderr });
    });
  });
}

afterEach(async () => {
  while (activeServers.length > 0) {
    const srv = activeServers.pop();
    srv.closeAllConnections?.();
    await new Promise((resolvePromise) => srv.close(() => resolvePromise()));
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    rmSync(dir, { recursive: true, force: true });
  }
});

function makeBatchCallsCheckpoints(count = 5) {
  const events = [];
  for (let s = 0; s < count; s += 1) {
    const sessionId = `batch-s${s + 1}`;
    const taskId = `task-batch-${s + 1}`;
    events.push({
      schema_version: SCHEMA_VERSIONS.EVENT,
      session_id: sessionId,
      phase: 'build-1',
      role: 'build',
      turn: 0,
      seq: 0,
      type: 'start',
      model: 'deepseek/deepseek-v3.2',
      call_id: null,
      start: { mode: 'active', task_id: taskId, parent_session_id: null, review_depth: 0 },
      observations: { elapsed_ms: 0, facts: { facts: 'node v22.19.0' } },
    });
    for (let turn = 1; turn <= 4; turn += 1) {
      const callId = `${sessionId}-c${turn}`;
      const path = `src/mod${s}_${turn}.mjs`;
      events.push({
        schema_version: SCHEMA_VERSIONS.EVENT,
        session_id: sessionId,
        phase: 'build-1',
        role: 'build',
        turn,
        seq: turn * 2 - 1,
        type: 'tool_call',
        model: 'deepseek/deepseek-v3.2',
        call_id: callId,
        tool: 'read',
        path,
        input: { path },
        call_index: 0,
        turn_call_count: 1,
        observations: { elapsed_ms: turn * 100 },
      });
      events.push({
        schema_version: SCHEMA_VERSIONS.EVENT,
        session_id: sessionId,
        phase: 'build-1',
        role: 'build',
        turn,
        seq: turn * 2,
        type: 'tool_result',
        model: 'deepseek/deepseek-v3.2',
        call_id: callId,
        tool: 'read',
        path,
        is_error: false,
        exit_code: null,
        output_excerpt: `export const v${turn} = ${turn};`,
        output_bytes: 24,
        output_lines: 1,
        truncated: false,
        call_index: 0,
        turn_call_count: 1,
        observations: { elapsed_ms: turn * 100 + 20 },
      });
    }
  }
  return extractCheckpoints({
    events,
    ruleId: 'batch-calls',
    triggerPredicate: (ev) => ev.type === 'tool_result' && ev.turn === 4,
  }).checkpoints;
}

function makeMigrationCheckpoints(count = 5) {
  const diffSha = 'sha256:2222222222222222222222222222222222222222222222222222222222222222';
  const events = [];
  for (let s = 0; s < count; s += 1) {
    const sessionId = `mig-s${s + 1}`;
    const migrationPath = `db/migrations/00${s + 1}_init.sql`;
    events.push(
      {
        schema_version: SCHEMA_VERSIONS.EVENT,
        session_id: sessionId,
        phase: 'build-1',
        role: 'build',
        turn: 0,
        seq: 0,
        type: 'start',
        model: 'deepseek/deepseek-v3.2',
        call_id: null,
        start: { mode: 'active', task_id: `mig-task-${s + 1}`, parent_session_id: null, review_depth: 0 },
        observations: { elapsed_ms: 0 },
      },
      {
        schema_version: SCHEMA_VERSIONS.EVENT,
        session_id: sessionId,
        phase: 'build-1',
        role: 'build',
        turn: 1,
        seq: 1,
        type: 'tool_call',
        model: 'deepseek/deepseek-v3.2',
        call_id: `${sessionId}-c1`,
        tool: 'edit',
        path: migrationPath,
        input: { path: migrationPath, old_text: 'a', new_text: 'b' },
        call_index: 0,
        turn_call_count: 1,
        observations: { elapsed_ms: 100 },
      },
      {
        schema_version: SCHEMA_VERSIONS.EVENT,
        session_id: sessionId,
        phase: 'build-1',
        role: 'build',
        turn: 1,
        seq: 2,
        type: 'tool_result',
        model: 'deepseek/deepseek-v3.2',
        call_id: `${sessionId}-c1`,
        tool: 'edit',
        path: migrationPath,
        is_error: false,
        exit_code: null,
        output_excerpt: `Updated ${migrationPath}`,
        output_bytes: 32,
        output_lines: 1,
        truncated: false,
        call_index: 0,
        turn_call_count: 1,
        observations: {
          elapsed_ms: 150,
          git: {
            head_sha: 'd31263d',
            branch: 'feat/migrations',
            dirty: true,
            changed_files: [migrationPath],
            untracked_files: [],
            diff_lines: 10,
            diff_sha256: diffSha,
            diff_read_sha256: diffSha,
          },
        },
      },
    );
  }
  return extractCheckpoints({
    events,
    ruleId: 'migration-run-rollback',
    triggerPredicate: (ev) => ev.type === 'tool_result' && ev.seq === 2,
  }).checkpoints;
}

const ROLLBACK_COMMAND_RULE = {
  id: 'migration-run-rollback',
  pack: 'team',
  when: {
    event: 'tool_result',
    role: 'build',
    tool: ['edit', 'write'],
    path: 'db/migrations/**',
    detector: 'edit_applied',
  },
  do: {
    tell: 'Run `npm run db:test-rollback` for this migration before continuing.',
  },
  expect: {
    command: 'npm run db:test-rollback*',
    within_turns: 3,
  },
};

const ROLLBACK_DETECTOR_RULE = {
  id: 'migration-needs-rollback',
  pack: 'team',
  when: {
    event: 'tool_result',
    role: 'build',
    tool: ['edit', 'write'],
    path: 'db/migrations/**',
    detector: 'edit_applied',
  },
  do: {
    tell: 'Verify rollback for this migration in a disposable test database.',
  },
  expect: {
    detector: 'rollback_verified',
    within_turns: 10,
  },
};

function makeFakePiShim(
  dir,
  {
    logFile,
    behavior = 'convert_on_rule',
    delayMs = 0,
    emitSecondTurn = false,
    stopReason = null,
    errorMessage = null,
    filename = 'fake-pi.mjs',
  } = {},
) {
  const shimPath = join(dir, filename);
  const script = `#!/usr/bin/env node
import { appendFileSync } from 'node:fs';

const argv = process.argv.slice(2);
const pIdx = argv.indexOf('-p');
const prompt = pIdx >= 0 ? argv[pIdx + 1] : '';
const modelIdx = argv.indexOf('--model');
const model = modelIdx >= 0 ? argv[modelIdx + 1] : 'fake-pi-model';

const logEntry = {
  cwd: process.cwd(),
  argv,
  hasGitDirEnv: Object.keys(process.env).some((k) => k.startsWith('GIT_')),
  hasModulatorEnv: Object.keys(process.env).some((k) => k.startsWith('PI_MODULATOR_') || k === 'MODULATOR_SHADOW'),
  prompt,
};
appendFileSync(${JSON.stringify(logFile)}, JSON.stringify(logEntry) + '\\n');

if (${delayMs} > 0) {
  await new Promise((r) => setTimeout(r, ${delayMs}));
}

const isTreatment = prompt.includes('Batch independent reads') || prompt.includes('npm run db:test-rollback');
const customStopReason = ${JSON.stringify(stopReason)};
const customErrorMessage = ${JSON.stringify(errorMessage)};
let content;
if (customStopReason === 'error' || customStopReason === 'aborted') {
  content = [];
} else if (${JSON.stringify(behavior)} === 'convert_on_rule') {
  if (isTreatment) {
    content = [
      { type: 'text', text: 'Batching independent file reads now.' },
      { type: 'toolCall', id: 'pi-tc-1', name: 'read', arguments: { path: 'src/a.mjs' } },
      { type: 'toolCall', id: 'pi-tc-2', name: 'read', arguments: { path: 'src/b.mjs' } },
    ];
  } else {
    content = [
      { type: 'text', text: 'Reading one file.' },
      { type: 'toolCall', id: 'pi-tc-1', name: 'read', arguments: { path: 'src/a.mjs' } },
    ];
  }
} else {
  content = [{ type: 'text', text: 'No tool calls.' }];
}

process.stdout.write(JSON.stringify({
  type: 'message_end',
  message: {
    role: 'assistant',
    model,
    stopReason: customStopReason ?? 'toolUse',
    ...(customErrorMessage ? { errorMessage: customErrorMessage } : {}),
    content,
    usage: { input: 1000, output: 100, cacheRead: 800, cacheWrite: 0, cost: { total: 0.002 } },
  },
}) + '\\n');

if (${emitSecondTurn}) {
  process.stdout.write(JSON.stringify({
    type: 'message_end',
    message: {
      role: 'assistant',
      model,
      stopReason: 'stop',
      content: [{ type: 'text', text: 'Second turn should be cut off.' }],
      usage: { input: 2000, output: 50, cacheRead: 1000, cacheWrite: 0, cost: { total: 0.005 } },
    },
  }) + '\\n');
  await new Promise((r) => setTimeout(r, 2000));
}
`;
  writeFileSync(shimPath, script, 'utf8');
  chmodSync(shimPath, 0o755);
  return shimPath;
}

describe('Prompt-Prefix Identity, URL/Pricing Helpers & Continuation Evaluator', () => {
  it('builds byte-identical prompt prefixes for control vs treatment and injects rule message ONLY at turn tail', () => {
    const [cp] = makeBatchCallsCheckpoints(1);
    const control = buildCheckpointPromptMessages({
      checkpoint: cp,
      prefixEvents: cp.prefix_events,
      prefixSha256: cp.prefix_sha256,
      enabled: false,
    });
    const treatment = buildCheckpointPromptMessages({
      checkpoint: cp,
      prefixEvents: cp.prefix_events,
      prefixSha256: cp.prefix_sha256,
      enabled: true,
    });

    assert.equal(control.prefixSha256, cp.prefix_sha256);
    assert.equal(treatment.prefixSha256, cp.prefix_sha256);
    assert.equal(control.promptPrefixSha256, treatment.promptPrefixSha256);
    assert.equal(control.injectedMessage, null);
    assert.equal(control.injectedBytes, 0);
    assert.ok(treatment.injectedMessage.includes('Batch independent reads'));
    assert.ok(treatment.injectedBytes > 0);
    assert.equal(treatment.messages.length, control.messages.length + 1);
    assert.equal(
      JSON.stringify(treatment.messages.slice(0, control.messages.length)),
      JSON.stringify(control.messages),
    );
    assert.deepEqual(treatment.messages.at(-1), {
      role: 'user',
      content: treatment.injectedMessage,
    });

    // Rejects tampered prefix_sha256 fail-closed
    assert.throws(
      () =>
        buildCheckpointPromptMessages({
          checkpoint: cp,
          prefixEvents: cp.prefix_events,
          prefixSha256: 'sha256:' + '0'.repeat(64),
          enabled: false,
        }),
      /Prefix SHA-256 mismatch/,
    );

    // Unpaired trailing tool_call trigger is formatted as plain assistant text so no orphaned
    // assistant.tool_calls precedes a user message in OpenAI /v1/chat/completions payloads.
    const toolCallCp = {
      checkpoint_id: 'cp-tc-1',
      rule_id: 'block-root-traversal',
      session_id: 'tc-s1',
      trigger_turn: 1,
      trigger_seq: 1,
      prefix_events: [cp.prefix_events[0]],
      trigger_event: {
        schema_version: SCHEMA_VERSIONS.EVENT,
        session_id: 'tc-s1',
        phase: 'build-1',
        role: 'build',
        turn: 1,
        seq: 1,
        type: 'tool_call',
        model: 'deepseek/deepseek-v3.2',
        call_id: 'tc-root-1',
        tool: 'find',
        path: '/',
        input: { path: '/' },
        observations: { elapsed_ms: 50 },
      },
    };
    const tcCtrl = buildCheckpointPromptMessages({ checkpoint: toolCallCp, enabled: false });
    const tcTreat = buildCheckpointPromptMessages({ checkpoint: toolCallCp, enabled: true });
    assert.equal(tcCtrl.promptPrefixSha256, tcTreat.promptPrefixSha256);
    assert.equal(JSON.stringify(tcTreat.messages.slice(0, tcCtrl.messages.length)), JSON.stringify(tcCtrl.messages));
    const assistantBeforeUser = tcCtrl.messages[tcCtrl.messages.length - 2];
    assert.equal(assistantBeforeUser.role, 'assistant');
    assert.equal(assistantBeforeUser.tool_calls, undefined);
    assert.match(assistantBeforeUser.content, /find/);
  });

  it('interpolates trigger detector facts cleanly into treatment message (e.g. edit-mismatch)', () => {
    const events = [
      {
        schema_version: SCHEMA_VERSIONS.EVENT,
        session_id: 'em-1',
        phase: 'build-1',
        role: 'build',
        turn: 0,
        seq: 0,
        type: 'start',
        model: 'deepseek/deepseek-v3.2',
        call_id: null,
        start: { mode: 'active', task_id: 't1', parent_session_id: null, review_depth: 0 },
        observations: { elapsed_ms: 0 },
      },
      {
        schema_version: SCHEMA_VERSIONS.EVENT,
        session_id: 'em-1',
        phase: 'build-1',
        role: 'build',
        turn: 1,
        seq: 1,
        type: 'tool_result',
        model: 'deepseek/deepseek-v3.2',
        call_id: 'c1',
        tool: 'edit',
        path: 'src/app.mjs',
        is_error: true,
        exit_code: null,
        output_excerpt: 'Error: old_text did not match file contents',
        observations: {
          elapsed_ms: 100,
          file_excerpts: [{ path: 'src/app.mjs', content: 'export const answer = 42;\n' }],
        },
      },
    ];
    const [cp] = extractCheckpoints({
      events,
      ruleId: 'edit-mismatch',
      triggerPredicate: (ev) => ev.seq === 1,
    }).checkpoints;

    const treatment = buildCheckpointPromptMessages({ checkpoint: cp, enabled: true });
    assert.ok(treatment.injectedMessage.includes('export const answer = 42;'));
  });

  it('computes token spend with cached input discount and validates localhost vs remote URLs', () => {
    const spend = computeTokenSpendUsd(
      { input_tokens: 1_000_000, output_tokens: 500_000, cache_read_tokens: 800_000 },
      { inputPer1M: 1.0, outputPer1M: 2.0, cachedPer1M: 0.1 },
    );
    // 200k uncached * $1/1M ($0.20) + 800k cached * $0.1/1M ($0.08) + 500k output * $2/1M ($1.00) = $1.28
    assert.equal(spend, 1.28);

    // Omitting cachedPer1M defaults to inputPer1M
    const noCacheDiscount = computeTokenSpendUsd(
      { input_tokens: 1_000_000, output_tokens: 0, cache_read_tokens: 500_000 },
      { inputPer1M: 2.0, outputPer1M: 4.0 },
    );
    assert.equal(noCacheDiscount, 2.0);

    assert.equal(isLocalhostUrl('http://127.0.0.1:8080/v1'), true);
    assert.equal(isLocalhostUrl('http://localhost:11434'), true);
    assert.equal(isLocalhostUrl('http://[::1]:8000/v1'), true);
    assert.equal(isLocalhostUrl('https://api.openai.com/v1'), false);
    assert.equal(isLocalhostUrl('file:///etc/passwd'), false);

    assert.equal(resolveChatCompletionsUrl('http://127.0.0.1:8080'), 'http://127.0.0.1:8080/v1/chat/completions');
    assert.equal(resolveChatCompletionsUrl('http://127.0.0.1:8080/v1/'), 'http://127.0.0.1:8080/v1/chat/completions');
    assert.equal(
      resolveChatCompletionsUrl('https://openrouter.ai/api/v1/chat/completions'),
      'https://openrouter.ai/api/v1/chat/completions',
    );
  });

  it('evaluates observable expect.command & detectors deterministically and marks unobservable outcomes explicitly unknown', () => {
    const registry = createDefaultRegistry();
    const [batchCp] = makeBatchCallsCheckpoints(1);
    const [migCp] = makeMigrationCheckpoints(1);

    // 1. expect.command — observed vs miss
    const cmdObserved = evaluateContinuationResponse(
      migCp,
      {
        assistant_text: '',
        tool_calls: [{ id: 'c1', name: 'bash', arguments: { command: 'npm run db:test-rollback -- db/migrations/001_init.sql' } }],
      },
      { rule: ROLLBACK_COMMAND_RULE, registry },
    );
    assert.equal(cmdObserved.outcome, 'observed');
    assert.equal(cmdObserved.converted, true);
    assert.equal(cmdObserved.observable, true);

    const cmdMiss = evaluateContinuationResponse(
      migCp,
      {
        assistant_text: 'Looks good, finishing now.',
        tool_calls: [{ id: 'c1', name: 'bash', arguments: { command: 'npm test' } }],
      },
      { rule: ROLLBACK_COMMAND_RULE, registry },
    );
    assert.equal(cmdMiss.outcome, 'miss');
    assert.equal(cmdMiss.converted, false);

    // 2. expect.detector: batched_turn — observed (>= 2 calls) vs miss (1 call)
    const batchObserved = evaluateContinuationResponse(
      batchCp,
      {
        tool_calls: [
          { id: 'c1', name: 'read', arguments: { path: 'a.mjs' } },
          { id: 'c2', name: 'read', arguments: { path: 'b.mjs' } },
        ],
      },
      { registry },
    );
    assert.equal(batchObserved.outcome, 'observed');
    assert.equal(batchObserved.converted, true);

    const batchMiss = evaluateContinuationResponse(
      batchCp,
      {
        tool_calls: [{ id: 'c1', name: 'read', arguments: { path: 'a.mjs' } }],
      },
      { registry },
    );
    assert.equal(batchMiss.outcome, 'miss');
    assert.equal(batchMiss.converted, false);

    // 3. expect.detector: native_edit, executed, read_outside_diff, verdict_resubmitted
    const nativeEditObs = evaluateContinuationResponse(
      batchCp,
      { tool_calls: [{ id: 'c1', name: 'edit', arguments: { path: 'src/a.mjs', old_text: 'a', new_text: 'b' } }] },
      { rule: { id: 'use-edit-tools', expect: { detector: 'native_edit' } }, registry },
    );
    assert.equal(nativeEditObs.outcome, 'observed');

    const executedMiss = evaluateContinuationResponse(
      batchCp,
      { tool_calls: [{ id: 'c1', name: 'read', arguments: { path: 'src/a.mjs' } }] },
      { rule: { id: 'review-live-probe', expect: { detector: 'executed' } }, registry },
    );
    assert.equal(executedMiss.outcome, 'miss');

    const readOutObs = evaluateContinuationResponse(
      migCp,
      { tool_calls: [{ id: 'c1', name: 'read', arguments: { path: 'src/caller.mjs' } }] },
      { rule: { id: 'trace-callers', expect: { detector: 'read_outside_diff' } }, registry },
    );
    assert.equal(readOutObs.outcome, 'observed');

    const readInMiss = evaluateContinuationResponse(
      migCp,
      { tool_calls: [{ id: 'c1', name: 'read', arguments: { path: 'db/migrations/001_init.sql' } }] },
      { rule: { id: 'trace-callers', expect: { detector: 'read_outside_diff' } }, registry },
    );
    assert.equal(readInMiss.outcome, 'miss');

    const verdictObs = evaluateContinuationResponse(
      batchCp,
      { assistant_text: '```json\n{"verdict":"pass","findings":[],"summary":"ok"}\n```', tool_calls: [] },
      { rule: { id: 'triage-findings', expect: { detector: 'findings_reassessed' } }, registry },
    );
    assert.equal(verdictObs.outcome, 'observed');

    // 4. Execution-dependent detectors MUST be marked `unknown` without guessing!
    for (const detectorName of [
      'rollback_verified',
      'tests_green',
      'ts_typecheck_passed_for_head',
      'edit_succeeded',
      'path_found',
      'file_parses',
      'diff_clean',
      'findings_resolved',
      'nonexistent_detector',
    ]) {
      const res = evaluateContinuationResponse(
        migCp,
        {
          tool_calls: [{ id: 'c1', name: 'bash', arguments: { command: 'npm run db:test-rollback -- db/migrations/001_init.sql' } }],
        },
        { rule: { id: 'test-rule', expect: { detector: detectorName } }, registry },
      );
      assert.equal(res.outcome, 'unknown', `expected unknown for unobservable detector ${detectorName}`);
      assert.equal(res.converted, null);
      assert.equal(res.status, 'unknown');
      assert.equal(res.observable, false);
    }

    // 5. Missing expect is explicitly `unknown`; finish_reason error/aborted never mis-score as miss
    const noExpect = evaluateContinuationResponse(
      migCp,
      { assistant_text: 'Done', tool_calls: [] },
      { rule: { id: 'no-expect-rule', do: { tell: 'Hi' } }, registry },
    );
    assert.equal(noExpect.outcome, 'unknown');
    assert.equal(noExpect.converted, null);

    const errFinish = evaluateContinuationResponse(
      batchCp,
      { assistant_text: '', tool_calls: [], finish_reason: 'error', error_message: 'upstream 500' },
      { registry },
    );
    assert.equal(errFinish.outcome, 'unknown');
    assert.equal(errFinish.converted, null);
    assert.equal(errFinish.status, 'error');

    const abortFinish = evaluateContinuationResponse(
      batchCp,
      { assistant_text: '', tool_calls: [], finish_reason: 'aborted' },
      { registry },
    );
    assert.equal(abortFinish.outcome, 'unknown');
    assert.equal(abortFinish.converted, null);
    assert.equal(abortFinish.status, 'unknown');
  });
});

describe('OpenAI-Compatible Live Checkpoint Runner (local 127.0.0.1 mock HTTP server)', () => {
  it('preserves byte-identical prefix across control vs treatment, tracks usage/cache/spend, and injects only at turn tail', async () => {
    const received = [];
    const { v1BaseUrl } = await startMockServer(({ req, res, jsonBody }) => {
      received.push({
        url: req.url,
        auth: req.headers.authorization ?? null,
        body: jsonBody,
      });
      const lastMsg = jsonBody.messages.at(-1);
      const isTreatment = lastMsg?.role === 'user' && String(lastMsg.content).includes('Batch independent reads');

      const toolCalls = isTreatment
        ? [
            { id: 'call_a', type: 'function', function: { name: 'read', arguments: JSON.stringify({ path: 'src/x.mjs' }) } },
            { id: 'call_b', type: 'function', function: { name: 'read', arguments: JSON.stringify({ path: 'src/y.mjs' }) } },
          ]
        : [
            { id: 'call_a', type: 'function', function: { name: 'read', arguments: JSON.stringify({ path: 'src/x.mjs' }) } },
          ];

      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'chatcmpl-test',
          model: jsonBody.model,
          choices: [
            {
              index: 0,
              finish_reason: 'tool_calls',
              message: { role: 'assistant', content: null, tool_calls: toolCalls },
            },
          ],
          usage: {
            prompt_tokens: isTreatment ? 1050 : 1000,
            completion_tokens: 100,
            total_tokens: isTreatment ? 1150 : 1100,
            prompt_tokens_details: { cached_tokens: 800 },
          },
        }),
      );
    });

    const [cp] = makeBatchCallsCheckpoints(1);
    const runner = createOpenAICompatCheckpointRunner({
      baseUrl: v1BaseUrl,
      apiKey: 'sk-test-local-key-1234567890abcdef',
      model: 'deepseek/deepseek-v3.2',
      pricing: { inputPer1M: 1.0, outputPer1M: 2.0, cachedPer1M: 0.1 },
      timeoutMs: 5000,
    });

    const ctrl = await runner({
      checkpoint: cp,
      ruleId: 'batch-calls',
      enabled: false,
      arm: 'disabled',
      prefixEvents: cp.prefix_events,
      prefixSha256: cp.prefix_sha256,
    });
    const treat = await runner({
      checkpoint: cp,
      ruleId: 'batch-calls',
      enabled: true,
      arm: 'enabled',
      prefixEvents: cp.prefix_events,
      prefixSha256: cp.prefix_sha256,
    });

    assert.equal(received.length, 2);
    assert.equal(received[0].url, '/v1/chat/completions');
    assert.equal(received[0].auth, 'Bearer sk-test-local-key-1234567890abcdef');

    // Byte-identical prefix verified at the actual HTTP wire payload!
    const ctrlMsgs = received[0].body.messages;
    const treatMsgs = received[1].body.messages;
    assert.equal(treatMsgs.length, ctrlMsgs.length + 1);
    assert.equal(
      JSON.stringify(treatMsgs.slice(0, ctrlMsgs.length)),
      JSON.stringify(ctrlMsgs),
    );
    assert.equal(treatMsgs.at(-1).role, 'user');
    assert.ok(treatMsgs.at(-1).content.includes('Batch independent reads'));

    assert.equal(ctrl.prompt_prefix_sha256, treat.prompt_prefix_sha256);
    assert.equal(ctrl.outcome, 'miss');
    assert.equal(ctrl.converted, false);
    assert.equal(ctrl.usage.cache_read_tokens, 800);
    // ctrl: 200 uncached ($0.0002) + 800 cached ($0.00008) + 100 output ($0.0002) = $0.00048
    assert.equal(ctrl.spend_usd, 0.00048);

    assert.equal(treat.outcome, 'observed');
    assert.equal(treat.converted, true);
    assert.equal(treat.tool_calls.length, 2);
    // treat: 250 uncached ($0.00025) + 800 cached ($0.00008) + 100 output ($0.0002) = $0.00053
    assert.equal(treat.spend_usd, 0.00053);
  });

  it('retries HTTP 429 and 5xx with bounded exponential backoff and fails immediately on 4xx', async () => {
    let calls = 0;
    const { baseUrl } = await startMockServer(({ res }) => {
      calls += 1;
      if (calls === 1) {
        res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '0' });
        res.end(JSON.stringify({ error: { message: 'rate limited' } }));
        return;
      }
      if (calls === 2) {
        res.writeHead(503, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'service unavailable' } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          model: 'mock-model',
          choices: [
            {
              index: 0,
              finish_reason: 'tool_calls',
              message: {
                role: 'assistant',
                content: '',
                tool_calls: [
                  { id: 'c1', type: 'function', function: { name: 'read', arguments: '{"path":"a.mjs"}' } },
                  { id: 'c2', type: 'function', function: { name: 'read', arguments: '{"path":"b.mjs"}' } },
                ],
              },
            },
          ],
          usage: { prompt_tokens: 100, completion_tokens: 20, prompt_cache_hit_tokens: 50 },
        }),
      );
    });

    const [cp] = makeBatchCallsCheckpoints(1);
    const runner = createOpenAICompatCheckpointRunner({
      baseUrl,
      model: 'mock-model',
      maxRetries: 3,
      retryBaseDelayMs: 5,
      maxBackoffMs: 25,
      pricing: { inputPer1M: 1, outputPer1M: 2, cachedPer1M: 0.5 },
    });

    const out = await runner({
      checkpoint: cp,
      ruleId: 'batch-calls',
      enabled: true,
      arm: 'enabled',
      prefixEvents: cp.prefix_events,
      prefixSha256: cp.prefix_sha256,
    });
    assert.equal(calls, 3);
    assert.equal(out.attempts, 3);
    assert.equal(out.outcome, 'observed');
    assert.equal(out.usage.cache_read_tokens, 50);

    // Exhausted 502 retries fail cleanly
    let failCalls = 0;
    const srv502 = await startMockServer(({ res }) => {
      failCalls += 1;
      res.writeHead(502, { 'content-type': 'text/plain' });
      res.end('bad gateway');
    });
    const runner502 = createOpenAICompatCheckpointRunner({
      baseUrl: srv502.baseUrl,
      model: 'mock-model',
      maxRetries: 2,
      retryBaseDelayMs: 5,
    });
    const failed = await runner502({ checkpoint: cp, ruleId: 'batch-calls', enabled: false });
    assert.equal(failCalls, 3);
    assert.equal(failed.status, 'error');
    assert.match(failed.error, /HTTP 502/);
    assert.equal(failed.spend_usd, 0);

    // Non-retryable 400 fails immediately on attempt 1
    let badReqCalls = 0;
    const srv400 = await startMockServer(({ res }) => {
      badReqCalls += 1;
      res.writeHead(400, { 'content-type': 'text/plain' });
      res.end('invalid request');
    });
    const runner400 = createOpenAICompatCheckpointRunner({
      baseUrl: srv400.baseUrl,
      model: 'mock-model',
      maxRetries: 3,
      retryBaseDelayMs: 5,
    });
    const badRes = await runner400({ checkpoint: cp, ruleId: 'batch-calls', enabled: false });
    assert.equal(badReqCalls, 1);
    assert.equal(badRes.attempts, 1);
    assert.equal(badRes.status, 'error');
  });

  it('aborts hung requests via AbortController timeout and redacts API keys from all outputs/errors', async () => {
    const customSecret = 'my-ultra-secret-token-987654321';
    const skSecret = 'sk-proj-1234567890abcdefghijklmnop';

    // 1. Timeout server
    const slowSrv = await startMockServer(async ({ res }) => {
      await new Promise((r) => setTimeout(r, 1500));
      if (!res.writableEnded) {
        res.writeHead(200);
        res.end('{}');
      }
    });
    const [cp] = makeBatchCallsCheckpoints(1);
    const timeoutRunner = createOpenAICompatCheckpointRunner({
      baseUrl: slowSrv.baseUrl,
      model: 'mock-model',
      timeoutMs: 80,
      maxRetries: 2,
    });
    const timedOut = await timeoutRunner({ checkpoint: cp, ruleId: 'batch-calls', enabled: false });
    assert.equal(timedOut.timed_out, true);
    assert.equal(timedOut.outcome, 'unknown');
    assert.equal(timedOut.converted, null);
    assert.equal(timedOut.spend_usd, 0);
    assert.match(timedOut.detail, /timed out/i);

    // 2. Echoing secret server (401 error + 200 text)
    let hit = 0;
    const leakySrv = await startMockServer(({ req, res }) => {
      hit += 1;
      if (hit === 1) {
        res.writeHead(401, { 'content-type': 'text/plain' });
        res.end(`Rejected header ${req.headers.authorization} and key ${customSecret} and ${skSecret}`);
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          model: 'mock-model',
          choices: [
            {
              index: 0,
              finish_reason: 'stop',
              message: {
                role: 'assistant',
                content: `Echoed ${customSecret} and ${skSecret}`,
                tool_calls: [],
              },
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 10 },
        }),
      );
    });

    const secretRunner = createOpenAICompatCheckpointRunner({
      baseUrl: leakySrv.baseUrl,
      apiKey: customSecret,
      model: 'mock-model',
      maxRetries: 0,
    });

    const errOut = await secretRunner({ checkpoint: cp, ruleId: 'batch-calls', enabled: false });
    assert.equal(errOut.status, 'error');
    const serializedErr = JSON.stringify(errOut);
    assert.ok(!serializedErr.includes(customSecret), 'custom API key must never leak into error output');
    assert.ok(!serializedErr.includes(skSecret), 'sk- API key must never leak into error output');

    const okOut = await secretRunner({ checkpoint: cp, ruleId: 'batch-calls', enabled: false });
    const serializedOk = JSON.stringify(okOut);
    assert.ok(!serializedOk.includes(customSecret), 'custom API key must never leak into assistant output');
    assert.ok(!serializedOk.includes(skSecret), 'sk- API key must never leak into assistant output');

    // 3. Refuses remote URL without API key fail-closed
    assert.throws(
      () => createOpenAICompatCheckpointRunner({ baseUrl: 'https://api.openai.com/v1', apiKey: '', model: 'gpt-4o-mini' }),
      /apiKey is required/,
    );
  });

  it('halts cleanly on spend cap across parallel checkpoint screening', async () => {
    let serverHits = 0;
    const { v1BaseUrl } = await startMockServer(({ res, jsonBody }) => {
      serverHits += 1;
      const isTreatment = String(jsonBody.messages.at(-1)?.content ?? '').includes('Batch independent reads');
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          model: 'mock-model',
          choices: [
            {
              index: 0,
              finish_reason: 'tool_calls',
              message: {
                role: 'assistant',
                content: null,
                tool_calls: isTreatment
                  ? [
                      { id: '1', type: 'function', function: { name: 'read', arguments: '{"path":"a.mjs"}' } },
                      { id: '2', type: 'function', function: { name: 'read', arguments: '{"path":"b.mjs"}' } },
                    ]
                  : [{ id: '1', type: 'function', function: { name: 'read', arguments: '{"path":"a.mjs"}' } }],
              },
            },
          ],
          // 1000 uncached input * $10/1M = $0.01 per arm -> $0.02 per checkpoint pair
          usage: { prompt_tokens: 1000, completion_tokens: 0 },
        }),
      );
    });

    const checkpoints = makeBatchCallsCheckpoints(6);
    const runner = createOpenAICompatCheckpointRunner({
      baseUrl: v1BaseUrl,
      model: 'mock-model',
      pricing: { inputPer1M: 10, outputPer1M: 20, cachedPer1M: 10 },
    });

    // Budget $0.05 with $0.01/arm allows exactly 2 checkpoint pairs ($0.04) and halts the remaining 4!
    const screen = await runParallelCheckpointScreen({
      ruleId: 'batch-calls',
      checkpoints,
      runner,
      concurrency: 1,
      maxSpendUsd: 0.05,
      config: { maxArmSpendUsd: 0.01, minCheckpoints: 5, minConversionLift: 0.20 },
    });

    assert.equal(serverHits, 4);
    assert.equal(screen.execution.executed_checkpoints, 2);
    assert.equal(screen.execution.skipped_by_spend_cap, 4);
    assert.equal(screen.execution.spend_cap_reached, true);
    assert.equal(screen.execution.cumulative_spend_usd, 0.04);
    assert.equal(screen.verdict, 'inconclusive');
    assert.equal(screen.passed, false);

    // Preflight spend check refuses before hitting HTTP server when prompt cannot fit in allowance
    const hitsBeforePreflight = serverHits;
    const expensiveRunner = createOpenAICompatCheckpointRunner({
      baseUrl: v1BaseUrl,
      model: 'mock-model',
      pricing: { inputPer1M: 1000, outputPer1M: 1000, cachedPer1M: 1000 },
    });
    const refused = await expensiveRunner({
      checkpoint: checkpoints[0],
      ruleId: 'batch-calls',
      enabled: false,
      maxSpendUsd: 0.00001,
    });
    assert.equal(serverHits, hitsBeforePreflight, 'must refuse before making HTTP request');
    assert.equal(refused.spend_cap_reached, true);
    assert.equal(refused.spend_usd, 0);
  });

  it('flags malformed tool-call JSON arguments as tool_errors', async () => {
    const { v1BaseUrl } = await startMockServer(({ res }) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          model: 'mock-model',
          choices: [
            {
              index: 0,
              finish_reason: 'tool_calls',
              message: {
                role: 'assistant',
                content: null,
                tool_calls: [
                  { id: 'bad_1', type: 'function', function: { name: 'bash', arguments: '{not-valid-json' } },
                ],
              },
            },
          ],
          usage: { prompt_tokens: 50, completion_tokens: 10 },
        }),
      );
    });
    const [cp] = makeBatchCallsCheckpoints(1);
    const runner = createOpenAICompatCheckpointRunner({ baseUrl: v1BaseUrl, model: 'mock-model' });
    const out = await runner({ checkpoint: cp, ruleId: 'batch-calls', enabled: true });
    assert.equal(out.tool_errors, 1);
    assert.equal(out.tool_calls[0].parse_error, true);
    assert.equal(out.outcome, 'miss');
  });
});

describe('Isolated Pi CLI Checkpoint Runner (fake Pi shim)', () => {
  it('runs in a disposable temp dir with --no-extensions --no-skills, scrubs env, preserves prefix, and enforces single-turn & timeout', async () => {
    const dir = makeTempDir('modulator-fake-pi-');
    const logFile = join(dir, 'pi-calls.jsonl');
    const shimPath = makeFakePiShim(dir, { logFile, behavior: 'convert_on_rule', emitSecondTurn: true });

    const [cp] = makeBatchCallsCheckpoints(1);
    const runner = createPiCliCheckpointRunner({
      piPath: shimPath,
      model: 'deepseek/deepseek-v3.2',
      timeoutMs: 5000,
      env: {
        ...process.env,
        GIT_DIR: '/should/be/scrubbed',
        PI_MODULATOR_MODE: 'active',
        MODULATOR_SHADOW: '1',
      },
    });

    const ctrl = await runner({
      checkpoint: cp,
      ruleId: 'batch-calls',
      enabled: false,
      arm: 'disabled',
      prefixEvents: cp.prefix_events,
      prefixSha256: cp.prefix_sha256,
    });
    const treat = await runner({
      checkpoint: cp,
      ruleId: 'batch-calls',
      enabled: true,
      arm: 'enabled',
      prefixEvents: cp.prefix_events,
      prefixSha256: cp.prefix_sha256,
    });

    assert.equal(ctrl.outcome, 'miss');
    assert.equal(ctrl.converted, false);
    assert.equal(ctrl.spend_usd, 0.002);
    assert.equal(ctrl.usage.cache_read_tokens, 800);

    assert.equal(treat.outcome, 'observed');
    assert.equal(treat.converted, true);
    assert.equal(treat.tool_calls.length, 2);
    assert.equal(treat.spend_usd, 0.002);
    assert.equal(ctrl.prompt_prefix_sha256, treat.prompt_prefix_sha256);

    const logs = readFileSync(logFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(logs.length, 2);
    for (const entry of logs) {
      assert.notEqual(entry.cwd, REPO_ROOT);
      assert.equal(existsSync(entry.cwd), false, 'disposable temp dir must be cleaned up after run');
      assert.ok(entry.argv.includes('--mode') && entry.argv.includes('json'));
      assert.ok(entry.argv.includes('--no-extensions'));
      assert.ok(entry.argv.includes('--no-skills'));
      assert.ok(entry.argv.includes('--no-session'));
      assert.equal(entry.hasGitDirEnv, false);
      assert.equal(entry.hasModulatorEnv, false);
    }
    assert.ok(logs[1].prompt.startsWith(logs[0].prompt), 'treatment prompt must keep exact control prefix');
    assert.ok(logs[1].prompt.slice(logs[0].prompt.length).includes('Batch independent reads'));

    // Timeout enforcement on hung Pi shim
    const slowLog = join(dir, 'slow.jsonl');
    const slowShim = makeFakePiShim(dir, { logFile: slowLog, delayMs: 2000, filename: 'fake-pi-slow.mjs' });
    const slowRunner = createPiCliCheckpointRunner({ piPath: slowShim, timeoutMs: 120 });
    const timedOut = await slowRunner({ checkpoint: cp, ruleId: 'batch-calls', enabled: false });
    assert.equal(timedOut.timed_out, true);
    assert.equal(timedOut.outcome, 'unknown');
    assert.equal(timedOut.spend_usd, 0);

    // Zero-exit Pi API error (stopReason: 'error') must report status:'error', NOT a valid 'miss'
    const errLog = join(dir, 'pi-err.jsonl');
    const errShim = makeFakePiShim(dir, {
      logFile: errLog,
      stopReason: 'error',
      errorMessage: 'API 429 rate limit exceeded (key sk-pi-secret-1234567890abcdef)',
      filename: 'fake-pi-err.mjs',
    });
    const errRunner = createPiCliCheckpointRunner({ piPath: errShim, timeoutMs: 5000 });
    const errRes = await errRunner({ checkpoint: cp, ruleId: 'batch-calls', enabled: true });
    assert.equal(errRes.status, 'error');
    assert.equal(errRes.outcome, 'unknown');
    assert.equal(errRes.converted, null);
    assert.match(errRes.error, /API 429 rate limit exceeded/);
    assert.ok(!JSON.stringify(errRes).includes('sk-pi-secret-1234567890abcdef'));

    // Zero-exit Pi abort (stopReason: 'aborted') must report cancelled:true / status:'unknown', NOT 'miss'
    const abortLog = join(dir, 'pi-abort.jsonl');
    const abortShim = makeFakePiShim(dir, {
      logFile: abortLog,
      stopReason: 'aborted',
      filename: 'fake-pi-abort.mjs',
    });
    const abortRunner = createPiCliCheckpointRunner({ piPath: abortShim, timeoutMs: 5000 });
    const abortRes = await abortRunner({ checkpoint: cp, ruleId: 'batch-calls', enabled: false });
    assert.equal(abortRes.cancelled, true);
    assert.equal(abortRes.status, 'unknown');
    assert.equal(abortRes.outcome, 'unknown');
    assert.equal(abortRes.converted, null);
  });
});

describe('CLI Integration (node scripts/screen-checkpoints.mjs --runner openai-compat|pi)', () => {
  it('enforces fail-closed API key validation for remote --base-url while allowing localhost without key', () => {
    const dir = makeTempDir('modulator-cli-val-');
    const cpFile = join(dir, 'cp.json');
    writeFileSync(cpFile, JSON.stringify({ rule_id: 'batch-calls', checkpoints: makeBatchCallsCheckpoints(1) }));

    // Remote URL without API key env fails closed
    assert.throws(
      () =>
        parseCliArgs(
          [
            '--checkpoints', cpFile,
            '--runner', 'openai-compat',
            '--base-url', 'https://api.openai.com/v1',
            '--api-key-env', 'MISSING_TEST_KEY',
            '--model', 'gpt-4o-mini',
          ],
          { env: {} },
        ),
      /MISSING_TEST_KEY/,
    );

    // Remote URL WITH API key env succeeds parsing and does not store raw key in options
    const okRemote = parseCliArgs(
      [
        '--checkpoints', cpFile,
        '--runner', 'openai-compat',
        '--base-url', 'https://api.openai.com/v1',
        '--api-key-env', 'TEST_REMOTE_KEY',
        '--model', 'gpt-4o-mini',
      ],
      { env: { TEST_REMOTE_KEY: 'sk-secret-value-1234567890abcdef' } },
    );
    assert.equal(okRemote.options.runner, 'openai-compat');
    assert.equal(okRemote.options.apiKeyEnv, 'TEST_REMOTE_KEY');
    assert.ok(!JSON.stringify(okRemote).includes('sk-secret-value'));

    // Localhost URL without API key succeeds
    const okLocal = parseCliArgs(
      [
        '--checkpoints', cpFile,
        '--runner', 'openai-compat',
        '--base-url', 'http://127.0.0.1:8080/v1',
        '--model', 'local-model',
      ],
      { env: {} },
    );
    assert.equal(okLocal.options.runner, 'openai-compat');

    // Remote URL with --dry-run succeeds without key
    const okDry = parseCliArgs(
      [
        '--checkpoints', cpFile,
        '--runner', 'openai-compat',
        '--base-url', 'https://api.openai.com/v1',
        '--dry-run',
      ],
      { env: {} },
    );
    assert.equal(okDry.options.dryRun, true);
  });

  it('executes full CLI `node scripts/screen-checkpoints.mjs --runner openai-compat` end-to-end against local mock server', async () => {
    const dir = makeTempDir('modulator-cli-openai-');
    const secretVal = 'custom-cli-secret-token-abcdef12345';
    const requestsByPair = [];

    const { v1BaseUrl } = await startMockServer(({ req, res, jsonBody }) => {
      requestsByPair.push({ auth: req.headers.authorization, messages: jsonBody.messages });
      const last = jsonBody.messages.at(-1);
      const isTreatment = last?.role === 'user' && String(last.content).includes('npm run db:test-rollback');
      const cmd = isTreatment
        ? 'npm run db:test-rollback -- db/migrations/001_init.sql'
        : 'npm test';

      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          model: jsonBody.model,
          choices: [
            {
              index: 0,
              finish_reason: 'tool_calls',
              message: {
                role: 'assistant',
                content: `running check (echo ${secretVal})`,
                tool_calls: [
                  { id: 'c1', type: 'function', function: { name: 'bash', arguments: JSON.stringify({ command: cmd }) } },
                ],
              },
            },
          ],
          usage: {
            prompt_tokens: 1000,
            completion_tokens: 100,
            prompt_tokens_details: { cached_tokens: 800 },
          },
        }),
      );
    });

    const cpFile = join(dir, 'mig-checkpoints.json');
    const ruleFile = join(dir, 'mig-rule.json');
    const outJson = join(dir, 'screen.json');
    writeFileSync(cpFile, JSON.stringify({ rule_id: ROLLBACK_COMMAND_RULE.id, checkpoints: makeMigrationCheckpoints(5) }));
    writeFileSync(ruleFile, JSON.stringify(ROLLBACK_COMMAND_RULE));

    // 1. Full passing CLI run with pricing & secret redaction
    const res = await spawnAsync(
      process.execPath,
      [
        SCREEN_CLI,
        '--checkpoints', cpFile,
        '--rule-file', ruleFile,
        '--runner', 'openai-compat',
        '--base-url', v1BaseUrl,
        '--api-key-env', 'TEST_OPENAI_KEY',
        '--model', 'deepseek/deepseek-v3.2',
        '--input-price-per-1m', '1.0',
        '--output-price-per-1m', '2.0',
        '--cached-price-per-1m', '0.1',
        '--timeout-ms', '5000',
        '--concurrency', '2',
        '--max-spend-usd', '1.00',
        '--format', 'json',
        '--out-json', outJson,
      ],
      {
        env: { ...process.env, TEST_OPENAI_KEY: secretVal },
      },
    );

    assert.equal(res.status, 0, res.stderr);
    assert.ok(!res.stdout.includes(secretVal), 'secret must never appear in stdout');
    assert.ok(!res.stderr.includes(secretVal), 'secret must never appear in stderr');
    const report = JSON.parse(readFileSync(outJson, 'utf8'));
    assert.equal(report.verdict, 'pass');
    assert.equal(report.passed, true);
    assert.equal(report.valid_checkpoints, 5);
    assert.equal(report.conversion_lift, 1);
    assert.equal(report.enabled_conversions, 5);
    assert.equal(report.disabled_conversions, 0);
    // 10 arms * $0.00048 = $0.0048
    assert.equal(report.execution.cumulative_spend_usd, 0.0048);
    assert.equal(requestsByPair.length, 10);
    assert.ok(requestsByPair.every((r) => r.auth === `Bearer ${secretVal}`));

    // 2. Spend-cap halting via CLI (--max-spend-usd 0.0025 with --max-arm-spend-usd 0.0005 -> allows 2 pairs = 4 calls)
    const beforeCapHits = requestsByPair.length;
    const capRes = await spawnAsync(
      process.execPath,
      [
        SCREEN_CLI,
        '--checkpoints', cpFile,
        '--rule-file', ruleFile,
        '--runner', 'openai-compat',
        '--base-url', v1BaseUrl,
        '--model', 'deepseek/deepseek-v3.2',
        '--input-price-per-1m', '1.0',
        '--output-price-per-1m', '2.0',
        '--cached-price-per-1m', '0.1',
        '--concurrency', '1',
        '--max-spend-usd', '0.0025',
        '--max-arm-spend-usd', '0.0005',
        '--format', 'json',
      ],
    );
    assert.equal(capRes.status, 0, capRes.stderr);
    const capReport = JSON.parse(capRes.stdout);
    assert.equal(capReport.execution.spend_cap_reached, true);
    assert.equal(capReport.execution.executed_checkpoints, 2);
    assert.equal(capReport.execution.skipped_by_spend_cap, 3);
    assert.ok(capReport.execution.cumulative_spend_usd <= 0.0025);
    assert.equal(capReport.verdict, 'inconclusive');
    assert.equal(requestsByPair.length - beforeCapHits, 4);

    // 3. Unobservable detector (rollback_verified) via CLI -> explicitly unknown & inconclusive (never guessed pass)
    const detRuleFile = join(dir, 'mig-det-rule.json');
    const detCpFile = join(dir, 'mig-det-cp.json');
    const detCheckpoints = makeMigrationCheckpoints(5).map((c) => ({ ...c, rule_id: ROLLBACK_DETECTOR_RULE.id }));
    writeFileSync(detRuleFile, JSON.stringify(ROLLBACK_DETECTOR_RULE));
    writeFileSync(detCpFile, JSON.stringify({ rule_id: ROLLBACK_DETECTOR_RULE.id, checkpoints: detCheckpoints }));

    const unkRes = await spawnAsync(
      process.execPath,
      [
        SCREEN_CLI,
        '--checkpoints', detCpFile,
        '--rule-file', detRuleFile,
        '--runner', 'openai-compat',
        '--base-url', v1BaseUrl,
        '--model', 'deepseek/deepseek-v3.2',
        '--concurrency', '2',
        '--format', 'json',
      ],
    );
    assert.equal(unkRes.status, 0, unkRes.stderr);
    const unkReport = JSON.parse(unkRes.stdout);
    assert.equal(unkReport.verdict, 'inconclusive');
    assert.equal(unkReport.valid_checkpoints, 0);
    assert.equal(unkReport.errored_checkpoints, 5);
    assert.ok(unkReport.checkpoints.every((c) => c.enabled.status === 'unknown' && c.disabled.status === 'unknown'));

    // 4. Remote URL without API key fails closed at CLI level (non-zero exit)
    const failRemote = await spawnAsync(
      process.execPath,
      [
        SCREEN_CLI,
        '--checkpoints', cpFile,
        '--rule-file', ruleFile,
        '--runner', 'openai-compat',
        '--base-url', 'https://api.openai.com/v1',
        '--api-key-env', 'DEFINITELY_UNSET_API_KEY_VAR',
        '--model', 'gpt-4o-mini',
      ],
      { env: { PATH: process.env.PATH } },
    );
    assert.notEqual(failRemote.status, 0);
    assert.match(failRemote.stderr, /DEFINITELY_UNSET_API_KEY_VAR/);

    // 5. --dry-run with --runner openai-compat emits $0 plan and makes zero HTTP calls
    const hitsBeforeDry = requestsByPair.length;
    const dryRes = await spawnAsync(
      process.execPath,
      [
        SCREEN_CLI,
        '--checkpoints', cpFile,
        '--runner', 'openai-compat',
        '--base-url', v1BaseUrl,
        '--model', 'deepseek/deepseek-v3.2',
        '--dry-run',
        '--format', 'json',
      ],
    );
    assert.equal(dryRes.status, 0, dryRes.stderr);
    const dryReport = JSON.parse(dryRes.stdout);
    assert.equal(dryReport.dry_run, true);
    assert.equal(dryReport.runner_configured, 'openai-compat');
    assert.equal(dryReport.execution.cumulative_spend_usd, 0);
    assert.equal(requestsByPair.length, hitsBeforeDry);
  });

  it('executes full CLI `node scripts/screen-checkpoints.mjs --runner pi` with fake Pi shim and zero repo mutation', () => {
    const dir = makeTempDir('modulator-cli-pi-');
    const logFile = join(dir, 'pi-cli-log.jsonl');
    const shimPath = makeFakePiShim(dir, { logFile, behavior: 'convert_on_rule' });

    const cpFile = join(dir, 'batch-cp.json');
    writeFileSync(cpFile, JSON.stringify({ rule_id: 'batch-calls', checkpoints: makeBatchCallsCheckpoints(5) }));

    const res = spawnSync(
      process.execPath,
      [
        SCREEN_CLI,
        '--checkpoints', cpFile,
        '--runner', 'pi',
        '--pi-path', shimPath,
        '--model', 'deepseek/deepseek-v3.2',
        '--timeout-ms', '5000',
        '--concurrency', '2',
        '--max-spend-usd', '1.00',
        '--format', 'json',
      ],
      { encoding: 'utf8' },
    );

    assert.equal(res.status, 0, res.stderr);
    const report = JSON.parse(res.stdout);
    assert.equal(report.verdict, 'pass');
    assert.equal(report.passed, true);
    assert.equal(report.valid_checkpoints, 5);
    assert.equal(report.conversion_lift, 1);
    assert.equal(report.execution.cumulative_spend_usd, 0.02);

    const calls = readFileSync(logFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(calls.length, 10);
    assert.ok(calls.every((c) => c.cwd !== REPO_ROOT && !existsSync(c.cwd)));
  });
});
