// Activity and degenerate-loop watchdog for in-process and spawned Modulator subsessions
// (isolated review, second look, witness search, and spec-verifier probe authoring).
// Replaces arbitrary fixed wall-clock ceilings with liveness monitoring: slow providers,
// deep marathoner reasoning, and large test suites continue running as long as they emit
// events, while genuinely silent hangs, repeated identical tool failures, empty-reply
// loops, and fatal auth/quota refusals terminate cleanly.

import { writeFileSync } from 'node:fs';
import { isPathOutsideCheckout } from './observations.mjs';

export const SUBSESSION_WATCHDOG_LIMITS = Object.freeze({
  /** Minutes with zero subsession events (tokens, tool updates, or retries) before declaring a stall. */
  silentMin: 15,
  /** Identical tool calls (same tool + arguments) failing consecutively. */
  sameFailedCall: 15,
  /** Assistant replies in a row that errored or contained neither text nor a tool call. */
  emptyReplies: 12,
  /** Consecutive provider auth or balance refusals. */
  refusedReplies: 3,
});

export const HEARTBEAT_THROTTLE_MS = 5_000;

const REFUSED_RE =
  /\b40[123]\b|unauthorized|forbidden|payment required|invalid.{0,10}api.?key|insufficient.{0,20}(balance|credit|quota|funds)|(balance|credits?|quota).{0,20}(exhausted|exceeded|too low)/i;

const ACTIVITY_EVENT_TYPES = new Set([
  'turn_start',
  'turn_end',
  'message_start',
  'message_update',
  'message_end',
  'tool_execution_start',
  'tool_execution_update',
  'tool_execution_end',
  'auto_retry_start',
  'auto_retry_end',
]);

/**
 * Pure state machine tracking subsession liveness and degenerate loops.
 */
export function createSubsessionWatchdog({ limits = SUBSESSION_WATCHDOG_LIMITS } = {}) {
  const effective = { ...SUBSESSION_WATCHDOG_LIMITS, ...limits };
  let emptyReplies = 0;
  let lastReplyFailed = false;
  let refusedReplies = 0;
  let failedCall = null;
  let failedCalls = 0;
  const calls = new Map();
  const running = new Set();

  function observeAssistantReply(message) {
    const failed = message?.stopReason === 'error';
    lastReplyFailed = failed;
    const blocks = Array.isArray(message?.content) ? message.content : [];
    for (const block of blocks) {
      if (block?.type === 'toolCall') {
        calls.set(block.id, JSON.stringify([block.name, block.arguments]));
      }
    }
    const errText = String(message?.errorMessage ?? '');
    refusedReplies = failed && REFUSED_RE.test(errText) ? refusedReplies + 1 : 0;
    if (refusedReplies >= effective.refusedReplies) {
      return {
        reason: 'fatal_provider_error',
        detail: `The provider refused ${refusedReplies} subsession requests in a row: ${errText}`.trim(),
      };
    }
    const empty = !blocks.some(
      (block) => block?.type === 'toolCall' || (block?.type === 'text' && block.text?.trim()),
    );
    emptyReplies = failed || empty ? emptyReplies + 1 : 0;
    if (emptyReplies >= effective.emptyReplies) {
      return {
        reason: 'degenerate_loop',
        detail: `${emptyReplies} subsession replies in a row failed or were empty`,
      };
    }
    return null;
  }

  function observeToolResult(message) {
    const callKey = calls.get(message?.toolCallId) ?? message?.toolCallId;
    calls.delete(message?.toolCallId);
    const isError = Boolean(message?.isError);
    failedCalls = !isError ? 0 : callKey === failedCall ? failedCalls + 1 : 1;
    failedCall = isError ? callKey : null;
    if (failedCalls >= effective.sameFailedCall) {
      return {
        reason: 'degenerate_loop',
        detail: `The same ${message?.toolName ?? 'tool'} call failed ${failedCalls} times in a row`,
      };
    }
    return null;
  }

  return {
    /**
     * Process a Pi session event. Returns `{ active: boolean, verdict: { reason, detail } | null }`.
     */
    observe(event) {
      if (!event || typeof event !== 'object') return { active: false, verdict: null };
      const active = ACTIVITY_EVENT_TYPES.has(event.type);
      if (event.type === 'auto_retry_start' && lastReplyFailed) {
        emptyReplies = Math.max(0, emptyReplies - 1);
        lastReplyFailed = false;
      }
      if (event.type === 'tool_execution_start' && event.toolCallId) {
        running.add(event.toolCallId);
      } else if (event.type === 'tool_execution_end' && event.toolCallId) {
        running.delete(event.toolCallId);
      }
      if (event.type !== 'message_end') return { active, verdict: null };
      if (event.message?.role === 'assistant') {
        return { active: true, verdict: observeAssistantReply(event.message) };
      }
      if (event.message?.role === 'toolResult') {
        return { active: true, verdict: observeToolResult(event.message) };
      }
      return { active: true, verdict: null };
    },

    idle(idleMs) {
      const limitMs = effective.silentMin * 60_000;
      if (!(limitMs > 0) || idleMs < limitMs) return null;
      return {
        reason: 'stalled_no_activity',
        detail: `No subsession activity for ${effective.silentMin} minutes while ${running.size ? 'a tool ran' : 'waiting for the model'}`,
        toolRunning: running.size > 0,
      };
    },
  };
}

/**
 * Attach an active liveness timer and optional outside-checkout heartbeat file to a subsession.
 */
export function startSubsessionWatchdog({
  signal = null,
  limits = SUBSESSION_WATCHDOG_LIMITS,
  pollIntervalMs = 5_000,
  heartbeatPath = null,
  cwd = null,
  throttleMs = HEARTBEAT_THROTTLE_MS,
  now = () => performance.now(),
} = {}) {
  const safeHeartbeatPath =
    typeof heartbeatPath === 'string' &&
    heartbeatPath.trim() &&
    (!cwd || isPathOutsideCheckout(heartbeatPath, cwd))
      ? heartbeatPath.trim()
      : null;

  const watchdog = createSubsessionWatchdog({ limits });
  const controller = new AbortController();
  let watchdogVerdict = null;
  let receivedSinceTick = false;
  let idleMs = 0;
  let lastTick = now();
  let lastHeartbeatAt = -Infinity;

  function writeHeartbeat(force = false) {
    if (!safeHeartbeatPath) return;
    const t = now();
    if (!force && t - lastHeartbeatAt < throttleMs) return;
    lastHeartbeatAt = t;
    try {
      writeFileSync(safeHeartbeatPath, `${Date.now()}\n`, { mode: 0o600 });
    } catch {
      // Heartbeat emission is best-effort and must never disrupt a subsession.
    }
  }

  function triggerWatchdog(verdict) {
    if (!verdict || watchdogVerdict || controller.signal.aborted) return;
    watchdogVerdict = verdict;
    const err = new Error(`${verdict.reason}: ${verdict.detail}`);
    err.code = verdict.reason === 'stalled_no_activity' ? 'SUBSESSION_STALLED' : 'SUBSESSION_STOPPED';
    controller.abort(err);
  }

  const onParentAbort = () => {
    if (!controller.signal.aborted) {
      controller.abort(signal?.reason ?? new Error('Subsession cancelled'));
    }
  };
  if (signal) {
    if (signal.aborted) onParentAbort();
    else signal.addEventListener('abort', onParentAbort, { once: true });
  }

  writeHeartbeat(true);

  const timer = pollIntervalMs > 0
    ? setInterval(() => {
        if (controller.signal.aborted) return;
        const current = now();
        // Bound each tick increment so host sleep/suspend does not count as model silence.
        const step = Math.max(0, Math.min(current - lastTick, 2 * pollIntervalMs));
        lastTick = current;
        idleMs = receivedSinceTick ? 0 : idleMs + step;
        receivedSinceTick = false;
        const verdict = watchdog.idle(idleMs);
        if (verdict) triggerWatchdog(verdict);
      }, pollIntervalMs)
    : null;
  timer?.unref?.();

  return {
    signal: controller.signal,
    observeEvent(event) {
      const { active, verdict } = watchdog.observe(event);
      if (active) {
        receivedSinceTick = true;
        idleMs = 0;
        writeHeartbeat(false);
      }
      if (verdict) triggerWatchdog(verdict);
      return verdict;
    },
    abortedByWatchdog: () => watchdogVerdict,
    stop() {
      if (timer !== null) clearInterval(timer);
      if (signal) signal.removeEventListener('abort', onParentAbort);
      writeHeartbeat(true);
    },
  };
}
