// Pi 1.9+ Lifecycle Hook Binder for Pi Modulator v2.
// Observes Pi hooks (`session_start`, `model_select`, `input`, `before_agent_start`,
// `turn_start`, `turn_end`, `tool_call`, `tool_result`, finish/completion tool,
// `agent_before_settle`, cancellation/timeout), emits schema-validated v2 Events
// with adapter-captured observations, delivers Engine decisions through the Pi adapter,
// and reports actual delivery outcomes back to `engine.reportDelivery(...)`.

import {
  ROLE_SET,
  RUN_MODE_SET,
  SCHEMA_VERSIONS,
  validateEvent,
} from '../../contracts/index.mjs';
import {
  captureObservationsForEvent,
  captureOutputSummary,
  isGitDiffCommand,
} from './observations.mjs';

const RE_SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const RE_PHASE = /^[a-z0-9][a-z0-9._:-]{0,63}$/;

function sanitizeSessionId(raw, fallback = 'pi-session') {
  const cleaned = String(raw ?? '').replace(/[^A-Za-z0-9._:-]/g, '-').replace(/^[^A-Za-z0-9]+/, '');
  const out = cleaned.slice(0, 128);
  return RE_SESSION_ID.test(out) ? out : fallback;
}

function sanitizePhase(raw, fallback = 'chat') {
  const cleaned = String(raw ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9._:-]/g, '-')
    .replace(/^[^a-z0-9]+/, '');
  const out = cleaned.slice(0, 64);
  return RE_PHASE.test(out) ? out : fallback;
}

function extractTextFromContent(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n');
}

function extractPathFromInput(input) {
  if (!input || typeof input !== 'object') return undefined;
  const candidate = input.path ?? input.file ?? input.file_path ?? input.target;
  return typeof candidate === 'string' && candidate.length > 0 ? candidate.slice(0, 4096) : undefined;
}

function extractCommandFromInput(toolName, input) {
  if (!input || typeof input !== 'object') return undefined;
  if (toolName !== 'bash' && typeof input.command !== 'string') return undefined;
  return typeof input.command === 'string' && input.command.length > 0
    ? input.command.slice(0, 32768)
    : undefined;
}

function syncMutatedInput(target, normalized) {
  for (const key of Object.keys(target)) {
    if (!Object.hasOwn(normalized, key)) {
      delete target[key];
    }
  }
  for (const [key, value] of Object.entries(normalized)) {
    target[key] = value;
  }
}

function formatModelLabel(model) {
  if (!model) return 'unknown-model';
  if (typeof model === 'string') return model.trim() || 'unknown-model';
  if (typeof model === 'object') {
    const provider = typeof model.provider === 'string' ? model.provider.trim() : '';
    const id = typeof model.id === 'string' ? model.id.trim() : '';
    if (provider && id) return `${provider}/${id}`;
    if (id) return id;
  }
  return 'unknown-model';
}

function defaultPhaseForRole(role) {
  if (role === 'build') return 'build-1';
  if (role === 'review') return 'review-1';
  return 'chat';
}

/**
 * Determine whether the engine currently has any open (unresolved) obligations
 * for `sessionId`. Used to gate ordinary `chat` replies without blocking normal chat.
 */
function detectOpenObligations(engine, sessionId) {
  if (typeof engine?.hasOpenObligations === 'function') {
    return Boolean(engine.hasOpenObligations(sessionId));
  }
  if (typeof engine?.getRecords !== 'function') return false;
  const records = engine.getRecords();
  const latestByObligation = new Map();
  for (const rec of records) {
    if (rec.session_id !== sessionId) continue;
    if (!rec.opportunity?.obligation_armed) continue;
    const key = rec.opportunity.obligation_id || `${rec.opportunity.rule_id}:${rec.opportunity.seq}`;
    latestByObligation.set(key, rec);
  }
  for (const rec of latestByObligation.values()) {
    const status = rec.response?.status;
    const cleared = rec.response?.cleared_finish_gate === true;
    if (!cleared && status !== 'within_window' && status !== 'late_pass' && status !== 'none') {
      return true;
    }
  }
  return false;
}

/**
 * Create a Pi Modulator v2 hook session controller wired to an Engine and Pi Adapter.
 * Can be attached to a real Pi `ExtensionAPI` via `attachToPi(pi)` OR driven directly
 * by a scripted Pi session harness in tests.
 */
export function createPiHookController({
  adapter,
  engine,
  cwd = process.cwd(),
  role: initialRole = 'chat',
  mode: initialMode = null,
  taskId = null,
  parentSessionId = null,
  reviewDepth = 0,
  clock = () => Date.now(),
  onEvent = null,
} = {}) {
  if (!adapter || typeof adapter.getCapabilities !== 'function' || typeof adapter.applyDecision !== 'function') {
    throw new TypeError('createPiHookController requires a valid Pi adapter');
  }
  if (!engine || typeof engine.evaluate !== 'function' || typeof engine.reportDelivery !== 'function') {
    throw new TypeError('createPiHookController requires a valid Engine');
  }

  if (initialMode && RUN_MODE_SET.has(initialMode)) {
    adapter.setMode(initialMode);
  }

  const caps = adapter.getCapabilities();
  const maxElapsedMs = caps.budgets?.parent_task_limits?.max_elapsed_ms ?? null;

  let sessionCwd = cwd;
  let sessionId = sanitizeSessionId('pi-session');
  let role = ROLE_SET.has(initialRole) ? initialRole : 'chat';
  let phase = defaultPhaseForRole(role);
  let model = 'unknown-model';
  let startedAtMs = clock();
  let turn = 0;
  let seq = 0;
  let started = false;
  let repairRound = 0;
  let reviewRound = 0;
  let lastDiffReadSha = null;
  let turnCallIndex = 0;
  let plannedTurnCallCount = 1;
  let pendingTurnTailMessages = [];
  const openCalls = new Map();
  const emittedEvents = [];

  function elapsedMs() {
    return Math.max(0, Math.floor(clock() - startedAtMs));
  }

  function nextSeq() {
    return seq++;
  }

  function makeTimestamp() {
    return new Date(clock()).toISOString();
  }

  function recordAndValidateEvent(event) {
    const check = validateEvent(event);
    if (!check.ok) {
      throw new Error(`Pi adapter built invalid v2 event (${event?.type}):\n- ${check.errors.join('\n- ')}`);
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
    }
    return { decision, outcomes };
  }

  function formatStatusLine() {
    const currentMode = adapter.getMode();
    if (currentMode === 'off') return 'modulator: off';
    const modeTag = currentMode === 'silent' ? ' [silent]' : '';
    const reviewTag = adapter.getAllowReviewCalls() ? '' : ' [no-review]';
    return `modulator: ${role}/${phase}${modeTag}${reviewTag}`;
  }

  function updateUiStatus(ctx) {
    if (ctx?.hasUI && typeof ctx?.ui?.setStatus === 'function') {
      ctx.ui.setStatus('modulator', formatStatusLine());
    }
  }

  // ---------------- Lifecycle Handlers ----------------

  async function onSessionStart(event = {}, ctx = {}) {
    if (ctx.cwd) sessionCwd = ctx.cwd;
    const rawSessionId =
      event.session_id ??
      ctx.sessionManager?.getSessionId?.() ??
      sessionId;
    sessionId = sanitizeSessionId(rawSessionId);

    if (event.role && ROLE_SET.has(event.role)) {
      role = event.role;
      phase = defaultPhaseForRole(role);
    }
    if (event.phase) phase = sanitizePhase(event.phase, phase);
    if (event.mode && RUN_MODE_SET.has(event.mode)) {
      adapter.setMode(event.mode);
    }
    if (typeof event.allowReviewCalls === 'boolean') {
      adapter.setAllowReviewCalls(event.allowReviewCalls);
    }

    model = formatModelLabel(event.model ?? ctx.model ?? model);
    startedAtMs = clock();
    turn = 0;
    seq = 0;
    repairRound = 0;
    reviewRound = 0;
    lastDiffReadSha = null;
    turnCallIndex = 0;
    plannedTurnCallCount = 1;
    pendingTurnTailMessages = [];
    openCalls.clear();
    adapter.resetSession(sessionId);
    started = true;

    const currentMode = adapter.getMode();
    if (currentMode === 'off') {
      updateUiStatus(ctx);
      return { started: true, mode: 'off', event: null, decision: null, outcomes: [] };
    }

    const observations = captureObservationsForEvent({
      cwd: sessionCwd,
      eventType: 'start',
      role,
      elapsedMs: 0,
      maxElapsedMs,
      extraFacts: event.facts ?? null,
    });

    const startEvent = recordAndValidateEvent({
      schema_version: SCHEMA_VERSIONS.EVENT,
      session_id: sessionId,
      phase,
      role,
      turn: 0,
      seq: nextSeq(),
      type: 'start',
      model,
      call_id: null,
      start: {
        mode: currentMode,
        ...(taskId || event.task_id ? { task_id: String(taskId ?? event.task_id).slice(0, 128) } : {}),
        parent_session_id: parentSessionId ?? event.parent_session_id ?? null,
        review_depth: event.review_depth ?? reviewDepth,
        prompt_prefix_sha256: adapter.getPromptPrefixSha256(sessionId),
      },
      observations,
      timestamp: makeTimestamp(),
    });

    const deliveryCtx = adapter.createDeliveryContext();
    const { decision, outcomes } = await evaluateAndDeliver(startEvent, deliveryCtx);
    updateUiStatus(ctx);
    return { started: true, mode: currentMode, event: startEvent, decision, outcomes };
  }

  async function onModelSelect(event = {}, ctx = {}) {
    model = formatModelLabel(event.model ?? ctx.model ?? model);
    updateUiStatus(ctx);
    return { model };
  }

  async function onInput(event = {}, ctx = {}) {
    const text = typeof event.text === 'string' ? event.text.trim() : '';
    const skillMatch = /^\/skill:modulator-(build|review)\b/.exec(text);
    if (skillMatch) {
      role = skillMatch[1];
      phase = defaultPhaseForRole(role);
      updateUiStatus(ctx);
      return { action: 'continue' };
    }

    const cmdMatch = /^\/modulator(?:\s+(.+))?$/.exec(text);
    if (cmdMatch) {
      await handleCommand(cmdMatch[1] ?? 'status', ctx);
    }
    return { action: 'continue' };
  }

  async function handleCommand(args = '', ctx = {}) {
    const [verb = 'status'] = String(args).trim().split(/\s+/).filter(Boolean);
    if (verb === 'off' || verb === 'silent' || verb === 'active') {
      adapter.setMode(verb);
      updateUiStatus(ctx);
      ctx?.ui?.notify?.(`modulator: mode set to ${verb}`, 'info');
      return { ok: true, status: formatStatusLine() };
    }
    if (verb === 'chat' || verb === 'build' || verb === 'review') {
      role = verb;
      phase = defaultPhaseForRole(role);
      updateUiStatus(ctx);
      ctx?.ui?.notify?.(`modulator: role set to ${verb}`, 'info');
      return { ok: true, status: formatStatusLine() };
    }
    if (verb === 'review-off' || verb === 'no-review') {
      adapter.setAllowReviewCalls(false);
      updateUiStatus(ctx);
      ctx?.ui?.notify?.('modulator: extra Review calls disabled', 'info');
      return { ok: true, status: formatStatusLine() };
    }
    if (verb === 'review-on') {
      adapter.setAllowReviewCalls(true);
      updateUiStatus(ctx);
      ctx?.ui?.notify?.('modulator: extra Review calls enabled', 'info');
      return { ok: true, status: formatStatusLine() };
    }
    if (verb === 'status') {
      ctx?.ui?.notify?.(formatStatusLine(), 'info');
      return { ok: true, status: formatStatusLine() };
    }
    ctx?.ui?.notify?.(
      `Unknown /modulator command "${verb}". Use: status, off, silent, active, chat, build, review, review-off, review-on`,
      'warning',
    );
    return { ok: false, status: formatStatusLine() };
  }

  async function onBeforeAgentStart(event = {}) {
    const currentMode = adapter.getMode();
    // Silent and off modes MUST NEVER mutate prompts or inject messages.
    if (currentMode === 'off' || currentMode === 'silent') {
      return undefined;
    }

    const startSections = adapter.getStartPrefixSections(sessionId);
    if (Object.keys(startSections).length > 0) {
      if (!event.systemPromptOptions) event.systemPromptOptions = {};
      // Patch ONLY systemPromptOptions.sections with the frozen start prefix;
      // NEVER replace raw systemPrompt string or alter start prefix mid-session.
      event.systemPromptOptions.sections = {
        ...(event.systemPromptOptions.sections ?? {}),
        ...startSections,
      };
    }

    if (pendingTurnTailMessages.length > 0) {
      const content = pendingTurnTailMessages.join('\n\n');
      pendingTurnTailMessages = [];
      return {
        message: {
          customType: 'modulator-turn-tail',
          content,
          display: false,
        },
      };
    }

    return undefined;
  }

  async function onTurnStart(event = {}) {
    turn += 1;
    turnCallIndex = 0;
    plannedTurnCallCount =
      typeof event.turnCallCount === 'number' && event.turnCallCount >= 1
        ? Math.floor(event.turnCallCount)
        : 1;
  }

  async function onTurnEnd(event = {}) {
    const content = Array.isArray(event?.message?.content) ? event.message.content : [];
    const callCount = content.filter((b) => b?.type === 'toolCall').length;
    if (callCount > 0) {
      plannedTurnCallCount = callCount;
    }
  }

  async function onToolCall(event = {}) {
    const currentMode = adapter.getMode();
    if (currentMode === 'off') return undefined;

    if (!started) {
      await onSessionStart({}, {});
    }
    if (turn === 0) turn = 1;

    const callId = String(event.toolCallId ?? `call-${seq + 1}`).slice(0, 128);
    const toolName = String(event.toolName ?? 'unknown').slice(0, 128);
    const inputObj = event.input && typeof event.input === 'object' && !Array.isArray(event.input)
      ? event.input
      : {};
    const callIdx = typeof event.callIndex === 'number' ? event.callIndex : turnCallIndex++;
    const turnCount = Math.max(
      1,
      typeof event.turnCallCount === 'number' ? event.turnCallCount : Math.max(plannedTurnCallCount, callIdx + 1),
    );
    const pathVal = extractPathFromInput(inputObj);
    const commandVal = extractCommandFromInput(toolName, inputObj);

    openCalls.set(callId, {
      tool: toolName,
      input: structuredClone(inputObj),
      path: pathVal,
      command: commandVal,
      callIndex: callIdx,
      turnCallCount: turnCount,
      startedAtMs: clock(),
    });

    const observations = captureObservationsForEvent({
      cwd: sessionCwd,
      eventType: 'tool_call',
      role,
      tool: toolName,
      path: pathVal ?? null,
      command: commandVal ?? null,
      elapsedMs: elapsedMs(),
      maxElapsedMs,
    });

    const v2Event = recordAndValidateEvent({
      schema_version: SCHEMA_VERSIONS.EVENT,
      session_id: sessionId,
      phase,
      role,
      turn,
      seq: nextSeq(),
      type: 'tool_call',
      model,
      call_id: callId,
      tool: toolName,
      input: structuredClone(inputObj),
      ...(pathVal ? { path: pathVal } : {}),
      ...(commandVal ? { command: commandVal } : {}),
      call_index: callIdx,
      turn_call_count: turnCount,
      observations,
      timestamp: makeTimestamp(),
    });

    const deliveryCtx = adapter.createDeliveryContext({ toolInput: structuredClone(inputObj) });
    await evaluateAndDeliver(v2Event, deliveryCtx);

    // Silent mode: strictly zero changes to tool input or execution.
    if (currentMode === 'silent') {
      return undefined;
    }

    if (deliveryCtx.block?.block) {
      openCalls.delete(callId);
      return {
        block: true,
        reason: deliveryCtx.block.reason,
      };
    }

    if (deliveryCtx.inputRewrite && deliveryCtx.toolInput) {
      syncMutatedInput(inputObj, deliveryCtx.toolInput);
      const tracked = openCalls.get(callId);
      if (tracked) {
        tracked.input = structuredClone(deliveryCtx.toolInput);
        tracked.path = extractPathFromInput(deliveryCtx.toolInput);
        tracked.command = extractCommandFromInput(toolName, deliveryCtx.toolInput);
      }
      // Transformed input already passed adapter.runApprovalCheck inside applyDecision.
      return undefined;
    }

    // Run the same adapter safety/approval check on direct calls before execution.
    const directApproval = await adapter.runApprovalCheck({
      tool: toolName,
      input: inputObj,
      isTransformed: false,
      event: v2Event,
    });
    if (!directApproval.approved) {
      openCalls.delete(callId);
      return {
        block: true,
        reason: directApproval.reason ?? 'Tool call rejected by adapter safety check',
      };
    }

    return undefined;
  }

  async function onToolResult(event = {}) {
    const currentMode = adapter.getMode();
    if (currentMode === 'off') return undefined;

    if (!started) {
      await onSessionStart({}, {});
    }
    if (turn === 0) turn = 1;

    const callId = String(event.toolCallId ?? `call-${seq + 1}`).slice(0, 128);
    const tracked = openCalls.get(callId) ?? null;
    openCalls.delete(callId);

    const toolName = String(event.toolName ?? tracked?.tool ?? 'unknown').slice(0, 128);
    const inputObj = event.input && typeof event.input === 'object' ? event.input : tracked?.input ?? {};
    const pathVal = extractPathFromInput(inputObj) ?? tracked?.path;
    const commandVal = extractCommandFromInput(toolName, inputObj) ?? tracked?.command;
    const rawText = extractTextFromContent(event.content);
    const isError = Boolean(event.isError);
    const exitCode = typeof event.exitCode === 'number'
      ? event.exitCode
      : typeof event.details?.exitCode === 'number'
        ? event.details.exitCode
        : null;
    const cancelled = Boolean(event.cancelled);
    const timedOut = Boolean(event.timedOut);
    const outputSummary = captureOutputSummary(rawText);

    const observations = captureObservationsForEvent({
      cwd: sessionCwd,
      eventType: 'tool_result',
      role,
      tool: toolName,
      path: pathVal ?? null,
      command: commandVal ?? null,
      isError,
      exitCode,
      outputExcerpt: outputSummary.output_excerpt,
      cancelled,
      timedOut,
      elapsedMs: elapsedMs(),
      maxElapsedMs,
      diffReadSha: lastDiffReadSha,
    });

    if (toolName === 'bash' && !isError && isGitDiffCommand(commandVal) && observations.git?.diff_sha256) {
      lastDiffReadSha = observations.git.diff_sha256;
      observations.git.diff_read_sha256 = lastDiffReadSha;
    }

    const v2Event = recordAndValidateEvent({
      schema_version: SCHEMA_VERSIONS.EVENT,
      session_id: sessionId,
      phase,
      role,
      turn,
      seq: nextSeq(),
      type: 'tool_result',
      call_id: callId,
      tool: toolName,
      ...(pathVal ? { path: pathVal } : {}),
      ...(commandVal ? { command: commandVal } : {}),
      call_index: tracked?.callIndex ?? 0,
      turn_call_count: tracked?.turnCallCount ?? Math.max(1, plannedTurnCallCount),
      is_error: isError,
      exit_code: exitCode,
      output_excerpt: outputSummary.output_excerpt,
      output_bytes: outputSummary.output_bytes,
      output_lines: outputSummary.output_lines,
      truncated: outputSummary.truncated,
      ...(cancelled ? { cancelled: true } : {}),
      ...(timedOut ? { timed_out: true } : {}),
      observations,
      ...(event.usage ? { usage: event.usage } : {}),
      timestamp: makeTimestamp(),
    });

    const originalContent = Array.isArray(event.content)
      ? event.content.map((b) => structuredClone(b))
      : [{ type: 'text', text: rawText }];

    const deliveryCtx = adapter.createDeliveryContext({
      toolResult: {
        text: rawText,
        content: originalContent,
        isError,
      },
    });

    await evaluateAndDeliver(v2Event, deliveryCtx);

    // Silent mode: strictly zero mutations to tool result content, isError, or details.
    if (currentMode === 'silent') {
      adapter.consumePendingCallTells(sessionId, callId);
      return undefined;
    }

    const pendingCallNotes = adapter.consumePendingCallTells(sessionId, callId);
    const allNotes = [...pendingCallNotes, ...deliveryCtx.appendedToolNotes];
    const wasTransformed = Boolean(deliveryCtx.toolResult?.transformed);

    if (!wasTransformed && allNotes.length === 0) {
      return undefined;
    }

    const baseContent = wasTransformed
      ? deliveryCtx.toolResult.content
      : originalContent;

    const finalContent = [
      ...baseContent,
      ...allNotes.map((text) => ({ type: 'text', text })),
    ];

    const existingDetails =
      event.details && typeof event.details === 'object' ? { ...event.details } : {};
    if (deliveryCtx.toolResult?.storedArtifactPath) {
      existingDetails.storedArtifactPath = deliveryCtx.toolResult.storedArtifactPath;
    }

    return {
      content: finalContent,
      isError, // Strictly preserved!
      details: existingDetails,
    };
  }

  /**
   * Handle a finish attempt (from explicit completion tool OR `agent_before_settle`).
   * Enforces `chat` vs `build`/`review` gating, combined finish refusals,
   * isolated-worktree same-model `Review`, review-result event recording, and repair return.
   */
  async function onFinishAttempt(event = {}, ctx = {}) {
    const currentMode = adapter.getMode();
    if (currentMode === 'off') {
      return { accepted: true, refused: false, mode: 'off' };
    }

    if (!started) {
      await onSessionStart({}, ctx);
    }
    if (turn === 0) turn = 1;

    const finishKind = event.finish_kind ?? (role === 'chat' ? 'reply' : role === 'review' ? 'review_verdict' : 'completion_tool');
    const openObligations = detectOpenObligations(engine, sessionId);

    // Ordinary `chat` replies never trigger `Review` or heavy `build` finish gates
    // unless an open obligation exists.
    if (role === 'chat' && finishKind === 'reply' && !openObligations) {
      const acceptedEvent = recordAndValidateEvent({
        schema_version: SCHEMA_VERSIONS.EVENT,
        session_id: sessionId,
        phase,
        role: 'chat',
        turn,
        seq: nextSeq(),
        type: 'finish',
        call_id: null,
        finish_status: 'accepted',
        finish_kind: 'reply',
        reason: 'Ordinary chat reply completed with no open obligations',
        observations: captureObservationsForEvent({
          cwd: sessionCwd,
          eventType: 'finish',
          role: 'chat',
          finishStatus: 'accepted',
          elapsedMs: elapsedMs(),
          maxElapsedMs,
        }),
        timestamp: makeTimestamp(),
      });
      engine.evaluate(acceptedEvent);
      return { accepted: true, refused: false, chatBypass: true, event: acceptedEvent };
    }

    const observations = captureObservationsForEvent({
      cwd: sessionCwd,
      eventType: 'finish',
      role,
      finishStatus: 'attempt',
      elapsedMs: elapsedMs(),
      maxElapsedMs,
      diffReadSha: lastDiffReadSha,
      extraFacts: event.review_brief ? { review_brief: event.review_brief } : null,
    });

    const attemptEvent = recordAndValidateEvent({
      schema_version: SCHEMA_VERSIONS.EVENT,
      session_id: sessionId,
      phase,
      role,
      turn,
      seq: nextSeq(),
      type: 'finish',
      model,
      call_id: null,
      finish_status: 'attempt',
      finish_kind: finishKind,
      ...(event.verdict ? { verdict: event.verdict } : {}),
      ...(event.review_result ? { review_result: event.review_result } : {}),
      ...(event.reason ? { reason: String(event.reason).slice(0, 4000) } : {}),
      observations,
      ...(event.usage ? { usage: event.usage } : {}),
      timestamp: makeTimestamp(),
    });

    const deliveryCtx = adapter.createDeliveryContext({ signal: event.signal ?? null });
    const { decision, outcomes } = await evaluateAndDeliver(attemptEvent, deliveryCtx);

    // Silent mode: NEVER blocks completion or spawns reviews.
    if (currentMode === 'silent') {
      return {
        accepted: true,
        refused: false,
        mode: 'silent',
        decision,
        outcomes,
      };
    }

    if (deliveryCtx.finishRefusal?.refused) {
      return {
        accepted: false,
        refused: true,
        reason: deliveryCtx.finishRefusal.reason,
        ruleIds: deliveryCtx.finishRefusal.ruleIds,
        decision,
        outcomes,
      };
    }

    if (deliveryCtx.reviewOutcome) {
      const reviewOut = deliveryCtx.reviewOutcome;
      if (reviewOut.review_result) {
        reviewRound += 1;
        const rr = reviewOut.review_result;
        const isTerminalVerdict = rr.verdict === 'pass' || rr.verdict === 'needs-fix';

        // Record structured `review_result` as an input event for deterministic replay.
        const reviewEvent = recordAndValidateEvent({
          schema_version: SCHEMA_VERSIONS.EVENT,
          session_id: sessionId,
          phase: sanitizePhase(`review-${reviewRound}`),
          role: 'review',
          turn,
          seq: nextSeq(),
          type: 'finish',
          call_id: null,
          finish_status: rr.verdict === 'cancelled'
            ? 'cancelled'
            : rr.verdict === 'timeout'
              ? 'timeout'
              : 'attempt',
          finish_kind: 'review_verdict',
          ...(isTerminalVerdict ? { verdict: rr.verdict } : {}),
          review_result: rr,
          ...(rr.error ? { reason: rr.error.slice(0, 4000) } : {}),
          ...(!isTerminalVerdict ? { incomplete_reason: `Isolated review ended with verdict "${rr.verdict}"` } : {}),
          observations: {
            elapsed_ms: elapsedMs(),
          },
          timestamp: makeTimestamp(),
        });
        engine.evaluate(reviewEvent);

        if (!reviewOut.needsRepair && rr.verdict === 'pass') {
          const acceptedEvent = recordAndValidateEvent({
            schema_version: SCHEMA_VERSIONS.EVENT,
            session_id: sessionId,
            phase,
            role,
            turn,
            seq: nextSeq(),
            type: 'finish',
            call_id: null,
            finish_status: 'accepted',
            finish_kind: finishKind,
            review_result: rr,
            observations: {
              elapsed_ms: elapsedMs(),
            },
            timestamp: makeTimestamp(),
          });
          engine.evaluate(acceptedEvent);
          return {
            accepted: true,
            refused: false,
            reviewResult: rr,
            decision,
            outcomes,
          };
        }

        // Return to builder for repair (needs-fix, failed, timeout, cancelled NEVER count as pass).
        repairRound += 1;
        phase = sanitizePhase(`repair-${repairRound}`);
        updateUiStatus(ctx);
        return {
          accepted: false,
          refused: true,
          reason: reviewOut.repairPrompt || reviewOut.failure_reason || 'Isolated review did not pass.',
          reviewResult: rr,
          enteredRepairPhase: phase,
          decision,
          outcomes,
        };
      }

      // Explicit user opt-out for extra Review calls: record failed delivery, do not trap finish.
      if (reviewOut.optOut) {
        const acceptedEvent = recordAndValidateEvent({
          schema_version: SCHEMA_VERSIONS.EVENT,
          session_id: sessionId,
          phase,
          role,
          turn,
          seq: nextSeq(),
          type: 'finish',
          call_id: null,
          finish_status: 'accepted',
          finish_kind: finishKind,
          reason: reviewOut.failure_reason,
          observations: {
            elapsed_ms: elapsedMs(),
          },
          timestamp: makeTimestamp(),
        });
        engine.evaluate(acceptedEvent);
        return {
          accepted: true,
          refused: false,
          reviewSkipped: true,
          reason: reviewOut.failure_reason,
          reviewResult: null,
          decision,
          outcomes,
        };
      }

      // Review could not launch (e.g. budget exhausted, recursive guard, no runner).
      return {
        accepted: false,
        refused: true,
        reason: reviewOut.failure_reason ?? 'Isolated review failed to launch.',
        reviewResult: null,
        reviewBlocked: true,
        decision,
        outcomes,
      };
    }

    if (deliveryCtx.turnTailMessages.length > 0) {
      pendingTurnTailMessages.push(...deliveryCtx.turnTailMessages);
    }

    const acceptedEvent = recordAndValidateEvent({
      schema_version: SCHEMA_VERSIONS.EVENT,
      session_id: sessionId,
      phase,
      role,
      turn,
      seq: nextSeq(),
      type: 'finish',
      call_id: null,
      finish_status: 'accepted',
      finish_kind: finishKind,
      observations: {
        elapsed_ms: elapsedMs(),
      },
      timestamp: makeTimestamp(),
    });
    engine.evaluate(acceptedEvent);
    return {
      accepted: true,
      refused: false,
      decision,
      outcomes,
    };
  }

  /**
   * Pi `agent_before_settle` hook: translates an agent settle into a finish attempt.
   */
  async function onAgentBeforeSettle(event = {}, ctx = {}) {
    const currentMode = adapter.getMode();
    if (currentMode === 'off') return undefined;

    const finishKind = role === 'chat' ? 'reply' : 'stop';
    const result = await onFinishAttempt({ finish_kind: finishKind }, ctx);
    if (currentMode === 'silent' || result.accepted) return undefined;

    const entries = Array.isArray(event.entries) ? event.entries : [];
    return {
      entries: [
        ...entries,
        {
          type: 'custom_message',
          customType: 'modulator-finish-refusal',
          content: result.reason,
          display: false,
        },
      ],
      continue: true,
    };
  }

  /**
   * Observe session cancellation or timeout distinctly from an accepted finish.
   * Aborts any in-flight isolated review so its worktree is immediately cleaned up.
   */
  async function onCancelOrTimeout({
    kind = 'cancelled',
    reason = null,
    missingObservations = [],
    incompleteReason = null,
  } = {}) {
    const currentMode = adapter.getMode();
    const finishStatus = kind === 'timeout' ? 'timeout' : 'cancelled';
    const abortErr = new Error(reason ?? `Session ${finishStatus}`);
    adapter.abortInFlightReviews(sessionId, abortErr);

    if (currentMode === 'off') {
      openCalls.clear();
      return { event: null, mode: 'off' };
    }

    const unclosed = [...openCalls.keys()];
    openCalls.clear();

    const missing = [...missingObservations];
    if (unclosed.length > 0) {
      missing.push(`unclosed_tool_calls:${unclosed.join(',')}`);
    }

    const ev = recordAndValidateEvent({
      schema_version: SCHEMA_VERSIONS.EVENT,
      session_id: sessionId,
      phase,
      role,
      turn,
      seq: nextSeq(),
      type: 'finish',
      call_id: null,
      finish_status: finishStatus,
      finish_kind: 'stop',
      reason: String(reason ?? `Session ended by ${finishStatus}`).slice(0, 4000),
      incomplete_reason: String(
        incompleteReason ??
          (unclosed.length > 0
            ? `Session ${finishStatus} with ${unclosed.length} unclosed tool call(s)`
            : `Session ${finishStatus} before completion`),
      ).slice(0, 500),
      observations: {
        elapsed_ms: elapsedMs(),
        ...(maxElapsedMs > 0 ? { budget_elapsed_share: Number((elapsedMs() / maxElapsedMs).toFixed(6)) } : {}),
        ...(missing.length > 0 ? { missing_observations: [...new Set(missing)] } : {}),
      },
      timestamp: makeTimestamp(),
    });

    const decision = engine.evaluate(ev);
    return { event: ev, decision, unclosedCalls: unclosed };
  }

  /**
   * Attach all lifecycle hooks and the `/modulator` command onto a Pi `ExtensionAPI` object.
   */
  function attachToPi(pi) {
    pi.on('session_start', (event, ctx) => onSessionStart(event, ctx));
    pi.on('model_select', (event, ctx) => onModelSelect(event, ctx));
    pi.on('input', (event, ctx) => onInput(event, ctx));
    pi.on('before_agent_start', (event) => onBeforeAgentStart(event));
    pi.on('turn_start', (event) => onTurnStart(event));
    pi.on('turn_end', (event) => onTurnEnd(event));
    pi.on('tool_call', (event) => onToolCall(event));
    pi.on('tool_result', (event) => onToolResult(event));
    pi.on('agent_before_settle', (event, ctx) => onAgentBeforeSettle(event, ctx));
    pi.on('session_cancel', (event) =>
      onCancelOrTimeout({ kind: 'cancelled', reason: event?.reason ?? 'Session cancelled' }),
    );
    pi.on('session_timeout', (event) =>
      onCancelOrTimeout({ kind: 'timeout', reason: event?.reason ?? 'Session timed out' }),
    );

    if (typeof pi.registerCommand === 'function') {
      pi.registerCommand('modulator', {
        description:
          'Control Pi Modulator v2: /modulator [status|off|silent|active|chat|build|review|review-off|review-on]',
        handler: async (args, ctx) => {
          await handleCommand(args, ctx);
        },
      });
    }
  }

  return {
    attachToPi,
    onSessionStart,
    onModelSelect,
    onInput,
    onBeforeAgentStart,
    onTurnStart,
    onTurnEnd,
    onToolCall,
    onToolResult,
    onFinishAttempt,
    onAgentBeforeSettle,
    onCancelOrTimeout,
    handleCommand,
    getState() {
      return {
        sessionId,
        cwd: sessionCwd,
        role,
        phase,
        model,
        turn,
        seq,
        mode: adapter.getMode(),
        allowReviewCalls: adapter.getAllowReviewCalls(),
        statusLine: formatStatusLine(),
        openCalls: [...openCalls.keys()],
        promptPrefixSha256: adapter.getPromptPrefixSha256(sessionId),
      };
    },
    getEmittedEvents() {
      return structuredClone(emittedEvents);
    },
  };
}
