// Wire the rule engine to the harness loop through the Pi hook controller,
// which has no Pi imports of its own.
import { loadBehavioralProfileOverrides } from '../config/behavioral-profiles.mjs';
import { isGuardEnabled, resolveQuietBuildDisabledRules } from '../config/builtin-guards.mjs';
import { loadModelProfiles } from '../config/model-profiles.mjs';
import { resolveWitnessModel } from '../config/user-config.mjs';
import {
  buildPiAdapterCapabilities,
  createPiAdapter,
  createPiHookController,
  evaluateSpecProbesAtFinish,
  prepareSpecProbes,
  replaySpecVerifierAfterRepair,
  resolveSpecVerifierConfig,
} from '../adapters/pi/index.mjs';
import { searchInSession } from '../adapters/pi/witness.mjs';
import { computePackDigest } from '../contracts/index.mjs';
import { createEngine } from '../core/index.mjs';
import { createDefaultRegistry } from '../detectors/index.mjs';
import { fileCheckRules } from '../adapters/stack-session.mjs';
import { createTrustStore, discoverPacks, enginePackOptions, resolvePacks } from '../packs/index.mjs';

// The harness's `bash` tool already stops every command after 120 seconds by default.
const NOT_APPLICABLE = ['limit-root-search-time', 'limit-test-time', 'limit-command-time'];
// Both rules advise on tools or batching that a bash-only loop does not have.
const NEEDS_FILE_TOOLS = ['use-edit-tools', 'batch-calls'];
// Detectors that need only the messages. After a session without saved events, the
// earlier state of every other rule is unknown.
const DECIDED_BY_MESSAGES = new Set([
  'always', 'broad_traversal_blocked', 'edit_applied', 'edit_did_not_match', 'edit_succeeded', 'native_edit',
  'path_found', 'path_not_found', 'shell_rewrote_source', 'single_call_streak', 'single_lookup_streak',
  'batched_turn', 'long_shell_output', 'output_over',
]);
// Default to two passes (initial review + repair verification), matching Pi.
// Reserve one extra pass when --second-look is configured so a repair after it can still be reviewed.
const REVIEW_PASSES = 2;

// The bundled review rule skips some models by name. Nobody watches this session,
// so review every build and repair. A team pack is approved by digest and stays as written.
function reviewEveryBuild(loaded, maxPasses) {
  if (loaded.layer !== 'universal') return loaded;
  const pack = structuredClone(loaded.pack);
  for (const rule of pack.rules) {
    if (!rule.do?.review) continue;
    delete rule.when.model;
    rule.limit = { ...rule.limit, per_session: maxPasses };
  }
  pack.digest = computePackDigest(pack);
  return { ...loaded, pack, digest: pack.digest };
}

/**
 * `createReviewWorkspace({ cwd, ... })` lets a host supply the reviewer's copy of the build. It must
 * return synchronously, like `createIsolatedWorkspace` in `../adapters/pi/isolated-review.mjs`:
 * - Before the review starts, read `const { git } = captureGitObservation(cwd)` in the build.
 *   Return `gitDirty: git?.dirty`, `headSha: git?.head_sha ?? null` and
 *   `diffSha256: git?.diff_sha256 ?? null`. A pass counts only if these values still match
 *   afterwards. Without `gitDirty`, Modulator does not check for changes.
 * - `kind` (`git_worktree` or `snapshot`), `workspacePath`, `containerPath`, `projectRoot` and
 *   `omittedLinks`, which describe the copy to the `reviewRunner`.
 * - `cleanup()`, which removes the copy. It is always called, and its result is not awaited.
 */
export async function startModulator({
  role, mode, preset = 'default', cwd, repoPath, stacks, stateDir, scratchDir, workbenchDir = null, model, sessionId, reviewDepth, reviewRunner, onDelivery, onWarning, onUserSteer = null,
  fileTools = false, saved = null, selfReview = true, hasSecondLook = false, createReviewWorkspace, opinions = [], disabledRules: extraDisabledRules = [],
  specVerifier: specVerifierOption = null, specVerifierModel = null, specPath = null, behavioralProfiles = undefined,
  useUserConfig = false, configEnv = process.env, task = '', verifierLimits = null, verifierSearch = undefined,
}) {
  const maxPasses = REVIEW_PASSES + (hasSecondLook ? 1 : 0);
  if (reviewDepth === 0) {
    loadBehavioralProfileOverrides(repoPath, configEnv, onWarning, {
      setting: behavioralProfiles !== undefined ? behavioralProfiles : (useUserConfig ? undefined : null),
    });
  }
  const registry = createDefaultRegistry();
  const discovered = discoverPacks({ repoPath, stacks, opinions, registry, includeFailedTeamPacks: true });
  discovered.packs = discovered.packs.map((loaded) => reviewEveryBuild(loaded, maxPasses));
  const baseDisabledRules = [...new Set([
    ...NOT_APPLICABLE,
    ...(fileTools ? [] : NEEDS_FILE_TOOLS),
    ...(discovered.config?.disabled_rules ?? []),
    ...extraDisabledRules,
  ])];
  const quietBuild = preset === 'quiet' && role === 'build' && reviewDepth === 0;
  const disabledRules = quietBuild
    ? resolveQuietBuildDisabledRules(discovered.packs, baseDisabledRules)
    : baseDisabledRules;
  const effectiveSelfReview = quietBuild ? false : selfReview;
  const resolution = resolvePacks(discovered.packs, {
    registry,
    capabilities: buildPiAdapterCapabilities({
      budgets: { retries: { max_review_passes_per_session: maxPasses } },
    }),
    trustStore: createTrustStore({ stateDir }),
    repoPath,
    interactive: false,
    disabledRules,
    model,
    repoBudgets: discovered.config?.budgets ?? null,
    sessionId,
  });
  if (!discovered.ok || !resolution.ok) {
    throw new Error(`Modulator packs failed to activate: ${[...new Set([...discovered.errors, ...resolution.errors])].join('; ')}`);
  }
  for (const warning of resolution.warnings ?? []) onWarning(warning);

  const budgets = resolution.effectiveBudgets.effective;
  const adapter = createPiAdapter({
    cwd, scratchDir, registry, mode, reviewRunner, budgets, allowReviewCalls: effectiveSelfReview, createReviewWorkspace,
    attachedSpec: () => (task ? { markdown: task } : null),
    // The controller replays saved reviews into the engine without delivering them again.
    initialAccounting: { reviewPasses: saved?.events.filter(event => event.review_result).length ?? 0 },
  });
  const engine = createEngine({
    modelProfiles: useUserConfig && !quietBuild ? loadModelProfiles('harness', repoPath, registry, configEnv, onWarning) : [],
    ...enginePackOptions(discovered, resolution),
    disabledRules,
    registry,
    capabilities: adapter.getCapabilities(),
  });
  const gates = new Set(resolution.activeRules.filter(({ rule }) => rule.if_ignored?.refuse).map(({ rule }) => rule.id));
  let openGates = [];
  const events = [];
  const specVerifierCfg = reviewDepth > 0 || role !== 'build'
    ? null
    : resolveSpecVerifierConfig(
        typeof specVerifierOption === 'string'
          ? { mode: specVerifierOption, model: specVerifierModel }
          : specVerifierOption,
      );
  const specVerifier = !specVerifierCfg ? null : {
    mode: specVerifierCfg.mode,
    modelReference: specVerifierCfg.modelReference,
    // The harness applies repository limits and checks the turn budget before onTurnStart.
    startOnTurn: true,
    async prepare({ buildModel, ...params }) {
      const { spend, signal, remainingMs } = verifierLimits?.() ?? {};
      if (spend && spend.usd >= spend.limit) return { status: 'skipped', skipped: 'the spending limit was reached' };
      if (remainingMs <= 0 || signal?.aborted) return { status: 'skipped', skipped: 'the run ended' };
      const result = await prepareSpecProbes({
        ...params,
        signal: signal ? AbortSignal.any([signal, params.signal]) : params.signal,
        remainingMs: Math.min(params.remainingMs, remainingMs ?? Infinity),
        runSearch(request) {
          // The builder can spend the remaining budget while intake copies the checkout.
          request.signal.throwIfAborted();
          if (spend && spend.usd >= spend.limit) return { error: 'the spending limit was reached' };
          return (verifierSearch ?? searchInSession())(request);
        },
        model: resolveWitnessModel(specVerifierCfg.modelReference, buildModel) || buildModel,
        buildModel,
        inspectCandidate: specVerifierCfg.mode === 'finish',
        scratchDir,
        reviewDepth,
        task,
      });
      if (spend) spend.usd += result.usage?.spend_usd ?? 0;
      return result;
    },
    evaluate: (prepared, params) => evaluateSpecProbesAtFinish(prepared, { ...params, task }),
    replay: (heldState, params) => replaySpecVerifierAfterRepair(heldState, params),
  };
  const controller = createPiHookController({
    adapter, engine, cwd, role, mode, reviewDepth, onDelivery, onWarning, onUserSteer, disabledRules, specVerifier,
    getSpecText: reviewDepth > 0 ? null : () => task ?? null,
    retainEvents: false,
    fixHelp: null,
    rejectionHelp: 'Write one line per rejection in your final reply. For a requirement conflict use Rejected <number>: "<exact words from the task>". For a factual error use Rejected <number> evidence: <path>:<line>: <exact source text, 8+ characters>. The user must verify your interpretation.',
    // Modulator refuses once per unresolved state, then accepts the finish and
    // retires what was open. Record it first: an unattended run must not
    // report an ignored gate as success.
    onEvent(event) {
      if (role === 'build') events.push(structuredClone(event));
      if (mode !== 'active' || event.type !== 'finish' || event.finish_status !== 'accepted') return;
      openGates = [...new Set(engine.getOpenObligations(sessionId).map(open => open.rule_id).filter(id => gates.has(id)))];
    },
    observeElixir: resolution.activeRules.some(({ rule }) =>
      rule.when?.detector === 'elixir_source_edited' ||
      rule.expect?.detector === 'elixir_compile_or_test_passed_for_head'),
    fileRules: fileCheckRules(resolution.activeRules),
    scratchDir,
    workbenchDir,
    getSpecPath: specPath ? () => specPath : null,
    observeTypeScript: resolution.activeRules.some(({ rule }) =>
      ['ts_source_edited', 'node_esm_ts_import_error'].includes(rule.when?.detector) ||
      ['ts_typecheck_passed_for_head', 'esm_import_fixed_cleanly'].includes(rule.expect?.detector)),
  });
  await controller.onSessionStart({ session_id: sessionId, role, mode, model, review_depth: reviewDepth }, { cwd });
  const start = {};
  await controller.onBeforeAgentStart(start);
  const lastReview = saved ? controller.restore(saved.events, saved.turns) : null;
  openGates = [];

  /** Rules whose state from before this run is not known. */
  function unrestoredChecks() {
    // Without an earlier final reply there was no finish attempt and no self-review.
    const mayHaveFinished = saved.messages.some(({ role: from, content }) =>
      from === 'assistant' && !content.some(block => block.type === 'toolCall'));
    const open = new Set(engine.getOpenObligations(sessionId).map(({ rule_id }) => rule_id));
    const checks = resolution.activeRules.filter(({ rule }) => {
      const { event, detector, role: roles } = rule.when;
      if (event === 'start' || (roles && ![roles].flat().includes(role))) return false;
      // What a pending import fix must match is not part of the events.
      if (saved.observed) return rule.expect?.detector === 'esm_import_fixed_cleanly' && open.has(rule.id);
      if (event === 'finish' && !mayHaveFinished) return false;
      return Boolean(rule.expect?.command) ||
        [detector, rule.expect?.detector].some(name => name && !DECIDED_BY_MESSAGES.has(name));
    }).map(({ rule }) => rule.id);
    // Events retain findings but lack the pre-review assertion text and reproduction history.
    if (role === 'build' && mode === 'active' && lastReview?.verdict === 'needs-fix') {
      for (const id of ['pre-review-probe-ratchet', 'repair-repro-before-edit']) {
        if (isGuardEnabled(id, { model, disabledRules })) checks.push(id);
      }
    }
    return checks;
  }

  return {
    controller, disabledRules,
    parentLimits: budgets.parent_task_limits,
    // Restored review results are replayed into the same event list.
    canReviewAgain: () => events.filter(event => event.review_result).length <
      Math.min(maxPasses, budgets.retries.max_review_passes_per_session),
    reviewRequired: mode === 'active' && effectiveSelfReview && resolution.activeRules.some(
      ({ pack_layer, rule }) => pack_layer === 'universal' && rule.id === 'fresh-self-review',
    ),
    startText: Object.values(start.systemPromptOptions?.sections ?? {}).join('\n\n'),
    openGates: () => openGates,
    lastReview,
    unrestoredChecks: saved?.turns && mode !== 'off' ? unrestoredChecks() : [],
    events: mode === 'off' ? null : events,
  };
}
