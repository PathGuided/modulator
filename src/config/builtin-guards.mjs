// The checks that adapters run themselves, beside the rules of the packs. Most compare an edit with other
// files of the project. They depend on the type of the edited file, not on the stack packs that are loaded.
// `disabled_rules` turns them off by these IDs, as it does for pack rules.
import { DEFAULT_FAMILY_POLICIES, resolveFamilyPolicy } from './family-policy.mjs';

// These hosts run the guards of `src/adapters/pi/pi-hooks.mjs`.
const HOOK_HOSTS = Object.freeze(['pi', 'hermes', 'harness']);
const guard = (id, summary, hosts = HOOK_HOSTS) => Object.freeze({ id, summary, hosts });
/** A guard that is on only for the model families where it helped. `setting` is in `family-policy.mjs`. */
const familyGuard = (id, setting, summary) => Object.freeze({ id, setting, summary, hosts: HOOK_HOSTS });

export const BUILTIN_GUARDS = Object.freeze([
  guard('hub-topology', 'Name the most imported files at the start', null),
  guard('fisheye-read', 'Extend a partial read to whole functions and outline the rest'),
  guard('diff3-conflict', 'Show the common ancestor of a merge conflict'),
  guard('unread-coherence', 'Name unread code in the file that uses the edited state'),
  guard('exception-contract-guard', 'Show callers when an edit changes how code fails'),
  guard('json-wire-guard', 'Show values that JSON changes on the way to another process'),
  guard('http-route-guard', 'Show the clients of an edited HTTP route'),
  guard('pubsub-contract-guard', 'Show the subscribers of an edited event'),
  guard('retry-idempotency-guard', 'Show side effects that a retry would repeat'),
  guard('schema-query-guard', 'Show the queries that use an edited table or column'),
  guard('acquire-release-guard', 'Show exits that do not release a lock or handle'),
  guard('dimensional-guard', 'Show values passed on in another unit'),
  guard('sink-taint-guard', 'Show unchecked input that reaches a dangerous call in another file'),
  familyGuard('hoare-shared-guard', 'hoare_shared_mutable_guard', 'Show edits that change an object shared between calls'),
  familyGuard('gray-async-toctou-guard', 'gray_async_toctou_guard', 'Show a check and a write with an unlocked wait between them'),
  familyGuard('stuck-repair-tabu-ledger', 'stuck_repair_tabu_ledger', 'List the failed attempts of a repair that goes in circles'),
  Object.freeze({
    id: 'meta-strip-strict-tool-mode',
    setting: 'strip_strict_tool_mode',
    summary: 'Strip strict tool-schema mode on Muse Ember requests to avoid Meta `<` truncation',
    hosts: Object.freeze(['pi']),
  }),
  guard('esm-linker-facts', 'Explain a failed import with the exports that exist'),
  guard('codegen-provenance', 'Name the source and the command of an edited generated file'),
  guard('nonvacuous-test-guard', 'Point out a test command that passed without running a test'),
  guard('rothermel-verify', 'Hold a finish once when affected tests did not run after the last edit'),
  guard('trace-test-flaw-slicer', 'Add the call chain to a review finding about a test'),
  guard('second-look-zero-import-seams',
    'Give the second look code that is linked by routes, events or tables only', ['pi', 'harness']),
]);
const BY_ID = new Map(BUILTIN_GUARDS.map((entry) => [entry.id, entry]));

export const isGuardId = (id) => BY_ID.has(id);

/** Whether a guard runs, and what decided it: `disabled_rules`, the model family or the default. */
function guardState({ id, setting }, { model = null, disabledRules = [] }) {
  if (disabledRules.includes(id)) return { enabled: false, source: 'disabled_rules' };
  if (!setting) return { enabled: true, source: 'default' };
  const { settings, active } = resolveFamilyPolicy(model);
  return { enabled: settings[setting] === true, source: active.find((policy) => policy.setting === setting)?.source ?? 'model family' };
}

/**
 * Whether a built-in guard runs for this model. `disabledRules` turns it off. Otherwise its default
 * decides, which for some guards depends on the model family.
 */
export function isGuardEnabled(id, options = {}) {
  const entry = BY_ID.get(id);
  if (!entry) throw new Error(`Unknown built-in guard "${id}"`);
  return guardState(entry, options).enabled;
}

/** The guards of one host for `modulator explain`. Without a model, a guard for some families has `enabled: null`. */
export function describeGuards({ adapterId, model = null, disabledRules = [] }) {
  return BUILTIN_GUARDS.filter(({ hosts }) => !hosts || hosts.includes(adapterId)).map((entry) => {
    const { enabled, source } = guardState(entry, { model, disabledRules });
    const families = DEFAULT_FAMILY_POLICIES.find(({ setting }) => setting === entry.setting && setting)?.families;
    return {
      id: entry.id, summary: entry.summary, source, ...(families ? { families } : {}),
      enabled: families && !model && source === 'model family' ? null : enabled,
    };
  });
}

// Purely reactive post-error recovery and runaway-command safety rules kept in a quiet build preset.
export const QUIET_BUILD_ALLOWED_PACK_RULES = Object.freeze([
  'block-root-traversal',
  'edit-mismatch',
  'missing-path',
  'recover-truncated-write',
  'limit-root-search-time',
  'limit-test-time',
  'limit-command-time',
  'ts-node-esm-import-extension',
  'git-push-rejected',
]);

// Wire compatibility (`meta-strip-strict-tool-mode`) and post-error linker recovery (`esm-linker-facts`) stay on.
const QUIET_BUILD_RETAINED_GUARDS = new Set([
  'meta-strip-strict-tool-mode',
  'esm-linker-facts',
  'trace-test-flaw-slicer',
  'second-look-zero-import-seams',
]);

export const QUIET_BUILD_DISABLED_GUARDS = Object.freeze(
  BUILTIN_GUARDS.map(({ id }) => id).filter((id) => !QUIET_BUILD_RETAINED_GUARDS.has(id)),
);

/**
 * Compute the exact sorted list of `build`-role pack rules and proactive built-in guards disabled
 * by the internal quiet-builder study preset (retaining only wire compatibility, reactive post-error
 * recovery, and runaway command time limits, with automatic self-review turned off).
 */
export function resolveQuietBuildDisabledRules(packs = [], existingDisabled = []) {
  const allowed = new Set(QUIET_BUILD_ALLOWED_PACK_RULES);
  const disabled = new Set([...existingDisabled, ...QUIET_BUILD_DISABLED_GUARDS]);
  for (const entry of packs) {
    const rules = entry?.pack?.rules ?? entry?.rules ?? [];
    for (const rule of rules) {
      if (!rule?.id) continue;
      const roles = Array.isArray(rule.when?.role) ? rule.when.role : [rule.when?.role];
      // Rules without a role apply to every role, including build.
      if (rule.when?.role && !roles.includes('build')) continue;
      if (!allowed.has(rule.id)) disabled.add(rule.id);
    }
  }
  return [...disabled].sort();
}
