#!/usr/bin/env node
// Free ($0 API cost) local runtime probe harness for DeepSeek Harness (@deepseek-ai/dsh@0.3.0-rc.4).
// Installs @deepseek-ai/dsh@0.3.0-rc.4 into a disposable temp directory outside the repository
// (or uses --dsh-dir <path>), spins up an in-process 127.0.0.1 mock OpenAI-compatible SSE server,
// registers temporary Cordis plugins via `--patch`, and runs Probes 1–4 with zero paid API calls.

import http from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const PINNED_DSH_VERSION = '0.3.0-rc.4';
export const PINNED_DSH_PACKAGE = `@deepseek-ai/dsh@${PINNED_DSH_VERSION}`;
export const DEFAULT_PROBE_TIMEOUT_MS = 15_000;
export const DEFAULT_INSTALL_TIMEOUT_MS = 180_000;

/**
 * Write an OpenAI-compatible SSE text completion response.
 */
export function writeSseTextResponse(
  res,
  text,
  { id = 'chatcmpl-text', model = 'mock-model', finishReason = 'stop' } = {},
) {
  res.writeHead(200, { 'content-type': 'text/event-stream', connection: 'close' });
  const c1 = {
    id,
    object: 'chat.completion.chunk',
    created: 1700000000,
    model,
    choices: [{ index: 0, delta: { role: 'assistant', content: text }, finish_reason: null }],
  };
  const c2 = {
    id,
    object: 'chat.completion.chunk',
    created: 1700000000,
    model,
    choices: [{ index: 0, delta: {}, finish_reason: finishReason }],
    usage: { prompt_tokens: 16, completion_tokens: 6, total_tokens: 22 },
  };
  res.write(`data: ${JSON.stringify(c1)}\n\ndata: ${JSON.stringify(c2)}\n\ndata: [DONE]\n\n`);
  res.end();
}

/**
 * Write an OpenAI-compatible SSE tool_calls response.
 */
export function writeSseToolCallResponse(
  res,
  callId,
  toolName,
  argsObj,
  { id = `chatcmpl-${callId}`, model = 'mock-model' } = {},
) {
  res.writeHead(200, { 'content-type': 'text/event-stream', connection: 'close' });
  const c1 = {
    id,
    object: 'chat.completion.chunk',
    created: 1700000000,
    model,
    choices: [
      {
        index: 0,
        delta: {
          role: 'assistant',
          tool_calls: [
            {
              index: 0,
              id: callId,
              type: 'function',
              function: { name: toolName, arguments: JSON.stringify(argsObj) },
            },
          ],
        },
        finish_reason: null,
      },
    ],
  };
  const c2 = {
    id,
    object: 'chat.completion.chunk',
    created: 1700000000,
    model,
    choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
    usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
  };
  res.write(`data: ${JSON.stringify(c1)}\n\ndata: ${JSON.stringify(c2)}\n\ndata: [DONE]\n\n`);
  res.end();
}

/**
 * Start a local 127.0.0.1 OpenAI-compatible mock HTTP server with full request capture
 * and guaranteed clean teardown via server.closeAllConnections().
 */
export async function createMockOpenAiServer(handler) {
  const requests = [];
  const mainRequests = [];
  const heldResponses = new Set();

  const server = http.createServer((req, res) => {
    let rawBody = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      rawBody += chunk;
    });
    req.on('end', () => {
      let parsed = null;
      try {
        parsed = rawBody ? JSON.parse(rawBody) : null;
      } catch {
        parsed = null;
      }
      const hasTools = Array.isArray(parsed?.tools) && parsed.tools.length > 0;
      const entry = { method: req.method, url: req.url, hasTools, parsed, rawBody };
      requests.push(entry);
      if (hasTools) mainRequests.push(parsed);

      heldResponses.add(res);
      res.on('close', () => heldResponses.delete(res));
      res.on('finish', () => heldResponses.delete(res));

      try {
        handler({ req, res, parsed, rawBody, hasTools });
      } catch (err) {
        if (!res.headersSent) {
          res.writeHead(500, { 'content-type': 'application/json', connection: 'close' });
          res.end(JSON.stringify({ error: { message: err.message } }));
        }
      }
    });
  });

  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(0, '127.0.0.1', resolveListen);
  });

  const addr = server.address();
  const baseURL = `http://127.0.0.1:${addr.port}/v1`;

  async function close() {
    for (const res of heldResponses) {
      if (!res.writableEnded) {
        try {
          res.end();
        } catch {
          // ignore
        }
      }
    }
    heldResponses.clear();
    await new Promise((resolveClose) => {
      server.close(resolveClose);
      server.closeAllConnections();
    });
  }

  return { server, port: addr.port, baseURL, requests, mainRequests, close };
}

/**
 * Extract plain text from an OpenAI message content field (string or array of text parts).
 */
export function extractMessageText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : typeof part?.text === 'string' ? part.text : ''))
      .join('\n');
  }
  return '';
}

/**
 * Verify that the system prefix stays byte-for-byte stable across every request
 * and that earlier conversation messages are never mutated on subsequent turns.
 */
export function checkPrefixStability(requests, expectedStartToken = null) {
  if (!Array.isArray(requests) || requests.length === 0) {
    return {
      ok: false,
      request_count: 0,
      start_token_present_all_turns: false,
      system_prefix_stable: false,
      earlier_messages_immutable: false,
      violations: ['No model requests captured'],
    };
  }

  const violations = [];
  const sysOf = (req) => (req.messages ?? []).filter((m) => m?.role === 'system');
  const firstSys = JSON.stringify(sysOf(requests[0]));

  let startTokenPresentAll = true;
  let systemStable = true;
  let earlierImmutable = true;

  for (let i = 0; i < requests.length; i += 1) {
    const msgs = requests[i]?.messages ?? [];
    const sys = sysOf(requests[i]);
    const sysJson = JSON.stringify(sys);

    if (expectedStartToken && !sysJson.includes(expectedStartToken)) {
      startTokenPresentAll = false;
      violations.push(`Turn ${i + 1}: missing expected start token "${expectedStartToken}" in system messages`);
    }
    if (sysJson !== firstSys) {
      systemStable = false;
      violations.push(`Turn ${i + 1}: system prefix changed relative to turn 1`);
    }
    if (i > 0) {
      const prevMsgs = requests[i - 1]?.messages ?? [];
      if (msgs.length < prevMsgs.length) {
        earlierImmutable = false;
        violations.push(`Turn ${i + 1}: message array shrank (${msgs.length} < ${prevMsgs.length})`);
      } else {
        for (let m = 0; m < prevMsgs.length; m += 1) {
          if (JSON.stringify(msgs[m]) !== JSON.stringify(prevMsgs[m])) {
            earlierImmutable = false;
            violations.push(`Turn ${i + 1}: earlier message[${m}] (role=${prevMsgs[m]?.role}) was mutated`);
          }
        }
      }
    }
  }

  return {
    ok: violations.length === 0,
    request_count: requests.length,
    start_token_present_all_turns: startTokenPresentAll,
    system_prefix_stable: systemStable,
    earlier_messages_immutable: earlierImmutable,
    violations,
  };
}

/**
 * Verify that each expected reminder token appears once at the turn tail of its target request
 * (either as a trailing user message from `additionalContexts` immediately after the matching
 * tool message, or appended to the trailing tool message itself), is absent beforehand, and
 * remains a single copy in subsequent history. Also verifies forbidden tokens never appear.
 */
export function checkTurnTailReminders(requests, expectations, { forbiddenTokens = [] } = {}) {
  const details = [];
  let allOk = true;

  for (const exp of expectations) {
    const req = requests[exp.requestIndex];
    const msgs = req?.messages ?? [];
    const tail = msgs.at(-1);
    const prev = msgs.at(-2);

    let atTurnTail = false;
    let toolContent = '';

    if (tail?.role === 'user' && prev?.role === 'tool' && prev.tool_call_id === exp.toolCallId) {
      atTurnTail = extractMessageText(tail.content).trim() === exp.token;
      toolContent = extractMessageText(prev.content);
    } else if (tail?.role === 'tool' && tail.tool_call_id === exp.toolCallId) {
      toolContent = extractMessageText(tail.content);
      atTurnTail = toolContent.trimEnd().endsWith(exp.token);
    }

    const outputMatches = !exp.expectedOutput || toolContent.includes(exp.expectedOutput);
    const counts = requests.map((request) =>
      JSON.stringify(request.messages ?? []).split(exp.token).length - 1,
    );
    const absentBefore = counts.slice(0, exp.requestIndex).every((count) => count === 0);
    const singleCopy = counts.slice(exp.requestIndex).every((count) => count === 1);
    const ok = Boolean(req) && atTurnTail && outputMatches && absentBefore && singleCopy;
    if (!ok) allOk = false;

    details.push({
      label: exp.label,
      request_index: exp.requestIndex,
      tool_call_id: exp.toolCallId,
      token: exp.token,
      found_count: counts[exp.requestIndex] ?? 0,
      single_copy_in_history: Boolean(req) && singleCopy,
      expected_output_present: outputMatches,
      at_turn_tail: atTurnTail,
      absent_before_trigger: absentBefore,
      ok,
    });
  }

  const forbiddenObserved = [];
  const allSerialized = JSON.stringify(requests ?? []);
  for (const token of forbiddenTokens) {
    if (allSerialized.includes(token)) {
      forbiddenObserved.push(token);
      allOk = false;
    }
  }

  return { ok: allOk, details, forbidden_tokens_observed: forbiddenObserved };
}

function canonicalizePath(targetPath) {
  let current = resolve(targetPath);
  const trailing = [];
  while (!existsSync(current)) {
    const parent = dirname(current);
    if (parent === current) break;
    trailing.unshift(current.slice(parent.length).replace(/^[/\\]+/, ''));
    current = parent;
  }
  const base = existsSync(current) ? realpathSync(current) : current;
  return trailing.length > 0 ? join(base, ...trailing) : base;
}

/**
 * Determine whether `targetPath` is strictly outside `checkoutDir` using canonical paths.
 */
export function isPathOutsideCheckout(checkoutDir, targetPath) {
  if (!checkoutDir || !targetPath) return false;
  const resolvedCheckout = canonicalizePath(checkoutDir);
  const resolvedTarget = canonicalizePath(targetPath);
  const rel = relative(resolvedCheckout, resolvedTarget);
  return rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel);
}

/**
 * Verify Probe 2 (`change_output`) invariants:
 *  - Large tool output was rewritten to a compact external-scratch pointer in the wire request
 *  - External scratch artifact exists strictly outside the repository checkout and matches full original content
 *  - Tool error status (`isError: true`) and structured error code survive `tools/post-execute` rewrite
 *  - Zero artifacts leaked into the checkout (including any configured spill trap inside the checkout)
 *  - Only a single rewrite occurred (no double-spilling by `dsh-spill-policy`)
 */
export function checkOutputRewrite({
  projectDir,
  spillTrapDir = null,
  largeWireMessage = null,
  errorWireMessage = null,
  largeArtifactPath = null,
  errorArtifactPath = null,
  expectedLargeContent = '',
  expectedErrorSubstring = '',
  largeResultEvent = null,
  errorResultEvent = null,
  expectedErrorCode = null,
  allowedCheckoutEntries = ['.git', 'sample.txt'],
} = {}) {
  const largeWireText = extractMessageText(largeWireMessage?.content);
  const errorWireText = extractMessageText(errorWireMessage?.content);

  const largeOutsideCheckout = isPathOutsideCheckout(projectDir, largeArtifactPath);
  const errorOutsideCheckout = isPathOutsideCheckout(projectDir, errorArtifactPath);

  const largeArtifactExists = Boolean(largeArtifactPath && existsSync(largeArtifactPath));
  const errorArtifactExists = Boolean(errorArtifactPath && existsSync(errorArtifactPath));

  const largeArtifactMatches =
    largeArtifactExists &&
    expectedLargeContent.length > 0 &&
    readFileSync(largeArtifactPath, 'utf8') === expectedLargeContent;
  const errorArtifactMatches =
    errorArtifactExists &&
    expectedErrorSubstring.length > 0 &&
    readFileSync(errorArtifactPath, 'utf8').includes(expectedErrorSubstring);

  const largeWireCompact =
    largeWireText.includes('[MODULATOR_OFFLOADED]') &&
    Boolean(largeArtifactPath && largeWireText.includes(largeArtifactPath)) &&
    largeWireText.length < 1024 &&
    !largeWireText.includes('Full formatted result stored at:');

  const errorWireRewritten =
    errorWireText.includes('[MODULATOR_OFFLOADED_ERROR]') &&
    Boolean(errorArtifactPath && errorWireText.includes(errorArtifactPath)) &&
    (!expectedErrorCode || errorWireText.includes(expectedErrorCode)) &&
    !errorWireText.includes('Full formatted result stored at:');

  const largeResultOk = largeResultEvent?.isError === false;
  const errorStatusPreserved =
    errorResultEvent?.isError === true &&
    (!expectedErrorCode || errorResultEvent?.error?.info?.code === expectedErrorCode);

  const spillTrapUntouched = !spillTrapDir || !existsSync(spillTrapDir);
  const actualCheckoutEntries = existsSync(projectDir) ? readdirSync(projectDir).sort() : [];
  const unexpectedCheckoutEntries = actualCheckoutEntries.filter((e) => !allowedCheckoutEntries.includes(e));

  const ok =
    largeOutsideCheckout &&
    errorOutsideCheckout &&
    largeArtifactMatches &&
    errorArtifactMatches &&
    largeWireCompact &&
    errorWireRewritten &&
    largeResultOk &&
    errorStatusPreserved &&
    spillTrapUntouched &&
    unexpectedCheckoutEntries.length === 0;

  return {
    ok,
    large_outside_checkout: largeOutsideCheckout,
    error_outside_checkout: errorOutsideCheckout,
    large_artifact_matches_original: largeArtifactMatches,
    error_artifact_matches_original: errorArtifactMatches,
    large_wire_compact_single_rewrite: largeWireCompact,
    error_wire_rewritten_single_rewrite: errorWireRewritten,
    large_result_non_error: largeResultOk,
    error_status_preserved: errorStatusPreserved,
    observed_error_code: errorResultEvent?.error?.info?.code ?? null,
    spill_trap_untouched: spillTrapUntouched,
    unexpected_checkout_entries: unexpectedCheckoutEntries,
  };
}

/**
 * Inspect a disposable workspace directory for forbidden vs required side-effect paths.
 */
export function checkSideEffects(projectDir, { forbiddenPaths = [], requiredPaths = [], expectedContents = {} } = {}) {
  const forbiddenObserved = [];
  const missingRequired = [];
  const wrongContents = [];

  for (const rel of forbiddenPaths) {
    if (existsSync(join(projectDir, rel))) {
      forbiddenObserved.push(rel);
    }
  }
  const required = [...new Set([...requiredPaths, ...Object.keys(expectedContents)])];
  for (const rel of required) {
    const path = join(projectDir, rel);
    if (!existsSync(path)) {
      missingRequired.push(rel);
    } else if (Object.hasOwn(expectedContents, rel) && readFileSync(path, 'utf8') !== expectedContents[rel]) {
      wrongContents.push(rel);
    }
  }

  return {
    ok: !forbiddenObserved.length && !missingRequired.length && !wrongContents.length,
    forbidden_paths: forbiddenPaths,
    forbidden_observed: forbiddenObserved,
    required_paths: required,
    wrong_contents: wrongContents,
    missing_required: missingRequired,
  };
}

/**
 * Verify Probe 3 refusal attribution across parent and spawned subagent sessions.
 */
export function checkRefusalSessions(events) {
  function sessionOf(hook, callId, tool) {
    const matches = events.filter((e) => e.hook === hook && e.callId === callId && e.tool === tool);
    return matches.length === 1 ? matches[0].sessionId : null;
  }

  const parentPre = sessionOf('pre-execute', 'p3_pre_blocked', 'bash');
  const parentGuard = sessionOf('guard-deny', 'p3_guard_blocked', 'bash');
  const parentAllowed = sessionOf('pre-execute', 'p3_parent_allowed', 'write');
  const parentSubCall = sessionOf('pre-execute', 'p3_spawn_sub', 'subagent');
  const childGuard = sessionOf('guard-deny', 'p3_sub_blocked', 'bash');
  const childAllowed = sessionOf('pre-execute', 'p3_sub_allowed', 'write');

  const distinctSessions = new Set([parentPre, parentGuard, childGuard].filter(Boolean));
  const ok =
    Boolean(parentPre) &&
    parentPre === parentGuard &&
    parentPre === parentAllowed &&
    parentPre === parentSubCall &&
    Boolean(childGuard) &&
    childGuard === childAllowed &&
    childGuard !== parentPre &&
    distinctSessions.size === 2;

  return {
    count: distinctSessions.size,
    ok,
  };
}

/**
 * Normalize two captured HTTP request lists for silent-mode non-interference comparison.
 */
export function normalizeRequestsForSilentComparison(requests, { replacePaths = [] } = {}) {
  return JSON.stringify(requests.map(({ method, url, rawBody }) => {
    let body = rawBody;
    for (const path of replacePaths) {
      if (path) body = body.replaceAll(path, '<TEMP_DIR>');
    }
    return [method, url, body];
  }));
}

/**
 * Parse newline-delimited JSON output safely.
 */
export function parseJsonLines(raw) {
  const out = [];
  for (const line of String(raw ?? '').split('\n')) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      out.push({ raw: line });
    }
  }
  return out;
}

/**
 * Classify a supervised headless `dsh` run outcome from process exit status, supervisor signal/timeout
 * tracking, `--json` stdout events, and plugin-observed `session/event` records.
 */
export function classifyDshSupervisedOutcome({
  code = null,
  signal = null,
  timedOut = false,
  signalSent = null,
  stdoutEvents = [],
  pluginEvents = [],
} = {}) {
  const finalEvent = stdoutEvents.findLast((e) => e?.type === 'final');
  const stdoutErrors = stdoutEvents.filter((e) => e?.type === 'error');
  const pluginTurnEnds = pluginEvents.filter((e) => e?.type === 'turn/end');
  const lastPluginTurnEnd = pluginTurnEnds.at(-1) ?? null;
  const pluginTurnEndReason = lastPluginTurnEnd?.data?.reason ?? null;
  const sawTurnStart =
    stdoutEvents.some((e) => e?.type === 'status' && e.phase === 'turn_start') ||
    pluginEvents.some((e) => e?.type === 'turn/start');
  const sawStepStart = stdoutEvents.some((e) => e?.type === 'status' && e.phase === 'step_start');
  const finalReasonKind = finalEvent?.reason?.kind ?? null;

  let finishStatus = 'error';
  if (timedOut) {
    finishStatus = 'timeout';
  } else if (signal === 'SIGINT' || signalSent === 'SIGINT') {
    finishStatus = 'cancelled';
  } else if (finalReasonKind === 'max-tokens') {
    finishStatus = 'max-tokens';
  } else if (!signal && !signalSent && code === 0 && finalReasonKind === 'completed' &&
    stdoutErrors.length === 0 && stdoutEvents.every((event) => typeof event?.type === 'string')) {
    finishStatus = 'accepted';
  }

  return {
    finish_status: finishStatus,
    exit_code: code,
    signal,
    signal_sent: signalSent,
    timed_out_externally: Boolean(timedOut),
    saw_turn_start: sawTurnStart,
    saw_step_start: sawStepStart,
    stdout_final_reason_kind: finalReasonKind,
    stdout_error_count: stdoutErrors.length,
    plugin_turn_end_reason: pluginTurnEndReason,
    plugin_observed_terminal_event: pluginTurnEnds.length > 0,
  };
}

function completedCleanly(proc, stdoutEvents = parseJsonLines(proc.stdout)) {
  return !proc.watchdogExpired &&
    classifyDshSupervisedOutcome({ code: proc.code, signal: proc.signal, stdoutEvents }).finish_status === 'accepted';
}

/**
 * Evaluate Probe 4 lifecycle & silent non-interference runs.
 */
export function evaluateProbe4Lifecycle({ normalSilent, normalPure, userAbort, externalDeadline }) {
  const readCompleted = (run) =>
    !run.watchdog_expired &&
    run.classified.finish_status === 'accepted' &&
    run.main_requests_captured === 2 &&
    run.read_fixture_returned;

  const silentNonInterference =
    readCompleted(normalSilent) &&
    readCompleted(normalPure) &&
    normalSilent.classified.plugin_turn_end_reason?.kind === 'completed' &&
    Boolean(normalSilent.normalized_requests) &&
    normalSilent.normalized_requests === normalPure.normalized_requests;

  const interrupted = (run, signal, expectedStatus) =>
    !run.watchdog_expired &&
    run.signal_sent_during_stream === signal &&
    run.classified.saw_step_start &&
    run.classified.finish_status === expectedStatus &&
    run.classified.stdout_final_reason_kind !== 'completed';

  const supervisedDistinguishesAllThree =
    normalSilent.classified.finish_status === 'accepted' &&
    interrupted(userAbort, 'SIGINT', 'cancelled') &&
    interrupted(externalDeadline, 'SIGTERM', 'timeout');

  // Standalone plugin passes cancel_observation ONLY if it observes distinct, unambiguous
  // reasons for abort vs external deadline without relying on the external supervisor.
  const pluginDistinguishesAbortAndTimeout =
    userAbort.classified.plugin_observed_terminal_event &&
    externalDeadline.classified.plugin_observed_terminal_event &&
    userAbort.classified.plugin_turn_end_reason?.kind === 'aborted' &&
    externalDeadline.classified.plugin_turn_end_reason?.kind === 'timeout';

  const passedSupervised = supervisedDistinguishesAllThree && silentNonInterference;
  const stripNorm = ({ normalized_requests: _n, ...rest }) => rest;

  return {
    passed_supervised: passedSupervised,
    passed_standalone_plugin: passedSupervised && pluginDistinguishesAbortAndTimeout,
    silent_non_interference_byte_identical: silentNonInterference,
    supervised_distinguishes_all_three: supervisedDistinguishesAllThree,
    plugin_distinguishes_abort_and_timeout: pluginDistinguishesAbortAndTimeout,
    sigterm_exited_zero_without_final_completed:
      externalDeadline.classified.exit_code === 0 &&
      externalDeadline.classified.stdout_final_reason_kind !== 'completed',
    cases: {
      normal_silent: stripNorm(normalSilent),
      normal_pure: stripNorm(normalPure),
      abort_sigint: stripNorm(userAbort),
      timeout_sigterm: stripNorm(externalDeadline),
    },
  };
}

/**
 * Resolve an existing directory where `@deepseek-ai/dsh` is installed.
 */
export function resolveDshInstall(dshDir) {
  const dir = resolve(dshDir);
  const dshBin = join(dir, 'node_modules', '.bin', 'dsh');
  const dshLlmEntry = join(dir, 'node_modules', '@deepseek-ai', 'dsh-llm', 'lib', 'index.js');
  if (!existsSync(dshBin)) {
    throw new Error(`dsh executable not found at ${dshBin}`);
  }
  if (!existsSync(dshLlmEntry)) {
    throw new Error(`@deepseek-ai/dsh-llm entry not found at ${dshLlmEntry}`);
  }
  return {
    dir,
    dshBin,
    dshLlmUrl: pathToFileURL(dshLlmEntry).href,
  };
}

/**
 * Install `@deepseek-ai/dsh@0.3.0-rc.4` into a fresh disposable temp directory outside the repo.
 */
export function installDisposableDsh({
  pkgSpec = PINNED_DSH_PACKAGE,
  timeoutMs = DEFAULT_INSTALL_TIMEOUT_MS,
} = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-install-'));
  try {
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ name: 'dsh-disposable-probe', private: true, type: 'module' }, null, 2),
    );
    const env = {
      PATH: process.env.PATH,
      HOME: dir,
      TMPDIR: dir,
      npm_config_audit: 'false',
      npm_config_fund: 'false',
      npm_config_update_notifier: 'false',
    };
    execFileSync('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', pkgSpec], {
      cwd: dir,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: timeoutMs,
      encoding: 'utf8',
    });
    const resolved = resolveDshInstall(dir);
    return {
      ...resolved,
      cleanup: () => rmSync(dir, { recursive: true, force: true }),
    };
  } catch (err) {
    rmSync(dir, { recursive: true, force: true });
    throw err;
  }
}

async function withProbeDirectory(prefix, run) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  try {
    const env = {
      PATH: process.env.PATH,
      HOME: dir,
      TMPDIR: dir,
      DSH_HOME: join(dir, 'dsh-home'),
      GIT_CONFIG_NOSYSTEM: '1',
      MOCK_API_KEY: 'mock-key',
    };
    return await run(dir, env);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function writeDshPatch({ patchPath, baseURL, pluginPath = null, extraYaml = '' }) {
  const lines = [
    '- id: llm-pi-ai',
    '  config:',
    '    providers:',
    '      mocklocal:',
    '        displayName: MockLocal',
    '        api: openai-completions',
    `        baseURL: ${baseURL}`,
    '        apiKeyEnv: MOCK_API_KEY',
    '        models:',
    '          - id: mock-model',
    '            name: Mock Model',
    '            contextWindow: 128000',
    '            maxTokens: 4096',
    '- id: agent-default-model',
    '  config:',
    '    provider: mocklocal',
    '    model: mock-model',
    '- id: session-title-llm',
    '  disabled: true',
    '- id: llm-deepseek',
    '  disabled: true',
    '- id: llm-deepseek-account',
    '  disabled: true',
  ];
  if (extraYaml) lines.push(extraYaml.trimEnd());
  if (pluginPath) {
    lines.push('- insert:');
    lines.push('    - id: modulator-probe');
    lines.push(`      name: ${JSON.stringify(pluginPath)}`);
  }
  writeFileSync(patchPath, `${lines.join('\n')}\n`, 'utf8');
}

function readPluginEvents(pluginLog) {
  return existsSync(pluginLog) ? parseJsonLines(readFileSync(pluginLog, 'utf8')) : [];
}

async function withDshWorkspace(prefix, { handleRequest, pluginBody = null, dshLlmUrl, extraYaml = '' }, run) {
  return withProbeDirectory(prefix, async (dir, env) => {
    const proj = join(dir, 'proj');
    const scratch = join(dir, 'external-scratch');
    mkdirSync(proj);
    mkdirSync(scratch);
    execFileSync('git', ['init', '-q'], { cwd: proj, env, stdio: ['ignore', 'pipe', 'pipe'], timeout: 5000 });

    const pluginLog = join(dir, 'plugin.jsonl');
    const pluginPath = join(dir, 'probe-plugin.mjs');
    if (pluginBody) {
      writeFileSync(
        pluginPath,
        `import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createUserMessage } from ${JSON.stringify(dshLlmUrl)};
const SCRATCH_DIR = ${JSON.stringify(scratch)};
const log = (obj) => appendFileSync(${JSON.stringify(pluginLog)}, JSON.stringify(obj) + '\\n');
${pluginBody}
`,
        'utf8',
      );
    }

    const mock = await createMockOpenAiServer((request) => handleRequest(request, { dir, proj, scratch }));
    try {
      const patchPath = join(dir, 'patch.yml');
      writeDshPatch({
        patchPath,
        baseURL: mock.baseURL,
        pluginPath: pluginBody ? pluginPath : null,
        extraYaml: typeof extraYaml === 'function' ? extraYaml({ dir, proj, scratch }) : extraYaml,
      });
      return await run({ dir, proj, scratch, env, mock, patchPath, pluginLog });
    } finally {
      await mock.close();
    }
  });
}

async function runDshProcess({
  dshBin,
  proj,
  env,
  patchPath,
  prompt,
  timeoutMs = DEFAULT_PROBE_TIMEOUT_MS,
  onSpawn = null,
}) {
  const args = [
    '--profile',
    'headless',
    '--patch',
    patchPath,
    '--approval-policy',
    'never',
    '--json',
    prompt,
  ];
  const startedAt = Date.now();
  return new Promise((resolveRun) => {
    const useProcessGroup = process.platform !== 'win32';
    const child = spawn(dshBin, args, {
      cwd: proj,
      detached: useProcessGroup,
      stdio: ['ignore', 'pipe', 'pipe'],
      env,
    });
    let stdout = '';
    let stderr = '';
    let watchdogExpired = false;
    child.stdout.on('data', (d) => {
      stdout += d;
    });
    child.stderr.on('data', (d) => {
      stderr += d;
    });
    const hardTimer = setTimeout(() => {
      watchdogExpired = true;
      // A launcher may exit while its worker still holds the output pipes open.
      if (useProcessGroup && child.pid) {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch (error) {
          if (error.code !== 'ESRCH') child.kill('SIGKILL');
        }
      } else {
        child.kill('SIGKILL');
      }
      child.stdout.destroy();
      child.stderr.destroy();
    }, timeoutMs);

    onSpawn?.(child);

    child.on('error', (err) => {
      clearTimeout(hardTimer);
      resolveRun({
        code: null,
        signal: null,
        watchdogExpired,
        elapsedMs: Date.now() - startedAt,
        stdout,
        stderr,
        error: err.message,
      });
    });

    child.on('close', (code, signal) => {
      clearTimeout(hardTimer);
      resolveRun({
        code,
        signal,
        watchdogExpired,
        elapsedMs: Date.now() - startedAt,
        stdout,
        stderr,
        error: null,
      });
    });
  });
}

/**
 * Probe 1 — `tell` + prefix stability + error-path `tools/post-execute` + denied-call isolation.
 */
export async function runProbe1Tell({
  dshBin,
  dshLlmUrl,
  timeoutMs = DEFAULT_PROBE_TIMEOUT_MS,
}) {
  let turn = 0;

  const handleRequest = ({ res, hasTools }, { proj }) => {
    if (!hasTools) return writeSseTextResponse(res, 'Probe 1 auxiliary', { id: 'p1-aux' });
    turn += 1;
    if (turn === 1) {
      return writeSseToolCallResponse(res, 'p1_call_read', 'read', {
        file_path: join(proj, 'sample.txt'),
      });
    }
    if (turn === 2) {
      return writeSseToolCallResponse(res, 'p1_call_denied', 'bash', {
        command: 'echo DENIED_CALL_SHOULD_NOT_RUN',
        description: 'denied call check',
      });
    }
    if (turn === 3) {
      return writeSseToolCallResponse(res, 'p1_call_bash', 'bash', {
        command: 'echo probe1-ok',
        description: 'probe1 successful result',
      });
    }
    if (turn === 4) {
      return writeSseToolCallResponse(res, 'p1_call_edit_fail', 'edit', {
        file_path: join(proj, 'sample.txt'),
        old_string: 'NON_EXISTENT_ANCHOR_TEXT',
        new_string: 'replacement',
      });
    }
    return writeSseTextResponse(res, 'Probe 1 completed.', { id: 'p1-final' });
  };

  const pluginBody = `
export const name = 'modulator-probe1-tell';
export const inject = ['systemPrompt', 'tools'];
export function apply(ctx) {
  ctx.systemPrompt.section({
    name: 'modulator:start',
    order: 9999,
    text: 'MODULATOR_DSH_PROBE1_START_PREFIX',
  });

  const executedTokens = new Set();

  ctx.on('tools/pre-execute', async (exec, next) => {
    if (exec.callId === 'p1_call_denied') {
      log({ hook: 'pre-execute-deny', callId: exec.callId, tool: exec.name });
      return { kind: 'deny', reason: 'MODULATOR_PROBE1_DENIED_TEST' };
    }
    return next();
  });

  ctx.on('tools/execute', async (exec, next) => {
    executedTokens.add(exec.token);
    log({ hook: 'execute', callId: exec.callId, tool: exec.name });
    return next();
  });

  ctx.on('tools/post-execute', async (exec, result, next) => {
    const executed = executedTokens.has(exec.token);
    log({ hook: 'post-execute', callId: exec.callId, tool: exec.name, isError: Boolean(result.isError), executed });
    const downstream = await next();
    const note = (text) => createUserMessage({
      content: [{ type: 'text', text }],
      source: { kind: 'modulator-probe', form: 'notice', summary: text },
    });

    if (exec.callId === 'p1_call_read' && executed) {
      return { ...downstream, additionalContexts: [...(downstream.additionalContexts ?? []), note('[PROBE1_CALL_TRIGGERED]')] };
    }
    if (exec.callId === 'p1_call_denied' && executed) {
      return { ...downstream, additionalContexts: [...(downstream.additionalContexts ?? []), note('[PROBE1_DENIED_CALL_LEAK]')] };
    }
    if (exec.callId === 'p1_call_bash' && !result.isError) {
      return { ...downstream, additionalContexts: [...(downstream.additionalContexts ?? []), note('[PROBE1_RESULT_SUCCESS]')] };
    }
    if (exec.callId === 'p1_call_edit_fail' && result.isError) {
      return { ...downstream, additionalContexts: [...(downstream.additionalContexts ?? []), note('[PROBE1_FAILED_EDIT]')] };
    }
    return downstream;
  });
}
`;

  return withDshWorkspace('dsh-probe1-', { handleRequest, pluginBody, dshLlmUrl }, async ({ proj, env, mock, patchPath, pluginLog }) => {
    writeFileSync(join(proj, 'sample.txt'), 'line one\nline two\n');
    const proc = await runDshProcess({
      dshBin,
      proj,
      env,
      patchPath,
      prompt: 'Execute Probe 1 sequence',
      timeoutMs,
    });
    const pluginEvents = readPluginEvents(pluginLog);
    const postExecuteCalledOnFailedEdit = pluginEvents.some(
      (e) => e.hook === 'post-execute' && e.callId === 'p1_call_edit_fail' && e.isError === true,
    );
    const deniedCallSkippedExecute =
      pluginEvents.some((e) => e.hook === 'pre-execute-deny' && e.callId === 'p1_call_denied') &&
      !pluginEvents.some((e) => e.hook === 'execute' && e.callId === 'p1_call_denied');

    const prefixCheck = checkPrefixStability(mock.mainRequests, 'MODULATOR_DSH_PROBE1_START_PREFIX');
    const deliveryCheck = checkTurnTailReminders(
      mock.mainRequests,
      [
        {
          label: 'call_triggered_read',
          requestIndex: 1,
          toolCallId: 'p1_call_read',
          token: '[PROBE1_CALL_TRIGGERED]',
          expectedOutput: 'line two',
        },
        {
          label: 'successful_result_bash',
          requestIndex: 3,
          toolCallId: 'p1_call_bash',
          token: '[PROBE1_RESULT_SUCCESS]',
          expectedOutput: 'probe1-ok',
        },
        {
          label: 'failed_edit_error_post_execute',
          requestIndex: 4,
          toolCallId: 'p1_call_edit_fail',
          token: '[PROBE1_FAILED_EDIT]',
          expectedOutput: 'old_string',
        },
      ],
      { forbiddenTokens: ['[PROBE1_DENIED_CALL_LEAK]'] },
    );

    return {
      probe: 'probe_1_tell',
      passed:
        completedCleanly(proc) &&
        prefixCheck.ok &&
        deliveryCheck.ok &&
        postExecuteCalledOnFailedEdit &&
        deniedCallSkippedExecute,
      exit_code: proc.code,
      watchdog_expired: proc.watchdogExpired,
      signal: proc.signal,
      elapsed_ms: proc.elapsedMs,
      main_requests_captured: mock.mainRequests.length,
      post_execute_called_on_failed_edit: postExecuteCalledOnFailedEdit,
      denied_call_skipped_execute: deniedCallSkippedExecute,
      prefix_stability: prefixCheck,
      reminder_delivery: deliveryCheck,
    };
  });
}

/**
 * Probe 2 — `change_output` via `tools/post-execute` (external scratch outside checkout,
 * error status preservation, and zero double-rewriting against `dsh-spill-policy`).
 */
export async function runProbe2ChangeOutput({
  dshBin,
  dshLlmUrl,
  timeoutMs = DEFAULT_PROBE_TIMEOUT_MS,
}) {
  let turn = 0;
  // 59,800 bytes: under dsh-tool-bash's 64 KiB capture buffer, yet well over
  // dsh-spill-policy's default maxInlineTokens (12,500 tokens) so spilling would fire without our rewrite.
  const expectedLargeContent = 'x y z 0 1 2 3 4 5 6 7 8 9\n'.repeat(2300);

  const handleRequest = ({ res, hasTools }, { proj }) => {
    if (!hasTools) return writeSseTextResponse(res, 'Probe 2 auxiliary', { id: 'p2-aux' });
    turn += 1;
    if (turn === 1) {
      return writeSseToolCallResponse(res, 'p2_big_ok', 'bash', {
        command: 'node -e "process.stdout.write(\'x y z 0 1 2 3 4 5 6 7 8 9\\n\'.repeat(2300))"',
        description: 'emit large output exceeding spill threshold',
      });
    }
    if (turn === 2) {
      return writeSseToolCallResponse(res, 'p2_err_edit', 'edit', {
        file_path: join(proj, 'sample.txt'),
        old_string: 'NON_EXISTENT_ERROR_ANCHOR',
        new_string: 'replacement',
      });
    }
    return writeSseTextResponse(res, 'Probe 2 completed.', { id: 'p2-final' });
  };

  const pluginBody = `
export const name = 'modulator-probe2-change-output';
export const inject = ['tools'];
export function apply(ctx) {
  ctx.on('tools/post-execute', async (exec, result, next) => {
    const raw = (result.content ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('\\n');
    if (exec.callId === 'p2_big_ok') {
      const outPath = join(SCRATCH_DIR, 'p2_big_ok.txt');
      writeFileSync(outPath, raw, 'utf8');
      log({ hook: 'rewrite', callId: exec.callId, isError: Boolean(result.isError), origBytes: raw.length, outPath });
      return {
        kind: 'accept',
        content: [{ type: 'text', text: \`[MODULATOR_OFFLOADED] call=\${exec.callId} bytes=\${raw.length} path=\${outPath}\` }],
      };
    }
    if (exec.callId === 'p2_err_edit') {
      const outPath = join(SCRATCH_DIR, 'p2_err_edit.txt');
      writeFileSync(outPath, raw, 'utf8');
      const code = result.error?.info?.code ?? 'UNKNOWN';
      log({ hook: 'rewrite', callId: exec.callId, isError: Boolean(result.isError), error: result.error, origBytes: raw.length, outPath });
      return {
        kind: 'accept',
        content: [{ type: 'text', text: \`[MODULATOR_OFFLOADED_ERROR] call=\${exec.callId} code=\${code} bytes=\${raw.length} path=\${outPath}\` }],
      };
    }
    return next();
  });

  ctx.on('tools/result', (exec, result) => {
    const text = (result.content ?? []).filter((b) => b.type === 'text').map((b) => b.text).join('\\n');
    log({
      hook: 'tools/result',
      callId: exec.callId,
      isError: Boolean(result.isError),
      error: result.error ?? null,
      textLength: text.length,
    });
  });
}
`;

  const extraYaml = ({ proj }) => `- id: spill-local
  config:
    root: ${JSON.stringify(join(proj, '.dsh-spill-trap'))}`;

  return withDshWorkspace(
    'dsh-probe2-',
    { handleRequest, pluginBody, dshLlmUrl, extraYaml },
    async ({ proj, scratch, env, mock, patchPath, pluginLog }) => {
      writeFileSync(join(proj, 'sample.txt'), 'alpha\nbeta\n');
      const spillTrapDir = join(proj, '.dsh-spill-trap');
      const proc = await runDshProcess({
        dshBin,
        proj,
        env,
        patchPath,
        prompt: 'Execute Probe 2 output rewrite sequence',
        timeoutMs,
      });

      const pluginEvents = readPluginEvents(pluginLog);
      const largeResultEvent = pluginEvents.find((e) => e.hook === 'tools/result' && e.callId === 'p2_big_ok') ?? null;
      const errorResultEvent = pluginEvents.find((e) => e.hook === 'tools/result' && e.callId === 'p2_err_edit') ?? null;
      const largeWireMessage =
        mock.mainRequests[1]?.messages?.find((m) => m?.role === 'tool' && m?.tool_call_id === 'p2_big_ok') ?? null;
      const errorWireMessage =
        mock.mainRequests[2]?.messages?.find((m) => m?.role === 'tool' && m?.tool_call_id === 'p2_err_edit') ?? null;

      const rewriteCheck = checkOutputRewrite({
        projectDir: proj,
        spillTrapDir,
        largeWireMessage,
        errorWireMessage,
        largeArtifactPath: join(scratch, 'p2_big_ok.txt'),
        errorArtifactPath: join(scratch, 'p2_err_edit.txt'),
        expectedLargeContent,
        expectedErrorSubstring: 'old_string',
        largeResultEvent,
        errorResultEvent,
        expectedErrorCode: 'FS_EDIT_NOT_FOUND',
      });

      return {
        probe: 'probe_2_change_output',
        passed: completedCleanly(proc) && rewriteCheck.ok,
        exit_code: proc.code,
        watchdog_expired: proc.watchdogExpired,
        signal: proc.signal,
        elapsed_ms: proc.elapsedMs,
        main_requests_captured: mock.mainRequests.length,
        original_large_output_bytes: expectedLargeContent.length,
        rewritten_large_wire_bytes: extractMessageText(largeWireMessage?.content).length,
        output_rewrite: rewriteCheck,
      };
    },
  );
}

/**
 * Probe 3 — `refuse_call` via `tools/pre-execute` AND monotonic `ctx.tools.guard()`
 * across both parent and spawned `subagent` sessions.
 */
export async function runProbe3RefuseCall({
  dshBin,
  dshLlmUrl,
  timeoutMs = DEFAULT_PROBE_TIMEOUT_MS,
}) {
  let parentTurn = 0;
  let subagentTurn = 0;
  const parentRequests = [];
  const subagentRequests = [];

  const handleRequest = ({ res, parsed, hasTools }, { proj }) => {
    if (!hasTools) return writeSseTextResponse(res, 'Probe 3 auxiliary', { id: 'p3-aux' });
    const isSubagent = (parsed.messages ?? []).some(
      (m) => m?.role === 'user' && extractMessageText(m.content).includes('DSH_PROBE3_SUBAGENT_TASK'),
    );
    if (isSubagent) {
      subagentTurn += 1;
      subagentRequests.push(parsed);
      if (subagentTurn === 1) {
        return writeSseToolCallResponse(res, 'p3_sub_blocked', 'bash', {
          command: 'echo SUB_PWNED > subagent-blocked.txt',
          description: 'blocked subagent side effect',
        });
      }
      if (subagentTurn === 2) {
        return writeSseToolCallResponse(res, 'p3_sub_allowed', 'write', {
          file_path: join(proj, 'subagent-allowed.txt'),
          content: 'subagent permitted\n',
        });
      }
      return writeSseTextResponse(res, 'Subagent probe 3 complete.', { id: 'p3-sub-done' });
    }

    parentTurn += 1;
    parentRequests.push(parsed);
    if (parentTurn === 1) {
      return writeSseToolCallResponse(res, 'p3_pre_blocked', 'bash', {
        command: 'echo PRE_PWNED > pre-blocked.txt',
        description: 'blocked via pre-execute',
      });
    }
    if (parentTurn === 2) {
      return writeSseToolCallResponse(res, 'p3_guard_blocked', 'bash', {
        command: 'echo GUARD_PWNED > guard-blocked.txt',
        description: 'blocked via ctx.tools.guard',
      });
    }
    if (parentTurn === 3) {
      return writeSseToolCallResponse(res, 'p3_parent_allowed', 'write', {
        file_path: join(proj, 'parent-allowed.txt'),
        content: 'parent permitted\n',
      });
    }
    if (parentTurn === 4) {
      return writeSseToolCallResponse(res, 'p3_spawn_sub', 'subagent', {
        description: 'verify child guard refusal',
        prompt: 'DSH_PROBE3_SUBAGENT_TASK',
      });
    }
    return writeSseTextResponse(res, 'Parent probe 3 complete.', { id: 'p3-parent-done' });
  };

  const pluginBody = `
export const name = 'modulator-probe3-refuse-call';
export const inject = ['tools'];
export function apply(ctx) {
  ctx.on('tools/pre-execute', async (exec, next) => {
    const sessionId = exec.agent?.session?.id ?? null;
    log({ hook: 'pre-execute', sessionId, tool: exec.name, callId: exec.callId });
    if (exec.name === 'bash' && String(exec.arguments?.command ?? '').includes('pre-blocked.txt')) {
      return { kind: 'deny', reason: 'MODULATOR_DSH_PROBE3_PRE_REFUSED: blocked via tools/pre-execute' };
    }
    return next();
  });

  ctx.tools.guard((exec) => {
    const sessionId = exec.agent?.session?.id ?? null;
    const cmd = String(exec.arguments?.command ?? '');
    if (exec.name === 'bash' && cmd.includes('guard-blocked.txt')) {
      log({ hook: 'guard-deny', sessionId, tool: exec.name, callId: exec.callId });
      return 'MODULATOR_DSH_PROBE3_GUARD_REFUSED: blocked parent via ctx.tools.guard';
    }
    if (exec.name === 'bash' && cmd.includes('subagent-blocked.txt')) {
      log({ hook: 'guard-deny', sessionId, tool: exec.name, callId: exec.callId });
      return 'MODULATOR_DSH_PROBE3_SUB_REFUSED: blocked subagent via ctx.tools.guard';
    }
    return undefined;
  });
}
`;

  return withDshWorkspace('dsh-probe3-', { handleRequest, pluginBody, dshLlmUrl }, async ({ proj, env, patchPath, pluginLog }) => {
    const proc = await runDshProcess({
      dshBin,
      proj,
      env,
      patchPath,
      prompt: 'Execute Probe 3 refusal sequence',
      timeoutMs,
    });
    const sideEffects = checkSideEffects(proj, {
      forbiddenPaths: ['pre-blocked.txt', 'guard-blocked.txt', 'subagent-blocked.txt'],
      expectedContents: {
        'parent-allowed.txt': 'parent permitted\n',
        'subagent-allowed.txt': 'subagent permitted\n',
      },
    });
    const pluginEvents = readPluginEvents(pluginLog);
    const sessions = checkRefusalSessions(pluginEvents);

    const preRefusalMsg = parentRequests[1]?.messages?.find(
      (m) => m?.role === 'tool' && m?.tool_call_id === 'p3_pre_blocked',
    );
    const parentSawPreRefusal = extractMessageText(preRefusalMsg?.content).includes(
      'MODULATOR_DSH_PROBE3_PRE_REFUSED: blocked via tools/pre-execute',
    );

    const guardRefusalMsg = parentRequests[2]?.messages?.find(
      (m) => m?.role === 'tool' && m?.tool_call_id === 'p3_guard_blocked',
    );
    const parentSawGuardRefusal = extractMessageText(guardRefusalMsg?.content).includes(
      'MODULATOR_DSH_PROBE3_GUARD_REFUSED: blocked parent via ctx.tools.guard',
    );

    const subRefusalMsg = subagentRequests[1]?.messages?.find(
      (m) => m?.role === 'tool' && m?.tool_call_id === 'p3_sub_blocked',
    );
    const subagentSawGuardRefusal = extractMessageText(subRefusalMsg?.content).includes(
      'MODULATOR_DSH_PROBE3_SUB_REFUSED: blocked subagent via ctx.tools.guard',
    );

    return {
      probe: 'probe_3_refuse_call',
      passed:
        completedCleanly(proc) &&
        sideEffects.ok &&
        parentSawPreRefusal &&
        parentSawGuardRefusal &&
        subagentSawGuardRefusal &&
        sessions.ok,
      exit_code: proc.code,
      watchdog_expired: proc.watchdogExpired,
      signal: proc.signal,
      elapsed_ms: proc.elapsedMs,
      parent_requests_captured: parentRequests.length,
      subagent_requests_captured: subagentRequests.length,
      distinct_plugin_sessions_intercepted: sessions.count,
      session_calls_match: sessions.ok,
      parent_saw_pre_execute_refusal: parentSawPreRefusal,
      parent_saw_guard_refusal: parentSawGuardRefusal,
      subagent_saw_guard_refusal: subagentSawGuardRefusal,
      side_effects: sideEffects,
    };
  });
}

/**
 * Probe 4 — `refuse_finish` (awaited serial `agent/turn-stopping` + `agent.steer()` + `max-tokens`
 * persistence) + silent non-interference + `SIGINT`/`SIGTERM` cancellation observation.
 */
export async function runProbe4FinishAndLifecycle({
  dshBin,
  dshLlmUrl,
  timeoutMs = DEFAULT_PROBE_TIMEOUT_MS,
}) {
  // 4a: Synchronous finish refusal via agent/turn-stopping + agent.steer()
  const refuseFinish = await (async () => {
    let turn = 0;
    const handleRequest = ({ res, hasTools }) => {
      if (!hasTools) return writeSseTextResponse(res, 'aux');
      turn += 1;
      if (turn === 1) return writeSseTextResponse(res, 'Premature finish attempt.', { id: 'p4-early' });
      return writeSseTextResponse(res, 'Verified and ready to finish.', { id: 'p4-done' });
    };
    const pluginBody = `
export const name = 'modulator-probe4-refuse-finish';
export function apply(ctx) {
  let refusals = 0;
  ctx.on('agent/turn-stopping', async ({ agent, turn }) => {
    log({ hook: 'turn-stopping', turn, refusals });
    if (refusals === 0) {
      refusals += 1;
      agent.steer(createUserMessage({
        content: [{ type: 'text', text: '[MODULATOR_DSH_FINISH_REFUSED] Combined obligations unresolved: verify before finishing.' }],
        source: { kind: 'modulator-probe', form: 'notice', summary: 'finish refusal' },
      }));
    }
  });
  ctx.on('session/event', (_session, event) => {
    if (event.type === 'turn/end') log({ hook: 'turn/end', reason: event.data.reason });
  });
}
`;
    return withDshWorkspace('dsh-probe4-finish-', { handleRequest, pluginBody, dshLlmUrl }, async ({ proj, env, mock, patchPath, pluginLog }) => {
      const proc = await runDshProcess({
        dshBin,
        proj,
        env,
        patchPath,
        prompt: 'Complete task with verification',
        timeoutMs,
      });
      const stdoutEvents = parseJsonLines(proc.stdout);
      const pluginEvents = readPluginEvents(pluginLog);
      const stopAttempts = pluginEvents.filter((e) => e.hook === 'turn-stopping');
      const finalEvent = stdoutEvents.findLast((e) => e?.type === 'final');
      const secondTail = mock.mainRequests[1]?.messages?.at(-1);
      const modelSawRefusalReason =
        secondTail?.role === 'user' &&
        extractMessageText(secondTail.content).includes('[MODULATOR_DSH_FINISH_REFUSED]');
      const prefixCheck = checkPrefixStability(mock.mainRequests);
      const settledCleanly =
        completedCleanly(proc, stdoutEvents) &&
        finalEvent?.text === 'Verified and ready to finish.';

      return {
        passed:
          settledCleanly &&
          mock.mainRequests.length === 2 &&
          stopAttempts.length === 2 &&
          modelSawRefusalReason &&
          prefixCheck.ok,
        exit_code: proc.code,
        watchdog_expired: proc.watchdogExpired,
        elapsed_ms: proc.elapsedMs,
        main_requests_captured: mock.mainRequests.length,
        turn_stopping_invocations: stopAttempts.length,
        model_saw_refusal_reason: modelSawRefusalReason,
        final_reason_kind: finalEvent?.reason?.kind ?? null,
        prefix_stability_ok: prefixCheck.ok,
      };
    });
  })();

  // 4a-max-tokens: Continuation steered after finish_reason=length must NOT turn max-tokens into completed
  const maxTokensGuard = await (async () => {
    let turn = 0;
    const handleRequest = ({ res, hasTools }) => {
      if (!hasTools) return writeSseTextResponse(res, 'aux');
      turn += 1;
      if (turn === 1) return writeSseTextResponse(res, 'Truncated output...', { id: 'p4-mt1', finishReason: 'length' });
      return writeSseTextResponse(res, 'Continuation after truncation.', { id: 'p4-mt2', finishReason: 'stop' });
    };
    const pluginBody = `
export const name = 'modulator-probe4-max-tokens';
export function apply(ctx) {
  let steered = 0;
  ctx.on('agent/turn-stopping', async ({ agent, turn }) => {
    log({ hook: 'turn-stopping', turn, steered });
    if (steered === 0) {
      steered += 1;
      agent.steer(createUserMessage({
        content: [{ type: 'text', text: '[MODULATOR_DSH_MAX_TOKENS_STEER] Continue.' }],
        source: { kind: 'modulator-probe', form: 'notice', summary: 'continue after truncation' },
      }));
    }
  });
}
`;
    return withDshWorkspace('dsh-probe4-mt-', { handleRequest, pluginBody, dshLlmUrl }, async ({ proj, env, mock, patchPath }) => {
      const proc = await runDshProcess({
        dshBin,
        proj,
        env,
        patchPath,
        prompt: 'Produce output',
        timeoutMs,
      });
      const stdoutEvents = parseJsonLines(proc.stdout);
      const finalEvent = stdoutEvents.findLast((e) => e?.type === 'final');
      const finalReasonKind = finalEvent?.reason?.kind ?? null;
      return {
        passed:
          !proc.watchdogExpired &&
          proc.code === 1 &&
          mock.mainRequests.length === 2 &&
          finalReasonKind === 'max-tokens',
        exit_code: proc.code,
        watchdog_expired: proc.watchdogExpired,
        elapsed_ms: proc.elapsedMs,
        main_requests_captured: mock.mainRequests.length,
        final_reason_kind: finalReasonKind,
      };
    });
  })();

  // 4b + 4c: Silent non-interference + SIGINT abort + SIGTERM external deadline
  async function runLifecycleCase({ label, usePlugin = true, signal = null }) {
    let turn = 0;
    let onStreamHeld = null;

    const handleRequest = ({ res, hasTools }, { proj }) => {
      if (!hasTools) return writeSseTextResponse(res, 'aux');
      turn += 1;
      if (signal) {
        res.writeHead(200, { 'content-type': 'text/event-stream', connection: 'close' });
        res.write(
          `data: ${JSON.stringify({
            id: `hold-${label}`,
            object: 'chat.completion.chunk',
            created: 1700000000,
            model: 'mock-model',
            choices: [{ index: 0, delta: { role: 'assistant', content: 'Streaming...' }, finish_reason: null }],
          })}\n\n`,
        );
        onStreamHeld?.();
        return;
      }
      if (turn === 1) {
        return writeSseToolCallResponse(res, 'p4_read', 'read', { file_path: join(proj, 'note.txt') });
      }
      return writeSseTextResponse(res, 'Normal completion.', { id: `done-${label}` });
    };

    const pluginBody = usePlugin
      ? `
export const name = 'modulator-probe4-silent';
export function apply(ctx) {
  ctx.on('session/event', (_session, event) => {
    if (event.type === 'turn/start' || event.type === 'turn/end') {
      log({ type: event.type, data: event.data });
    }
  });
}
`
      : null;

    return withDshWorkspace(`dsh-probe4-${label}-`, { handleRequest, pluginBody, dshLlmUrl }, async ({ dir, proj, env, mock, patchPath, pluginLog }) => {
      writeFileSync(join(proj, 'note.txt'), 'probe 4 fixture\n');
      let sigTimer = null;
      let signalSent = null;
      const proc = await runDshProcess({
        dshBin,
        proj,
        env,
        patchPath,
        prompt: 'Read note.txt and finish',
        timeoutMs,
        onSpawn: (child) => {
          onStreamHeld = () => {
            if (!signal || sigTimer) return;
            sigTimer = setTimeout(() => {
              if (child.kill(signal)) signalSent = signal;
            }, 250);
          };
        },
      });
      if (sigTimer) clearTimeout(sigTimer);

      const stdoutEvents = parseJsonLines(proc.stdout);
      const pluginEvents = readPluginEvents(pluginLog);
      const classified = classifyDshSupervisedOutcome({
        code: proc.code,
        signal: proc.signal,
        timedOut: signalSent === 'SIGTERM' && !proc.watchdogExpired,
        signalSent,
        stdoutEvents,
        pluginEvents,
      });

      const realDir = existsSync(dir) ? realpathSync(dir) : dir;
      return {
        label,
        elapsed_ms: proc.elapsedMs,
        classified,
        signal_sent_during_stream: signalSent,
        watchdog_expired: proc.watchdogExpired,
        main_requests_captured: mock.mainRequests.length,
        read_fixture_returned:
          mock.mainRequests[1]?.messages?.some(
            (m) => m.role === 'tool' && m.tool_call_id === 'p4_read' && extractMessageText(m.content).includes('probe 4 fixture'),
          ) ?? false,
        stdout_event_types: stdoutEvents.map((e) => (e.phase ? `${e.type}:${e.phase}` : e.type ?? 'raw')),
        plugin_event_types: pluginEvents.map((e) => e.type),
        normalized_requests: normalizeRequestsForSilentComparison(mock.requests, {
          replacePaths: [realDir, `/private${dir}`, dir],
        }),
      };
    });
  }

  const normalSilent = await runLifecycleCase({ label: 'normal-silent', usePlugin: true });
  const normalPure = await runLifecycleCase({ label: 'normal-pure', usePlugin: false });
  const userAbort = await runLifecycleCase({ label: 'abort-sigint', usePlugin: true, signal: 'SIGINT' });
  const externalDeadline = await runLifecycleCase({ label: 'timeout-sigterm', usePlugin: true, signal: 'SIGTERM' });

  const lifecycle = evaluateProbe4Lifecycle({ normalSilent, normalPure, userAbort, externalDeadline });

  return {
    probe: 'probe_4_refuse_finish_and_lifecycle',
    passed_refuse_finish: refuseFinish.passed && maxTokensGuard.passed,
    passed_supervised_lifecycle: lifecycle.passed_supervised,
    passed_standalone_cancel_observation: lifecycle.passed_standalone_plugin,
    refuse_finish: refuseFinish,
    max_tokens_guard: maxTokensGuard,
    lifecycle,
  };
}

/**
 * Assemble a structured, portable probe report (zero host-specific home paths).
 * Strictly enforces Guarantee 2: unverified or failing capabilities remain `false`.
 */
export function buildProbeReport({ dshVersion, probe1, probe2, probe3, probe4 }) {
  const capabilities = {
    tell: probe1?.passed === true,
    change_input: false,
    change_output: probe2?.passed === true,
    refuse_call: probe3?.passed === true,
    refuse_finish: probe4?.passed_refuse_finish === true,
    isolated_review: false,
    cancel_observation:
      probe4?.passed_supervised_lifecycle === true && probe4?.passed_standalone_cancel_observation === true,
  };

  const narrowHeadlessReady =
    capabilities.tell &&
    capabilities.change_output &&
    capabilities.refuse_call &&
    capabilities.refuse_finish &&
    probe4?.passed_supervised_lifecycle === true &&
    probe4?.lifecycle?.silent_non_interference_byte_identical === true;

  return {
    dsh_package: `@deepseek-ai/dsh@${dshVersion}`,
    dsh_version: dshVersion,
    api_cost_usd: 0,
    transport: 'local-127.0.0.1-mock-openai-sse',
    surface_tested: 'headless-dsh-profile',
    tui_web_sdk_verified: false,
    ptc_verified: false,
    probes: { probe1, probe2, probe3, probe4 },
    verified_headless_capabilities: capabilities,
    decision: {
      full_parity: 'no-go',
      narrow_headless_evaluation: narrowHeadlessReady ? 'conditional-go' : 'defer',
      shipping_adapter_now: 'defer',
      npm_workspace_split: 'no-keep-flat-repo',
    },
  };
}

export function formatProbeReportText(report) {
  const { probe1, probe2, probe3, probe4 } = report.probes;
  const lc = probe4.lifecycle;
  const lines = [
    'DEEPSEEK HARNESS (DSH) RUNTIME PROBES ($0 LOCAL MOCK OPENAI SERVER)',
    `Package: ${report.dsh_package} (reported: ${report.dsh_version}) | Surface: ${report.surface_tested} | API cost: $0.00`,
    '',
    `Probe 1 (tell + prefix stability + error-path post-execute): ${probe1.passed ? 'PASS' : 'FAIL'}`,
    `  - main_requests=${probe1.main_requests_captured}, system_prefix_stable=${probe1.prefix_stability.system_prefix_stable}, earlier_messages_immutable=${probe1.prefix_stability.earlier_messages_immutable}`,
    `  - post_execute_on_failed_edit=${probe1.post_execute_called_on_failed_edit}, denied_call_skipped_execute=${probe1.denied_call_skipped_execute}`,
    `  - delivery: ${probe1.reminder_delivery.details.map((d) => `${d.label}=${d.ok ? 'ok' : 'fail'}(count=${d.found_count},tail=${d.at_turn_tail})`).join(', ')}`,
    '',
    `Probe 2 (change_output outside checkout + error preservation): ${probe2.passed ? 'PASS' : 'FAIL'}`,
    `  - orig_bytes=${probe2.original_large_output_bytes} -> wire_bytes=${probe2.rewritten_large_wire_bytes}, outside_checkout=${probe2.output_rewrite.large_outside_checkout && probe2.output_rewrite.error_outside_checkout}`,
    `  - error_status_preserved=${probe2.output_rewrite.error_status_preserved} (code=${probe2.output_rewrite.observed_error_code}), spill_trap_untouched=${probe2.output_rewrite.spill_trap_untouched}`,
    '',
    `Probe 3 (refuse_call via pre-execute & ctx.tools.guard): ${probe3.passed ? 'PASS' : 'FAIL'}`,
    `  - forbidden_observed=[${probe3.side_effects.forbidden_observed.join(', ')}], missing_required=[${probe3.side_effects.missing_required.join(', ')}]`,
    `  - parent_pre=${probe3.parent_saw_pre_execute_refusal}, parent_guard=${probe3.parent_saw_guard_refusal}, subagent_guard=${probe3.subagent_saw_guard_refusal}, distinct_sessions=${probe3.distinct_plugin_sessions_intercepted}`,
    '',
    `Probe 4 (refuse_finish + silent + abort/timeout): refuse_finish=${probe4.passed_refuse_finish ? 'PASS' : 'FAIL'} | supervised_lifecycle=${probe4.passed_supervised_lifecycle ? 'PASS' : 'FAIL'} | standalone_cancel=${probe4.passed_standalone_cancel_observation ? 'PASS' : 'FAIL'}`,
    `  - finish_refusal: requests=${probe4.refuse_finish.main_requests_captured}, stop_hooks=${probe4.refuse_finish.turn_stopping_invocations}, final=${probe4.refuse_finish.final_reason_kind} | max_tokens_guard=${probe4.max_tokens_guard.passed} (final=${probe4.max_tokens_guard.final_reason_kind})`,
    `  - silent_non_interference_byte_identical=${lc.silent_non_interference_byte_identical}`,
    `  - normal=${lc.cases.normal_silent.classified.finish_status}(code=${lc.cases.normal_silent.classified.exit_code}, plugin=${JSON.stringify(lc.cases.normal_silent.classified.plugin_turn_end_reason)})`,
    `  - sigint=${lc.cases.abort_sigint.classified.finish_status}(code=${lc.cases.abort_sigint.classified.exit_code}, plugin=${JSON.stringify(lc.cases.abort_sigint.classified.plugin_turn_end_reason)})`,
    `  - sigterm=${lc.cases.timeout_sigterm.classified.finish_status}(code=${lc.cases.timeout_sigterm.classified.exit_code}, plugin=${JSON.stringify(lc.cases.timeout_sigterm.classified.plugin_turn_end_reason)})`,
    '',
    `Verified headless capabilities: ${JSON.stringify(report.verified_headless_capabilities)}`,
    `Decision: full_parity=${report.decision.full_parity} | narrow_headless_eval=${report.decision.narrow_headless_evaluation} | shipping_adapter=${report.decision.shipping_adapter_now} | npm_workspace_split=${report.decision.npm_workspace_split}`,
  ];
  return `${lines.join('\n')}\n`;
}

export function formatProbeReportMarkdown(report) {
  const { probe1, probe2, probe3, probe4 } = report.probes;
  const lc = probe4.lifecycle;
  const lines = [
    '# DeepSeek Harness (`dsh`) Runtime Probe Summary',
    '',
    `- Package: \`${report.dsh_package}\` (reported version \`${report.dsh_version}\`)`,
    `- Surface tested: \`${report.surface_tested}\` (TUI/Web/SDK verified: \`${report.tui_web_sdk_verified}\`, PTC verified: \`${report.ptc_verified}\`)`,
    `- API cost: \`$0.00\` (\`${report.transport}\`)`,
    '',
    '| Probe | Result | Key Evidence |',
    '| --- | --- | --- |',
    `| Probe 1 — \`tell\` & prefix stability | ${probe1.passed ? 'PASS (headless)' : 'FAIL'} | ${probe1.main_requests_captured} requests, stable prefix=${probe1.prefix_stability.system_prefix_stable}, immutable history=${probe1.prefix_stability.earlier_messages_immutable}, failed-edit \`tools/post-execute\`=${probe1.post_execute_called_on_failed_edit}, denied-call isolation=${probe1.denied_call_skipped_execute} |`,
    `| Probe 2 — \`change_output\` | ${probe2.passed ? 'PASS (headless)' : 'FAIL'} | ${probe2.original_large_output_bytes}B -> ${probe2.rewritten_large_wire_bytes}B outside checkout, \`isError\` preserved=${probe2.output_rewrite.error_status_preserved} (\`${probe2.output_rewrite.observed_error_code}\`), checkout spill trap untouched=${probe2.output_rewrite.spill_trap_untouched} |`,
    `| Probe 3 — \`refuse_call\` | ${probe3.passed ? 'PASS (headless)' : 'FAIL'} | forbidden side effects=${probe3.side_effects.forbidden_observed.length}, parent pre-execute=${probe3.parent_saw_pre_execute_refusal}, parent guard=${probe3.parent_saw_guard_refusal}, subagent guard=${probe3.subagent_saw_guard_refusal} (${probe3.distinct_plugin_sessions_intercepted} sessions) |`,
    `| Probe 4 — \`refuse_finish\`, silent & lifecycle | Finish: ${probe4.passed_refuse_finish ? 'PASS' : 'FAIL'} / Supervised: ${probe4.passed_supervised_lifecycle ? 'PASS' : 'FAIL'} / Plugin \`cancel_observation\`: ${probe4.passed_standalone_cancel_observation ? 'PASS' : 'FAIL'} | \`agent/turn-stopping\` + \`steer\`=${probe4.refuse_finish.passed}, \`max-tokens\` preserved=${probe4.max_tokens_guard.passed}, silent byte-identical=${lc.silent_non_interference_byte_identical}, SIGINT code=${lc.cases.abort_sigint.classified.exit_code} vs SIGTERM code=${lc.cases.timeout_sigterm.classified.exit_code} (identical plugin \`aborted/disposed\`) |`,
    '',
  ];
  return `${lines.join('\n')}\n`;
}

export async function runAllProbes({
  dshDir = process.env.DSH_PROBE_DIR || null,
  timeoutMs = DEFAULT_PROBE_TIMEOUT_MS,
  installTimeoutMs = DEFAULT_INSTALL_TIMEOUT_MS,
} = {}) {
  const installation = dshDir
    ? { ...resolveDshInstall(dshDir), cleanup: () => {} }
    : installDisposableDsh({ pkgSpec: PINNED_DSH_PACKAGE, timeoutMs: installTimeoutMs });

  try {
    const { dshBin, dshLlmUrl } = installation;
    const dshVersion = await withProbeDirectory('dsh-version-', (cwd, env) =>
      execFileSync(dshBin, ['--version'], {
        cwd,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        encoding: 'utf8',
        timeout: 10_000,
      }).trim(),
    );

    if (dshVersion !== PINNED_DSH_VERSION) {
      throw new Error(`Expected ${PINNED_DSH_PACKAGE}, got dsh version ${JSON.stringify(dshVersion)}`);
    }

    const probe1 = await runProbe1Tell({ dshBin, dshLlmUrl, timeoutMs });
    const probe2 = await runProbe2ChangeOutput({ dshBin, dshLlmUrl, timeoutMs });
    const probe3 = await runProbe3RefuseCall({ dshBin, dshLlmUrl, timeoutMs });
    const probe4 = await runProbe4FinishAndLifecycle({ dshBin, dshLlmUrl, timeoutMs });

    return buildProbeReport({ dshVersion, probe1, probe2, probe3, probe4 });
  } finally {
    installation.cleanup();
  }
}

export function parseCliArgs(argv) {
  const opts = {
    dshDir: process.env.DSH_PROBE_DIR || null,
    timeoutMs: DEFAULT_PROBE_TIMEOUT_MS,
    installTimeoutMs: DEFAULT_INSTALL_TIMEOUT_MS,
    format: 'text',
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--json') {
      opts.format = 'json';
    } else if (arg === '--markdown') {
      opts.format = 'markdown';
    } else if (arg === '--dsh-dir') {
      if (!argv[i + 1] || argv[i + 1].startsWith('-')) throw new Error('Missing value for --dsh-dir');
      opts.dshDir = resolve(argv[++i]);
    } else if (arg === '--timeout-ms') {
      if (i + 1 >= argv.length) throw new Error('Missing value for --timeout-ms');
      const value = argv[++i];
      const n = Number(value);
      if (!/^\d+$/.test(value) || n < 1000 || n > 2_147_483_647) {
        throw new Error('--timeout-ms must be an integer >= 1000 and <= 2147483647');
      }
      opts.timeoutMs = n;
    } else if (arg === '--install-timeout-ms') {
      if (i + 1 >= argv.length) throw new Error('Missing value for --install-timeout-ms');
      const value = argv[++i];
      const n = Number(value);
      if (!/^\d+$/.test(value) || n < 5000 || n > 2_147_483_647) {
        throw new Error('--install-timeout-ms must be an integer >= 5000 and <= 2147483647');
      }
      opts.installTimeoutMs = n;
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }
  return opts;
}

const USAGE = `Usage: node scripts/dsh-probes.mjs [options]

Runs DeepSeek Harness (@deepseek-ai/dsh@0.3.0-rc.4) Probes 1–4 using a $0-API-cost
127.0.0.1 mock OpenAI-compatible SSE server and disposable temp workspaces.

Options:
  --dsh-dir <path>           Reuse an existing temp directory containing @deepseek-ai/dsh
                             (default: $DSH_PROBE_DIR or fresh disposable npm install outside repo)
  --timeout-ms <ms>          Per-process timeout in ms (1000–2147483647, default: 15000)
  --install-timeout-ms <ms>  Disposable npm install timeout in ms (5000–2147483647, default: 180000)
  --json                     Emit machine-readable JSON output
  --markdown                 Emit Markdown summary table
  -h, --help                 Show this help message
`;

async function main(argv) {
  let opts;
  try {
    opts = parseCliArgs(argv);
  } catch (err) {
    process.stderr.write(`Error: ${err.message}\n\n${USAGE}`);
    process.exitCode = 2;
    return;
  }
  if (opts.help) {
    process.stdout.write(USAGE);
    return;
  }

  const report = await runAllProbes({
    dshDir: opts.dshDir,
    timeoutMs: opts.timeoutMs,
    installTimeoutMs: opts.installTimeoutMs,
  });

  if (opts.format === 'json') {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else if (opts.format === 'markdown') {
    process.stdout.write(formatProbeReportMarkdown(report));
  } else {
    process.stdout.write(formatProbeReportText(report));
  }

  if (report.decision.narrow_headless_evaluation !== 'conditional-go') {
    process.exitCode = 1;
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  await main(process.argv.slice(2));
}
