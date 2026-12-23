// OpenCode Plugin & Lifecycle Hook Controller for Pi Modulator v2.
// Loadable via `.opencode/plugins/` or `opencode.json` `plugin: [...]`.
// Wires real `createEngine`, `createDefaultRegistry`, `src/packs/` (`.modulator/` fail-closed
// SHA-256 trust store + out-of-repo local JSONL `RecordSink`), and `createOpenCodeAdapter`.
// Pure Node >=22.19 ESM, zero external dependencies.

import { resolve } from 'node:path';
import {
  CONTRACT_ERROR_CODES,
  ROLE_SET,
  RUN_MODE_SET,
  SCHEMA_VERSIONS,
  validateEvent,
} from '../../contracts/index.mjs';
import { createEngine } from '../../core/index.mjs';
import { createDefaultRegistry } from '../../detectors/index.mjs';
import {
  DEFAULT_BUNDLED_PACKS_DIR,
  createRecordStore,
  createTrustStore,
  defaultStateDir,
  discoverPacks,
  resolvePacks,
} from '../../packs/index.mjs';
import {
  buildOpenCodeAdapterCapabilities,
  computeOpenCodeCompatibleDisables,
  createOpenCodeAdapter,
} from './adapter.mjs';
import {
  captureObservationsForEvent,
  captureOutputSummary,
  extractOpenCodeCommand,
  extractOpenCodePath,
  normalizeOpenCodeToolName,
  sha256Prefixed,
} from './observations.mjs';

const RE_SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

function sanitizeSessionId(raw, fallback = 'opencode-session') {
  const cleaned = String(raw ?? '').replace(/[^A-Za-z0-9._:-]/g, '-').replace(/^[^A-Za-z0-9]+/, '');
  const out = cleaned.slice(0, 128);
  return RE_SESSION_ID.test(out) ? out : fallback;
}

function boundedCallId(id) {
  const value = String(id ?? 'call');
  return value.length > 128 ? sha256Prefixed(value) : value;
}

function defaultPhaseForRole(role) {
  if (role === 'build') return 'build-1';
  if (role === 'review') return 'review-1';
  return 'chat';
}

function formatModelLabel(model) {
  if (!model) return 'unknown-model';
  if (typeof model === 'string') return model.trim() || 'unknown-model';
  if (typeof model === 'object') {
    const provider = String(model.providerID ?? model.provider ?? '').trim();
    const id = String(model.modelID ?? model.id ?? '').trim();
    if (provider && id) return `${provider}/${id}`;
    if (id) return id;
  }
  return 'unknown-model';
}

function parseCsvEnv(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  return [...new Set(raw.split(',').map((s) => s.trim()).filter(Boolean))];
}

function normalizeUsage(usage) {
  const result = {};
  if (!usage || typeof usage !== 'object') return result;
  const fields = {
    input_tokens: usage.input_tokens ?? usage.input ?? usage.promptTokens,
    output_tokens: usage.output_tokens ?? usage.output ?? usage.completionTokens,
    cache_read_tokens: usage.cache_read_tokens ?? usage.cache?.read ?? usage.cacheRead,
    cache_write_tokens: usage.cache_write_tokens ?? usage.cache?.write ?? usage.cacheWrite,
    spend_usd: usage.spend_usd ?? usage.cost,
    elapsed_ms: usage.elapsed_ms,
  };
  for (const [key, value] of Object.entries(fields)) {
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
      result[key] = key === 'spend_usd' ? value : Math.floor(value);
    }
  }
  return result;
}

/**
 * Parse and validate plugin configuration from OpenCode context, explicit options, and env vars.
 * Fails closed on invalid role or mode values.
 */
export function resolveOpenCodePluginConfig(ctx = {}, options = {}, env = process.env) {
  const cwd = resolve(options.cwd ?? ctx?.directory ?? ctx?.worktree ?? process.cwd());

  const rawRole = options.role ?? env.OPENCODE_MODULATOR_ROLE ?? 'chat';
  if (!ROLE_SET.has(rawRole)) {
    throw new Error(
      `Invalid OPENCODE_MODULATOR_ROLE "${rawRole}": expected chat, build, or review`,
    );
  }

  const rawMode = options.mode ?? env.OPENCODE_MODULATOR_MODE ?? null;
  if (rawMode !== null && !RUN_MODE_SET.has(rawMode)) {
    throw new Error(
      `Invalid OPENCODE_MODULATOR_MODE "${rawMode}": expected active, silent, or off`,
    );
  }

  const envStacks = parseCsvEnv(env.OPENCODE_MODULATOR_STACK);
  const optStacks = Array.isArray(options.stacks) ? options.stacks : [];
  const stacks = [...new Set([...optStacks, ...envStacks])];

  const envDisabled = parseCsvEnv(env.OPENCODE_MODULATOR_DISABLE_RULES);
  const optDisabled = Array.isArray(options.disabledRules) ? options.disabledRules : [];
  const disabledRules = [...new Set([...optDisabled, ...envDisabled])];

  const stateDir = resolve(
    options.stateDir ??
      (typeof env.OPENCODE_MODULATOR_STATE_DIR === 'string' && env.OPENCODE_MODULATOR_STATE_DIR.trim()
        ? env.OPENCODE_MODULATOR_STATE_DIR.trim()
        : defaultStateDir()),
  );

  const packsDir = options.packsDir ? resolve(options.packsDir) : DEFAULT_BUNDLED_PACKS_DIR;
  const includeUniversal = options.includeUniversal;

  return {
    cwd,
    role: rawRole,
    mode: rawMode,
    stacks,
    disabledRules,
    stateDir,
    packsDir,
    includeUniversal,
  };
}

/**
 * Create an OpenCode lifecycle hook controller wired to an Engine and OpenCode Adapter.
 * Supports parent and `task` subagent sessions concurrently via per-session runtime state.
 */
export function createOpenCodeHookController({
  adapter,
  engine,
  cwd = adapter?.getCwd?.() ?? process.cwd(),
  role: initialRole = 'chat',
  mode: initialMode = null,
  clock = () => Date.now(),
  onEvent = null,
  onDelivery = null,
} = {}) {
  if (!adapter || typeof adapter.getCapabilities !== 'function' || typeof adapter.applyDecision !== 'function') {
    throw new TypeError('createOpenCodeHookController requires a valid OpenCode adapter');
  }
  if (!engine || typeof engine.evaluate !== 'function' || typeof engine.reportDelivery !== 'function') {
    throw new TypeError('createOpenCodeHookController requires a valid Engine');
  }

  if (initialMode && RUN_MODE_SET.has(initialMode)) {
    adapter.setMode(initialMode);
  }
  if (!ROLE_SET.has(initialRole)) {
    throw new Error(`Invalid role "${initialRole}": expected chat, build, or review`);
  }

  const caps = adapter.getCapabilities();
  const maxElapsedMs = caps.budgets?.parent_task_limits?.max_elapsed_ms ?? null;
  const baseCwd = resolve(cwd);
  let role = initialRole;

  const sessionMap = new Map();
  const callToSession = new Map();
  const emittedEvents = [];

  function makeTimestamp() {
    return new Date(clock()).toISOString();
  }

  function getOrCreateSession(rawSessionId, modelHint = null) {
    const sid = sanitizeSessionId(rawSessionId);
    let st = sessionMap.get(sid);
    if (!st) {
      st = {
        sessionId: sid,
        rawSessionId: rawSessionId ?? sid,
        cwd: baseCwd,
        role,
        phase: defaultPhaseForRole(role),
        model: formatModelLabel(modelHint),
        startedAtMs: clock(),
        started: false,
        turn: 0,
        seq: 0,
        turnCallIndex: 0,
        awaitingNextTurn: false,
        lastDiffReadSha: null,
        pendingUsage: {},
        openCalls: new Map(),
        blockedCalls: new Set(),
        completedCalls: new Set(),
        deliveredErrorNotes: new Map(),
      };
      sessionMap.set(sid, st);
    } else if (modelHint) {
      const formatted = formatModelLabel(modelHint);
      if (formatted !== 'unknown-model') st.model = formatted;
    }
    return st;
  }

  function elapsedMs(st) {
    return Math.max(0, Math.floor(clock() - st.startedAtMs));
  }

  function addUsage(st, usage) {
    for (const [key, value] of Object.entries(normalizeUsage(usage))) {
      st.pendingUsage[key] = (st.pendingUsage[key] ?? 0) + value;
    }
  }

  function recordAndValidateEvent(st, event) {
    addUsage(st, event.usage);
    if (Object.keys(st.pendingUsage).length > 0) {
      event.usage = st.pendingUsage;
    } else {
      delete event.usage;
    }
    st.pendingUsage = {};

    const check = validateEvent(event);
    if (!check.ok) {
      throw new Error(`OpenCode adapter built invalid v2 event (${event?.type}):\n- ${check.errors.join('\n- ')}`);
    }
    emittedEvents.push(structuredClone(event));
    if (typeof onEvent === 'function') onEvent(event);
    return event;
  }

  async function evaluateAndDeliver(event, deliveryCtx) {
    const decision = engine.evaluate(event);
    const outcomes = await adapter.applyDecision(decision, event, deliveryCtx);
    if (outcomes.length > 0) {
      engine.reportDelivery(outcomes);
      onDelivery?.(event, decision.actions, outcomes);
    }
    return { decision, outcomes };
  }

  function settleSessionTells(sid, callId, reason = null) {
    const { messages, outcomes } = adapter.settleTells(sid, callId, reason);
    if (outcomes.length > 0) engine.reportDelivery(outcomes);
    return messages;
  }

  async function ensureStarted(st, { facts = null } = {}) {
    if (st.started) return null;
    const currentMode = adapter.getMode();
    if (currentMode === 'off') return null;

    st.started = true;
    st.startedAtMs = clock();
    adapter.resetSession(st.sessionId, st.cwd);

    const observations = captureObservationsForEvent({
      cwd: st.cwd,
      eventType: 'start',
      role: st.role,
      elapsedMs: elapsedMs(st),
      maxElapsedMs,
      extraFacts: facts,
    });

    const startEvent = recordAndValidateEvent(st, {
      schema_version: SCHEMA_VERSIONS.EVENT,
      session_id: st.sessionId,
      phase: st.phase,
      role: st.role,
      turn: 0,
      seq: st.seq++,
      type: 'start',
      model: st.model,
      call_id: null,
      start: {
        mode: currentMode,
        parent_session_id: null,
        review_depth: 0,
        prompt_prefix_sha256: adapter.getPromptPrefixSha256(st.sessionId),
      },
      observations,
      timestamp: makeTimestamp(),
    });

    const deliveryCtx = adapter.createDeliveryContext({ deferStartDelivery: true });
    return evaluateAndDeliver(startEvent, deliveryCtx);
  }

  function closeBlockedCall(st, callEvent, reason) {
    settleSessionTells(st.sessionId, callEvent.call_id, 'Tool call blocked before delivery');
    st.openCalls.delete(callEvent.call_id);
    st.blockedCalls.add(callEvent.call_id);

    const denied = recordAndValidateEvent(st, {
      schema_version: SCHEMA_VERSIONS.EVENT,
      session_id: st.sessionId,
      phase: st.phase,
      role: st.role,
      turn: callEvent.turn,
      seq: st.seq++,
      type: 'tool_result',
      model: st.model,
      call_id: callEvent.call_id,
      tool: callEvent.tool,
      call_index: callEvent.call_index,
      turn_call_count: callEvent.turn_call_count,
      ...(callEvent.path ? { path: callEvent.path } : {}),
      ...(callEvent.command ? { command: callEvent.command } : {}),
      is_error: true,
      exit_code: null,
      ...captureOutputSummary(reason),
      observations: { elapsed_ms: elapsedMs(st), facts: { tool_blocked: true } },
      timestamp: makeTimestamp(),
    });

    const decision = engine.evaluate(denied);
    if (decision.mode === 'active' && decision.actions.length > 0) {
      engine.reportDelivery(
        decision.actions.map(({ record_id, rule_id }) => ({
          record_id,
          rule_id,
          status: 'failed',
          injected_bytes: 0,
          failure_reason: 'Blocked calls have no executable tool result',
        })),
      );
    }
  }

  async function evaluateToolResult(st, {
    callId,
    toolName,
    args,
    tracked,
    rawText,
    isError,
    exitCode,
  }) {
    const pathVal = extractOpenCodePath(args, st.cwd) ?? tracked?.path;
    const commandVal = extractOpenCodeCommand(toolName, args) ?? tracked?.command;
    const outputSummary = captureOutputSummary(rawText);

    const observations = captureObservationsForEvent({
      cwd: st.cwd,
      eventType: 'tool_result',
      role: st.role,
      tool: toolName,
      path: pathVal ?? null,
      command: commandVal ?? null,
      isError,
      exitCode,
      outputExcerpt: outputSummary.output_excerpt,
      elapsedMs: elapsedMs(st),
      maxElapsedMs,
      diffReadSha: st.lastDiffReadSha,
      diffOutput: outputSummary.truncated ? null : rawText,
    });

    if (observations.git) {
      st.lastDiffReadSha =
        observations.git.diff_read_sha256 === observations.git.diff_sha256
          ? (observations.git.diff_sha256 ?? null)
          : null;
    }

    const turnForResult = tracked?.turn ?? Math.max(1, st.turn);
    const effectiveTurnCount =
      tracked && tracked.turn === st.turn
        ? Math.max(1, tracked.turnCallCount, st.turnCallIndex)
        : Math.max(1, tracked?.turnCallCount ?? 1);
    const v2Event = recordAndValidateEvent(st, {
      schema_version: SCHEMA_VERSIONS.EVENT,
      session_id: st.sessionId,
      phase: st.phase,
      role: st.role,
      turn: turnForResult,
      seq: st.seq++,
      type: 'tool_result',
      model: st.model,
      call_id: callId,
      tool: toolName,
      ...(pathVal ? { path: pathVal } : {}),
      ...(commandVal ? { command: commandVal } : {}),
      call_index: tracked?.callIndex ?? 0,
      turn_call_count: effectiveTurnCount,
      is_error: isError,
      exit_code: exitCode,
      output_excerpt: outputSummary.output_excerpt,
      output_bytes: outputSummary.output_bytes,
      output_lines: outputSummary.output_lines,
      truncated: outputSummary.truncated,
      observations,
      timestamp: makeTimestamp(),
    });

    const deliveryCtx = adapter.createDeliveryContext();
    await evaluateAndDeliver(v2Event, deliveryCtx);

    if (adapter.getMode() !== 'active') {
      settleSessionTells(st.sessionId, callId, 'Adapter not in active mode');
      return [];
    }

    const pendingCallNotes = settleSessionTells(st.sessionId, callId);
    return [...pendingCallNotes, ...deliveryCtx.appendedToolNotes].filter(
      (n) => typeof n === 'string' && n.length > 0,
    );
  }

  // ---------------- OpenCode Hook Implementations ----------------

  async function onChatMessage(input = {}) {
    if (adapter.getMode() === 'off') return;
    if (!input?.sessionID) return;
    getOrCreateSession(input.sessionID, input.model);
  }

  async function onSystemTransform(input = {}, output = {}) {
    const currentMode = adapter.getMode();
    if (currentMode === 'off') return;
    // Auxiliary model calls (e.g. title generation) omit sessionID; never touch them.
    if (!input?.sessionID) return;

    const st = getOrCreateSession(input.sessionID, input.model);
    await ensureStarted(st);

    if (st.turn >= 1) {
      st.awaitingNextTurn = true;
    }

    // Strict zero-mutation guarantee in silent mode.
    if (currentMode !== 'active') return;

    const prefix = adapter.getStartPrefix(st.sessionId);
    if (!prefix) return;

    if (!Array.isArray(output.system)) output.system = [];
    if (!output.system.includes(prefix)) {
      output.system.push(prefix);
    }
    settleSessionTells(st.sessionId, null);
  }

  async function onToolExecuteBefore(input = {}, output = {}) {
    const currentMode = adapter.getMode();
    if (currentMode === 'off') return;

    const st = getOrCreateSession(input.sessionID);
    await ensureStarted(st);

    if (st.turn === 0) {
      st.turn = 1;
      st.turnCallIndex = 0;
      st.awaitingNextTurn = false;
    } else if (st.awaitingNextTurn) {
      st.turn += 1;
      st.turnCallIndex = 0;
      st.awaitingNextTurn = false;
    }

    const callId = boundedCallId(input.callID ?? `call-${st.seq + 1}`);
    const toolName = normalizeOpenCodeToolName(input.tool);
    const argsObj = output?.args && typeof output.args === 'object' && !Array.isArray(output.args)
      ? output.args
      : {};
    const callIdx = st.turnCallIndex++;
    const turnCount = Math.max(1, st.turnCallIndex);
    const pathVal = extractOpenCodePath(argsObj, st.cwd);
    const commandVal = extractOpenCodeCommand(toolName, argsObj);

    callToSession.set(callId, st.sessionId);
    st.openCalls.set(callId, {
      tool: toolName,
      input: structuredClone(argsObj),
      path: pathVal,
      command: commandVal,
      turn: st.turn,
      callIndex: callIdx,
      turnCallCount: turnCount,
    });

    const observations = captureObservationsForEvent({
      cwd: st.cwd,
      eventType: 'tool_call',
      role: st.role,
      tool: toolName,
      path: pathVal ?? null,
      command: commandVal ?? null,
      elapsedMs: elapsedMs(st),
      maxElapsedMs,
    });

    const v2Event = recordAndValidateEvent(st, {
      schema_version: SCHEMA_VERSIONS.EVENT,
      session_id: st.sessionId,
      phase: st.phase,
      role: st.role,
      turn: st.turn,
      seq: st.seq++,
      type: 'tool_call',
      model: st.model,
      call_id: callId,
      tool: toolName,
      input: structuredClone(argsObj),
      ...(pathVal ? { path: pathVal } : {}),
      ...(commandVal ? { command: commandVal } : {}),
      call_index: callIdx,
      turn_call_count: turnCount,
      observations,
      timestamp: makeTimestamp(),
    });

    const deliveryCtx = adapter.createDeliveryContext();
    await evaluateAndDeliver(v2Event, deliveryCtx);

    // Strict zero-mutation in silent mode: never throw or alter args.
    if (currentMode !== 'active') return;

    if (deliveryCtx.block?.block) {
      const reason = deliveryCtx.block.reason || 'Tool call refused by modulator.';
      closeBlockedCall(st, v2Event, reason);
      throw new Error(reason);
    }
  }

  async function onToolExecuteAfter(input = {}, output = {}) {
    const currentMode = adapter.getMode();
    const callId = boundedCallId(input.callID ?? 'call');
    const sid = input.sessionID ? sanitizeSessionId(input.sessionID) : callToSession.get(callId);

    if (currentMode === 'off') {
      if (sid && sessionMap.has(sid)) {
        sessionMap.get(sid).openCalls.delete(callId);
        settleSessionTells(sid, callId, 'Adapter disabled before delivery');
      }
      return;
    }

    const st = getOrCreateSession(input.sessionID ?? sid);
    await ensureStarted(st);

    const tracked = st.openCalls.get(callId) ?? null;
    st.openCalls.delete(callId);
    st.completedCalls.add(callId);

    const toolName = normalizeOpenCodeToolName(input.tool ?? tracked?.tool ?? 'unknown');
    const argsObj =
      input.args && typeof input.args === 'object' && !Array.isArray(input.args)
        ? input.args
        : (tracked?.input ?? {});
    const rawText = typeof output?.output === 'string' ? output.output : String(output?.output ?? '');
    const rawExit = output?.metadata?.exit ?? output?.metadata?.exitCode;
    const exitCode = Number.isSafeInteger(rawExit) ? rawExit : null;
    const isError = (exitCode !== null && exitCode !== 0) || output?.metadata?.error === true;

    const notes = await evaluateToolResult(st, {
      callId,
      toolName,
      args: argsObj,
      tracked,
      rawText,
      isError,
      exitCode,
    });

    if (currentMode !== 'active' || notes.length === 0) return;

    const combined = notes.join('\n\n');
    output.output = rawText.length > 0 ? `${rawText}\n\n${combined}` : combined;
  }

  async function onMessagesTransform(_input = {}, output = {}) {
    const currentMode = adapter.getMode();
    if (currentMode === 'off') return;
    if (!Array.isArray(output?.messages)) return;

    for (const msg of output.messages) {
      const msgSessionId = msg?.info?.sessionID ?? null;
      const parts = Array.isArray(msg?.parts) ? msg.parts : [];
      for (const part of parts) {
        if (part?.type !== 'tool' || part.state?.status !== 'error') continue;

        const callId = boundedCallId(part.callID ?? 'call');
        const resolvedSid = msgSessionId ?? part.sessionID ?? callToSession.get(callId);
        if (!resolvedSid) continue;

        const st = getOrCreateSession(resolvedSid);

        // Calls refused by this adapter in tool.execute.before already carry our refusal reason.
        if (st.blockedCalls.has(callId)) continue;

        // Re-apply previously delivered error note idempotently so earlier messages stay
        // byte-for-byte immutable across subsequent turns (KV prompt cache stability).
        if (st.completedCalls.has(callId)) {
          if (currentMode === 'active' && st.deliveredErrorNotes.has(callId)) {
            const suffix = st.deliveredErrorNotes.get(callId);
            const curErr = String(part.state.error ?? '');
            if (suffix && !curErr.endsWith(suffix)) {
              part.state.error = `${curErr}${suffix}`;
            }
          }
          continue;
        }

        await ensureStarted(st);
        const tracked = st.openCalls.get(callId) ?? null;
        st.openCalls.delete(callId);
        st.completedCalls.add(callId);

        const toolName = normalizeOpenCodeToolName(part.tool ?? tracked?.tool ?? 'unknown');
        const argsObj =
          part.state?.input && typeof part.state.input === 'object' && !Array.isArray(part.state.input)
            ? part.state.input
            : (tracked?.input ?? {});
        const rawErr = typeof part.state?.error === 'string' ? part.state.error : String(part.state?.error ?? '');

        const notes = await evaluateToolResult(st, {
          callId,
          toolName,
          args: argsObj,
          tracked,
          rawText: rawErr,
          isError: true,
          exitCode: null,
        });

        if (currentMode !== 'active' || notes.length === 0) continue;

        const combined = notes.join('\n\n');
        const suffix = rawErr.length > 0 ? `\n\n${combined}` : combined;
        st.deliveredErrorNotes.set(callId, suffix);
        part.state.error = `${rawErr}${suffix}`;
      }
    }
  }

  async function onEventHook(input = {}) {
    if (adapter.getMode() === 'off') return;
    const ev = input?.event;
    if (!ev || typeof ev !== 'object') return;

    if (ev.type === 'message.updated' && ev.properties?.info?.role === 'assistant') {
      const info = ev.properties.info;
      if (info.sessionID) {
        const st = getOrCreateSession(info.sessionID, {
          providerID: info.providerID,
          modelID: info.modelID,
        });
        if (info.tokens || typeof info.cost === 'number') {
          addUsage(st, {
            input: info.tokens?.input,
            output: info.tokens?.output,
            cache: info.tokens?.cache,
            cost: info.cost,
          });
        }
      }
      return;
    }

    if (ev.type === 'session.idle') {
      const sid = ev.properties?.sessionID;
      if (sid && sessionMap.has(sanitizeSessionId(sid))) {
        const cleanSid = sanitizeSessionId(sid);
        const failed = adapter.failPendingTells(cleanSid, 'Session became idle before delivery');
        if (failed.length > 0) engine.reportDelivery(failed);
      }
      if (typeof engine.flushRecords === 'function') {
        await engine.flushRecords();
      }
    }
  }

  async function onDispose() {
    for (const sid of sessionMap.keys()) {
      const failed = adapter.failPendingTells(sid, 'Plugin disposed before delivery');
      if (failed.length > 0) engine.reportDelivery(failed);
    }
    if (typeof engine.flushRecords === 'function') {
      await engine.flushRecords();
    }
  }

  const hooks = {
    'chat.message': onChatMessage,
    'experimental.chat.system.transform': onSystemTransform,
    'experimental.chat.messages.transform': onMessagesTransform,
    'tool.execute.before': onToolExecuteBefore,
    'tool.execute.after': onToolExecuteAfter,
    event: onEventHook,
    dispose: onDispose,
  };

  return {
    hooks,
    adapter,
    engine,
    getRole() {
      return role;
    },
    setRole(nextRole) {
      if (!ROLE_SET.has(nextRole)) {
        throw new Error(`Invalid role "${nextRole}": expected chat, build, or review`);
      }
      role = nextRole;
    },
    getEmittedEvents() {
      return structuredClone(emittedEvents);
    },
    getSessionIds() {
      return [...sessionMap.keys()];
    },
  };
}

/**
 * Programmatically build a fully wired OpenCode plugin runtime (packs, trust store,
 * local JSONL record store, Engine, Adapter, and Hook Controller).
 * Fails closed on invalid config, unsupported capabilities (Guarantee 2), or broken packs.
 */
export async function createOpenCodePluginRuntime(ctx = {}, options = {}, env = process.env) {
  const config = resolveOpenCodePluginConfig(ctx, options, env);

  // Visible off switch: return no-op hooks without activating rules or mutating anything.
  if (config.mode === 'off') {
    return {
      mode: 'off',
      role: config.role,
      config,
      hooks: {},
      adapter: createOpenCodeAdapter({ cwd: config.cwd, mode: 'off' }),
      engine: null,
      resolution: null,
      recordSink: null,
      trustStore: null,
    };
  }

  const registry = options.registry ?? createDefaultRegistry();
  const baseCapabilities = options.capabilities ?? buildOpenCodeAdapterCapabilities();

  const discovery = discoverPacks({
    packsDir: config.packsDir,
    repoPath: config.cwd,
    stacks: config.stacks,
    includeUniversal: config.includeUniversal,
    registry,
    includeFailedTeamPacks: true,
  });

  // Fail closed on config or bundled pack errors; repository team pack issues are audited via resolvePacks.
  const reRepoTeamFile = /(?:^|[/\\])\.modulator[/\\](?:pack|rules)\.json/;
  const nonTeamErrors = discovery.issues.filter((issue) => !reRepoTeamFile.test(String(issue.path ?? '')));
  if (nonTeamErrors.length > 0) {
    throw new Error(
      `OpenCode modulator pack discovery failed:\n- ${nonTeamErrors.map((i) => i.message).join('\n- ')}`,
    );
  }

  const effectiveMode = config.mode ?? discovery.config?.mode ?? 'active';
  if (effectiveMode === 'off') {
    return {
      mode: 'off',
      role: config.role,
      config: { ...config, mode: 'off' },
      hooks: {},
      adapter: createOpenCodeAdapter({ cwd: config.cwd, mode: 'off' }),
      engine: null,
      resolution: null,
      recordSink: null,
      trustStore: null,
    };
  }

  const trustStore = options.trustStore ?? createTrustStore({ stateDir: config.stateDir });
  const recordSink =
    options.recordSink ??
    createRecordStore({
      stateDir: config.stateDir,
      repoPath: config.cwd,
      localOnly: discovery.config?.local_only !== false,
    });

  const mergedDisabledRules = [
    ...new Set([
      ...(Array.isArray(discovery.config?.disabled_rules) ? discovery.config.disabled_rules : []),
      ...config.disabledRules,
    ]),
  ];

  const resolution = resolvePacks(discovery.packs, {
    registry,
    capabilities: baseCapabilities,
    trustStore,
    repoPath: config.cwd,
    interactive: false,
    disabledRules: mergedDisabledRules,
    disabledRulesSource: 'opencode-config',
    repoBudgets: discovery.config?.budgets ?? null,
    sessionId: 'opencode-activation',
  });

  // Persist any trust audit records (e.g. skipped unapproved `.modulator/` packs) locally.
  for (const auditRecord of resolution.auditRecords ?? []) {
    recordSink.write(auditRecord);
  }

  if (!resolution.ok) {
    const hasUnsupported = resolution.issues.some(
      (i) => i.code === CONTRACT_ERROR_CODES.UNSUPPORTED_CAPABILITY,
    );
    let hint = '';
    if (hasUnsupported) {
      const loadedDigests = new Set(
        resolution.packs.filter((p) => p.status === 'loaded').map((p) => p.digest),
      );
      const loadedPacks = discovery.packs.filter((p) => loadedDigests.has(p.digest));
      const compat = computeOpenCodeCompatibleDisables(loadedPacks, baseCapabilities);
      if (compat.disabled_rules.length > 0) {
        hint =
          `\n\nTo run the compatible subset on OpenCode, explicitly disable or replace unsupported rules:\n` +
          `  OPENCODE_MODULATOR_DISABLE_RULES=${compat.disabled_rules.join(',')}`;
      }
    }
    throw new Error(
      `OpenCode modulator activation failed closed:\n- ${resolution.errors.join('\n- ')}${hint}`,
    );
  }

  const effectiveCapabilities = buildOpenCodeAdapterCapabilities({
    ...baseCapabilities,
    budgets: resolution.effectiveBudgets.effective,
  });

  const loadedDigests = new Set(
    resolution.packs.filter((p) => p.status === 'loaded').map((p) => p.digest),
  );
  const selectedPacks = discovery.packs.filter((p) => loadedDigests.has(p.digest));

  const engine = createEngine({
    packs: selectedPacks.map((p) => p.pack),
    approvedTeamDigests: selectedPacks.filter((p) => p.layer === 'team').map((p) => p.digest),
    disabledRules: mergedDisabledRules,
    registry,
    capabilities: effectiveCapabilities,
    mode: effectiveMode,
    recordSink,
  });

  const adapter = createOpenCodeAdapter({
    cwd: config.cwd,
    mode: effectiveMode,
    capabilities: effectiveCapabilities,
  });

  const controller = createOpenCodeHookController({
    adapter,
    engine,
    cwd: config.cwd,
    role: config.role,
    mode: effectiveMode,
    clock: options.clock,
    onEvent: options.onEvent,
    onDelivery: options.onDelivery,
  });

  return {
    mode: effectiveMode,
    role: config.role,
    config: { ...config, mode: effectiveMode, disabledRules: mergedDisabledRules },
    hooks: controller.hooks,
    controller,
    adapter,
    engine,
    resolution,
    recordSink,
    trustStore,
  };
}

/**
 * OpenCode Plugin entrypoint.
 * Load via `.opencode/plugins/` or `opencode.json` `plugin: ["file:///.../src/adapters/opencode/plugin.mjs"]`.
 */
export const PiModulatorPlugin = async (ctx, options = {}) => {
  const runtime = await createOpenCodePluginRuntime(ctx, options, process.env);
  return runtime.hooks;
};

export default PiModulatorPlugin;
