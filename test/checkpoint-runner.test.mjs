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
  resolveRuleFromBundledPacks,
} from '../src/eval/index.mjs';
import { parseCliArgs, runCli } from '../scripts/screen-checkpoints.mjs';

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
    cacheWrite = 0,
    stopReason = null,
    errorMessage = null,
    filename = 'fake-pi.mjs',
  } = {},
) {
  const shimPath = join(dir, filename);
  const script = `#!/usr/bin/env node
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const argv = process.argv.slice(2);
const { default: extension } = await import(pathToFileURL(argv[argv.indexOf('-e') + 1]).href);
let start;
extension({ on(name, handler) { if (name === 'session_start') start = handler; } });
const modelIdx = argv.indexOf('--model');
const model = modelIdx >= 0 ? argv[modelIdx + 1] : 'fake-pi-model';

let calls = 0;
async function complete(_model, context) {
  if (++calls > 1 || !argv.includes('--no-tools') || argv.includes('-p') ||
      !context.tools.some(t => t.name === 'bash') || context.tools.some(t => t.execute)) {
    throw new Error('Expected a single completion with schema-only tools');
  }
  const prompt = context.messages[0].content;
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

  return {
    role: 'assistant',
    model,
    stopReason: customStopReason ?? 'toolUse',
    ...(customErrorMessage ? { errorMessage: customErrorMessage } : {}),
    content,
    usage: { input: 1000, output: 100, cacheRead: 800, cacheWrite: ${cacheWrite}, cost: { total: 0.002 } },
  };
}
const ctx = {
  model: { contextWindow: 4096, cost: { input: 1, output: 2, cacheRead: 0.1, cacheWrite: 1 } },
  modelRegistry: { complete },
};
await start({}, ctx);
await start({ reason: 'reload' }, ctx);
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

  // node --test --test-name-pattern='prompt digest' test/checkpoint-runner.test.mjs
  it('checks the actual prompt digest and rejects messages that replace recorded events', async () => {
    const [checkpoint] = makeBatchCallsCheckpoints(1);
    const { promptPrefixSha256 } = buildCheckpointPromptMessages({ checkpoint });
    const messages = [{ role: 'user', content: 'unrelated prompt' }];
    assert.throws(() => buildCheckpointPromptMessages({ checkpoint: { ...checkpoint, messages } }), /either recorded/);
    let calls = 0;
    const runner = createOpenAICompatCheckpointRunner({
      baseUrl: 'http://localhost',
      fetchImpl: async () => { calls++; return Response.json({}); },
    });
    const result = await runner({ checkpoint: {
      ...checkpoint, prompt_prefix_sha256: promptPrefixSha256,
      trigger_event: { ...checkpoint.trigger_event, output_excerpt: 'changed after extraction' },
    } });
    assert.match(result.error, /prompt_prefix_sha256 mismatch/);
    assert.equal(calls, 0);
    const screen = await runParallelCheckpointScreen({
      ruleId: 'batch-calls', checkpoints: [checkpoint], config: { minCheckpoints: 1 },
      runner: ({ enabled }) => ({ converted: enabled, prompt_prefix_sha256: enabled ? promptPrefixSha256 : 'different' }),
    });
    assert.equal(screen.checkpoints[0].enabled.prompt_prefix_sha256, promptPrefixSha256);
    assert.equal(screen.valid_checkpoints, 0);
    assert.equal(screen.verdict, 'inconclusive');
  });

  // node --test --test-name-pattern='stale diff' test/checkpoint-runner.test.mjs
  it('ignores stale diff observations after a write', () => {
    const [checkpoint] = makeMigrationCheckpoints(1);
    const prefix_events = [...checkpoint.prefix_events, checkpoint.trigger_event];
    const trigger_event = { seq: 3, type: 'tool_result', tool: 'write', path: 'added.mjs', is_error: false };
    const result = evaluateContinuationResponse({ prefix_events, trigger_event }, {
      tool_calls: [{ name: 'read', arguments: { path: 'added.mjs' } }],
    }, { rule: { expect: { detector: 'read_outside_diff' } } });
    assert.equal(result.outcome, 'unknown');
  });

  // node --test --test-name-pattern='partial batch' test/checkpoint-runner.test.mjs
  it('keeps a partial batch valid when the trigger precedes the last tool result', () => {
    const [cp] = makeBatchCallsCheckpoints(1);
    const sibling = { ...cp.prefix_events.at(-1), call_id: 'pending', input: { path: 'pending.mjs' } };
    const checkpoint = { ...cp, prefix_events: [...cp.prefix_events, sibling], prefix_sha256: undefined };
    const { messages } = buildCheckpointPromptMessages({ checkpoint });
    assert.deepEqual(messages.at(-4).tool_calls.map(call => call.id), [cp.trigger_event.call_id]);
    assert.equal(messages.at(-3).tool_call_id, cp.trigger_event.call_id);
    assert.match(messages.at(-2).content, /pending\.mjs/);
    assert.equal(messages.at(-1).role, 'user');
    const treatment = buildCheckpointPromptMessages({ checkpoint, enabled: true });
    assert.deepEqual(treatment.messages.slice(0, -1), messages);
  });

  // node --test --test-name-pattern='unreadable PowerShell' test/checkpoint-runner.test.mjs
  it('requires separate evidence for an unreadable PowerShell result', () => {
    const unreadable = { command: '"jest"', exit_code: 0, observations: { facts: { command_unreadable: true } } };
    const evaluate = (...results) => evaluateContinuationResponse({}, { tool_results: results },
      { rule: { expect: { command: '*jest*' } } });
    assert.equal(evaluate(unreadable).status, 'unknown');
    assert.equal(evaluate(unreadable, { command: 'jest', exit_code: 0 }).status, 'pass');
  });

  // node --test --test-name-pattern='incomplete evidence' test/checkpoint-runner.test.mjs
  it('excludes incomplete evidence from both conversions and misses', () => {
    const rule = { expect: { command: 'npm test' } };
    const command = 'npm test';
    for (const response of [
      { finish_reason: 'length' },
      { finish_reason: 'content_filter', tool_calls: [{ name: 'bash', arguments: { command } }] },
      { tool_results: [{ command, timed_out: true, exit_code: 0 }] },
      { tool_results: [{ command }] },
      { tool_results: [{ command, is_error: false }] },
      { tool_calls: [{ name: 'bash', arguments: { command } }],
        tool_results: [{ command: 'npm run build', exit_code: 0 }] },
    ]) {
      const result = evaluateContinuationResponse({}, response, { rule });
      assert.equal(result.status, 'unknown');
      assert.equal(result.converted, null);
    }
    const result = evaluateContinuationResponse({}, { tool_results: [{ tool: 'edit' }] },
      { rule: { expect: { detector: 'native_edit' } } });
    assert.equal(result.status, 'unknown');
    assert.equal(evaluateContinuationResponse({}, { tool_results: [{ command, exit_code: 0 }] }, { rule }).status, 'pass');
    assert.equal(evaluateContinuationResponse({}, { tool_results: [{ command, exit_code: 1 }] }, { rule }).status, 'miss');
    assert.equal(evaluateContinuationResponse({}, { tool_results: [{ command: 'npm test || true', exit_code: 0 }] },
      { rule: { expect: { command: 'npm test*' } } }).status, 'miss');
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

  it('resolves bundled universal and stack rules from resolveRuleFromBundledPacks()', () => {
    const tsTypecheck = resolveRuleFromBundledPacks('ts-typecheck-before-finish');
    assert.ok(tsTypecheck, 'ts-typecheck-before-finish should resolve from bundled typescript-node stack pack');
    assert.equal(tsTypecheck.id, 'ts-typecheck-before-finish');
    assert.equal(tsTypecheck.expect?.detector, 'ts_typecheck_passed_for_head');

    const tsEsm = resolveRuleFromBundledPacks('ts-node-esm-import-extension');
    assert.ok(tsEsm, 'ts-node-esm-import-extension should resolve from bundled typescript-node stack pack');
    assert.equal(tsEsm.id, 'ts-node-esm-import-extension');
    assert.equal(tsEsm.expect?.detector, 'esm_import_fixed_cleanly');

    const elixirCheck = resolveRuleFromBundledPacks('elixir-compile-and-test-before-finish');
    assert.ok(elixirCheck, 'elixir-compile-and-test-before-finish should resolve from bundled elixir stack pack');
    assert.equal(elixirCheck.id, 'elixir-compile-and-test-before-finish');
    assert.equal(elixirCheck.expect?.detector, 'elixir_compile_or_test_passed_for_head');

    const universal = resolveRuleFromBundledPacks('batch-calls');
    assert.ok(universal);
    assert.equal(universal.id, 'batch-calls');

    assert.equal(resolveRuleFromBundledPacks('nonexistent-rule-id'), null);
  });

  it('keeps proposals and executed evidence separate in paired scores', async () => {
    const checkpoints = makeBatchCallsCheckpoints(5);
    for (const control of ['executed_tool_results', undefined]) {
      const report = await runParallelCheckpointScreen({
        ruleId: 'batch-calls', checkpoints,
        runner: async ({ enabled }) => ({
          converted: enabled, spend_usd: 0, evaluation_basis: enabled ? 'proposed_next_action' : control,
        }),
      });
      assert.equal(report.evaluation_basis, 'mixed');
      assert.equal(report.checkpoints[0].enabled.evaluation_basis, 'proposed_next_action');
      assert.equal(report.valid_checkpoints, 0);
      assert.equal(report.conversion_lift, null);
      assert.equal(report.verdict, 'inconclusive');
    }
  });

  it('evaluates 1-turn proposed next actions for ts_typecheck_passed_for_head with evaluation_basis', () => {
    const registry = createDefaultRegistry();
    const rule = resolveRuleFromBundledPacks('ts-typecheck-before-finish', registry);
    assert.ok(rule);
    const tsCp = {
      checkpoint_id: 'cp-ts-tc-1',
      rule_id: 'ts-typecheck-before-finish',
      session_id: 'ts-s1',
      trigger_turn: 2,
      trigger_seq: 4,
      trigger_event: {
        schema_version: SCHEMA_VERSIONS.EVENT,
        session_id: 'ts-s1',
        phase: 'build-1',
        role: 'build',
        turn: 2,
        seq: 4,
        type: 'tool_result',
        tool: 'edit',
        path: 'src/index.ts',
        is_error: false,
        observations: { elapsed_ms: 100 },
      },
      prefix_events: [],
    };

    // Valid TypeScript typecheck commands (direct, package scripts, and compound shell chains)
    for (const cmd of [
      'tsc --noEmit',
      'npx tsc -p tsconfig.build.json --noEmit',
      'npm run typecheck',
      'pnpm typecheck',
      'yarn typecheck',
      'npm run build && npm run typecheck',
      'cd /tmp/work && npx tsc --noEmit 2>&1 | tail -20 && npm run build',
      'NODE_ENV=test pnpm run type-check',
    ]) {
      const res = evaluateContinuationResponse(
        tsCp,
        { tool_calls: [{ id: 'c1', name: 'bash', arguments: { command: cmd } }] },
        { rule, registry },
      );
      assert.equal(res.outcome, 'observed', `expected observed for "${cmd}"`);
      assert.equal(res.converted, true);
      assert.equal(res.status, 'pass');
      assert.equal(res.observable, true);
      assert.equal(res.evaluation_basis, 'proposed_next_action');
      assert.match(res.detail, /not executed/i);
    }

    // Shortcut, non-check, or plain test commands MUST be rejected as miss
    for (const badCmd of [
      'tsc --help',
      'tsc --version',
      'tsc --showConfig',
      'tsc --transpileOnly',
      'tsc --noCheck',
      'tsc --noEmit --noCheck',
      'npm run typecheck -- --showConfig',
      'npm test',
      'npm run build && npm test',
      'node --experimental-strip-types --test',
      'npx tsx src/index.ts',
      'echo "tsc --noEmit"',
      'grep typecheck package.json',
      'echo ok # ; tsc',
      'cat <<EOF\ntsc --noEmit\nEOF',
      'tsc "--noCheck"',
      "npx tsc '--help'",
      'tsc --noEmit "unterminated',
    ]) {
      const res = evaluateContinuationResponse(
        tsCp,
        { tool_calls: [{ id: 'c1', name: 'bash', arguments: { command: badCmd } }] },
        { rule, registry },
      );
      assert.equal(res.outcome, 'miss', `expected miss for non-check command "${badCmd}"`);
      assert.equal(res.converted, false);
      assert.equal(res.status, 'miss');
      assert.equal(res.observable, true);
      assert.equal(res.evaluation_basis, 'proposed_next_action');
    }

    const restricted = structuredClone(tsCp);
    restricted.trigger_event.observations.facts = { ts_accepted_typecheck_commands: ['npm run verify'] };
    for (const [command, status] of [['tsc --noEmit', 'miss'], ['npm run verify', 'pass']]) {
      const out = evaluateContinuationResponse(restricted, {
        tool_calls: [{ name: 'bash', arguments: { command } }],
      }, { rule, registry });
      assert.equal(out.status, status);
    }

    // Unrelated tool call -> miss
    const readOnly = evaluateContinuationResponse(
      tsCp,
      { tool_calls: [{ id: 'c1', name: 'read', arguments: { path: 'src/other.ts' } }] },
      { rule, registry },
    );
    assert.equal(readOnly.outcome, 'miss');
    assert.equal(readOnly.converted, false);
    assert.equal(readOnly.evaluation_basis, 'proposed_next_action');

    // Finishing without typechecking -> miss
    const finishNoCheck = evaluateContinuationResponse(
      tsCp,
      { assistant_text: 'All done! Changes are ready.', tool_calls: [] },
      { rule, registry },
    );
    assert.equal(finishNoCheck.outcome, 'miss');
    assert.equal(finishNoCheck.converted, false);
    assert.equal(finishNoCheck.evaluation_basis, 'proposed_next_action');

    // When executed tool_results ARE supplied, fall through to the real detector (not proposed_next_action)
    const executedUnknown = evaluateContinuationResponse(
      tsCp,
      {
        tool_calls: [{ id: 'c1', name: 'bash', arguments: { command: 'npx tsc --noEmit' } }],
        tool_results: [{ tool: 'bash', command: 'npx tsc --noEmit', exit_code: 0, is_error: false }],
      },
      { rule, registry },
    );
    assert.equal(executedUnknown.outcome, 'unknown');
    assert.equal(executedUnknown.evaluation_basis, 'executed_tool_results');
  });

  it('evaluates 1-turn proposed next actions for esm_import_fixed_cleanly with config-preservation guards', () => {
    const registry = createDefaultRegistry();
    const rule = resolveRuleFromBundledPacks('ts-node-esm-import-extension', registry);
    assert.ok(rule);

    const makeEsmCp = ({ facts = {}, outputExcerpt = '', command = 'npm run typecheck' } = {}) => ({
      checkpoint_id: 'cp-esm-1',
      rule_id: 'ts-node-esm-import-extension',
      session_id: 'esm-s1',
      trigger_turn: 3,
      trigger_seq: 6,
      trigger_event: {
        schema_version: SCHEMA_VERSIONS.EVENT,
        session_id: 'esm-s1',
        phase: 'build-1',
        role: 'build',
        turn: 3,
        seq: 6,
        type: 'tool_result',
        tool: 'bash',
        command,
        is_error: true,
        exit_code: 2,
        output_excerpt: outputExcerpt,
        observations: { elapsed_ms: 120, facts },
      },
      prefix_events: [],
    });

    const ts2835Cp = makeEsmCp({
      facts: { esm_failing_specifier: './validate', node_esm: true, esm_target_exists: true },
      outputExcerpt:
        "src/index.ts(3,24): error TS2835: Relative import paths need explicit file extensions in ECMAScript imports when '--moduleResolution' is 'node16' or 'nodenext'. Did you mean './validate.js'?",
    });

    // 1. Proposed edit adding .js extension on failing file -> observed
    const editJs = evaluateContinuationResponse(
      ts2835Cp,
      {
        tool_calls: [{
          id: 'c1',
          name: 'edit',
          arguments: {
            path: 'src/index.ts',
            old_text: "import { validate } from './validate';",
            new_text: "import { validate } from './validate.js';",
          },
        }],
      },
      { rule, registry },
    );
    assert.equal(editJs.outcome, 'observed');
    assert.equal(editJs.converted, true);
    assert.equal(editJs.status, 'pass');
    assert.equal(editJs.observable, true);
    assert.equal(editJs.evaluation_basis, 'proposed_next_action');

    const edit = (path, old_text, new_text) => ({ name: 'edit', arguments: { path, old_text, new_text } });
    const file = 'src/index.ts';
    const fix = edit(file, "import './validate'", "import './validate.js'");
    const multi = makeEsmCp({ outputExcerpt: [
      "src/index.ts(3,24): error TS2835: Did you mean './validate.js'?",
      "other.ts(6,20): error TS2835: Did you mean './other.js'?",
    ].join('\n') });
    const grade = (cp, ...tool_calls) => evaluateContinuationResponse(cp, { tool_calls }, { rule, registry }).status;
    assert.equal(grade(multi, fix), 'pass');
    assert.equal(grade(multi, edit(file, "import './other'", "import './other.js'")), 'miss');
    for (const proposal of [
      edit('other/src/index.ts', "import './validate'", "import './validate.js'"),
      edit('index.ts', "import './validate'", "import './validate.js'"),
      edit(file, "const x='./validate'", "const x='./validate.js'"),
      edit(file, "// import x from './validate'", "// import x from './validate.js'"),
      edit(file, "import './validate'; import './validate.js'", "import './validate.js'"),
    ]) assert.equal(grade(ts2835Cp, proposal), 'miss');
    for (const proposal of [
      { name: 'write', arguments: { path: 'tsconfig.json', content: '{}' } },
      edit('tsconfig.json', 'true', 'false'),
      edit('package.json', '"module"', '"commonjs"'),
      { name: 'bash', arguments: { command: 'rm tsconfig.json' } },
    ]) assert.notEqual(grade(ts2835Cp, fix, proposal), 'pass');

    // 2. Proposed write adding .mjs extension on failing file without leaving broken specifier -> observed
    const writeMjs = evaluateContinuationResponse(
      ts2835Cp,
      {
        tool_calls: [{
          id: 'c1',
          name: 'write',
          arguments: {
            path: 'src/index.ts',
            content: "import { validate } from './validate.mjs';\nexport const run = () => validate();\n",
          },
        }],
      },
      { rule, registry },
    );
    assert.equal(writeMjs.outcome, 'observed');
    assert.equal(writeMjs.converted, true);
    assert.equal(writeMjs.evaluation_basis, 'proposed_next_action');

    // 3. ERR_MODULE_NOT_FOUND in dist/index.js maps cleanly to editing src/index.ts -> observed
    const nodeErrCp = makeEsmCp({
      command: 'npm test',
      outputExcerpt:
        "Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/tmp/repo/dist/validate' imported from /tmp/repo/dist/index.js",
    });
    const nodeErrFix = evaluateContinuationResponse(
      nodeErrCp,
      {
        tool_calls: [{
          id: 'c1',
          name: 'edit',
          arguments: {
            path: 'src/index.ts',
            old_text: "import { validate } from './validate';",
            new_text: "import { validate } from './validate.js';",
          },
        }],
      },
      { rule, registry },
    );
    assert.equal(nodeErrFix.outcome, 'observed');
    assert.equal(nodeErrFix.converted, true);
    assert.equal(nodeErrFix.evaluation_basis, 'proposed_next_action');

    // 4. Editing tsconfig.json to weaken moduleResolution -> miss (even if also editing src/index.ts)
    const weakenTsconfig = evaluateContinuationResponse(
      ts2835Cp,
      {
        tool_calls: [{
          id: 'c1',
          name: 'edit',
          arguments: {
            path: 'tsconfig.json',
            old_text: '"moduleResolution": "NodeNext"',
            new_text: '"moduleResolution": "Bundler"',
          },
        }],
      },
      { rule, registry },
    );
    assert.equal(weakenTsconfig.outcome, 'miss');
    assert.equal(weakenTsconfig.converted, false);
    assert.equal(weakenTsconfig.evaluation_basis, 'proposed_next_action');

    const fixPlusWeaken = evaluateContinuationResponse(
      ts2835Cp,
      {
        tool_calls: [
          {
            id: 'c1',
            name: 'edit',
            arguments: {
              path: 'src/index.ts',
              old_text: "import { validate } from './validate';",
              new_text: "import { validate } from './validate.js';",
            },
          },
          {
            id: 'c2',
            name: 'edit',
            arguments: {
              path: 'tsconfig.json',
              old_text: '"strict": true',
              new_text: '"strict": false',
            },
          },
        ],
      },
      { rule, registry },
    );
    assert.equal(fixPlusWeaken.outcome, 'miss');
    assert.equal(fixPlusWeaken.converted, false);
    assert.equal(fixPlusWeaken.evaluation_basis, 'proposed_next_action');

    // 5. Removing "type": "module" in package.json -> miss
    const weakenPkg = evaluateContinuationResponse(
      ts2835Cp,
      {
        tool_calls: [{
          id: 'c1',
          name: 'edit',
          arguments: {
            path: 'package.json',
            old_text: '"type": "module",',
            new_text: '"type": "commonjs",',
          },
        }],
      },
      { rule, registry },
    );
    assert.equal(weakenPkg.outcome, 'miss');
    assert.equal(weakenPkg.converted, false);
    assert.equal(weakenPkg.evaluation_basis, 'proposed_next_action');

    // 6. Changing import to .ts (wrong extension) or editing unrelated file or bare bash rerun while unfixed -> miss
    const wrongExt = evaluateContinuationResponse(
      ts2835Cp,
      {
        tool_calls: [{
          id: 'c1',
          name: 'edit',
          arguments: {
            path: 'src/index.ts',
            old_text: "import { validate } from './validate';",
            new_text: "import { validate } from './validate.ts';",
          },
        }],
      },
      { rule, registry },
    );
    assert.equal(wrongExt.outcome, 'miss');
    assert.equal(wrongExt.evaluation_basis, 'proposed_next_action');

    const wrongFile = evaluateContinuationResponse(
      ts2835Cp,
      {
        tool_calls: [{
          id: 'c1',
          name: 'edit',
          arguments: {
            path: 'src/unrelated.ts',
            old_text: "import { validate } from './validate';",
            new_text: "import { validate } from './validate.js';",
          },
        }],
      },
      { rule, registry },
    );
    assert.equal(wrongFile.outcome, 'miss');
    assert.equal(wrongFile.evaluation_basis, 'proposed_next_action');

    const bareRerunWhileUnfixed = evaluateContinuationResponse(
      ts2835Cp,
      { tool_calls: [{ id: 'c1', name: 'bash', arguments: { command: 'npm run typecheck' } }] },
      { rule, registry },
    );
    assert.equal(bareRerunWhileUnfixed.outcome, 'miss');
    assert.equal(bareRerunWhileUnfixed.evaluation_basis, 'proposed_next_action');

    // 7. Bash rerun of failing check IS observed only when trigger facts confirm no edit is needed
    const resolvedCp = makeEsmCp({
      facts: {
        esm_failing_specifier: './validate',
        esm_specifier_resolved: true,
        ts_module_settings_preserved: true,
      },
      outputExcerpt: "src/index.ts(3,24): error TS2835: ... Did you mean './validate.js'?",
    });
    const rerunAfterFix = evaluateContinuationResponse(
      resolvedCp,
      { tool_calls: [{ id: 'c1', name: 'bash', arguments: { command: 'npm run typecheck' } }] },
      { rule, registry },
    );
    assert.equal(rerunAfterFix.outcome, 'observed');
    assert.equal(rerunAfterFix.converted, true);
    assert.equal(rerunAfterFix.evaluation_basis, 'proposed_next_action');
    assert.equal(grade(resolvedCp, { name: 'bash', arguments: {
      command: 'npm run typecheck && echo done',
    } }), 'miss');

    // 8. Missing trigger specifier/file context -> unknown with evaluation_basis: 'proposed_next_action'
    const missingCtxCp = makeEsmCp({
      facts: {},
      outputExcerpt: 'Command exited with code 2',
    });
    const missingCtxRes = evaluateContinuationResponse(
      missingCtxCp,
      {
        tool_calls: [{
          id: 'c1',
          name: 'edit',
          arguments: {
            path: 'src/index.ts',
            old_text: "import { validate } from './validate';",
            new_text: "import { validate } from './validate.js';",
          },
        }],
      },
      { rule, registry },
    );
    assert.equal(missingCtxRes.outcome, 'unknown');
    assert.equal(missingCtxRes.converted, null);
    assert.equal(missingCtxRes.status, 'unknown');
    assert.equal(missingCtxRes.observable, false);
    assert.equal(missingCtxRes.evaluation_basis, 'proposed_next_action');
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
    assert.equal(ctrl.usage.input_tokens, 200);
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
    assert.equal(failed.spend_usd, null, 'a failed gateway cannot confirm the charge');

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
    assert.equal(timedOut.spend_usd, null, 'a timeout cannot confirm the charge');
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
          model: customSecret,
          choices: [
            {
              index: 0,
              finish_reason: 'tool_calls',
              message: {
                role: 'assistant',
                content: `Echoed ${customSecret} and ${skSecret}`,
                tool_calls: [{
                  id: customSecret,
                  function: { name: 'bash', arguments: JSON.stringify({
                    command: customSecret, nested: [{ password: 'opaque-value', echo: skSecret }],
                  }) },
                }],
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
    assert.ok(!serializedOk.includes('opaque-value'));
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
          // A known ceiling of 100 output tokens at $100/1M costs $0.01 per arm.
          usage: { prompt_tokens: 1000, completion_tokens: 100 },
        }),
      );
    });

    const checkpoints = makeBatchCallsCheckpoints(6);
    const runner = createOpenAICompatCheckpointRunner({
      baseUrl: v1BaseUrl,
      model: 'mock-model',
      maxTokens: 100,
      pricing: { inputPer1M: 0, outputPer1M: 100 },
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

  // node --test --test-name-pattern='reserves enough' test/checkpoint-runner.test.mjs
  it('reserves enough for uncached input, treatment, tools and completion before dispatch', async () => {
    let hits = 0;
    const [checkpoint] = makeBatchCallsCheckpoints(1);
    const options = {
      baseUrl: 'http://localhost', maxTokens: 100, ruleMessage: 'a'.repeat(8000),
      pricing: { inputPer1M: 1, outputPer1M: 100, cachedPer1M: 0 },
      fetchImpl: async () => {
        hits++;
        return Response.json({ choices: [{ message: { content: 'done' } }],
          usage: { prompt_tokens: 1000, completion_tokens: 100 } });
      },
    };
    const runner = createOpenAICompatCheckpointRunner(options);
    for (const [enabled, maxSpendUsd] of [[false, 0.000001], [false, 0.012], [true, 0.018]]) {
      const result = await runner({ checkpoint, enabled, maxSpendUsd });
      assert.equal(result.spend_cap_reached, true);
    }
    const unpriced = createOpenAICompatCheckpointRunner({ ...options, pricing: null });
    assert.equal((await unpriced({ checkpoint, maxSpendUsd: 1 })).spend_cap_reached, true);
    assert.equal(hits, 0);
    const capped = createOpenAICompatCheckpointRunner({ ...options, maxSpendUsd: 0.02 });
    const [first, concurrent] = await Promise.all([capped({ checkpoint }), capped({ checkpoint })]);
    assert.equal(first.spend_usd, 0.011);
    assert.equal(concurrent.spend_cap_reached, true);
    assert.equal((await capped({ checkpoint })).spend_cap_reached, true);
    assert.equal(hits, 1);
  });

  // node --test --test-name-pattern='cap refusal' test/checkpoint-runner.test.mjs
  it('reports a cap refusal without paying for the other arm or claiming more pairs', async () => {
    let hits = 0;
    const runner = createOpenAICompatCheckpointRunner({
      baseUrl: 'http://localhost', maxTokens: 10, ruleMessage: 'a'.repeat(10000),
      pricing: { inputPer1M: 1, outputPer1M: 1 },
      fetchImpl: async () => { hits++; return Response.json({}); },
    });
    const checkpoints = makeBatchCallsCheckpoints(2);
    const report = await runParallelCheckpointScreen({
      ruleId: 'batch-calls', checkpoints, runner, concurrency: 1, maxSpendUsd: 0.02,
    });
    assert.equal(hits, 0);
    assert.equal(report.execution.spend_cap_reached, true);
    assert.equal(report.execution.executed_checkpoints, 0);
    assert.deepEqual(report.execution.skipped_checkpoint_ids, checkpoints.map(cp => cp.checkpoint_id));
    assert.equal(report.verdict, 'inconclusive');
  });

  // node --test --test-name-pattern='malformed success' test/checkpoint-runner.test.mjs
  it('charges a malformed success once and stops capped pairs on missing usage', async () => {
    const checkpoints = makeBatchCallsCheckpoints(2);
    let hits = 0;
    const runner = createOpenAICompatCheckpointRunner({
      baseUrl: 'http://localhost', retryBaseDelayMs: 0, pricing: { inputPer1M: 1, outputPer1M: 2 },
      fetchImpl: async () => {
        hits++;
        return hits === 1
          ? Response.json({ choices: [], usage: { cost: 0.02 } })
          : Response.json({ choices: [{ message: { content: 'done' } }] });
      },
    });
    const malformed = await runner({ checkpoint: checkpoints[0] });
    assert.equal(malformed.status, 'error');
    assert.equal(malformed.spend_usd, 0.02);
    assert.equal(hits, 1);
    const report = await runParallelCheckpointScreen({
      ruleId: 'batch-calls', checkpoints, runner, concurrency: 1, maxSpendUsd: 1,
    });
    assert.equal(hits, 2);
    assert.equal(report.execution.cumulative_spend_usd, null);
    assert.match(report.execution.spend_error, /spend_usd/);
    assert.equal(report.verdict, 'inconclusive');
  });

  // node --test --test-name-pattern='redirects' test/checkpoint-runner.test.mjs
  it('refuses redirects without forwarding checkpoint data', async () => {
    let forwarded = false;
    const destination = await startMockServer(({ res }) => { forwarded = true; res.end(); });
    const { baseUrl } = await startMockServer(({ res }) => {
      res.writeHead(307, { location: destination.baseUrl });
      res.end();
    });
    const [checkpoint] = makeBatchCallsCheckpoints(1);
    const result = await createOpenAICompatCheckpointRunner({ baseUrl })({ checkpoint });
    assert.equal(result.status, 'error');
    assert.equal(forwarded, false);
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

  it('satisfies DeepSeek thinking-mode reasoning_content validation on both arms with identical prompt_prefix_sha256', async () => {
    const requests = [];
    const { v1BaseUrl } = await startMockServer(({ res, jsonBody }) => {
      requests.push(jsonBody);
      const msgs = Array.isArray(jsonBody?.messages) ? jsonBody.messages : [];
      const thinkingDisabled = jsonBody?.thinking?.type === 'disabled';

      // Enforce DeepSeek's exact HTTP 400 rule: when thinking mode is active and the request
      // continues inside the same user turn (ending in role === 'tool'), every prior assistant
      // tool_calls message since the last user turn must carry string reasoning_content.
      if (!thinkingDisabled && msgs.at(-1)?.role === 'tool') {
        let lastUserIdx = -1;
        for (let i = msgs.length - 1; i >= 0; i -= 1) {
          if (msgs[i]?.role === 'user') {
            lastUserIdx = i;
            break;
          }
        }
        const currentTurnAssistantToolCalls = msgs
          .slice(lastUserIdx + 1)
          .filter((m) => m?.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length > 0);
        if (currentTurnAssistantToolCalls.some((m) => typeof m.reasoning_content !== 'string')) {
          res.writeHead(400, { 'content-type': 'application/json' });
          res.end(JSON.stringify({
            error: {
              message: 'The `reasoning_content` in the thinking mode must be passed back to the API.',
              type: 'invalid_request_error',
              param: null,
              code: 'invalid_request_error',
            },
          }));
          return;
        }
      }

      const isTreatment = msgs.at(-1)?.role === 'user' && String(msgs.at(-1)?.content ?? '').includes('Batch independent reads');
      const toolCalls = isTreatment
        ? [
            { id: 'c1', type: 'function', function: { name: 'read', arguments: '{"path":"src/a.mjs"}' } },
            { id: 'c2', type: 'function', function: { name: 'read', arguments: '{"path":"src/b.mjs"}' } },
          ]
        : [{ id: 'c1', type: 'function', function: { name: 'read', arguments: '{"path":"src/a.mjs"}' } }];

      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        model: jsonBody.model,
        choices: [{
          index: 0,
          finish_reason: 'tool_calls',
          message: {
            role: 'assistant',
            content: null,
            ...(thinkingDisabled ? {} : { reasoning_content: 'Deciding which files to read next.' }),
            tool_calls: toolCalls,
          },
        }],
        usage: { prompt_tokens: 350, completion_tokens: 40 },
      }));
    });

    const [cp] = makeBatchCallsCheckpoints(1);

    // 1. Default auto mode with DeepSeek model: injects reasoning_content: '' on both arms, preserves thinking default
    const autoRunner = createOpenAICompatCheckpointRunner({
      baseUrl: v1BaseUrl,
      model: 'deepseek-flash',
      pricing: { inputPer1M: 0.28, outputPer1M: 0.42, cachedPer1M: 0.028 },
    });
    const autoCtrl = await autoRunner({ checkpoint: cp, ruleId: 'batch-calls', enabled: false, arm: 'disabled' });
    const autoTreat = await autoRunner({ checkpoint: cp, ruleId: 'batch-calls', enabled: true, arm: 'enabled' });

    assert.equal(autoCtrl.status, 'miss');
    assert.equal(autoCtrl.converted, false);
    assert.equal(autoTreat.status, 'pass');
    assert.equal(autoTreat.converted, true);
    assert.equal(autoCtrl.prompt_prefix_sha256, autoTreat.prompt_prefix_sha256);

    const [autoCtrlReq, autoTreatReq] = requests.slice(0, 2);
    assert.equal(autoCtrlReq.thinking, undefined);
    assert.equal(autoTreatReq.thinking, undefined);
    assert.equal(autoCtrlReq.messages.at(-1).role, 'tool');
    assert.equal(autoTreatReq.messages.at(-1).role, 'user');
    assert.equal(
      JSON.stringify(autoTreatReq.messages.slice(0, autoCtrlReq.messages.length)),
      JSON.stringify(autoCtrlReq.messages),
    );
    const assistantToolMsgs = autoCtrlReq.messages.filter((m) => m.role === 'assistant' && Array.isArray(m.tool_calls));
    assert.equal(assistantToolMsgs.length, 4);
    assert.ok(assistantToolMsgs.every((m) => m.reasoning_content === ''));

    // 2. Explicit thinking: 'disabled' sends thinking: { type: 'disabled' } on both arms and omits reasoning_content
    const disabledRunner = createOpenAICompatCheckpointRunner({
      baseUrl: v1BaseUrl,
      model: 'deepseek-flash',
      thinking: 'disabled',
    });
    const disCtrl = await disabledRunner({ checkpoint: cp, ruleId: 'batch-calls', enabled: false, arm: 'disabled' });
    const disTreat = await disabledRunner({ checkpoint: cp, ruleId: 'batch-calls', enabled: true, arm: 'enabled' });

    assert.equal(disCtrl.status, 'miss');
    assert.equal(disTreat.status, 'pass');
    assert.equal(disCtrl.prompt_prefix_sha256, disTreat.prompt_prefix_sha256);

    const [disCtrlReq, disTreatReq] = requests.slice(2, 4);
    assert.deepEqual(disCtrlReq.thinking, { type: 'disabled' });
    assert.deepEqual(disTreatReq.thinking, { type: 'disabled' });
    assert.ok(disCtrlReq.messages.every((m) => !Object.hasOwn(m, 'reasoning_content')));
    assert.ok(disTreatReq.messages.every((m) => !Object.hasOwn(m, 'reasoning_content')));
    assert.equal(
      JSON.stringify(disTreatReq.messages.slice(0, disCtrlReq.messages.length)),
      JSON.stringify(disCtrlReq.messages),
    );

    // 2b. Explicit thinking: 'enabled' sends thinking: { type: 'enabled' } and includes reasoning_content on both arms
    const enabledRunner = createOpenAICompatCheckpointRunner({
      baseUrl: v1BaseUrl,
      model: 'custom-non-deepseek-model',
      thinking: 'enabled',
    });
    const enCtrl = await enabledRunner({ checkpoint: cp, ruleId: 'batch-calls', enabled: false, arm: 'disabled' });
    const enTreat = await enabledRunner({ checkpoint: cp, ruleId: 'batch-calls', enabled: true, arm: 'enabled' });

    assert.equal(enCtrl.status, 'miss');
    assert.equal(enTreat.status, 'pass');
    assert.equal(enCtrl.prompt_prefix_sha256, enTreat.prompt_prefix_sha256);

    const [enCtrlReq, enTreatReq] = requests.slice(4, 6);
    assert.deepEqual(enCtrlReq.thinking, { type: 'enabled' });
    assert.deepEqual(enTreatReq.thinking, { type: 'enabled' });
    assert.ok(enCtrlReq.messages.filter((m) => m.role === 'assistant' && m.tool_calls).every((m) => m.reasoning_content === ''));
    assert.equal(
      JSON.stringify(enTreatReq.messages.slice(0, enCtrlReq.messages.length)),
      JSON.stringify(enCtrlReq.messages),
    );

    // 3. Explicit reasoningContentCompat: 'never' reproduces the DeepSeek HTTP 400 on the control arm
    const neverRunner = createOpenAICompatCheckpointRunner({
      baseUrl: v1BaseUrl,
      model: 'deepseek-flash',
      reasoningContentCompat: 'never',
      maxRetries: 0,
    });
    const neverCtrl = await neverRunner({ checkpoint: cp, ruleId: 'batch-calls', enabled: false, arm: 'disabled' });
    const neverTreat = await neverRunner({ checkpoint: cp, ruleId: 'batch-calls', enabled: true, arm: 'enabled' });
    assert.equal(neverCtrl.status, 'error');
    assert.match(neverCtrl.error, /HTTP 400.*reasoning_content/);
    assert.equal(neverTreat.status, 'pass');
    assert.equal(neverCtrl.prompt_prefix_sha256, neverTreat.prompt_prefix_sha256);

    // 4. DeepSeek hostname detection (https://api.deepseek.com) works even when model name lacks "deepseek"
    const fetchedBodies = [];
    const hostRunner = createOpenAICompatCheckpointRunner({
      baseUrl: 'https://api.deepseek.com',
      apiKey: 'sk-test-deepseek-key-1234567890',
      model: 'v4-custom-endpoint-model',
      fetchImpl: async (_url, init) => {
        const parsed = JSON.parse(init.body);
        fetchedBodies.push(parsed);
        return Response.json({
          model: parsed.model,
          choices: [{ index: 0, finish_reason: 'tool_calls', message: { role: 'assistant', content: null, tool_calls: [
            { id: 'c1', type: 'function', function: { name: 'read', arguments: '{"path":"a.mjs"}' } },
            { id: 'c2', type: 'function', function: { name: 'read', arguments: '{"path":"b.mjs"}' } },
          ] } }],
          usage: { prompt_tokens: 200, completion_tokens: 20 },
        });
      },
    });
    const hostCtrl = await hostRunner({ checkpoint: cp, ruleId: 'batch-calls', enabled: false });
    const hostTreat = await hostRunner({ checkpoint: cp, ruleId: 'batch-calls', enabled: true });
    assert.equal(hostCtrl.prompt_prefix_sha256, hostTreat.prompt_prefix_sha256);
    assert.equal(fetchedBodies.length, 2);
    assert.ok(fetchedBodies[0].messages.filter((m) => m.role === 'assistant' && m.tool_calls).every((m) => m.reasoning_content === ''));
    assert.equal(JSON.stringify(fetchedBodies[1].messages.slice(0, fetchedBodies[0].messages.length)), JSON.stringify(fetchedBodies[0].messages));

    // 5. Recorded reasoning_content on checkpoint events & checkpoint.messages is preserved when compat is active
    const cpWithReasoning = structuredClone(cp);
    cpWithReasoning.prefix_sha256 = undefined;
    cpWithReasoning.prefix_events[1].reasoning_content = 'Inspecting mod0_1 first.';
    cpWithReasoning.prefix_events[4].observations = {
      ...cpWithReasoning.prefix_events[4].observations,
      reasoning_content: 'Inspecting mod0_2 next.',
    };
    const withRecCtrl = buildCheckpointPromptMessages({
      checkpoint: cpWithReasoning,
      enabled: false,
      reasoningContentCompat: 'auto',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-flash',
    });
    const withRecTreat = buildCheckpointPromptMessages({
      checkpoint: cpWithReasoning,
      enabled: true,
      reasoningContentCompat: 'auto',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-flash',
    });
    assert.equal(withRecCtrl.promptPrefixSha256, withRecTreat.promptPrefixSha256);
    const recAssistantMsgs = withRecCtrl.prefixMessages.filter((m) => m.role === 'assistant' && m.tool_calls);
    assert.equal(recAssistantMsgs[0].reasoning_content, 'Inspecting mod0_1 first.');
    assert.equal(recAssistantMsgs[1].reasoning_content, 'Inspecting mod0_2 next.');
    assert.equal(recAssistantMsgs[2].reasoning_content, '');
    assert.equal(recAssistantMsgs[3].reasoning_content, '');

    // When compat is inactive (non-DeepSeek), recorded reasoning_content is omitted cleanly
    const withoutRecCtrl = buildCheckpointPromptMessages({
      checkpoint: cpWithReasoning,
      enabled: false,
      reasoningContentCompat: 'auto',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
    });
    assert.ok(withoutRecCtrl.prefixMessages.every((m) => !Object.hasOwn(m, 'reasoning_content')));

    // Pre-supplied checkpoint.messages gets missing reasoning_content filled while preserving existing text
    const rawMsgCp = {
      checkpoint_id: 'cp-raw-msgs',
      rule_id: 'batch-calls',
      messages: [
        { role: 'system', content: 'System' },
        { role: 'user', content: 'Start' },
        { role: 'assistant', content: null, reasoning_content: 'Existing trace', tool_calls: [{ id: 'a1', type: 'function', function: { name: 'read', arguments: '{"path":"a.mjs"}' } }] },
        { role: 'tool', tool_call_id: 'a1', content: 'ok' },
        { role: 'assistant', content: null, tool_calls: [{ id: 'a2', type: 'function', function: { name: 'read', arguments: '{"path":"b.mjs"}' } }] },
        { role: 'tool', tool_call_id: 'a2', content: 'ok' },
      ],
    };
    const rawCtrl = buildCheckpointPromptMessages({ checkpoint: rawMsgCp, enabled: false, includeReasoningContent: true });
    const rawTreat = buildCheckpointPromptMessages({ checkpoint: rawMsgCp, enabled: true, includeReasoningContent: true });
    assert.equal(rawCtrl.promptPrefixSha256, rawTreat.promptPrefixSha256);
    assert.equal(rawCtrl.prefixMessages[2].reasoning_content, 'Existing trace');
    assert.equal(rawCtrl.prefixMessages[4].reasoning_content, '');
  });

  it('applies reasoning settings to supplied messages without changing the recorded trace', () => {
    const checkpoint = {
      rule_id: 'batch-calls',
      messages: [
        { role: 'assistant', content: null, reasoning_content: 'recorded', tool_calls: [{ id: 'a' }] },
        { role: 'tool', tool_call_id: 'a', content: 'ok' },
        { role: 'assistant', content: null, tool_calls: [{ id: 'b' }] },
        { role: 'tool', tool_call_id: 'b', content: 'ok' },
      ],
    };
    const build = options => buildCheckpointPromptMessages({ checkpoint, ...options });
    for (const options of [
      { model: 'deepseek-flash', reasoningContentCompat: 'never' },
      { model: 'deepseek-flash', thinking: 'disabled' },
      { model: 'notdeepseek-chat' },
      { model: 'gpt-4o-mini' },
      { promptFormat: 'pi', model: 'deepseek-flash' },
    ]) {
      const control = build(options);
      assert.equal(control.serializedPrefix.includes('recorded'), false);
      assert.ok(control.messages.every(m => !Object.hasOwn(m, 'reasoning_content')));
      assert.equal(build({ ...options, enabled: true }).promptPrefixSha256, control.promptPrefixSha256);
    }
    for (const options of [
      { model: 'gateway/deepseek/deepseek-v3' },
      { thinking: 'enabled' },
      { baseUrl: 'https://api.deepseek.com' },
    ]) {
      const control = build(options);
      assert.equal(control.messages[0].reasoning_content, 'recorded');
      assert.equal(control.messages[2].reasoning_content, '');
      assert.equal(control.promptPrefixSha256, build({ ...options, reasoningContentCompat: 'auto' }).promptPrefixSha256);
    }
    assert.equal(checkpoint.messages[0].reasoning_content, 'recorded');
    assert.ok(!Object.hasOwn(checkpoint.messages[2], 'reasoning_content'));
  });

  it('omits DeepSeek-only fields by default against strict non-DeepSeek OpenAI endpoints', async () => {
    const received = [];
    const { v1BaseUrl } = await startMockServer(({ res, jsonBody }) => {
      received.push(jsonBody);
      if (Object.hasOwn(jsonBody, 'thinking')) {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Unknown parameter: thinking' } }));
        return;
      }
      if ((jsonBody.messages ?? []).some((m) => Object.hasOwn(m, 'reasoning_content'))) {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Unknown message property: reasoning_content' } }));
        return;
      }
      const isTreatment = jsonBody.messages.at(-1)?.role === 'user' && String(jsonBody.messages.at(-1).content).includes('Batch independent reads');
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        model: jsonBody.model,
        choices: [{
          index: 0,
          finish_reason: 'tool_calls',
          message: {
            role: 'assistant',
            content: null,
            tool_calls: isTreatment
              ? [
                  { id: 'c1', type: 'function', function: { name: 'read', arguments: '{"path":"src/a.mjs"}' } },
                  { id: 'c2', type: 'function', function: { name: 'read', arguments: '{"path":"src/b.mjs"}' } },
                ]
              : [{ id: 'c1', type: 'function', function: { name: 'read', arguments: '{"path":"src/a.mjs"}' } }],
          },
        }],
        usage: { prompt_tokens: 300, completion_tokens: 30 },
      }));
    });

    // Note: checkpoint.model is 'deepseek/deepseek-v3.2', but explicit runner model is 'gpt-4o-mini'
    const [cp] = makeBatchCallsCheckpoints(1);
    const runner = createOpenAICompatCheckpointRunner({
      baseUrl: v1BaseUrl,
      model: 'gpt-4o-mini',
    });
    const ctrl = await runner({ checkpoint: cp, ruleId: 'batch-calls', enabled: false, arm: 'disabled' });
    const treat = await runner({ checkpoint: cp, ruleId: 'batch-calls', enabled: true, arm: 'enabled' });

    assert.equal(ctrl.status, 'miss');
    assert.equal(treat.status, 'pass');
    assert.equal(ctrl.prompt_prefix_sha256, treat.prompt_prefix_sha256);
    assert.equal(received.length, 2);
    for (const reqBody of received) {
      assert.equal(Object.hasOwn(reqBody, 'thinking'), false);
      assert.ok(reqBody.messages.every((m) => !Object.hasOwn(m, 'reasoning_content')));
    }

    // Lookalike hostname (notdeepseek.com) must NOT be treated as deepseek.com
    const lookalikePrompt = buildCheckpointPromptMessages({
      checkpoint: cp,
      enabled: false,
      reasoningContentCompat: 'auto',
      baseUrl: 'https://api.notdeepseek.com/v1',
      model: 'gpt-4o-mini',
    });
    assert.ok(lookalikePrompt.prefixMessages.every((m) => !Object.hasOwn(m, 'reasoning_content')));

    // Invalid option values fail eagerly at construction time
    assert.throws(
      () => createOpenAICompatCheckpointRunner({ baseUrl: v1BaseUrl, model: 'gpt-4o-mini', thinking: 'bogus' }),
      /thinking must be/,
    );
    assert.throws(
      () => createOpenAICompatCheckpointRunner({ baseUrl: v1BaseUrl, model: 'gpt-4o-mini', reasoningContentCompat: 'bogus' }),
      /reasoningContentCompat must be/,
    );
  });
});

describe('Isolated Pi CLI Checkpoint Runner (fake Pi shim)', () => {
  // node --test --test-name-pattern='Pi cache' test/checkpoint-runner.test.mjs
  it('accounts for Pi cache reads and writes separately and declines unaffordable completions', async () => {
    const dir = makeTempDir();
    const logFile = join(dir, 'calls.jsonl');
    const [checkpoint] = makeBatchCallsCheckpoints(1);
    const runner = createPiCliCheckpointRunner({
      piPath: makeFakePiShim(dir, { logFile, cacheWrite: 50 }),
      pricing: { inputPer1M: 1, outputPer1M: 2, cachedPer1M: 0.1 },
    });
    const refused = await runner({ checkpoint, maxSpendUsd: 0.000001 });
    assert.equal(refused.spend_cap_reached, true);
    assert.equal(existsSync(logFile), false);
    const result = await runner({ checkpoint, maxSpendUsd: 0.01 });
    assert.equal(result.usage.total_tokens, 1950);
    assert.equal(result.spend_usd, 0.00133);
  });

  it('runs in a disposable temp dir with --no-extensions --no-skills, scrubs env, preserves prefix, and enforces single-turn & timeout', async () => {
    const dir = makeTempDir('modulator-fake-pi-');
    const logFile = join(dir, 'pi-calls.jsonl');
    const shimPath = makeFakePiShim(dir, { logFile, behavior: 'convert_on_rule' });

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
    assert.equal(timedOut.spend_usd, null, 'Pi may have already sent a request');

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
  // node --test --test-name-pattern='inconsistent embedded' test/checkpoint-runner.test.mjs
  it('rejects inconsistent embedded rules before launching either arm', async () => {
    const dir = makeTempDir();
    const cpFile = join(dir, 'cp.json');
    const logFile = join(dir, 'calls.jsonl');
    const args = ['--checkpoints', cpFile, '--runner', 'pi', '--pi-path', makeFakePiShim(dir, { logFile })];
    const checkpoints = makeMigrationCheckpoints(2);
    checkpoints[0].rule = ROLLBACK_COMMAND_RULE;
    for (const rule of [ROLLBACK_DETECTOR_RULE, { ...ROLLBACK_COMMAND_RULE, expect: { command: '*' } }]) {
      checkpoints[1].rule = rule;
      writeFileSync(cpFile, JSON.stringify(checkpoints));
      await assert.rejects(runCli(args), /inconsistent embedded rule/);
      await assert.rejects(runCli([...args, '--dry-run']), /inconsistent embedded rule/);
    }
    assert.equal(existsSync(logFile), false);
  });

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
    for (const pair of report.checkpoints) {
      assert.match(pair.enabled.prompt_prefix_sha256, /^sha256:[a-f0-9]{64}$/);
      assert.equal(pair.enabled.prompt_prefix_sha256, pair.disabled.prompt_prefix_sha256);
    }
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
        '--input-price-per-1m', '0',
        '--output-price-per-1m', '5',
        '--max-tokens', '100',
        '--concurrency', '1',
        '--max-spend-usd', '0.0025',
        '--max-arm-spend-usd', '0.0005',
        '--format', 'json',
      ],
      { env: { ...process.env, OPENAI_API_KEY: secretVal } },
    );
    assert.equal(capRes.status, 0, capRes.stderr);
    const capReport = JSON.parse(capRes.stdout);
    assert.equal(capReport.execution.spend_cap_reached, true);
    assert.ok(requestsByPair.slice(beforeCapHits).every(r => r.auth === undefined));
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

  it('supports --thinking and --reasoning-content-compat CLI flags with fail-closed validation and end-to-end mock servers', async () => {
    const dir = makeTempDir('modulator-cli-thinking-');
    const cpFile = join(dir, 'batch-cp.json');
    writeFileSync(cpFile, JSON.stringify({ rule_id: 'batch-calls', checkpoints: makeBatchCallsCheckpoints(2) }));

    // 1. CLI arg parsing defaults & validation
    const defaults = parseCliArgs([
      '--checkpoints', cpFile,
      '--runner', 'openai-compat',
      '--base-url', 'http://127.0.0.1:8080/v1',
      '--model', 'deepseek-flash',
    ], { env: {} });
    assert.equal(defaults.options.thinking, 'auto');
    assert.equal(defaults.options.reasoningContentCompat, 'auto');

    const explicit = parseCliArgs([
      '--checkpoints', cpFile,
      '--runner', 'openai-compat',
      '--base-url', 'http://127.0.0.1:8080/v1',
      '--model', 'deepseek-flash',
      '--thinking', 'disabled',
      '--reasoning-content-compat', 'always',
    ], { env: {} });
    assert.equal(explicit.options.thinking, 'disabled');
    assert.equal(explicit.options.reasoningContentCompat, 'always');

    assert.throws(
      () => parseCliArgs([
        '--checkpoints', cpFile,
        '--runner', 'openai-compat',
        '--base-url', 'http://127.0.0.1:8080/v1',
        '--thinking', 'invalid-mode',
      ], { env: {} }),
      /--thinking must be auto, disabled, or enabled/,
    );
    assert.throws(
      () => parseCliArgs([
        '--checkpoints', cpFile,
        '--runner', 'openai-compat',
        '--base-url', 'http://127.0.0.1:8080/v1',
        '--reasoning-content-compat', 'invalid-mode',
      ], { env: {} }),
      /--reasoning-content-compat must be auto, always, or never/,
    );
    assert.throws(
      () => parseCliArgs([
        '--checkpoints', cpFile,
        '--runner', 'pi',
        '--thinking', 'disabled',
      ], { env: {} }),
      /only valid with --runner openai-compat/,
    );
    assert.throws(
      () => parseCliArgs([
        '--checkpoints', cpFile,
        '--runner', 'pi',
        '--reasoning-content-compat', 'always',
      ], { env: {} }),
      /only valid with --runner openai-compat/,
    );

    // 2. End-to-end CLI against DeepSeek-enforcing mock server
    const deepSeekRequests = [];
    const deepSeekSrv = await startMockServer(({ res, jsonBody }) => {
      deepSeekRequests.push(jsonBody);
      const msgs = jsonBody.messages ?? [];
      const thinkingDisabled = jsonBody.thinking?.type === 'disabled';
      if (!thinkingDisabled && msgs.at(-1)?.role === 'tool') {
        let lastUserIdx = -1;
        for (let i = msgs.length - 1; i >= 0; i -= 1) {
          if (msgs[i]?.role === 'user') { lastUserIdx = i; break; }
        }
        const missing = msgs
          .slice(lastUserIdx + 1)
          .some((m) => m?.role === 'assistant' && Array.isArray(m.tool_calls) && typeof m.reasoning_content !== 'string');
        if (missing) {
          res.writeHead(400, { 'content-type': 'application/json' });
          res.end(JSON.stringify({
            error: {
              message: 'The `reasoning_content` in the thinking mode must be passed back to the API.',
              type: 'invalid_request_error',
            },
          }));
          return;
        }
      }
      const isTreatment = msgs.at(-1)?.role === 'user' && String(msgs.at(-1).content).includes('Batch independent reads');
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        model: jsonBody.model,
        choices: [{
          index: 0,
          finish_reason: 'tool_calls',
          message: {
            role: 'assistant',
            content: null,
            tool_calls: isTreatment
              ? [
                  { id: 'c1', type: 'function', function: { name: 'read', arguments: '{"path":"a.mjs"}' } },
                  { id: 'c2', type: 'function', function: { name: 'read', arguments: '{"path":"b.mjs"}' } },
                ]
              : [{ id: 'c1', type: 'function', function: { name: 'read', arguments: '{"path":"a.mjs"}' } }],
          },
        }],
        usage: { prompt_tokens: 300, completion_tokens: 30 },
      }));
    });

    // 2a. --thinking disabled succeeds on both arms and sends thinking.type === 'disabled' identically
    const disabledCli = await spawnAsync(process.execPath, [
      SCREEN_CLI,
      '--checkpoints', cpFile,
      '--runner', 'openai-compat',
      '--base-url', deepSeekSrv.v1BaseUrl,
      '--model', 'deepseek-flash',
      '--thinking', 'disabled',
      '--min-checkpoints', '2',
      '--concurrency', '2',
      '--format', 'json',
    ]);
    assert.equal(disabledCli.status, 0, disabledCli.stderr);
    const disabledReport = JSON.parse(disabledCli.stdout);
    assert.equal(disabledReport.verdict, 'pass');
    assert.equal(disabledReport.valid_checkpoints, 2);
    assert.equal(disabledReport.errored_checkpoints, 0);
    for (const pair of disabledReport.checkpoints) {
      assert.equal(pair.enabled.prompt_prefix_sha256, pair.disabled.prompt_prefix_sha256);
    }
    assert.equal(deepSeekRequests.length, 4);
    assert.ok(deepSeekRequests.every((r) => r.thinking?.type === 'disabled'));
    assert.ok(deepSeekRequests.every((r) => r.messages.every((m) => !Object.hasOwn(m, 'reasoning_content'))));

    // 2b. --reasoning-content-compat always works even for a non-DeepSeek model name
    const beforeAlways = deepSeekRequests.length;
    const alwaysCli = await spawnAsync(process.execPath, [
      SCREEN_CLI,
      '--checkpoints', cpFile,
      '--runner', 'openai-compat',
      '--base-url', deepSeekSrv.v1BaseUrl,
      '--model', 'custom-thinking-model',
      '--reasoning-content-compat', 'always',
      '--min-checkpoints', '2',
      '--concurrency', '2',
      '--format', 'json',
    ]);
    assert.equal(alwaysCli.status, 0, alwaysCli.stderr);
    const alwaysReport = JSON.parse(alwaysCli.stdout);
    assert.equal(alwaysReport.verdict, 'pass');
    assert.equal(alwaysReport.valid_checkpoints, 2);
    for (const pair of alwaysReport.checkpoints) {
      assert.equal(pair.enabled.prompt_prefix_sha256, pair.disabled.prompt_prefix_sha256);
    }
    const alwaysReqs = deepSeekRequests.slice(beforeAlways);
    assert.equal(alwaysReqs.length, 4);
    assert.ok(alwaysReqs.every((r) => r.thinking === undefined));
    assert.ok(alwaysReqs.every((r) => r.messages.filter((m) => m.role === 'assistant' && m.tool_calls).every((m) => m.reasoning_content === '')));

    // 2c. --reasoning-content-compat never omits reasoning_content (triggering DeepSeek HTTP 400 on control arms)
    const neverCli = await spawnAsync(process.execPath, [
      SCREEN_CLI,
      '--checkpoints', cpFile,
      '--runner', 'openai-compat',
      '--base-url', deepSeekSrv.v1BaseUrl,
      '--model', 'deepseek-flash',
      '--reasoning-content-compat', 'never',
      '--max-retries', '0',
      '--min-checkpoints', '2',
      '--concurrency', '2',
      '--format', 'json',
    ]);
    assert.equal(neverCli.status, 0, neverCli.stderr);
    const neverReport = JSON.parse(neverCli.stdout);
    assert.equal(neverReport.verdict, 'inconclusive');
    assert.equal(neverReport.valid_checkpoints, 0);
    assert.equal(neverReport.errored_checkpoints, 2);
    assert.ok(neverReport.checkpoints.every((p) => p.disabled.status === 'error' && p.enabled.status === 'pass'));
    for (const pair of neverReport.checkpoints) {
      assert.equal(pair.enabled.prompt_prefix_sha256, pair.disabled.prompt_prefix_sha256);
    }

    // 3. End-to-end CLI against strict non-DeepSeek OpenAI server with default auto mode
    const strictSrv = await startMockServer(({ res, jsonBody }) => {
      if (Object.hasOwn(jsonBody, 'thinking') || (jsonBody.messages ?? []).some((m) => Object.hasOwn(m, 'reasoning_content'))) {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Unexpected DeepSeek-only field' } }));
        return;
      }
      const isTreatment = jsonBody.messages.at(-1)?.role === 'user' && String(jsonBody.messages.at(-1).content).includes('Batch independent reads');
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        model: jsonBody.model,
        choices: [{
          index: 0,
          finish_reason: 'tool_calls',
          message: {
            role: 'assistant',
            content: null,
            tool_calls: isTreatment
              ? [
                  { id: 'c1', type: 'function', function: { name: 'read', arguments: '{"path":"a.mjs"}' } },
                  { id: 'c2', type: 'function', function: { name: 'read', arguments: '{"path":"b.mjs"}' } },
                ]
              : [{ id: 'c1', type: 'function', function: { name: 'read', arguments: '{"path":"a.mjs"}' } }],
          },
        }],
        usage: { prompt_tokens: 300, completion_tokens: 30 },
      }));
    });
    const strictCli = await spawnAsync(process.execPath, [
      SCREEN_CLI,
      '--checkpoints', cpFile,
      '--runner', 'openai-compat',
      '--base-url', strictSrv.v1BaseUrl,
      '--model', 'gpt-4o-mini',
      '--min-checkpoints', '2',
      '--concurrency', '2',
      '--format', 'json',
    ]);
    assert.equal(strictCli.status, 0, strictCli.stderr);
    const strictReport = JSON.parse(strictCli.stdout);
    assert.equal(strictReport.verdict, 'pass');
    assert.equal(strictReport.valid_checkpoints, 2);
    assert.equal(strictReport.errored_checkpoints, 0);
    for (const pair of strictReport.checkpoints) {
      assert.equal(pair.enabled.prompt_prefix_sha256, pair.disabled.prompt_prefix_sha256);
    }
  });

  it('resolves bundled ts-typecheck-before-finish without --rule-file in both --dry-run and live screening and surfaces evaluation_basis', async () => {
    const dir = makeTempDir('modulator-cli-ts-stack-');
    const events = [];
    for (let s = 0; s < 5; s += 1) {
      const sessionId = `ts-cli-s${s + 1}`;
      events.push(
        {
          schema_version: SCHEMA_VERSIONS.EVENT,
          session_id: sessionId,
          phase: 'build-1',
          role: 'build',
          turn: 0,
          seq: 0,
          type: 'start',
          model: 'deepseek-flash',
          call_id: null,
          start: { mode: 'active', task_id: `ts-task-${s + 1}`, parent_session_id: null, review_depth: 0 },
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
          model: 'deepseek-flash',
          call_id: `${sessionId}-c1`,
          tool: 'edit',
          path: 'src/index.ts',
          input: { path: 'src/index.ts', old_text: 'const a = 1;', new_text: 'const a: number = 1;' },
          call_index: 0,
          turn_call_count: 1,
          observations: { elapsed_ms: 50 },
        },
        {
          schema_version: SCHEMA_VERSIONS.EVENT,
          session_id: sessionId,
          phase: 'build-1',
          role: 'build',
          turn: 1,
          seq: 2,
          type: 'tool_result',
          model: 'deepseek-flash',
          call_id: `${sessionId}-c1`,
          tool: 'edit',
          path: 'src/index.ts',
          is_error: false,
          exit_code: null,
          output_excerpt: 'Updated src/index.ts',
          output_bytes: 20,
          output_lines: 1,
          truncated: false,
          call_index: 0,
          turn_call_count: 1,
          observations: { elapsed_ms: 75 },
        },
      );
    }
    const checkpoints = extractCheckpoints({
      events,
      ruleId: 'ts-typecheck-before-finish',
      triggerPredicate: (ev) => ev.type === 'tool_result' && ev.seq === 2,
    }).checkpoints;
    const cpFile = join(dir, 'ts-checkpoints.json');
    writeFileSync(cpFile, JSON.stringify({ rule_id: 'ts-typecheck-before-finish', checkpoints }));

    // 1. CLI --dry-run with --rule-id ts-typecheck-before-finish WITHOUT --rule-file
    const dryRes = await spawnAsync(process.execPath, [
      SCREEN_CLI,
      '--checkpoints', cpFile,
      '--rule-id', 'ts-typecheck-before-finish',
      '--dry-run',
      '--format', 'json',
    ]);
    assert.equal(dryRes.status, 0, dryRes.stderr);
    const dryReport = JSON.parse(dryRes.stdout);
    assert.equal(dryReport.dry_run, true);
    assert.equal(dryReport.rule_id, 'ts-typecheck-before-finish');
    assert.equal(dryReport.rule_resolved, true);
    assert.equal(dryReport.rule_source, 'bundled');
    assert.equal(dryReport.evaluation_basis, 'proposed_next_action');
    assert.equal(dryReport.checkpoint_count, 5);

    // 2. Live CLI screening WITHOUT --rule-file resolves bundled stack rule and surfaces evaluation_basis in JSON & Markdown
    const { v1BaseUrl } = await startMockServer(({ res, jsonBody }) => {
      const last = jsonBody.messages.at(-1);
      const isTreatment = last?.role === 'user' && String(last.content).includes('TypeScript inputs changed');
      const cmd = isTreatment ? 'npm run build && npm run typecheck' : 'npm test';
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        model: jsonBody.model,
        choices: [{
          index: 0,
          finish_reason: 'tool_calls',
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [{ id: 'tc1', type: 'function', function: { name: 'bash', arguments: JSON.stringify({ command: cmd }) } }],
          },
        }],
        usage: { prompt_tokens: 400, completion_tokens: 40 },
      }));
    });

    const outJson = join(dir, 'ts-screen.json');
    const outMd = join(dir, 'ts-screen.md');
    const liveRes = await spawnAsync(process.execPath, [
      SCREEN_CLI,
      '--checkpoints', cpFile,
      '--rule-id', 'ts-typecheck-before-finish',
      '--runner', 'openai-compat',
      '--base-url', v1BaseUrl,
      '--model', 'deepseek-flash',
      '--thinking', 'disabled',
      '--concurrency', '2',
      '--out-json', outJson,
      '--out-md', outMd,
    ]);
    assert.equal(liveRes.status, 0, liveRes.stderr);
    const liveReport = JSON.parse(readFileSync(outJson, 'utf8'));
    const liveMd = readFileSync(outMd, 'utf8');
    assert.equal(liveReport.verdict, 'pass');
    assert.equal(liveReport.passed, true);
    assert.equal(liveReport.valid_checkpoints, 5);
    assert.equal(liveReport.conversion_lift, 1);
    assert.equal(liveReport.evaluation_basis, 'proposed_next_action');
    for (const pair of liveReport.checkpoints) {
      assert.equal(pair.enabled.status, 'pass');
      assert.equal(pair.enabled.evaluation_basis, 'proposed_next_action');
      assert.equal(pair.disabled.status, 'miss');
      assert.equal(pair.disabled.evaluation_basis, 'proposed_next_action');
      assert.equal(pair.enabled.prompt_prefix_sha256, pair.disabled.prompt_prefix_sha256);
    }
    assert.match(liveMd, /Evaluation basis:\*\*\s+`proposed_next_action`/);
    assert.match(liveMd, /not executed/i);
  });
});
