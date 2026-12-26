// Automatic per-family runtime policy resolution.
// Lets Modulator enable proven model-specific optimizations automatically for the
// model families where they cleared paired build trials, without forcing them onto
// families where they do not help or regress, and with zero user configuration.
// Opt out via `MODULATOR_FAMILY_POLICY=off` (or `PI_MODULATOR_FAMILY_POLICY=off`).
import { modelFamily } from './model-family.mjs';

const OFF_VALUES = new Set(['0', 'false', 'no', 'off', 'disable', 'disabled']);
const ON_VALUES = new Set(['1', 'true', 'yes', 'on', 'enable', 'enabled']);

/**
 * Validated per-family runtime policies.
 * Entries are added here only after clearing paired full-build validation for that family.
 * Each policy entry has:
 *   {
 *     id: string,
 *     families: string[],          // modelFamily() names, e.g. ['Hy', 'DeepSeek']
 *     setting: string,             // runtime capability key, e.g. 'review_diff_walkthrough'
 *     value: unknown,              // value applied when active
 *     envOverride?: string[],      // explicit env var names that override family defaults
 *     summary: string,
 *     evidence: string,            // PR / trial reference
 *   }
 */
export const DEFAULT_FAMILY_POLICIES = Object.freeze([]);

export function isFamilyPolicyEnabled(env = process.env) {
  const raw = (env?.PI_MODULATOR_FAMILY_POLICY ?? env?.MODULATOR_FAMILY_POLICY ?? '').trim().toLowerCase();
  return !OFF_VALUES.has(raw);
}

function readExplicitEnv(names, env) {
  for (const name of names ?? []) {
    const raw = env?.[name];
    if (raw === undefined || String(raw).trim() === '') continue;
    const lower = String(raw).trim().toLowerCase();
    if (ON_VALUES.has(lower)) return { set: true, value: true, source: name };
    if (OFF_VALUES.has(lower)) return { set: true, value: false, source: name };
    return { set: true, value: String(raw).trim(), source: name };
  }
  return { set: false };
}

/**
 * Resolve automatic model-family runtime policies for `model`.
 * Explicit per-policy env overrides always take precedence over family defaults.
 */
export function resolveFamilyPolicy(model, { env = process.env, registry = DEFAULT_FAMILY_POLICIES } = {}) {
  const family = modelFamily(model);
  const enabled = isFamilyPolicyEnabled(env);
  const settings = {};
  const active = [];

  for (const policy of registry) {
    if (!policy || typeof policy.setting !== 'string') continue;
    const explicit = readExplicitEnv(policy.envOverride, env);
    if (explicit.set) {
      settings[policy.setting] = explicit.value;
      if (explicit.value !== false) {
        active.push({
          id: policy.id,
          setting: policy.setting,
          value: explicit.value,
          source: `env:${explicit.source}`,
          summary: policy.summary,
          evidence: policy.evidence,
        });
      }
      continue;
    }
    if (!enabled || !family) continue;
    if (Array.isArray(policy.families) && policy.families.includes(family)) {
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
  }

  return {
    model: typeof model === 'string' && model.trim() ? model.trim() : null,
    family,
    enabled,
    settings,
    active,
  };
}
