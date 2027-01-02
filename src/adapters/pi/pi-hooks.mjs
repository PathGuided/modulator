// Pi Lifecycle Hook Binder for Pi Modulator v2.
// Observes Pi hooks (`session_start`, `model_select`, `input`, `before_agent_start`,
// `turn_start`, `turn_end`, `tool_call`, `tool_result`, finish/completion tool,
// `agent_before_settle`, cancellation/timeout), emits schema-validated v2 Events
// with adapter-captured observations, delivers Engine decisions through the Pi adapter,
// and reports actual delivery outcomes back to `engine.reportDelivery(...)`.

import { lstatSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { stackFileFacts } from '../stack-signals.mjs';
import { frameworkFacts } from '../framework-context.mjs';
import { canonicalizeRepoPath } from '../../packs/local-files.mjs';
import {
  ISOLATED_REVIEW_PHASE,
  ROLE_SET,
  RUN_MODE_SET,
  SCHEMA_VERSIONS,
  validateEvent,
} from '../../contracts/index.mjs';
import { captureReviewScope, markHead } from './session-commits.mjs';
import {
  analyzeVerificationCommand,
  captureGitObservation,
  captureObservationsForEvent,
  captureOutputSummary,
  captureStackObservations,
  checkoutRoot,
  findRetiredScratchTestChecks,
  formatObservationBytes,
  hasTestFileTargets,
  isGitDiffCommand,
  isPathOutsideCheckout,
  projectPath,
  resolveInsideCheckout,
  runGit,
  sha256Prefixed,
} from './observations.mjs';
import { citesSource, describeFinding, effectiveReviewVerdict, explainRequirementQuoteFailure, explainSourceCitationFailure, findingsToAnswer, hasOnlyVacuousEffectiveBlockers, listFindings, priorRepairFindings, quotesRequirement, REVIEW_OPT_OUT_REASON, withoutFindingDetails } from './isolated-review.mjs';
import {
  classifyVerificationCommandEvidence,
  extractVerificationCommandFacts,
  formatPlannedModeScopeGapHold,
  reconstructVerificationLedger,
} from '../../junior-protocol.mjs';
import { isVacuousBlockingFinding, reviewFinishFields, splitThinking } from './spawn-review.mjs';
import {
  findSemanticEqualityCandidatesInText,
  formatBuilderSemanticEqualityNote,
} from './semantic-equality-audit.mjs';
import { resolveWitnessModel } from '../../config/user-config.mjs';
import { GENERIC_RECHECK_PROMPT } from './spec-verifier.mjs';
import { formatReplayMessage, formatWitnessMessage, oneLine } from './witness.mjs';
import { isGuardEnabled } from '../../config/builtin-guards.mjs';
import { reviewTestScopeRefusal } from '../../review-test-scope.mjs';

import { createStackSession, finishStackEvidence } from '../stack-session.mjs';
import { readShellCommand, RE_SHELL_REWRITE, SHELL_TOOLS } from '../../detectors/helpers.mjs';
import {
  exitCodeProves, parseJvmTestInvocation, parseShellCommand, powerShellToPosix, readPowerShellResult, readTestSummary, reportsNoJvmTests,
  splitShellCommand, testCaseName, testCheckKey,
} from '../../shell-command.mjs';
import { PARENT_LIMIT_REASONS, describeUnresolvedChecks, stopsReviews } from '../unresolved-checks.mjs';
import { formatModulatorNotes } from '../reminder-format.mjs';
import {
  adjustReadWindowsAfterEdit,
  buildUnreadCoherenceNote,
  readBoundedCheckoutText,
  recordDeliveredRead,
  recordWrittenText,
} from './unread-coherence.mjs';
import { buildEsmLinkerFactsNote } from './esm-linker-facts.mjs';
import { GENERATED_EDIT_RULE_PACKS, resolveCodegenProvenance } from './codegen-provenance.mjs';
import { buildStage1ConflictNote } from './conflict-diff3.mjs';
import { buildNonVacuousTestNote, reportsZeroTests } from './nonvacuous-test-guard.mjs';
import { buildExceptionContractNote } from './exception-contract-guard.mjs';
import { buildFisheyeOutlineNote, computeFisheyeReadSnap } from './fisheye-read.mjs';
import { buildJsonWireBoundaryNote } from './json-wire-guard.mjs';
import { buildHttpRouteContractNote } from './http-route-guard.mjs';
import { buildPubSubContractNote } from './pubsub-guard.mjs';
import { buildRetrySideEffectNote } from './retry-guard.mjs';
import { buildSchemaQueryCouplingNote } from './schema-query-guard.mjs';
import { buildAcquireReleaseExitNote } from './acquire-release-guard.mjs';
import { buildDimensionalSeamNote } from './dimensional-guard.mjs';
import {
  classifyModuleVerificationScope,
  classifyVerifiedTestsFromCommand,
  createPassingSelectionRetentionTracker,
  detectUnavailableTestServices,
  explainRothermelVerifyGate,
  extractSearchTestHitPaths,
  moduleCoveredByVerification,
  sourceChangedSinceCheck,
} from './rothermel-verify.mjs';
import { buildHoareSharedMutableNote } from './hoare-shared-guard.mjs';
import { buildCrossFileSinkTaintNote } from './sink-taint-guard.mjs';
import { buildTraceTestFlawSliceNote, formatProductionCallChainSlices } from './trace-test-flaw-slicer.mjs';
import { buildGrayAsyncToctouNote } from './gray-toctou-guard.mjs';
import { buildReturnShapeConsumerNote } from './return-shape-guard.mjs';
import { buildZeroHitSearchFallbackNote, extractZeroHitSearchQuery } from './zero-hit-search-fallback.mjs';
import { buildOchiaiFailingTestNote } from './ochiai-test-triage.mjs';
import { buildTimeoutLivenessNote } from './timeout-liveness-triage.mjs';
import { buildCharnovOscillationSnapshot } from './charnov-oscillation-reset.mjs';
import { buildCrossClauseReuseNote } from './cross-clause-reuse-check.mjs';
import {
  buildCallerFrameMutationNote,
  buildUnverifiedCallerReferenceTestNote,
} from './caller-frame-guard.mjs';
import {
  WORKBENCH_MANIFEST_MARK,
  buildCompactionWorkbenchBlock,
  buildWorkbenchFalsificationNote,
  provisionWorkbenchDir,
} from './workbench-falsifier.mjs';
import { createLateSpecRecallTracker } from './late-spec-recall.mjs';
import { createContradictoryEvidenceTracker, isBaselineTestFilePath } from './contradictory-evidence.mjs';
import { createProbeRatchet } from './probe-ratchet.mjs';
import { createSiblingSearchTracker } from './search-ledger.mjs';
import { createVerificationIntegrityTracker } from './verification-integrity.mjs';
import { analyzeRequirementInteractions, createInteractionCoverageTracker } from './interaction-coverage.mjs';
import { createRepairReproGate, extractBashWrittenProductionPaths } from './repair-repro-gate.mjs';
import { createDiscoveredPathRadar } from './discovered-path-radar.mjs';
import {
  analyzeFalsificationAndPublicContracts,
  createFalsificationContractTracker,
} from './falsification-contract-audit.mjs';
import {
  analyzeRepresentationConsumerSweep,
  createRepresentationConsumerTracker,
} from './representation-consumer-sweep.mjs';
import {
  analyzeContextVariationFalsification,
  createContextVariationTracker,
} from './context-variation-audit.mjs';
import { createSetupWeakeningTracker } from './setup-weakening-audit.mjs';
import { createWorkbenchSoftFailureTracker } from './workbench-soft-failure.mjs';
import {
  analyzeConvergentPathAgreement,
  createConvergentPathTracker,
} from './convergent-path-agreement.mjs';
import {
  analyzeSnapshotRollbackFidelity,
  createSnapshotRollbackTracker,
} from './snapshot-rollback-fidelity.mjs';
import {
  analyzeEvaluatorRegistrationParity,
  createEvaluatorParityTracker,
} from './evaluator-registration-parity.mjs';
import {
  analyzeRecursionCutoffAndSymbolicStop,
  createRecursionCutoffTracker,
} from './recursion-cutoff-audit.mjs';
import {
  analyzeExpectedOutputFormat,
  createExpectedOutputFormatTracker,
} from './expected-output-format.mjs';
import {
  analyzeSiblingContinuationScope,
  createSiblingContinuationTracker,
} from './sibling-continuation-audit.mjs';
import {
  analyzeContainerGateAndInheritanceInvalidation,
  createContainerInheritanceTracker,
} from './container-inheritance-audit.mjs';
import {
  analyzePartialLoadWriteSet,
  createPartialLoadWriteSetTracker,
} from './partial-load-write-set-audit.mjs';
import {
  analyzeBoundaryPurityAndStdoutContract,
  createBoundaryPurityTracker,
} from './boundary-purity-audit.mjs';
import {
  analyzeExceptionScopeAndCachedDelegate,
  createExceptionAndCachedDelegateTracker,
} from './exception-and-cached-delegate-audit.mjs';
import {
  analyzeLifecycleAndProvenance,
  createLifecycleAndProvenanceTracker,
} from './lifecycle-and-provenance-audit.mjs';
import {
  analyzePostF0PreservationDelta,
  createPostF0PreservationTracker,
} from './post-f0-preservation-audit.mjs';
import {
  analyzeHiddenSymbolAndReasonPair,
  createHiddenSymbolAndReasonPairTracker,
} from './hidden-symbol-and-reason-pair-audit.mjs';
import {
  analyzeExternalConsumerContract,
  createExternalConsumerContractTracker,
} from './external-consumer-contract-audit.mjs';
import {
  createPanicOperatorSweepTracker,
  extractChangedLineSlices,
} from './panic-operator-sweep.mjs';
import {
  analyzeIndependentObserverGaps,
} from './independent-observer-audit.mjs';

const MAX_GUARD_NOTES = 4; // In a session, for each guard.
/** Built-in guards that compare the text before and after an edit, in the order of their notes. */
const EDIT_GUARDS = Object.entries({
  'exception-contract-guard': buildExceptionContractNote,
  'return-shape-guard': buildReturnShapeConsumerNote,
  'json-wire-guard': buildJsonWireBoundaryNote,
  'http-route-guard': buildHttpRouteContractNote,
  'pubsub-contract-guard': buildPubSubContractNote,
  'retry-idempotency-guard': buildRetrySideEffectNote,
  'schema-query-guard': buildSchemaQueryCouplingNote,
  'acquire-release-guard': (cwd, path, _, next) => buildAcquireReleaseExitNote(cwd, path, next),
  'dimensional-guard': buildDimensionalSeamNote,
  'hoare-shared-guard': (cwd, path, _, next) => buildHoareSharedMutableNote(cwd, path, next),
  'caller-frame-mutation-guard': buildCallerFrameMutationNote,
  'sink-taint-guard': buildCrossFileSinkTaintNote,
  'gray-async-toctou-guard': buildGrayAsyncToctouNote,
});
const NOT_AFTER_WRITE = new Set(['exception-contract-guard', 'return-shape-guard', 'json-wire-guard']);

const RE_VERIFY_CMD =
  /(?:^|[\s;&|])(?:node|tsx|ts-node|bun|deno|npm|pnpm|yarn|npx|vitest|jest|mocha|pytest|python3?|uv|go|cargo|mix|elixir|tsc|eslint|ruff|mypy|make)\b/i;
const RE_VERIFY_ERR =
  /\b(?:AssertionError|TypeError|ReferenceError|SyntaxError|RangeError|ERR_ASSERTION|ERR_MODULE_NOT_FOUND|CompileError|UndefinedFunctionError|MatchError|FunctionClauseError|KeyError|ValueError|AttributeError|ImportError|FAIL|FAILED|TS\d{4,5})\b|\bpanic:|\berror\[E\d+\]|✖|not ok\s+\d+|---\s+FAIL:/i;

// `ℹ fail 0`, `0 errors` and the source line that Node prints above an uncaught error say nothing about the failure.
const RE_NOT_THE_ERROR = /\b(?:fail(?:ed|ures?)?|errors?):?\s+0\b|\b0\s+(?:fail(?:ed|ures?)?|errors?)\b|^triggerUncaughtException\($/gi;

function firstErrorLine(rawText) {
  if (typeof rawText !== 'string') return '';
  const lines = rawText.split('\n').map((line) => line.trim()).filter(Boolean);
  const at = lines.findIndex((line) =>
    /(?:error|fail|failed|assert|expected|actual|exception|panic|✖|not ok|--- FAIL)/i.test(line.replace(RE_NOT_THE_ERROR, '')));
  if (at < 0) return '';
  // `Expected values to be strictly equal:` has the values on the next line.
  return (lines[at].endsWith(':') && lines[at + 1] ? `${lines[at]} ${lines[at + 1]}` : lines[at]).slice(0, 140);
}

const RE_SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const RE_PHASE = /^[a-z0-9][a-z0-9._:-]{0,63}$/;
const CUT_OFF_ENTRY = 'modulator-cut-off-reply';
export const REMINDER_MESSAGE_TYPE = 'modulator-reminder';
const MAX_CUT_OFF_CONTINUATIONS = 2; // Per session. Each one is an extra paid request.
// Pi reports a stopped command only as the last line of an error without an exit code.
const RE_COMMAND_TIMED_OUT = /(?:^|\n)Command timed out after [\d.]+ seconds(?:\. The shell exited with code [^\n]*)?$/;

export {
  createPiEventStore,
  defaultEventsDir,
  safeSessionEventsFileName,
} from './event-store.mjs';

const START_MESSAGE_TYPE = 'modulator-start';

/** Details of the messages with start rules in a list of Pi session entries. */
function startMessages(entries = []) {
  return entries.flatMap(entry =>
    entry.type === 'custom_message' && entry.customType === START_MESSAGE_TYPE && Array.isArray(entry.details?.rule_ids)
      ? [entry.details] : []);
}

/** What can hold a reminder in a list of Pi session entries: the tool results and the start messages. */
function reminderCarriers(entries) {
  return new Set([
    ...startMessages(entries).map(({ role }) => `start:${role}`),
    ...entries.flatMap(({ type, customType, details, message }) => {
      if (type === 'custom_message' && customType === REMINDER_MESSAGE_TYPE && Array.isArray(details?.call_ids)) {
        return details.call_ids.map((id) => `steer:${boundedCallId(id)}`);
      }
      return type === 'message' && message.role === 'toolResult' ? [`call:${boundedCallId(message.toolCallId)}`] : [];
    }),
  ]);
}

function hasWorkbenchManifest(entries) {
  return entries.some((entry, index) => {
    // Pi projects only the latest summary, even if older checkpoints are retained.
    if (entry.type === 'compaction') {
      return index === 0 && entry.summary?.includes(WORKBENCH_MANIFEST_MARK);
    }
    const content = entry.message?.content ?? entry.content;
    return extractTextFromContent(content).includes(WORKBENCH_MANIFEST_MARK);
  });
}

// A shared prefix must not merge two long provider call IDs.
export function boundedCallId(id) {
  const value = String(id);
  return value.length > 128 ? sha256Prefixed(value) : value;
}

// Refresh reruns so a frequently used check stays in the bounded history.
function rememberPassingCommand(history, command) {
  history.delete(command);
  history.add(command);
  if (history.size > 200) history.delete(history.values().next().value);
}

// null means no edit. An empty string means no proven pass after the last edit.
function passingTailAfterEdit(command, cwd) {
  const list = splitShellCommand(command);
  if (!list) return readShellCommand(command).edits === null ? null : '';
  const edit = list.commands.findLastIndex(({ text }, index) => {
    // A literal search for a write call is not an inline script.
    if (!list.nested && /^(?:grep|rg|git grep)\s/.test(text)) return false;
    if (readShellCommand(text).edits === null) return false;
    // A simple redirect can name a report outside the checkout. Don't resolve
    // relative paths against the session directory after another command.
    const target = /^(?:echo|printf|cat)\s[^>]*>>?\s*([./][\w./-]*)$/.exec(text)?.[1];
    return !target || index > 0 || !isPathOutsideCheckout(resolve(cwd, target), checkoutRoot(cwd));
  });
  if (edit < 0) return null;
  const next = list.commands[edit + 1];
  // Check the whole list before dropping its prefix. An early exit or a fallback
  // can make a skipped check look successful when read in isolation.
  if (!next || list.nested || list.commands.some(({ operator }) => ['||', '|', '&'].includes(operator)) ||
      !exitCodeProves(command, command)) return '';
  return command.slice(next.start);
}

// Recognize direct JVM test invocations for guidance only. They do not certify
// affected-file coverage for the separate finish gate.
function isJvmTestCommand(command, output) {
  const segment = parseShellCommand(command)?.segments.at(-1);
  if (!segment || segment.masked || segment.expands || segment.dynamicPath) return false;
  return Boolean(parseJvmTestInvocation(segment.tokens)) && !reportsNoJvmTests(output.split(/\r?\n/));
}

// The general coverage classifier accepts compile-only checks. For first-green
// guidance, a recognized native command must actually run tests.
function isAuditTestCommand(command, cwd, output) {
  const segment = parseShellCommand(command)?.segments.at(-1);
  if (segment && !segment.masked && !segment.expands && !segment.dynamicPath) {
    const start = segment.tokens.findIndex(token => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(token));
    const [tool, sub, ...args] = segment.tokens.slice(start);
    if (tool === 'cargo' && (sub === 'test' || (sub === 'nextest' && args[0] === 'run'))) {
      return !args.some(arg => /^(?:--no-run|--list|--help|-h)$/.test(arg));
    }
    if (tool === 'go' && sub === 'test') {
      return !args.some(arg => /^--?(?:c|n|h|help|list(?:=.*)?)$/.test(arg));
    }
    if (tool === 'make') {
      return !segment.tokens.some(arg => /^(?:-n|--dry-run|--just-print|--recon)$/.test(arg)) &&
        extractVerificationCommandFacts(segment.raw, { cwd }).some(fact => fact.runner.startsWith('make '));
    }
    if (tool === 'mix' && sub === 'test') return !args.includes('--help');
  }
  return classifyVerifiedTestsFromCommand(command, cwd).isTestRun || isJvmTestCommand(command, output);
}

function normalizeUsage(usage) {
  const result = {};
  if (!usage) return result;
  const fields = {
    input_tokens: usage.input_tokens ?? usage.input,
    output_tokens: usage.output_tokens ?? usage.output,
    cache_read_tokens: usage.cache_read_tokens ?? usage.cacheRead,
    cache_write_tokens: usage.cache_write_tokens ?? usage.cacheWrite,
    spend_usd: usage.spend_usd ?? usage.cost?.total,
    elapsed_ms: usage.elapsed_ms,
  };
  for (const [key, value] of Object.entries(fields)) {
    if (Number.isFinite(value) && value >= 0) result[key] = key === 'spend_usd' ? value : Math.floor(value);
  }
  return result;
}

function sanitizeSessionId(raw, fallback = 'pi-session') {
  const cleaned = String(raw ?? '').replace(/[^A-Za-z0-9._:-]/g, '-').replace(/^[^A-Za-z0-9]+/, '');
  const out = cleaned.slice(0, 128);
  return RE_SESSION_ID.test(out) ? out : fallback;
}

function sanitizePhase(raw, fallback = 'chat') {
  const cleaned = String(raw ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9._:-]/g, '-')
    .replace(/^[^a-z0-9]+/, '');
  const out = cleaned.slice(0, 64);
  return RE_PHASE.test(out) ? out : fallback;
}

function extractTextFromContent(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((block) => block && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n');
}

export function extractPathFromInput(input, cwd = null) {
  if (!input || typeof input !== 'object') return undefined;
  const candidate = input.path ?? input.file ?? input.file_path ?? input.target;
  if (typeof candidate !== 'string' || !candidate.length) return undefined;
  return (cwd ? projectPath(cwd, candidate) : candidate).slice(0, 4096);
}

export function extractCommandFromInput(toolName, input) {
  if (!input || typeof input !== 'object') return undefined;
  if (toolName !== 'bash' && typeof input.command !== 'string') return undefined;
  return typeof input.command === 'string' && input.command.length > 0
    ? input.command.slice(0, 32768)
    : undefined;
}

const RE_SEARCH_OR_LIST_SHELL_CMD =
  /\b(?:git\s+grep|git\s+ls-files|rg|ripgrep|egrep|fgrep|grep|find|fd|ls)\b/;

// Rules and checks know one shell tool, `bash`. Pi's `powershell` takes the same input and returns
// the same result, so only its commands need another reading.
function shellToolName(hostTool) {
  return hostTool === 'powershell' ? 'bash' : hostTool;
}

/** The command in the syntax that the checks read, or null when its effect is not known. */
function readableCommand(hostTool, command) {
  return hostTool === 'powershell' && command ? powerShellToPosix(command) : command ?? null;
}

function syncMutatedInput(target, normalized) {
  for (const key of Object.keys(target)) {
    if (!Object.hasOwn(normalized, key)) {
      delete target[key];
    }
  }
  for (const [key, value] of Object.entries(normalized)) {
    target[key] = value;
  }
}

function formatModelLabel(model) {
  if (!model) return 'unknown-model';
  if (typeof model === 'string') return model.trim() || 'unknown-model';
  if (typeof model === 'object') {
    const provider = typeof model.provider === 'string' ? model.provider.trim() : '';
    const id = typeof model.id === 'string' ? model.id.trim() : '';
    if (provider && id) return `${provider}/${id}`;
    if (id) return id;
  }
  return 'unknown-model';
}

function defaultPhaseForRole(role, reviewDepth = 0) {
  if (role === 'build') return 'build-1';
  if (role === 'review') return reviewDepth > 0 ? ISOLATED_REVIEW_PHASE : 'review-1';
  return 'chat';
}

/** The role for the status line, with the phase only when it says more, such as `build/repair-1`. */
export function roleAndPhase(role, phase) {
  return phase === role || phase === defaultPhaseForRole(role) ? role : `${role}/${phase}`;
}

/**
 * Determine whether the engine currently has any open (unresolved) obligations
 * for `sessionId`. Used to gate ordinary `chat` replies without blocking normal chat.
 */
function detectOpenObligations(engine, sessionId) {
  if (typeof engine?.hasOpenObligations === 'function') {
    return Boolean(engine.hasOpenObligations(sessionId));
  }
  if (typeof engine?.getOpenObligations === 'function') {
    return engine.getOpenObligations(sessionId).length > 0;
  }
  if (typeof engine?.getRecords !== 'function') return false;
  const records = engine.getRecords();
  const latestByObligation = new Map();
  for (const rec of records) {
    if (rec.session_id !== sessionId) continue;
    if (!rec.opportunity?.obligation_armed) continue;
    const key = rec.opportunity.obligation_id || `${rec.opportunity.rule_id}:${rec.opportunity.seq}`;
    latestByObligation.set(key, rec);
  }
  for (const rec of latestByObligation.values()) {
    const status = rec.response?.status;
    const cleared = rec.response?.cleared_finish_gate === true;
    if (!cleared && status !== 'within_window' && status !== 'late_pass' && status !== 'none') {
      return true;
    }
  }
  return false;
}

/**
 * Create a Pi Modulator v2 hook session controller wired to an Engine and Pi Adapter.
 * Can be attached to a real Pi `ExtensionAPI` via `attachToPi(pi)` OR driven directly
 * by a scripted Pi session harness in tests.
 */
export function createPiHookController({
  adapter,
  engine,
  cwd = adapter?.getCwd?.() ?? process.cwd(),
  role: initialRole = 'chat',
  mode: initialMode = null,
  taskId = null,
  parentSessionId = null,
  reviewDepth = 0,
  clock = () => Date.now(),
  eventSink = null,
  onEventError = null,
  retainEvents = true,
  observeTypeScript = true,
  observeElixir = true,
  fileRules = [], // Active rules with `files_edited`.
  stackRoles = null, // Roles that need stack digests. Null means every role.
  initialSeq = 0,
  baselineTree = null, // The Git tree at the start of a build that began with uncommitted changes.
  getActiveTools = null, // Names of the tools the model can call now. Omit when unknown.
  reviewBrief = null, // Describes the change for a review the user starts. Omit for other reviews.
  onEvent = null,
  onDelivery = null,
  // For a host that shows the user what Modulator does. An outcome can come with a later event than its decision.
  onDecision = null, // (event, decision), before anything is delivered.
  onOutcomes = null, // (outcomes)
  onToolResultActivity = null, // (outcomes, tool with a built-in note or null), after handing off the result or steer.
  onFirstFinishAttempt = null, // ({ cwd, baseSha, turn, leafId }) before the build's first finish evaluation.
  onFinishResult = null,
  onAuditDecision = null,
  onExtraCheck = null, // (name, result) after a second look, witness check or witness replay, also if it was skipped.
  onUserSteer = null,
  rejectionHelp = 'Call modulator_complete_build with rejected_findings. For a requirement conflict, use { "finding": <number>, "requirement": "<exact words from the spec or the user>" }. For a factual error, use { "finding": <number>, "evidence": "<path>:<line>: <exact source text, 8+ characters>" }. The user must verify your interpretation.',
  // Null where every repair is reviewed again, so that the builder need not list its fixes.
  fixHelp = 'If you had several findings to answer, list the numbers of the ones you fixed in fixed_findings when you call modulator_complete_build.',
  repairReview = null, // Optional final pass reserved for a repair under the bundled review rule.
  secondLookModel = null,
  secondLookRunner = null, // Asks another model once where a reviewed build may still be wrong.
  // Runs executable checks by other models: { models, replacesReview, search(params), replay(found, params) }.
  witness = null,
  // Opt-in spec-first executable finish verifier: { mode, modelReference, prepare(params), evaluate(prepared, params), replay(held, params) }.
  specVerifier = null,
  getSpecPath = null,
  getSpecText = null,
  lateSpecRecallThresholds = null,
  workbenchDir: explicitWorkbenchDir = null,
  scratchDir: controllerScratchDir = null,
  disabledRules = [], // Also turns off built-in guards, see `config/builtin-guards.mjs`.
  buildDisabledRules = disabledRules,
  onReviewSkipped = (message) => process.stderr.write(`modulator: ${message}\n`),
  onWarning = onReviewSkipped,
} = {}) {
  if (!adapter || typeof adapter.getCapabilities !== 'function' || typeof adapter.applyDecision !== 'function') {
    throw new TypeError('createPiHookController requires a valid Pi adapter');
  }
  if (!engine || typeof engine.evaluate !== 'function' || typeof engine.reportDelivery !== 'function') {
    throw new TypeError('createPiHookController requires a valid Engine');
  }

  if (initialMode && RUN_MODE_SET.has(initialMode)) {
    adapter.setMode(initialMode);
  }

  const caps = adapter.getCapabilities();
  const trackShellEdits = engine.usesDetector?.('edits_unchecked') ?? true;
  const maxElapsedMs = caps.budgets?.parent_task_limits?.max_elapsed_ms ?? null;

  let sessionCwd = cwd;
  let sessionId = sanitizeSessionId('pi-session');
  let role = ROLE_SET.has(initialRole) ? initialRole : 'chat';
  let phase = defaultPhaseForRole(role, reviewDepth);
  let model = 'unknown-model';
  let startedAtMs = clock();
  let turn = 0;
  let seq = Number.isSafeInteger(initialSeq) && initialSeq >= 0 ? initialSeq : 0;
  let started = false;
  let repairRound = 0;
  let reviewRound = 0;
  let diffReads = new Map();
  let buildStart = null; // Where HEAD was before the commits a review must still cover.
  let pausedAt = null;
  let reviewScope = null; // What the review of the current finish attempt must cover.
  const reviewedRevisions = new Set();
  let stackSession;
  let watchingStacks = false;
  const untrackedStacks = new Map(); // Stack name to the reason its checks are off.
  let turnCallIndex = 0;
  let plannedTurnCallCount = 1;
  let pendingTurnTailMessages = [];
  const deliverViaSteer = typeof onUserSteer === 'function';
  const pendingUserSteers = [];
  const pendingDeliveryEvents = new Map();
  // Role to the IDs of its start rules in the system prompt.
  let systemPromptRules = new Map();
  // The start event of a reload or resume that found this role's start rules in an earlier message.
  let inheritedStart = null;
  // Roles that need no message with start rules, for example because they have none.
  let startedRoles = new Set();
  let pendingUsage = {};
  let compactedReminders = []; // Events whose reminders a compaction removed. The next event reports them.
  let startMetadata = {};
  let engineMode = null;
  let cancellationRecorded = false;
  // The review whose findings the builder has not answered yet.
  let openReview = null;
  const repairedReviews = new Map();
  let heldAnswer = null;
  let passedRevision = null; // Reopening findings changes the answers, but the same repair still passed.
  let secondLookUsed = false; // Once per session, whatever came of it.
  let extraCheckAbort = null; // Stops the second look or witness check that is running.
  let nextWitnessModel = 0; // Each model looks for witnesses once per session.
  let openWitnesses = null; // Keep all frozen probes for replay and the latest failures for an unchanged finish.
  let witnessSearched = false; // A search ran since the last accepted finish.
  let witnessedChange; // The change that finish accepted.
  let intakeSpecVerifier = null; // Concurrent Turn-0 clean-HEAD probe author when specVerifier.mode === 'intake'.
  let intakeCleanup = null;
  let openSpecVerifier = null; // Single-hold spec-verifier state awaiting post-repair replay.
  let specVerifierUsed = false; // At most one finish verifier pass per session.
  let lastVerifierOutcome = null; // Terminal verifier outcome recorded on accepted finish.
  let lastReviewFailure = null;
  let lastReviewFailureRevision = null;
  let finalMessage = null; // The last assistant message. Settling does not receive it.
  let verdictRefused = false; // The completion tool refused a verdict and has not accepted one since.
  let askedForFindingDetails = false;
  let firstBuildFinishCaptured = false;
  let settleContinued = false; // Settling already asked for one more reply in this run.
  const reviewSkipsTold = new Set();
  let unresolvedTold = null; // The unresolved checks of the last finish, if the user was warned.
  let lastObservedRevision = null;
  const nextSessionSeq = new Map();
  const openCalls = new Map();
  const emittedEvents = [];

  // $0-LLM stuck-repair Tabu ledger state (active for configured model families / env opt-in).
  const editedFilesSinceLastVerify = new Set();
  const passedCaseHistory = new Set();
  const failedVerifyAttempts = [];
  let attemptCount = 0;
  let tabuDeliveries = 0;
  let lastTabuTurn = -10;

  // $0-LLM partial-read state coherence radar state (universal in active build mode).
  const readDirectory = new Map();
  const storedReads = new Map();

  const fisheyeOutlinesSeen = new Set(); // Once per file revision.
  const guardKeysSeen = new Map(); // What each built-in guard already reported.
  const packCoveredBanners = new Set();
  let postCompactionWorkbench = null;

  // $0-LLM Rothermel scoped verify-after-edit & RDEPS affected test cone state (1-shot finish gate + repair scope-loss protection).
  const rothermelEditedSinceCheck = new Set();
  const rothermelAllEditedSources = new Set();
  const rothermelLastCheckedContent = new Map();
  const rothermelVerifiedTests = new Set();
  const rothermelEverVerifiedTests = new Set();
  const rothermelPendingModules = new Set();
  const rothermelNarrowedAfterPassModules = new Set();
  const rothermelNarrowedWarnedModules = new Set();
  const rothermelPriorHoldContent = new Map();
  const rothermelUnavailableDrivers = new Set();
  const rothermelUnavailableSuites = new Set();
  const rothermelSearchHitTests = new Set();
  let rothermelRefusals = 0;
  let rothermelRepairScopeRefusals = 0;
  const passingSelectionRetention = createPassingSelectionRetentionTracker();
  // A later passing command can establish a new content snapshot without
  // covering every previously green module. Keep those obligations separate.
  function recordRothermelEdit(rel, sourceChanged) {
    rothermelEditedSinceCheck.add(rel);
    rothermelVerifiedTests.clear();
    if (sourceChanged) {
      for (const file of rothermelEverVerifiedTests) {
        if (file.endsWith('.py') === rel.endsWith('.py')) rothermelPendingModules.add(file);
      }
    }
  }

  const lateSpecRecall = createLateSpecRecallTracker({
    getSpecPath,
    ...(lateSpecRecallThresholds ?? {}),
  });
  const contradictoryEvidence = createContradictoryEvidenceTracker();
  const probeRatchet = createProbeRatchet();
  const siblingSearch = createSiblingSearchTracker();
  const verificationIntegrity = createVerificationIntegrityTracker();
  const interactionCoverage = createInteractionCoverageTracker();
  const repairReproGate = createRepairReproGate({ maxBlocksPerRound: 1 });
  const discoveredPathRadar = createDiscoveredPathRadar();
  const falsificationContract = createFalsificationContractTracker();
  const reviewerAuditTelemetry = {
    representationConsumersDelivered: 0,
    contextVariationDelivered: 0,
    nestedBindingAdvisoryDelivered: 0,
    setupWeakeningDelivered: 0,
    falsificationContractsDelivered: 0,
    convergentPathsDelivered: 0,
    snapshotRollbackDelivered: 0,
    evaluatorParityDelivered: 0,
    recursionCutoffDelivered: 0,
    expectedOutputFormatDelivered: 0,
    siblingContinuationDelivered: 0,
    containerInheritanceDelivered: 0,
    partialLoadWriteSetDelivered: 0,
    boundaryPurityDelivered: 0,
    exceptionAndCachedDelegateDelivered: 0,
    lifecycleAndProvenanceDelivered: 0,
    postF0PreservationDelivered: 0,
    hiddenSymbolAndReasonPairDelivered: 0,
    externalConsumerContractDelivered: 0,
    independentObserverDelivered: 0,
    postPanicOperatorSweepDelivered: 0,
  };
  const representationConsumers = createRepresentationConsumerTracker();
  const contextVariation = createContextVariationTracker();
  const setupWeakening = createSetupWeakeningTracker();
  const workbenchSoftFailure = createWorkbenchSoftFailureTracker();
  const convergentPaths = createConvergentPathTracker();
  const snapshotRollback = createSnapshotRollbackTracker();
  const evaluatorParity = createEvaluatorParityTracker();
  const recursionCutoff = createRecursionCutoffTracker();
  const expectedOutputFormat = createExpectedOutputFormatTracker();
  const siblingContinuation = createSiblingContinuationTracker();
  const containerInheritance = createContainerInheritanceTracker();
  const partialLoadWriteSet = createPartialLoadWriteSetTracker();
  const boundaryPurity = createBoundaryPurityTracker();
  const exceptionAndCachedDelegate = createExceptionAndCachedDelegateTracker({
    onDecision: (decision) => onAuditDecision?.(decision),
  });
  const lifecycleAndProvenance = createLifecycleAndProvenanceTracker();
  const postF0Preservation = createPostF0PreservationTracker();
  const hiddenSymbolAndReasonPair = createHiddenSymbolAndReasonPairTracker();
  const externalConsumerContract = createExternalConsumerContractTracker();
  const panicOperatorSweep = createPanicOperatorSweepTracker();
  let modeScopeHoldDelivered = false;
  let lastStoppedFinishKey = null;
  let lastKnownMatrixRows = [];
  let f0LifecycleSnapshot = null;
  let preReviewHoldDelivered = false;
  let reviewSoftBudgetSent = false;
  let reviewHardBudgetSent = false;
  const semanticEqWarned = new Set();
  const reviewRoundTelemetry = [];
  const citedReviewPaths = new Set();
  const acceptedRepairInvariants = [];
  const oversizedChangeHoldKeys = new Set();
  let latestFinishBaselineRecs = [];

  function recordAcceptedRepairInvariants(items) {
    if (!Array.isArray(items) || items.length === 0) return;
    for (const item of items) {
      if (!item?.path || !item?.summary) continue;
      if (acceptedRepairInvariants.some((x) => x.path === item.path && x.summary === item.summary)) {
        continue;
      }
      acceptedRepairInvariants.push(item);
      if (acceptedRepairInvariants.length > 24) {
        acceptedRepairInvariants.shift();
      }
    }
  }
  const evidenceRevision = git => git?.diff_sha256 ??
    (git?.dirty === false && git.head_sha ? sha256Prefixed(git.head_sha) : null);

  function verifiedSiblingPaths(git) {
    if (!siblingSearch.getState().ruledOutPaths.length) return [];
    const current = git ?? captureGitObservation(sessionCwd, { disabledRules: roleDisabledRules() }).git;
    return siblingSearch.getState(evidenceRevision(current), sessionCwd).ruledOutPaths;
  }

  // Observed passing shell commands for deterministic evidence-linked certification checks.
  const observedPassingCommands = new Set();
  const observedPassingCommandsSinceLastEdit = new Set();
  let passedRepositoryTestSinceEdit = false;
  const allSessionEditedPaths = new Set();
  const reportedReuseClasses = new Set();
  let hasEditedFile = false;
  // Failing test commands observed in this build, checked at finish for deleted ephemeral scratch files.
  const observedFailedTestCommands = new Map();

  const roleDisabledRules = () => role === 'build' ? buildDisabledRules : disabledRules;
  const guardOn = (id) => isGuardEnabled(id, { model, disabledRules: roleDisabledRules() });

  function resolveAttachedSpecText() {
    if (typeof getSpecText === 'function') {
      const txt = getSpecText();
      if (typeof txt === 'string' && txt.length > 0) return txt;
    }
    if (typeof adapter.getAttachedSpecText === 'function') {
      const txt = adapter.getAttachedSpecText();
      if (typeof txt === 'string' && txt.length > 0) return txt;
    }
    if (typeof getSpecPath === 'function') {
      const rawPath = getSpecPath();
      if (typeof rawPath === 'string' && rawPath.trim()) {
        try {
          const st = lstatSync(rawPath);
          if (st.isFile() && st.size <= 512 * 1024) return readFileSync(rawPath, 'utf8');
        } catch {
          // Ignore unreadable external spec paths.
        }
      }
    }
    return '';
  }

  // Compaction and test feedback share the current model, mode and project overrides.
  const workbenchEnabled = () => role === 'build' && adapter.getMode() === 'active' && guardOn('workbench-compaction-bridge');
  let workbench = null;
  function getWorkbenchDir() {
    if (!workbenchEnabled()) return null;
    const dir = workbench?.dir ?? provisionWorkbenchDir(controllerScratchDir, {
      workbenchDir: explicitWorkbenchDir, cwd: sessionCwd,
    });
    if (!dir) return null;
    try {
      // Replacing the directory or redirecting a parent must not move the session's grant.
      if (!lstatSync(dir).isDirectory()) return null;
      const root = canonicalizeRepoPath(dir);
      workbench ??= { dir, root };
      return root === workbench.root ? dir : null;
    } catch {
      return null;
    }
  }
  adapter.setWorkbenchDir?.(getWorkbenchDir);

  /** Add the note of a built-in guard, unless it is off, already reported this or reached its limit. */
  function addGuardNote(notes, id, build) {
    const seen = guardKeysSeen.get(id) ?? new Set();
    if (seen.size >= MAX_GUARD_NOTES || !guardOn(id)) return;
    const hit = build();
    if (!hit || seen.has(hit.key)) return;
    guardKeysSeen.set(id, seen.add(hit.key));
    notes.push(hit.text);
  }

  function stopCapture(error) {
    eventSink = null;
    if (!onEventError) throw error;
    onEventError(error);
  }

  function elapsedMs() {
    return Math.max(0, Math.floor(clock() - startedAtMs));
  }

  function shellFact() {
    return getActiveTools && { has_shell: getActiveTools().some((name) => SHELL_TOOLS.has(shellToolName(name))) };
  }

  function nextSeq() {
    nextSessionSeq.set(sessionId, seq + 1);
    return seq++;
  }

  function makeTimestamp() {
    return new Date(clock()).toISOString();
  }

  function addUsage(usage) {
    for (const [key, value] of Object.entries(normalizeUsage(usage))) {
      pendingUsage[key] = (pendingUsage[key] ?? 0) + value;
    }
  }

  function recordAndValidateEvent(event) {
    // Attach assistant usage to the next engine event exactly once.
    addUsage(event.usage);
    if (Object.keys(pendingUsage).length) event.usage = pendingUsage;
    else delete event.usage;
    pendingUsage = {};
    if (compactedReminders.length) event.compacted_reminders = compactedReminders;
    compactedReminders = [];
    if (event.review_result) event.review_result = withoutFindingDetails(event.review_result);
    const check = validateEvent(event);
    if (!check.ok) {
      throw new Error(`Pi adapter built invalid v2 event (${event?.type}):\n- ${check.errors.join('\n- ')}`);
    }
    // Without a current digest, deduplicate by the last observed change. A
    // successful native edit still identifies a new revision when Git fails.
    const git = event.observations?.git;
    if (git?.review_sha256) lastObservedRevision = git.review_sha256;
    else if (git?.dirty === false) lastObservedRevision = null;
    else if (git?.diff_sha256) lastObservedRevision = git.diff_sha256;
    else if (event.type === 'tool_result' && ['edit', 'write'].includes(event.tool) &&
        !event.is_error && !event.timed_out && !event.cancelled) lastObservedRevision = event.seq;
    noteUntrackedStacks(event.observations?.facts);
    if (retainEvents) emittedEvents.push(structuredClone(event));
    if (eventSink?.write) {
      try {
        eventSink.write(structuredClone(event));
      } catch (error) {
        stopCapture(error);
      }
    }
    if (typeof onEvent === 'function') onEvent(event);
    return event;
  }

  async function evaluateAndDeliver(event, deliveryCtx, reportActivity = true) {
    const decision = engine.evaluate(event);
    onDecision?.(event, decision);
    const outcomes = await adapter.applyDecision(decision, event, deliveryCtx);
    if (outcomes.length > 0) {
      engine.reportDelivery(outcomes);
      if (onDelivery && deliverViaSteer && (event.type === 'tool_call' || event.type === 'tool_result')) {
        // Report each queued reminder once, with its original event and final outcome.
        const pending = new Set(outcomes.filter(o => o.status === 'proposed').map(o => o.record_id));
        for (const action of decision.actions) {
          if (pending.has(action.record_id)) pendingDeliveryEvents.set(action.record_id, { event, action });
        }
        const ready = outcomes.filter(o => !pending.has(o.record_id));
        if (ready.length) onDelivery(event, decision.actions.filter(a => !pending.has(a.record_id)), ready);
      } else {
        onDelivery?.(event, decision.actions, outcomes);
      }
      if (reportActivity) onOutcomes?.(outcomes);
    }
    return { decision, outcomes };
  }

  function reportSettledTells(outcomes) {
    if (!outcomes.length) return;
    engine.reportDelivery(outcomes);
    for (const outcome of outcomes) {
      const source = pendingDeliveryEvents.get(outcome.record_id);
      if (!source) continue;
      pendingDeliveryEvents.delete(outcome.record_id);
      onDelivery(source.event, [source.action], [outcome]);
    }
  }

  function settleTells(callId, reason, reportActivity = true) {
    const { messages, outcomes } = adapter.settleTells(sessionId, callId, reason);
    reportSettledTells(outcomes);
    if (outcomes.length && reportActivity) onOutcomes?.(outcomes);
    return { messages, outcomes };
  }

  function abandonPending(reason) {
    pendingUserSteers.length = 0;
    reportSettledTells(adapter.failPendingTells(sessionId, reason));
    // Start rules that no prompt has carried yet were taken out again.
    if (!Object.keys(adapter.getStartPrefixSections(sessionId)).length) systemPromptRules.clear();
    pendingTurnTailMessages = [];
    adapter.abortInFlightReviews(sessionId, new Error(reason));
    extraCheckAbort?.abort();
    dropSpecVerifier();
  }

  /** Delete the probes of the open witness check. */
  function dropWitnesses() {
    openWitnesses?.found.dispose();
    openWitnesses = null;
  }

  /** Stop any concurrent Turn-0 spec-verifier author and dispose frozen spec probes. */
  function dropSpecVerifier() {
    if (intakeSpecVerifier) {
      intakeSpecVerifier.abort.abort();
      intakeSpecVerifier.discard();
      intakeCleanup = intakeSpecVerifier.promise.then(() => undefined);
      intakeSpecVerifier = null;
    }
    openSpecVerifier?.prepared?.dispose?.();
    openSpecVerifier = null;
  }

  /** Stop a running second look or witness check, and delete its files. */
  function endExtraChecks() {
    extraCheckAbort?.abort();
    dropWitnesses();
    dropSpecVerifier();
    return intakeCleanup;
  }

  /** Extra checks by other models run only in an active build that is not itself a review. */
  function allowsExtraChecks() {
    return role === 'build' && adapter.getMode() === 'active' && adapter.getAllowReviewCalls() && !(startMetadata.review_depth > 0);
  }

  /** Opt-in spec verifier runs in active top-level builds even when self-review is turned off (QuietBuilder). */
  function allowsSpecVerifier() {
    return Boolean(specVerifier) && role === 'build' && adapter.getMode() === 'active' && !(startMetadata.review_depth > 0);
  }

  function maybeStartIntakeSpecVerifier(ctx = {}, pendingPrompt) {
    if (!allowsSpecVerifier() || specVerifier.mode !== 'intake' || intakeSpecVerifier || specVerifierUsed || openSpecVerifier) {
      return;
    }
    const limits = caps.budgets?.parent_task_limits ?? {};
    const maxSpendUsd = limits.max_spend_usd ?? Infinity;
    const accounting = adapter.getSessionAccounting(sessionId);
    if (accounting.spentUsd + (pendingUsage.spend_usd ?? 0) >= maxSpendUsd) return;
    trackCommits();
    const session = sessionId;
    const abort = new AbortController();
    const root = checkoutRoot(sessionCwd);
    const baseSha = buildStart?.head ?? null;
    const remainingMs = (maxElapsedMs ?? Infinity) - Math.max(elapsedMs(), accounting.spentMs);
    const record = { abort, prepared: null, promise: null, discard };
    function discard() {
      record.discarded = true;
      const res = record.prepared;
      if (!res) return; // Still running. The completion handler will discard it.
      record.prepared = null;
      res.dispose?.();
      if (limits.charge_reviews_and_retries !== false && sessionId === session) addUsage(res.usage);
      if (res.usage) onExtraCheck?.('spec verifier author', {
        ...res,
        found: res.probes?.length ?? null,
        skipped: res.skipped ?? 'build ended before finish verification',
        classification: 'intake_cancelled',
      });
    }
    record.promise = Promise.resolve()
      .then(() => specVerifier.prepare({ root, baseSha, buildModel: model, remainingMs, signal: abort.signal, ctx, pendingPrompt }))
      .catch((error) => ({ status: 'error', skipped: String(error?.message ?? error) }))
      .then((res) => {
        record.prepared = res;
        if (record.discarded) discard();
        return res;
      });
    intakeSpecVerifier = record;
  }

  function formatStatusLine() {
    const currentMode = adapter.getMode();
    if (currentMode === 'off') return 'modulator: off';
    const modeTag = currentMode === 'silent' ? ' [silent]' : '';
    const reviewTag = adapter.getAllowReviewCalls() ? '' : ' [no-review]';
    return `modulator: ${roleAndPhase(role, phase)}${modeTag}${reviewTag}`;
  }

  function updateUiStatus(ctx) {
    if (ctx?.hasUI && typeof ctx?.ui?.setStatus === 'function') {
      ctx.ui.setStatus('modulator', formatStatusLine());
    }
  }

  function isSuppressedReview(rec) {
    return rec.mode === 'active' && rec.opportunity.action_type === 'review' && rec.decision.status === 'suppressed';
  }

  /** Explain why a build finished without a due review when automatic reviews were enabled. */
  function describeSkippedReview(decision, observations = null) {
    if (role !== 'build') return null;
    const skipped = decision.records?.find(isSuppressedReview);
    if (!skipped) {
      if (!decision.review_undetermined || reviewScope?.problem) return null;
      const detail = observations?.facts?.git_diff_incomplete_detail;
      return detail
        ? `Git could not provide a complete diff of the changes (${detail})`
        : 'Git could not provide a complete diff of the changes';
    }
    const reason = skipped.decision.suppression_reason;
    if (PARENT_LIMIT_REASONS[reason]) return PARENT_LIMIT_REASONS[reason];
    const checks = [...new Set((decision.remaining_gaps ?? []).filter(gap => gap.blocks_review).map(gap => gap.rule_id))];
    if (checks.length) return `finish checks are still unresolved (${checks.join(', ')})`;
    if (lastReviewFailure) return `the last review attempt did not complete (${lastReviewFailure})`;
    if (reason === 'cooldown') return 'the review rule is waiting for its cooldown to end';
    if (reason === 'conflict_recursive_review') return 'the review depth limit does not allow a review here';
    return 'the limit on automatic reviews for this session was reached';
  }

  /** Tell the user once per revision that it was accepted without a review. */
  function tellReviewSkipped(reason, ctx) {
    if (reviewSkipsTold.has(lastObservedRevision)) return;
    reviewSkipsTold.add(lastObservedRevision);
    warnUser(`The current changes did not get a self-review: ${reason}.`, ctx);
  }

  /** List the checks that a finish left open in its result, and warn the user once about them. */
  function reportUnresolvedChecks(result, ctx) {
    const { decision, reviewSkipReason } = result;
    if (adapter.getMode() !== 'active' || !(result.accepted || result.stopped)) return;
    const gaps = decision?.remaining_gaps ?? [];
    result.unresolvedChecks = gaps.map(gap => ({
      ruleId: gap.rule_id, reason: gap.reason, message: gap.message, blocksReview: gap.blocks_review,
    }));
    const unresolved = describeUnresolvedChecks(gaps, lastObservedRevision);
    if (!unresolved) {
      unresolvedTold = null;
      if (reviewSkipReason) tellReviewSkipped(reviewSkipReason, ctx);
      return;
    }
    result.incompleteVerification = [
      unresolved.message,
      ...(reviewSkipReason ? [`The current changes did not get a self-review: ${reviewSkipReason}.`] : []),
    ].join('\n');
    if (reviewSkipReason) reviewSkipsTold.add(lastObservedRevision);
    if (unresolved.key !== unresolvedTold) warnUser(result.incompleteVerification, ctx);
    unresolvedTold = unresolved.key;
  }

  function warnUser(message, ctx) {
    if (ctx?.hasUI) ctx.ui?.notify?.(`modulator: ${message}`, 'warning');
    else onWarning(message);
  }

  /** Commits made while HEAD moves on from here belong to the build. */
  function trackCommits() {
    if (started && role === 'build') buildStart ??= markHead(sessionCwd);
  }

  // A role that needs no digest does not pay for it. Once a role does, keep watching: a check
  // that runs in a later role still answers an open obligation.
  function watchStacks() {
    untrackedStacks.clear();
    watchingStacks = !stackRoles || stackRoles.has(role);
    stackSession = createStackSession(watchingStacks ? { observeTypeScript, observeElixir, fileRules } : {});
  }

  function noteUntrackedStacks(facts = {}) {
    const files = stackSession.fileChecks.map(({ ruleId, prefix }) => [ruleId, prefix]);
    for (const [stack, prefix] of [['TypeScript', 'ts'], ['Elixir', 'elixir'], ...files]) {
      const reason = facts[`${prefix}_inputs_untracked`] ?? facts[`${prefix}_checker_missing`];
      if (reason) untrackedStacks.set(stack, reason);
      else if (facts[`${prefix}_input_digest`]) untrackedStacks.delete(stack);
    }
  }

  function switchRole(next) {
    if (role === 'build' && next !== 'build' && buildStart) {
      // Remember pending changes before another role can mix them with its own commits.
      const { git } = captureGitObservation(sessionCwd);
      const scope = git && captureReviewScope(sessionCwd, buildStart, git);
      pausedAt = {
        head: git?.head_sha,
        pending: scope?.revision ?? scope?.commits ?? buildStart.interrupted?.pending,
        uncertain: !scope || Boolean(scope.problem || buildStart.interrupted?.uncertain),
      };
    }
    role = next;
    phase = defaultPhaseForRole(role, reviewDepth);
    verdictRefused = false;
    if (role === 'build' && pausedAt) {
      const now = markHead(sessionCwd);
      if (now.head !== pausedAt.head) {
        buildStart = now;
        if (pausedAt.pending || pausedAt.uncertain) buildStart.interrupted = pausedAt;
      }
      pausedAt = null;
    }
    trackCommits();
    if (started && !watchingStacks) {
      watchStacks();
      const facts = {};
      captureStackObservations({
        cwd: sessionCwd, disabledRules: roleDisabledRules(), eventType: 'start', ...stackSession.contexts(), facts, missing: [], testRuns: [],
      });
      noteUntrackedStacks(facts);
    }
  }

  // ---------------- Lifecycle Handlers ----------------

  async function onSessionStart(event = {}, ctx = {}) {
    if (started) abandonPending('Session changed before delivery');
    sessionCwd = ctx.cwd ?? cwd;
    workbench = null;
    const rawSessionId =
      event.session_id ??
      ctx.sessionManager?.getSessionId?.() ??
      sessionId;
    sessionId = sanitizeSessionId(rawSessionId);

    if (event.role && ROLE_SET.has(event.role)) {
      role = event.role;
      phase = defaultPhaseForRole(role, reviewDepth);
    }
    if (event.phase) phase = sanitizePhase(event.phase, phase);
    if (event.mode && RUN_MODE_SET.has(event.mode)) {
      adapter.setMode(event.mode);
    }
    if (typeof event.allowReviewCalls === 'boolean') {
      adapter.setAllowReviewCalls(event.allowReviewCalls);
    }

    model = formatModelLabel(event.model ?? ctx.model ?? model);
    startedAtMs = clock();
    turn = 0;
    seq = Math.max(nextSessionSeq.get(sessionId) ?? 0, started ? 0 : (Number.isSafeInteger(initialSeq) && initialSeq >= 0 ? initialSeq : 0));
    pendingUsage = {};
    compactedReminders = [];
    cancellationRecorded = false;
    repairRound = 0;
    reviewRound = 0;
    openReview = null;
    repairedReviews.clear();
    heldAnswer = null;
    passedRevision = null;
    secondLookUsed = false;
    dropWitnesses();
    nextWitnessModel = 0;
    witnessSearched = false;
    witnessedChange = undefined;
    dropSpecVerifier();
    specVerifierUsed = false;
    lastVerifierOutcome = null;
    lastReviewFailure = null;
    lastReviewFailureRevision = null;
    finalMessage = null;
    verdictRefused = false;
    askedForFindingDetails = false;
    settleContinued = false;
    reviewSkipsTold.clear();
    lastObservedRevision = null;
    diffReads = new Map();
    buildStart = null;
    pausedAt = null;
    reviewedRevisions.clear();
    watchStacks();
    turnCallIndex = 0;
    plannedTurnCallCount = 1;
    pendingTurnTailMessages = [];
    startedRoles = new Set();
    inheritedStart = null;
    systemPromptRules = new Map(adapter.getMode() === 'active' ? [[role, new Set()]] : []);
    openCalls.clear();
    editedFilesSinceLastVerify.clear();
    passedCaseHistory.clear();
    allSessionEditedPaths.clear();
    reportedReuseClasses.clear();
    failedVerifyAttempts.length = 0;
    attemptCount = 0;
    tabuDeliveries = 0;
    lastTabuTurn = -10;
    readDirectory.clear();
    storedReads.clear();
    fisheyeOutlinesSeen.clear();
    guardKeysSeen.clear();
    postCompactionWorkbench = null;
    packCoveredBanners.clear();
    rothermelEditedSinceCheck.clear();
    rothermelAllEditedSources.clear();
    rothermelLastCheckedContent.clear();
    rothermelVerifiedTests.clear();
    rothermelEverVerifiedTests.clear();
    rothermelPendingModules.clear();
    rothermelNarrowedAfterPassModules.clear();
    rothermelNarrowedWarnedModules.clear();
    rothermelPriorHoldContent.clear();
    rothermelUnavailableDrivers.clear();
    rothermelUnavailableSuites.clear();
    rothermelSearchHitTests.clear();
    rothermelRefusals = 0;
    rothermelRepairScopeRefusals = 0;
    passingSelectionRetention.reset();
    lateSpecRecall.reset();
    contradictoryEvidence.reset();
    probeRatchet.reset();
    siblingSearch.reset();
    verificationIntegrity.reset();
    interactionCoverage.reset();
    repairReproGate.reset();
    discoveredPathRadar.reset();
    falsificationContract.reset();
    reviewerAuditTelemetry.representationConsumersDelivered = 0;
    reviewerAuditTelemetry.contextVariationDelivered = 0;
    reviewerAuditTelemetry.nestedBindingAdvisoryDelivered = 0;
    reviewerAuditTelemetry.setupWeakeningDelivered = 0;
    reviewerAuditTelemetry.falsificationContractsDelivered = 0;
    reviewerAuditTelemetry.convergentPathsDelivered = 0;
    reviewerAuditTelemetry.snapshotRollbackDelivered = 0;
    reviewerAuditTelemetry.evaluatorParityDelivered = 0;
    reviewerAuditTelemetry.recursionCutoffDelivered = 0;
    reviewerAuditTelemetry.expectedOutputFormatDelivered = 0;
    reviewerAuditTelemetry.siblingContinuationDelivered = 0;
    reviewerAuditTelemetry.containerInheritanceDelivered = 0;
    reviewerAuditTelemetry.partialLoadWriteSetDelivered = 0;
    reviewerAuditTelemetry.boundaryPurityDelivered = 0;
    reviewerAuditTelemetry.exceptionAndCachedDelegateDelivered = 0;
    reviewerAuditTelemetry.lifecycleAndProvenanceDelivered = 0;
    reviewerAuditTelemetry.postF0PreservationDelivered = 0;
    reviewerAuditTelemetry.hiddenSymbolAndReasonPairDelivered = 0;
    reviewerAuditTelemetry.externalConsumerContractDelivered = 0;
    reviewerAuditTelemetry.independentObserverDelivered = 0;
    reviewerAuditTelemetry.postPanicOperatorSweepDelivered = 0;
    representationConsumers.reset();
    contextVariation.reset();
    setupWeakening.reset();
    workbenchSoftFailure.reset();
    convergentPaths.reset();
    snapshotRollback.reset();
    evaluatorParity.reset();
    recursionCutoff.reset();
    expectedOutputFormat.reset();
    siblingContinuation.reset();
    containerInheritance.reset();
    partialLoadWriteSet.reset();
    boundaryPurity.reset();
    exceptionAndCachedDelegate.reset();
    lifecycleAndProvenance.reset();
    postF0Preservation.reset();
    hiddenSymbolAndReasonPair.reset();
    externalConsumerContract.reset();
    panicOperatorSweep.reset();
    modeScopeHoldDelivered = false;
    lastStoppedFinishKey = null;
    lastKnownMatrixRows = [];
    f0LifecycleSnapshot = null;
    preReviewHoldDelivered = false;
    reviewSoftBudgetSent = false;
    reviewHardBudgetSent = false;
    semanticEqWarned.clear();
    reviewRoundTelemetry.length = 0;
    citedReviewPaths.clear();
    acceptedRepairInvariants.length = 0;
    oversizedChangeHoldKeys.clear();
    latestFinishBaselineRecs = [];
    observedPassingCommands.clear();
    observedPassingCommandsSinceLastEdit.clear();
    passedRepositoryTestSinceEdit = false;
    hasEditedFile = false;
    observedFailedTestCommands.clear();
    adapter.resetSession(sessionId, sessionCwd);
    started = true;
    engineMode = null;
    startMetadata = {
      ...(taskId || event.task_id ? { task_id: String(taskId ?? event.task_id).slice(0, 128) } : {}),
      parent_session_id: parentSessionId ?? event.parent_session_id ?? null,
      review_depth: event.review_depth ?? reviewDepth,
    };

    const currentMode = adapter.getMode();
    if (currentMode === 'off') {
      updateUiStatus(ctx);
      return { started: true, mode: 'off', event: null, decision: null, outcomes: [] };
    }

    if (event.switchedFromChat && role !== 'chat') {
      systemPromptRules.delete(role);
      captureObservationsForEvent({
        cwd: sessionCwd,
        eventType: 'start',
        disabledRules: roleDisabledRules(),
        role,
        elapsedMs: elapsedMs(),
        maxElapsedMs,
        ...stackSession.contexts(),
      });
      engineMode = currentMode;
      updateUiStatus(ctx);
      return { started: true, mode: currentMode, event: null, decision: null, outcomes: [] };
    }

    return emitSessionStart(currentMode, ctx, event.facts);
  }

  /** Emit the start of the session or of a new mode, without rules that a visible start message already has. */
  async function emitSessionStart(currentMode, ctx, facts) {
    // The start message of an earlier run or pack reload can still be in the conversation.
    const sent = startMessages(ctx?.sessionManager?.buildContextEntries?.()).filter(message => message.role === role);
    const result = await emitStart(currentMode, ctx, {
      facts, delivery: { sentStartRules: new Set(sent.flatMap(message => message.rule_ids)) },
    });
    if (sent.length) inheritedStart = { role, seq: result.event.seq };
    return result;
  }

  function sessionFolder() {
    return resolveInsideCheckout(checkoutRoot(sessionCwd), sessionCwd, { literal: true }).relPath;
  }

  // The v2 event contract carries mode only on start. Re-entering a mode
  // keeps the session ID, sequence, accounting and original review depth.
  async function emitStart(currentMode, ctx, { facts = null, delivery = {} } = {}) {
    trackCommits();
    if (eventSink?.nextSequence) {
      try {
        seq = Math.max(seq, eventSink.nextSequence(sessionId));
      } catch (error) {
        stopCapture(error);
      }
    }
    const observations = captureObservationsForEvent({
      cwd: sessionCwd,
      eventType: 'start',
      disabledRules: roleDisabledRules(),
      role,
      elapsedMs: elapsedMs(),
      maxElapsedMs,
      extraFacts: role === 'review' && startMetadata.review_depth > 0
        ? { ...facts, session_folder: sessionFolder() }
        : facts,
      // A role switch has already started watching the stack inputs.
      ...(delivery.startAsMessage ? { tsContext: null, elixirContext: null, fileChecks: [] } : stackSession.contexts()),
    });

    const startEvent = recordAndValidateEvent({
      schema_version: SCHEMA_VERSIONS.EVENT,
      session_id: sessionId,
      phase,
      role,
      turn,
      seq: nextSeq(),
      type: 'start',
      model,
      call_id: null,
      start: {
        mode: currentMode,
        ...startMetadata,
        prompt_prefix_sha256: adapter.getPromptPrefixSha256(sessionId),
      },
      observations,
      timestamp: makeTimestamp(),
    });

    const deliveryCtx = adapter.createDeliveryContext(delivery);
    const { decision, outcomes } = await evaluateAndDeliver(startEvent, deliveryCtx);
    if (currentMode === 'active' && !delivery.startAsMessage) {
      const queued = outcomes.filter(({ status }) => status === 'proposed').map(({ rule_id }) => rule_id);
      if (queued.length) systemPromptRules.set(role, new Set(queued));
    }
    engineMode = currentMode;
    updateUiStatus(ctx);
    return { started: true, mode: currentMode, event: startEvent, decision, outcomes, messages: deliveryCtx.turnTailMessages };
  }

  /**
   * Start rules of a role the user switched to, once per role. They go in a message after the prompt:
   * for providers that take one system prompt, a new section would change the cached start of the conversation.
   * The review brief always goes here, also after a start in `review`: the checkout can change before the first
   * prompt, and a resumed session would get a different system prompt.
   */
  async function startSwitchedRole(ctx) {
    const brief = role === 'review' ? reviewBrief : null;
    const inSystemPrompt = systemPromptRules.has(role) && inheritedStart?.role !== role;
    if (!started || role === 'chat' || startedRoles.has(role) || (inSystemPrompt && !brief)) return null;
    const context = ctx.sessionManager?.buildContextEntries?.();
    if (startMessages(context).some(message => message.role === role)) return null;
    const { outcomes, messages } = await emitStart(adapter.getMode(), ctx, {
      facts: brief ? { review_brief: brief() } : null,
      delivery: { startAsMessage: true, sentStartRules: systemPromptRules.get(role) },
    });
    // Pi saves the message only when the run starts, so with a session an aborted run gets it again.
    if (!messages.length || !context) startedRoles.add(role);
    if (!messages.length) return null;
    return {
      customType: START_MESSAGE_TYPE,
      content: messages.join('\n\n'),
      display: false,
      details: { role, rule_ids: outcomes.filter(({ status }) => status === 'delivered').map(({ rule_id }) => rule_id) },
    };
  }

  /**
   * Find the reminders that a compaction removed from the context. The rules can send them again at their
   * next trigger. A copy that Pi has not saved, for example because the call still runs, is not lost.
   * Reminders in the system prompt survive a compaction.
   */
  function onSessionCompact(_event = {}, { sessionManager } = {}) {
    if (!started || !sessionManager?.buildContextEntries) return;
    const saved = reminderCarriers(sessionManager.getEntries());
    const context = sessionManager.buildContextEntries();
    const inContext = reminderCarriers(context);
    const isLost = carrier => saved.has(carrier) && !inContext.has(carrier);
    const lost = engine.getRecords().filter(({ session_id, role: from, opportunity, delivery }) => {
      if (session_id !== sessionId || opportunity.action_type !== 'tell' || delivery.prompt_position === 'start_prefix' ||
          !['proposed', 'delivered'].includes(delivery.status)) return false;
      const callCarrier = deliverViaSteer ? `steer:${opportunity.call_id}` : `call:${opportunity.call_id}`;
      return isLost(opportunity.event_type === 'start' ? `start:${from}` : callCarrier);
    });
    const seqs = lost.map(({ opportunity }) => opportunity.seq);
    if (inheritedStart && isLost(`start:${inheritedStart.role}`)) seqs.push(inheritedStart.seq);
    compactedReminders = [...new Set(seqs)];
    adapter.forgetStartRules(sessionId, compactedReminders);
    startedRoles.clear();
    const anchored = hasWorkbenchManifest(context);
    postCompactionWorkbench = workbenchEnabled() ? { anchored } : null;
    if (!anchored) guardKeysSeen.delete('workbench-compaction-bridge');
    lateSpecRecall.onCompaction();
  }

  /**
   * Continue an earlier build at `turns`: rebuild limits, cooldowns, open checks and
   * the last review from its events. Nothing is delivered and no tool runs again.
   * Returns the last review whose verdict still applies, or null.
   */
  function restore(events, turns) {
    turn = turns;
    if (adapter.getMode() === 'off') return null;
    let lastReview = null;
    const { git: current } = captureGitObservation(sessionCwd);
    // The last call that could change files stands for changes that no event recorded.
    const unrecorded = stackSession.restore(events, [...(current?.changed_files ?? []), ...(current?.untracked_files ?? [])]);
    const lastChange = events.findLast(event => event.type === 'tool_result' && ['bash', 'edit', 'write'].includes(event.tool));
    const history = events.filter(event => event.type !== 'start');
    const lastChangeIndex = history.lastIndexOf(lastChange);
    const diffs = [];
    const seqs = new Map(); // Saved sequence number to the one in this run.
    let readCurrentDiff = false;
    for (const [index, saved] of history.entries()) {
      // Earlier cost and time do not count toward this run's limits.
      const { usage, ...event } = structuredClone(saved);
      if (event.observations) delete event.observations.elapsed_ms;
      if (event.review_result) delete event.review_result.usage;
      if (event.model) event.model = model;
      if (event.path) {
        // An older session, or one without events, has the path as the model wrote it.
        const path = projectPath(sessionCwd, event.path);
        for (const file of event.observations?.file_excerpts ?? []) if (file.path === event.path) file.path = path;
        event.path = path;
      }
      if (lastChangeIndex >= 0 && index >= lastChangeIndex && Object.keys(unrecorded).length) {
        if (saved === lastChange) {
          event.observations = { ...event.observations, facts: { ...event.observations?.facts, ...unrecorded } };
        }
        // A saved result or finish must not disable a check restored from readable inputs.
        for (const stack of ['ts', 'elixir', ...stackSession.fileChecks.map(({ prefix }) => prefix)]) {
          if (unrecorded[`${stack}_input_digest`]) delete event.observations?.facts?.[`${stack}_inputs_untracked`];
        }
      }
      event.session_id = sessionId;
      event.seq = nextSeq();
      seqs.set(saved.seq, event.seq);
      if (event.compacted_reminders) {
        event.compacted_reminders = event.compacted_reminders.flatMap(seq => seqs.get(seq) ?? []);
      }
      recordAndValidateEvent(event);
      const { actions } = engine.evaluate(event);
      const reviewRan = history[index + 1]?.review_result;
      if (actions.length) {
        engine.reportDelivery(actions.map(({ record_id, rule_id, action_type }) => ({
          record_id, rule_id, injected_bytes: 0,
          ...(action_type === 'review' && !reviewRan
            ? { status: 'failed', failure_reason: 'The saved session has no result for this review' }
            : { status: 'delivered' }),
        })));
      }

      const { git } = event.observations ?? {};
      if (Array.isArray(event.observations?.test_runs) && event.observations.test_runs.length > 0) {
        contradictoryEvidence.observeTestRuns({
          testRuns: event.observations.test_runs,
          turn: event.turn ?? turn,
          seq: event.seq,
          gitRevision: evidenceRevision(git),
          outputExcerpt: event.output_excerpt ?? '',
        });
      }
      if (git?.diff_sha256 && git.diff_read_sha256 === git.diff_sha256 && git.diff_sha256 === current?.diff_sha256) {
        readCurrentDiff = true;
      }
      if (event.type === 'tool_result' && event.exit_code === 0 && !event.truncated && isGitDiffCommand(event.command)) {
        diffs.push(event.output_excerpt);
      }
      if (event.review_result) {
        reviewRound += 1;
        for (const f of listFindings(event.review_result)) {
          const fp = typeof f?.path === 'string' ? f.path.trim().replaceAll('\\', '/').replace(/^\.\//, '') : '';
          if (fp) citedReviewPaths.add(fp);
        }
        const { verdict } = event.review_result;
        if (verdict !== 'pass') repairRound += 1;
        if (verdict === 'pass' || verdict === 'needs-fix') {
          lastReview = event.review_result;
          if (git?.review_sha256) reviewedRevisions.add(git.review_sha256);
        }
        if (verdict === 'needs-fix') openReview = unanswered(event.review_result, currentChange(git));
      } else if (event.type === 'finish' && event.finish_status === 'accepted') {
        openReview = null;
        if (lastReview?.verdict !== 'pass') lastReview = null;
      }
    }
    if (openReview && lastReview?.verdict === 'needs-fix' && guardOn('repair-repro-before-edit')) {
      repairReproGate.beginRepairRound(reviewRound);
    }
    if (repairRound) phase = sanitizePhase(`repair-${repairRound}`);

    captureGitObservation(sessionCwd, { diffReads, diffOutput: diffs.join('\n'), diffTruncated: readCurrentDiff });
    // A diff never prints untracked files. Whether they existed when it was read is
    // known only when a saved observation matches the current changes.
    if (!readCurrentDiff) for (const path of current?.untracked_files ?? []) diffReads.delete(path);
    return lastReview;
  }

  async function onModelSelect(event = {}, ctx = {}) {
    model = formatModelLabel(event.model ?? ctx.model ?? model);
    updateUiStatus(ctx);
    return { model };
  }

  async function onInput(event = {}, ctx = {}) {
    const text = typeof event.text === 'string' ? event.text.trim() : '';
    const skillMatch = /^\/skill:modulator-(build|review)\b/.exec(text);
    if (skillMatch) {
      switchRole(skillMatch[1]);
      updateUiStatus(ctx);
      return { action: 'continue' };
    }

    const cmdMatch = /^\/modulator(?:\s+(.+))?$/.exec(text);
    if (cmdMatch) {
      await handleCommand(cmdMatch[1] ?? 'status', ctx);
    }
    return { action: 'continue' };
  }

  async function handleCommand(args = '', ctx = {}) {
    const [verb = 'status'] = String(args).trim().split(/\s+/).filter(Boolean);
    if (verb === 'off' || verb === 'silent' || verb === 'active') {
      if (verb !== 'active') {
        abandonPending('Adapter disabled before delivery');
        if (verb === 'off') openCalls.clear();
      }
      adapter.setMode(verb);
      if (started && verb !== 'off' && engineMode !== verb) {
        await emitSessionStart(verb, ctx);
      }
      updateUiStatus(ctx);
      ctx?.ui?.notify?.(`modulator: mode set to ${verb}`, 'info');
      return { ok: true, status: formatStatusLine() };
    }
    if (verb === 'chat' || verb === 'build' || verb === 'review') {
      switchRole(verb);
      updateUiStatus(ctx);
      ctx?.ui?.notify?.(`modulator: role set to ${verb}`, 'info');
      return { ok: true, status: formatStatusLine() };
    }
    if (verb === 'review-off' || verb === 'no-review') {
      adapter.setAllowReviewCalls(false);
      updateUiStatus(ctx);
      ctx?.ui?.notify?.('modulator: extra Review calls disabled', 'info');
      return { ok: true, status: formatStatusLine() };
    }
    if (verb === 'review-on') {
      adapter.setAllowReviewCalls(true);
      updateUiStatus(ctx);
      ctx?.ui?.notify?.('modulator: extra Review calls enabled', 'info');
      return { ok: true, status: formatStatusLine() };
    }
    if (verb === 'status') {
      ctx?.ui?.notify?.(formatStatusLine(), 'info');
      return { ok: true, status: formatStatusLine() };
    }
    ctx?.ui?.notify?.(
      `Unknown /modulator command "${verb}". Use: status, off, silent, active, chat, build, review, review-off, review-on`,
      'warning',
    );
    return { ok: false, status: formatStatusLine() };
  }

  async function onBeforeAgentStart(event = {}, ctx = {}) {
    cancellationRecorded = false;
    settleContinued = false;
    const currentMode = adapter.getMode();
    // Silent and off modes MUST NEVER mutate prompts or inject messages.
    if (currentMode === 'off' || currentMode === 'silent') {
      return undefined;
    }

    const startSections = adapter.getStartPrefixSections(sessionId);
    const wbDir = getWorkbenchDir();
    const combinedSections = {
      ...startSections,
      ...(wbDir ? {
        workbench: `A persistent scratch workbench directory is available at \`${wbDir}\` (outside git) for reusable verification scripts, probes, or captured baseline outputs without dirtying git status.`,
      } : {}),
    };
    if (Object.keys(combinedSections).length > 0) {
      if (!event.systemPromptOptions) event.systemPromptOptions = {};
      // Patch ONLY systemPromptOptions.sections with the frozen start prefix;
      // NEVER replace raw systemPrompt string or alter start prefix mid-session.
      event.systemPromptOptions.sections = {
        ...(event.systemPromptOptions.sections ?? {}),
        ...combinedSections,
      };
      if (Object.keys(startSections).length > 0) settleTells(null);
    }

    const start = await startSwitchedRole(ctx);
    if (!specVerifier?.startOnTurn) maybeStartIntakeSpecVerifier(ctx, event.prompt);
    const tail = pendingTurnTailMessages.splice(0);
    if (!start && !tail.length) return undefined;
    return {
      message: {
        ...(start ?? { customType: 'modulator-turn-tail', display: false }),
        content: [...(start ? [start.content] : []), ...tail].join('\n\n'),
      },
    };
  }

  async function onTurnStart(event = {}, ctx = {}) {
    turn += 1;
    turnCallIndex = 0;
    plannedTurnCallCount =
      typeof event.turnCallCount === 'number' && event.turnCallCount >= 1
        ? Math.floor(event.turnCallCount)
        : 1;
    maybeStartIntakeSpecVerifier(ctx);
  }

  function onMessageEnd({ message } = {}) {
    if (message?.role !== 'assistant' || adapter.getMode() === 'off') return;
    finalMessage = message;
    // Pi sends the completed assistant message before the tool batch. The
    // turn_end boundary is too late to annotate calls or budget their cost.
    addUsage(message.usage);
    const content = Array.isArray(message.content) ? message.content : [];
    const count = content.filter(block => block?.type === 'toolCall').length;
    if (count) plannedTurnCallCount = count;
  }

  function onTurnEnd() {
    plannedTurnCallCount = 1;
    const queued = pendingUserSteers.splice(0);
    if (!queued.length) return;
    if (adapter.getMode() !== 'active' || cancellationRecorded) {
      for (const { callId } of queued) settleTells(callId, 'Steer discarded before delivery');
      return;
    }
    const content = formatModulatorNotes(queued.flatMap(({ notes }) => notes));
    const callIds = [...new Set(queued.map(({ callId }) => callId).filter(Boolean))];
    try {
      onUserSteer(content, { call_ids: callIds });
    } catch (error) {
      for (const { callId } of queued) settleTells(callId, 'Pi rejected the steer');
      throw error;
    }
    for (const { callId, outcomes } of queued) {
      outcomes.push(...settleTells(callId, null, false).outcomes);
    }
    for (const { outcomes, noteTool } of queued) onToolResultActivity?.(outcomes, noteTool);
  }

  // Pi returns a blocked call as an immediate error and skips tool_result.
  // Close the event pair for replay without treating it as tool execution.
  function blockCall(call, reason) {
    const { call_id, tool, call_index, turn_call_count } = call;
    settleTells(call_id, 'Tool call blocked before delivery');
    openCalls.delete(call_id);
    const denied = recordAndValidateEvent({
      schema_version: SCHEMA_VERSIONS.EVENT,
      session_id: call.session_id, phase: call.phase, role: call.role, turn: call.turn,
      seq: nextSeq(), type: 'tool_result', model: call.model,
      call_id, tool, call_index, turn_call_count,
      ...(call.path ? { path: call.path } : {}),
      ...(call.command ? { command: call.command } : {}),
      is_error: true, exit_code: null,
      ...captureOutputSummary(reason),
      observations: { elapsed_ms: elapsedMs(), facts: { ...shellFact(), tool_blocked: true } },
      timestamp: makeTimestamp(),
    });
    const decision = engine.evaluate(denied);
    if (decision.mode === 'active' && decision.actions.length) {
      engine.reportDelivery(decision.actions.map(({ record_id, rule_id }) => ({
        record_id, rule_id, status: 'failed', injected_bytes: 0,
        failure_reason: 'Blocked calls have no executable tool result',
      })));
    }
    return { block: true, reason };
  }

  async function onToolCall(event = {}) {
    const currentMode = adapter.getMode();
    if (currentMode === 'off') return undefined;

    if (!started) {
      await onSessionStart({}, {});
    }
    if (turn === 0) turn = 1;

    const callId = boundedCallId(event.toolCallId ?? `call-${seq + 1}`);
    const hostTool = String(event.toolName ?? 'unknown').slice(0, 128);
    const toolName = shellToolName(hostTool);
    const inputObj = event.input && typeof event.input === 'object' && !Array.isArray(event.input)
      ? event.input
      : {};
    const callIdx = typeof event.callIndex === 'number' ? event.callIndex : turnCallIndex++;
    const turnCount = Math.max(
      1,
      typeof event.turnCallCount === 'number' ? event.turnCallCount : Math.max(plannedTurnCallCount, callIdx + 1),
    );
    const pathVal = extractPathFromInput(inputObj, sessionCwd);
    const rawCommand = extractCommandFromInput(toolName, inputObj);
    const readable = readableCommand(hostTool, rawCommand);
    const commandVal = readable ?? rawCommand;

    const prevEditContent =
      role === 'build' &&
      currentMode === 'active' &&
      (toolName === 'edit' || toolName === 'write') &&
      Boolean(pathVal) &&
      ['unread-coherence', 'codegen-provenance', 'post-panic-operator-sibling-sweep', ...EDIT_GUARDS.map(([id]) => id)].some(guardOn)
        ? readBoundedCheckoutText(sessionCwd, pathVal)
        : null;

    openCalls.set(callId, {
      hostTool,
      input: structuredClone(inputObj),
      path: pathVal,
      command: commandVal,
      callIndex: callIdx,
      turnCallCount: turnCount,
      startedAtMs: clock(),
      startDigests: stackSession.beforeCall(sessionCwd, toolName, readable, hostTool === 'powershell', { headPackageLock: guardOn('head-package-gate-lock') }),
      prevEditContent,
    });

    const observations = captureObservationsForEvent({
      cwd: sessionCwd,
      eventType: 'tool_call',
      role,
      tool: toolName,
      path: pathVal ?? null,
      command: readable,
      elapsedMs: elapsedMs(),
      maxElapsedMs,
    });

    const v2Event = recordAndValidateEvent({
      schema_version: SCHEMA_VERSIONS.EVENT,
      session_id: sessionId,
      phase,
      role,
      turn,
      seq: nextSeq(),
      type: 'tool_call',
      model,
      call_id: callId,
      tool: toolName,
      input: structuredClone(inputObj),
      ...(pathVal ? { path: pathVal } : {}),
      ...(commandVal ? { command: commandVal } : {}),
      call_index: callIdx,
      turn_call_count: turnCount,
      observations,
      timestamp: makeTimestamp(),
    });

    const deliveryCtx = adapter.createDeliveryContext({ toolInput: structuredClone(inputObj) });
    await evaluateAndDeliver(v2Event, deliveryCtx);

    // Silent mode: strictly zero changes to tool input or execution.
    if (currentMode === 'silent') {
      return undefined;
    }

    if (deliveryCtx.block?.block) {
      return blockCall(v2Event, deliveryCtx.block.reason);
    }

    if (
      role === 'review' &&
      reviewDepth > 0 &&
      currentMode === 'active' &&
      turn >= 12 &&
      toolName !== 'modulator_complete_review'
    ) {
      return blockCall(
        v2Event,
        'Inspection turn budget reached (12 turns). Stop reading new files and call modulator_complete_review now with every concrete verified blocking defect (or verdict "pass" if none was confirmed).',
      );
    }

    if (role === 'review' && SHELL_TOOLS.has(toolName)) {
      const command = deliveryCtx.inputRewrite ? deliveryCtx.toolInput?.command : inputObj.command;
      const reason = typeof command === 'string' && reviewTestScopeRefusal(readableCommand(hostTool, command) ?? command, sessionCwd);
      if (reason) return blockCall(v2Event, reason);
    }

    if (deliveryCtx.inputRewrite && deliveryCtx.toolInput) {
      syncMutatedInput(inputObj, deliveryCtx.toolInput);
      const tracked = openCalls.get(callId);
      if (tracked) {
        tracked.input = structuredClone(deliveryCtx.toolInput);
        tracked.path = extractPathFromInput(deliveryCtx.toolInput, sessionCwd);
        tracked.command = extractCommandFromInput(toolName, deliveryCtx.toolInput);
        const updated = readableCommand(hostTool, tracked.command);
        tracked.startDigests = stackSession.beforeCall(sessionCwd, toolName, updated, hostTool === 'powershell', { headPackageLock: guardOn('head-package-gate-lock') });
      }
      // Transformed input already passed adapter.runApprovalCheck inside applyDecision.
      return undefined;
    }

    if (
      guardOn('fisheye-read') &&
      role === 'build' &&
      currentMode === 'active' &&
      toolName === 'read' &&
      pathVal
    ) {
      const snap = computeFisheyeReadSnap(sessionCwd, pathVal, inputObj.offset, inputObj.limit);
      if (snap) {
        const nextInput = { ...inputObj, offset: snap.offset, limit: snap.limit };
        syncMutatedInput(inputObj, nextInput);
        const tracked = openCalls.get(callId);
        if (tracked) tracked.input = structuredClone(nextInput);
      }
    }

    // Run the same adapter safety/approval check on direct calls before execution.
    const directApproval = await adapter.runApprovalCheck({
      tool: toolName,
      input: inputObj,
      isTransformed: false,
      event: v2Event,
    });
    if (!directApproval.approved) {
      return blockCall(v2Event, directApproval.reason || 'Tool call rejected by adapter safety check');
    }

    return undefined;
  }

  async function onToolResult(event = {}) {
    const currentMode = adapter.getMode();
    if (currentMode === 'off') {
      if (event.toolCallId) {
        const id = boundedCallId(event.toolCallId);
        openCalls.delete(id);
        settleTells(id, 'Adapter disabled before delivery');
      }
      return undefined;
    }

    if (!started) {
      await onSessionStart({}, {});
    }
    if (turn === 0) turn = 1;

    const callId = boundedCallId(event.toolCallId ?? `call-${seq + 1}`);
    const tracked = openCalls.get(callId) ?? null;
    openCalls.delete(callId);

    const hostTool = String(event.toolName ?? tracked?.hostTool ?? 'unknown').slice(0, 128);
    const toolName = shellToolName(hostTool);
    const inputObj = event.input && typeof event.input === 'object' ? event.input : tracked?.input ?? {};
    const pathVal = extractPathFromInput(inputObj, sessionCwd) ?? tracked?.path;
    const rawCommand = extractCommandFromInput(toolName, inputObj) ?? tracked?.command;
    const readable = readableCommand(hostTool, rawCommand);
    const commandVal = readable ?? rawCommand;
    const rawText = extractTextFromContent(event.content);
    const isError = Boolean(event.isError);
    const cancelled = Boolean(event.cancelled);
    // Pi drops `structuredContent`, and with it the exit code, when another extension replaces the
    // output. A shell result that is not an error exited with 0: Pi reports every failed, stopped
    // or timed-out command as an error.
    const rawExit = event.exitCode ?? event.details?.exitCode ?? event.structuredContent?.exit_code ??
      (toolName === 'bash' && !isError && !cancelled && !event.timedOut ? 0 : null);
    const exitCode = Number.isSafeInteger(rawExit) ? rawExit : null;
    const timedOut = Boolean(event.timedOut) ||
      (toolName === 'bash' && isError && exitCode === null && RE_COMMAND_TIMED_OUT.test(rawText));
    const outputSummary = captureOutputSummary(rawText);
    const checked = hostTool === 'powershell'
      ? readPowerShellResult(readable, exitCode, rawText, isError)
      : { command: readable, exitCode };

    const shellCommand = SHELL_TOOLS.has(toolName) ? checked.command?.trim() : null;
    const editCommand = shellCommand ?? (hostTool === 'powershell' ? rawCommand?.trim() : null);
    // Rewrites can take effect even when a subsequent command fails.
    const tail = editCommand ? passingTailAfterEdit(editCommand, sessionCwd) : null;
    const succeeded = !cancelled && !timedOut && !isError;
    const inCheckout = Boolean(pathVal && resolveInsideCheckout(sessionCwd, pathVal).ok);
    const directEdit = succeeded && (toolName === 'edit' || toolName === 'write') && inCheckout;
    const shellPassed = succeeded && shellCommand && checked.exitCode === 0;
    const jvmOutput = shellPassed && /\b(?:gradlew?|mvnw?)\b/i.test(shellCommand)
      ? rawText.replace(/\x1b\[[0-9;]*m/g, '').split(/\r?\n/) : [];
    const failedJvmRun = jvmOutput.length > 0 && readTestSummary(jvmOutput) === false;
    const emptyJvmRun = !failedJvmRun && reportsNoJvmTests(jvmOutput);
    const integrityCheck =
      role === 'build' && currentMode === 'active' && !cancelled && !timedOut &&
      (guardOn('verification-integrity') || guardOn('repetitive-new-test-breadth'))
        ? verificationIntegrity.observeToolResult({
            cwd: sessionCwd,
            toolName,
            pathVal,
            command: checked.command ?? rawCommand ?? '',
            passed: Boolean(shellPassed && !failedJvmRun),
            emptyJvmRun,
          })
        : { taintedVerification: false };
    // Keep the raw event and failures. A substituted success cannot establish
    // a stack digest, clear a prior failure, or satisfy a command-only obligation.
    const withholdPass = emptyJvmRun || (shellPassed && (integrityCheck.externalOnly ||
      (guardOn('verification-integrity') && integrityCheck.taintedVerification)));
    const observations = captureObservationsForEvent({
      cwd: sessionCwd,
      disabledRules: roleDisabledRules(),
      eventType: 'tool_result',
      role,
      tool: toolName,
      path: pathVal ?? null,
      writtenContent: inputObj.content,
      command: withholdPass ? null : checked.command,
      commandUnreadable: withholdPass || (Boolean(commandVal) && !checked.command),
      isError,
      exitCode: checked.exitCode,
      outputExcerpt: outputSummary.output_excerpt,
      outputText: rawText,
      toolInput: inputObj,
      cancelled,
      timedOut,
      elapsedMs: elapsedMs(),
      maxElapsedMs,
      diffReads,
      diffOutput: rawText,
      diffTruncated: Boolean(event.details?.truncation?.truncated),
      // A later commit removes these paths from the working tree diff at finish.
      includeGit: trackShellEdits && role === 'build' && SHELL_TOOLS.has(toolName) &&
        !isError && !cancelled && RE_SHELL_REWRITE.test(checked.command ?? ''),
      extraFacts: {
        ...shellFact(),
        ...frameworkFacts(engine, sessionCwd, role, toolName, pathVal, model),
        ...stackFileFacts(engine, sessionCwd, role, toolName, pathVal, inputObj, model),
      },
      ...stackSession.contexts(tracked?.startDigests, exitCode, checked.exitCode),
    });

    const v2Event = recordAndValidateEvent({
      schema_version: SCHEMA_VERSIONS.EVENT,
      session_id: sessionId,
      phase,
      role,
      turn,
      seq: nextSeq(),
      type: 'tool_result',
      model,
      call_id: callId,
      tool: toolName,
      ...(pathVal ? { path: pathVal } : {}),
      ...(commandVal ? { command: commandVal } : {}),
      call_index: tracked?.callIndex ?? 0,
      turn_call_count: tracked?.turnCallCount ?? Math.max(1, plannedTurnCallCount),
      is_error: isError,
      exit_code: checked.exitCode,
      output_excerpt: outputSummary.output_excerpt,
      output_bytes: outputSummary.output_bytes,
      output_lines: outputSummary.output_lines,
      truncated: outputSummary.truncated,
      ...(cancelled ? { cancelled: true } : {}),
      ...(timedOut ? { timed_out: true } : {}),
      observations,
      ...(event.usage ? { usage: event.usage } : {}),
      timestamp: makeTimestamp(),
    });

    const originalContent = Array.isArray(event.content)
      ? event.content.map((b) => structuredClone(b))
      : [{ type: 'text', text: rawText }];

    const deliveryCtx = adapter.createDeliveryContext({
      deferToolNotes: deliverViaSteer,
      toolResult: {
        text: rawText,
        content: originalContent,
        isError,
        keepText: event.keepText === true,
        // The test observer above sees only the original shell capture.
        retainedFailures: toolName === 'bash' && isError && exitCode > 0 && !cancelled && !timedOut &&
          event.details?.truncation?.truncated
          ? event.details.retainedFailures : undefined,
      },
    });

    const { decision, outcomes } = await evaluateAndDeliver(v2Event, deliveryCtx, false);

    if (!cancelled && !timedOut && Array.isArray(observations.test_runs)) {
      contradictoryEvidence.observeTestRuns({
        testRuns: observations.test_runs,
        turn,
        seq: v2Event.seq,
        gitRevision: evidenceRevision(observations.git),
        // The pytest failure summary can follow a long traceback. The ledger
        // extracts node IDs before retaining its bounded excerpt.
        outputExcerpt: rawText,
      });
      for (const tr of observations.test_runs) {
        if (typeof tr?.command !== 'string' || tr.passed == null) continue;
        const key = testCheckKey(tr.command);
        observedFailedTestCommands.delete(key);
        if (tr.passed === false && hasTestFileTargets(sessionCwd, tr.command)) {
          observedFailedTestCommands.set(key, tr.command);
          if (observedFailedTestCommands.size > 200) {
            observedFailedTestCommands.delete(observedFailedTestCommands.keys().next().value);
          }
        }
      }
    }

    let greenTestRun = false;
    const auditCommand = tail ?? shellCommand;
    const isDetectedTestRun = Boolean(auditCommand && isAuditTestCommand(auditCommand, sessionCwd, rawText));
    const rawLines = rawText.split(/\r?\n/);
    const observedTestFailure = Boolean(
      observations.test_runs?.some((run) => run.passed === false) ||
      (isDetectedTestRun && readTestSummary(rawLines) === false),
    );
    const ranZeroTests = isDetectedTestRun && (reportsZeroTests(rawText) || reportsNoJvmTests(rawLines));
    if (role === 'build' && currentMode === 'active' && auditCommand &&
        !cancelled && !timedOut && !withholdPass &&
        (guardOn('test-setup-weakening-audit') || guardOn('falsification-contract-audit') ||
          guardOn('representation-consumer-sweep') || guardOn('context-variation-falsification') ||
          guardOn('convergent-path-agreement') || guardOn('snapshot-rollback-fidelity') ||
          guardOn('evaluator-registration-parity') || guardOn('recursion-cutoff-audit') ||
          guardOn('expected-output-format-validity') || guardOn('sibling-continuation-audit') ||
          guardOn('container-inheritance-audit') || guardOn('partial-load-write-set-audit') ||
          guardOn('boundary-purity-audit') || guardOn('exception-and-cached-delegate-audit') ||
          guardOn('lifecycle-and-provenance-audit') || guardOn('post-f0-preservation-audit') ||
          guardOn('hidden-symbol-and-reason-pair-audit') || guardOn('external-consumer-contract-audit')) &&
        isDetectedTestRun &&
        !ranZeroTests) {
      greenTestRun = shellPassed && !observedTestFailure;
      if (guardOn('test-setup-weakening-audit') &&
          (greenTestRun || observedTestFailure || isError || checked.exitCode > 0)) {
        setupWeakening.observeTestRun({
          cwd: sessionCwd,
          command: auditCommand,
          passed: Boolean(greenTestRun),
          editedPaths: [...allSessionEditedPaths],
          baseRef: buildStart?.head || 'HEAD',
        });
      }
    }

    let pendingReproAuditNote = null;
    if (role === 'build' && currentMode === 'active' && succeeded) {
      if (guardOn('repair-repro-before-edit') && (directEdit || SHELL_TOOLS.has(toolName))) {
        const reproCheck = repairReproGate.checkToolCall({
          cwd: sessionCwd,
          toolName,
          pathVal,
          command: checked.command ?? rawCommand ?? '',
          verifiedTail: Boolean(tail && shellPassed && !withholdPass && !observedTestFailure &&
            analyzeVerificationCommand(tail, { cwd: sessionCwd })?.testRunSegments.some(
              run => run.kind === 'test_run' && !run.isMixCompile && !['lint', 'typecheck'].includes(run.scriptName),
            )),
        });
        if (reproCheck?.block) {
          pendingReproAuditNote = [
            `[repair-repro-before-edit] You edited \`${reproCheck.targetPath}\` without a failing reproduction in this repair round.`,
            'Check the finding against the specification. If it applies, verify the fix with a test or probe that fails on the original behavior. Otherwise reject the finding.',
            rejectionHelp,
          ].filter(Boolean).join(' ');
        }
      }
      lateSpecRecall.observeToolResult({
        cwd: sessionCwd,
        turn,
        toolName,
        pathVal,
        command: shellPassed && !observedTestFailure ? (checked.command ?? rawCommand ?? null) : null,
        directEdit,
        shellEdited: tail !== null,
        workbenchDir: workbench?.dir ?? explicitWorkbenchDir ?? null,
      });
      if (directEdit && pathVal) {
        siblingSearch.observeEdit({ cwd: sessionCwd, turn, path: pathVal });
        discoveredPathRadar.observePathAccess({ cwd: sessionCwd, pathVal, isEdit: true });
      } else if (toolName === 'read' && inCheckout && pathVal) {
        discoveredPathRadar.observePathAccess({ cwd: sessionCwd, pathVal, isEdit: false });
      }
      if (SHELL_TOOLS.has(toolName) && (checked.command ?? rawCommand)) {
        for (const bp of extractBashWrittenProductionPaths(sessionCwd, checked.command ?? rawCommand ?? '')) {
          siblingSearch.observeEdit({ cwd: sessionCwd, turn, path: bp });
          discoveredPathRadar.observePathAccess({ cwd: sessionCwd, pathVal: bp, isEdit: true });
          allSessionEditedPaths.add(bp);
        }
      }
    }
    if (role === 'build' && currentMode === 'active' && !cancelled && !timedOut && SHELL_TOOLS.has(toolName)) {
      repairReproGate.observeCommandResult({
        cwd: sessionCwd,
        command: checked.command ?? rawCommand ?? '',
        exitCode: checked.exitCode ?? exitCode ?? (isError ? 1 : 0),
        isError,
        testPassed: observations.test_runs?.findLast(run => run.command === shellCommand)?.passed,
        outputText: rawText,
      });
      if (guardOn('workbench-soft-failure-guard')) {
        workbenchSoftFailure.observeCommandResult({
          command: checked.command ?? rawCommand ?? '',
          exitCode: checked.exitCode ?? exitCode ?? (isError ? 1 : 0),
          isError,
          outputText: rawText,
          workbenchDir: workbench?.dir ?? explicitWorkbenchDir ?? getWorkbenchDir(),
          turn,
        });
      }
      if (!withholdPass && guardOn('discovered-path-radar')) {
        discoveredPathRadar.observeTestCommand({
          cwd: sessionCwd,
          command: checked.command ?? rawCommand ?? '',
          passed: Boolean(shellPassed && !observedTestFailure),
        });
      }
    }
    if (tail !== null || directEdit) {
      hasEditedFile = true;
      observedPassingCommandsSinceLastEdit.clear();
      passedRepositoryTestSinceEdit = false;
      if (directEdit && pathVal) allSessionEditedPaths.add(pathVal);
    }
    if (shellPassed && !withholdPass && !observedTestFailure && !ranZeroTests) {
      for (const cmd of new Set([rawCommand, checked.command])) {
        if (typeof cmd !== 'string' || !cmd.trim()) continue;
        rememberPassingCommand(observedPassingCommands, cmd.trim());
        if (tail === null) rememberPassingCommand(observedPassingCommandsSinceLastEdit, cmd.trim());
      }
      if (tail) rememberPassingCommand(observedPassingCommandsSinceLastEdit, tail);
      if (greenTestRun && !passedRepositoryTestSinceEdit &&
          classifyVerificationCommandEvidence(auditCommand, { cwd: sessionCwd, workbenchDir: getWorkbenchDir() }) === 'permanent_test' &&
          !extractVerificationCommandFacts(auditCommand, { cwd: sessionCwd }).some(fact => fact.skippedAllOrEmpty)) {
        passedRepositoryTestSinceEdit = true;
      }
    }

    // Silent mode: strictly zero mutations to tool result content, isError, or details.
    if (currentMode === 'silent') {
      settleTells(callId, 'Adapter disabled before delivery');
      return undefined;
    }

    // A steer carries both tool_call and tool_result reminders at turn_end.
    const allNotes = [];
    const resultOutcomes = outcomes.filter(outcome => outcome.status !== 'proposed');
    if (deliverViaSteer) {
      allNotes.push(...adapter.pendingTellMessages(sessionId, callId));
    } else {
      const callTells = settleTells(callId, null, false);
      allNotes.push(...callTells.messages, ...deliveryCtx.appendedToolNotes);
      resultOutcomes.push(...callTells.outcomes);
    }
    const initialNoteCount = allNotes.length;
    if (pendingReproAuditNote) {
      allNotes.push(pendingReproAuditNote);
    }
    const wasTransformed = Boolean(deliveryCtx.toolResult?.transformed);

    if (
      role === 'build' &&
      currentMode === 'active' &&
      !cancelled &&
      !timedOut &&
      guardOn('stuck-repair-tabu-ledger')
    ) {
      if ((toolName === 'edit' || toolName === 'write') && !isError && inCheckout) {
        editedFilesSinceLastVerify.add(pathVal);
      }
      if (toolName === 'bash') {
        const testRuns = Array.isArray(observations.test_runs) ? observations.test_runs : [];
        const failedRuns = testRuns.filter((tr) => tr.passed === false);
        const inlineVerifyFailure =
          failedRuns.length === 0 &&
          isError &&
          RE_VERIFY_CMD.test(checked.command ?? commandVal ?? '') &&
          RE_VERIFY_ERR.test(rawText);

        // Baseline checks teach us which cases passed. Only a new edit starts an attempt.
        if (editedFilesSinceLastVerify.size && (failedRuns.length > 0 || inlineVerifyFailure)) {
          const labels = [...new Set(failedRuns.flatMap((tr) => tr.failed_cases ?? []).map(testCaseName).filter(Boolean))];
          const regressed = labels.filter((label) => passedCaseHistory.has(label));
          const err = firstErrorLine(rawText);
          const sig = labels.length ? JSON.stringify(labels) : err || failedRuns[0]?.command || checked.command;
          const repeated = sig && failedVerifyAttempts.some((a) => a.sig === sig);
          failedVerifyAttempts.push({
            attempt: ++attemptCount,
            files: [...editedFilesSinceLastVerify].slice(0, 6),
            failed: labels.slice(0, 5),
            regressed: regressed.slice(0, 4),
            err,
            sig,
          });
          if (failedVerifyAttempts.length > 6) failedVerifyAttempts.shift();

          const stuck = regressed.length > 0 || repeated || attemptCount >= 3;
          if (turn > 1 && stuck && tabuDeliveries < 3 && turn - lastTabuTurn >= 2) {
            tabuDeliveries += 1;
            lastTabuTurn = turn;
            const rows = failedVerifyAttempts.map((a) => {
              const failPart = a.failed.length > 0 ? a.failed.join(', ') : (a.err || 'verification failed');
              const regPart = a.regressed.length > 0 ? ` [REGRESSED: ${a.regressed.join(', ')}]` : '';
              return `- Attempt ${a.attempt} (files: ${a.files.join(', ')}): FAIL ${failPart}${regPart}`;
            });
            const charnovBlock = guardOn('charnov-oscillation-reset')
              ? buildCharnovOscillationSnapshot(sessionCwd)
              : '';
            allNotes.push(
              [
                'Stuck-repair tabu ledger (do not repeat falsified attempts or re-break passing checks):',
                ...rows,
                ...(charnovBlock ? [charnovBlock] : []),
                'Stop patching incrementally around your previous hypothesis. Re-read the relevant specification clauses directly, check what invariant all failing and previously passing tests must satisfy together, and try a genuinely different fix.',
              ].join('\n'),
            );
          }
        }
        if (testRuns.length > 0 || inlineVerifyFailure) editedFilesSinceLastVerify.clear();
      }
    }

    const afterCompaction = role === 'build' && currentMode === 'active' && !cancelled && postCompactionWorkbench;
    if (afterCompaction) {
      postCompactionWorkbench = null;
      if (!afterCompaction.anchored) {
        const wbBlock = buildCompactionWorkbenchBlock(getWorkbenchDir());
        if (wbBlock) allNotes.push(wbBlock);
      }
    }

    if (
      role === 'build' &&
      currentMode === 'active' &&
      SHELL_TOOLS.has(toolName) &&
      !cancelled &&
      !timedOut
    ) {
      const testRuns = Array.isArray(observations.test_runs) ? observations.test_runs : [];
      // Test observations also include Mix compilation, typechecks and lint commands.
      const ranTests = passed => testRuns.some(tr => tr.passed === passed &&
        analyzeVerificationCommand(tr.command, { cwd: sessionCwd })?.testRunSegments.some(
          run => run.kind === 'test_run' && !run.isMixCompile && !['lint', 'typecheck'].includes(run.scriptName),
        ));
      if (isError && rawText) {
        addGuardNote(allNotes, 'ochiai-failing-test-triage', () => ranTests(false) &&
          buildOchiaiFailingTestNote({ cwd: sessionCwd, rawText, passedCaseHistory }),
        );
      } else if (!isError && hasEditedFile) {
        addGuardNote(allNotes, 'cross-clause-reuse-check', () => {
          if (!ranTests(true)) return null;
          const note = buildCrossClauseReuseNote({
            cwd: sessionCwd,
            editedSources: [...allSessionEditedPaths],
            reported: reportedReuseClasses,
            workbenchDir: getWorkbenchDir(),
          });
          for (const name of note?.classes ?? []) reportedReuseClasses.add(name);
          return note;
        });
        addGuardNote(allNotes, 'caller-frame-mutation-guard', () => {
          if (!ranTests(true)) return null;
          return buildUnverifiedCallerReferenceTestNote({
            cwd: sessionCwd,
            editedSources: [...allSessionEditedPaths],
            workbenchDir: getWorkbenchDir(),
          });
        });
        addGuardNote(allNotes, 'workbench-compaction-bridge', () => {
          if (!ranTests(true)) return null;
          // The first result may itself be a passing test. Keep its diff check without repeating the inventory.
          return buildWorkbenchFalsificationNote({
            cwd: sessionCwd, workbenchDir: getWorkbenchDir(), includeManifest: !afterCompaction,
          });
        });
        addGuardNote(allNotes, 'late-spec-recall', () => {
          if (!ranTests(true)) return null;
          return lateSpecRecall.evaluatePostGreen({ cwd: sessionCwd, turn });
        });
        addGuardNote(allNotes, 'repetitive-new-test-breadth', () => {
          if (!ranTests(true)) return null;
          return verificationIntegrity.maybeBuildRepetitiveNewTestNote({
            cwd: sessionCwd,
            editedPaths: [...allSessionEditedPaths],
          });
        });
      }
      for (const tr of testRuns) {
        if (Array.isArray(tr.passed_cases)) {
          for (const c of tr.passed_cases) {
            const key = testCaseName(c);
            if (key && passedCaseHistory.size < 500) passedCaseHistory.add(key);
          }
        }
      }
    }

    if (
      role === 'build' &&
      currentMode === 'active' &&
      SHELL_TOOLS.has(toolName) &&
      timedOut &&
      !cancelled
    ) {
      addGuardNote(allNotes, 'timeout-liveness-triage', () =>
        buildTimeoutLivenessNote({
          cwd: sessionCwd,
          command: checked.command ?? commandVal ?? '',
          rawText,
        }),
      );
    }

    if (
      role === 'build' &&
      currentMode === 'active' &&
      !cancelled &&
      !timedOut &&
      !isError &&
      pathVal &&
      (inCheckout || (toolName === 'read' && storedReads.has(pathVal)))
    ) {
      if (toolName === 'read') {
        const startLine = Number.isInteger(inputObj.offset) && inputObj.offset >= 1 ? inputObj.offset : 1;
        const returnedLines = recordDeliveredRead(readDirectory, storedReads, {
          cwd: sessionCwd, path: pathVal, startLine, limit: inputObj.limit, rawText,
          truncation: event.details?.truncation, result: deliveryCtx.toolResult,
        });
        if (inCheckout && returnedLines > 0) {
          siblingSearch.observeRead({
            cwd: sessionCwd,
            turn,
            path: pathVal,
            startLine,
            endLine: startLine + returnedLines - 1,
          });
          if (guardOn('rothermel-verify') && rothermelSearchHitTests.size < 200) {
            for (const tp of extractSearchTestHitPaths(sessionCwd, pathVal)) {
              rothermelSearchHitTests.add(tp);
            }
          }
        }
        if (inCheckout && returnedLines > 0 && guardOn('fisheye-read')) {
          const outline = buildFisheyeOutlineNote(
            sessionCwd,
            pathVal,
            startLine,
            startLine + returnedLines - 1,
            fisheyeOutlinesSeen,
          );
          if (outline) allNotes.push(outline);
        }
        if (inCheckout && rawText) addGuardNote(allNotes, 'diff3-conflict', () => buildStage1ConflictNote(sessionCwd, pathVal, rawText));
      } else if (toolName === 'write' && inCheckout) {
        readDirectory.delete(pathVal); // The earlier lines are gone.
        const written = readBoundedCheckoutText(sessionCwd, pathVal);
        if (written != null) recordWrittenText(readDirectory, pathVal, written, [inputObj.content]);
      }
      if ((toolName === 'edit' || toolName === 'write') && tracked?.prevEditContent != null) {
        const before = tracked.prevEditContent;
        const nextText = readBoundedCheckoutText(sessionCwd, pathVal);
        if (nextText != null) {
          if (toolName === 'edit') {
            adjustReadWindowsAfterEdit(readDirectory, pathVal, before, nextText);
            recordWrittenText(readDirectory, pathVal, nextText,
              [inputObj, ...(Array.isArray(inputObj.edits) ? inputObj.edits : [])].map(edit => edit?.newText));
            addGuardNote(allNotes, 'unread-coherence', () => buildUnreadCoherenceNote(pathVal, before, nextText, readDirectory));
          }
          for (const [id, build] of EDIT_GUARDS) {
            if (toolName === 'write' && NOT_AFTER_WRITE.has(id)) continue;
            addGuardNote(allNotes, id, () => build(sessionCwd, pathVal, before, nextText));
          }
        }
      }
    }

    if (
      role === 'build' &&
      currentMode === 'active' &&
      SHELL_TOOLS.has(toolName) &&
      isError &&
      !cancelled &&
      !timedOut &&
      rawText
    ) {
      addGuardNote(allNotes, 'esm-linker-facts', () => buildEsmLinkerFactsNote(sessionCwd, rawText));
    }

    if (
      role === 'build' &&
      currentMode === 'active' &&
      !cancelled &&
      !timedOut &&
      toolName === 'find' &&
      !isError &&
      rawText
    ) {
      if (guardOn('discovered-path-radar')) {
        discoveredPathRadar.observeSearchOrListOutput({ cwd: sessionCwd, outputText: rawText });
      }
      if (guardOn('rothermel-verify') && rothermelSearchHitTests.size < 200) {
        for (const tp of extractSearchTestHitPaths(sessionCwd, rawText)) {
          rothermelSearchHitTests.add(tp);
          if (rothermelSearchHitTests.size >= 200) break;
        }
      }
    }

    if (
      role === 'build' &&
      currentMode === 'active' &&
      !cancelled &&
      !timedOut &&
      (toolName === 'grep' || SHELL_TOOLS.has(toolName))
    ) {
      if (!isError && rawText) {
        siblingSearch.observeSearch({
          cwd: sessionCwd,
          turn,
          toolName,
          command: checked.command ?? commandVal ?? '',
          outputText: rawText,
        });
        if (SHELL_TOOLS.has(toolName)) {
          siblingSearch.observeShellInspection({
            cwd: sessionCwd,
            turn,
            command: checked.command ?? commandVal ?? '',
            outputText: rawText,
          });
        }
        if (guardOn('discovered-path-radar')) {
          discoveredPathRadar.observeSearchOrListOutput({ cwd: sessionCwd, outputText: rawText });
        }
        const effectiveSearchCmd = checked.command ?? commandVal ?? '';
        if (
          guardOn('rothermel-verify') &&
          rothermelSearchHitTests.size < 200 &&
          (toolName === 'grep' || RE_SEARCH_OR_LIST_SHELL_CMD.test(effectiveSearchCmd))
        ) {
          for (const tp of extractSearchTestHitPaths(sessionCwd, rawText)) {
            rothermelSearchHitTests.add(tp);
            if (rothermelSearchHitTests.size >= 200) break;
          }
        }
      }
      const zeroQuery = extractZeroHitSearchQuery({
        toolName,
        inputObj,
        command: checked.command ?? commandVal ?? '',
        exitCode: checked.exitCode,
        rawText,
        isError,
      });
      if (zeroQuery) {
        addGuardNote(allNotes, 'zero-hit-search-fallback', () => buildZeroHitSearchFallbackNote(sessionCwd, zeroQuery));
      }
    }

    if (
      role === 'build' &&
      currentMode === 'active' &&
      !cancelled &&
      !timedOut &&
      !isError &&
      (toolName === 'edit' || toolName === 'write') &&
      inCheckout
    ) {
      addGuardNote(allNotes, 'codegen-provenance', () => {
        const hit = resolveCodegenProvenance(sessionCwd, pathVal, tracked?.prevEditContent ?? null);
        if (!hit?.bannerOnly) return hit;
        if (packCoveredBanners.has(hit.key)) return null;

        const saidByPack = decision.actions.some(action =>
          action.action_type === 'tell' &&
          action.pack_layer === 'stack' &&
          GENERATED_EDIT_RULE_PACKS.get(action.rule_id) === action.pack_id &&
          outcomes.some(outcome => outcome.record_id === action.record_id &&
            outcome.status === (deliverViaSteer ? 'proposed' : 'delivered')));
        if (!saidByPack) return hit;

        // Remember the coverage across edits without spending a provenance note slot.
        packCoveredBanners.add(hit.key);
        return null;
      });
    }

    if (
      role === 'build' &&
      currentMode === 'active' &&
      !cancelled &&
      !timedOut &&
      guardOn('post-panic-operator-sibling-sweep')
    ) {
      if (SHELL_TOOLS.has(toolName) && (isError || (typeof checked?.exitCode === 'number' && checked.exitCode !== 0))) {
        panicOperatorSweep.observeCommandResult({
          output: rawText,
          exitCode: typeof checked?.exitCode === 'number' && checked.exitCode !== 0 ? checked.exitCode : 1,
          turn,
        });
      } else if (!isError && (toolName === 'edit' || toolName === 'write') && inCheckout && pathVal) {
        const directOld = typeof inputObj?.oldText === 'string'
          ? inputObj.oldText
          : typeof inputObj?.old_string === 'string'
            ? inputObj.old_string
            : null;
        const directNew = typeof inputObj?.newText === 'string'
          ? inputObj.newText
          : typeof inputObj?.new_string === 'string'
            ? inputObj.new_string
            : null;
        let oldSlice = directOld;
        let newSlice = directNew;
        if (oldSlice === null || newSlice === null) {
          const afterText = readBoundedCheckoutText(sessionCwd, pathVal);
          if (typeof tracked?.prevEditContent === 'string' && typeof afterText === 'string') {
            const diffed = extractChangedLineSlices(tracked.prevEditContent, afterText);
            oldSlice = diffed.oldText;
            newSlice = diffed.newText;
          }
        }
        const sweepHit = panicOperatorSweep.observeEdit({
          filePath: pathVal,
          oldText: oldSlice ?? '',
          newText: newSlice ?? '',
          cwd: sessionCwd,
          modifiedFiles: [...allSessionEditedPaths],
          turn,
        });
        if (sweepHit?.triggered && sweepHit.note) {
          reviewerAuditTelemetry.postPanicOperatorSweepDelivered += 1;
          allNotes.push(sweepHit.note);
          onAuditDecision?.({
            guard: 'post-panic-operator-sibling-sweep',
            decision: 'delivered',
            kind: sweepHit.panic.kind,
            siteCount: sweepHit.sites.length,
            turn,
          });
        }
        const fullAfterText = readBoundedCheckoutText(sessionCwd, pathVal) ?? '';
        const eqCandidates = findSemanticEqualityCandidatesInText({
          filePath: pathVal,
          addedText: newSlice ?? '',
          fullFileText: fullAfterText,
        }).filter((hit) => !semanticEqWarned.has(`${hit.path}::${hit.expr}`));
        if (eqCandidates.length > 0) {
          for (const hit of eqCandidates) semanticEqWarned.add(`${hit.path}::${hit.expr}`);
          const eqNote = formatBuilderSemanticEqualityNote(eqCandidates);
          if (eqNote) allNotes.push(eqNote);
        }
      }
    }

    if (
      role === 'build' &&
      currentMode === 'active' &&
      SHELL_TOOLS.has(toolName) &&
      !isError &&
      !cancelled &&
      !timedOut &&
      commandVal
    ) {
      addGuardNote(allNotes, 'nonvacuous-test-guard', () => buildNonVacuousTestNote(commandVal, rawText));
      if (guardOn('repetitive-new-test-breadth')) {
        const breadthNote = verificationIntegrity.maybeBuildRepetitiveNewTestNote({
          cwd: sessionCwd,
          editedPaths: [...allSessionEditedPaths],
        });
        if (breadthNote) allNotes.push(breadthNote);
      }
      if (guardOn('discovered-path-radar')) {
        const radarNote = discoveredPathRadar.maybeBuildMidBuildRadarNote(
          discoveredPathRadar.evaluate({
            cwd: sessionCwd,
            editedPaths: [...allSessionEditedPaths],
          }),
        );
        if (radarNote) allNotes.push(radarNote);
      }
      if (greenTestRun && allSessionEditedPaths.size > 0) {
        const baseRef = buildStart?.head || 'HEAD';
        const firstGreenCandidates = [];
        if (f0LifecycleSnapshot === null && reviewRound === 0 && guardOn('expected-output-format-validity')) {
          const bullets = expectedOutputFormat.peekFirstGreenBullets(
            analyzeExpectedOutputFormat({
              cwd: sessionCwd,
              baseRef,
            }),
          );
          if (bullets.length > 0) {
            firstGreenCandidates.push({
              tag: 'expected-output-format-validity',
              bullets,
              commit: () => expectedOutputFormat.markFirstGreenNoteDelivered(),
            });
          }
        }
        if (f0LifecycleSnapshot === null && reviewRound === 0 && guardOn('convergent-path-agreement')) {
          const bullets = convergentPaths.peekFirstGreenBullets(
            analyzeConvergentPathAgreement({
              cwd: sessionCwd,
              baseRef,
            }),
          );
          if (bullets.length > 0) {
            firstGreenCandidates.push({
              tag: 'convergent-path-agreement',
              bullets,
              commit: () => convergentPaths.markFirstGreenNoteDelivered(),
            });
          }
        }
        if (f0LifecycleSnapshot === null && reviewRound === 0 && guardOn('snapshot-rollback-fidelity')) {
          const bullets = snapshotRollback.peekFirstGreenBullets(
            analyzeSnapshotRollbackFidelity({
              cwd: sessionCwd,
              baseRef,
            }),
          );
          if (bullets.length > 0) {
            firstGreenCandidates.push({
              tag: 'snapshot-rollback-fidelity',
              bullets,
              commit: () => snapshotRollback.markFirstGreenNoteDelivered(),
            });
          }
        }
        if (f0LifecycleSnapshot === null && reviewRound === 0 && guardOn('evaluator-registration-parity')) {
          const bullets = evaluatorParity.peekFirstGreenBullets(
            analyzeEvaluatorRegistrationParity({
              cwd: sessionCwd,
              baseRef,
            }),
          );
          if (bullets.length > 0) {
            firstGreenCandidates.push({
              tag: 'evaluator-registration-parity',
              bullets,
              commit: () => evaluatorParity.markFirstGreenNoteDelivered(),
            });
          }
        }
        if (f0LifecycleSnapshot === null && reviewRound === 0 && guardOn('recursion-cutoff-audit')) {
          const bullets = recursionCutoff.peekFirstGreenBullets(
            analyzeRecursionCutoffAndSymbolicStop({
              cwd: sessionCwd,
              baseRef,
            }),
          );
          if (bullets.length > 0) {
            firstGreenCandidates.push({
              tag: 'recursion-cutoff-audit',
              bullets,
              commit: () => recursionCutoff.markFirstGreenNoteDelivered(),
            });
          }
        }
        if (f0LifecycleSnapshot === null && reviewRound === 0 && guardOn('sibling-continuation-audit')) {
          const bullets = siblingContinuation.peekFirstGreenBullets(
            analyzeSiblingContinuationScope({
              cwd: sessionCwd,
              baseRef,
            }),
          );
          if (bullets.length > 0) {
            firstGreenCandidates.push({
              tag: 'sibling-continuation-audit',
              bullets,
              commit: () => siblingContinuation.markFirstGreenNoteDelivered(),
            });
          }
        }
        if (f0LifecycleSnapshot === null && reviewRound === 0 && guardOn('container-inheritance-audit')) {
          const bullets = containerInheritance.peekFirstGreenBullets(
            analyzeContainerGateAndInheritanceInvalidation({
              cwd: sessionCwd,
              baseRef,
            }),
          );
          if (bullets.length > 0) {
            firstGreenCandidates.push({
              tag: 'container-inheritance-audit',
              bullets,
              commit: () => containerInheritance.markFirstGreenNoteDelivered(),
            });
          }
        }
        if (f0LifecycleSnapshot === null && reviewRound === 0 && guardOn('partial-load-write-set-audit')) {
          const bullets = partialLoadWriteSet.peekFirstGreenBullets(
            analyzePartialLoadWriteSet({
              cwd: sessionCwd,
              baseRef,
            }),
          );
          if (bullets.length > 0) {
            firstGreenCandidates.push({
              tag: 'partial-load-write-set-audit',
              bullets,
              commit: () => partialLoadWriteSet.markFirstGreenNoteDelivered(),
            });
          }
        }
        if (f0LifecycleSnapshot === null && reviewRound === 0 && guardOn('boundary-purity-audit')) {
          const bullets = boundaryPurity.peekFirstGreenBullets(
            analyzeBoundaryPurityAndStdoutContract({
              cwd: sessionCwd,
              baseRef,
              specText: resolveAttachedSpecText(),
            }),
          );
          if (bullets.length > 0) {
            firstGreenCandidates.push({
              tag: 'boundary-purity-audit',
              bullets,
              commit: () => boundaryPurity.markFirstGreenNoteDelivered(),
            });
          }
        }
        if (f0LifecycleSnapshot === null && reviewRound === 0 && guardOn('exception-and-cached-delegate-audit')) {
          const auditMeta = {
            revision: evidenceRevision(observations.git),
            turn,
            round: reviewRound,
          };
          const bullets = exceptionAndCachedDelegate.peekFirstGreenBullets(
            analyzeExceptionScopeAndCachedDelegate({
              cwd: sessionCwd,
              baseRef,
            }),
            auditMeta,
          );
          if (bullets.length > 0) {
            firstGreenCandidates.push({
              tag: 'exception-and-cached-delegate-audit',
              bullets,
              commit: () => exceptionAndCachedDelegate.markFirstGreenNoteDelivered(auditMeta),
              skip: (reason) => exceptionAndCachedDelegate.markFirstGreenNoteSkipped(reason, auditMeta),
            });
          }
        }
        if (f0LifecycleSnapshot === null && reviewRound === 0 && guardOn('lifecycle-and-provenance-audit')) {
          const bullets = lifecycleAndProvenance.peekFirstGreenBullets(
            analyzeLifecycleAndProvenance({
              cwd: sessionCwd,
              baseRef,
            }),
          );
          if (bullets.length > 0) {
            firstGreenCandidates.push({
              tag: 'lifecycle-and-provenance-audit',
              bullets,
              commit: () => lifecycleAndProvenance.markFirstGreenNoteDelivered(),
            });
          }
        }
        if (f0LifecycleSnapshot === null && reviewRound === 0 && guardOn('hidden-symbol-and-reason-pair-audit')) {
          const bullets = hiddenSymbolAndReasonPair.peekFirstGreenBullets(
            analyzeHiddenSymbolAndReasonPair({
              cwd: sessionCwd,
              baseRef,
            }),
          );
          if (bullets.length > 0) {
            firstGreenCandidates.push({
              tag: 'hidden-symbol-and-reason-pair-audit',
              bullets,
              commit: () => hiddenSymbolAndReasonPair.markFirstGreenNoteDelivered(),
            });
          }
        }
        if (f0LifecycleSnapshot === null && reviewRound === 0 && guardOn('external-consumer-contract-audit')) {
          const bullets = externalConsumerContract.peekFirstGreenBullets(
            analyzeExternalConsumerContract({
              cwd: sessionCwd,
              baseRef,
            }),
          );
          if (bullets.length > 0) {
            firstGreenCandidates.push({
              tag: 'external-consumer-contract-audit',
              bullets,
              commit: () => externalConsumerContract.markFirstGreenNoteDelivered(),
            });
          }
        }
        if ((reviewRound > 0 || postF0Preservation.hasBaseline()) && guardOn('post-f0-preservation-audit')) {
          const preservationBullets = postF0Preservation.peekPreservationBullets(
            analyzePostF0PreservationDelta({
              cwd: sessionCwd,
              baseRef,
              baselineFiles: postF0Preservation.getBaselineFiles(),
            }),
          );
          if (preservationBullets.length > 0) {
            postF0Preservation.markPreservationNoteDelivered();
            allNotes.push(
              [
                '[post-f0-preservation-audit] Before wrapping up verification, check post-F0 invariant preservation against the specification:',
                ...preservationBullets,
              ].join('\n'),
            );
          }
        }
        if (reviewRound > 0 && guardOn('lifecycle-and-provenance-audit')) {
          const repairLifecycleBullets = lifecycleAndProvenance.peekRepairBullets(
            analyzeLifecycleAndProvenance({
              cwd: sessionCwd,
              baseRef,
            }),
          );
          if (repairLifecycleBullets.length > 0) {
            lifecycleAndProvenance.markRepairNoteDelivered();
            allNotes.push(
              [
                '[lifecycle-and-provenance-audit] Before wrapping up repair verification, check lifecycle consumer provisioning and request provenance parity:',
                ...repairLifecycleBullets,
              ].join('\n'),
            );
          }
        }
        if (reviewRound > 0 && guardOn('hidden-symbol-and-reason-pair-audit')) {
          const repairHiddenBullets = hiddenSymbolAndReasonPair.peekRepairBullets(
            analyzeHiddenSymbolAndReasonPair({
              cwd: sessionCwd,
              baseRef,
            }),
          );
          if (repairHiddenBullets.length > 0) {
            hiddenSymbolAndReasonPair.markRepairNoteDelivered();
            allNotes.push(
              [
                '[hidden-symbol-and-reason-pair-audit] Before wrapping up repair verification, check hidden-symbol namespace isolation and diagnostic reason pairs:',
                ...repairHiddenBullets,
              ].join('\n'),
            );
          }
        }
        if (reviewRound > 0 && guardOn('external-consumer-contract-audit')) {
          const repairConsumerBullets = externalConsumerContract.peekRepairBullets(
            analyzeExternalConsumerContract({
              cwd: sessionCwd,
              baseRef,
            }),
          );
          if (repairConsumerBullets.length > 0) {
            externalConsumerContract.markRepairNoteDelivered();
            allNotes.push(
              [
                '[external-consumer-contract-audit] Before wrapping up repair verification, check direct external-caller top-level return shapes across sibling entry points:',
                ...repairConsumerBullets,
              ].join('\n'),
            );
          }
        }
        if (reviewRound > 0 && guardOn('boundary-purity-audit')) {
          const repairPurityBullets = boundaryPurity.peekRepairBullets(
            analyzeBoundaryPurityAndStdoutContract({
              cwd: sessionCwd,
              baseRef,
              beforeLazyImports: boundaryPurity.getPreReviewLazyImports(),
              specText: resolveAttachedSpecText(),
            }),
          );
          if (repairPurityBullets.length > 0) {
            boundaryPurity.markRepairNoteDelivered();
            allNotes.push(
              [
                '[boundary-purity-audit] Before wrapping up repair verification, check CLI stdout and cold-process purity boundaries:',
                ...repairPurityBullets,
              ].join('\n'),
            );
          }
        }
        if (reviewRound > 0 && guardOn('exception-and-cached-delegate-audit')) {
          const repairAuditMeta = {
            revision: evidenceRevision(observations.git),
            turn,
            round: reviewRound,
          };
          const repairExceptionBullets = exceptionAndCachedDelegate.peekRepairBullets(
            analyzeExceptionScopeAndCachedDelegate({
              cwd: sessionCwd,
              baseRef,
            }),
            repairAuditMeta,
          );
          if (repairExceptionBullets.length > 0) {
            exceptionAndCachedDelegate.markRepairNoteDelivered(repairAuditMeta);
            allNotes.push(
              [
                '[exception-and-cached-delegate-audit] Before wrapping up repair verification, check diagnostic exception scope and cached-delegate parity:',
                ...repairExceptionBullets,
              ].join('\n'),
            );
          }
        }
        if (reviewRound > 0 && guardOn('recursion-cutoff-audit')) {
          const repairBullets = recursionCutoff.peekRepairInflationBullets(
            analyzeRecursionCutoffAndSymbolicStop({
              cwd: sessionCwd,
              baseRef,
              beforeGuards: recursionCutoff.getPreReviewGuards(),
              includeRemovedBaselineAsBefore: true,
            }),
          );
          if (repairBullets.length > 0) {
            recursionCutoff.markRepairInflationNoteDelivered();
            allNotes.push(
              [
                '[recursion-cutoff-audit] Before wrapping up repair verification, resolve recursion-cutoff threshold inflation:',
                ...repairBullets,
              ].join('\n'),
            );
          }
        }
        if (guardOn('falsification-contract-audit')) {
          const bullets = falsificationContract.peekFirstGreenBullets(
            analyzeFalsificationAndPublicContracts({
              cwd: sessionCwd,
              specText: resolveAttachedSpecText(),
              matrixRows: lastKnownMatrixRows,
              editedPaths: [...allSessionEditedPaths],
              baseRef,
            }),
          );
          if (bullets.length > 0) {
            firstGreenCandidates.push({
              tag: 'falsification-contract-audit',
              bullets,
              commit: () => falsificationContract.markFirstGreenNoteDelivered(),
            });
          }
        }
        if (guardOn('representation-consumer-sweep')) {
          const bullets = representationConsumers.peekFirstGreenBullets(
            analyzeRepresentationConsumerSweep({
              cwd: sessionCwd,
              baseRef,
              ruledOutPaths: verifiedSiblingPaths(observations.git),
            }),
          );
          if (bullets.length > 0) {
            firstGreenCandidates.push({
              tag: 'representation-consumer-sweep',
              bullets,
              commit: () => representationConsumers.markFirstGreenNoteDelivered(),
            });
          }
        }
        if (guardOn('context-variation-falsification')) {
          const bullets = contextVariation.peekFirstGreenBullets(
            analyzeContextVariationFalsification({
              cwd: sessionCwd,
              baseRef,
            }),
          );
          if (bullets.length > 0) {
            firstGreenCandidates.push({
              tag: 'context-variation-falsification',
              bullets,
              commit: () => contextVariation.markFirstGreenNoteDelivered(),
            });
          }
        }
        if (firstGreenCandidates.length > 0) {
          const chosenBullets = [];
          const chosenTags = [];
          for (const cand of firstGreenCandidates) {
            if (chosenBullets.length >= 2) {
              cand.skip?.('first_green_slot_budget_reached');
              continue;
            }
            const take = cand.bullets.slice(0, 2 - chosenBullets.length);
            if (take.length > 0) {
              cand.commit();
              chosenTags.push(cand.tag);
              chosenBullets.push(...take);
            }
          }
          if (chosenBullets.length > 0) {
            allNotes.push(
              [
                `[${chosenTags.join(' + ')}] Before wrapping up verification, address remaining behavioral falsification or consumer coverage:`,
                ...chosenBullets,
              ].join('\n'),
            );
          }
        }
      }
    }

    if (guardOn('rothermel-verify') && role === 'build' && currentMode === 'active') {
      if (directEdit) {
        rothermelAllEditedSources.add(pathVal);
        recordRothermelEdit(pathVal, sourceChangedSinceCheck(sessionCwd, pathVal, rothermelLastCheckedContent.get(pathVal)));
        passingSelectionRetention.observeSourcesEdited({
          cwd: sessionCwd,
          pathVal,
          prevContent: tracked?.prevEditContent ?? null,
          editedPaths: [...rothermelAllEditedSources],
        });
      } else if (SHELL_TOOLS.has(toolName) && (checked.command ?? rawCommand)) {
        for (const bp of extractBashWrittenProductionPaths(sessionCwd, checked.command ?? rawCommand ?? '')) {
          rothermelAllEditedSources.add(bp);
        }
      }
      if (!directEdit && (tail !== null || SHELL_TOOLS.has(toolName))) {
        // Shell rewrites (including python/node heredocs) have no single pathVal. Compare tracked sources with their last checked contents.
        for (const rel of rothermelAllEditedSources) {
          if (rothermelEditedSinceCheck.has(rel)) continue;
          if (sourceChangedSinceCheck(sessionCwd, rel, rothermelLastCheckedContent.get(rel))) {
            recordRothermelEdit(rel, true);
          }
        }
        passingSelectionRetention.observeSourcesEdited({
          cwd: sessionCwd,
          editedPaths: [...rothermelAllEditedSources],
        });
      }
      if ((SHELL_TOOLS.has(toolName) || toolName === 'read') && rawText) {
        const svc = detectUnavailableTestServices(tail ?? shellCommand ?? pathVal ?? '', rawText, sessionCwd);
        for (const drv of svc.drivers) rothermelUnavailableDrivers.add(drv);
        for (const st of svc.suites) rothermelUnavailableSuites.add(st);
      }
      if (
        SHELL_TOOLS.has(toolName) &&
        shellPassed &&
        !withholdPass &&
        !observedTestFailure &&
        !reportsZeroTests(rawText) &&
        !reportsNoJvmTests(rawLines)
      ) {
        const summaryVerifiedPass = Boolean(
          observations.test_runs?.some((tr) => tr.passed === true) || readTestSummary(rawLines) === true,
        );
        passingSelectionRetention.observePassingCommand({
          cwd: sessionCwd,
          command: checked.command ?? rawCommand ?? '',
          outputText: rawText,
          editedSources: [...rothermelAllEditedSources],
          summaryVerifiedPass,
          turn,
        });
      }
      const verifiedCommand = shellPassed && !withholdPass && !observedTestFailure && (tail ?? shellCommand);
      if (verifiedCommand && !reportsZeroTests(rawText) && !reportsNoJvmTests(rawLines)) {
        const scope = classifyModuleVerificationScope(verifiedCommand, sessionCwd);
        if (scope.isFullSuite || scope.unfilteredTestPaths.length || scope.directories.length) {
          for (const rel of rothermelEditedSinceCheck) {
            const snap = readBoundedCheckoutText(sessionCwd, rel);
            if (snap != null) rothermelLastCheckedContent.set(rel, snap);
          }
          rothermelEditedSinceCheck.clear();
          for (const tool of scope.fullSuites) {
            if (tool === 'pytest' || tool === 'unittest') rothermelVerifiedTests.add('__PYTHON_FULL__');
            else if (!['go', 'cargo', 'mix'].includes(tool)) rothermelVerifiedTests.add('__FULL__');
          }
          for (const dir of scope.directories) rothermelVerifiedTests.add(dir);
          for (const file of scope.unfilteredTestPaths) {
            rothermelVerifiedTests.add(file);
            rothermelEverVerifiedTests.add(file);
          }
          for (const file of rothermelPendingModules) {
            if (moduleCoveredByVerification(file, rothermelVerifiedTests)) {
              rothermelPendingModules.delete(file);
              rothermelNarrowedAfterPassModules.delete(file);
            }
          }
        }
        const newlyNarrowed = [];
        for (const file of scope.filteredTargetPaths) {
          if (!rothermelPendingModules.has(file)) continue;
          rothermelNarrowedAfterPassModules.add(file);
          if (!rothermelNarrowedWarnedModules.has(file)) {
            rothermelNarrowedWarnedModules.add(file);
            newlyNarrowed.push(file);
          }
        }
        if (newlyNarrowed.length > 0) {
          allNotes.push(
            `[rothermel-verify] Narrowed test scope warning: ${newlyNarrowed.map((p) => `\`${p}\``).join(', ')} previously passed as a full module, and this command ran only a filtered subset after new source edits. Re-run ${newlyNarrowed.join(' ')} without selector filters before finishing so excluded baseline tests in that module are not regressed.`,
          );
        }
      }
    }

    if (role === 'review' && reviewDepth > 0 && currentMode === 'active') {
      if (!reviewSoftBudgetSent && turn >= 7 && turn < 10) {
        reviewSoftBudgetSent = true;
        allNotes.push(
          '[review-budget] You have completed 7 inspection turns (and production diffs/new files were preloaded). Batch any remaining caller or edge checks into 1-2 turns and prepare to submit modulator_complete_review.',
        );
      } else if (!reviewHardBudgetSent && turn >= 10) {
        reviewHardBudgetSent = true;
        allNotes.push(
          '[review-budget] Final inspection budget reached (10 turns). Do not start new speculative reads or searches; call modulator_complete_review now with every concrete verified blocking defect (or verdict "pass" if none was confirmed).',
        );
      }
    }

    const noteTool = allNotes.length > initialNoteCount ? toolName : null;
    const toolNotes = deliverViaSteer ? [] : allNotes;

    if (deliverViaSteer && allNotes.length > 0) {
      pendingUserSteers.push({ notes: allNotes, callId, outcomes: resultOutcomes, noteTool });
    } else {
      onToolResultActivity?.(resultOutcomes, noteTool);
    }

    if (!wasTransformed && toolNotes.length === 0) {
      return undefined;
    }

    const baseContent = wasTransformed
      ? deliveryCtx.toolResult.content
      : originalContent;

    const finalContent = [
      ...baseContent,
      ...toolNotes.map((text) => ({ type: 'text', text })),
    ];

    const existingDetails =
      event.details && typeof event.details === 'object' ? { ...event.details } : {};
    if (deliveryCtx.toolResult?.storedArtifactPath) {
      existingDetails.storedArtifactPath = deliveryCtx.toolResult.storedArtifactPath;
    }

    return {
      content: finalContent,
      isError, // Strictly preserved!
      details: existingDetails,
      ...(!wasTransformed && event.structuredContent !== undefined
        ? { structuredContent: event.structuredContent } : {}),
    };
  }

  // A file and line tell the builder where to look, but leave it guessing what to fix.
  // Ask once in the same review. Validate the effective normalized finding list (`listFindings`)
  // so a 0-finding `needs-fix` with a placeholder or blank summary cannot bypass clarification.
  function findingDetailRequest(result) {
    if (askedForFindingDetails || role !== 'review' || !startMetadata.review_depth || !result) return '';
    const rawFindings = Array.isArray(result.findings) ? result.findings : [];
    if (rawFindings.length === 0) {
      if (effectiveReviewVerdict(result.verdict, rawFindings) === 'needs-fix' && hasOnlyVacuousEffectiveBlockers(result)) {
        return 'Your needs-fix verdict has no concrete findings and only a placeholder or empty summary. Describe the specific defect in findings (with file, line, and what goes wrong), or submit verdict "pass" if no defect exists. If you used modulator_complete_review, call it again with the complete verdict.';
      }
      return '';
    }
    const missing = [];
    for (const [index, finding] of rawFindings.entries()) {
      if (finding.severity === 'blocking' && isVacuousBlockingFinding(finding, index)) {
        missing.push(index + 1);
      }
    }
    if (!missing.length) return '';
    return `Explain what goes wrong in blocking ${missing.length === 1 ? 'finding' : 'findings'} ${missing.join(', ')}. Replace any placeholder title with a concrete defect summary and explanation. If you used modulator_complete_review, call it again with the complete verdict.`;
  }

  async function onFinishAttempt(event = {}, ctx = {}) {
    if (role === 'build' && !firstBuildFinishCaptured && adapter.getMode() !== 'off') {
      firstBuildFinishCaptured = true;
      try {
        onFirstFinishAttempt?.({
          cwd: sessionCwd,
          baseSha: buildStart?.head ?? null,
          turn,
          leafId: ctx?.sessionManager?.getLeafId?.() ?? null,
        });
      } catch {
        // A study snapshot error must not break build completion.
      }
    }
    const result = await finishWithReviewScope(event, ctx);
    if (event.verdict) verdictRefused = result.refused;
    onFinishResult?.(result);
    return result;
  }

  async function finishWithReviewScope(event, ctx) {
    reviewScope = null;
    const result = await attemptFinish(event, ctx);
    reportUnresolvedChecks(result, ctx);
    const scope = reviewScope;
    if (!scope) return result;
    // An earlier review can cover these changes when a session continues after it.
    if (reviewedRevisions.has(scope.revision)) result.alreadyReviewed = true;
    if (scope.revision && ['pass', 'needs-fix'].includes(result.reviewResult?.verdict)) reviewedRevisions.add(scope.revision);
    if (!result.accepted || result.mode === 'silent') return result;

    const { decision } = result;
    const reviewApplies = adapter.getAllowReviewCalls() && (decision.review_undetermined ||
      decision.records?.some(rec => rec.mode === 'active' && rec.opportunity.action_type === 'review'));
    const commitReason = scope.problem && reviewApplies ? scope.problem : null;
    if (commitReason) warnUser(`Commits made during this build did not get a self-review: ${commitReason}.`, ctx);
    // A commit arriving during verdict delivery still needs a review.
    if (scope.end && (scope.problem || !result.reviewSkipReason)) buildStart = scope.end;
    return commitReason ? { ...result, reviewSkipReason: result.reviewSkipReason ?? commitReason } : result;
  }

  /**
   * Handle a finish attempt (from explicit completion tool OR `agent_before_settle`).
   * Enforces `chat` vs `build`/`review` gating, combined finish refusals,
   * isolated-worktree same-model `Review`, review-result event recording, and repair return.
   */
  async function attemptFinish(event, ctx) {
    const currentMode = adapter.getMode();
    if (currentMode === 'off') {
      return { accepted: true, refused: false, mode: 'off' };
    }

    if (!started) {
      await onSessionStart({}, ctx);
    }
    if (turn === 0) turn = 1;

    const finishKind = event.finish_kind ?? (role === 'chat' ? 'reply' : role === 'review' ? 'review_verdict' : 'completion_tool');
    // Review verdicts and acceptance both evaluate pending obligations. Reuse the
    // attempt snapshot without forwarding the review brief or inventing a chat snapshot.
    const finishEvidence = finishStackEvidence;

    function recordAccepted(attempt, reason) {
      if (role === 'build') {
        openReview = null;
        repairedReviews.clear();
        heldAnswer = null;
        passedRevision = null;
        dropWitnesses();
        dropSpecVerifier();
      }
      const accepted = recordAndValidateEvent({
        schema_version: SCHEMA_VERSIONS.EVENT,
        session_id: sessionId, phase, role, turn, seq: nextSeq(),
        type: 'finish', call_id: null, finish_status: 'accepted', finish_kind: finishKind,
        ...(reason ? { reason } : {}),
        observations: {
          ...captureObservationsForEvent({
            cwd: sessionCwd, eventType: 'finish', role, finishStatus: 'accepted',
            elapsedMs: elapsedMs(), maxElapsedMs,
          }),
          ...finishEvidence(attempt),
        },
        timestamp: makeTimestamp(),
      });
      engine.evaluate(accepted);
      return accepted;
    }

    const openObligations = role === 'chat' && detectOpenObligations(engine, sessionId);

    // Ordinary `chat` replies never trigger `Review` or heavy `build` finish gates
    // unless an open obligation exists.
    if (role === 'chat' && finishKind === 'reply' && !openObligations) {
      const acceptedEvent = recordAccepted(null, 'Ordinary chat reply completed with no open obligations');
      return { accepted: true, refused: false, chatBypass: true, event: acceptedEvent };
    }

    // Review selection consumes the session's allowance. Defer it for this
    // attempt only, while still evaluating the ordinary finish gates first.
    let rothermelReason;
    let rothermelIsRepairScopeHold = false;
    let selectionRetentionHold = null;
    const hasPendingSelectionRetention =
      guardOn('rothermel-verify') &&
      role === 'build' &&
      currentMode === 'active' &&
      finishKind !== 'review_verdict' &&
      passingSelectionRetention.hasPendingHoldCandidate({
        cwd: sessionCwd,
        summary: event.summary,
        notes: event.notes,
      });
    const canCheckRothermel =
      rothermelRefusals < 1 ||
      (reviewRound > 0 &&
        rothermelRepairScopeRefusals < 1 &&
        rothermelPendingModules.size > 0) ||
      hasPendingSelectionRetention;
    if (
      guardOn('rothermel-verify') &&
      role === 'build' &&
      currentMode === 'active' &&
      finishKind !== 'review_verdict' &&
      canCheckRothermel
    ) {
      const gateEval = explainRothermelVerifyGate({
        cwd: sessionCwd,
        editedSinceCheck: rothermelEditedSinceCheck,
        lastCheckedContent: rothermelLastCheckedContent,
        allEditedSources: rothermelAllEditedSources,
        verifiedTestFiles: rothermelVerifiedTests,
        previouslyPassedTestFiles: rothermelEverVerifiedTests,
        unfilteredPassedTestFiles: rothermelPendingModules,
        narrowedModules: rothermelNarrowedAfterPassModules,
        priorHoldContent: rothermelPriorHoldContent,
        unavailableDrivers: rothermelUnavailableDrivers,
        unavailableSuites: rothermelUnavailableSuites,
        searchHitPaths: rothermelSearchHitTests,
      });
      rothermelIsRepairScopeHold = reviewRound > 0 && gateEval.invalidatedPriorModules.length > 0;
      const baseRothermelReason =
        rothermelRefusals < 1 || rothermelIsRepairScopeHold ? gateEval.reason : null;
      selectionRetentionHold = passingSelectionRetention.evaluateFinishHold({
        cwd: sessionCwd,
        summary: event.summary,
        notes: event.notes,
      });
      if (baseRothermelReason && selectionRetentionHold?.reason) {
        rothermelReason = [
          baseRothermelReason,
          selectionRetentionHold.reason.replace(/^\[Rothermel post-edit verification\]\n/, ''),
        ].join('\n');
      } else {
        rothermelReason = baseRothermelReason ?? selectionRetentionHold?.reason ?? null;
      }
    }
    let lateSpecRecallReason;
    const closeoutSpecRecallRuleId = guardOn('late-spec-recall')
      ? 'late-spec-recall'
      : guardOn('sprinter-closeout-spec-recall') && turn >= 18
        ? 'sprinter-closeout-spec-recall'
        : null;
    if (
      closeoutSpecRecallRuleId &&
      role === 'build' &&
      currentMode === 'active' &&
      finishKind !== 'review_verdict'
    ) {
      lateSpecRecallReason = lateSpecRecall.evaluateFinishHold({
        cwd: sessionCwd,
        turn,
      });
    }

    const retiredTestChecks =
      role === 'build' && observedFailedTestCommands.size > 0
        ? findRetiredScratchTestChecks({
            cwd: sessionCwd,
            commands: [...observedFailedTestCommands.values()],
            baseRef: buildStart?.head || 'HEAD',
          })
        : [];

    if (Array.isArray(event.matrix_rows) && event.matrix_rows.length > 0) {
      lastKnownMatrixRows = event.matrix_rows;
    }
    const preFinishGitObs =
      role === 'build' && currentMode === 'active' && finishKind !== 'review_verdict' && sessionCwd
        ? captureGitObservation(sessionCwd, { disabledRules: roleDisabledRules() })
        : null;
    const preFinishGit = preFinishGitObs?.git ?? null;

    let oversizedChangeHoldReason = null;
    let oversizedHoldKey = null;
    if (
      role === 'build' &&
      currentMode === 'active' &&
      finishKind !== 'review_verdict' &&
      adapter.getAllowReviewCalls() &&
      (preFinishGitObs?.oversizedChanges?.length > 0 ||
        (preFinishGitObs?.missing === 'git_diff_incomplete' &&
          preFinishGitObs?.incompleteDetail?.includes('exceeds the')))
    ) {
      const items = preFinishGitObs.oversizedChanges ?? [];
      oversizedHoldKey = [
        evidenceRevision(preFinishGit) ?? preFinishGit?.head_sha ?? 'dirty',
        ...items.map((x) => `${x.path}:${x.kind}:${x.bytes}`),
        preFinishGitObs.incompleteDetail ?? '',
      ].join('|');
      if (!oversizedChangeHoldKeys.has(oversizedHoldKey)) {
        const lines = [];
        const reported = new Set();
        for (const item of items) {
          const path = JSON.stringify(item.path);
          const limit = formatObservationBytes(item.limitBytes);
          if (!reported.has(item.scope) && item.scope !== 'untracked') {
            const source = item.scope === 'patch' ? 'Tracked patch' : 'Combined file size';
            lines.push(`${source} (${formatObservationBytes(item.totalBytes)}) exceeds the ${limit} buffer.`);
            reported.add(item.scope);
          }
          const type = item.kind.startsWith('untracked') ? 'untracked' : 'tracked';
          const size = item.bytes == null ? '' : ` ${formatObservationBytes(item.bytes)}`;
          const threshold = item.scope === 'untracked' ? ` (review threshold ${limit})` : '';
          lines.push(`- ${path} (${type}${item.isBinary ? ' binary' : ''})${size}${threshold}`);
          if (item.kind === 'line_ending_churn') {
            lines.push(`  Possible ${item.eolTransition} conversion. Ignoring trailing whitespace reduces ${item.rawChangedLines} changed lines to ${item.contentChangedLines}. Restore the original line endings if unintended, preserving edits.`);
          }
        }
        if (preFinishGitObs.incompleteDetail) lines.push(`${preFinishGitObs.incompleteDetail}.`);
        oversizedChangeHoldReason = [
          '[oversized-diff-check] Check large changes before review.',
          ...lines,
          'Preserve existing files and intended edits. Clean up only unintended outputs you generated during this build. Re-run affected checks after source changes.',
          preFinishGitObs.missing
            ? 'Git could not capture the complete change. Resolve the reported limit or missing data before retrying for self-review.'
            : 'Retry completion after cleanup, or retry unchanged if the large change is intentional.',
        ].join('\n');
      }
    }

    const siblingRevision = evidenceRevision(preFinishGit);
    if (Array.isArray(event.ruled_out_siblings) && event.ruled_out_siblings.length > 0) {
      siblingSearch.recordRuledOutSiblings(sessionCwd, event.ruled_out_siblings, {
        reasonText: [event.notes, event.summary].filter(Boolean).join('\n'),
        fromGeneralNotes: true,
        revision: siblingRevision,
      });
    }

    let verificationIntegrityReason, viSnapshot;
    if (
      (guardOn('verification-integrity') || guardOn('repetitive-new-test-breadth')) &&
      role === 'build' &&
      currentMode === 'active' &&
      finishKind !== 'review_verdict'
    ) {
      viSnapshot = verificationIntegrity.evaluate({
        cwd: sessionCwd,
        editedPaths: [...allSessionEditedPaths],
        changedFiles: preFinishGit?.changed_files ?? [],
      });
      if (guardOn('verification-integrity')) {
        verificationIntegrityReason = verificationIntegrity.peekIntegrityFinishHold(viSnapshot);
      }
    }

    let contradictoryEvidenceReason, ceSnapshot;
    if (
      guardOn('contradictory-evidence-ledger') &&
      role === 'build' &&
      currentMode === 'active' &&
      finishKind !== 'review_verdict'
    ) {
      const rawRecs = Array.isArray(event.reconciled_baseline_tests) ? event.reconciled_baseline_tests : [];
      const reqSources = [
        resolveAttachedSpecText(),
        ...(Array.isArray(event.requirements)
          ? event.requirements
          : event.requirements
            ? [event.requirements]
            : []),
      ].filter(Boolean);
      const verifiedRecs = rawRecs
        .filter((rec) => {
          if (!rec || typeof rec.test_file !== 'string' || !rec.test_file.trim()) return false;
          // Baseline edits require the entire clause, unlike a review rebuttal
          // which may include a quoted fragment within a longer explanation.
          const quote = typeof rec.spec_quote === 'string' ? rec.spec_quote.trim() : '';
          return (
            quote.length >= 8 &&
            /[\p{L}\p{N}]/u.test(quote) &&
            reqSources.some((source) => typeof source === 'string' && source.includes(quote))
          );
        })
        .map((rec) => ({
          ...rec,
          ...(typeof rec.before_after === 'string' && rec.before_after.trim()
            ? { before_after: rec.before_after.trim().slice(0, 400) }
            : {}),
        }));
      ceSnapshot = contradictoryEvidence.evaluate({
        cwd: sessionCwd,
        baseRef: buildStart?.head || 'HEAD',
        currentRevision: evidenceRevision(preFinishGit),
        reconciledTestFiles: verifiedRecs,
        retiredChecks: retiredTestChecks,
      });
      const digests = new Map(ceSnapshot.modifiedHeadTests.map(edit => [edit.path, edit.diffDigest]));
      latestFinishBaselineRecs = verifiedRecs
        .filter(rec => digests.has(rec.test_file))
        .map(rec => ({ ...rec, diffDigest: rec.diffDigest ?? digests.get(rec.test_file) }));
      contradictoryEvidenceReason = contradictoryEvidence.evaluateFinishHold(ceSnapshot, { preview: true });
    }

    let workbenchSoftFailureReason;
    if (
      guardOn('workbench-soft-failure-guard') &&
      role === 'build' &&
      currentMode === 'active' &&
      finishKind !== 'review_verdict'
    ) {
      workbenchSoftFailureReason = workbenchSoftFailure.peekFinishHold();
    }

    let expectedOutputFormatHold;
    if (
      guardOn('expected-output-format-validity') &&
      role === 'build' &&
      currentMode === 'active' &&
      finishKind !== 'review_verdict'
    ) {
      const eofSnap = analyzeExpectedOutputFormat({
        cwd: sessionCwd,
        baseRef: buildStart?.head || 'HEAD',
      });
      expectedOutputFormatHold = expectedOutputFormat.peekFinishHold(eofSnap, {
        hasPassingTestSinceLastEdit: passedRepositoryTestSinceEdit,
      });
    }

    let plannedModeScopeReason;
    if (
      !modeScopeHoldDelivered &&
      hasEditedFile &&
      (guardOn('reconstructed-verification-evidence') || guardOn('immutable-obligation-ledger')) &&
      role === 'build' &&
      currentMode === 'active' &&
      finishKind !== 'review_verdict'
    ) {
      const modeLedger = reconstructVerificationLedger({
        initialMatrixRows: lastKnownMatrixRows,
        currentMatrixRows: lastKnownMatrixRows,
        cwd: sessionCwd,
        baseRef: buildStart?.head || 'HEAD',
        workbenchDir: getWorkbenchDir(),
        passingCommands: [...observedPassingCommands],
        passingCommandsSinceLastEdit: [...observedPassingCommandsSinceLastEdit],
        editedPaths: [...allSessionEditedPaths],
        specText: resolveAttachedSpecText(),
      });
      if (modeLedger.unsatisfiedModeScopeObligations?.length > 0) {
        plannedModeScopeReason = formatPlannedModeScopeGapHold(modeLedger.unsatisfiedModeScopeObligations);
      }
    }

    let probeRatchetReason, prSnapshot;
    if (
      (guardOn('pre-review-probe-ratchet') || guardOn('probe-drift-review-audit')) &&
      role === 'build' &&
      currentMode === 'active' &&
      finishKind !== 'review_verdict' &&
      (reviewRound > 0 || probeRatchet.hasSnapshot())
    ) {
      prSnapshot = probeRatchet.evaluate({
        cwd: sessionCwd,
        workbenchDir: workbench?.dir ?? explicitWorkbenchDir ?? getWorkbenchDir(),
        reconciledProbes: event.reconciled_probes ?? [],
      });
      if (reviewRound > 0 && guardOn('pre-review-probe-ratchet')) {
        probeRatchetReason = probeRatchet.peekFinishHold(prSnapshot, { rejectionHelp, fixHelp });
      }
    }

    let siblingSearchReason, discoveredPathReason, breadthHoldReason, falsificationHoldReason, interactionHoldReason;
    if (
      !preReviewHoldDelivered &&
      role === 'build' &&
      currentMode === 'active' &&
      finishKind !== 'review_verdict'
    ) {
      let ssSnap = null;
      if (guardOn('sibling-search-tracker')) {
        ssSnap = siblingSearch.evaluate({
          cwd: sessionCwd,
          editedPaths: [...allSessionEditedPaths],
          changedFiles: preFinishGit?.changed_files ?? [],
          revision: siblingRevision,
        });
        siblingSearchReason = siblingSearch.peekFinishHold(ssSnap);
      }
      if (guardOn('discovered-path-radar')) {
        const dpSnap = discoveredPathRadar.evaluate({
          cwd: sessionCwd,
          editedPaths: [
            ...allSessionEditedPaths,
            ...(preFinishGit?.changed_files ?? []),
            ...(preFinishGit?.untracked_files ?? []),
          ],
          ruledOutPaths: event.ruled_out_siblings ?? [],
        });
        // Avoid duplicate holds if sibling-search-tracker already covers every unverified file in dpSnap
        const ssFiles = new Set(
          (ssSnap?.unresolvedClusters ?? []).flatMap((c) => c.unaddressedSiblings.map((s) => s.path)),
        );
        const hasDistinctRadarTarget = dpSnap.unverifiedTargets.some((t) =>
          t.files.some((f) => !ssFiles.has(f)),
        );
        if (hasDistinctRadarTarget || !siblingSearchReason) {
          discoveredPathReason = discoveredPathRadar.peekFinishHold(dpSnap);
        }
      }
      if (guardOn('repetitive-new-test-breadth') && viSnapshot) {
        breadthHoldReason = verificationIntegrity.peekBreadthFinishHold(viSnapshot);
      }
      if (guardOn('falsification-contract-gate')) {
        const fcSnap = analyzeFalsificationAndPublicContracts({
          cwd: sessionCwd,
          specText: resolveAttachedSpecText(),
          matrixRows: lastKnownMatrixRows,
          editedPaths: [...allSessionEditedPaths],
          changedFiles: preFinishGit?.changed_files ?? [],
          untrackedFiles: preFinishGit?.untracked_files ?? [],
          baseRef: buildStart?.head || 'HEAD',
        });
        falsificationHoldReason = falsificationContract.peekFinishHold(fcSnap);
      }
      if (guardOn('requirement-interaction-gate') && lastKnownMatrixRows.length >= 3) {
        const icSnap = analyzeRequirementInteractions({
          cwd: sessionCwd,
          matrixRows: lastKnownMatrixRows,
          editedPaths: [...allSessionEditedPaths],
          changedFiles: preFinishGit?.changed_files ?? [],
          untrackedFiles: preFinishGit?.untracked_files ?? [],
        });
        interactionHoldReason = interactionCoverage.peekFinishHold(icSnap);
      }
    }
    const consolidatedPreReviewParts = [
      siblingSearchReason && { id: 'sibling-search-tracker', text: siblingSearchReason, mark: () => siblingSearch.markFinishHoldDelivered() },
      discoveredPathReason && { id: 'discovered-path-radar', text: discoveredPathReason, mark: () => discoveredPathRadar.markFinishHoldDelivered() },
      breadthHoldReason && { id: 'repetitive-new-test-breadth', text: breadthHoldReason, mark: () => verificationIntegrity.markBreadthFinishHoldDelivered() },
      falsificationHoldReason && { id: 'falsification-contract-gate', text: falsificationHoldReason, mark: () => falsificationContract.markFinishHoldDelivered() },
      interactionHoldReason && { id: 'requirement-interaction-gate', text: interactionHoldReason, mark: () => interactionCoverage.markFinishHoldDelivered() },
    ].filter(Boolean);
    const hasPreReviewHold = Boolean(
      rothermelReason ||
      oversizedChangeHoldReason ||
      verificationIntegrityReason ||
      lateSpecRecallReason ||
      contradictoryEvidenceReason ||
      workbenchSoftFailureReason ||
      expectedOutputFormatHold ||
      plannedModeScopeReason ||
      probeRatchetReason ||
      consolidatedPreReviewParts.length > 0,
    );

    // Witnesses come from another model and from running code, so a review by the build's own model adds little.
    const witnessReplacesReview = Boolean(witness?.replacesReview) && allowsExtraChecks();
    const observations = captureObservationsForEvent({
      cwd: sessionCwd,
      disabledRules: roleDisabledRules(),
      eventType: 'finish',
      role,
      finishStatus: 'attempt',
      elapsedMs: elapsedMs(),
      maxElapsedMs,
      diffReads,
      extraFacts: {
        ...(event.review_brief ? { review_brief: event.review_brief } : {}),
        ...(!adapter.getAllowReviewCalls() || witnessReplacesReview || hasPreReviewHold ? { reviews_disabled: true } : {}),
        ...(retiredTestChecks.length > 0 ? { retired_test_checks: retiredTestChecks } : {}),
        session_folder: sessionFolder(),
        ...shellFact(),
      },
      ...stackSession.contexts(),
    });
    const { git } = observations;
    // Without a complete diff the review is already reported as undetermined.
    if (role === 'build' && buildStart && git && (git.dirty === false || git.diff_sha256)) {
      reviewScope = captureReviewScope(sessionCwd, buildStart, git, baselineTree);
      if (reviewScope) {
        if (buildStart.interrupted && !reviewScope.problem) {
          reviewScope.problem = 'HEAD moved while another role was active';
          reviewScope.commits = buildStart.interrupted.pending;
        }
        if (reviewedRevisions.has(reviewScope.commits)) reviewScope.problem = null;
        if (reviewScope.problem || !git.dirty) {
          const end = markHead(sessionCwd);
          if (end.head === git.head_sha && (!end.entry || end.entry.startsWith(end.head))) reviewScope.end = end;
        }
        if (reviewScope.base) git.review_base_sha = reviewScope.base;
        if (reviewScope.revision) git.review_sha256 = reviewScope.revision;
        if (reviewScope.problem) git.unreviewable_commits = true;
      }
    }

    const activeRevision = currentChange(git);
    const sameFailedReview = Boolean(
      role === 'build' &&
      currentMode === 'active' &&
      lastReviewFailure &&
      activeRevision !== undefined &&
      activeRevision === lastReviewFailureRevision,
    );
    // Answer the current review first so a repair can still earn its reserved pass.
    // During extra checks, restoring any rejected revision undoes its fixes.
    const reviewToAnswer = openReview ?? repairedReviews.get(activeRevision);
    // Preview answers to reserve the next pass. A finish gate can still reject this edit.
    const pendingReview = reviewToAnswer && role === 'build' && currentMode === 'active'
      ? structuredClone(reviewToAnswer) : null;
    let reviewNotice;
    const answer = pendingReview
      ? answerOpenReview(pendingReview, event, git, message => { reviewNotice = message; })
      : null;
    // The full audit omits oversized checklists but still follows a repair.
    const required = pendingReview ? findingsToAnswer(pendingReview.result) : [];
    const hasRepairs = answer?.reportedFixes?.some(number => required.includes(number)) ?? false;
    if (role === 'build' && repairReview && reviewRound >= repairReview.after) {
      observations.facts = {
        ...observations.facts,
        ...(hasRepairs
          ? { reserved_review_pack: repairReview.packDigest }
          : { review_limit_reached: true }),
      };
    }
    const restoresRejectedRevision = Boolean(
      openReview && activeRevision !== undefined && repairedReviews.has(activeRevision),
    );
    if (sameFailedReview || answer?.refused || restoresRejectedRevision) {
      observations.facts = { ...(observations.facts ?? {}), reviews_disabled: true };
    }

    let f0Candidate = null;
    if (
      role === 'build' &&
      reviewRound === 0 &&
      !hasPreReviewHold &&
      f0LifecycleSnapshot === null &&
      finishKind !== 'review_verdict'
    ) {
      const f0Acct = adapter.getSessionAccounting(sessionId);
      const f0Ic =
        lastKnownMatrixRows.length >= 2
          ? analyzeRequirementInteractions({
              cwd: sessionCwd,
              matrixRows: lastKnownMatrixRows,
              editedPaths: [...allSessionEditedPaths],
              changedFiles: git?.changed_files ?? [],
              untrackedFiles: git?.untracked_files ?? [],
            })
          : null;
      f0Candidate = {
        revision: activeRevision ?? evidenceRevision(git) ?? null,
        turn,
        elapsedMs: elapsedMs(),
        spendUsd: Number(((f0Acct?.spentUsd ?? 0) + (pendingUsage.spend_usd ?? 0)).toFixed(6)),
        changedFilesCount: (git?.changed_files ?? []).length,
        untrackedFilesCount: (git?.untracked_files ?? []).length,
        passingCommandsCount: observedPassingCommands.size,
        jointTestCount: f0Ic?.jointTestCount ?? 0,
        multiStepLifecycleTestCount: f0Ic?.multiStepLifecycleTestCount ?? 0,
      };
    }

    const attemptEvent = recordAndValidateEvent({
      schema_version: SCHEMA_VERSIONS.EVENT,
      session_id: sessionId,
      phase,
      role,
      turn,
      seq: nextSeq(),
      type: 'finish',
      model,
      call_id: null,
      finish_status: 'attempt',
      finish_kind: finishKind,
      ...(event.verdict ? { verdict: event.verdict } : {}),
      ...(event.review_result ? { review_result: event.review_result } : {}),
      ...(event.reason ? { reason: String(event.reason).slice(0, 4000) } : {}),
      observations,
      ...(event.usage ? { usage: event.usage } : {}),
      timestamp: makeTimestamp(),
    });

    const attemptSession = sessionId;
    const uncitedChangedFiles =
      role === 'build' && reviewRound >= 1
        ? [...new Set([...(observations.git?.changed_files ?? []), ...(observations.git?.untracked_files ?? [])])]
            .map((p) => String(p ?? '').trim().replaceAll('\\', '/').replace(/^\.\//, ''))
            .filter((p) => p && !isBaselineTestFilePath(p) && !citedReviewPaths.has(p))
            .sort()
        : [];
    const currentRoundPriorFindings =
      answer?.reportedFixes?.length && !answer?.refused
        ? priorRepairFindings(pendingReview.result, answer.reportedFixes).map((item) => ({
            ...item,
            round: reviewRound,
          }))
        : [];
    const deliveryCtx = adapter.createDeliveryContext({
      signal: event.signal ?? ctx.signal ?? null,
      finishEnds: event.finish_ends === true,
      hasRepairs,
      priorReviewRounds: reviewRound,
      priorReviewFindings: currentRoundPriorFindings,
      acceptedRepairInvariants: [...acceptedRepairInvariants, ...currentRoundPriorFindings],
      uncitedChangedFiles,
      disabledRules: roleDisabledRules(),
    });
    const { decision, outcomes } = await evaluateAndDeliver(attemptEvent, deliveryCtx);
    if (role === 'build') {
      contradictoryEvidence.recordUnresolvedGateChecks(decision?.remaining_gaps ?? [], activeRevision ?? null);
    }

    if (sessionId !== attemptSession) {
      return { accepted: false, refused: true, reason: 'Session changed during review' };
    }

    // Silent mode records the same terminal event without blocking completion.
    if (currentMode === 'silent') {
      recordAccepted(observations);
      return {
        accepted: true,
        refused: false,
        mode: 'silent',
        decision,
        outcomes,
      };
    }

    function withUnresolvedAdapterGaps(baseDecision) {
      if (role !== 'build' || !baseDecision) return baseDecision;
      const extra = [];
      const existingIds = new Set((baseDecision.remaining_gaps ?? []).map((g) => g?.rule_id));
      if (probeRatchet.hasUnauditedMutations(prSnapshot) && !existingIds.has('pre-review-probe-ratchet')) {
        extra.push({
          rule_id: 'pre-review-probe-ratchet',
          obligation_id: null,
          reason: 'retry_limit_exhausted',
          message: 'Changes to pre-review test or probe assertions during repair still need to be checked against the specification.',
          blocks_review: null,
        });
      }
      if (
        guardOn('verification-integrity') &&
        viSnapshot?.hasIntegrityViolation &&
        !existingIds.has('verification-integrity')
      ) {
        extra.push({
          rule_id: 'verification-integrity',
          obligation_id: null,
          reason: 'retry_limit_exhausted',
          message: 'Verification checks performed under temporary dependency substitutions, environment overrides, or snapshot-overwrite flags were not cleanly re-verified.',
          blocks_review: null,
        });
      }
      if (
        guardOn('contradictory-evidence-ledger') &&
        ((ceSnapshot?.unreconciledHeadTestEdits?.length ?? 0) > 0 ||
          (ceSnapshot?.byDisposition?.evaded_by_selector_narrowing ?? []).some((e) => e.narrowerGreenFollowed)) &&
        !existingIds.has('contradictory-evidence-ledger')
      ) {
        extra.push({
          rule_id: 'contradictory-evidence-ledger',
          obligation_id: null,
          reason: 'retry_limit_exhausted',
          message: 'Unreconciled baseline HEAD test expectation edits or selector-narrowed test evasions remain.',
          blocks_review: null,
        });
      }
      return extra.length > 0
        ? { ...baseDecision, remaining_gaps: [...(baseDecision.remaining_gaps ?? []), ...extra] }
        : baseDecision;
    }

    const detailRequest = !event.finish_ends && findingDetailRequest(event.review_result);
    if (detailRequest) askedForFindingDetails = true;
    if (deliveryCtx.finishRefusal?.refused || detailRequest) {
      let refusalReason = [deliveryCtx.finishRefusal?.reason, detailRequest].filter(Boolean).join('\n\n');
      if (
        guardOn('trace-test-flaw-slicer') &&
        role === 'review' &&
        currentMode === 'active' &&
        Array.isArray(deliveryCtx.finishRefusal?.ruleIds) &&
        deliveryCtx.finishRefusal.ruleIds.includes('trace-test-flaw') &&
        event.review_result
      ) {
        const sliceSpec =
          typeof event.review_brief === 'string' && event.review_brief
            ? event.review_brief
            : typeof reviewBrief === 'function'
              ? String(reviewBrief() ?? '')
              : '';
        const sliceNote = buildTraceTestFlawSliceNote(sessionCwd, event.review_result, sliceSpec);
        if (sliceNote?.text) {
          refusalReason = [refusalReason, sliceNote.text].filter(Boolean).join('\n\n');
        }
      }
      return {
        accepted: false,
        refused: true,
        reason: refusalReason,
        ruleIds: deliveryCtx.finishRefusal?.ruleIds ?? [],
        decision,
        outcomes,
      };
    }

    // Autoresearch fast-e3: coalesce all active deterministic pre-review finish holds into
    // one unified checklist pass instead of rejecting sequentially across peak-context turns.
    const coalescedHolds = [];
    if (rothermelReason) {
      coalescedHolds.push({
        hold: 'verify',
        ruleId: 'rothermel-verify',
        text: rothermelReason,
        mark() {
          if (rothermelIsRepairScopeHold) rothermelRepairScopeRefusals += 1;
          if (selectionRetentionHold?.holdSignature) {
            passingSelectionRetention.markHoldDelivered(selectionRetentionHold.holdSignature);
          }
          rothermelRefusals += 1;
          for (const rel of rothermelAllEditedSources) {
            const snap = readBoundedCheckoutText(sessionCwd, rel);
            if (snap != null) rothermelPriorHoldContent.set(rel, snap);
          }
        },
      });
    }
    if (verificationIntegrityReason) {
      coalescedHolds.push({
        hold: 'verification_integrity',
        ruleId: 'verification-integrity',
        text: verificationIntegrityReason,
        mark() {
          verificationIntegrity.markIntegrityFinishHoldDelivered();
        },
      });
    }
    if (oversizedChangeHoldReason) {
      coalescedHolds.push({
        hold: 'oversized_change',
        ruleId: 'diff-hygiene',
        text: oversizedChangeHoldReason,
        mark() {
          if (oversizedHoldKey) oversizedChangeHoldKeys.add(oversizedHoldKey);
        },
      });
    }
    if (lateSpecRecallReason) {
      coalescedHolds.push({
        hold: 'spec_recall',
        ruleId: closeoutSpecRecallRuleId ?? 'late-spec-recall',
        text: lateSpecRecallReason,
        mark() {
          if (
            reviewRound === 0 &&
            (guardOn('pre-review-probe-ratchet') || guardOn('probe-drift-review-audit'))
          ) {
            probeRatchet.snapshotBeforeLateEdit({
              cwd: sessionCwd,
              workbenchDir: workbench?.dir ?? explicitWorkbenchDir ?? getWorkbenchDir(),
              editedPaths: [...allSessionEditedPaths],
              changedFiles: observations.git?.changed_files ?? [],
              untrackedFiles: observations.git?.untracked_files ?? [],
            });
          }
          if (reviewRound === 0 && guardOn('post-f0-preservation-audit')) {
            postF0Preservation.snapshotBaseline({
              cwd: sessionCwd,
              baseRef: buildStart?.head || 'HEAD',
            });
          }
          lateSpecRecall.markFinishHoldDelivered();
        },
      });
    }
    if (contradictoryEvidenceReason) {
      coalescedHolds.push({
        hold: 'contradictory_evidence',
        ruleId: 'contradictory-evidence-ledger',
        text: contradictoryEvidenceReason,
        mark() {
          contradictoryEvidence.evaluateFinishHold(ceSnapshot);
        },
      });
    }
    if (workbenchSoftFailureReason) {
      coalescedHolds.push({
        hold: 'workbench_soft_failure',
        ruleId: 'workbench-soft-failure-guard',
        text: workbenchSoftFailureReason,
        mark() {
          workbenchSoftFailure.markFinishHoldDelivered();
        },
      });
    }
    if (expectedOutputFormatHold) {
      coalescedHolds.push({
        hold: 'expected_output_format',
        ruleId: 'expected-output-format-validity',
        text: expectedOutputFormatHold.reason,
        mark() {
          expectedOutputFormat.markFinishHoldDelivered(expectedOutputFormatHold.kind);
        },
      });
    }
    if (plannedModeScopeReason) {
      coalescedHolds.push({
        hold: 'planned_mode_scope',
        ruleId: guardOn('reconstructed-verification-evidence')
          ? 'reconstructed-verification-evidence'
          : 'immutable-obligation-ledger',
        text: plannedModeScopeReason,
        mark() {
          modeScopeHoldDelivered = true;
        },
      });
    }
    if (probeRatchetReason) {
      coalescedHolds.push({
        hold: 'probe_ratchet',
        ruleId: 'pre-review-probe-ratchet',
        text: probeRatchetReason,
        mark() {
          probeRatchet.markFinishHoldDelivered();
        },
      });
    }
    const MAX_COALESCED_FINISH_HOLDS = 5;
    if (consolidatedPreReviewParts.length > 0 && coalescedHolds.length < MAX_COALESCED_FINISH_HOLDS) {
      const remainingSlots = Math.min(2, MAX_COALESCED_FINISH_HOLDS - coalescedHolds.length);
      for (const part of consolidatedPreReviewParts.slice(0, remainingSlots)) {
        coalescedHolds.push({
          hold: part.id,
          ruleId: part.id,
          text: part.text,
          mark() {
            preReviewHoldDelivered = true;
            part.mark();
          },
        });
      }
    }
    if (coalescedHolds.length > 0) {
      const deliveredHolds = coalescedHolds.slice(0, MAX_COALESCED_FINISH_HOLDS);
      for (const item of deliveredHolds) item.mark();
      if (deliveredHolds.length === 1) {
        return {
          accepted: false,
          refused: true,
          hold: deliveredHolds[0].hold,
          reason: deliveredHolds[0].text,
          ruleIds: [deliveredHolds[0].ruleId],
          decision,
          outcomes,
        };
      }
      return {
        accepted: false,
        refused: true,
        hold: deliveredHolds[0].hold,
        coalescedHolds: deliveredHolds.map((h) => h.hold),
        reason: [
          `[modulator pre-review checklist] Resolve all ${deliveredHolds.length} items below in one pass before retrying completion:`,
          ...deliveredHolds.map((h, idx) => `--- (${idx + 1}/${deliveredHolds.length}) ---\n${h.text}`),
        ].join('\n\n'),
        ruleIds: [...new Set(deliveredHolds.map((h) => h.ruleId))],
        decision,
        outcomes,
      };
    }
    if (answer) {
      heldAnswer = null;
      repairedReviews.delete(pendingReview.reviewedDiff);
      openReview = answer.refused ? pendingReview : null;
      if (reviewNotice) tellUser(ctx, reviewNotice);
      if (answer.refused) return { ...answer, decision, outcomes };
      if (pendingReview.reviewedDiff !== undefined && pendingReview.fixed.length) {
        repairedReviews.set(pendingReview.reviewedDiff, pendingReview);
      }

      // One edit can fix the open review and restore a different rejected revision.
      // Without a fresh review, ask for its own answers. Finding numbers are local to each review.
      const restored = repairedReviews.get(activeRevision);
      if (restored && !deliveryCtx.reviewOutcome) {
        repairedReviews.delete(activeRevision);
        const reopened = answerOpenReview(restored, {}, git, message => tellUser(ctx, message));
        if (reopened.refused) {
          openReview = restored;
          return { ...reopened, decision, outcomes };
        }
      }
    }

    // A refused preview can be retried with a different revision.
    if (f0Candidate) {
      f0LifecycleSnapshot = f0Candidate;
      // A passing review can still send the builder back for edits after an extra check.
      if (guardOn('post-f0-preservation-audit')) {
        postF0Preservation.snapshotBaseline({
          cwd: sessionCwd,
          baseRef: buildStart?.head || 'HEAD',
        });
      }
    }
    if (answer && !answer.refused) {
      recordAcceptedRepairInvariants(currentRoundPriorFindings);
      const lastRoundEntry = reviewRoundTelemetry.at(-1);
      if (lastRoundEntry && lastRoundEntry.postRepairRevision === undefined) {
        const prSnapAfterRepair = probeRatchet.evaluate({
          cwd: sessionCwd,
          workbenchDir: workbench?.dir ?? explicitWorkbenchDir ?? getWorkbenchDir(),
        });
        const reproStats = repairReproGate.getCurrentRoundStats();
        lastRoundEntry.postRepairRevision = activeRevision ?? null;
        lastRoundEntry.changedSinceReview = Boolean(answer.changedSinceReview);
        lastRoundEntry.findingsFixedCount = answer.reportedFixes?.length ?? 0;
        lastRoundEntry.findingsRejectedCount = answer.rejectedFindings?.length ?? 0;
        lastRoundEntry.prodEditReproducedFirst = reproStats.firstProdEditWasReproduced;
        lastRoundEntry.reproBlocksDelivered = reproStats.blocksDelivered;
        lastRoundEntry.preReviewProbesMutatedCount = prSnapAfterRepair.mutatedProbes.length;
      }
      repairReproGate.endRepairRound();
    }

    const reviewAnswer = answer ?? heldAnswer;
    if (deliveryCtx.reviewOutcome) {
      const reviewOut = deliveryCtx.reviewOutcome;
      lastReviewFailure = reviewOut.ok
        ? null : String(reviewOut.failure_reason ?? 'unknown error').replace(/\s+/g, ' ').trim().slice(0, 300);
      lastReviewFailureRevision = reviewOut.ok ? null : activeRevision ?? null;
      if (reviewOut.review_result) {
        reviewRound += 1;
        let rr = reviewOut.review_result;
        if (rr.verdict === 'needs-fix' && hasOnlyVacuousEffectiveBlockers(rr)) {
          const vacuousReason = 'Incomplete review verdict: blocking finding lacked a defect description';
          rr = {
            ...rr,
            verdict: 'failed',
            findings: [],
            error: vacuousReason,
          };
          lastReviewFailure = vacuousReason;
          lastReviewFailureRevision = activeRevision ?? null;
        }
        const isTerminalVerdict = rr.verdict === 'pass' || rr.verdict === 'needs-fix';
        if (isTerminalVerdict) repairedReviews.delete(activeRevision);

        // Record structured `review_result` as an input event for deterministic replay.
        const reviewEvent = recordAndValidateEvent({
          schema_version: SCHEMA_VERSIONS.EVENT,
          session_id: sessionId,
          phase: sanitizePhase(`review-${reviewRound}`),
          role: 'review',
          turn,
          seq: nextSeq(),
          type: 'finish',
          call_id: null,
          finish_status: rr.verdict === 'cancelled'
            ? 'cancelled'
            : rr.verdict === 'timeout'
              ? 'timeout'
              : 'attempt',
          finish_kind: 'review_verdict',
          ...(isTerminalVerdict ? { verdict: rr.verdict } : {}),
          review_result: rr,
          ...(rr.error ? { reason: rr.error.slice(0, 4000) } : {}),
          ...(!isTerminalVerdict ? { incomplete_reason: `Isolated review ended with verdict "${rr.verdict}"` } : {}),
          observations: {
            elapsed_ms: elapsedMs(),
            ...(observations.git ? { git: observations.git } : {}),
            ...finishEvidence(observations),
          },
          timestamp: makeTimestamp(),
        });
        const verdictCtx = adapter.createDeliveryContext();
        const { decision: verdictDecision } = await evaluateAndDeliver(reviewEvent, verdictCtx);

        if (isTerminalVerdict && reviewOut.ok && !verdictCtx.finishRefusal) {
          probeRatchet.recordAudit(prSnapshot);
        }

        if (!verdictCtx.finishRefusal && !reviewOut.needsRepair && rr.verdict === 'pass') {
          const verdictRevision = currentChange(observations.git) ?? activeRevision ?? null;
          reviewRoundTelemetry.push({
            round: reviewRound,
            verdict: 'pass',
            blockingCount: 0,
            totalFindings: listFindings(rr).length,
            preReviewRevision: activeRevision ?? null,
            verdictRevision,
          });
          const rejected = reviewAnswer?.rejectedFindings?.length;
          const held = (rejected ? null : await takeSecondLook(event, ctx, decision, observations.git)) ??
            await takeWitnesses(event, ctx, decision, observations.git) ??
            await takeSpecVerifier(event, ctx, decision, observations.git);
          if (held) {
            heldAnswer = reviewAnswer;
            passedRevision = activeRevision;
            return { ...held, reviewResult: rr, decision, outcomes };
          }
          recordAccepted(observations);
          return {
            accepted: true,
            refused: false,
            reviewResult: rr,
            ...(lastVerifierOutcome ? { verifierOutcome: lastVerifierOutcome } : {}),
            ...reviewAnswer,
            decision: withUnresolvedAdapterGaps(decision),
            outcomes,
          };
        }

        if (rr.verdict === 'needs-fix') {
          heldAnswer = null;
          rothermelRefusals = 0;
          if (passedRevision === activeRevision) passedRevision = null;
          openReview = unanswered(rr, currentChange(observations.git));
          const allFindings = listFindings(rr);
          for (const f of allFindings) {
            const fp = typeof f?.path === 'string' ? f.path.trim().replaceAll('\\', '/').replace(/^\.\//, '') : '';
            if (fp) citedReviewPaths.add(fp);
          }
          const verdictRevision = currentChange(observations.git) ?? activeRevision ?? null;
          reviewRoundTelemetry.push({
            round: reviewRound,
            verdict: 'needs-fix',
            blockingCount: allFindings.filter((f) => f.severity === 'blocking').length,
            totalFindings: allFindings.length,
            preReviewRevision: activeRevision ?? null,
            verdictRevision,
          });
          const lateArb = reviewOut.lateRepairArbitration;
          if (lateArb && (lateArb.triggered || lateArb.isFinalRound || reviewRound >= 3)) {
            onAuditDecision?.({
              guard: 'late-repair-behavior-change-arbitration',
              turn,
              round: reviewRound,
              recipient: 'builder_repair_prompt',
              revision: verdictRevision,
              mode: lateArb.categories?.length ? lateArb.categories.join(',') : 'none',
              paths: [...new Set((lateArb.matchedFindings ?? []).map((m) => m.path).filter(Boolean))],
              delivery_count: lateArb.triggered ? 1 : 0,
              eligible: Boolean(lateArb.triggered),
              delivered: Boolean(lateArb.triggered),
              suppression_reason: lateArb.suppressionReason ?? null,
            });
          }
          if (guardOn('repair-repro-before-edit')) {
            repairReproGate.beginRepairRound(reviewRound);
          }
          if (guardOn('pre-review-probe-ratchet') || guardOn('probe-drift-review-audit')) {
            probeRatchet.snapshotBeforeRepair({
              cwd: sessionCwd,
              workbenchDir: workbench?.dir ?? explicitWorkbenchDir ?? getWorkbenchDir(),
              editedPaths: [...allSessionEditedPaths],
              changedFiles: observations.git?.changed_files ?? [],
              untrackedFiles: observations.git?.untracked_files ?? [],
              reviewRound,
            });
          }
          if (guardOn('recursion-cutoff-audit')) {
            recursionCutoff.snapshotBeforeReview({
              cwd: sessionCwd,
              baseRef: buildStart?.head || 'HEAD',
            });
          }
          if (guardOn('boundary-purity-audit')) {
            boundaryPurity.snapshotBeforeReview({
              cwd: sessionCwd,
              baseRef: buildStart?.head || 'HEAD',
            });
          }
        }
        // Return to builder for repair (needs-fix, failed, timeout, cancelled NEVER count as pass).
        if (rr.verdict === 'cancelled' && (cancellationRecorded || deliveryCtx.signal?.aborted)) {
          return { accepted: false, refused: true, reviewResult: rr, decision, outcomes };
        }
        repairRound += 1;
        phase = sanitizePhase(`repair-${repairRound}`);
        updateUiStatus(ctx);
        // Triage addresses the reviewer, even when combined with guidance for the builder.
        let verdictRefusalReason = verdictCtx.finishRefusal?.reason;
        if (verdictCtx.finishRefusal?.ruleIds.includes('triage-findings')) {
          verdictRefusalReason = verdictDecision.actions
            .filter(action => action.action_type === 'refuse' && action.target === 'finish')
            .flatMap(action => action.combined_refusals ?? [action])
            .filter(part => part.rule_id !== 'triage-findings' && part.message)
            .map(part => `[${part.rule_id}] ${part.message}`)
            .join('\n');
        }
        if (
          guardOn('trace-test-flaw-slicer') &&
          currentMode === 'active' &&
          Array.isArray(verdictCtx.finishRefusal?.ruleIds) &&
          verdictCtx.finishRefusal.ruleIds.includes('trace-test-flaw')
        ) {
          const sliceNote = buildTraceTestFlawSliceNote(sessionCwd, rr, '');
          if (sliceNote?.slices?.length > 0) {
            verdictRefusalReason = [verdictRefusalReason, formatProductionCallChainSlices(sliceNote.slices)]
              .filter(Boolean)
              .join('\n\n');
          }
        }
        return {
          accepted: false,
          refused: true,
          reason: [
            verdictRefusalReason, reviewOut.repairPrompt,
            rr.verdict === 'needs-fix' && [fixHelp, `Reject incorrect findings with evidence. ${rejectionHelp}`].filter(Boolean).join(' '),
          ].filter(Boolean).join('\n') ||
            reviewOut.failure_reason || 'Isolated review did not pass.',
          reviewResult: rr,
          enteredRepairPhase: phase,
          decision,
          outcomes,
        };
      }

      // Explicit user opt-out for extra Review calls: record failed delivery, do not trap finish.
      if (reviewOut.optOut) {
        recordAccepted(observations, reviewOut.failure_reason);
        return {
          accepted: true,
          refused: false,
          reviewSkipped: true,
          reason: reviewOut.failure_reason,
          reviewResult: null,
          decision: withUnresolvedAdapterGaps(decision),
          outcomes,
        };
      }

      // Review could not launch (e.g. budget exhausted, recursive guard, no runner).
      return {
        accepted: false,
        refused: true,
        reason: reviewOut.failure_reason ?? 'Isolated review failed to launch.',
        reviewResult: null,
        reviewBlocked: true,
        decision,
        outcomes,
      };
    }

    if (deliveryCtx.turnTailMessages.length > 0) {
      pendingTurnTailMessages.push(...deliveryCtx.turnTailMessages);
    }

    const lookDue = witnessReplacesReview ? currentChange(observations.git) !== null
      : answer?.changedSinceReview && !answer.rejectedFindings.length;
    const held = (lookDue ? await takeSecondLook(event, ctx, decision, observations.git) : null) ??
      await takeWitnesses(event, ctx, decision, observations.git) ??
      await takeSpecVerifier(event, ctx, decision, observations.git);
    if (held) {
      heldAnswer = reviewAnswer;
      return { ...held, decision, outcomes };
    }
    const fixesAlreadyReviewed = reviewAnswer && activeRevision && passedRevision === activeRevision;

    // One rule may have hit its own limit while another was still eligible.
    const reviewsDisabled = observations.facts?.reviews_disabled === true && !witnessReplacesReview && !sameFailedReview;
    const optedOut = role === 'build' && reviewsDisabled && decision.records?.some(rec =>
      isSuppressedReview(rec) && rec.decision.suppression_reason === 'rule_disabled');
    // The quoted requirements stay out of the event log, like the spec itself.
    recordAccepted(observations, answer?.rejectedFindings.length
      ? `Builder rejected review findings: ${answer.rejectedFindings.map(r => r.number).join(', ')}`
      : optedOut ? REVIEW_OPT_OUT_REASON : undefined);
    const reviewSkipReason = witnessReplacesReview ? describeSkippedWitnesses(decision, observations.git)
      : sameFailedReview ? `the last review attempt did not complete (${lastReviewFailure})`
      : reviewsDisabled ? null : describeSkippedReview(decision, observations);
    return {
      accepted: true,
      refused: false,
      ...(optedOut ? { reviewSkipped: true, reason: REVIEW_OPT_OUT_REASON, reviewResult: null } : {}),
      ...(reviewSkipReason ? { reviewSkipReason } : {}),
      ...(lastVerifierOutcome ? { verifierOutcome: lastVerifierOutcome } : {}),
      ...reviewAnswer,
      ...(fixesAlreadyReviewed ? { fixesAlreadyReviewed: true } : {}),
      decision: withUnresolvedAdapterGaps(decision),
      outcomes,
    };
  }

  /**
   * Run a check by another model within the limits of the build. `run` gets the project, the time left and
   * a signal, and resolves to a result or to `{ skipped }`. Returns that, or `{ stop }` with the finish
   * result if the build was cancelled, or `{ ended: true }` if the check no longer applies.
   */
  async function runExtraCheck(name, event, ctx, git, run, reference = null) {
    // A paid result can be withheld from the builder. Keep its usage and findings in
    // the study alongside the final skip reason. A null result is a duplicate.
    function finish(outcome, checked = outcome) {
      if (checked) onExtraCheck?.(name, {
        ...checked,
        model: checked.model ?? (reference ? splitThinking(reference).model : null),
        skipped: outcome.skipped ?? checked.skipped,
      });
      return outcome;
    }

    const limits = caps.budgets?.parent_task_limits ?? {};
    const maxSpendUsd = limits.max_spend_usd ?? Infinity;
    const accounting = adapter.getSessionAccounting(sessionId);
    const spentUsd = accounting.spentUsd + (pendingUsage.spend_usd ?? 0);
    if (spentUsd >= maxSpendUsd) return finish({ skipped: 'the spending limit was reached' });

    const session = sessionId;
    const finishSignal = event.signal ?? ctx.signal ?? null;
    const ownAbort = new AbortController();
    extraCheckAbort = ownAbort;
    let result;
    try {
      result = await run({
        root: checkoutRoot(sessionCwd),
        baseSha: git?.review_base_sha ?? null,
        buildModel: model,
        remainingMs: (maxElapsedMs ?? Infinity) - Math.max(elapsedMs(), accounting.spentMs),
        signal: finishSignal ? AbortSignal.any([finishSignal, ownAbort.signal]) : ownAbort.signal,
      });
    } catch (error) {
      result = { skipped: String(error?.message ?? error) };
    } finally {
      extraCheckAbort = null;
    }
    if (sessionId !== session) return finish({ stop: { accepted: false, refused: true, reason: `Session changed during the ${name}` } }, result);
    // Charged to the build with its next event.
    if (limits.charge_reviews_and_retries !== false) addUsage(result?.usage);
    if (cancellationRecorded || finishSignal?.aborted) {
      return finish({ stop: { accepted: false, refused: true, reason: `Cancelled during the ${name}` } }, result);
    }
    if (!result || ownAbort.signal.aborted || adapter.getMode() !== 'active' || role !== 'build') return finish({ ended: true }, result);
    if (!result.skipped && spentUsd + (result.usage?.spend_usd ?? 0) >= maxSpendUsd) return finish({ skipped: 'it reached the spending limit' }, result);
    return finish(result);
  }

  function tellCheckSkipped(name, reason, ctx) {
    warnUser(`The ${name} was skipped: ${reason.replace(/\s+/g, ' ').slice(0, 500)}.`, ctx);
  }

  /**
   * Ask the second model once where the reviewed change may still be wrong. Resolves to a result
   * that sends its picks to the builder, or to null when the build can end. A second look that
   * fails or finds nothing never holds a build that passed.
   */
  async function takeSecondLook(event, ctx, decision, git) {
    if (!secondLookRunner || secondLookUsed || !allowsExtraChecks() || stopsReviews(decision.remaining_gaps)) return null;
    secondLookUsed = true;
    const look = await runExtraCheck('second look', event, ctx, git, secondLookRunner, secondLookModel);
    if (look.stop) return look.stop;
    if (look.ended) return null;
    if (!look.message) {
      if (!look.abstained) tellCheckSkipped('second look', look.skipped ?? 'it gave no answer', ctx);
      return null;
    }

    openReview = null;
    phase = 'second-look';
    updateUiStatus(ctx);
    return {
      accepted: false, refused: true, reason: look.message,
      secondLook: { model: look.model, mode: look.mode, picks: look.picks },
    };
  }

  /**
   * Give the builder the counterexamples that other models found and Modulator confirmed. After its
   * repair, run the same probes again: one that still fails holds the build once more, and only once.
   * Then the next model looks at the result. Resolves to a result that holds the build, or to null
   * when it can end. A search that fails or finds nothing never holds a build that passed.
   */
  async function takeWitnesses(event, ctx, decision, git) {
    if (!witness || !allowsExtraChecks() || stopsReviews(decision.remaining_gaps)) return null;
    const change = currentChange(git);
    const hold = (reason, { model: by, witnesses }, replay) => {
      openReview = null;
      phase = 'witness';
      updateUiStatus(ctx);
      return {
        accepted: false, refused: true, reason,
        witness: {
          model: by, replay,
          witnesses: witnesses.map(({ section, quote, summary, runCmd, run }) => ({ section, quote, summary, command: runCmd, status: run.status })),
        },
      };
    };

    if (openWitnesses) {
      const { found, retried } = openWitnesses;
      let failing = openWitnesses.failing;
      // Without a change since the last message, the result is known and the builder made its decision.
      if (change !== openWitnesses.change) {
        const replay = await runExtraCheck('witness replay', event, ctx, git, params => witness.replay(found, params));
        if (replay.stop) return replay.stop;
        if (replay.skipped) tellCheckSkipped('witness replay', replay.skipped, ctx);
        if (replay.invalid) {
          const probes = replay.invalid === 1 ? '1 probe' : `${replay.invalid} probes`;
          warnUser(`Witness replay was inconclusive for ${probes}. Check that the probes still run on the updated code.`, ctx);
        }
        failing = replay.witnesses ?? [];
        if (failing.length && !retried) {
          openWitnesses.retried = true;
          openWitnesses.change = change;
          openWitnesses.failing = failing;
          return hold(formatReplayMessage({ witnesses: failing }, found.witnesses.length, { cwd: sessionCwd }), { model: found.model, witnesses: failing }, true);
        }
      }
      if (failing.length) {
        warnUser(`These probes of ${found.model} still fail on the version checked. Check whether the task requires what they expect: ${
          failing.map(({ summary, runCmd }) => oneLine(summary || runCmd, 300)).join(' | ')}`, ctx);
      }
      dropWitnesses();
    }

    while (change !== null && allowsExtraChecks() && nextWitnessModel < witness.models.length) {
      const reference = witness.models[nextWitnessModel++];
      let found;
      const result = await runExtraCheck('witness check', event, ctx, git, async params => {
        found = await witness.search({ ...params, model: reference });
        return found;
      }, resolveWitnessModel(reference, model));
      // A duplicate returns null. It cannot cover a later build after a session reload.
      if (found !== null) witnessSearched = true;
      if (result.witnesses?.length) {
        openWitnesses = { found: result, failing: result.witnesses, change, retried: false };
        return hold(formatWitnessMessage(result, { cwd: sessionCwd }), result, false);
      }
      found?.dispose?.();
      if (result.stop) return result.stop;
      if (result.skipped) tellCheckSkipped(`witness check by ${reference}`, result.skipped, ctx);
    }
    return null;
  }

  /**
   * Run the opt-in spec-first executable finish verifier (`finish`, `intake`, or `generic-recheck`).
   * Holds at most once (`maxHolds = 1`) and replays `(run_cmd, positive_control_cmd, withheld_cmd, passingAtF0)`
   * after repair to classify outcome without trapping the build in multi-round loops.
   */
  async function takeSpecVerifier(event, ctx, decision, git) {
    if (!allowsSpecVerifier() || stopsReviews(decision.remaining_gaps)) return null;
    const change = currentChange(git);
    if (change === null && !openSpecVerifier) {
      lastVerifierOutcome = 'abstained_no_hold';
      return null;
    }

    if (specVerifier.mode === 'generic-recheck') {
      if (openSpecVerifier) {
        openSpecVerifier = null;
        lastVerifierOutcome = 'accepted_after_hold_recheck';
        return null;
      }
      if (specVerifierUsed) return null;
      specVerifierUsed = true;
      openSpecVerifier = { mode: 'generic-recheck', change };
      onExtraCheck?.('generic recheck', {
        model: null,
        usage: null,
        found: 1,
        skipped: null,
        classification: 'generic_recheck_hold',
      });
      openReview = null;
      phase = 'spec-verifier';
      updateUiStatus(ctx);
      return {
        accepted: false,
        refused: true,
        reason: GENERIC_RECHECK_PROMPT,
        specVerifier: { mode: 'generic-recheck' },
      };
    }

    if (openSpecVerifier) {
      const heldState = openSpecVerifier;
      openSpecVerifier = null;
      if (change === heldState.change) {
        heldState.prepared?.dispose?.();
        onExtraCheck?.('spec verifier replay', {
          model: heldState.prepared?.model ?? null,
          usage: null,
          found: 0,
          skipped: null,
          classification: 'builder_abstained',
          postRepairOutcome: 'builder_abstained',
        });
        lastVerifierOutcome = 'accepted_after_hold_builder_abstained';
        return null;
      }
      const replay = await runExtraCheck(
        'spec verifier replay',
        event,
        ctx,
        git,
        (params) => specVerifier.replay(heldState, params),
      );
      if (replay.skipped || replay.stop || replay.ended) heldState.prepared?.dispose?.();
      if (replay.stop) return replay.stop;
      lastVerifierOutcome = replay.verifierOutcome ?? 'accepted_after_hold_inconclusive';
      return null;
    }

    if (specVerifierUsed) return null;
    specVerifierUsed = true;

    let authored;
    const prepared = await runExtraCheck(
      'spec verifier author', event, ctx, git,
      async (params) => {
        const intake = intakeSpecVerifier;
        if (intake) {
          // Transfer ownership only once the budget check has let us consume intake.
          intakeSpecVerifier = null;
          const onAbort = () => intake.abort.abort();
          if (params.signal.aborted) onAbort();
          params.signal.addEventListener('abort', onAbort, { once: true });
          try {
            authored = await intake.promise;
          } finally {
            params.signal.removeEventListener('abort', onAbort);
          }
        } else {
          authored = await specVerifier.prepare({ ...params, ctx });
        }
        return {
          ...authored,
          found: authored?.probes?.length ?? null,
          ...(authored?.status && authored.status !== 'ready' ? { classification: 'verifier_fault_bypass' } : {}),
        };
      },
      resolveWitnessModel(specVerifier.modelReference, model),
    );
    if (prepared.stop || prepared.ended || prepared.skipped || prepared.status !== 'ready') authored?.dispose?.();
    if (prepared.stop) return prepared.stop;
    if (prepared.ended) return null;
    if (prepared.skipped || prepared.status !== 'ready') {
      lastVerifierOutcome = 'verifier_fault_bypass';
      tellCheckSkipped('spec verifier', prepared.skipped ?? 'probe authoring did not succeed', ctx);
      return null;
    }

    const evaluated = await runExtraCheck(
      'spec verifier gate',
      event,
      ctx,
      git,
      (params) => {
        // Status alone misses edits committed since the build began.
        const base = params.baseSha ?? prepared.baseSha;
        const tracked = base && base !== git?.head_sha
          ? runGit(params.root, ['diff', '--name-only', '--no-renames', '-z', base, '--']).split('\0').filter(Boolean)
          : git?.changed_files ?? [];
        const changedFiles = [...tracked, ...(git?.untracked_files ?? [])];
        return specVerifier.evaluate(prepared, { ...params, changedFiles, readDirectory, ctx });
      },
      prepared.model,
    );
    if (evaluated.stop) {
      prepared.dispose?.();
      return evaluated.stop;
    }
    if (evaluated.ended) {
      prepared.dispose?.();
      return null;
    }
    if (!evaluated.hold) {
      if (evaluated.skipped) prepared.dispose?.();
      lastVerifierOutcome = evaluated.verifierOutcome ?? (evaluated.skipped ? 'verifier_fault_bypass' : 'abstained_no_hold');
      if (evaluated.skipped) tellCheckSkipped('spec verifier', evaluated.skipped, ctx);
      return null;
    }

    const heldTargets = evaluated.targets?.length ? evaluated.targets : [evaluated.target];
    openSpecVerifier = {
      prepared,
      target: heldTargets[0],
      targets: heldTargets,
      passingAtF0: evaluated.passingAtF0 ?? [],
      change,
    };
    openReview = null;
    phase = 'spec-verifier';
    updateUiStatus(ctx);
    return {
      accepted: false,
      refused: true,
      reason: evaluated.message,
      specVerifier: {
        model: prepared.model,
        obligationId: heldTargets[0].id,
        obligationIds: heldTargets.map((t) => t.id),
        summary: heldTargets.map((t) => t.summary).filter(Boolean).join(' | '),
      },
    };
  }

  /** Explain why an accepted change got neither a witness check nor the review that it replaces. */
  function describeSkippedWitnesses(decision, git) {
    const change = currentChange(git);
    const covered = witnessSearched || change === null || change === witnessedChange;
    witnessSearched = false;
    if (stopsReviews(decision.remaining_gaps) && !covered) return 'finish checks are still unresolved';
    witnessedChange = change;
    return covered ? null : 'each witness model checks only one build per session';
  }

  function unanswered(result, reviewedDiff) {
    return {
      result, reviewedDiff, lastDiff: reviewedDiff,
      open: findingsToAnswer(result), rejected: [], fixed: [],
      emptyDispositionPrompted: false, refused: false, stopped: false,
    };
  }

  /** Identify the build's work. Committing or rebasing it without edits is not a repair. */
  function currentChange(git) {
    // A clean checkout has no diff. Missing or incomplete Git data cannot prove a repair.
    return reviewScope?.revision ?? reviewScope?.commits ?? git?.review_sha256 ?? (git?.dirty === false ? null : git?.diff_sha256);
  }

  /**
   * Check that each finding of the last review was answered.
   * A changed diff answers the last open finding, but with several
   * open it does not show which ones it fixes, so the builder must say. Refuses
   * once, then stops without accepting: a builder that cannot answer must not
   * loop, and must not finish either.
   */
  function summaryClaimsFindingResolution(event, explicitEmptyArrays) {
    const text = [event?.summary, event?.notes]
      .filter((v) => typeof v === 'string' && v.trim())
      .join('\n');
    if (!text) return false;
    const mentionsFindingResolution =
      /\b(?:fix(?:ed|es|ing)?|resolv(?:ed|es|ing)?|address(?:ed|es|ing)?|reject(?:ed|s|ing)?|dismiss(?:ed|es|ing)?)\b[\s\S]{0,140}\b(?:findings?|F\d+)\b|\b(?:findings?|F\d+)\b[\s\S]{0,100}\b(?:fix(?:ed|es)?|resolv(?:ed|es)?|address(?:ed|es)?|reject(?:ed|s)?|dismiss(?:ed|es)?|advisory|not applicable|already)\b/i.test(
        text,
      );
    if (mentionsFindingResolution) return true;
    return (
      explicitEmptyArrays &&
      /\b(?:fix(?:ed|es)?|resolv(?:ed|es)?|address(?:ed|es)?|reject(?:ed|s)?|dismiss(?:ed|es)?)\b/i.test(text)
    );
  }

  function answerOpenReview(review, event = {}, git, notify) {
    const rawRejections = event.rejected_findings;
    const rawFixes = event.fixed_findings;
    const rejections = Array.isArray(rawRejections) ? rawRejections : [];
    const fixes = Array.isArray(rawFixes) ? rawFixes : [];
    const requirements = event.requirements ?? '';
    const explicitEmptyArrays =
      (Array.isArray(rawFixes) && rawFixes.length === 0) ||
      (Array.isArray(rawRejections) && rawRejections.length === 0);
    const diffSha256 = currentChange(git);
    const changed = diffSha256 !== undefined && diffSha256 !== review.lastDiff;
    const isRejected = number => review.rejected.some(r => r.number === number);
    // Undoing a partial repair invalidates its fixes, but not the builder's rejections.
    const repaired = diffSha256 !== undefined && diffSha256 !== review.reviewedDiff;
    if (!repaired && review.fixed.length) {
      review.open = findingsToAnswer(review.result).filter(number => !isRejected(number));
      review.fixed = [];
    }
    const problems = [];
    const citationFormatNumbers = new Set();
    // A finding can be rejected even when it does not require an answer.
    const findingCount = listFindings(review.result).length;
    for (const { finding: number, requirement, evidence } of rejections) {
      if (!Number.isInteger(number) || number < 1 || number > findingCount) continue;
      if (review.fixed.includes(number) || isRejected(number)) continue;
      if (evidence !== undefined) {
        if (requirement !== undefined) {
          problems.push(
            `Finding ${number}: give either a requirement or factual evidence, not both (e.g. { "finding": ${number}, "evidence": "path/to/file:line: exact code from that line" } or { "finding": ${number}, "requirement": "exact contiguous clause from the spec" }), and move commentary into notes or summary.`,
          );
          citationFormatNumbers.add(number);
        } else if (citesSource(checkoutRoot(sessionCwd), evidence)) {
          review.rejected.push({ number, evidence, verified: false });
        } else {
          const explained = explainSourceCitationFailure(checkoutRoot(sessionCwd), evidence, { number });
          problems.push(explained.message);
          if (explained.reason === 'trailing_commentary') {
            citationFormatNumbers.add(number);
          }
        }
      } else if (quotesRequirement(requirement, requirements)) {
        review.rejected.push({ number, requirement: String(requirement) });
      } else {
        const explained = explainRequirementQuoteFailure(requirement, requirements, { number });
        problems.push(explained.message);
        if (explained.reason === 'composite_quote') {
          citationFormatNumbers.add(number);
        }
      }
    }
    const failedRejection = number => rejections.some(r => r.finding === number);
    const unrejected = review.open.filter(number => !isRejected(number));
    const changeAnswersAll = changed && (fixHelp === null || unrejected.length === 1);
    // Report explicit fixes for any finding. Only required answers can be inferred from an edit.
    if (repaired) {
      for (let number = 1; number <= findingCount; number++) {
        if (review.fixed.includes(number) || isRejected(number) || failedRejection(number)) continue;
        if (fixes.includes(number) || (changeAnswersAll && unrejected.includes(number))) review.fixed.push(number);
      }
    }
    const open = unrejected.filter(number => !review.fixed.includes(number));

    if (open.length === 0) {
      const { result, rejected } = review;
      if (rejected.length) {
        const details = rejected.map(r => {
          const reason = r.evidence ? `Factual rejection (unverified): ${r.evidence}` : `Requirement quoted: "${r.requirement}"`;
          return `${describeFinding(result, r.number)}\n${reason}`;
        });
        notify(`modulator: the builder rejected these review findings. Check each rejection.\n${details.join('\n')}`);
      }
      return {
        rejectedFindings: rejected,
        ...(rejected.length && { answeredFindings: listFindings(result) }),
        reportedFixes: review.fixed,
        changedSinceReview: diffSha256 !== review.reviewedDiff,
      };
    }

    // A later attempt must answer what is still open, not repeat this change.
    review.open = open;
    if (changed) review.lastDiff = diffSha256;
    const list = open.map(number => describeFinding(review.result, number)).join('\n');
    if (
      !review.citationFormatPrompted &&
      open.length > 0 &&
      open.every(number => citationFormatNumbers.has(number)) &&
      problems.length === citationFormatNumbers.size
    ) {
      review.citationFormatPrompted = true;
      return {
        accepted: false,
        refused: true,
        hold: 'citation_format',
        openFindings: [...open],
        reason: [
          'Cannot finish yet — your factual rejection cited real on-disk source code, but included extra commentary inside the evidence field:',
          list,
          ...problems,
          'Resubmit modulator_complete_build with ONLY `path:line: <exact source text>` in `evidence` (move your explanation into `notes` or `summary`).',
        ].join('\n'),
      };
    }
    if (
      fixes.length === 0 &&
      rejections.length === 0 &&
      !review.emptyDispositionPrompted &&
      !review.refused &&
      summaryClaimsFindingResolution(event, explicitEmptyArrays)
    ) {
      review.emptyDispositionPrompted = true;
      return {
        accepted: false,
        refused: true,
        hold: 'findings_format',
        openFindings: [...open],
        reason: [
          `Structured dispositions required for open finding ID(s) [${open.join(', ')}] — your summary claims findings were resolved in prose, but fixed_findings and rejected_findings were both empty. Prose in summary never closes findings.`,
          `Resubmit modulator_complete_build with explicit structured arguments covering [${open.join(', ')}]:`,
          `- fixed_findings: [<number>, ...] for each finding your changes fixed`,
          `- rejected_findings: [{ "finding": <number>, "requirement": "<exact words from the spec or the user>" }] or [{ "finding": <number>, "evidence": "<path>:<line>: <exact source text, 8+ characters>" }] for each finding you reject`,
          'Open review findings requiring structured disposition:',
          list,
        ].join('\n'),
      };
    }
    const missingDispositionsAfterEdit = repaired && fixes.length === 0 && rejections.length === 0;
    if (!review.refused) {
      review.refused = true;
      const dispositionLead = missingDispositionsAfterEdit
        ? `Dispositions missing after edits — explicitly map open finding ID(s) [${open.join(', ')}] when calling modulator_complete_build (e.g. fixed_findings: [${open.join(', ')}] for findings you fixed, or rejected_findings for any you reject; edits never auto-close findings).`
        : null;
      return {
        accepted: false, refused: true, hold: 'findings', openFindings: [...open],
        reason: [
          dispositionLead,
          'Cannot finish yet. These review findings are neither fixed nor rejected:', list, ...problems,
          ['Fix each correct finding.', fixHelp, rejectionHelp].filter(Boolean).join(' '),
          'If you finish again without doing either, the build stops and the user is told that these findings are open.',
        ].filter(Boolean).join('\n'),
      };
    }
    if (!review.stopped) {
      review.stopped = true;
      lastStoppedFinishKey = `${turn}::${diffSha256 ?? ''}`;
      notify(`modulator: the build stopped and was not accepted. These review findings are still open:\n${list}\nTell the agent to fix them, or which ones to skip.`);
    }
    return {
      accepted: false, refused: true, stopped: true, hold: 'findings_stopped', openFindings: [...open],
      reason: ['Build stopped, not accepted. These review findings are still open:', list, ...problems].join('\n'),
    };
  }

  function tellUser(ctx, message) {
    if (ctx?.hasUI) ctx.ui.notify(message, 'warning');
    else if (ctx?.hasUI === false) process.stderr.write(message + '\n');
  }

  /**
   * Ask for one more reply after the output limit cut one off. Pi has already retried where it
   * can. The agent did not choose to stop, so this is not a finish attempt: finish checks and
   * a paid self-review would judge unfinished work.
   */
  function continueCutOffReply(event, ctx) {
    if (adapter.getMode() !== 'active') return undefined;
    const limits = caps.budgets?.parent_task_limits;
    const spentUsd = adapter.getSessionAccounting(sessionId).spentUsd + (pendingUsage.spend_usd ?? 0);
    // Counted in the session's own entries, so reloading or resuming it does not reset the limit.
    const used = ctx.sessionManager.getEntries().filter(entry => entry.customType === CUT_OFF_ENTRY).length;
    // Without any output the context is full, and another request cannot help.
    const noOutput = !finalMessage.content?.length && !finalMessage.usage?.output;
    if (used >= MAX_CUT_OFF_CONTINUATIONS || noOutput || spentUsd >= (limits?.max_spend_usd ?? Infinity) ||
        elapsedMs() >= (maxElapsedMs ?? Infinity)) {
      warnUser(`The ${role} stopped before it finished, because the last reply reached the model's output limit.`, ctx);
      return undefined;
    }
    return {
      entries: [...(Array.isArray(event.entries) ? event.entries : []), {
        type: 'custom_message',
        customType: CUT_OFF_ENTRY,
        content: 'Your last reply reached the output limit before it called a tool or finished. Keep your reasoning short. Make the next tool call now, or give your final answer if the work is done.',
        display: false,
      }],
      continue: true,
    };
  }

  /**
   * Pi `agent_before_settle` hook: translates an agent settle into a finish attempt.
   */
  async function onAgentBeforeSettle(event = {}, ctx = {}) {
    const currentMode = adapter.getMode();
    if (currentMode === 'off') return undefined;

    if (event.outcome === 'aborted' || event.outcome === 'error' || ctx.signal?.aborted) {
      if (!cancellationRecorded) {
        await onCancelOrTimeout({
          kind: ctx.signal?.reason?.name === 'TimeoutError' ? 'timeout' : 'cancelled',
          reason: event.outcome === 'error' ? 'Agent ended with an error' : 'Agent aborted',
        });
      }
      return undefined;
    }
    if (role !== 'chat' && finalMessage?.stopReason === 'length') return continueCutOffReply(event, ctx);

    const entries = Array.isArray(event.entries) ? event.entries : [];
    const continueWith = (content, ruleIds) => {
      settleContinued = true;
      return {
        entries: [
          ...entries,
          {
            type: 'custom_message', customType: 'modulator-finish-refusal', content, display: false,
            ...(ruleIds?.length ? { details: { ruleIds } } : {}),
          },
        ],
        continue: true,
      };
    };

    let review = role === 'review' ? reviewFinishFields(finalMessage, sessionId) : null;
    if (review && verdictRefused) {
      if (!startMetadata.review_depth && currentMode === 'active' && !settleContinued) {
        return continueWith('Modulator refused your last verdict, and a verdict in a reply does not replace it. Submit your complete verdict with modulator_complete_review.');
      }
      review = null;
    }

    // Only the reviewer can answer requests to explain or triage findings.
    if (review && startMetadata.review_depth && !settleContinued && !findingDetailRequest(review.review_result)) {
      if (!engine.matchesFinishRule?.('triage-findings', {
        type: 'finish', session_id: sessionId, phase, role, turn, seq,
        finish_status: 'attempt', finish_kind: 'review_verdict', ...review,
      })) review = null;
    }

    if (role === 'build' && openReview?.stopped) {
      const gitNow = sessionCwd
        ? captureGitObservation(sessionCwd, { disabledRules: roleDisabledRules() }).git
        : null;
      const nowKey = `${turn}::${currentChange(gitNow) ?? ''}`;
      if (lastStoppedFinishKey === nowKey) {
        return undefined;
      }
    }

    const finish = review
      ? { finish_kind: 'review_verdict', ...review, finish_ends: settleContinued }
      : { finish_kind: role === 'chat' ? 'reply' : 'stop' };
    const result = await onFinishAttempt(finish, ctx);
    if (review) verdictRefused = false; // Another reply can correct a verdict given in a reply.
    if (currentMode === 'silent' || adapter.getMode() !== 'active' || cancellationRecorded ||
        ctx.signal?.aborted) return undefined;
    if (finish.finish_ends) {
      const open = (result.decision?.actions ?? []).filter(action => action.action_type === 'refuse').map(action => action.message);
      if (open.length) warnUser(`The review ended with an unresolved check of its verdict: ${open.join('\n')}`, ctx);
    }
    if (result.accepted || result.stopped) {
      if (!result.unresolvedChecks?.length) return undefined;
      // A custom entry is saved and appears in JSON output, but is never sent to the model.
      return {
        entries: [...entries, {
          type: 'custom', customType: 'modulator-unresolved-checks', data: { checks: result.unresolvedChecks },
        }],
      };
    }
    const content = review
      ? `${result.reason}\nThen give your complete verdict again: call modulator_complete_review, or reply with only the JSON.`
      : result.reason;
    return continueWith(content, result.ruleIds);
  }

  /**
   * Observe session cancellation or timeout distinctly from an accepted finish.
   * Aborts any in-flight isolated review so its worktree is immediately cleaned up.
   */
  async function onCancelOrTimeout({
    kind = 'cancelled',
    reason = null,
    missingObservations = [],
    incompleteReason = null,
  } = {}) {
    const currentMode = adapter.getMode();
    const finishStatus = kind === 'timeout' ? 'timeout' : 'cancelled';
    cancellationRecorded = true;
    abandonPending(reason || ('Session ' + finishStatus));

    if (currentMode === 'off') {
      openCalls.clear();
      return { event: null, mode: 'off' };
    }

    const unclosed = [...openCalls.keys()];
    openCalls.clear();

    const missing = missingObservations.filter(Boolean).map(item => String(item).slice(0, 256));
    if (unclosed.length > 0) {
      for (const id of unclosed) missing.push('unclosed_tool_calls:' + id);
    }

    const ev = recordAndValidateEvent({
      schema_version: SCHEMA_VERSIONS.EVENT,
      session_id: sessionId,
      phase,
      role,
      turn,
      seq: nextSeq(),
      type: 'finish',
      call_id: null,
      finish_status: finishStatus,
      finish_kind: 'stop',
      reason: String(reason ?? `Session ended by ${finishStatus}`).slice(0, 4000),
      incomplete_reason: String(
        incompleteReason ??
          (unclosed.length > 0
            ? `Session ${finishStatus} with ${unclosed.length} unclosed tool call(s)`
            : `Session ${finishStatus} before completion`),
      ).slice(0, 500),
      observations: {
        elapsed_ms: elapsedMs(),
        ...(maxElapsedMs > 0 ? { budget_elapsed_share: Number((elapsedMs() / maxElapsedMs).toFixed(6)) } : {}),
        ...(missing.length > 0 ? { missing_observations: [...new Set(missing)] } : {}),
      },
      timestamp: makeTimestamp(),
    });

    const decision = engine.evaluate(ev);
    return { event: ev, decision, unclosedCalls: unclosed };
  }

  /**
   * Attach all lifecycle hooks and the `/modulator` command onto a Pi `ExtensionAPI` object.
   */
  function attachToPi(pi) {
    pi.on('session_start', (event, ctx) => onSessionStart(event, ctx));
    pi.on('session_shutdown', () => {
      abandonPending('Session ended before delivery');
      endExtraChecks();
      openCalls.clear();
      started = false;
    });
    pi.on('session_compact', (event, ctx) => onSessionCompact(event, ctx));
    pi.on('model_select', (event, ctx) => onModelSelect(event, ctx));
    pi.on('input', (event, ctx) => onInput(event, ctx));
    pi.on('before_agent_start', (event, ctx) => onBeforeAgentStart(event, ctx));
    pi.on('turn_start', (event, ctx) => onTurnStart(event, ctx));
    pi.on('message_end', onMessageEnd);
    pi.on('agent_settled', async (event) => {
      if (event.aborted && !cancellationRecorded) await onCancelOrTimeout({ reason: 'Agent aborted' });
    });
    pi.on('turn_end', (event) => onTurnEnd(event));
    pi.on('tool_call', (event) => onToolCall(event));
    pi.on('tool_result', (event) => onToolResult(event));
    pi.on('agent_before_settle', (event, ctx) => onAgentBeforeSettle(event, ctx));
    pi.on('session_cancel', (event) =>
      onCancelOrTimeout({ kind: 'cancelled', reason: event?.reason ?? 'Session cancelled' }),
    );
    pi.on('session_timeout', (event) =>
      onCancelOrTimeout({ kind: 'timeout', reason: event?.reason ?? 'Session timed out' }),
    );

    if (typeof pi.registerCommand === 'function') {
      pi.registerCommand('modulator', {
        description:
          'Control Pi Modulator v2: /modulator [status|off|silent|active|chat|build|review|review-off|review-on]',
        handler: async (args, ctx) => {
          await handleCommand(args, ctx);
        },
      });
    }
  }

  return {
    attachToPi,
    onSessionStart,
    onSessionCompact,
    getWorkbenchDir,
    restore,
    onModelSelect,
    onInput,
    onBeforeAgentStart,
    onTurnStart,
    onTurnEnd,
    onMessageEnd,
    onToolCall,
    onToolResult,
    onFinishAttempt,
    onAgentBeforeSettle,
    onCancelOrTimeout,
    abandonPending,
    handleCommand,
    endExtraChecks,
    evaluateContradictoryEvidence({ remainingGaps = null, reconciledTestFiles = [] } = {}) {
      const git = sessionCwd
        ? captureGitObservation(sessionCwd, { disabledRules: roleDisabledRules() }).git
        : null;
      const retired =
        role === 'build' && observedFailedTestCommands.size > 0
          ? findRetiredScratchTestChecks({
              cwd: sessionCwd,
              commands: [...observedFailedTestCommands.values()],
              baseRef: buildStart?.head || 'HEAD',
            })
          : [];
      return contradictoryEvidence.evaluate({
        cwd: sessionCwd,
        baseRef: buildStart?.head || 'HEAD',
        currentRevision: evidenceRevision(git),
        reconciledTestFiles: [...latestFinishBaselineRecs, ...(reconciledTestFiles ?? [])],
        retiredChecks: retired,
        remainingGaps,
      });
    },
    evaluateProbeRatchet({ reconciledProbes = [] } = {}) {
      return probeRatchet.evaluate({
        cwd: sessionCwd,
        workbenchDir: workbench?.dir ?? explicitWorkbenchDir ?? getWorkbenchDir(),
        reconciledProbes,
      });
    },
    evaluateSiblingSearch({ ruledOut = [] } = {}) {
      const git = sessionCwd
        ? captureGitObservation(sessionCwd, { disabledRules: roleDisabledRules() }).git
        : null;
      return siblingSearch.evaluate({
        cwd: sessionCwd,
        editedPaths: [...allSessionEditedPaths],
        changedFiles: git?.changed_files ?? [],
        ruledOut,
        revision: evidenceRevision(git),
      });
    },
    evaluateVerificationIntegrity() {
      const git = sessionCwd
        ? captureGitObservation(sessionCwd, { disabledRules: roleDisabledRules() }).git
        : null;
      return verificationIntegrity.evaluate({
        cwd: sessionCwd,
        editedPaths: [...allSessionEditedPaths],
        changedFiles: git?.changed_files ?? [],
      });
    },
    evaluateInteractionCoverage({ matrixRows = null } = {}) {
      const git = sessionCwd
        ? captureGitObservation(sessionCwd, { disabledRules: roleDisabledRules() }).git
        : null;
      return analyzeRequirementInteractions({
        cwd: sessionCwd,
        matrixRows: matrixRows ?? lastKnownMatrixRows,
        editedPaths: [...allSessionEditedPaths],
        changedFiles: git?.changed_files ?? [],
        untrackedFiles: git?.untracked_files ?? [],
      });
    },
    evaluateDiscoveredPathRadar({ ruledOutPaths = [] } = {}) {
      const git = sessionCwd
        ? captureGitObservation(sessionCwd, { disabledRules: roleDisabledRules() }).git
        : null;
      return discoveredPathRadar.evaluate({
        cwd: sessionCwd,
        editedPaths: [
          ...allSessionEditedPaths,
          ...(git?.changed_files ?? []),
          ...(git?.untracked_files ?? []),
        ],
        ruledOutPaths,
      });
    },
    evaluateFalsificationContracts({ specText = null, matrixRows = null } = {}) {
      const git = sessionCwd
        ? captureGitObservation(sessionCwd, { disabledRules: roleDisabledRules() }).git
        : null;
      const res = analyzeFalsificationAndPublicContracts({
        cwd: sessionCwd,
        specText: specText ?? resolveAttachedSpecText(),
        matrixRows: matrixRows ?? lastKnownMatrixRows,
        editedPaths: [...allSessionEditedPaths],
        changedFiles: git?.changed_files ?? [],
        untrackedFiles: git?.untracked_files ?? [],
        baseRef: buildStart?.head || 'HEAD',
      });
      if (res?.triggered) reviewerAuditTelemetry.falsificationContractsDelivered += 1;
      return res;
    },
    evaluateRepresentationConsumers({ ruledOutPaths = [] } = {}) {
      const res = analyzeRepresentationConsumerSweep({
        cwd: sessionCwd,
        baseRef: buildStart?.head || 'HEAD',
        ruledOutPaths: [...verifiedSiblingPaths(), ...(ruledOutPaths || [])],
      });
      if (res?.triggered) reviewerAuditTelemetry.representationConsumersDelivered += 1;
      return res;
    },
    evaluateContextVariation() {
      const res = analyzeContextVariationFalsification({
        cwd: sessionCwd,
        baseRef: buildStart?.head || 'HEAD',
      });
      if (res?.triggered) {
        if (reviewerAuditTelemetry.contextVariationDelivered >= 2) {
          return {
            ...res,
            triggered: false,
            reason: `${res.reason}_advisory_cap_reached`,
            bullets: [],
          };
        }
        if (res.reason === 'nested_binding_mode_myopia') {
          reviewerAuditTelemetry.nestedBindingAdvisoryDelivered += 1;
        }
        reviewerAuditTelemetry.contextVariationDelivered += 1;
      }
      return res;
    },
    evaluateSetupWeakening() {
      const res = setupWeakening.evaluate({
        cwd: sessionCwd,
        baseRef: buildStart?.head || 'HEAD',
      });
      if (res?.weakenedTests?.length > 0 || res?.hasMaskingRisk) {
        reviewerAuditTelemetry.setupWeakeningDelivered += 1;
      }
      return res;
    },
    evaluateConvergentPaths() {
      const res = analyzeConvergentPathAgreement({
        cwd: sessionCwd,
        baseRef: buildStart?.head || 'HEAD',
      });
      if (res?.triggered) reviewerAuditTelemetry.convergentPathsDelivered += 1;
      return res;
    },
    evaluateSnapshotRollback() {
      const res = analyzeSnapshotRollbackFidelity({
        cwd: sessionCwd,
        baseRef: buildStart?.head || 'HEAD',
      });
      if (res?.triggered) {
        if (reviewerAuditTelemetry.snapshotRollbackDelivered >= 2) {
          return {
            ...res,
            triggered: false,
            reason: 'snapshot_rollback_advisory_cap_reached',
            bullets: [],
          };
        }
        reviewerAuditTelemetry.snapshotRollbackDelivered += 1;
      }
      return res;
    },
    evaluateEvaluatorParity() {
      const res = analyzeEvaluatorRegistrationParity({
        cwd: sessionCwd,
        baseRef: buildStart?.head || 'HEAD',
      });
      if (res?.triggered) {
        if (reviewerAuditTelemetry.evaluatorParityDelivered >= 2) {
          return {
            ...res,
            triggered: false,
            reason: 'evaluator_parity_advisory_cap_reached',
            bullets: [],
          };
        }
        reviewerAuditTelemetry.evaluatorParityDelivered += 1;
      }
      return res;
    },
    evaluateRecursionCutoff() {
      const res = analyzeRecursionCutoffAndSymbolicStop({
        cwd: sessionCwd,
        baseRef: buildStart?.head || 'HEAD',
        beforeGuards: recursionCutoff.getPreReviewGuards(),
        includeRemovedBaselineAsBefore: reviewRound > 0,
      });
      if (res?.triggered) {
        if (reviewerAuditTelemetry.recursionCutoffDelivered >= 2) {
          return {
            ...res,
            triggered: false,
            reason: 'recursion_cutoff_advisory_cap_reached',
            bullets: [],
          };
        }
        reviewerAuditTelemetry.recursionCutoffDelivered += 1;
      }
      return res;
    },
    evaluateExpectedOutputFormat() {
      const res = analyzeExpectedOutputFormat({
        cwd: sessionCwd,
        baseRef: buildStart?.head || 'HEAD',
      });
      if (res?.triggered) {
        if (reviewerAuditTelemetry.expectedOutputFormatDelivered >= 2) {
          return {
            ...res,
            triggered: false,
            reason: 'expected_output_format_advisory_cap_reached',
            bullets: [],
          };
        }
        reviewerAuditTelemetry.expectedOutputFormatDelivered += 1;
      }
      return res;
    },
    evaluateSiblingContinuation() {
      const res = analyzeSiblingContinuationScope({
        cwd: sessionCwd,
        baseRef: buildStart?.head || 'HEAD',
      });
      if (res?.triggered) {
        if (reviewerAuditTelemetry.siblingContinuationDelivered >= 2) {
          return {
            ...res,
            triggered: false,
            reason: 'sibling_continuation_advisory_cap_reached',
            bullets: [],
            auditBlock: '',
          };
        }
        reviewerAuditTelemetry.siblingContinuationDelivered += 1;
      }
      return res;
    },
    evaluateContainerInheritance() {
      const res = analyzeContainerGateAndInheritanceInvalidation({
        cwd: sessionCwd,
        baseRef: buildStart?.head || 'HEAD',
      });
      if (res?.triggered) {
        if (reviewerAuditTelemetry.containerInheritanceDelivered >= 2) {
          return {
            ...res,
            triggered: false,
            reason: 'container_inheritance_advisory_cap_reached',
            bullets: [],
            auditBlock: '',
          };
        }
        reviewerAuditTelemetry.containerInheritanceDelivered += 1;
      }
      return res;
    },
    evaluatePartialLoadWriteSet() {
      const res = analyzePartialLoadWriteSet({
        cwd: sessionCwd,
        baseRef: buildStart?.head || 'HEAD',
      });
      if (res?.triggered) {
        if (reviewerAuditTelemetry.partialLoadWriteSetDelivered >= 2) {
          return {
            ...res,
            triggered: false,
            reason: 'partial_load_write_set_advisory_cap_reached',
            bullets: [],
            auditBlock: '',
          };
        }
        reviewerAuditTelemetry.partialLoadWriteSetDelivered += 1;
      }
      return res;
    },
    evaluateBoundaryPurity({ specText = null } = {}) {
      const res = analyzeBoundaryPurityAndStdoutContract({
        cwd: sessionCwd,
        baseRef: buildStart?.head || 'HEAD',
        beforeLazyImports: reviewRound > 0 ? boundaryPurity.getPreReviewLazyImports() : null,
        specText: specText ?? resolveAttachedSpecText(),
      });
      if (res?.triggered) {
        if (reviewerAuditTelemetry.boundaryPurityDelivered >= 2) {
          return {
            ...res,
            triggered: false,
            reason: 'boundary_purity_advisory_cap_reached',
            bullets: [],
            auditBlock: '',
          };
        }
        reviewerAuditTelemetry.boundaryPurityDelivered += 1;
      }
      return res;
    },
    evaluateExceptionAndCachedDelegate() {
      const res = analyzeExceptionScopeAndCachedDelegate({
        cwd: sessionCwd,
        baseRef: buildStart?.head || 'HEAD',
      });
      const revMeta = {
        revision: lastObservedRevision,
        turn,
        round: reviewRound + 1,
      };
      if (res?.triggered) {
        if (reviewerAuditTelemetry.exceptionAndCachedDelegateDelivered >= 2) {
          exceptionAndCachedDelegate.recordReviewerEvaluation(res, {
            ...revMeta,
            delivered: false,
            deliveryCount: reviewerAuditTelemetry.exceptionAndCachedDelegateDelivered,
            suppressionReason: 'exception_and_cached_delegate_advisory_cap_reached',
          });
          return {
            ...res,
            triggered: false,
            reason: 'exception_and_cached_delegate_advisory_cap_reached',
            bullets: [],
            auditBlock: '',
          };
        }
        reviewerAuditTelemetry.exceptionAndCachedDelegateDelivered += 1;
        exceptionAndCachedDelegate.recordReviewerEvaluation(res, {
          ...revMeta,
          delivered: true,
          deliveryCount: reviewerAuditTelemetry.exceptionAndCachedDelegateDelivered,
          suppressionReason: null,
        });
      } else {
        exceptionAndCachedDelegate.observeSnapshot(res, revMeta);
      }
      return res;
    },
    evaluateLifecycleAndProvenance() {
      const res = analyzeLifecycleAndProvenance({
        cwd: sessionCwd,
        baseRef: buildStart?.head || 'HEAD',
      });
      lifecycleAndProvenance.observeSnapshot(res);
      if (res?.triggered) {
        if (reviewerAuditTelemetry.lifecycleAndProvenanceDelivered >= 2) {
          return {
            ...res,
            triggered: false,
            reason: 'lifecycle_and_provenance_advisory_cap_reached',
            bullets: [],
            auditBlock: '',
          };
        }
        reviewerAuditTelemetry.lifecycleAndProvenanceDelivered += 1;
      }
      return res;
    },
    evaluatePostF0Preservation() {
      if (!postF0Preservation.hasBaseline()) {
        return {
          triggered: false,
          triggers: [],
          findings: [],
          bullets: [],
          primaryBullet: '',
          auditBlock: '',
        };
      }
      const res = analyzePostF0PreservationDelta({
        cwd: sessionCwd,
        baseRef: buildStart?.head || 'HEAD',
        baselineFiles: postF0Preservation.getBaselineFiles(),
      });
      postF0Preservation.observeSnapshot(res);
      if (res?.triggered) {
        if (reviewerAuditTelemetry.postF0PreservationDelivered >= 2) {
          return {
            ...res,
            triggered: false,
            reason: 'post_f0_preservation_advisory_cap_reached',
            bullets: [],
            auditBlock: '',
          };
        }
        reviewerAuditTelemetry.postF0PreservationDelivered += 1;
      }
      return res;
    },
    evaluateHiddenSymbolAndReasonPair() {
      const res = analyzeHiddenSymbolAndReasonPair({
        cwd: sessionCwd,
        baseRef: buildStart?.head || 'HEAD',
      });
      hiddenSymbolAndReasonPair.observeSnapshot(res);
      if (res?.triggered) {
        if (reviewerAuditTelemetry.hiddenSymbolAndReasonPairDelivered >= 2) {
          return {
            ...res,
            triggered: false,
            reason: 'hidden_symbol_and_reason_pair_advisory_cap_reached',
            bullets: [],
            auditBlock: '',
          };
        }
        reviewerAuditTelemetry.hiddenSymbolAndReasonPairDelivered += 1;
      }
      return res;
    },
    evaluateExternalConsumerContract() {
      const res = analyzeExternalConsumerContract({
        cwd: sessionCwd,
        baseRef: buildStart?.head || 'HEAD',
      });
      externalConsumerContract.observeSnapshot(res);
      if (res?.triggered) {
        if (reviewerAuditTelemetry.externalConsumerContractDelivered >= 2) {
          return {
            ...res,
            triggered: false,
            reason: 'external_consumer_contract_advisory_cap_reached',
            bullets: [],
            auditBlock: '',
          };
        }
        reviewerAuditTelemetry.externalConsumerContractDelivered += 1;
      }
      return res;
    },
    evaluateIndependentObserver() {
      const res = analyzeIndependentObserverGaps({
        cwd: sessionCwd,
        baseRef: buildStart?.head || 'HEAD',
      });
      if (res?.triggered) {
        if (reviewerAuditTelemetry.independentObserverDelivered >= 2) {
          return {
            ...res,
            triggered: false,
            reason: 'independent_observer_advisory_cap_reached',
            auditBlock: '',
          };
        }
        reviewerAuditTelemetry.independentObserverDelivered += 1;
        onAuditDecision?.({
          guard: 'independent-observer-review-audit',
          decision: 'delivered',
          kinds: res.findings.map((f) => f.kind),
          findingCount: res.findings.length,
          turn,
        });
      }
      return res;
    },
    evaluateWorkbenchSoftFailures() {
      return workbenchSoftFailure.evaluate();
    },
    getBuildLifecycleSummary() {
      const git = sessionCwd
        ? captureGitObservation(sessionCwd, { disabledRules: roleDisabledRules() }).git
        : null;
      const finalRev = currentChange(git) ?? evidenceRevision(git) ?? null;
      const acct = adapter.getSessionAccounting(sessionId);
      const totalSpendUsd = Number(((acct?.spentUsd ?? 0) + (pendingUsage.spend_usd ?? 0)).toFixed(6));
      const f0Spend = f0LifecycleSnapshot?.spendUsd ?? totalSpendUsd;
      const f0Turn = f0LifecycleSnapshot?.turn ?? turn;
      return {
        f0: f0LifecycleSnapshot,
        reviewRounds: structuredClone(reviewRoundTelemetry),
        finalRevision: finalRev,
        f0PreservedUnchanged: Boolean(f0LifecycleSnapshot?.revision && f0LifecycleSnapshot.revision === finalRev),
        totalReviewRounds: reviewRound,
        totalRepairRounds: repairRound,
        repairTurns: Math.max(0, turn - f0Turn),
        repairSpendUsd: Number(Math.max(0, totalSpendUsd - f0Spend).toFixed(6)),
        totalRejectedFindings: reviewRoundTelemetry.reduce((s, r) => s + (r.findingsRejectedCount ?? 0), 0),
        totalMutatedPreReviewProbes: reviewRoundTelemetry.reduce((s, r) => s + (r.preReviewProbesMutatedCount ?? 0), 0),
        totalReproGateBlocks: repairReproGate.getState().totalBlocks,
        guardTelemetry: {
          representationConsumers: {
            ...representationConsumers.getState(),
            reviewerAuditEvaluationsTriggered: reviewerAuditTelemetry.representationConsumersDelivered,
          },
          contextVariation: {
            ...contextVariation.getState(),
            reviewerAuditEvaluationsTriggered: reviewerAuditTelemetry.contextVariationDelivered,
          },
          setupWeakening: {
            ...setupWeakening.getState(),
            reviewerAuditEvaluationsTriggered: reviewerAuditTelemetry.setupWeakeningDelivered,
          },
          falsificationContracts: {
            ...falsificationContract.getState(),
            reviewerAuditEvaluationsTriggered: reviewerAuditTelemetry.falsificationContractsDelivered,
          },
          convergentPaths: {
            ...convergentPaths.getState(),
            reviewerAuditEvaluationsTriggered: reviewerAuditTelemetry.convergentPathsDelivered,
          },
          snapshotRollback: {
            ...snapshotRollback.getState(),
            reviewerAuditEvaluationsTriggered: reviewerAuditTelemetry.snapshotRollbackDelivered,
          },
          evaluatorParity: {
            ...evaluatorParity.getState(),
            reviewerAuditEvaluationsTriggered: reviewerAuditTelemetry.evaluatorParityDelivered,
          },
          recursionCutoff: {
            ...recursionCutoff.getState(),
            reviewerAuditEvaluationsTriggered: reviewerAuditTelemetry.recursionCutoffDelivered,
          },
          expectedOutputFormat: {
            ...expectedOutputFormat.getState(),
            reviewerAuditEvaluationsTriggered: reviewerAuditTelemetry.expectedOutputFormatDelivered,
          },
          boundaryPurity: {
            ...boundaryPurity.getState(),
            reviewerAuditEvaluationsTriggered: reviewerAuditTelemetry.boundaryPurityDelivered,
          },
          exceptionAndCachedDelegate: {
            ...exceptionAndCachedDelegate.getState(),
            reviewerAuditEvaluationsTriggered: reviewerAuditTelemetry.exceptionAndCachedDelegateDelivered,
          },
          lifecycleAndProvenance: {
            ...lifecycleAndProvenance.getState(),
            reviewerAuditEvaluationsTriggered: reviewerAuditTelemetry.lifecycleAndProvenanceDelivered,
          },
          postF0Preservation: {
            ...postF0Preservation.getState(),
            reviewerAuditEvaluationsTriggered: reviewerAuditTelemetry.postF0PreservationDelivered,
          },
          hiddenSymbolAndReasonPair: {
            ...hiddenSymbolAndReasonPair.getState(),
            reviewerAuditEvaluationsTriggered: reviewerAuditTelemetry.hiddenSymbolAndReasonPairDelivered,
          },
          externalConsumerContract: {
            ...externalConsumerContract.getState(),
            reviewerAuditEvaluationsTriggered: reviewerAuditTelemetry.externalConsumerContractDelivered,
          },
          verificationIntegrity: verificationIntegrity.getState(),
          repairReproGate: {
            totalBlocks: repairReproGate.getState().totalBlocks,
            rounds: repairReproGate.getState().rounds,
          },
        },
      };
    },
    getState() {
      return {
        sessionId,
        cwd: sessionCwd,
        role,
        phase,
        model,
        turn,
        seq,
        mode: adapter.getMode(),
        allowReviewCalls: adapter.getAllowReviewCalls(),
        statusLine: formatStatusLine(),
        untrackedStacks: Object.fromEntries(untrackedStacks),
        openCalls: [...openCalls.keys()],
        promptPrefixSha256: adapter.getPromptPrefixSha256(sessionId),
        reviewBaseSha: buildStart?.head ?? null,
        verificationEvidence: {
          passingCommands: [...observedPassingCommands],
          passingCommandsSinceLastEdit: [...observedPassingCommandsSinceLastEdit],
          editedPaths: [...allSessionEditedPaths],
          workbenchDir: getWorkbenchDir(),
          hasEditedFile,
        },
        lateSpecRecall: lateSpecRecall.getState(),
        contradictoryEvidence: contradictoryEvidence.getState(),
        probeRatchet: probeRatchet.getState(),
        siblingSearch: siblingSearch.getState(),
        verificationIntegrity: verificationIntegrity.getState(),
        interactionCoverage: interactionCoverage.getState(),
        repairReproGate: repairReproGate.getState(),
        discoveredPathRadar: discoveredPathRadar.getState(),
        falsificationContract: falsificationContract.getState(),
        representationConsumers: representationConsumers.getState(),
        contextVariation: contextVariation.getState(),
        setupWeakening: setupWeakening.getState(),
        workbenchSoftFailure: workbenchSoftFailure.getState(),
        evaluatorParity: evaluatorParity.getState(),
        recursionCutoff: recursionCutoff.getState(),
        expectedOutputFormat: expectedOutputFormat.getState(),
        boundaryPurity: boundaryPurity.getState(),
        exceptionAndCachedDelegate: exceptionAndCachedDelegate.getState(),
        lifecycleAndProvenance: lifecycleAndProvenance.getState(),
        postF0Preservation: postF0Preservation.getState(),
        hiddenSymbolAndReasonPair: hiddenSymbolAndReasonPair.getState(),
        externalConsumerContract: externalConsumerContract.getState(),
        passingSelectionRetention: passingSelectionRetention.getState(),
        lastObservedRevision,
        buildLifecycle: {
          f0: f0LifecycleSnapshot,
          reviewRounds: structuredClone(reviewRoundTelemetry),
          totalReviewRounds: reviewRound,
          totalRepairRounds: repairRound,
        },
      };
    },
    getEmittedEvents() {
      return structuredClone(emittedEvents);
    },
  };
}
