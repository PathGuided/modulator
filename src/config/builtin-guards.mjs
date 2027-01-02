// The checks that adapters run themselves, beside the rules of the packs. Most compare an edit with other
// files of the project. They depend on the type of the edited file, not on the stack packs that are loaded.
// `disabled_rules` turns them off by these IDs, as it does for pack rules.
import { matchesModelTraits } from '../contracts/model-id.mjs';
import { DEFAULT_FAMILY_POLICIES, resolveFamilyPolicy } from './family-policy.mjs';

// These hosts run the guards of `src/adapters/pi/pi-hooks.mjs`.
const HOOK_HOSTS = Object.freeze(['pi', 'hermes', 'harness']);
// Non-Pi hosts wired to the shared universal build-guards runtime (`src/runtime/build-guards.mjs`).
const UNIVERSAL_TELL_HOSTS = Object.freeze([
  ...HOOK_HOSTS,
  'claude-code', 'codex', 'agy', 'cursor', 'cline', 'omp', 'strix',
  'dsh', 'opencode', 'opencode2', 'kilo',
]);
const UNIVERSAL_FINISH_HOSTS = Object.freeze([
  ...HOOK_HOSTS,
  'claude-code', 'codex', 'agy', 'cursor', 'cline', 'omp', 'strix',
  'dsh', 'opencode2',
]);
const guard = (id, summary, hosts = HOOK_HOSTS, options = {}) =>
  Object.freeze({
    id,
    summary,
    hosts,
    defaultEnabled: options.defaultEnabled !== false,
    ...(options.traits ? { traits: options.traits } : {}),
    ...(options.excludeTraits ? { excludeTraits: options.excludeTraits } : {}),
  });
/** A guard that is on only for the model families where it helped. `setting` is in `family-policy.mjs`. */
const familyGuard = (id, setting, summary, options = {}) =>
  Object.freeze({
    id,
    setting,
    summary,
    hosts: options.hosts ?? HOOK_HOSTS,
    defaultEnabled: true,
    ...(options.traits ? { traits: options.traits } : {}),
  });

export const BUILTIN_GUARDS = Object.freeze([
  guard('hub-topology', 'Name the most imported files at the start', null),
  // Deactivated globally: 0/3 advances across paired DeepSeek, HY4.1 Flash, and Mistral build/decision trials.
  guard('fisheye-read', 'Extend a partial read to whole functions and outline the rest', HOOK_HOSTS, {
    defaultEnabled: false,
  }),
  guard('diff3-conflict', 'Show the common ancestor of a merge conflict', UNIVERSAL_TELL_HOSTS),
  // Proactive post-edit coupling reminders: effective on sprinters and structured-ledger builders, retired/held on heavy_marathoner.
  guard('unread-coherence', 'Name unread code in the file that uses the edited state', UNIVERSAL_TELL_HOSTS, {
    excludeTraits: { buildTempo: ['sprinter', 'heavy_marathoner'] },
  }),
  guard('exception-contract-guard', 'Show callers when an edit changes how code fails', UNIVERSAL_TELL_HOSTS, {
    excludeTraits: { buildTempo: ['heavy_marathoner'] },
  }),
  guard('json-wire-guard', 'Show values that JSON changes on the way to another process', UNIVERSAL_TELL_HOSTS, {
    excludeTraits: { buildTempo: ['marathoner', 'heavy_marathoner'] },
  }),
  guard('http-route-guard', 'Show the clients of an edited HTTP route', UNIVERSAL_TELL_HOSTS),
  guard('pubsub-contract-guard', 'Show the subscribers of an edited event', UNIVERSAL_TELL_HOSTS, {
    excludeTraits: { buildTempo: ['heavy_marathoner'] },
  }),
  guard('retry-idempotency-guard', 'Show side effects that a retry would repeat', UNIVERSAL_TELL_HOSTS, {
    excludeTraits: { buildTempo: ['heavy_marathoner'] },
  }),
  guard('schema-query-guard', 'Show the queries that use an edited table or column', UNIVERSAL_TELL_HOSTS, {
    excludeTraits: { buildTempo: ['heavy_marathoner'] },
  }),
  guard('acquire-release-guard', 'Show exits that do not release a lock or handle', UNIVERSAL_TELL_HOSTS, {
    excludeTraits: { buildTempo: ['heavy_marathoner'] },
  }),
  // Caller-frame reference ownership & retained-reference check (PR #900: Ember 2/10 -> 10/10, HY4.1 3/10 -> 7/10 advisory, DeepSeek 2/10 -> 6/10 advisory).
  guard('caller-frame-mutation-guard', 'Show caller-owned collections or objects aliased without cloning and mutated across operations or rollbacks', UNIVERSAL_TELL_HOSTS),
  // Deactivated globally: 0/3 advances across paired DeepSeek, HY4.1 Flash, and Mistral trials.
  guard('dimensional-guard', 'Show values passed on in another unit', UNIVERSAL_TELL_HOSTS, {
    defaultEnabled: false,
  }),
  guard('sink-taint-guard', 'Show unchecked input that reaches a dangerous call in another file', UNIVERSAL_TELL_HOSTS),
  // Phase 2 promotion: Liskov return-record width-subtyping consumer slice (advanced on HY4.1 Flash + Mistral; retired on DeepSeek).
  guard('return-shape-guard', 'Show untouched callers projecting top-level return keys dropped by an edit', UNIVERSAL_TELL_HOSTS, {
    traits: [{ feedbackStance: 'skeptical' }, { buildTempo: 'sprinter' }],
  }),
  // Phase 2 promotion: Zero-hit grep/rg IDF sub-token symbol fallback (advanced on both marathoner families DeepSeek + HY4.1 Flash).
  guard('zero-hit-search-fallback', 'Suggest top IDF morphological exported symbols when a grep lookup returns zero hits', UNIVERSAL_TELL_HOSTS, {
    traits: { buildTempo: ['marathoner', 'heavy_marathoner'] },
  }),
  // Phase 2 promotion: Ochiai diff-hunk failing-test attribution (advanced on both marathoner families DeepSeek + HY4.1 Flash).
  guard('ochiai-failing-test-triage', 'Attribute multi-test failures and new regressions to intersecting modified diff hunks', UNIVERSAL_TELL_HOSTS, {
    traits: { buildTempo: ['marathoner', 'heavy_marathoner'] },
  }),
  // Phase 2 promotion: Timeout in-flight span & modified liveness-hunk triage (advanced 18/30 -> 24/30 on DeepSeek + HY4.1 Flash).
  guard('timeout-liveness-triage', 'Identify the hung test span and modified loop/promise/timer hunks after a command timeout', UNIVERSAL_TELL_HOSTS, {
    traits: { buildTempo: ['marathoner', 'heavy_marathoner'] },
  }),
  // Phase 2 promotion: Charnov clean worktree fact projection on stuck oscillation cycles (advanced 35/40 -> 39/40 on local_oscillator HY4.1 Flash).
  guard('charnov-oscillation-reset', 'Project clean worktree diff facts alongside the tabu ledger to break local repair oscillation', UNIVERSAL_TELL_HOSTS, {
    traits: { fixationMode: ['local_oscillator'] },
  }),
  // Phase 2 promotion: Cross-clause stateful instance-reuse pre-closeout check for happy_path_prolific + literal_compartmentalizer sprinters.
  guard('cross-clause-reuse-check', 'Remind prolific happy-path testers to verify reused-instance state reset after errors', UNIVERSAL_TELL_HOSTS, {
    traits: {
      specInterpretation: ['literal_compartmentalizer'],
      selfTestDiscipline: ['happy_path_prolific'],
    },
  }),
  // Opus 3-state compaction workbench bridge & subsystem diff/inventory falsification check (advanced +3/-0 on Ember 1.1 and +5/-0 on HY4.1 Flash; held off for thorough_verifier DeepSeek Flash).
  guard('workbench-compaction-bridge', 'Surface persistent workbench scripts/baselines across compaction and trigger a subsystem diff + falsification probe after green tests', HOOK_HOSTS, {
    traits: {
      selfTestDiscipline: ['happy_path_prolific', 'vacuous_runner'],
    },
  }),
  // Phase 2 promotion: Fagan disk-grounded review filtering & suggestion de-anchoring (protects deferential builders against phantom findings and untested prescriptions; kept off on skeptical sprinters so live-probed evidence and concrete fixes are preserved).
  guard('fagan-grounded-review', 'Drop contradicted phantom prose review findings and strip untested code prescriptions on deferential sprinters', ['pi', 'harness'], {
    traits: {
      feedbackStance: ['deferential'],
      buildTempo: ['sprinter'],
    },
  }),
  guard('sprinter-auto-certification',
    'Keep pre-edit Requirements-to-Test matrix decomposition on sprinters while reconstructing verification evidence automatically without manual certification rejections',
    ['pi'], {
      traits: { buildTempo: ['sprinter'] },
    }),
  guard('sprinter-closeout-spec-recall',
    'Hold pre-review finish once on long or compacted sprinter builds when the specification was not re-read since early exploration',
    UNIVERSAL_FINISH_HOSTS, {
      traits: { buildTempo: ['sprinter'] },
    }),
  guard('claim-scope-counterexample-review',
    'Order specification and diff ahead of builder claims in sprinter reviews, challenge caller/scope/entry-point/observable test gaps with live counterexamples, and require reproduced evidence on the final unreviewed pass',
    ['pi', 'harness'], {
      traits: { buildTempo: ['sprinter'] },
    }),
  guard('probe-drift-review-audit',
    'Snapshot builder tests and workbench probes before repair on sprinters and report assertion and setup/input changes to isolated review at zero builder hold turns',
    ['pi', 'harness'], {
      traits: { buildTempo: ['sprinter'] },
    }),
  guard('workbench-soft-failure-guard',
    'Track workbench and inline scratch probe runs that exit 0 while printing explicit failure markers, holding finish once if left unresolved',
    UNIVERSAL_FINISH_HOSTS, {
      traits: { buildTempo: ['sprinter'] },
    }),
  familyGuard('hoare-shared-guard', 'hoare_shared_mutable_guard', 'Show edits that change an object shared between calls', { hosts: UNIVERSAL_TELL_HOSTS }),
  familyGuard('gray-async-toctou-guard', 'gray_async_toctou_guard', 'Show a check and a write with an unlocked wait between them', { hosts: UNIVERSAL_TELL_HOSTS }),
  familyGuard('stuck-repair-tabu-ledger', 'stuck_repair_tabu_ledger', 'List the failed attempts of a repair that goes in circles', {
    hosts: UNIVERSAL_TELL_HOSTS,
    traits: { fixationMode: ['local_oscillator', 'thrash_rewriter'] },
  }),
  Object.freeze({
    id: 'meta-strip-strict-tool-mode',
    setting: 'strip_strict_tool_mode',
    summary: 'Strip strict tool-schema mode on Muse Ember requests to avoid Meta `<` truncation',
    hosts: Object.freeze(['pi']),
    defaultEnabled: true,
  }),
  guard('esm-linker-facts', 'Explain a failed import with the exports that exist', UNIVERSAL_TELL_HOSTS),
  guard('codegen-provenance', 'Name the source and the command of an edited generated file', UNIVERSAL_TELL_HOSTS, {
    excludeTraits: { buildTempo: ['marathoner', 'heavy_marathoner'] },
  }),
  // Non-vacuous test warning advanced on skeptical HY4.1 Flash and retired on deferential DeepSeek.
  guard('nonvacuous-test-guard', 'Point out a test command that passed without running a test', UNIVERSAL_TELL_HOSTS, {
    excludeTraits: { feedbackStance: ['deferential'] },
  }),
  // Affected-test finish gate reserves review until affected tests run; suppress only on heavy_marathoner.
  guard('rothermel-verify', 'Hold a finish once when affected tests did not run after the last edit', UNIVERSAL_FINISH_HOSTS, {
    excludeTraits: { buildTempo: ['heavy_marathoner'] },
  }),
  guard('trace-test-flaw-slicer', 'Add the call chain to a review finding about a test', HOOK_HOSTS, {
    excludeTraits: { directiveStyle: ['formal_algorithmic'] },
  }),
  guard('second-look-zero-import-seams',
    'Give the second look code that is linked by routes, events or tables only', ['pi', 'harness']),
  // Prompt marathoner builders with decaying context to re-read external specifications late in the build.
  guard('late-spec-recall', 'Prompt marathoner builders to re-read the specification late in the build before finishing', UNIVERSAL_FINISH_HOSTS, {
    traits: {
      buildTempo: ['marathoner', 'heavy_marathoner'],
      contextDecayProfile: ['stale_code_cache', 'constraint_dropper'],
    },
  }),
  // Establish expected behavior from the specification fresh on follow-up review rounds so prior review conclusions cannot reinforce misinterpretations.
  guard('independent-followup-review',
    'Run follow-up reviews as a fresh independent specification audit without exposing earlier review conclusions',
    ['pi', 'harness']),
  guard('review-correction-counter-derivation',
    'Require builders to independently derive expected behavior from the specification before accepting review corrections',
    ['pi', 'harness']),
  guard('certification-semantic-audit',
    'Surface certified requirement-to-test claims and on-disk test excerpts to isolated reviewers for semantic verification',
    ['pi']),
  guard('immutable-obligation-ledger',
    'Preserve verification obligations from the first accepted matrix across revisions and separate permanent tests, workbench probes, and static checks',
    ['pi']),
  guard('reconstructed-verification-evidence',
    'Reconstruct verification evidence from observed execution and hold finish once when initial obligations lack a post-edit repository runtime test run',
    ['pi'], {
      traits: { buildTempo: ['sprinter'] },
    }),
  guard('contradictory-evidence-ledger',
    'Track observed test failures, modified HEAD test expectations, selector narrowing, and unresolved finish checks across build and isolated review',
    UNIVERSAL_FINISH_HOSTS),
  guard('sibling-assumption-sweep',
    'Require reviewers and repairing builders to generalize confirmed structural defects across sibling modules sharing the same assumption',
    ['pi', 'harness']),
  guard('head-package-gate-lock',
    'Anchor stack verification to HEAD-tracked package manifests and flag untracked scratch subprojects created to satisfy gates',
    HOOK_HOSTS),
  guard('pre-review-probe-ratchet',
    'Snapshot builder tests and workbench probes before review and require specification arbitration before overwriting pre-review assertions during repair',
    ['pi', 'harness'], {
      excludeTraits: { buildTempo: ['sprinter'] },
    }),
  guard('sibling-search-tracker',
    'Track multi-file production search hits when one matched file is edited and flag uninspected or unaddressed sibling locations',
    UNIVERSAL_FINISH_HOSTS, {
      excludeTraits: { buildTempo: ['sprinter'] },
    }),
  guard('verification-integrity',
    'Distinguish checks run under temporary dependency stubs or path shims from clean verification against the project environment',
    UNIVERSAL_FINISH_HOSTS),
  guard('repetitive-new-test-breadth',
    'Surface unrun pre-existing HEAD regression tests in affected areas when verification repeatedly executes only newly created tests',
    UNIVERSAL_FINISH_HOSTS),
  guard('certification-fanout-challenge',
    'Challenge omnibus tests cited to certify numerous distinct scenarios when assertion density is insufficient and highlight fan-out claims for review',
    ['pi']),
  guard('requirement-interaction-gate',
    'Detect diagonal single-requirement test suites and require cross-requirement and multi-step lifecycle interaction tests',
    ['pi', 'harness'], {
      excludeTraits: { buildTempo: ['sprinter'] },
    }),
  guard('repair-repro-before-edit',
    'Flag production edits and shell writes during repair when no failing reproduction has run',
    HOOK_HOSTS, {
      excludeTraits: { buildTempo: ['sprinter'] },
    }),
  guard('repair-preserve-working-control',
    'Require builders to retain accumulated branch facts and a passing positive control when a repair modifies or replaces a lookup, traversal, or decision branch',
    ['pi', 'harness']),
  guard('convergent-path-agreement',
    'Prompt a multi-path or multi-pass convergence test before first finish and audit unverified overlapping passes or diamond graph propagation in review',
    ['pi', 'harness']),
  guard('snapshot-rollback-fidelity',
    'Prompt a storage-representation counterexample before first finish on mutable snapshot-and-restore code and audit accessor, embedded-instance, and durable-retry gaps in review',
    ['pi', 'harness']),
  guard('evaluator-registration-parity',
    'Cross-reference tree walkers, metadata attribute checks, and ordered map rewrites against unmodified repository evaluators and modes before first finish and in review',
    ['pi', 'harness'], {
      excludeTraits: { buildTempo: ['sprinter'] },
    }),
  guard('recursion-cutoff-audit',
    'Flag recursive budget simulators lacking shallow zero-diagnostic controls and >= 3x repair-time recursion or step cutoff inflation',
    ['pi', 'harness']),
  guard('expected-output-format-validity',
    'Parse newly generated expected, golden, and snapshot outputs when their declared format is unambiguous and require fixing the producer',
    UNIVERSAL_FINISH_HOSTS),
  guard('sibling-continuation-audit',
    'Inspect full enclosing functions when depth tracking or deferred exit is added beside an outer continuation handoff and verify sequential-sibling vs nested-breach test coverage',
    ['pi', 'harness']),
  guard('container-inheritance-audit',
    'Flag container-wide readiness gates blocking acyclic element lookups across mutually referencing containers and MRO hook traversals lacking incremental base-class invalidation parity',
    ['pi', 'harness']),
  guard('partial-load-write-set-audit',
    'Flag rollback journals restoring dirty-checking baselines wholesale alongside partial-load sets without ordered same-record read-after-write payload falsification tests',
    ['pi', 'harness'], {
      excludeTraits: { buildTempo: ['sprinter'] },
    }),
  guard('boundary-purity-audit',
    'Flag structured-stdout CLI entry points paired with subproject manifest evaluation lacking raw-stdout subprocess tests and runtime lazy imports breaking cold-interpreter module-set purity contracts',
    ['pi', 'harness']),
  guard('exception-and-cached-delegate-audit',
    'Flag explain/plan functions returning early zero/false budget stubs, mapping options omitted from live enforcement, and cached delegates lacking warm-then-nested hierarchical transform tests',
    ['pi', 'harness']),
  // Wave 9 promotions: Study 29 advanced on both DeepSeek (+5/0) and Ember (+4/0);
  // Study 28 advanced on sprinter Ember (+4/0); Study 30 advanced on marathoner DeepSeek (+4/0).
  guard('lifecycle-and-provenance-audit',
    'Flag narrow child-handler lifecycle provisioning, explicit-refresh vs implicit-lazy-load conflation, and merged explicit-vs-derived action provenance without discriminating pair tests',
    ['pi', 'harness']),
  guard('post-f0-preservation-audit',
    'Compare pre-recall and pre-review F0 production baselines against post-F0 edits on sprinters to flag cardinality collapses, optionality tightenings, and deleted rollback preservation guards',
    ['pi', 'harness'], {
      traits: { buildTempo: ['sprinter'] },
    }),
  guard('hidden-symbol-and-reason-pair-audit',
    'Flag internal stub symbol collisions in shared indexes, option-presence fallback diagnostic reasons, and asymmetric clause-polarity or synthetic-only manifest validation gaps',
    ['pi', 'harness'], {
      excludeTraits: { buildTempo: ['sprinter'] },
    }),
  // Wave 10 promotions: Study 33 advanced on both DeepSeek (+8/0, 0.42x cost/pass) and Ember (+5/0, 0.51x cost/pass);
  // Study 32 advanced on marathoner DeepSeek (+8/0, 0% control FP) while holding on sprinter Ember (ctrlFP=2/4).
  guard('required-vs-optional-review-arbitration',
    'Separate mandatory blocking review repairs from optional non-blocking interpretations and require explicit governing-clause arbitration before reversing working F0 status or boolean outcomes',
    ['pi', 'harness']),
  guard('external-consumer-contract-audit',
    'Flag sibling public entry points sharing an unverified explain/plan wrapper, fallback test-helper projections masking top-level return shapes, and .d.ts vs runtime return-field drift',
    ['pi', 'harness'], {
      excludeTraits: { buildTempo: ['sprinter'] },
    }),
  // Wave 10B promotion: Study 34 (PR #1015) advanced on marathoner DeepSeek (+4/0, 0% control FP, 0.91x cost/pass, 96->90t)
  // while holding on sprinter Ember (stock already 15/16 -> 16/16, +1 < 3 minNetGains).
  guard('displaced-hook-and-durable-roundtrip-parity',
    'Cross-check repair findings and post-review edits against coexisting outer wrapper layers, sibling lockfile/manifest serializers, and per-step durable checkpoint readers',
    ['pi', 'harness'], {
      excludeTraits: { buildTempo: ['sprinter'] },
    }),
  // Wave 11 promotion: Study 36 / Trial 3B (PR #1019) advanced on both DeepSeek (+5/0, lostF0 10->0, 0.72x cost/pass, 81->78t)
  // and Ember (+6/0, lostF0 12->0, 0.44x cost/pass, 128->99t) while preserving 8/8 valid repair controls.
  guard('late-repair-behavior-change-arbitration',
    'Require a 3-point pre-edit specification and held-constant invariant check on late or final-round behavior-altering blocking review findings',
    ['pi', 'harness']),
  // Study E advanced 3/8 -> 8/8 on marathoner DeepSeek Flash while holding on sprinter Ember due to turn caps.
  guard('discovered-path-radar',
    'Track discovered and sibling implementation paths against narrow test selectors and require verification coverage',
    UNIVERSAL_FINISH_HOSTS, {
      excludeTraits: { buildTempo: ['sprinter'] },
    }),
  guard('review-spec-omission-grounding',
    'Cross-reference incoming review findings against omitted specification override and boundary sections before repair',
    ['pi', 'harness']),
  guard('certification-retraction-audit',
    'Surface behavioral claims retracted across certification retries and unenumerated high-risk specification signals to isolated review at zero extra builder turns',
    ['pi'], {
      excludeTraits: { buildTempo: ['sprinter'] },
    }),
  guard('falsification-contract-audit',
    'Audit single-polarity blanket-rejection concurrency tests and missing public package-root exports in initial matrix, first-green test guidance, and isolated review',
    ['pi', 'harness'], {
      excludeTraits: { buildTempo: ['sprinter'] },
    }),
  guard('falsification-contract-gate',
    'Hold pre-review finish once on marathoners when spec-named public package-root exports or concurrent mixed-polarity tests are missing',
    ['pi', 'harness'], {
      excludeTraits: { buildTempo: ['sprinter'] },
    }),
  guard('representation-consumer-sweep',
    'Detect unmigrated sibling entrypoints still reading a raw representation field or method after multi-file filtering migrations',
    ['pi', 'harness'], {
      excludeTraits: { buildTempo: ['sprinter'] },
    }),
  guard('context-variation-falsification',
    'Prompt outer-parent variation, instance reuse, and read-update-write checks on hierarchical prefix or context-propagation diffs',
    ['pi', 'harness'], {
      excludeTraits: { buildTempo: ['sprinter'] },
    }),
  guard('test-setup-weakening-audit',
    'Surface FAIL-to-PASS test-setup deletions and rollback or cascade masking risks to isolated review at zero extra builder turns',
    ['pi', 'harness'], {
      excludeTraits: { buildTempo: ['sprinter'] },
    }),
  // Study 38 promotion: double advance on DeepSeek Flash (6/16 -> 14/16) and Muse Ember 1.1 (6/16 -> 15/16), 0 losses, 0 safety-control regressions.
  guard('post-panic-operator-sibling-sweep',
    'After a runtime comparison, hashing, serialization, or ordering panic and semantic operator replacement, scan modified production files for remaining sites using the old expression',
    HOOK_HOSTS),
  // Study 39 promotion: 36/36 (100%, 216/216 checks) on Trial 2 v2 (advance on DeepSeek Flash 14/18 -> 18/18, +4 ceiling-capped 18/18 on Muse Ember 1.1, 0 losses, 1.19% archive FP rate across 252 6/6 patches).
  guard('independent-observer-review-audit',
    'Before isolated review passes a deceptive-green diff, flag observer-sensitive contracts lacking independent-observer test coverage or mutated baseline test expectations',
    ['pi', 'harness']),
]);
const BY_ID = new Map(BUILTIN_GUARDS.map((entry) => [entry.id, entry]));

export const isGuardId = (id) => BY_ID.has(id);

/** Whether a guard runs, and what decided it: `disabled_rules`, default off, model traits, model family, or default. */
function guardState(entry, { model = null, disabledRules = [] }) {
  const { id, setting, defaultEnabled = true, traits = null, excludeTraits = null } = entry;
  if (disabledRules.includes(id)) return { enabled: false, source: 'disabled_rules' };
  if (!defaultEnabled) return { enabled: false, source: 'disabled by default' };
  if (setting) {
    const { settings, active } = resolveFamilyPolicy(model);
    if (settings[setting] === true) {
      return { enabled: true, source: active.find((policy) => policy.setting === setting)?.source ?? 'model family' };
    }
    if (traits && matchesModelTraits({ traits }, model)) {
      return { enabled: true, source: 'model traits' };
    }
    return { enabled: false, source: 'model family' };
  }
  if (excludeTraits && !matchesModelTraits({ excludeTraits }, model)) {
    return { enabled: false, source: 'model traits' };
  }
  if (traits) {
    return { enabled: matchesModelTraits({ traits }, model), source: 'model traits' };
  }
  return { enabled: true, source: 'default' };
}

/**
 * Whether a built-in guard runs for this model. `disabledRules` turns it off. Otherwise its default
 * decides, which for some guards depends on behavioral traits or model family.
 */
export function isGuardEnabled(id, options = {}) {
  const entry = BY_ID.get(id);
  if (!entry) throw new Error(`Unknown built-in guard "${id}"`);
  return guardState(entry, options).enabled;
}

/** The guards of one host for `modulator explain`. Without a model, an opt-in family/trait guard has `enabled: null`. */
export function describeGuards({ adapterId, model = null, disabledRules = [] }) {
  return BUILTIN_GUARDS.filter(({ hosts }) => !hosts || hosts.includes(adapterId)).map((entry) => {
    const { enabled, source } = guardState(entry, { model, disabledRules });
    const families = DEFAULT_FAMILY_POLICIES.find(({ setting }) => setting === entry.setting && setting)?.families;
    const optInDependsOnModel = Boolean(families || entry.traits);
    return {
      id: entry.id,
      summary: entry.summary,
      source,
      ...(families ? { families } : {}),
      ...(entry.traits ? { traits: entry.traits } : {}),
      ...(entry.excludeTraits ? { exclude_traits: entry.excludeTraits } : {}),
      enabled: optInDependsOnModel && !model && (source === 'model family' || source === 'model traits') ? null : enabled,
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
  'independent-followup-review',
  'review-correction-counter-derivation',
  'certification-semantic-audit',
  'immutable-obligation-ledger',
  'contradictory-evidence-ledger',
  'sibling-assumption-sweep',
  'head-package-gate-lock',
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
