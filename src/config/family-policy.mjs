// Automatic per-family runtime policy resolution.
// Lets Modulator enable proven model-specific optimizations and per-workload reasoning
// controls automatically for the model families where they cleared paired validation,
// without forcing them onto families where they do not help or regress, and with zero
// user configuration.
import { modelFamily } from './model-family.mjs';

export const THINKING_LEVELS = Object.freeze(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
export const WORKLOADS = Object.freeze(['build', 'review', 'witness', 'second_look', 'repair']);

/**
 * Behavioral trait profiles keyed by normalized model family.
 * Interventions condition their timing, gate strictness, focus cap, and wording on these
 * reusable behavioral traits rather than hardcoding vendor/model names inside rules or gates.
 */
export const DEFAULT_BEHAVIORAL_PROFILES = Object.freeze({
  Meta: Object.freeze({
    feedbackStance: 'skeptical',
    buildTempo: 'sprinter',
    verifierBias: 'overconfident_oracle',
    directiveStyle: 'explicit_enumerated',
  }),
  DeepSeek: Object.freeze({
    feedbackStance: 'deferential',
    buildTempo: 'marathoner',
    verifierBias: 'slow_explorer',
    directiveStyle: 'structured_ledger',
  }),
  Hy: Object.freeze({
    feedbackStance: 'skeptical',
    buildTempo: 'heavy_marathoner',
    verifierBias: 'slow_explorer',
    directiveStyle: 'formal_algorithmic',
  }),
  Mistral: Object.freeze({
    feedbackStance: 'deferential',
    buildTempo: 'sprinter',
    verifierBias: 'overconfident_oracle',
    directiveStyle: 'structured_ledger',
  }),
  GLM: Object.freeze({
    feedbackStance: 'balanced',
    buildTempo: 'marathoner',
    verifierBias: 'overconfident_oracle',
    directiveStyle: 'explicit_enumerated',
  }),
  Kimi: Object.freeze({
    feedbackStance: 'balanced',
    buildTempo: 'marathoner',
    verifierBias: 'balanced',
    directiveStyle: 'concise',
  }),
});

export const FALLBACK_BEHAVIORAL_PROFILE = Object.freeze({
  feedbackStance: 'balanced',
  buildTempo: 'marathoner',
  verifierBias: 'balanced',
  directiveStyle: 'concise',
});

export function resolveBehavioralProfile(model) {
  const family = modelFamily(model);
  const traits = (family && DEFAULT_BEHAVIORAL_PROFILES[family]) || FALLBACK_BEHAVIORAL_PROFILE;
  return {
    model: typeof model === 'string' && model.trim() ? model.trim() : null,
    family,
    traits,
  };
}

const EMBER_1_1 = /(?:^|\/)muse-ember-1\.1(?::free)?$/i;

export const META_UV_EXPLICIT_POLICY_TELL =
  'Read the local check policy before using uv run. Use --locked to reject a stale lock before execution. Use --frozen only when a reproduction must run against the archived lock. Omit both switches when a refresh is explicitly required. Keep other tracked files unchanged.';

/**
 * Validated per-family runtime policies.
 * Entries are added here only after clearing paired build validation for that family.
 * Each policy entry has:
 *   {
 *     id: string,
 *     families: string[],          // modelFamily() names, e.g. ['Hy', 'DeepSeek']
 *     setting: string,             // runtime capability key, e.g. 'review_diff_walkthrough'
 *     value: unknown,              // value applied when active
 *     summary: string,
 *     evidence: string,            // PR / trial reference
 *   }
 */
export const DEFAULT_FAMILY_POLICIES = Object.freeze([
  {
    id: 'meta-uv-explicit-policy',
    families: ['Meta'],
    setting: 'uv_explicit_policy',
    value: true,
    summary: 'Use explicit --locked / --frozen / refresh exception wording for the bundled uv python-env reminder.',
    evidence: 'stack-replications.md (Ember 14/24 -> 24/24, +41.7 pp, -51% cost/pass) & uv-environment/host/README.md (Pi 23/32 -> 32/32, -31% cost/pass; Flash held at shipped)',
  },
  {
    id: 'stuck-repair-tabu-ledger',
    families: ['Mistral', 'DeepSeek'],
    setting: 'stuck_repair_tabu_ledger',
    value: true,
    summary: 'Inject a compact $0-LLM Tabu attempt ledger via user_steer on test-regression oscillation or >=3 failed edit-verify cycles.',
    evidence: 'M45v2 28-job live Pi build sweep (Mistral 4/5 vs 2/5, -66.1% $/pass, -32.1% spend, 0 TO; DeepSeek 3/5 vs 2/5, -33.5% $/pass; 5/6 vs 2/6 on triggered pairs)',
  },
  {
    id: 'hoare-shared-mutable-export-guard',
    families: ['Mistral', 'DeepSeek'],
    setting: 'hoare_shared_mutable_guard',
    value: true,
    summary: 'Inject a $0-LLM post-edit representation-exposure slice when an edit mutates an imported shared default object/array literal or shallow copy across calls.',
    evidence: 'PR #637 Study 2 (DeepSeek 8/10 -> 10/10, -16.6% $/pass; Mistral 4/10 -> 10/10, +6/0, -49.0% $/pass; 20/20 = 100% combined with 0 shared-state leaks)',
  },
  {
    id: 'gray-async-toctou-guard',
    families: ['Mistral', 'DeepSeek'],
    setting: 'gray_async_toctou_guard',
    value: true,
    summary: 'Inject a $0-LLM post-edit async TOCTOU / lost-update slice with untouched workspace atomic CAS and per-key lock signatures when an edit introduces unlocked Read/Check -> await -> Stale-Write.',
    evidence: 'PR #740 Study 2 (Mistral 4/10 -> 10/10, +6/0, -42.3% $/pass; DeepSeek 9/10 -> 10/10, -9.3% $/pass; 20/20 = 100% combined with 0 Promise.all TOCTOU races and 0 false positives on CAS/lock patches)',
  },
  {
    id: 'meta-strip-strict-tool-mode',
    families: ['Meta'],
    modelPattern: /muse-ember/i,
    setting: 'strip_strict_tool_mode',
    value: true,
    summary: 'Strip strict tool-schema mode on Muse Ember provider requests to prevent Meta strict-mode decoding truncation before `<`.',
    evidence: 'Live OpenRouter Meta muse-ember-1.1 probe (4/4 truncated or garbled with strict:true vs 4/4 intact with strict:false)',
  },
  {
    id: 'ember-review-option-probe',
    families: ['Meta'],
    modelPattern: EMBER_1_1,
    setting: 'review_option_probe',
    value: true,
    summary: 'When the user enables the Pi review shell, check a requested guarantee with a non-default option.',
    evidence: 'Ember 1.1 reported a repeated-operation failure on 1/3 affected changes with the shell and 0/3 read-only. Both healthy changes passed in both arms.',
  },
]);

/**
 * Validated per-family, per-workload reasoning policies.
 * Each entry constrains or sets the thinking level for matching `(family, workload)` pairs:
 *   - `modelPattern`: restricts the policy to matching model names and takes precedence over family defaults
 *   - `min`: raises an inherited thinking level below `min` up to `min` (safety floor)
 *   - `max`: lowers an inherited thinking level above `max` down to `max` (latency/cost ceiling)
 *   - `target`: sets an explicit thinking level when no user override was given
 */
export const DEFAULT_WORKLOAD_THINKING_POLICIES = Object.freeze([
  {
    id: 'deepseek-flash-review',
    families: ['DeepSeek'],
    modelPattern: /(?:^|\/)deepseek-(?:flash|v4\.1-flash(?:-1214)?)$/i,
    workloads: ['review'],
    target: 'low',
    summary: 'Use low reasoning for DeepSeek Flash reviews, including follow-ups.',
    evidence: 'PR #448 (18/18 at low vs 2/18 at none). On the same patch, direct Flash finished in 452s at low and 641s at high. Each review surfaced three reproducible issues, with one in common.',
  },
  {
    id: 'ember-1.1-review',
    families: ['Meta'],
    modelPattern: EMBER_1_1,
    workloads: ['review'],
    target: 'high',
    summary: 'Use high reasoning for Muse Ember 1.1 reviews.',
    evidence: 'Ember 1.1 finished 12/12 reviewed builds at high. On a matched patch, high caught a reproduced audit-budget error that low missed.',
  },
  {
    id: 'hy4.1-flash-review',
    families: ['Hy'],
    modelPattern: /(?:^|\/)hy4\.1-flash$/i,
    workloads: ['review'],
    target: 'low',
    summary: 'Use low reasoning for HY4.1 Flash reviews independently of the build floor.',
    evidence: 'PR #448 (18/18 at low vs 3/18 at none). On a matched patch, low found a quadratic scan that high approved.',
  },
  {
    id: 'deepseek-review-min-low',
    families: ['DeepSeek'],
    workloads: ['review', 'second_look'],
    min: 'low',
    summary: 'Keep DeepSeek isolated review and second-look reasoning at least low.',
    evidence: 'PR #445 (12/12 at low vs 1/12 at none) & PR #448 (18/18 at low vs 2/18 at none)',
  },
  {
    id: 'deepseek-build-min-low',
    families: ['DeepSeek'],
    workloads: ['build'],
    min: 'low',
    summary: 'Keep DeepSeek build reasoning at least low to avoid no-thinking turn churn and pass-rate drops.',
    evidence: 'M39 6-repo Pi build curve on deepseek-v4.1-flash-1214 (low 4/6, $0.0691/pass, 33.7 turns vs off 3/6, $0.1169/pass, 110.0 turns; high 4/6, $0.0847/pass)',
  },
  {
    id: 'hy-review-min-low',
    families: ['Hy'],
    workloads: ['review', 'second_look'],
    min: 'low',
    summary: 'Keep Hy isolated review and second-look reasoning at least low.',
    evidence: 'PR #445 (11/12 at low vs 5/12 at none) & PR #448 (18/18 at low vs 3/18 at none)',
  },
  {
    id: 'hy-build-min-high',
    families: ['Hy'],
    workloads: ['build'],
    min: 'high',
    summary: 'Keep Hy build reasoning at least high so default medium/low settings do not clamp into low.',
    evidence: 'M36 6-repo Pi build curve on hy4.1-flash (high 4/6 & 76/78 checks vs low 1/6 & 69/78, off 2/6 & 70/78)',
  },
  {
    id: 'mistral-build-max-low',
    families: ['Mistral'],
    workloads: ['build'],
    max: 'low',
    summary: 'Keep Mistral build reasoning at most low to avoid high-reasoning check regressions, timeouts, and spend bloat.',
    evidence: 'M40 6-repo Pi build curve on mistral-5-nano (low 4/6, 72/78 checks, 0 TO, $0.1741/pass, 15.3m vs high 4/6, 57/78 checks, 1 TO, $0.2115/pass, 18.6m)',
  },
]);

function normalizeThinkingLevel(raw) {
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().toLowerCase();
  return THINKING_LEVELS.includes(normalized) ? normalized : null;
}

function applyThinkingBounds(current, policy) {
  const target = normalizeThinkingLevel(policy.target);
  if (target) return target;
  if (!current) return null;
  let idx = THINKING_LEVELS.indexOf(current);
  if (idx === -1) return current;
  const min = normalizeThinkingLevel(policy.min);
  const max = normalizeThinkingLevel(policy.max);
  if (min) idx = Math.max(idx, THINKING_LEVELS.indexOf(min));
  if (max) idx = Math.min(idx, THINKING_LEVELS.indexOf(max));
  return THINKING_LEVELS[idx];
}

// A model-specific rule replaces the family default for that workload only.
// Use the same selection for execution and `modulator explain`.
function workloadPolicies(model, family, workload, registry) {
  const matching = (registry ?? []).filter(policy =>
    Array.isArray(policy?.families) && policy.families.includes(family) &&
    Array.isArray(policy.workloads) && policy.workloads.includes(workload));
  const specific = matching.filter(policy => policy.modelPattern?.test(model.trim()));
  return specific.length ? specific : matching.filter(policy => !policy.modelPattern);
}

/**
 * Resolve the effective thinking level for a `(model, workload)` pair.
 * Precedence:
 *   1. `explicitThinking` (e.g. `:low` suffix on `--modulator-review-model`)
 *   2. Model-specific workload policy, falling back to the family policy
 */
export function resolveWorkloadThinking(
  model,
  workload,
  currentThinking = null,
  { explicitThinking = null, registry = DEFAULT_WORKLOAD_THINKING_POLICIES } = {},
) {
  const family = modelFamily(model);
  const normalizedCurrent = normalizeThinkingLevel(currentThinking);
  const normalizedExplicit = normalizeThinkingLevel(explicitThinking);

  if (!WORKLOADS.includes(workload)) {
    return {
      thinking: normalizedExplicit ?? normalizedCurrent ?? currentThinking ?? null,
      changed: false,
      source: normalizedExplicit ? 'explicit' : 'inherited',
      workload,
      family,
      policyId: null,
      summary: null,
      evidence: null,
    };
  }

  if (normalizedExplicit) {
    return {
      thinking: normalizedExplicit,
      changed: Boolean(normalizedCurrent && normalizedExplicit !== normalizedCurrent),
      source: 'explicit',
      workload,
      family,
      policyId: null,
      summary: null,
      evidence: null,
    };
  }

  if (!family) {
    return {
      thinking: normalizedCurrent ?? currentThinking ?? null,
      changed: false,
      source: 'inherited',
      workload,
      family,
      policyId: null,
      summary: null,
      evidence: null,
    };
  }

  let effective = normalizedCurrent;
  let appliedPolicy = null;
  for (const policy of workloadPolicies(model, family, workload, registry)) {
    const next = applyThinkingBounds(effective, policy);
    if (next !== effective) {
      effective = next;
      appliedPolicy = policy;
    }
  }

  const finalThinking = effective ?? currentThinking ?? null;
  return {
    thinking: finalThinking,
    changed: Boolean(appliedPolicy && finalThinking !== normalizedCurrent),
    source: appliedPolicy ? `family:${family}` : 'inherited',
    workload,
    family,
    policyId: appliedPolicy?.id ?? null,
    summary: appliedPolicy?.summary ?? null,
    evidence: appliedPolicy?.evidence ?? null,
  };
}

function describeWorkloadPolicies(model, family, thinkingRegistry) {
  const entries = [];
  if (!family) return entries;
  for (const workload of WORKLOADS) {
    for (const policy of workloadPolicies(model, family, workload, thinkingRegistry)) {
      const parts = [
        policy.target ? `target=${policy.target}` : null,
        policy.min ? `min=${policy.min}` : null,
        policy.max ? `max=${policy.max}` : null,
      ].filter(Boolean);
      entries.push({
        id: policy.id,
        workload,
        rule: parts.join(','),
        source: `family:${family}`,
        summary: policy.summary,
        evidence: policy.evidence,
      });
    }
  }
  return entries;
}

/** Resolve automatic model-family runtime policies for `model`. */
export function resolveFamilyPolicy(
  model,
  { registry = DEFAULT_FAMILY_POLICIES, thinkingRegistry = DEFAULT_WORKLOAD_THINKING_POLICIES } = {},
) {
  const family = modelFamily(model);
  const settings = {};
  const active = [];

  for (const policy of registry) {
    if (!policy || typeof policy.setting !== 'string' || !family) continue;
    if (!Array.isArray(policy.families) || !policy.families.includes(family)) continue;
    if (policy.modelPattern && !policy.modelPattern.test(String(model ?? ''))) continue;
    settings[policy.setting] = policy.value;
    active.push({
      id: policy.id,
      setting: policy.setting,
      value: policy.value,
      source: `family:${family}`,
      summary: policy.summary,
      evidence: policy.evidence,
    });
  }

  return {
    model: typeof model === 'string' && model.trim() ? model.trim() : null,
    family,
    settings,
    active,
    workload_thinking: describeWorkloadPolicies(model, family, thinkingRegistry),
  };
}

function stripStrictFromToolList(tools) {
  if (!Array.isArray(tools) || tools.length === 0) return { tools, changed: false };
  let changed = false;
  const next = tools.map((tool) => {
    if (!tool || typeof tool !== 'object') return tool;
    const hasTopStrict = Object.hasOwn(tool, 'strict');
    const fn = tool.function && typeof tool.function === 'object' ? tool.function : null;
    const hasFnStrict = Boolean(fn && Object.hasOwn(fn, 'strict'));
    if (!hasTopStrict && !hasFnStrict) return tool;
    changed = true;
    const copy = { ...tool };
    if (hasTopStrict) delete copy.strict;
    if (hasFnStrict) {
      const fnCopy = { ...fn };
      delete fnCopy.strict;
      copy.function = fnCopy;
    }
    return copy;
  });
  return changed ? { tools: next, changed: true } : { tools, changed: false };
}

/**
 * Return a shallow-cloned provider request payload with `strict` removed from tool
 * definitions, or the original `payload` reference unchanged when no `strict` flag is set.
 */
export function stripStrictFromProviderPayload(payload) {
  if (!payload || typeof payload !== 'object') return payload;
  let changed = false;
  let nextTools = payload.tools;
  if (Array.isArray(payload.tools)) {
    const res = stripStrictFromToolList(payload.tools);
    if (res.changed) {
      nextTools = res.tools;
      changed = true;
    }
  }
  let nextInput = payload.input;
  if (Array.isArray(payload.input)) {
    let inputChanged = false;
    const mapped = payload.input.map((item) => {
      if (!item || typeof item !== 'object' || !Array.isArray(item.additional_tools)) return item;
      const res = stripStrictFromToolList(item.additional_tools);
      if (!res.changed) return item;
      inputChanged = true;
      return { ...item, additional_tools: res.tools };
    });
    if (inputChanged) {
      nextInput = mapped;
      changed = true;
    }
  }
  if (!changed) return payload;
  return {
    ...payload,
    ...(nextTools !== payload.tools ? { tools: nextTools } : {}),
    ...(nextInput !== payload.input ? { input: nextInput } : {}),
  };
}
