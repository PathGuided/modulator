// OpenCode Modulator v2 Adapter core.
// Conforms to AdapterInterface (`getCapabilities`, `applyDecision`) and Guarantee 2 fail-closed:
// declares only empirically verified headless OpenCode capabilities (`tell`, `refuse_call`)
// and fails closed on `change_input`, `change_output`, `refuse_finish`, `isolated_review`,
// and `cancel_observation`. Never silently downgrades a refusal, transform, or review.
// Pure Node >=22.19 ESM, zero external dependencies.

import { resolve } from 'node:path';
import {
  DEFAULT_BUDGETS,
  DEFAULT_CONFLICT_RESOLUTION,
  PACK_LAYERS,
  RUN_MODE_SET,
  SCHEMA_VERSIONS,
  canonicalJson,
  checkRuleCapabilities,
  validateAdapterCapabilities,
} from '../../contracts/index.mjs';
import { sha256Prefixed } from './observations.mjs';

/**
 * Empirically verified headless capability set for OpenCode 1.18.31
 * (also checked against `@opencode-ai/plugin@1.19.6`, which adds no stop veto
 * or `tool.execute.error` hook).
 */
export const OPENCODE_VERIFIED_CAPABILITIES = Object.freeze({
  tell: true,
  change_input: false,
  change_output: false,
  refuse_call: true,
  refuse_finish: false,
  isolated_review: false,
  cancel_observation: false,
});

const UNSUPPORTED_CAPABILITY_FLAGS = Object.freeze([
  'change_input',
  'change_output',
  'refuse_finish',
  'isolated_review',
  'cancel_observation',
]);

/**
 * Build a validated `AdapterCapabilities` object for the OpenCode v2 adapter.
 * Rejects attempts to advertise unverified capabilities as `true` (Guarantee 2).
 */
export function buildOpenCodeAdapterCapabilities(overrides = {}) {
  const requestedCaps = overrides.capabilities ?? {};
  for (const flag of UNSUPPORTED_CAPABILITY_FLAGS) {
    if (requestedCaps[flag] === true) {
      throw new Error(
        `OpenCode adapter does not support capability "${flag}"; refuse to advertise an unverified capability`,
      );
    }
  }

  const caps = {
    schema_version: SCHEMA_VERSIONS.ADAPTER_CAPABILITIES,
    adapter_id: overrides.adapter_id ?? 'opencode',
    adapter_version: overrides.adapter_version ?? '2.0.0',
    display_name: overrides.display_name ?? 'OpenCode Adapter',
    capabilities: {
      ...OPENCODE_VERIFIED_CAPABILITIES,
      ...(typeof requestedCaps.tell === 'boolean' ? { tell: requestedCaps.tell } : {}),
      ...(typeof requestedCaps.refuse_call === 'boolean' ? { refuse_call: requestedCaps.refuse_call } : {}),
    },
    storage: {
      artifact_dir_outside_checkout: true,
      local_records_default: true,
      ...(overrides.storage ?? {}),
    },
    budgets: {
      start: {
        ...DEFAULT_BUDGETS.start,
        ...(overrides.budgets?.start ?? {}),
      },
      mid_session: {
        ...DEFAULT_BUDGETS.mid_session,
        ...(overrides.budgets?.mid_session ?? {}),
      },
      retries: {
        ...DEFAULT_BUDGETS.retries,
        max_finish_refusals_per_session: 0,
        max_review_passes_per_session: 0,
        max_review_depth: 0,
        ...(overrides.budgets?.retries ?? {}),
      },
      parent_task_limits: {
        ...DEFAULT_BUDGETS.parent_task_limits,
        ...(overrides.budgets?.parent_task_limits ?? {}),
      },
    },
    conflict_resolution: {
      ...DEFAULT_CONFLICT_RESOLUTION,
      ...(overrides.conflict_resolution ?? {}),
    },
  };

  const check = validateAdapterCapabilities(caps);
  if (!check.ok) {
    throw new Error(`Invalid OpenCode adapter capabilities:\n- ${check.errors.join('\n- ')}`);
  }
  return caps;
}

/**
 * Inspect one or more rule packs (raw RulePack objects or LoadedPack `{ pack }` descriptors)
 * and compute the exact sorted list of unsupported rule IDs an operator must disable (or replace)
 * to run a compatible subset on OpenCode under Guarantee 2.
 *
 * @param {Array<object>} packInputs
 * @param {object} [capabilities]
 * @returns {{
 *   disabled_rules: string[],
 *   compatible: string[],
 *   incompatible: Array<{
 *     rule_id: string,
 *     pack_id: string,
 *     pack_layer: string,
 *     required: string[],
 *     missing: string[],
 *     reason: string,
 *   }>,
 * }}
 */
export function computeOpenCodeCompatibleDisables(
  packInputs = [],
  capabilities = buildOpenCodeAdapterCapabilities(),
) {
  if (!Array.isArray(packInputs)) {
    throw new TypeError('computeOpenCodeCompatibleDisables expects an array of rule packs');
  }

  const normalizedPacks = packInputs
    .map((item) => (item && typeof item === 'object' && item.pack ? item.pack : item))
    .filter((pack) => pack && typeof pack === 'object' && Array.isArray(pack.rules));

  const layerRank = (layer) => {
    const idx = PACK_LAYERS.indexOf(layer);
    return idx === -1 ? PACK_LAYERS.length : idx;
  };
  const orderedPacks = [...normalizedPacks].sort((a, b) => {
    const diff = layerRank(a.layer) - layerRank(b.layer);
    if (diff !== 0) return diff;
    return String(a.pack_id ?? '').localeCompare(String(b.pack_id ?? ''));
  });

  const effectiveById = new Map();
  const seenByLayer = new Map();
  for (const pack of orderedPacks) {
    const layer = pack.layer ?? 'team';
    if (!seenByLayer.has(layer)) seenByLayer.set(layer, new Set());
    for (const rule of pack.rules) {
      if (rule && typeof rule.id === 'string') seenByLayer.get(layer).add(rule.id);
    }
  }
  for (const pack of orderedPacks) {
    const layer = pack.layer ?? 'team';
    const ownIds = new Set();
    for (const rule of pack.rules) {
      if (!rule || typeof rule.id !== 'string') continue;
      ownIds.add(rule.id);
      effectiveById.set(rule.id, {
        rule,
        pack_id: pack.pack_id ?? '<unknown>',
        pack_layer: pack.layer ?? rule.pack ?? 'team',
        disabled: rule.enabled === false,
      });
    }
    if (Array.isArray(pack.disabled_rules)) {
      const layerIds = seenByLayer.get(layer);
      for (const id of pack.disabled_rules) {
        if (layerIds?.has(id) && !ownIds.has(id)) continue;
        const entry = effectiveById.get(id);
        if (entry) entry.disabled = true;
      }
    }
  }

  const compatible = [];
  const incompatible = [];

  for (const [ruleId, entry] of effectiveById.entries()) {
    if (entry.disabled) continue;
    const capCheck = checkRuleCapabilities(entry.rule, capabilities);
    if (capCheck.ok) {
      compatible.push(ruleId);
    } else {
      incompatible.push({
        rule_id: ruleId,
        pack_id: entry.pack_id,
        pack_layer: entry.pack_layer,
        required: capCheck.required,
        missing: capCheck.missing,
        reason: capCheck.issues[0]?.message ?? `Unsupported capability: ${capCheck.missing.join(', ')}`,
      });
    }
  }

  compatible.sort();
  incompatible.sort((a, b) => a.rule_id.localeCompare(b.rule_id));

  return {
    disabled_rules: incompatible.map((item) => item.rule_id),
    compatible,
    incompatible,
  };
}

/**
 * Create the OpenCode Modulator v2 Adapter conforming to `assertImplementsAdapter`.
 */
export function createOpenCodeAdapter(options = {}) {
  const defaultCwd = resolve(options.cwd ?? process.cwd());
  let mode = RUN_MODE_SET.has(options.mode) ? options.mode : 'active';

  const adapterCapabilities = options.capabilities?.schema_version === SCHEMA_VERSIONS.ADAPTER_CAPABILITIES
    ? buildOpenCodeAdapterCapabilities({
        adapter_id: options.adapter_id ?? options.capabilities.adapter_id,
        adapter_version: options.adapter_version ?? options.capabilities.adapter_version,
        display_name: options.display_name ?? options.capabilities.display_name,
        capabilities: options.capabilities.capabilities,
        storage: options.storage ?? options.capabilities.storage,
        budgets: options.budgets ?? options.capabilities.budgets,
        conflict_resolution: options.conflict_resolution ?? options.capabilities.conflict_resolution,
      })
    : buildOpenCodeAdapterCapabilities({
        adapter_id: options.adapter_id,
        adapter_version: options.adapter_version,
        display_name: options.display_name,
        capabilities: options.capabilities,
        storage: options.storage,
        budgets: options.budgets,
        conflict_resolution: options.conflict_resolution,
      });

  const sessions = new Map();
  let lastEffects = null;

  function ensureSessionState(sessionId) {
    const key = sessionId || 'default';
    if (!sessions.has(key)) {
      sessions.set(key, {
        cwd: defaultCwd,
        startPrefix: '',
        startFrozen: false,
        startBytes: 0,
        startTokens: 0,
        startMessages: 0,
        promptPrefixSha256: sha256Prefixed('""'),
        pendingTells: new Map(),
        model: null,
      });
    }
    return sessions.get(key);
  }

  function queueTell(state, callId, id, message, bytes) {
    const list = state.pendingTells.get(callId) ?? [];
    list.push({ id, message, bytes });
    state.pendingTells.set(callId, list);
    return { ...id, status: 'proposed', injected_bytes: 0 };
  }

  function settleTells(sessionId, callId, reason = null) {
    const state = ensureSessionState(sessionId);
    const pending = state.pendingTells.get(callId) ?? [];
    state.pendingTells.delete(callId);
    if (reason && callId === null && pending.length > 0) {
      state.startPrefix = '';
      state.promptPrefixSha256 = sha256Prefixed('""');
    }
    return {
      messages: pending.map((item) => item.message),
      outcomes: pending.map(({ id, bytes }) =>
        reason
          ? { ...id, status: 'failed', injected_bytes: 0, failure_reason: String(reason).slice(0, 1000) }
          : { ...id, status: 'delivered', injected_bytes: bytes },
      ),
    };
  }

  function createEmptyDeliveryContext(overrides = {}) {
    return {
      systemPrefix: '',
      deferStartDelivery: false,
      block: null,
      appendedToolNotes: [],
      turnTailMessages: [],
      ...overrides,
    };
  }

  async function applyDecision(decision, event, deliveryContext = null) {
    const ctx = deliveryContext ?? createEmptyDeliveryContext();
    const actions = Array.isArray(decision?.actions) ? decision.actions : [];
    const sessionState = ensureSessionState(event?.session_id ?? decision?.session_id);

    if (event?.model) sessionState.model = event.model;

    // Silent or replay mode: strict zero-mutation guarantee.
    if (decision?.mode === 'silent' || decision?.mode === 'replay' || mode === 'silent') {
      const outcomes = actions.map((action) => ({
        record_id: action.record_id,
        rule_id: action.rule_id,
        status: 'proposed',
        injected_bytes: 0,
      }));
      lastEffects = { mode: 'silent', outcomes, ctx };
      return outcomes;
    }

    // Visible off switch: never mutate agent state.
    if (mode === 'off') {
      const outcomes = actions.map((action) => ({
        record_id: action.record_id,
        rule_id: action.rule_id,
        status: 'failed',
        injected_bytes: 0,
        failure_reason: 'Adapter is turned off',
      }));
      lastEffects = { mode: 'off', outcomes, ctx };
      return outcomes;
    }

    const outcomes = [];
    const caps = adapterCapabilities.capabilities;
    const budgets = adapterCapabilities.budgets;

    const hasToolRefusal =
      event?.type === 'tool_call' &&
      actions.some((a) => a.action_type === 'refuse' && a.target === 'call');

    const actionOrder = new Map(
      adapterCapabilities.conflict_resolution.action_precedence.map((t, i) => [t, i]),
    );
    const orderedActions = [...actions].sort(
      (a, b) => (actionOrder.get(a.action_type) ?? 99) - (actionOrder.get(b.action_type) ?? 99),
    );

    for (const action of orderedActions) {
      const id = { record_id: action.record_id, rule_id: action.rule_id };

      // ---------------- REFUSE ----------------
      if (action.action_type === 'refuse') {
        if (event?.type === 'tool_call') {
          if (!caps.refuse_call) {
            outcomes.push({
              ...id,
              status: 'failed',
              injected_bytes: 0,
              failure_reason: 'Unsupported adapter capability: refuse_call',
            });
            continue;
          }
          const reason = action.message || 'Tool call refused by modulator.';
          if (!ctx.block) {
            ctx.block = { block: true, reason, ruleIds: [action.rule_id] };
          } else {
            ctx.block.reason = `${ctx.block.reason}\n${reason}`;
            ctx.block.ruleIds = [...(ctx.block.ruleIds ?? []), action.rule_id];
          }
          outcomes.push({
            ...id,
            status: 'delivered',
            injected_bytes: Buffer.byteLength(reason, 'utf8'),
          });
          continue;
        }

        if (event?.type === 'finish') {
          outcomes.push({
            ...id,
            status: 'failed',
            injected_bytes: 0,
            failure_reason: 'Unsupported adapter capability: refuse_finish',
          });
          continue;
        }

        outcomes.push({
          ...id,
          status: 'failed',
          injected_bytes: 0,
          failure_reason: `Refuse action not supported on event type "${event?.type}"`,
        });
        continue;
      }

      // ---------------- CHANGE (fail-closed) ----------------
      if (action.action_type === 'change') {
        const missingFlag =
          action.target === 'input' || event?.type === 'tool_call' ? 'change_input' : 'change_output';
        outcomes.push({
          ...id,
          status: 'failed',
          injected_bytes: 0,
          failure_reason: `Unsupported adapter capability: ${missingFlag}`,
        });
        continue;
      }

      // ---------------- REVIEW (fail-closed) ----------------
      if (action.action_type === 'review') {
        outcomes.push({
          ...id,
          status: 'failed',
          injected_bytes: 0,
          failure_reason: 'Unsupported adapter capability: isolated_review',
        });
        continue;
      }

      // ---------------- TELL ----------------
      if (action.action_type === 'tell') {
        if (!caps.tell) {
          outcomes.push({
            ...id,
            status: 'failed',
            injected_bytes: 0,
            failure_reason: 'Unsupported adapter capability: tell',
          });
          continue;
        }

        const message = typeof action.message === 'string' ? action.message : '';
        const bytes = Buffer.byteLength(message, 'utf8');

        if (event?.type === 'start') {
          if (sessionState.startFrozen || event.turn > 0) {
            outcomes.push({
              ...id,
              status: 'failed',
              injected_bytes: 0,
              failure_reason: 'Start prompt prefix is frozen to preserve KV prompt cache',
            });
            continue;
          }
          const separator = sessionState.startMessages > 0 ? '\n\n' : '';
          const addedBytes = bytes + separator.length;
          const tokens = Math.ceil(addedBytes / 4);
          const maxBytes = budgets.start.max_bytes;
          const maxTokens = budgets.start.max_tokens ?? Infinity;
          const maxMessages = budgets.start.max_messages ?? Infinity;

          if (
            sessionState.startBytes + addedBytes > maxBytes ||
            sessionState.startTokens + tokens > maxTokens ||
            sessionState.startMessages + 1 > maxMessages
          ) {
            outcomes.push({
              ...id,
              status: 'failed',
              injected_bytes: 0,
              failure_reason: `Start prompt budget exceeded (used ${sessionState.startBytes}+${addedBytes}/${maxBytes} bytes, ${sessionState.startMessages + 1}/${maxMessages} messages)`,
            });
            continue;
          }

          sessionState.startPrefix = `${sessionState.startPrefix}${separator}${message}`;
          sessionState.startBytes += addedBytes;
          sessionState.startTokens += tokens;
          sessionState.startMessages += 1;
          sessionState.promptPrefixSha256 = sha256Prefixed(canonicalJson(sessionState.startPrefix));
          ctx.systemPrefix = sessionState.startPrefix;

          if (ctx.deferStartDelivery) {
            outcomes.push(queueTell(sessionState, null, id, message, addedBytes));
          } else {
            outcomes.push({
              ...id,
              status: 'delivered',
              injected_bytes: addedBytes,
            });
          }
          continue;
        }

        if (event?.type === 'tool_call') {
          if (hasToolRefusal || ctx.block?.block) {
            outcomes.push({
              ...id,
              status: 'failed',
              injected_bytes: 0,
              failure_reason: 'Tool call refused before execution; tell not attached to result',
            });
            continue;
          }
          outcomes.push(queueTell(sessionState, event.call_id, id, message, bytes));
          continue;
        }

        if (event?.type === 'tool_result') {
          ctx.appendedToolNotes.push(message);
          outcomes.push({
            ...id,
            status: 'delivered',
            injected_bytes: bytes,
          });
          continue;
        }

        ctx.turnTailMessages.push(message);
        outcomes.push({
          ...id,
          status: 'delivered',
          injected_bytes: bytes,
        });
        continue;
      }

      outcomes.push({
        ...id,
        status: 'failed',
        injected_bytes: 0,
        failure_reason: `Unsupported action type "${action.action_type}"`,
      });
    }

    if (event?.type === 'start') {
      sessionState.startFrozen = true;
    }

    lastEffects = { mode, outcomes, ctx };
    return outcomes;
  }

  return {
    getCapabilities() {
      return structuredClone(adapterCapabilities);
    },

    applyDecision,

    getMode() {
      return mode;
    },

    setMode(nextMode) {
      if (!RUN_MODE_SET.has(nextMode)) {
        throw new Error(`Invalid OpenCode adapter mode "${nextMode}"; expected active, silent, or off`);
      }
      mode = nextMode;
    },

    getStartPrefix(sessionId) {
      return ensureSessionState(sessionId).startPrefix;
    },

    getPromptPrefixSha256(sessionId) {
      return ensureSessionState(sessionId).promptPrefixSha256;
    },

    getCwd() {
      return defaultCwd;
    },

    settleTells,

    failPendingTells(sessionId, reason) {
      const state = ensureSessionState(sessionId);
      return [...state.pendingTells.keys()].flatMap((id) => settleTells(sessionId, id, reason).outcomes);
    },

    createDeliveryContext: createEmptyDeliveryContext,

    resetSession(sessionId, cwd = defaultCwd) {
      if (sessionId) {
        sessions.delete(sessionId);
        ensureSessionState(sessionId).cwd = resolve(cwd);
      } else {
        sessions.clear();
      }
    },

    getLastEffects() {
      return lastEffects;
    },
  };
}
