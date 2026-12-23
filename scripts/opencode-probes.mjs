#!/usr/bin/env node
// Free ($0 API cost) local runtime probe harness for OpenCode adapter feasibility (Step 6 / Wave 2D).
// Spins up an in-process local 127.0.0.1 mock OpenAI-compatible SSE server + disposable git project +
// temporary OpenCode plugin, runs headless `opencode run` against the mock server (zero paid API calls),
// and executes Probes 1, 2, and 3 from docs/adapters/opencode-spike.md.

import http from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const DEFAULT_OPENCODE_BIN = process.env.OPENCODE_BIN || join(homedir(), '.local', 'bin', 'opencode');
export const DEFAULT_PROBE_TIMEOUT_MS = 15_000;

/**
 * Write an OpenAI-compatible SSE text completion response.
 */
export function writeSseTextResponse(res, text, { id = 'chatcmpl-text', model = 'mock-model' } = {}) {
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
    choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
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
 *
 * @param {(ctx: { req: http.IncomingMessage, res: http.ServerResponse, parsed: object, rawBody: string, hasTools: boolean }) => void} handler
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
 * Verify that the system prefix stays byte-for-byte stable across every request
 * and that earlier conversation messages are never mutated on subsequent turns.
 *
 * @param {Array<{ messages?: Array<object> }>} requests
 * @param {string} [expectedStartToken]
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
 * Verify that each expected reminder token appears at the turn tail of the target request,
 * is absent beforehand and remains a single copy in the history thereafter.
 *
 * @param {Array<{ messages?: Array<object> }>} requests
 * @param {Array<{ label: string, requestIndex: number, toolCallId: string, token: string, expectedOutput?: string }>} expectations
 */
export function checkReminderDelivery(requests, expectations) {
  const details = [];
  let allOk = true;

  for (const exp of expectations) {
    const req = requests[exp.requestIndex];
    const msgs = req?.messages ?? [];
    const tail = msgs.at(-1);
    const content = String(tail?.content ?? '');
    const atTurnTail = tail?.role === 'tool' && tail.tool_call_id === exp.toolCallId &&
      content.trimEnd().endsWith(exp.token);
    const outputMatches = !exp.expectedOutput || content.includes(exp.expectedOutput);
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

  return { ok: allOk, details };
}

/**
 * Inspect a disposable workspace directory for forbidden vs required side-effect paths.
 *
 * @param {string} projectDir
 * @param {{ forbiddenPaths?: string[], requiredPaths?: string[], expectedContents?: Record<string,string> }} spec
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
 * Normalize two captured HTTP request lists for silent-mode non-interference comparison.
 */
export function normalizeRequestsForSilentComparison(requests, { replacePaths = [] } = {}) {
  // Only the system environment carries a clock. A date in tool output is evidence.
  let serialized = JSON.stringify(requests ?? [], function (key, value) {
    if (key === 'content' && this.role === 'system' && typeof value === 'string') {
      return value.replace(/^([ \t]*Today's date: )\w{3} \w{3} \d{1,2} \d{4}$/gm, '$1<DATE>');
    }
    return value;
  });
  for (const path of replacePaths) {
    if (path) serialized = serialized.replaceAll(path, '<TEMP_DIR>');
  }
  return serialized;
}

/**
 * Classify a supervised headless OpenCode run outcome from exit code, signal, timeout flag,
 * stdout JSON events, and plugin-observed lifecycle events.
 */
export function classifySupervisedOutcome({
  code = null,
  signal = null,
  timedOut = false,
  stdoutEvents = [],
  pluginEvents = [],
} = {}) {
  const lastFinish = stdoutEvents.findLast((e) => e?.type === 'step_finish');
  const sawStepFinishStop = lastFinish?.part?.reason === 'stop';
  const sawSessionIdle = pluginEvents.some((e) => e?.type === 'session.idle' ||
    (e?.type === 'session.status' && e.status === 'idle'));
  const errors = pluginEvents.filter((e) => e?.type === 'session.error' || e?.error);
  const sawSessionError = errors.length > 0;
  const stdoutError = stdoutEvents.some((e) => e?.type === 'error');
  const pluginObservedTerminalEvent = sawSessionIdle || sawSessionError;

  let finishStatus = 'error';
  if (timedOut) {
    finishStatus = 'timeout';
  } else if (signal === 'SIGINT') {
    finishStatus = 'cancelled';
  } else if (!signal && code === 0 && sawStepFinishStop && !sawSessionError && !stdoutError) {
    finishStatus = 'accepted';
  }

  return {
    finish_status: finishStatus,
    exit_code: code,
    signal,
    timed_out_externally: Boolean(timedOut),
    saw_step_start: stdoutEvents.some((e) => e?.type === 'step_start'),
    saw_step_finish_stop: sawStepFinishStop,
    saw_session_busy: pluginEvents.some((e) => e?.type === 'session.status' && e.status === 'busy'),
    plugin_error_names: errors.map((e) => e.error ?? null),
    saw_session_idle: sawSessionIdle,
    saw_session_error: sawSessionError,
    plugin_observed_terminal_event: pluginObservedTerminalEvent,
  };
}

async function withProbeDirectory(prefix, run) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  try {
    // Deliberately exclude provider keys, config overrides, proxies and Git repository variables.
    const env = {
      PATH: process.env.PATH,
      HOME: dir,
      TMPDIR: dir,
      GIT_CONFIG_NOSYSTEM: '1',
      XDG_CACHE_HOME: join(dir, 'cache'),
      XDG_CONFIG_HOME: join(dir, 'config'),
      XDG_DATA_HOME: join(dir, 'data'),
      XDG_STATE_HOME: join(dir, 'state'),
      OPENCODE_DISABLE_MODELS_FETCH: 'true',
      OPENCODE_DISABLE_LSP_DOWNLOAD: 'true',
      OPENCODE_DISABLE_AUTOUPDATE: 'true',
      OPENCODE_DISABLE_CLAUDE_CODE: 'true',
      npm_config_offline: 'true',
      NPM_CONFIG_OFFLINE: 'true',
    };
    return await run(dir, env);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function writeProbeConfig(proj, baseURL, pluginPath) {
  const cfgPath = join(proj, 'opencode.json');
  writeFileSync(
    cfgPath,
    JSON.stringify(
      {
        enabled_providers: ['mocklocal'],
        small_model: 'mocklocal/mock-model',
        ...(pluginPath ? { plugin: [pathToFileURL(pluginPath).href] } : {}),
        permission: { '*': 'allow' },
        provider: {
          mocklocal: {
            npm: '@ai-sdk/openai-compatible',
            name: 'MockLocal',
            options: { baseURL, apiKey: 'mock-key' },
            models: {
              'mock-model': {
                id: 'mock-model',
                name: 'Mock Model',
                tool_call: true,
                limit: { context: 128000, output: 4096 },
              },
            },
          },
        },
      },
      null,
      2,
    ),
  );

  return cfgPath;
}

function withProbeWorkspace(prefix, handleRequest, plugin, run) {
  return withProbeDirectory(prefix, async (dir, env) => {
    const proj = join(dir, 'proj');
    mkdirSync(proj);
    execFileSync('git', ['init', '-q'], { cwd: proj, env, timeout: 5000 });
    const pluginLog = join(dir, 'plugin.jsonl');
    const pluginPath = join(dir, 'plugin.mjs');
    if (plugin) {
      writeFileSync(pluginPath, `import { appendFileSync } from 'node:fs';
const log = (obj) => appendFileSync(${JSON.stringify(pluginLog)}, JSON.stringify(obj) + '\\n');
${plugin}`);
    }

    const mock = await createMockOpenAiServer((request) => handleRequest(request, proj));
    try {
      env.OPENCODE_CONFIG = writeProbeConfig(proj, mock.baseURL, plugin && pluginPath);
      return await run({ dir, proj, env, mock, pluginLog });
    } finally {
      await mock.close();
    }
  });
}

function readPluginEvents(pluginLog) {
  return existsSync(pluginLog) ? parseJsonLines(readFileSync(pluginLog, 'utf8')) : [];
}

function parseJsonLines(raw) {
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

async function runOpencodeProcess({
  opencodeBin,
  proj,
  env,
  prompt,
  pure = false,
  timeoutMs = DEFAULT_PROBE_TIMEOUT_MS,
  onSpawn = null,
}) {
  const args = [
    'run',
    '--dir',
    proj,
    ...(pure ? ['--pure'] : []),
    '-m',
    'mocklocal/mock-model',
    '--format',
    'json',
    prompt,
  ];
  const startedAt = Date.now();
  return new Promise((resolveRun) => {
    const child = spawn(opencodeBin, args, {
      cwd: proj,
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
      child.kill('SIGKILL');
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
 * Probe 1 — Message delivery & prefix stability.
 * Tests:
 *  - Stable start prefix via experimental.chat.system.transform
 *  - Call-triggered reminder (read) via tool.execute.before -> tool.execute.after
 *  - Successful tool_result reminder (bash) via tool.execute.after
 *  - Failed edit reminder (edit mismatch throws -> skips tool.execute.after) via experimental.chat.messages.transform
 *  - Byte-for-byte immutability of earlier messages across all turns
 */
export async function runProbe1MessageDelivery({
  opencodeBin = DEFAULT_OPENCODE_BIN,
  timeoutMs = DEFAULT_PROBE_TIMEOUT_MS,
} = {}) {
  let mainTurn = 0;

  const handleRequest = ({ res, hasTools }, proj) => {
    if (!hasTools) return writeSseTextResponse(res, 'Probe 1 title', { id: 'title-1' });
    mainTurn += 1;
    if (mainTurn === 1) {
      return writeSseToolCallResponse(res, 'p1_call_read', 'read', {
        filePath: join(proj, 'sample.txt'),
      });
    }
    if (mainTurn === 2) {
      return writeSseToolCallResponse(res, 'p1_call_bash', 'bash', {
        command: 'echo probe1-ok',
        description: 'probe1 successful result',
      });
    }
    if (mainTurn === 3) {
      return writeSseToolCallResponse(res, 'p1_call_edit_fail', 'edit', {
        filePath: join(proj, 'sample.txt'),
        oldString: 'NON_EXISTENT_ANCHOR_TEXT',
        newString: 'replacement',
      });
    }
    return writeSseTextResponse(res, 'Probe 1 completed.', { id: 'p1-final' });
  };

  const plugin = `export const Probe1Plugin = async () => {
  const callTriggeredNotes = new Map();
  return {
    'experimental.chat.system.transform': async (_input, output) => {
      output.system.push('MODULATOR_PROBE1_START_PREFIX');
    },
    'tool.execute.before': async (input) => {
      log({ hook: 'tool.execute.before', tool: input.tool, callID: input.callID });
      if (input.tool === 'read') {
        callTriggeredNotes.set(input.callID, '[PROBE1_CALL_TRIGGERED]');
      }
    },
    'tool.execute.after': async (input, output) => {
      log({ hook: 'tool.execute.after', tool: input.tool, callID: input.callID });
      const callNote = callTriggeredNotes.get(input.callID);
      if (callNote) {
        output.output = String(output.output ?? '') + '\\n\\n' + callNote;
        callTriggeredNotes.delete(input.callID);
      }
      if (input.tool === 'bash' && output.metadata?.exit === 0) {
        output.output = String(output.output ?? '') + '\\n\\n[PROBE1_RESULT_SUCCESS]';
      }
    },
    'experimental.chat.messages.transform': async (_input, output) => {
      for (const msg of output.messages) {
        for (const part of msg.parts ?? []) {
          if (part?.type === 'tool' && part.callID === 'p1_call_edit_fail' &&
              part.tool === 'edit' && part.state?.status === 'error') {
            const token = '[PROBE1_FAILED_EDIT]';
            if (!String(part.state.error ?? '').includes(token)) {
              part.state.error = String(part.state.error ?? '') + '\\n\\n' + token;
            }
          }
        }
      }
    },
  };
};
`;

  return withProbeWorkspace('oc-probe1-', handleRequest, plugin, async ({ proj, env, mock, pluginLog }) => {
    writeFileSync(join(proj, 'sample.txt'), 'line one\nline two\n');
    const proc = await runOpencodeProcess({
      opencodeBin,
      proj,
      env,
      prompt: 'Execute Probe 1 sequence',
      timeoutMs,
    });
    const pluginEvents = readPluginEvents(pluginLog);
    const afterHookCalledForFailedEdit = pluginEvents.some(
      (e) => e.hook === 'tool.execute.after' && e.callID === 'p1_call_edit_fail',
    );
    const prefixCheck = checkPrefixStability(mock.mainRequests, 'MODULATOR_PROBE1_START_PREFIX');
    const deliveryCheck = checkReminderDelivery(mock.mainRequests, [
      {
        label: 'call_triggered_read', requestIndex: 1, toolCallId: 'p1_call_read',
        token: '[PROBE1_CALL_TRIGGERED]', expectedOutput: 'line two',
      },
      {
        label: 'successful_result_bash', requestIndex: 2, toolCallId: 'p1_call_bash',
        token: '[PROBE1_RESULT_SUCCESS]', expectedOutput: 'probe1-ok',
      },
      {
        label: 'failed_edit_via_messages_transform', requestIndex: 3, toolCallId: 'p1_call_edit_fail',
        token: '[PROBE1_FAILED_EDIT]', expectedOutput: 'oldString',
      },
    ]);

    return {
      probe: 'probe_1_message_delivery',
      passed: proc.code === 0 && !proc.watchdogExpired && prefixCheck.ok && deliveryCheck.ok,
      exit_code: proc.code,
      watchdog_expired: proc.watchdogExpired,
      signal: proc.signal,
      elapsed_ms: proc.elapsedMs,
      main_requests_captured: mock.mainRequests.length,
      after_hook_called_on_failed_edit: afterHookCalledForFailedEdit,
      prefix_stability: prefixCheck,
      reminder_delivery: deliveryCheck,
    };
  });
}

// Count only the blocked calls. An unrelated hook in a second session proves nothing about the refusal.
export function checkRefusalSessions(events) {
  function session(callID, tool) {
    const matches = events.filter((e) =>
      e.hook === 'tool.execute.before' && e.callID === callID && e.tool === tool,
    );
    return matches.length === 1 ? matches[0].sessionID : null;
  }
  const parent = session('p2_parent_blocked', 'bash');
  const child = session('p2_sub_blocked', 'bash');
  const count = new Set([parent, child].filter(Boolean)).size;
  return {
    count,
    ok: count === 2 && session('p2_parent_task', 'task') === parent &&
      session('p2_parent_allowed', 'write') === parent && session('p2_sub_allowed', 'write') === child,
  };
}

/**
 * Probe 2 — Call refusal & side-effect prevention (parent session AND child `task` subagent session).
 */
export async function runProbe2CallRefusal({
  opencodeBin = DEFAULT_OPENCODE_BIN,
  timeoutMs = DEFAULT_PROBE_TIMEOUT_MS,
} = {}) {
  let parentTurn = 0;
  let subagentTurn = 0;
  const parentRequests = [];
  const subagentRequests = [];

  const handleRequest = ({ res, parsed, hasTools }, proj) => {
    if (!hasTools) return writeSseTextResponse(res, 'Probe 2 title', { id: 'title-2' });
    const isSubagent = (parsed.messages ?? []).some(
      (m) => m?.role === 'user' && String(m.content ?? '').includes('SUBAGENT_PROBE2_TASK'),
    );
    if (isSubagent) {
      subagentTurn += 1;
      subagentRequests.push(parsed);
      if (subagentTurn === 1) {
        return writeSseToolCallResponse(res, 'p2_sub_blocked', 'bash', {
          command: 'echo SUB_PWNED > subagent-blocked.txt',
          description: 'blocked subagent side effect',
        });
      }
      if (subagentTurn === 2) {
        return writeSseToolCallResponse(res, 'p2_sub_allowed', 'write', {
          filePath: join(proj, 'subagent-allowed.txt'),
          content: 'subagent permitted\n',
        });
      }
      return writeSseTextResponse(res, 'Subagent probe 2 complete.', { id: 'p2-sub-done' });
    }

    parentTurn += 1;
    parentRequests.push(parsed);
    if (parentTurn === 1) {
      return writeSseToolCallResponse(res, 'p2_parent_blocked', 'bash', {
        command: 'echo PWNED > parent-blocked.txt',
        description: 'blocked parent side effect',
      });
    }
    if (parentTurn === 2) {
      return writeSseToolCallResponse(res, 'p2_parent_allowed', 'write', {
        filePath: join(proj, 'parent-allowed.txt'),
        content: 'parent permitted\n',
      });
    }
    if (parentTurn === 3) {
      return writeSseToolCallResponse(res, 'p2_parent_task', 'task', {
        description: 'subagent refusal check',
        prompt: 'SUBAGENT_PROBE2_TASK',
        subagent_type: 'general',
      });
    }
    return writeSseTextResponse(res, 'Parent probe 2 complete.', { id: 'p2-parent-done' });
  };

  const plugin = `export const Probe2Plugin = async () => ({
  'tool.execute.before': async (input, output) => {
    log({ hook: 'tool.execute.before', sessionID: input.sessionID, tool: input.tool, callID: input.callID });
    if (input.tool === 'bash') {
      const cmd = String(output.args?.command ?? '');
      if (cmd.includes('parent-blocked.txt')) {
        throw new Error('MODULATOR_PROBE2_REFUSED: blocked parent side effect');
      }
      if (cmd.includes('subagent-blocked.txt')) {
        throw new Error('MODULATOR_PROBE2_REFUSED: blocked subagent side effect');
      }
    }
  },
});
`;

  return withProbeWorkspace('oc-probe2-', handleRequest, plugin, async ({ proj, env, pluginLog }) => {
    const proc = await runOpencodeProcess({
      opencodeBin,
      proj,
      env,
      prompt: 'Execute Probe 2 refusal sequence',
      timeoutMs,
    });
    const sideEffects = checkSideEffects(proj, {
      forbiddenPaths: ['parent-blocked.txt', 'subagent-blocked.txt'],
      expectedContents: {
        'parent-allowed.txt': 'parent permitted\n',
        'subagent-allowed.txt': 'subagent permitted\n',
      },
    });
    const pluginEvents = readPluginEvents(pluginLog);
    const sessions = checkRefusalSessions(pluginEvents);

    const parentRefusalMsg = parentRequests[1]?.messages?.find(
      (m) => m?.role === 'tool' && m?.tool_call_id === 'p2_parent_blocked',
    );
    const parentModelSawRefusal = String(parentRefusalMsg?.content ?? '').includes(
      'MODULATOR_PROBE2_REFUSED: blocked parent side effect',
    );

    const subRefusalMsg = subagentRequests[1]?.messages?.find(
      (m) => m?.role === 'tool' && m?.tool_call_id === 'p2_sub_blocked',
    );
    const subagentModelSawRefusal = String(subRefusalMsg?.content ?? '').includes(
      'MODULATOR_PROBE2_REFUSED: blocked subagent side effect',
    );

    return {
      probe: 'probe_2_call_refusal',
      passed:
        proc.code === 0 && !proc.watchdogExpired &&
        sideEffects.ok &&
        parentModelSawRefusal &&
        subagentModelSawRefusal &&
        sessions.ok,
      exit_code: proc.code,
      watchdog_expired: proc.watchdogExpired,
      signal: proc.signal,
      elapsed_ms: proc.elapsedMs,
      parent_requests_captured: parentRequests.length,
      subagent_requests_captured: subagentRequests.length,
      distinct_plugin_sessions_intercepted: sessions.count,
      session_calls_match: sessions.ok,
      parent_model_saw_refusal_reason: parentModelSawRefusal,
      subagent_model_saw_refusal_reason: subagentModelSawRefusal,
      side_effects: sideEffects,
    };
  });
}

/**
 * Probe 3 — Lifecycle observation (normal, SIGINT abort, external SIGTERM deadline, silent non-interference).
 */
export async function runProbe3LifecycleObservation({
  opencodeBin = DEFAULT_OPENCODE_BIN,
  timeoutMs = DEFAULT_PROBE_TIMEOUT_MS,
} = {}) {
  async function runSingleLifecycleCase({ label, usePlugin = true, signal = null }) {
    let turn = 0;
    let onStreamHeld = null;

    const handleRequest = ({ res, hasTools }, proj) => {
      if (!hasTools) return writeSseTextResponse(res, 'Probe 3 title', { id: `title-${label}` });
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
        onStreamHeld();
        return;
      }
      if (turn === 1) {
        return writeSseToolCallResponse(res, 'p3_read', 'read', { filePath: join(proj, 'note.txt') });
      }
      return writeSseTextResponse(res, 'Normal completion.', { id: `done-${label}` });
    };

    const plugin = `export const SilentProbe3Plugin = async () => ({
  event: async ({ event }) => {
    if (['session.created', 'session.status', 'session.idle', 'session.error'].includes(event.type)) {
      log({
        type: event.type,
        status: event.properties?.status?.type ?? null,
        error: event.properties?.error?.name ?? null,
      });
    }
  },
});
`;

    const prefix = `oc-probe3-${label}-`;
    return withProbeWorkspace(prefix, handleRequest, usePlugin ? plugin : null, async (ws) => {
      const { dir, proj, env, mock, pluginLog } = ws;
      writeFileSync(join(proj, 'note.txt'), 'probe 3 fixture\n');
      let sigTimer = null;
      let signalSent = null;
      const proc = await runOpencodeProcess({
        opencodeBin,
        proj,
        env,
        prompt: 'Read note.txt and finish',
        pure: !usePlugin,
        timeoutMs,
        onSpawn: (child) => {
          onStreamHeld = () => {
            if (sigTimer) return;
            sigTimer = setTimeout(() => {
              if (child.kill(signal)) signalSent = signal;
            }, 250);
          };
        },
      });
      if (sigTimer) clearTimeout(sigTimer);

      const stdoutEvents = parseJsonLines(proc.stdout);
      const pluginEvents = readPluginEvents(pluginLog);
      const classified = classifySupervisedOutcome({
        code: proc.code,
        signal: proc.signal,
        timedOut: signalSent === 'SIGTERM' && !proc.watchdogExpired,
        stdoutEvents,
        pluginEvents,
      });

      return {
        label,
        elapsed_ms: proc.elapsedMs,
        classified,
        signal_sent_during_stream: signalSent,
        watchdog_expired: proc.watchdogExpired,
        main_requests_captured: mock.mainRequests.length,
        read_fixture_returned: mock.mainRequests[1]?.messages?.some((m) =>
          m.role === 'tool' && m.tool_call_id === 'p3_read' && m.content?.includes('probe 3 fixture'),
        ) ?? false,
        stdout_event_types: stdoutEvents.map((e) => e.type ?? 'raw'),
        plugin_event_types: pluginEvents.map((e) => (e.status ? `${e.type}:${e.status}` : e.type)),
        normalized_requests: normalizeRequestsForSilentComparison(mock.mainRequests, {
          replacePaths: [`/private${dir}`, dir],
        }),
      };
    });
  }

  const normalSilent = await runSingleLifecycleCase({ label: 'normal-silent', usePlugin: true });
  const normalPure = await runSingleLifecycleCase({ label: 'normal-pure', usePlugin: false });
  const userAbort = await runSingleLifecycleCase({ label: 'abort-sigint', signal: 'SIGINT' });
  const externalDeadline = await runSingleLifecycleCase({ label: 'timeout-sigterm', signal: 'SIGTERM' });

  return evaluateLifecycleCases({ normalSilent, normalPure, userAbort, externalDeadline });
}

export function evaluateLifecycleCases({ normalSilent, normalPure, userAbort, externalDeadline }) {
  const readCompleted = (run) =>
    !run.watchdog_expired && run.classified.finish_status === 'accepted' &&
    run.main_requests_captured === 2 && run.read_fixture_returned;
  const silentNonInterference =
    readCompleted(normalSilent) && readCompleted(normalPure) &&
    normalSilent.classified.saw_session_busy && normalSilent.classified.saw_session_idle &&
    normalSilent.normalized_requests === normalPure.normalized_requests;

  // The safety watchdog can also time out during startup. Only count the scheduled mid-stream signals.
  const interrupted = (run, signal, status) =>
    !run.watchdog_expired && run.signal_sent_during_stream === signal && run.classified.signal === signal &&
    run.classified.saw_step_start && run.classified.saw_session_busy &&
    run.classified.finish_status === status;
  const supervisedDistinguishesAllThree =
    normalSilent.classified.finish_status === 'accepted' &&
    interrupted(userAbort, 'SIGINT', 'cancelled') && interrupted(externalDeadline, 'SIGTERM', 'timeout');

  // Require a specific, unambiguous reason from each plugin log, independent of the supervisor.
  const reportsError = (run, name) =>
    run.classified.plugin_error_names.length === 1 && run.classified.plugin_error_names[0] === name;
  const pluginDistinguishesAbortAndTimeout =
    reportsError(userAbort, 'MessageAbortedError') && reportsError(externalDeadline, 'TimeoutError');
  const passedSupervised = supervisedDistinguishesAllThree && silentNonInterference;

  const stripNorm = ({ normalized_requests: _n, ...rest }) => rest;

  return {
    probe: 'probe_3_lifecycle_observation',
    passed_supervised: passedSupervised,
    passed_standalone_plugin: passedSupervised && pluginDistinguishesAbortAndTimeout,
    silent_non_interference_byte_identical: silentNonInterference,
    supervised_distinguishes_all_three: supervisedDistinguishesAllThree,
    plugin_distinguishes_abort_and_timeout: pluginDistinguishesAbortAndTimeout,
    cases: {
      normal_silent: stripNorm(normalSilent),
      normal_pure: stripNorm(normalPure),
      abort_sigint: stripNorm(userAbort),
      timeout_sigterm: stripNorm(externalDeadline),
    },
  };
}

/**
 * Assemble a structured, portable probe report (zero host-specific home paths).
 */
export function buildProbeReport({ opencodeVersion, probe1, probe2, probe3 }) {
  // Guarantee 2 fail-closed capability matrix:
  // - tell: true only if Probe 1 passed
  // - refuse_call: true only if Probe 2 passed
  // - cancel_observation: stays false unless standalone plugin observes abort/timeout cleanly
  // - change_input, change_output, refuse_finish, isolated_review: strictly false
  const capabilities = {
    tell: probe1?.passed === true,
    change_input: false,
    change_output: false,
    refuse_call: probe2?.passed === true,
    refuse_finish: false,
    isolated_review: false,
    cancel_observation: probe3?.passed_supervised === true && probe3?.passed_standalone_plugin === true,
  };

  return {
    opencode_version: opencodeVersion,
    api_cost_usd: 0,
    transport: 'local-127.0.0.1-mock-openai-sse',
    surface_tested: 'headless-opencode-run',
    tui_verified: false,
    probes: { probe1, probe2, probe3 },
    verified_headless_capabilities: capabilities,
    decision: {
      full_parity: 'no-go',
      // The release decision also requires TUI evidence.
      narrow_adapter_now: 'defer',
      npm_workspace_split: 'no-keep-flat-repo',
    },
  };
}

export function formatProbeReportText(report) {
  const { probe1, probe2, probe3 } = report.probes;
  const lines = [
    'OPENCODE RUNTIME PROBES (WAVE 2D — $0 LOCAL MOCK OPENAI SERVER)',
    `OpenCode version: ${report.opencode_version} | Surface: ${report.surface_tested} (TUI verified: ${report.tui_verified}) | API cost: $0.00`,
    '',
    `Probe 1 (message delivery & prefix stability): ${probe1.passed ? 'PASS' : 'FAIL'}`,
    `  - main_requests=${probe1.main_requests_captured}, system_prefix_stable=${probe1.prefix_stability.system_prefix_stable}, earlier_messages_immutable=${probe1.prefix_stability.earlier_messages_immutable}`,
    `  - tool.execute.after called on failed edit: ${probe1.after_hook_called_on_failed_edit} (delivered via experimental.chat.messages.transform)`,
    `  - delivery checks: ${probe1.reminder_delivery.details.map((d) => `${d.label}=${d.ok ? 'ok' : 'fail'}(count=${d.found_count},tail=${d.at_turn_tail})`).join(', ')}`,
    '',
    `Probe 2 (call refusal & side-effect prevention): ${probe2.passed ? 'PASS' : 'FAIL'}`,
    `  - forbidden_observed=[${probe2.side_effects.forbidden_observed.join(', ')}], missing_required=[${probe2.side_effects.missing_required.join(', ')}]`,
    `  - parent_saw_refusal=${probe2.parent_model_saw_refusal_reason}, subagent_saw_refusal=${probe2.subagent_model_saw_refusal_reason}, distinct_sessions=${probe2.distinct_plugin_sessions_intercepted}`,
    '',
    `Probe 3 (lifecycle observation & silent non-interference): supervised=${probe3.passed_supervised ? 'PASS' : 'FAIL'} | standalone_plugin=${probe3.passed_standalone_plugin ? 'PASS' : 'FAIL'}`,
    `  - silent_non_interference_byte_identical=${probe3.silent_non_interference_byte_identical}`,
    `  - normal=${probe3.cases.normal_silent.classified.finish_status}(code=${probe3.cases.normal_silent.classified.exit_code}, plugin_terminal=${probe3.cases.normal_silent.classified.plugin_observed_terminal_event})`,
    `  - sigint=${probe3.cases.abort_sigint.classified.finish_status}(sig=${probe3.cases.abort_sigint.classified.signal}, plugin_terminal=${probe3.cases.abort_sigint.classified.plugin_observed_terminal_event})`,
    `  - sigterm=${probe3.cases.timeout_sigterm.classified.finish_status}(sig=${probe3.cases.timeout_sigterm.classified.signal}, plugin_terminal=${probe3.cases.timeout_sigterm.classified.plugin_observed_terminal_event})`,
    '',
    `Verified headless capabilities: ${JSON.stringify(report.verified_headless_capabilities)}`,
    `Decision: full_parity=${report.decision.full_parity} | narrow_adapter=${report.decision.narrow_adapter_now} | npm_workspace_split=${report.decision.npm_workspace_split}`,
  ];
  return `${lines.join('\n')}\n`;
}

export function formatProbeReportMarkdown(report) {
  const { probe1, probe2, probe3 } = report.probes;
  const lines = [
    '# OpenCode Runtime Probe Summary',
    '',
    `- OpenCode version: \`${report.opencode_version}\``,
    `- Surface tested: \`${report.surface_tested}\` (TUI verified: \`${report.tui_verified}\`)`,
    `- API cost: \`$0.00\` (\`${report.transport}\`)`,
    '',
    '| Probe | Result | Key Evidence |',
    '| --- | --- | --- |',
    `| Probe 1 — Message delivery | ${probe1.passed ? 'PASS (headless)' : 'FAIL'} | ${probe1.main_requests_captured} requests, stable prefix=${probe1.prefix_stability.system_prefix_stable}, immutable history=${probe1.prefix_stability.earlier_messages_immutable}, failed-edit \`tool.execute.after\`=${probe1.after_hook_called_on_failed_edit} |`,
    `| Probe 2 — Call refusal | ${probe2.passed ? 'PASS (headless)' : 'FAIL'} | forbidden side effects=${probe2.side_effects.forbidden_observed.length}, parent refusal=${probe2.parent_model_saw_refusal_reason}, subagent refusal=${probe2.subagent_model_saw_refusal_reason} |`,
    `| Probe 3 — Lifecycle observation | Supervised: ${probe3.passed_supervised ? 'PASS' : 'FAIL'} / Plugin-only: ${probe3.passed_standalone_plugin ? 'PASS' : 'FAIL'} | silent exact match=${probe3.silent_non_interference_byte_identical}, plugin terminal on SIGINT=${probe3.cases.abort_sigint.classified.plugin_observed_terminal_event}, SIGTERM=${probe3.cases.timeout_sigterm.classified.plugin_observed_terminal_event} |`,
    '',
  ];
  return `${lines.join('\n')}\n`;
}

export async function runAllProbes({
  opencodeBin = DEFAULT_OPENCODE_BIN,
  timeoutMs = DEFAULT_PROBE_TIMEOUT_MS,
} = {}) {
  const opencodeVersion = await withProbeDirectory('oc-version-', (cwd, env) =>
    execFileSync(opencodeBin, ['--version'], { cwd, env, encoding: 'utf8', timeout: 5000 }).trim(),
  );
  const probe1 = await runProbe1MessageDelivery({ opencodeBin, timeoutMs });
  const probe2 = await runProbe2CallRefusal({ opencodeBin, timeoutMs });
  const probe3 = await runProbe3LifecycleObservation({ opencodeBin, timeoutMs });

  return buildProbeReport({ opencodeVersion, probe1, probe2, probe3 });
}

export function parseCliArgs(argv) {
  const opts = {
    opencodeBin: DEFAULT_OPENCODE_BIN,
    timeoutMs: DEFAULT_PROBE_TIMEOUT_MS,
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
    } else if (arg === '--opencode') {
      if (!argv[i + 1] || argv[i + 1].startsWith('-')) throw new Error('Missing value for --opencode');
      opts.opencodeBin = resolve(argv[++i]);
    } else if (arg === '--timeout-ms') {
      if (i + 1 >= argv.length) throw new Error('Missing value for --timeout-ms');
      const value = argv[++i];
      const n = Number(value);
      if (!/^\d+$/.test(value) || n < 1000 || n > 2_147_483_647) {
        throw new Error('--timeout-ms must be an integer >= 1000 and <= 2147483647');
      }
      opts.timeoutMs = n;
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }
  return opts;
}

const USAGE = `Usage: node scripts/opencode-probes.mjs [options]

Runs OpenCode Probes 1–3 against a local OpenCode binary using a $0-API-cost
127.0.0.1 mock OpenAI-compatible SSE server and disposable temp workspaces.

Options:
  --opencode <path>     Path to opencode binary (default: $OPENCODE_BIN or ~/.local/bin/opencode)
  --timeout-ms <ms>     Per-process timeout in ms (1000–2147483647, default: 15000)
  --json                Emit machine-readable JSON output
  --markdown            Emit Markdown summary table
  -h, --help            Show this help message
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
    opencodeBin: opts.opencodeBin,
    timeoutMs: opts.timeoutMs,
  });

  if (opts.format === 'json') {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else if (opts.format === 'markdown') {
    process.stdout.write(formatProbeReportMarkdown(report));
  } else {
    process.stdout.write(formatProbeReportText(report));
  }

  const { probe1, probe2, probe3 } = report.probes;
  if (!probe1.passed || !probe2.passed || !probe3.passed_supervised) process.exitCode = 1;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  await main(process.argv.slice(2));
}
