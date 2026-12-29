// Model ID normalization and include/exclude condition matching.
// Strips router/provider prefixes and thinking/routing suffixes so affordable-model rules
// work consistently across direct providers and routers without burdening frontier models.
import { BEHAVIORAL_TRAIT_KEYS, MODEL_GROUPS } from './constants.mjs';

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

/** Neutral fallback profile for unprofiled, synthetic, or frontier models. */
export const FALLBACK_BEHAVIORAL_PROFILE = Object.freeze({
  feedbackStance: 'balanced',
  buildTempo: 'balanced',
  verifierBias: 'balanced',
  directiveStyle: 'balanced',
});

export function resolveBehavioralProfile(model) {
  const family = modelFamily(model);
  const known = Boolean(family && Object.hasOwn(DEFAULT_BEHAVIORAL_PROFILES, family));
  const traits = known ? DEFAULT_BEHAVIORAL_PROFILES[family] : FALLBACK_BEHAVIORAL_PROFILE;
  return {
    model: typeof model === 'string' && model.trim() ? model.trim() : null,
    family,
    known,
    traits,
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
    canonical: lastSegment,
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
