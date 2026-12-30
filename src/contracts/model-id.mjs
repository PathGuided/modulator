// Model ID normalization and include/exclude condition matching.
// Strips router/provider prefixes and thinking/routing suffixes so affordable-model rules
// work consistently across direct providers and routers without burdening frontier models.
import {
  BEHAVIORAL_TRAIT_KEYS,
  BEHAVIORAL_TRAIT_VALUES,
  MODEL_GROUPS,
  SCHEMA_VERSIONS,
} from './constants.mjs';

// The first match counts, so names of a host or tuning come after the names of models.
const FAMILIES = [
  ['Claude', /claude/],
  ['Gemini', /gemini|gemma/],
  ['DeepSeek', /deepseek/],
  ['Kimi', /kimi|moonshot/],
  ['GLM', /(?:^|[^a-z])(?:chat)?glm/],
  ['Qwen', /qwen|qwq/],
  ['MiniMax', /minimax/],
  ['Mistral', /mistral|ministral|mixtral|magistral|codestral|devstral/],
  ['Meta', /llama|(?:^|[^a-z])muse-/],
  ['Hy', /hunyuan|(?:^|[^a-z])hy\d/],
  ['Grok', /grok/],
  ['MiMo', /(?:^|[^a-z])mimo/],
  ['SubQ', /(?:^|[^a-z])subq-|savant-/],
  ['GPT', /(?:^|[^a-z])(?:gpt|codex|o[1-9](?![a-z\d]))/],
];

const PROVIDER_FAMILIES = Object.freeze({
  anthropic: 'Claude',
  openai: 'GPT',
  'openai-codex': 'GPT',
  google: 'Gemini',
  deepseek: 'DeepSeek',
  moonshotai: 'Kimi',
  'moonshotai-cn': 'Kimi',
  'kimi-coding': 'Kimi',
  zai: 'GLM',
  'zai-coding-cn': 'GLM',
  'qwen-token-plan': 'Qwen',
  mistral: 'Mistral',
  minimax: 'MiniMax',
  'minimax-cn': 'MiniMax',
  xai: 'Grok',
  meta: 'Meta',
  xiaomi: 'MiMo',
  subq: 'SubQ',
});

/** The default family when only the provider is known. */
export function providerFamily(provider) {
  const name = String(provider ?? '').toLowerCase();
  return Object.hasOwn(PROVIDER_FAMILIES, name) ? PROVIDER_FAMILIES[name] : null;
}

/** Return the normalized model family name (e.g. "Hy", "DeepSeek", "Meta", "Mistral"), or null. */
export function modelFamily(reference) {
  if (typeof reference !== 'string') return null;
  const trimmed = reference.trim();
  if (!trimmed) return null;
  const slash = trimmed.indexOf('/');
  const id = trimmed.slice(slash + 1).toLowerCase();
  const provider = slash > 0 ? trimmed.slice(0, slash) : '';
  return FAMILIES.find(([, pattern]) => pattern.test(id))?.[0] ?? providerFamily(provider);
}

/** Neutral 10-dimension fallback profile for unprofiled, synthetic, or frontier models. */
export const FALLBACK_BEHAVIORAL_PROFILE = Object.freeze({
  feedbackStance: 'balanced',
  buildTempo: 'balanced',
  verifierBias: 'balanced',
  directiveStyle: 'balanced',
  reasoningElasticity: 'balanced',
  fixationMode: 'balanced',
  specInterpretation: 'balanced',
  selfTestDiscipline: 'balanced',
  contextDecayProfile: 'balanced',
  toolHabitProfile: 'balanced',
});

function freezeProfile(partial) {
  return Object.freeze({ ...FALLBACK_BEHAVIORAL_PROFILE, ...partial });
}

/**
 * 10-dimension behavioral trait base profiles keyed by normalized model family.
 * Sub-family model variants refine these defaults through `DEFAULT_MODEL_BEHAVIORAL_OVERRIDES`
 * or custom `pathguided-modulator-behavioral-profile/v1` bundles.
 */
export const DEFAULT_BEHAVIORAL_PROFILES = Object.freeze({
  Meta: freezeProfile({
    feedbackStance: 'skeptical',
    buildTempo: 'sprinter',
    verifierBias: 'overconfident_oracle',
    directiveStyle: 'explicit_enumerated',
    reasoningElasticity: 'balanced',
    fixationMode: 'self_correcting',
    specInterpretation: 'literal_compartmentalizer',
    selfTestDiscipline: 'happy_path_prolific',
    contextDecayProfile: 'resilient',
    toolHabitProfile: 'serial_explorer',
  }),
  DeepSeek: freezeProfile({
    feedbackStance: 'deferential',
    buildTempo: 'marathoner',
    verifierBias: 'slow_explorer',
    directiveStyle: 'structured_ledger',
    reasoningElasticity: 'front_loaded_elastic',
    fixationMode: 'local_oscillator',
    specInterpretation: 'holistic_integrator',
    selfTestDiscipline: 'thorough_verifier',
    contextDecayProfile: 'stale_code_cache',
    toolHabitProfile: 'serial_explorer',
  }),
  Hy: freezeProfile({
    feedbackStance: 'skeptical',
    buildTempo: 'heavy_marathoner',
    verifierBias: 'slow_explorer',
    directiveStyle: 'formal_algorithmic',
    reasoningElasticity: 'workload_asymmetric',
    fixationMode: 'local_oscillator',
    specInterpretation: 'holistic_integrator',
    selfTestDiscipline: 'vacuous_runner',
    contextDecayProfile: 'constraint_dropper',
    toolHabitProfile: 'deliberate_sequential',
  }),
  Mistral: freezeProfile({
    feedbackStance: 'deferential',
    buildTempo: 'sprinter',
    verifierBias: 'overconfident_oracle',
    directiveStyle: 'structured_ledger',
    reasoningElasticity: 'overthink_degrades',
    fixationMode: 'thrash_rewriter',
    specInterpretation: 'literal_compartmentalizer',
    selfTestDiscipline: 'late_skimmer',
    contextDecayProfile: 'stale_code_cache',
    toolHabitProfile: 'serial_explorer',
  }),
  GLM: freezeProfile({
    feedbackStance: 'balanced',
    buildTempo: 'marathoner',
    verifierBias: 'overconfident_oracle',
    directiveStyle: 'explicit_enumerated',
    reasoningElasticity: 'balanced',
    fixationMode: 'local_oscillator',
    specInterpretation: 'defensive_extrapolator',
    selfTestDiscipline: 'happy_path_prolific',
    contextDecayProfile: 'stale_code_cache',
    toolHabitProfile: 'serial_explorer',
  }),
  Kimi: freezeProfile({
    feedbackStance: 'balanced',
    buildTempo: 'marathoner',
    verifierBias: 'balanced',
    directiveStyle: 'concise',
    reasoningElasticity: 'front_loaded_elastic',
    fixationMode: 'self_correcting',
    specInterpretation: 'holistic_integrator',
    selfTestDiscipline: 'thorough_verifier',
    contextDecayProfile: 'resilient',
    toolHabitProfile: 'serial_explorer',
  }),
  Qwen: freezeProfile({
    feedbackStance: 'deferential',
    buildTempo: 'marathoner',
    verifierBias: 'balanced',
    directiveStyle: 'structured_ledger',
    reasoningElasticity: 'front_loaded_elastic',
    fixationMode: 'thrash_rewriter',
    specInterpretation: 'literal_compartmentalizer',
    selfTestDiscipline: 'happy_path_prolific',
    contextDecayProfile: 'stale_code_cache',
    toolHabitProfile: 'serial_explorer',
  }),
  MiniMax: freezeProfile({
    feedbackStance: 'balanced',
    buildTempo: 'marathoner',
    verifierBias: 'balanced',
    directiveStyle: 'concise',
    reasoningElasticity: 'balanced',
    fixationMode: 'local_oscillator',
    specInterpretation: 'literal_compartmentalizer',
    selfTestDiscipline: 'happy_path_prolific',
    contextDecayProfile: 'stale_code_cache',
    toolHabitProfile: 'serial_explorer',
  }),
});

/**
 * Validated sub-family model overrides applied in order after family defaults.
 * Allows distinct model releases inside a vendor family (e.g. Muse Ember 1.1 vs Llama,
 * DeepSeek V4.1 Flash vs DeepSeek R1) to carry precise empirical traits.
 */
export const DEFAULT_MODEL_BEHAVIORAL_OVERRIDES = Object.freeze([
  Object.freeze({
    id: 'muse-ember-1.1',
    pattern: 'muse-ember-1.1*',
    summary: 'Muse Ember 1.1 benefits from high effort on both build and review, writes prolific happy-path unit tests, and fluidly uses shell rewrites.',
    evidence: 'Stage A-C paired builds & reviews (12/12 high review, 507-line unit suite missing cross-clause Lexer reset, strict:false tool decoding).',
    traits: Object.freeze({
      reasoningElasticity: 'high_benefits_both',
      specInterpretation: 'literal_compartmentalizer',
      selfTestDiscipline: 'happy_path_prolific',
      toolHabitProfile: 'shell_rewriter',
    }),
  }),
  Object.freeze({
    id: 'deepseek-v4.1-flash',
    pattern: 'deepseek-*flash*',
    summary: 'DeepSeek V4.1 Flash builds methodically with front-loaded/low reasoning elasticity, oscillates locally under stuck repairs, and complies deferentially with authoritative feedback.',
    evidence: 'M39 build curve, PR #448 review curve, and Stage A-C F0->F1 counterfactuals (4/4 task passes with hypothesis-framed single-target verifier).',
    traits: Object.freeze({
      feedbackStance: 'deferential',
      buildTempo: 'marathoner',
      verifierBias: 'slow_explorer',
      reasoningElasticity: 'front_loaded_elastic',
      fixationMode: 'local_oscillator',
      selfTestDiscipline: 'thorough_verifier',
      contextDecayProfile: 'stale_code_cache',
    }),
  }),
  Object.freeze({
    id: 'deepseek-r1',
    pattern: 'deepseek-r1*',
    summary: 'DeepSeek R1 runs deep heavy-marathoner CoT chains where low-effort clamping applies to isolated review.',
    evidence: 'DeepSeek reasoning-model family characterization.',
    traits: Object.freeze({
      buildTempo: 'heavy_marathoner',
      reasoningElasticity: 'workload_asymmetric',
      fixationMode: 'local_oscillator',
    }),
  }),
  Object.freeze({
    id: 'hy4.1-flash',
    pattern: 'hy4.1-flash*',
    summary: 'HY4.1 Flash requires high build reasoning and low review reasoning, resists unverified claims, and advances on Charnov/Tabu oscillation resets and non-vacuous test checks.',
    evidence: 'M36 build curve (4/6 high vs 1/6 low), PR #448 review curve (18/18 low), charnov-context-reset (39/40), and Stage A live fingerprint.',
    traits: Object.freeze({
      feedbackStance: 'skeptical',
      buildTempo: 'heavy_marathoner',
      verifierBias: 'slow_explorer',
      directiveStyle: 'formal_algorithmic',
      reasoningElasticity: 'workload_asymmetric',
      fixationMode: 'local_oscillator',
      selfTestDiscipline: 'vacuous_runner',
      contextDecayProfile: 'constraint_dropper',
      toolHabitProfile: 'deliberate_sequential',
    }),
  }),
  Object.freeze({
    id: 'mistral-5-nano',
    pattern: 'mistral-5-nano*',
    summary: 'Mistral 5 Nano sprints best at low build reasoning (high degrades check rate) and benefits from post-edit contract ledgers and affected-test finish checks.',
    evidence: 'M40 build curve (72/78 checks at low vs 57/78 at high), M45v2 Tabu sweep, and PR #637/#740 post-edit studies.',
    traits: Object.freeze({
      feedbackStance: 'deferential',
      buildTempo: 'sprinter',
      verifierBias: 'overconfident_oracle',
      directiveStyle: 'structured_ledger',
      reasoningElasticity: 'overthink_degrades',
      fixationMode: 'thrash_rewriter',
      selfTestDiscipline: 'late_skimmer',
      contextDecayProfile: 'stale_code_cache',
    }),
  }),
]);

const RE_PROFILE_ENTRY_ID = /^[a-z0-9][a-z0-9._-]{1,63}$/;
let activeCustomBehavioralOverrides = Object.freeze([]);

// JSON Schema measures string length in Unicode code points.
function checkOptionalString(object, key, path, min, max, errors) {
  if (!Object.hasOwn(object, key)) return;
  const value = object[key];
  const length = typeof value === 'string' ? [...value].length : -1;
  if (length < min || length > max) errors.push(`${path}: expected a string of ${min} to ${max} characters`);
}

/**
 * Validate a `pathguided-modulator-behavioral-profile/v1` bundle
 * produced by `PathGuided/model-profiler`. Pure, zero I/O, fail-closed.
 */
export function validateBehavioralProfileBundle(input) {
  const errors = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, errors: ['Expected behavioral profile bundle object'], profiles: [] };
  }
  if (input.schema_version !== SCHEMA_VERSIONS.BEHAVIORAL_PROFILE) {
    errors.push(`schema_version: expected "${SCHEMA_VERSIONS.BEHAVIORAL_PROFILE}"`);
  }
  checkOptionalString(input, 'generated_at', 'generated_at', 0, 64, errors);
  const rawProfiles = Array.isArray(input.profiles) ? input.profiles : null;
  if (!rawProfiles || rawProfiles.length === 0 || rawProfiles.length > 128) {
    errors.push('profiles: expected non-empty array of <= 128 profile entries');
    return { ok: false, errors, profiles: [] };
  }

  const allowedTop = new Set(['schema_version', 'generated_at', 'profiles']);
  for (const k of Object.keys(input)) {
    if (!allowedTop.has(k)) errors.push(`unknown top-level property "${k}"`);
  }

  const allowedEntry = new Set(['id', 'pattern', 'model', 'family', 'summary', 'evidence', 'traits']);
  const normalized = [];
  rawProfiles.forEach((entry, idx) => {
    const p = `profiles[${idx}]`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      errors.push(`${p}: expected object`);
      return;
    }
    for (const k of Object.keys(entry)) {
      if (!allowedEntry.has(k)) errors.push(`${p}: unknown property "${k}"`);
    }
    if (typeof entry.id !== 'string' || !RE_PROFILE_ENTRY_ID.test(entry.id)) {
      errors.push(`${p}.id: expected slug matching ${RE_PROFILE_ENTRY_ID}`);
    }
    checkOptionalString(entry, 'model', `${p}.model`, 1, 200, errors);
    checkOptionalString(entry, 'family', `${p}.family`, 1, 64, errors);
    checkOptionalString(entry, 'summary', `${p}.summary`, 0, 500, errors);
    checkOptionalString(entry, 'evidence', `${p}.evidence`, 0, 1000, errors);
    if (typeof entry.pattern !== 'string' || !entry.pattern.trim() || [...entry.pattern].length > 200) {
      errors.push(`${p}.pattern: expected non-empty model pattern string (<= 200 chars)`);
      return;
    }
    if (!entry.traits || typeof entry.traits !== 'object' || Array.isArray(entry.traits)) {
      errors.push(`${p}.traits: expected trait map object`);
      return;
    }
    const traitKeys = Object.keys(entry.traits);
    if (traitKeys.length === 0) {
      errors.push(`${p}.traits: must specify at least one behavioral trait`);
    }
    const cleanTraits = {};
    for (const tk of traitKeys) {
      if (!BEHAVIORAL_TRAIT_KEYS.includes(tk)) {
        errors.push(`${p}.traits.${tk}: unknown behavioral trait dimension "${tk}"`);
        continue;
      }
      const val = entry.traits[tk];
      const allowed = BEHAVIORAL_TRAIT_VALUES[tk];
      if (typeof val !== 'string' || !allowed.includes(val)) {
        errors.push(`${p}.traits.${tk}: expected one of: ${allowed.join(', ')}`);
        continue;
      }
      cleanTraits[tk] = val;
    }
    normalized.push(
      Object.freeze({
        id: entry.id,
        pattern: entry.pattern.trim(),
        ...(typeof entry.model === 'string' && entry.model.trim() ? { model: entry.model.trim() } : {}),
        ...(typeof entry.family === 'string' && entry.family.trim() ? { family: entry.family.trim() } : {}),
        ...(typeof entry.summary === 'string' ? { summary: entry.summary } : {}),
        ...(typeof entry.evidence === 'string' ? { evidence: entry.evidence } : {}),
        traits: Object.freeze(cleanTraits),
      }),
    );
  });

  return { ok: errors.length === 0, errors, profiles: errors.length === 0 ? Object.freeze(normalized) : [] };
}

/** Register validated custom behavioral profile overrides (e.g. loaded from `behavioral_profiles` in user config). */
export function setCustomBehavioralOverrides(overrides = []) {
  activeCustomBehavioralOverrides = Object.freeze(Array.isArray(overrides) ? [...overrides] : []);
  return activeCustomBehavioralOverrides;
}

export function getCustomBehavioralOverrides() {
  return activeCustomBehavioralOverrides;
}

/**
 * Resolve the complete 10-dimension behavioral profile for `model` by layering:
 *   1. `FALLBACK_BEHAVIORAL_PROFILE` ('balanced' across all 10 dimensions)
 *   2. Family base profile (`DEFAULT_BEHAVIORAL_PROFILES[family]`)
 *   3. Matching built-in model overrides (`DEFAULT_MODEL_BEHAVIORAL_OVERRIDES`)
 *   4. Matching custom profiler overrides (`customOverrides` or `activeCustomBehavioralOverrides`)
 */
export function resolveBehavioralProfile(
  model,
  {
    overrides = DEFAULT_MODEL_BEHAVIORAL_OVERRIDES,
    customOverrides = activeCustomBehavioralOverrides,
  } = {},
) {
  const trimmed = typeof model === 'string' && model.trim() ? model.trim() : null;
  const family = modelFamily(trimmed);
  const hasFamily = Boolean(family && Object.hasOwn(DEFAULT_BEHAVIORAL_PROFILES, family));
  const traits = { ...(hasFamily ? DEFAULT_BEHAVIORAL_PROFILES[family] : FALLBACK_BEHAVIORAL_PROFILE) };
  const sources = {};
  for (const key of BEHAVIORAL_TRAIT_KEYS) {
    sources[key] = hasFamily ? `family:${family}` : 'fallback';
  }

  const matchedOverrides = [];
  if (trimmed) {
    for (const [prefix, list] of [
      ['override', overrides],
      ['custom', customOverrides],
    ]) {
      for (const entry of list ?? []) {
        if (!entry?.pattern || !entry?.traits) continue;
        if (!matchesModelPattern(entry.pattern, trimmed)) continue;
        matchedOverrides.push(`${prefix}:${entry.id}`);
        for (const [k, v] of Object.entries(entry.traits)) {
          if (BEHAVIORAL_TRAIT_KEYS.includes(k) && BEHAVIORAL_TRAIT_VALUES[k].includes(v)) {
            traits[k] = v;
            sources[k] = `${prefix}:${entry.id}`;
          }
        }
      }
    }
  }

  return {
    model: trimmed,
    family,
    known: hasFamily || matchedOverrides.length > 0,
    matched_overrides: matchedOverrides,
    sources,
    traits: Object.freeze(traits),
  };
}

const KNOWN_ROUTERS = new Set([
  'openrouter',
  'litellm',
  'portkey',
  'together',
  'fireworks',
  'bedrock',
  'vertex',
  'azure',
  'vercel',
  'cloudflare',
  'isoquant',
  'subq',
  'particle',
  'groq',
  'cerebras',
  'baseten',
  'deepinfra',
  'replicate',
  'nebius',
  'novita',
  'chutes',
]);

const KNOWN_PROVIDERS = new Set([
  'openai',
  'anthropic',
  'deepseek',
  'google',
  'meta-llama',
  'meta',
  'qwen',
  'mistralai',
  'mistral',
  'x-ai',
  'xai',
  'z-ai',
  'zai',
  'moonshotai',
  'minimax',
  'cohere',
  'nvidia',
  'alibaba',
  'amazon',
]);

const RE_VARIANT_SUFFIX = /:(?:thinking|off|minimal|low|medium|high|xhigh|max|free|exacto|nitro|floor|online|extended|0|1)$/i;
// Bedrock IDs are "<vendor>.<model>", optionally behind an inference-profile region ("us.", "jp.", "global.").
const RE_BEDROCK_VENDOR_PREFIX = /^(?:[a-z-]+\.)?(anthropic|openai|amazon|meta|mistral|cohere|deepseek)\./i;

export function isModelGroup(name) {
  return typeof name === 'string' && Object.hasOwn(MODEL_GROUPS, name);
}

function escapeRegex(str) {
  return str.replace(/[.+^${}()|[\]\\?]/g, '\\$&');
}

function wildcardToRegex(pattern) {
  return new RegExp(`^${escapeRegex(pattern).replace(/\*/g, '.*')}$`, 'i');
}

/**
 * Parse a raw model ID into normalized components.
 * Examples:
 * - "openrouter/deepseek/deepseek-v3.2:thinking" -> canonical "deepseek-v3.2", router "openrouter", provider "deepseek", variant "thinking"
 * - "isoquant/deepseek-v3.2" -> canonical "deepseek-v3.2", router "isoquant", provider null
 * - "bedrock/us.anthropic.claude-opus-4-6-v1:0" -> canonical "claude-opus-4-6-v1", router "bedrock", provider "anthropic"
 * - "openai/gpt-6-luna" -> canonical "gpt-6-luna", provider "openai"
 */
export function parseModelId(rawModelId) {
  if (typeof rawModelId !== 'string') {
    return { raw: '', canonical: '', segments: [], router: null, provider: null, variant: null };
  }
  const raw = rawModelId.trim();
  if (!raw) {
    return { raw: '', canonical: '', segments: [], router: null, provider: null, variant: null };
  }

  let lowered = raw.toLowerCase();
  let variant = null;
  const variantMatch = lowered.match(RE_VARIANT_SUFFIX);
  if (variantMatch) {
    variant = variantMatch[0].slice(1);
    lowered = lowered.slice(0, -variantMatch[0].length);
  }

  const segments = lowered.split('/').filter(Boolean);
  if (segments.length === 0) {
    return { raw, canonical: '', segments: [], router: null, provider: null, variant };
  }

  let router = null;
  let provider = null;
  const prefixSegments = segments.slice(0, -1);
  let lastSegment = segments[segments.length - 1];

  for (const seg of prefixSegments) {
    if (!router && KNOWN_ROUTERS.has(seg)) {
      router = seg;
    } else if (!provider && KNOWN_PROVIDERS.has(seg)) {
      provider = seg;
    } else if (!provider) {
      provider = seg;
    }
  }

  const bedrockMatch = lastSegment.match(RE_BEDROCK_VENDOR_PREFIX);
  if (bedrockMatch) {
    if (!provider) provider = bedrockMatch[1];
    lastSegment = lastSegment.slice(bedrockMatch[0].length);
  }

  return {
    raw,
    canonical: lastSegment.replace(/^hy4p1(?=-flash)/, 'hy4.1'),
    segments,
    router,
    provider,
    variant,
  };
}

/**
 * Return the canonical normalized model identifier (router/provider prefixes and variant suffixes removed).
 */
export function normalizeModelId(rawModelId) {
  return parseModelId(rawModelId).canonical;
}

/**
 * Match a single model pattern against a raw model ID.
 * Supports exact matches and `*` wildcards after prefix/suffix normalization.
 * Prefix-only wildcards such as `"anthropic/*"` or `"openrouter/*"` match against prefix segments.
 */
export function matchesModelPattern(pattern, rawModelId) {
  if (typeof pattern !== 'string' || !pattern.trim()) return false;
  const parsedModel = parseModelId(rawModelId);
  if (!parsedModel.canonical) return false;

  const trimmedPattern = pattern.trim().toLowerCase().replace(RE_VARIANT_SUFFIX, '');
  if (!trimmedPattern) return false;

  // Special case: prefix-scoped wildcard like "anthropic/*" or "openrouter/*"
  if (trimmedPattern.includes('/')) {
    const parts = trimmedPattern.split('/').filter(Boolean);
    const tail = parts[parts.length - 1];
    if (tail === '*') {
      const requiredPrefixes = parts.slice(0, -1);
      const modelPrefixes = new Set(parsedModel.segments.slice(0, -1));
      if (parsedModel.router) modelPrefixes.add(parsedModel.router);
      if (parsedModel.provider) modelPrefixes.add(parsedModel.provider);
      return requiredPrefixes.every((p) => {
        const re = wildcardToRegex(p);
        return [...modelPrefixes].some((mp) => re.test(mp));
      });
    }
  }

  const normalizedPattern = normalizeModelId(trimmedPattern);
  if (!normalizedPattern) return false;
  return wildcardToRegex(normalizedPattern).test(parsedModel.canonical);
}

/**
 * Evaluate a single trait conjunction map `{ feedbackStance: 'skeptical' | ['skeptical'], ... }`
 * against a resolved trait object. Every specified key in the map must match (AND across keys,
 * OR across an array of allowed values for a key).
 */
export function matchesTraitClause(clause, resolvedTraits) {
  if (!clause || typeof clause !== 'object' || Array.isArray(clause)) return false;
  const keys = Object.keys(clause);
  if (keys.length === 0) return false;
  for (const key of keys) {
    if (!BEHAVIORAL_TRAIT_KEYS.includes(key)) return false;
    const expected = clause[key];
    const actual = resolvedTraits?.[key];
    if (typeof expected === 'string') {
      if (actual !== expected) return false;
    } else if (Array.isArray(expected) && expected.length > 0) {
      if (!expected.includes(actual)) return false;
    } else {
      return false;
    }
  }
  return true;
}

/**
 * Evaluate a trait predicate (either a single trait-conjunction map or a non-empty array of
 * trait-conjunction maps evaluated as OR / DNF) against resolved behavioral traits.
 */
export function matchesTraitPredicate(predicate, resolvedTraits) {
  if (Array.isArray(predicate)) {
    return predicate.length > 0 && predicate.some((clause) => matchesTraitClause(clause, resolvedTraits));
  }
  return matchesTraitClause(predicate, resolvedTraits);
}

/**
 * Evaluate `{ traits?, excludeTraits? }` against a raw model ID's behavioral profile.
 */
export function matchesModelTraits({ traits = null, excludeTraits = null } = {}, rawModelId) {
  const profile = resolveBehavioralProfile(rawModelId);
  if (excludeTraits !== null && excludeTraits !== undefined) {
    if (matchesTraitPredicate(excludeTraits, profile.traits)) return false;
  }
  if (traits !== null && traits !== undefined) {
    if (!matchesTraitPredicate(traits, profile.traits)) return false;
  }
  return true;
}

/**
 * Evaluate a rule's `when.model` condition against a raw model ID.
 * - Undefined/null condition matches all models.
 * - String condition acts as `{ include: [pattern] }`.
 * - Object `{ include?, exclude?, exclude_group?, traits?, exclude_traits? }`:
 *   exclusions (`exclude_group`, `exclude`, `exclude_traits`) always take precedence over `include` / `traits`.
 */
export function matchesModelCondition(condition, rawModelId) {
  if (condition === undefined || condition === null) return true;
  if (typeof rawModelId !== 'string' || !rawModelId.trim()) return false;

  if (typeof condition === 'string') {
    return matchesModelPattern(condition, rawModelId);
  }

  if (typeof condition !== 'object' || Array.isArray(condition)) {
    return false;
  }

  if (condition.exclude_group !== undefined) {
    // An unknown group matches no model, so a pack that skipped validation cannot start billed reviews.
    if (!isModelGroup(condition.exclude_group)) return false;
    if (matchesModelCondition(MODEL_GROUPS[condition.exclude_group], rawModelId)) return false;
  }

  if (Array.isArray(condition.exclude)) {
    for (const pat of condition.exclude) {
      if (matchesModelPattern(pat, rawModelId)) {
        return false;
      }
    }
  }

  if (condition.exclude_traits !== undefined) {
    const profile = resolveBehavioralProfile(rawModelId);
    if (matchesTraitPredicate(condition.exclude_traits, profile.traits)) {
      return false;
    }
  }

  if (condition.traits !== undefined) {
    const profile = resolveBehavioralProfile(rawModelId);
    if (!matchesTraitPredicate(condition.traits, profile.traits)) {
      return false;
    }
  }

  if (Array.isArray(condition.include)) {
    if (condition.include.length === 0) return false;
    return condition.include.some((pat) => matchesModelPattern(pat, rawModelId));
  }

  return true;
}
