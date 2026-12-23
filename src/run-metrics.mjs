// Parses `pi --mode json` JSONL event streams (or in-memory Pi session event arrays)
// into structured run metrics: turns, tool calls, tokens, cache hit share, cost,
// modulator intervention vs artifact counts, injected byte breakdowns, and
// build/review task-contract completion status.

export const INJECTED_BYTES_DEFINITION = Object.freeze({
  summary:
    'UTF-8 byte length of modulator guidance text captured in Pi JSONL events, split into startInjectedBytes and midSessionInjectedBytes.',
  startInjectedBytes:
    'Session-start custom messages recorded in JSONL (modulator-env-facts, modulator-start-text, modulator-turn0). Static systemPromptOptions.sections not emitted into Pi JSONL are not included unless explicitly logged as a start-text event.',
  midSessionInjectedBytes:
    'Mid-session messages delivered during turns: appended tool-result notes, blocked tool_call refusal messages, completion-gate refusal messages, and deduplicated modulator-settle nudges.',
  excludedFromInjectedBytes:
    'Shadow would_have_fired telemetry, zero-byte input rewrites (fold_edits/normalize_input/rewrite_input/checkpoint), and artifact records (modulator_artifact / artifact_recorded / artifact_invalid / record_artifact).',
  interventionActionsVsArtifacts:
    'acted / interventionCount counts only behavioral interventions and gates; artifactRecords / artifactRecordCount counts modulator_artifact storage events separately.',
  cacheHitShare:
    'cacheReadTokens / (inputTokens + cacheReadTokens + cacheWriteTokens), or null when total prompt tokens are 0.',
});

export function textBlocks(content) {
  if (typeof content === 'string') return content ? [content] : [];
  if (!Array.isArray(content)) return content == null ? [] : [String(content)];
  return content
    .filter(b => b && b.type === 'text')
    .map(b => String(b.text ?? ''));
}

export function isShadowAction(action) {
  return action === 'would_have_fired' || action === 'would have fired';
}

export function isArtifactAction(action, ruleId = null) {
  return (
    action === 'artifact_recorded'
    || action === 'artifact_invalid'
    || action === 'record_artifact'
    || ruleId === 'modulator_artifact'
  );
}

export function isNonNoteAction(action, ruleId = null) {
  return (
    isShadowAction(action)
    || isArtifactAction(action, ruleId)
    || action === 'fold_edits'
    || action === 'normalize_input'
    || action === 'rewrite_input'
    || action === 'checkpoint'
  );
}

export function inferBlockedRuleId(firstText) {
  if (!firstText) return null;
  if (firstText.startsWith('[safety] Refused broad recursive traversal')) {
    return 'broad_traversal_guard';
  }
  if (
    firstText.startsWith('[junior-protocol pre-edit matrix]')
    || firstText.startsWith('[junior-protocol pre-edit gate]')
  ) {
    return 'structured_junior_protocol';
  }
  return null;
}

export function computeCacheHitShare({
  inputTokens = 0,
  cacheReadTokens = 0,
  cacheWriteTokens = 0,
} = {}) {
  const input = Math.max(0, Number(inputTokens) || 0);
  const cacheRead = Math.max(0, Number(cacheReadTokens) || 0);
  const cacheWrite = Math.max(0, Number(cacheWriteTokens) || 0);
  const denom = input + cacheRead + cacheWrite;
  if (denom <= 0) return null;
  return Math.round((cacheRead / denom) * 10000) / 10000;
}

export function sumCounterMap(map) {
  if (!map || typeof map !== 'object') return 0;
  let total = 0;
  for (const val of Object.values(map)) {
    const n = Number(val);
    if (Number.isFinite(n) && n > 0) total += n;
  }
  return total;
}

/**
 * Separate modulator artifact storage records (e.g. `modulator_artifact`) from
 * behavioral intervention actions (`acted`), handling both reconciled and legacy
 * v0.1 `result.json` payloads.
 */
export function splitActedAndArtifacts(rawActed = {}, rawArtifacts = null) {
  const acted = {};
  const artifactRecords = {};

  if (rawArtifacts && typeof rawArtifacts === 'object') {
    for (const [key, val] of Object.entries(rawArtifacts)) {
      const n = Number(val);
      if (Number.isFinite(n) && n > 0) {
        artifactRecords[key] = (artifactRecords[key] ?? 0) + n;
      }
    }
  }

  if (rawActed && typeof rawActed === 'object') {
    for (const [key, val] of Object.entries(rawActed)) {
      const n = Number(val);
      if (!Number.isFinite(n) || n <= 0) continue;
      if (isArtifactAction(null, key)) {
        if (!rawArtifacts || !(key in rawArtifacts)) {
          artifactRecords[key] = (artifactRecords[key] ?? 0) + n;
        }
      } else {
        acted[key] = (acted[key] ?? 0) + n;
      }
    }
  }

  return {
    acted,
    artifactRecords,
    interventionCount: sumCounterMap(acted),
    artifactRecordCount: sumCounterMap(artifactRecords),
  };
}

/**
 * Aggregate metrics from an iterable of parsed Pi JSONL event objects.
 *
 * @param {Iterable<object>} events
 */
export function metricsFromEvents(events) {
  const m = {
    turns: 0,
    singleCallTurns: 0,
    toolCalls: 0,
    errors: 0,
    lastStopReason: null,
    lastErrorMessage: null,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    cacheHitShare: null,
    costUsd: 0,
    acted: {},
    interventionCount: 0,
    artifactRecords: {},
    artifactRecordCount: 0,
    wouldHaveFired: {},
    injectedBytes: 0,
    startInjectedBytes: 0,
    midSessionInjectedBytes: 0,
    injectedMessages: 0,
    startMessages: 0,
    midSessionMessages: 0,
    reviewVerdict: null,
    reviewFindingsCount: 0,
    buildCompleted: false,
  };

  const add = (map, id) => {
    if (!id) return;
    map[id] = (map[id] ?? 0) + 1;
  };

  const recordStartBytes = text => {
    const bytes = Buffer.byteLength(String(text ?? ''), 'utf8');
    m.startInjectedBytes += bytes;
    m.injectedBytes += bytes;
    if (bytes > 0) {
      m.startMessages += 1;
      m.injectedMessages += 1;
    }
    return bytes;
  };

  const recordMidSessionBytes = text => {
    const bytes = Buffer.byteLength(String(text ?? ''), 'utf8');
    m.midSessionInjectedBytes += bytes;
    m.injectedBytes += bytes;
    if (bytes > 0) {
      m.midSessionMessages += 1;
      m.injectedMessages += 1;
    }
    return bytes;
  };

  // Deduplicate `modulator-settle` emitted as both `entry_appended` and `message_end` in the same turn.
  let seenSettleTextsInTurn = new Set();

  for (const event of events) {
    if (!event || typeof event !== 'object') continue;
    if (event.type === 'turn_end') {
      m.turns += 1;
      seenSettleTextsInTurn = new Set();
      continue;
    }
    if (event.type === 'entry_appended') {
      const entry = event.entry ?? {};
      if (entry.type === 'custom_message' && entry.customType === 'modulator-settle') {
        const text = textBlocks(entry.content).join('\n\n');
        if (!seenSettleTextsInTurn.has(text)) {
          seenSettleTextsInTurn.add(text);
          add(m.acted, 'before_settle_contract');
          recordMidSessionBytes(text);
        }
      }
      continue;
    }
    if (event.type !== 'message_end') continue;

    const msg = event.message ?? {};
    if (msg.role === 'assistant') {
      const content = Array.isArray(msg.content) ? msg.content : [];
      const calls = content.filter(b => b?.type === 'toolCall').length;
      m.toolCalls += calls;
      if (calls === 1) m.singleCallTurns += 1;
      if (typeof msg.stopReason === 'string' && msg.stopReason) {
        m.lastStopReason = msg.stopReason;
      }
      if (msg.stopReason === 'error') {
        m.errors += 1;
        if (typeof msg.errorMessage === 'string' && msg.errorMessage) {
          m.lastErrorMessage = msg.errorMessage;
        }
      }
      const u = msg.usage ?? {};
      m.inputTokens += Number(u.input ?? 0);
      m.outputTokens += Number(u.output ?? 0);
      m.cacheReadTokens += Number(u.cacheRead ?? 0);
      m.cacheWriteTokens += Number(u.cacheWrite ?? 0);
      m.costUsd += Number(u.cost?.total ?? 0);
      continue;
    }

    if (msg.role === 'custom') {
      if (msg.customType === 'modulator-env-facts') {
        const text = textBlocks(msg.content).join('\n\n');
        add(m.acted, 'env_fact_sheet');
        recordStartBytes(text);
      } else if (msg.customType === 'modulator-start-text' || msg.customType === 'modulator-turn0') {
        const text = textBlocks(msg.content).join('\n\n');
        add(m.acted, msg.customType === 'modulator-turn0' ? 'turn0_rule' : 'start_text');
        recordStartBytes(text);
      } else if (msg.customType === 'modulator-settle') {
        const text = textBlocks(msg.content).join('\n\n');
        if (!seenSettleTextsInTurn.has(text)) {
          seenSettleTextsInTurn.add(text);
          add(m.acted, 'before_settle_contract');
          recordMidSessionBytes(text);
        }
      }
      continue;
    }

    if (msg.role === 'toolResult') {
      const blocks = textBlocks(msg.content);
      const firstText = blocks[0] ?? '';
      const appendedNotes = blocks.slice(1);
      const toolName = String(msg.toolName ?? 'tool');
      const isError = Boolean(msg.isError);
      const details = msg.details ?? {};
      const modEvents = details.modulator;

      if (Array.isArray(modEvents) && modEvents.length > 0) {
        const noteQueue = [...appendedNotes];
        const isCompletionRefusalTool =
          (toolName === 'modulator_complete_build' || toolName === 'modulator_complete_review')
          && isError;

        const created = [];
        for (const e of modEvents) {
          const id = e?.ruleId ?? e?.id;
          if (!id) continue;
          const ruleId = String(id);
          const action = String(e.action ?? 'nudge');
          const shadow = isShadowAction(action);
          const artifact = isArtifactAction(action, ruleId);

          if (shadow) {
            add(m.wouldHaveFired, ruleId);
          } else if (artifact) {
            add(m.artifactRecords, ruleId);
          } else {
            add(m.acted, ruleId);
          }

          let text = '';
          if (!shadow && !artifact) {
            if (action === 'refuse_completion' || isCompletionRefusalTool) {
              text = blocks.join('\n\n');
            } else if (!isNonNoteAction(action, ruleId) && noteQueue.length > 0) {
              text = noteQueue.shift();
            }
          }
          created.push({ ruleId, action, shadow, artifact, text });
        }

        if (noteQueue.length > 0) {
          const target = [...created].reverse().find(item => !item.shadow && !item.artifact);
          if (target) {
            const extra = noteQueue.join('\n\n');
            target.text = target.text ? `${target.text}\n\n${extra}` : extra;
          }
        }

        for (const item of created) {
          if (!item.shadow && !item.artifact && item.text) {
            recordMidSessionBytes(item.text);
          }
        }
      } else if (isError) {
        // Blocked `tool_call` hooks short-circuit before `tool_result` hooks run,
        // so classify known modulator block prefixes from the error text.
        const blockedId = inferBlockedRuleId(firstText);
        if (blockedId) {
          add(m.acted, blockedId);
          recordMidSessionBytes(firstText);
        }
      }

      if (toolName === 'modulator_complete_build' && !isError && details.ok === true) {
        m.buildCompleted = true;
      }
      if (toolName === 'modulator_complete_review' && !isError && details.ok === true) {
        if (typeof details.verdict === 'string' && details.verdict) {
          m.reviewVerdict = details.verdict;
        }
        if (Array.isArray(details.findings)) {
          m.reviewFindingsCount = details.findings.length;
        }
      }
    }
  }

  m.costUsd = Math.round(m.costUsd * 1e6) / 1e6;
  m.cacheHitShare = computeCacheHitShare(m);
  m.interventionCount = sumCounterMap(m.acted);
  m.artifactRecordCount = sumCounterMap(m.artifactRecords);
  return m;
}

/**
 * Parse the full stdout JSONL produced by `pi --mode json` and return run metrics.
 *
 * @param {string} jsonl
 */
export function metricsFromJsonl(jsonl) {
  const events = [];
  for (const line of String(jsonl ?? '').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      events.push(JSON.parse(trimmed));
    } catch {
      // Ignore partial or non-JSON diagnostic lines.
    }
  }
  return metricsFromEvents(events);
}
