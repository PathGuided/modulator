// The checks that adapters run themselves, beside the rules of the packs. Most compare an edit with other
// files of the project. They depend on the type of the edited file, not on the stack packs that are loaded.
// `disabled_rules` and `MODULATOR_DISABLE_RULES` turn them off by these IDs, as they do for pack rules.
import { DEFAULT_FAMILY_POLICIES, resolveFamilyPolicy } from './family-policy.mjs';

// These hosts run the guards of `src/adapters/pi/pi-hooks.mjs`.
const HOOK_HOSTS = Object.freeze(['pi', 'hermes', 'harness']);
const guard = (id, env, summary, hosts = HOOK_HOSTS) => Object.freeze({ id, env, summary, hosts });
/** A guard that is on only for the model families where it helped. `setting` is in `family-policy.mjs`. */
const familyGuard = (id, setting, summary) => Object.freeze({ id, setting, summary, hosts: HOOK_HOSTS });

/** `env` is the older variable of each guard, kept for experiments that compare runs with and without it. */
export const BUILTIN_GUARDS = Object.freeze([
  guard('hub-topology', 'PI_MODULATOR_HUB_TOPOLOGY', 'Name the most imported files at the start', null),
  guard('fisheye-read', 'PI_MODULATOR_FISHEYE_READ', 'Extend a partial read to whole functions and outline the rest'),
  guard('diff3-conflict', 'PI_MODULATOR_DIFF3_CONFLICT', 'Show the common ancestor of a merge conflict'),
  guard('unread-coherence', 'PI_MODULATOR_UNREAD_COHERENCE', 'Name unread code in the file that uses the edited state'),
  guard('exception-contract-guard', 'PI_MODULATOR_EXCEPTION_CONTRACT_GUARD', 'Show callers when an edit changes how code fails'),
  guard('json-wire-guard', 'PI_MODULATOR_JSON_WIRE_GUARD', 'Show values that JSON changes on the way to another process'),
  guard('http-route-guard', 'PI_MODULATOR_HTTP_ROUTE_GUARD', 'Show the clients of an edited HTTP route'),
  guard('pubsub-contract-guard', 'PI_MODULATOR_PUBSUB_CONTRACT_GUARD', 'Show the subscribers of an edited event'),
  guard('retry-idempotency-guard', 'PI_MODULATOR_RETRY_IDEMPOTENCY_GUARD', 'Show side effects that a retry would repeat'),
  guard('schema-query-guard', 'PI_MODULATOR_SCHEMA_QUERY_GUARD', 'Show the queries that use an edited table or column'),
  guard('acquire-release-guard', 'PI_MODULATOR_ACQUIRE_RELEASE_GUARD', 'Show exits that do not release a lock or handle'),
  guard('dimensional-guard', 'PI_MODULATOR_DIMENSIONAL_GUARD', 'Show values passed on in another unit'),
  guard('sink-taint-guard', 'PI_MODULATOR_SINK_TAINT_GUARD', 'Show unchecked input that reaches a dangerous call in another file'),
  familyGuard('hoare-shared-guard', 'hoare_shared_mutable_guard', 'Show edits that change an object shared between calls'),
  familyGuard('gray-async-toctou-guard', 'gray_async_toctou_guard', 'Show a check and a write with an unlocked wait between them'),
  familyGuard('stuck-repair-tabu-ledger', 'stuck_repair_tabu_ledger', 'List the failed attempts of a repair that goes in circles'),
  guard('esm-linker-facts', 'PI_MODULATOR_ESM_LINKER_FACTS', 'Explain a failed import with the exports that exist'),
  guard('codegen-provenance', 'PI_MODULATOR_CODEGEN_PROVENANCE', 'Name the source and the command of an edited generated file'),
  guard('nonvacuous-test-guard', 'PI_MODULATOR_NONVACUOUS_TEST_GUARD', 'Point out a test command that passed without running a test'),
  guard('rothermel-verify', 'PI_MODULATOR_ROTHERMEL_VERIFY', 'Hold a finish once when affected tests did not run after the last edit'),
  guard('trace-test-flaw-slicer', 'PI_MODULATOR_TRACE_TEST_FLAW_SLICER', 'Add the call chain to a review finding about a test'),
  guard('second-look-zero-import-seams', 'PI_MODULATOR_SECOND_LOOK_ZERO_IMPORT_SEAMS',
    'Give the second look code that is linked by routes, events or tables only', ['pi', 'harness']),
]);
const BY_ID = new Map(BUILTIN_GUARDS.map((entry) => [entry.id, entry]));

export const isGuardId = (id) => BY_ID.has(id);

/** Whether a guard runs, and what decided it: `disabled_rules`, a variable, the model family or the default. */
function guardState({ id, env: name, setting }, { model = null, disabledRules = [], env = process.env }) {
  if (disabledRules.includes(id)) return { enabled: false, source: 'disabled_rules' };
  if (setting) {
    const { settings, active } = resolveFamilyPolicy(model, { env });
    return { enabled: settings[setting] === true, source: active.find((policy) => policy.setting === setting)?.source ?? 'model family' };
  }
  return env[name] === undefined || env[name] === '' ? { enabled: true, source: 'default' } : { enabled: env[name] !== '0', source: name };
}

/**
 * Whether a built-in guard runs for this model. `disabledRules` turns it off. Otherwise its older variable
 * decides, then its default, which for some guards depends on the model family.
 */
export function isGuardEnabled(id, options = {}) {
  const entry = BY_ID.get(id);
  if (!entry) throw new Error(`Unknown built-in guard "${id}"`);
  return guardState(entry, options).enabled;
}

/** The guards of one host for `modulator explain`. Without a model, a guard for some families has `enabled: null`. */
export function describeGuards({ adapterId, model = null, disabledRules = [], env = process.env }) {
  return BUILTIN_GUARDS.filter(({ hosts }) => !hosts || hosts.includes(adapterId)).map((entry) => {
    const { enabled, source } = guardState(entry, { model, disabledRules, env });
    const families = DEFAULT_FAMILY_POLICIES.find(({ setting }) => setting === entry.setting && setting)?.families;
    return {
      id: entry.id, summary: entry.summary, source, ...(families ? { families } : {}),
      enabled: families && !model && source === 'model family' ? null : enabled,
    };
  });
}
