// Pure session state tracking, deterministic IDs, cost snapshots, and trace builders.
// Zero I/O, zero clock reads, zero external dependencies.

import { createHash } from 'node:crypto';
import { canonicalJson, normalizeModelId } from '../contracts/index.mjs';

const RE_VALID_ID_CHARS = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const INTERRUPTING_REASONS = new Set(['cancelled', 'timeout', 'missing_observations']);
const MAX_RECENT_EVENTS = 200;

/**
 * Produce a deterministic, schema-valid ID (<= 128 chars matching ^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$).
 */
export function boundedId(prefix, ...parts) {
  const raw = [prefix, ...parts].map((p) => String(p)).join('-');
  if (raw.length <= 128 && RE_VALID_ID_CHARS.test(raw)) {
    return raw;
  }
  const digest = createHash('sha256').update(canonicalJson([prefix, ...parts]), 'utf8').digest('hex');
  return `${prefix}-${digest}`;
}

/**
 * Pure deterministic token estimate for start-text budget enforcement (4 UTF-8 bytes per token, rounded up).
 */
export function estimateTokens(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return 0;
  return Math.ceil(bytes / 4);
}

/**
 * Initialize clean per-session state.
 */
export function createSessionState(sessionId) {
  return {
    sessionId,
    model: 'unknown-model',
    normalizedModel: 'unknown-model',
    modeOverride: null,
    taskId: null,
    parentSessionId: null,
    reviewDepth: 0,
    lastTurn: null,
    lastSeq: null,
    lastToolResultTurn: null,
    singleCallStreak: 0,
    turnCallIds: new Map(),
    openToolCalls: new Set(),
    editedPaths: new Set(),
    lastDiffSha256: null,
    lastReviewDiffSha256: null,
    recentEvents: [],
    startBudgetUsed: {
      bytes: 0,
      tokens: 0,
      messages: 0,
      consumers: [],
    },
    turnBudgets: new Map(),
    ruleState: new Map(),
    retryCounts: {
      toolRefusals: 0,
      finishRefusals: 0,
      reviewPasses: 0,
      unresolvedStateRefusals: new Map(),
    },
    cost: {
      hasUsage: false,
      hasElapsed: false,
      hasSpend: false,
      hasCache: false,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      elapsedMs: 0,
      spendUsd: 0,
      reviewSessions: 0,
      retryCount: 0,
    },
    obligations: new Map(),
    supersededRevisions: new Map(),
    observerObligations: new Map(),
    observerSupersededRevisions: new Map(),
    observerRuleState: new Map(),
    terminated: false,
    terminationReason: null,
  };
}

export function getOrCreateTurnBudget(session, turn) {
  let tb = session.turnBudgets.get(turn);
  if (!tb) {
    tb = { messages: 0, bytes: 0, consumers: [] };
    session.turnBudgets.set(turn, tb);
  }
  return tb;
}

export function getOrCreateRuleState(ruleStateMap, ruleId) {
  let rs = ruleStateMap.get(ruleId);
  if (!rs) {
    rs = {
      sessionCount: 0,
      lastSelectedTurn: null,
      lastDeliveredTurn: null,
    };
    ruleStateMap.set(ruleId, rs);
  }
  return rs;
}

function accumulateUsage(cost, usage, addElapsedDirectly) {
  if (!usage || typeof usage !== 'object') return;
  if (typeof usage.input_tokens === 'number') {
    cost.hasUsage = true;
    cost.inputTokens += usage.input_tokens;
  }
  if (typeof usage.output_tokens === 'number') {
    cost.hasUsage = true;
    cost.outputTokens += usage.output_tokens;
  }
  if (typeof usage.cache_read_tokens === 'number') {
    cost.hasCache = true;
    cost.cacheReadTokens += usage.cache_read_tokens;
  }
  if (typeof usage.cache_write_tokens === 'number') {
    cost.hasCache = true;
    cost.cacheWriteTokens += usage.cache_write_tokens;
  }
  if (typeof usage.spend_usd === 'number') {
    cost.hasSpend = true;
    cost.spendUsd += usage.spend_usd;
  }
  if (typeof usage.elapsed_ms === 'number') {
    cost.hasElapsed = true;
    if (addElapsedDirectly) {
      cost.elapsedMs += usage.elapsed_ms;
    } else {
      cost.elapsedMs = Math.max(cost.elapsedMs, usage.elapsed_ms);
    }
  }
}

/**
 * Update session state monotonically from a validated event.
 */
export function updateSessionFromEvent(session, event, { chargeReviewsAndRetries = true } = {}) {
  if (session.lastSeq !== null && event.seq <= session.lastSeq) {
    throw new Error(
      `Non-monotonic event seq for session "${session.sessionId}": got ${event.seq} after ${session.lastSeq}`,
    );
  }

  session.lastSeq = event.seq;
  session.lastTurn = event.turn;

  if (event.model) {
    session.model = event.model;
    session.normalizedModel = normalizeModelId(event.model) || event.model;
  }

  if (event.type === 'start') {
    session.taskId = event.start?.task_id ?? null;
    session.parentSessionId = event.start?.parent_session_id ?? null;
    session.reviewDepth = event.start?.review_depth ?? 0;
    if (event.start?.mode) {
      session.modeOverride = event.start.mode;
    }
  }

  if (event.type === 'tool_call') {
    let ids = session.turnCallIds.get(event.turn);
    if (!ids) {
      ids = new Set();
      session.turnCallIds.set(event.turn, ids);
    }
    if (event.call_id) {
      ids.add(event.call_id);
      session.openToolCalls.add(event.call_id);
    }
  }

  if (event.type === 'tool_result') {
    let ids = session.turnCallIds.get(event.turn);
    if (!ids) {
      ids = new Set();
      session.turnCallIds.set(event.turn, ids);
    }
    if (event.call_id) {
      ids.add(event.call_id);
      session.openToolCalls.delete(event.call_id);
    }

    const effectiveCallCount = Math.max(event.turn_call_count ?? 1, ids.size || 1);
    if (session.lastToolResultTurn !== event.turn) {
      if (effectiveCallCount === 1) {
        session.singleCallStreak += 1;
      } else {
        session.singleCallStreak = 0;
      }
      session.lastToolResultTurn = event.turn;
    } else if (effectiveCallCount >= 2) {
      session.singleCallStreak = 0;
    }

    if (['edit', 'write'].includes(event.tool) && event.is_error === false) {
      if (event.path) {
        session.editedPaths.add(event.path);
      }
      // Invalidate any stale pre-edit diff hash when the edit event omits a fresh git.diff_sha256.
      if (!event.observations?.git?.diff_sha256) {
        session.lastDiffSha256 = null;
      }
    }
  }

  if (event.observations?.git?.diff_sha256) {
    session.lastDiffSha256 = event.observations.git.diff_sha256;
  }

  if (typeof event.observations?.elapsed_ms === 'number') {
    session.cost.hasElapsed = true;
    session.cost.elapsedMs = Math.max(session.cost.elapsedMs, event.observations.elapsed_ms);
  }

  if (event.usage) {
    accumulateUsage(session.cost, event.usage, false);
  }

  if (event.review_result?.usage && chargeReviewsAndRetries) {
    const addElapsedDirectly = typeof event.observations?.elapsed_ms !== 'number';
    accumulateUsage(session.cost, event.review_result.usage, addElapsedDirectly);
  }

  session.recentEvents.push({
    type: event.type,
    phase: event.phase,
    role: event.role,
    turn: event.turn,
    seq: event.seq,
    call_id: event.call_id ?? null,
    tool: event.tool ?? null,
    path: event.path ?? null,
    command: event.command ?? null,
    is_error: event.is_error ?? null,
    exit_code: event.exit_code ?? null,
    finish_status: event.finish_status ?? null,
    finish_kind: event.finish_kind ?? null,
    verdict: event.verdict ?? null,
    diff_sha256: event.observations?.git?.diff_sha256 ?? null,
  });
  if (session.recentEvents.length > MAX_RECENT_EVENTS) {
    session.recentEvents.shift();
  }
}

/**
 * Create a read-only snapshot of session state for pure detector evaluation.
 */
export function createDetectorStateView(session, event, extra = {}) {
  return Object.freeze({
    sessionId: session.sessionId,
    phase: event.phase,
    role: event.role,
    turn: event.turn,
    seq: event.seq,
    model: session.model,
    normalizedModel: session.normalizedModel,
    singleCallStreak: session.singleCallStreak,
    editedPaths: Object.freeze([...session.editedPaths]),
    lastDiffSha256: session.lastDiffSha256,
    lastReviewDiffSha256: session.lastReviewDiffSha256,
    reviewPasses: session.retryCounts.reviewPasses,
    reviewDepth: session.reviewDepth,
    openObligations: Object.freeze([...session.obligations.keys()]),
    recentEvents: Object.freeze(session.recentEvents.map((e) => Object.freeze({ ...e }))),
    ...extra,
  });
}

/**
 * Build a schema-valid trace block from an event and any additional incomplete reasons.
 */
export function buildTraceForEvent(event, extraReasons = []) {
  const reasons = [];
  const addReason = (r) => {
    if (r && !reasons.includes(r)) reasons.push(r);
  };

  if (event.cancelled === true || event.finish_status === 'cancelled') addReason('cancelled');
  if (event.timed_out === true || event.finish_status === 'timeout') addReason('timeout');
  if (event.truncated === true) addReason('truncated_output');
  if (Array.isArray(event.observations?.missing_observations) && event.observations.missing_observations.length > 0) {
    addReason('missing_observations');
  }
  for (const r of extraReasons) {
    addReason(r);
  }
  if (event.incomplete_reason && reasons.length === 0) {
    addReason('replay_gap');
  }

  const incomplete = reasons.length > 0;
  const redacted = Boolean(event.redacted);
  const replayable = !redacted && !reasons.includes('missing_observations');

  return {
    incomplete,
    ...(incomplete ? { incomplete_reasons: reasons } : {}),
    redacted,
    replayable,
    ...(event.timestamp ? { timestamp: event.timestamp } : {}),
  };
}

/**
 * Merge additional incomplete reasons into an existing trace block cleanly.
 */
export function mergeTraceIncompleteReasons(trace, reasons) {
  const merged = Array.isArray(trace.incomplete_reasons) ? [...trace.incomplete_reasons] : [];
  for (const r of reasons) {
    if (r && !merged.includes(r)) merged.push(r);
  }
  if (merged.length > 0) {
    trace.incomplete = true;
    trace.incomplete_reasons = merged;
    if (merged.includes('missing_observations')) {
      trace.replayable = false;
    }
  }
  return trace;
}

export function hasInterruptingReason(trace) {
  if (!trace || !Array.isArray(trace.incomplete_reasons)) return false;
  return trace.incomplete_reasons.some((r) => INTERRUPTING_REASONS.has(r));
}

/**
 * Build direct cost block for a record.
 */
export function buildDirectCost(event, injectedBytes) {
  const direct = {
    injected_bytes: injectedBytes,
  };
  if (typeof event.observations?.elapsed_ms === 'number') {
    direct.elapsed_ms = event.observations.elapsed_ms;
  } else if (typeof event.usage?.elapsed_ms === 'number') {
    direct.elapsed_ms = event.usage.elapsed_ms;
  }
  return direct;
}

/**
 * Build cumulative total cost snapshot for a session, or null when no cost metrics exist yet.
 */
export function buildTotalCostSnapshot(session) {
  const c = session.cost;
  if (!c.hasUsage && !c.hasElapsed && !c.hasSpend && !c.hasCache && c.reviewSessions === 0 && c.retryCount === 0) {
    return null;
  }
  const total = {};
  if (c.hasUsage) {
    total.input_tokens = c.inputTokens;
    total.output_tokens = c.outputTokens;
  }
  if (c.hasCache) {
    total.cache_read_tokens = c.cacheReadTokens;
    total.cache_write_tokens = c.cacheWriteTokens;
    total.cache_hit_share =
      c.inputTokens > 0
        ? Number(Math.min(1, Math.max(0, c.cacheReadTokens / c.inputTokens)).toFixed(6))
        : null;
  }
  if (c.hasElapsed) {
    total.elapsed_ms = c.elapsedMs;
  }
  if (c.hasSpend) {
    total.spend_usd = Number(c.spendUsd.toFixed(8));
  }
  total.review_sessions = c.reviewSessions;
  total.retry_count = c.retryCount;
  return total;
}

/**
 * Check parent task spend and elapsed-time ceilings.
 * Returns null if within budget, or the suppression reason string if exhausted.
 */
export function checkParentTaskBudget(session, parentTaskLimits) {
  if (!parentTaskLimits || typeof parentTaskLimits !== 'object') return null;
  if (
    typeof parentTaskLimits.max_spend_usd === 'number' &&
    session.cost.hasSpend &&
    session.cost.spendUsd >= parentTaskLimits.max_spend_usd
  ) {
    return 'cost_budget_exhausted';
  }
  if (
    typeof parentTaskLimits.max_elapsed_ms === 'number' &&
    session.cost.hasElapsed &&
    session.cost.elapsedMs >= parentTaskLimits.max_elapsed_ms
  ) {
    return 'time_budget_exhausted';
  }
  return null;
}
