// Shared non-Pi build-guards runtime: reuses the pure analyzers and stateful verification
// trackers from `src/adapters/pi/` read-only (leaving Pi untouched) and exposes a
// harness-neutral, JSON-serializable session controller for hook-based and long-lived adapters.
// Pure Node >=22.19 ESM, zero external dependencies.

import { existsSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { isGuardEnabled } from '../config/builtin-guards.mjs';
import { readShellCommand } from '../detectors/helpers.mjs';
import { exitCodeProves, splitShellCommand, testCaseName } from '../shell-command.mjs';
import { buildAcquireReleaseExitNote } from '../adapters/pi/acquire-release-guard.mjs';
import {
  buildCallerFrameMutationNote,
  buildUnverifiedCallerReferenceTestNote,
} from '../adapters/pi/caller-frame-guard.mjs';
import { buildCharnovOscillationSnapshot } from '../adapters/pi/charnov-oscillation-reset.mjs';
import { GENERATED_EDIT_RULE_PACKS, resolveCodegenProvenance } from '../adapters/pi/codegen-provenance.mjs';
import { buildStage1ConflictNote } from '../adapters/pi/conflict-diff3.mjs';
import { createContradictoryEvidenceTracker } from '../adapters/pi/contradictory-evidence.mjs';
import { buildCrossClauseReuseNote } from '../adapters/pi/cross-clause-reuse-check.mjs';
import { buildDimensionalSeamNote } from '../adapters/pi/dimensional-guard.mjs';
import { createDiscoveredPathRadar } from '../adapters/pi/discovered-path-radar.mjs';
import { buildEsmLinkerFactsNote } from '../adapters/pi/esm-linker-facts.mjs';
import { buildExceptionContractNote } from '../adapters/pi/exception-contract-guard.mjs';
import {
  analyzeExpectedOutputFormat,
  createExpectedOutputFormatTracker,
} from '../adapters/pi/expected-output-format.mjs';
import { buildGrayAsyncToctouNote } from '../adapters/pi/gray-toctou-guard.mjs';
import { buildHoareSharedMutableNote } from '../adapters/pi/hoare-shared-guard.mjs';
import { buildHttpRouteContractNote } from '../adapters/pi/http-route-guard.mjs';
import { buildJsonWireBoundaryNote } from '../adapters/pi/json-wire-guard.mjs';
import { createLateSpecRecallTracker } from '../adapters/pi/late-spec-recall.mjs';
import { buildNonVacuousTestNote, reportsZeroTests } from '../adapters/pi/nonvacuous-test-guard.mjs';
import {
  analyzeVerificationCommand,
  checkoutRoot,
  isPathOutsideCheckout,
  resolveInsideCheckout,
  sha256Prefixed,
} from '../adapters/pi/observations.mjs';
import { buildOchiaiFailingTestNote } from '../adapters/pi/ochiai-test-triage.mjs';
import { buildPubSubContractNote } from '../adapters/pi/pubsub-guard.mjs';
import { extractBashWrittenProductionPaths } from '../adapters/pi/repair-repro-gate.mjs';
import { buildReturnShapeConsumerNote } from '../adapters/pi/return-shape-guard.mjs';
import { buildRetrySideEffectNote } from '../adapters/pi/retry-guard.mjs';
import {
  classifyModuleVerificationScope,
  detectUnavailableTestServices,
  explainRothermelVerifyGate,
  extractSearchTestHitPaths,
} from '../adapters/pi/rothermel-verify.mjs';
import { buildSchemaQueryCouplingNote } from '../adapters/pi/schema-query-guard.mjs';
import { createSiblingSearchTracker, parseProductionSearchHits } from '../adapters/pi/search-ledger.mjs';
import { buildCrossFileSinkTaintNote } from '../adapters/pi/sink-taint-guard.mjs';
import { buildTimeoutLivenessNote } from '../adapters/pi/timeout-liveness-triage.mjs';
import {
  adjustReadWindowsAfterEdit,
  buildUnreadCoherenceNote,
  readBoundedCheckoutText,
  recordDeliveredRead,
  recordWrittenText,
} from '../adapters/pi/unread-coherence.mjs';
import { createVerificationIntegrityTracker } from '../adapters/pi/verification-integrity.mjs';
import { createWorkbenchSoftFailureTracker } from '../adapters/pi/workbench-soft-failure.mjs';
import {
  buildZeroHitSearchFallbackNote,
  extractZeroHitSearchQuery,
} from '../adapters/pi/zero-hit-search-fallback.mjs';

const MAX_GUARD_NOTES = 4;
const MAX_TRACKER_EVENTS = 200;
const MAX_READ_FILES = 64;
const MAX_PASSED_CASES = 500;
const MAX_EDITED_PATHS = 200;
const MAX_SEARCH_TESTS = 200;

/** Built-in edit-diff guards, in deterministic delivery order. */
export const UNIVERSAL_EDIT_GUARDS = Object.freeze([
  ['exception-contract-guard', buildExceptionContractNote],
  ['return-shape-guard', buildReturnShapeConsumerNote],
  ['json-wire-guard', buildJsonWireBoundaryNote],
  ['http-route-guard', buildHttpRouteContractNote],
  ['pubsub-contract-guard', buildPubSubContractNote],
  ['retry-idempotency-guard', buildRetrySideEffectNote],
  ['schema-query-guard', buildSchemaQueryCouplingNote],
  ['acquire-release-guard', (cwd, path, _, next) => buildAcquireReleaseExitNote(cwd, path, next)],
  ['dimensional-guard', buildDimensionalSeamNote],
  ['hoare-shared-guard', (cwd, path, _, next) => buildHoareSharedMutableNote(cwd, path, next)],
  ['caller-frame-mutation-guard', buildCallerFrameMutationNote],
  ['sink-taint-guard', buildCrossFileSinkTaintNote],
  ['gray-async-toctou-guard', buildGrayAsyncToctouNote],
]);

const NOT_AFTER_WRITE = new Set(['exception-contract-guard', 'return-shape-guard', 'json-wire-guard']);
const RE_SEARCH_OR_LIST_SHELL_CMD = /\b(?:rg|grep|git\s+grep|find|fd|ls|tree)\b/;
const RE_VERIFY_CMD =
  /(?:^|[\s;&|])(?:node|tsx|ts-node|bun|deno|npm|pnpm|yarn|npx|vitest|jest|mocha|pytest|python3?|uv|go|cargo|mix|elixir|tsc|eslint|ruff|mypy|make)\b/i;
const RE_VERIFY_ERR =
  /\b(?:AssertionError|TypeError|ReferenceError|SyntaxError|RangeError|ERR_ASSERTION|ERR_MODULE_NOT_FOUND|CompileError|UndefinedFunctionError|MatchError|FunctionClauseError|KeyError|ValueError|AttributeError|ImportError|FAIL|FAILED|TS\d{4,5})\b|\bpanic:|\berror\[E\d+\]|✖|not ok\s+\d+|---\s+FAIL:/i;
const RE_NOT_THE_ERROR = /\b(?:fail(?:ed|ures?)?|errors?):?\s+0\b|\b0\s+(?:fail(?:ed|ures?)?|errors?)\b|^triggerUncaughtException\($/gi;

/** All guard IDs executed by the universal non-Pi build runtime. */
export const UNIVERSAL_TELL_GUARD_IDS = Object.freeze([
  'diff3-conflict',
  'unread-coherence',
  ...UNIVERSAL_EDIT_GUARDS.map(([id]) => id),
  'codegen-provenance',
  'esm-linker-facts',
  'nonvacuous-test-guard',
  'ochiai-failing-test-triage',
  'timeout-liveness-triage',
  'zero-hit-search-fallback',
  'cross-clause-reuse-check',
  'stuck-repair-tabu-ledger',
  'charnov-oscillation-reset',
  'repetitive-new-test-breadth',
  'discovered-path-radar',
  'late-spec-recall',
]);

export const UNIVERSAL_FINISH_GUARD_IDS = Object.freeze([
  'rothermel-verify',
  'late-spec-recall',
  'sprinter-closeout-spec-recall',
  'verification-integrity',
  'contradictory-evidence-ledger',
  'workbench-soft-failure-guard',
  'expected-output-format-validity',
  'sibling-search-tracker',
  'discovered-path-radar',
  'repetitive-new-test-breadth',
]);

function safeCall(fn, fallback = null) {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

function firstErrorLine(rawText) {
  if (typeof rawText !== 'string') return '';
  const lines = rawText.split('\n').map((line) => line.trim()).filter(Boolean);
  const at = lines.findIndex((line) =>
    /(?:error|fail|failed|assert|expected|actual|exception|panic|✖|not ok|--- FAIL)/i.test(line.replace(RE_NOT_THE_ERROR, '')));
  if (at < 0) return '';
  return (lines[at].endsWith(':') && lines[at + 1] ? `${lines[at]} ${lines[at + 1]}` : lines[at]).slice(0, 140);
}

function normalizeRelPath(cwd, rawPath) {
  if (typeof rawPath !== 'string' || !rawPath.trim()) return null;
  const abs = isAbsolute(rawPath) ? rawPath : resolve(cwd, rawPath);
  if (isPathOutsideCheckout(abs, cwd)) return null;
  const rel = relative(cwd, abs).replaceAll('\\', '/');
  return rel && !rel.startsWith('..') ? rel : null;
}

function searchCoordinates(cwd, text) {
  const hits = parseProductionSearchHits(cwd, text);
  const paths = [...hits.values()].flatMap(({ path, lines }) => lines.map(line => path + ':' + line));
  for (const line of text.split(/\r?\n/)) {
    const candidate = line.trim();
    if (!candidate || candidate.length > 512 || /:\d+:/.test(candidate) || hits.has(candidate)) continue;
    const file = resolveInsideCheckout(cwd, candidate);
    if (file.ok && existsSync(file.absPath)) paths.push(file.relPath);
  }
  return paths.join('\n');
}

function evidenceRevision(git) {
  return git?.diff_sha256 ?? (git?.dirty === false && git?.head_sha ? sha256Prefixed(git.head_sha) : null);
}

function trimArray(items, limit) {
  return items.length > limit ? items.slice(items.length - limit) : items;
}

// null means no edit; empty string means no proven pass after the last edit.
function passingTailAfterEdit(command, cwd) {
  const list = splitShellCommand(command);
  if (!list) return readShellCommand(command).edits === null ? null : '';
  const edit = list.commands.findLastIndex(({ text }, index) => {
    if (!list.nested && /^(?:grep|rg|git grep)\s/.test(text)) return false;
    if (readShellCommand(text).edits === null) return false;
    const target = /^(?:echo|printf|cat)\s[^>]*>>?\s*([./][\w./-]*)$/.exec(text)?.[1];
    return !target || index > 0 || !isPathOutsideCheckout(resolve(cwd, target), checkoutRoot(cwd));
  });
  if (edit < 0) return null;
  const next = list.commands[edit + 1];
  if (!next || list.nested || list.commands.some(({ operator }) => ['||', '|', '&'].includes(operator)) ||
      !exitCodeProves(command, command)) return '';
  return command.slice(next.start);
}

/**
 * Snapshot bounded text of an in-checkout file right before an edit/write tool runs.
 * Returns null if outside the checkout, missing, or when guards are inactive.
 */
export function capturePreEditContent({ cwd, path, tool, role, mode = 'active', model = null, disabledRules = [] }) {
  if (role !== 'build' || mode !== 'active') return null;
  if (tool !== 'edit' && tool !== 'write') return null;
  const rel = normalizeRelPath(cwd, path);
  if (!rel) return null;
  const guardOn = (id) => isGuardEnabled(id, { model, disabledRules });
  const needed = ['unread-coherence', 'codegen-provenance', ...UNIVERSAL_EDIT_GUARDS.map(([id]) => id)].some(guardOn);
  if (!needed) return null;
  return safeCall(() => readBoundedCheckoutText(cwd, rel), null);
}

/**
 * Create a harness-neutral build-guards session runtime.
 * Supports both in-memory long-lived sessions (`dsh`, `opencode`, `kilo`) and
 * snapshot/restore across short-lived hook processes (`claude-code`, `codex`, `agy`, `cursor`, `cline`, `omp`, `strix`).
 */
export function createUniversalBuildGuards({
  cwd,
  capabilities = { tell: true, refuse_finish: true },
  model = null,
  disabledRules = [],
  specPath = null,
  initialState = null,
} = {}) {
  let currentModel = model;
  let currentSpecPath = specPath;
  let currentDisabledRules = Array.isArray(disabledRules) ? [...disabledRules] : [];

  const guardOn = (id) => isGuardEnabled(id, { model: currentModel, disabledRules: currentDisabledRules });

  // Restorable scalar & collection state
  const guardKeysSeen = new Map();
  const readDirectory = new Map();
  const storedReads = new Map();
  const passedCaseHistory = new Set();
  const reportedReuseClasses = new Set();
  const allSessionEditedPaths = new Set();
  const packCoveredBanners = new Set();
  const editedFilesSinceLastVerify = new Set();
  const failedVerifyAttempts = [];
  let attemptCount = 0;
  let tabuDeliveries = 0;
  let lastTabuTurn = -10;
  let hasEditedFile = false;
  let passedRepositoryTestSinceEdit = false;

  // Rothermel scoped test verification state (pure path/set state; zero raw file contents persisted)
  const rothermelEditedSinceCheck = new Set();
  const rothermelAllEditedSources = new Set();
  const rothermelVerifiedTests = new Set();
  const rothermelEverVerifiedTests = new Set();
  const rothermelPendingModules = new Set();
  const rothermelUnavailableDrivers = new Set();
  const rothermelUnavailableSuites = new Set();
  const rothermelSearchHitTests = new Set();
  let rothermelRefusals = 0;

  // One-shot finish-hold tracking (survives hook process restarts via snapshot)
  const deliveredHolds = {
    rothermel: false,
    verificationIntegrity: false,
    contradictoryEvidence: false,
    workbenchSoftFailure: false,
    expectedOutputFormat: false,
    lateSpecRecall: false,
    preReview: false,
  };

  // Compact replay log for stateful trackers across short-lived hook invocations
  const trackerEvents = [];

  // Stateful Pi trackers (instantiated read-only without modifying `src/adapters/pi/`)
  const verificationIntegrity = createVerificationIntegrityTracker();
  const contradictoryEvidence = createContradictoryEvidenceTracker();
  const discoveredPathRadar = createDiscoveredPathRadar();
  const workbenchSoftFailure = createWorkbenchSoftFailureTracker();
  const expectedOutputFormat = createExpectedOutputFormatTracker();
  const lateSpecRecall = createLateSpecRecallTracker({ getSpecPath: () => currentSpecPath });
  const siblingSearch = createSiblingSearchTracker();

  function addGuardNote(notes, id, build) {
    const seen = guardKeysSeen.get(id) ?? new Set();
    if (seen.size >= MAX_GUARD_NOTES || !guardOn(id)) return;
    const hit = safeCall(build, null);
    if (!hit?.text) return;
    // Analyzer keys can include expressions or queries. Replay needs only equality.
    const key = sha256Prefixed(String(hit.key));
    if (seen.has(key)) return;
    seen.add(key);
    guardKeysSeen.set(id, seen);
    notes.push(hit.text);
  }

  function pushTrackerEvent(entry) {
    trackerEvents.push(entry);
    if (trackerEvents.length > MAX_TRACKER_EVENTS) {
      trackerEvents.splice(0, trackerEvents.length - MAX_TRACKER_EVENTS);
    }
  }

  function replayTrackerEvent(ev) {
    if (!ev || typeof ev !== 'object') return;
    switch (ev.k) {
      case 'vi':
        safeCall(() => verificationIntegrity.observeToolResult({
          cwd,
          toolName: ev.tool,
          pathVal: ev.path ?? null,
          command: ev.cmd ?? '',
          passed: Boolean(ev.passed),
          emptyJvmRun: Boolean(ev.emptyJvm),
        }));
        break;
      case 'ce':
        safeCall(() => contradictoryEvidence.observeTestRuns({
          testRuns: ev.runs ?? [],
          turn: ev.turn ?? 1,
          seq: ev.seq ?? 1,
          gitRevision: ev.rev ?? null,
          outputExcerpt: ev.excerpt ?? '',
        }));
        break;
      case 'lsr':
        safeCall(() => lateSpecRecall.observeToolResult({
          cwd,
          turn: ev.turn ?? 1,
          toolName: ev.tool,
          pathVal: ev.path ?? null,
          command: ev.cmd ?? null,
          directEdit: Boolean(ev.directEdit),
          shellEdited: Boolean(ev.shellEdited),
          workbenchDir: null,
        }));
        break;
      case 'lsr_compact':
        safeCall(() => lateSpecRecall.onCompaction());
        break;
      case 'ss_read':
        safeCall(() => siblingSearch.observeRead({
          cwd,
          turn: ev.turn ?? 1,
          path: ev.path,
          startLine: ev.start ?? 1,
          endLine: ev.end ?? 1,
        }));
        break;
      case 'ss_edit':
        safeCall(() => siblingSearch.observeEdit({ cwd, turn: ev.turn ?? 1, path: ev.path }));
        break;
      case 'ss_search':
        safeCall(() => siblingSearch.observeSearch({
          cwd,
          turn: ev.turn ?? 1,
          toolName: ev.tool,
          command: ev.cmd ?? '',
          outputText: ev.out ?? '',
        }));
        break;
      case 'dp_access':
        safeCall(() => discoveredPathRadar.observePathAccess({ cwd, pathVal: ev.path, isEdit: Boolean(ev.edit) }));
        break;
      case 'dp_search':
        safeCall(() => discoveredPathRadar.observeSearchOrListOutput({ cwd, outputText: ev.out ?? '' }));
        break;
      case 'dp_test':
        safeCall(() => discoveredPathRadar.observeTestCommand({ cwd, command: ev.cmd ?? '', passed: Boolean(ev.passed) }));
        break;
      case 'wsf':
        safeCall(() => workbenchSoftFailure.observeCommandResult({
          command: ev.cmd ?? '',
          exitCode: ev.exitCode ?? 0,
          isError: Boolean(ev.isError),
          outputText: ev.out ?? '',
          workbenchDir: null,
          turn: ev.turn ?? 1,
        }));
        break;
      default:
        break;
    }
  }

  function restoreState(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return;
    if (snapshot.guardKeysSeen && typeof snapshot.guardKeysSeen === 'object') {
      for (const [id, keys] of Object.entries(snapshot.guardKeysSeen)) {
        if (Array.isArray(keys)) guardKeysSeen.set(id, new Set(keys.slice(0, MAX_GUARD_NOTES)));
      }
    }
    if (snapshot.readDirectory && typeof snapshot.readDirectory === 'object') {
      for (const [path, intervals] of Object.entries(snapshot.readDirectory)) {
        if (Array.isArray(intervals)) readDirectory.set(path, intervals);
      }
    }
    for (const c of snapshot.passedCaseHistory ?? []) passedCaseHistory.add(c);
    for (const c of snapshot.reportedReuseClasses ?? []) reportedReuseClasses.add(c);
    for (const p of snapshot.allSessionEditedPaths ?? []) allSessionEditedPaths.add(p);
    for (const b of snapshot.packCoveredBanners ?? []) packCoveredBanners.add(b);
    for (const p of snapshot.editedFilesSinceLastVerify ?? []) editedFilesSinceLastVerify.add(p);
    if (Array.isArray(snapshot.failedVerifyAttempts)) failedVerifyAttempts.push(...snapshot.failedVerifyAttempts.slice(-6));
    if (Number.isInteger(snapshot.attemptCount)) attemptCount = snapshot.attemptCount;
    if (Number.isInteger(snapshot.tabuDeliveries)) tabuDeliveries = snapshot.tabuDeliveries;
    if (Number.isInteger(snapshot.lastTabuTurn)) lastTabuTurn = snapshot.lastTabuTurn;
    hasEditedFile = Boolean(snapshot.hasEditedFile);
    passedRepositoryTestSinceEdit = Boolean(snapshot.passedRepositoryTestSinceEdit);

    const r = snapshot.rothermel ?? {};
    for (const p of r.editedSinceCheck ?? []) rothermelEditedSinceCheck.add(p);
    for (const p of r.allEditedSources ?? []) rothermelAllEditedSources.add(p);
    for (const p of r.verifiedTests ?? []) rothermelVerifiedTests.add(p);
    for (const p of r.everVerifiedTests ?? []) rothermelEverVerifiedTests.add(p);
    for (const p of r.pendingModules ?? []) rothermelPendingModules.add(p);
    for (const d of r.unavailableDrivers ?? []) rothermelUnavailableDrivers.add(d);
    for (const s of r.unavailableSuites ?? []) rothermelUnavailableSuites.add(s);
    for (const t of r.searchHitTests ?? []) rothermelSearchHitTests.add(t);
    if (Number.isInteger(r.refusals)) rothermelRefusals = r.refusals;

    if (snapshot.deliveredHolds && typeof snapshot.deliveredHolds === 'object') {
      Object.assign(deliveredHolds, snapshot.deliveredHolds);
    }

    if (Array.isArray(snapshot.trackerEvents)) {
      for (const ev of snapshot.trackerEvents.slice(-MAX_TRACKER_EVENTS)) {
        trackerEvents.push(ev);
        replayTrackerEvent(ev);
      }
    }
    if (deliveredHolds.verificationIntegrity) safeCall(() => verificationIntegrity.markIntegrityFinishHoldDelivered());
    if (deliveredHolds.lateSpecRecall) safeCall(() => lateSpecRecall.markFinishHoldDelivered());
    if (deliveredHolds.preReview) {
      safeCall(() => siblingSearch.markFinishHoldDelivered());
      safeCall(() => discoveredPathRadar.markFinishHoldDelivered());
      safeCall(() => verificationIntegrity.markBreadthFinishHoldDelivered());
    }
  }

  if (initialState) restoreState(initialState);

  function toJSON() {
    const readDirObj = {};
    let count = 0;
    for (const [k, v] of readDirectory.entries()) {
      if (++count > MAX_READ_FILES) break;
      readDirObj[k] = v.slice(-MAX_TRACKER_EVENTS);
    }
    return {
      guardKeysSeen: Object.fromEntries([...guardKeysSeen.entries()].map(([k, v]) => [k, [...v]])),
      readDirectory: readDirObj,
      passedCaseHistory: trimArray([...passedCaseHistory], MAX_PASSED_CASES),
      reportedReuseClasses: [...reportedReuseClasses],
      allSessionEditedPaths: trimArray([...allSessionEditedPaths], MAX_EDITED_PATHS),
      packCoveredBanners: [...packCoveredBanners],
      editedFilesSinceLastVerify: trimArray([...editedFilesSinceLastVerify], MAX_EDITED_PATHS),
      failedVerifyAttempts: failedVerifyAttempts.slice(-6),
      attemptCount,
      tabuDeliveries,
      lastTabuTurn,
      hasEditedFile,
      passedRepositoryTestSinceEdit,
      rothermel: {
        editedSinceCheck: trimArray([...rothermelEditedSinceCheck], MAX_EDITED_PATHS),
        allEditedSources: trimArray([...rothermelAllEditedSources], MAX_EDITED_PATHS),
        verifiedTests: trimArray([...rothermelVerifiedTests], MAX_EDITED_PATHS),
        everVerifiedTests: trimArray([...rothermelEverVerifiedTests], MAX_EDITED_PATHS),
        pendingModules: trimArray([...rothermelPendingModules], MAX_EDITED_PATHS),
        unavailableDrivers: [...rothermelUnavailableDrivers],
        unavailableSuites: [...rothermelUnavailableSuites],
        searchHitTests: trimArray([...rothermelSearchHitTests], MAX_SEARCH_TESTS),
        refusals: rothermelRefusals,
      },
      deliveredHolds: { ...deliveredHolds },
      trackerEvents: trackerEvents.slice(-MAX_TRACKER_EVENTS),
    };
  }

  function setModel(nextModel) {
    if (nextModel) currentModel = nextModel;
  }

  function setSpecPath(nextSpecPath) {
    if (typeof nextSpecPath === 'string' && nextSpecPath.trim()) currentSpecPath = nextSpecPath;
  }

  function setDisabledRules(nextDisabled) {
    if (Array.isArray(nextDisabled)) currentDisabledRules = [...nextDisabled];
  }

  function onCompaction() {
    safeCall(() => lateSpecRecall.onCompaction());
    pushTrackerEvent({ k: 'lsr_compact' });
  }

  function recordRothermelEdit(rel) {
    rothermelEditedSinceCheck.add(rel);
    rothermelAllEditedSources.add(rel);
    rothermelVerifiedTests.clear();
    for (const file of rothermelEverVerifiedTests) rothermelPendingModules.add(file);
  }

  function onToolResult({
    role,
    mode = 'active',
    turn = 1,
    seq = 1,
    tool,
    path = null,
    command = null,
    input = {},
    rawText = '',
    isError = false,
    exitCode = null,
    timedOut = false,
    cancelled = false,
    prevEditContent = null,
    observations = {},
    packActions = [],
  } = {}) {
    if (role !== 'build' || mode !== 'active' || !capabilities.tell) {
      return { notes: [] };
    }
    const notes = [];
    const relPath = normalizeRelPath(cwd, path);
    const inCheckout = Boolean(relPath);
    const succeeded = !cancelled && !timedOut && !isError;
    const isShell = tool === 'bash';
    const shellCmd = isShell && typeof command === 'string' ? command.trim() : null;
    const tail = shellCmd ? safeCall(() => passingTailAfterEdit(shellCmd, cwd), null) : null;
    const directEdit = succeeded && (tool === 'edit' || tool === 'write') && inCheckout;
    const shellPassed = succeeded && Boolean(shellCmd) && exitCode === 0;
    const testRuns = Array.isArray(observations?.test_runs) ? observations.test_runs : [];
    const observedTestFailure = testRuns.some((tr) => tr?.passed === false);
    const ranZeroTests = shellPassed && safeCall(() => reportsZeroTests(rawText), false);
    const verified = shellPassed && !observedTestFailure && !ranZeroTests;

    // 1. Stateful tracker observations
    if (!cancelled && !timedOut && (guardOn('verification-integrity') || guardOn('repetitive-new-test-breadth'))) {
      const viEv = { k: 'vi', tool, path: relPath, cmd: shellCmd ?? '', passed: verified, emptyJvm: false };
      replayTrackerEvent(viEv);
      pushTrackerEvent(viEv);
    }

    if (!cancelled && !timedOut && testRuns.length > 0 && guardOn('contradictory-evidence-ledger')) {
      const ceEv = {
        k: 'ce',
        runs: testRuns.map((tr) => ({ command: tr.command, passed: tr.passed, failed_cases: tr.failed_cases?.slice(0, 10) })),
        turn,
        seq,
        rev: evidenceRevision(observations?.git),
        excerpt: String(rawText).slice(0, 400),
      };
      replayTrackerEvent(ceEv);
      pushTrackerEvent(ceEv);
    }

    if (succeeded) {
      const lsrEv = {
        k: 'lsr',
        turn,
        tool,
        path: relPath,
        cmd: shellPassed && !observedTestFailure ? shellCmd : null,
        directEdit,
        shellEdited: tail !== null,
      };
      replayTrackerEvent(lsrEv);
      pushTrackerEvent(lsrEv);

      if (directEdit && relPath) {
        const ssEv = { k: 'ss_edit', turn, path: relPath };
        replayTrackerEvent(ssEv);
        pushTrackerEvent(ssEv);
        const dpEv = { k: 'dp_access', path: relPath, edit: true };
        replayTrackerEvent(dpEv);
        pushTrackerEvent(dpEv);
        recordRothermelEdit(relPath);
      } else if (tool === 'read' && inCheckout) {
        const dpEv = { k: 'dp_access', path: relPath, edit: false };
        replayTrackerEvent(dpEv);
        pushTrackerEvent(dpEv);
      }

      if (isShell && shellCmd) {
        const bashPaths = safeCall(() => extractBashWrittenProductionPaths(cwd, shellCmd), []);
        for (const bp of bashPaths) {
          const ssEv = { k: 'ss_edit', turn, path: bp };
          replayTrackerEvent(ssEv);
          pushTrackerEvent(ssEv);
          const dpEv = { k: 'dp_access', path: bp, edit: true };
          replayTrackerEvent(dpEv);
          pushTrackerEvent(dpEv);
          allSessionEditedPaths.add(bp);
          recordRothermelEdit(bp);
        }
      }
    }

    if (!cancelled && !timedOut && isShell && shellCmd) {
      if (exitCode !== null && guardOn('workbench-soft-failure-guard')) {
        const wsfEv = {
          k: 'wsf',
          cmd: shellCmd,
          exitCode,
          isError,
          out: String(rawText).slice(0, 2000),
          turn,
        };
        replayTrackerEvent(wsfEv);
        pushTrackerEvent(wsfEv);
      }
      if (guardOn('discovered-path-radar')) {
        const dpTest = { k: 'dp_test', cmd: shellCmd, passed: verified };
        replayTrackerEvent(dpTest);
        pushTrackerEvent(dpTest);
      }
    }

    if (tail !== null || directEdit) {
      hasEditedFile = true;
      passedRepositoryTestSinceEdit = false;
      if (directEdit && relPath) allSessionEditedPaths.add(relPath);
    }

    // 2. Rothermel verification scope tracking
    if ((isShell || tool === 'read') && rawText) {
      const svc = safeCall(() => detectUnavailableTestServices(tail ?? shellCmd ?? relPath ?? '', rawText, cwd), null);
      if (svc) {
        for (const drv of svc.drivers ?? []) rothermelUnavailableDrivers.add(drv);
        for (const st of svc.suites ?? []) rothermelUnavailableSuites.add(st);
      }
    }
    const verifiedCommand = verified && (tail ?? shellCmd);
    if (verifiedCommand) {
      const scope = safeCall(() => classifyModuleVerificationScope(verifiedCommand, cwd), null);
      if (scope && (scope.isFullSuite || scope.unfilteredTestPaths?.length || scope.directories?.length)) {
        rothermelEditedSinceCheck.clear();
        for (const t of scope.fullSuites ?? []) {
          if (t === 'pytest' || t === 'unittest') rothermelVerifiedTests.add('__PYTHON_FULL__');
          else if (!['go', 'cargo', 'mix'].includes(t)) rothermelVerifiedTests.add('__FULL__');
        }
        for (const dir of scope.directories ?? []) rothermelVerifiedTests.add(dir);
        for (const file of scope.unfilteredTestPaths ?? []) {
          rothermelVerifiedTests.add(file);
          rothermelEverVerifiedTests.add(file);
          rothermelPendingModules.delete(file);
        }
        if (scope.isFullSuite) rothermelPendingModules.clear();
        passedRepositoryTestSinceEdit = true;
      }
    }

    // 3. Read, edit, and write guards
    if (succeeded && inCheckout) {
      if (tool === 'read') {
        const startLine = Number.isInteger(input?.offset) && input.offset >= 1 ? input.offset : 1;
        const returnedLines = safeCall(() => recordDeliveredRead(readDirectory, storedReads, {
          cwd,
          path: relPath,
          startLine,
          limit: input?.limit,
          rawText,
        }), 0);
        if (returnedLines > 0) {
          const ssRead = { k: 'ss_read', turn, path: relPath, start: startLine, end: startLine + returnedLines - 1 };
          replayTrackerEvent(ssRead);
          pushTrackerEvent(ssRead);
          if (guardOn('rothermel-verify') && rothermelSearchHitTests.size < MAX_SEARCH_TESTS) {
            for (const tp of safeCall(() => extractSearchTestHitPaths(cwd, relPath), [])) {
              rothermelSearchHitTests.add(tp);
            }
          }
        }
        if (rawText) {
          addGuardNote(notes, 'diff3-conflict', () => buildStage1ConflictNote(cwd, relPath, rawText));
        }
      } else if (tool === 'write') {
        readDirectory.delete(relPath);
        const written = safeCall(() => readBoundedCheckoutText(cwd, relPath), null);
        if (written != null) safeCall(() => recordWrittenText(readDirectory, relPath, written, [input?.content]));
      }

      if ((tool === 'edit' || tool === 'write') && prevEditContent != null) {
        const nextText = safeCall(() => readBoundedCheckoutText(cwd, relPath), null);
        if (nextText != null) {
          if (tool === 'edit') {
            safeCall(() => adjustReadWindowsAfterEdit(readDirectory, relPath, prevEditContent, nextText));
            safeCall(() => recordWrittenText(readDirectory, relPath, nextText,
              [input, ...(Array.isArray(input?.edits) ? input.edits : [])].map((e) => e?.newText ?? e?.new_string)));
            addGuardNote(notes, 'unread-coherence', () => buildUnreadCoherenceNote(relPath, prevEditContent, nextText, readDirectory));
          }
          for (const [id, build] of UNIVERSAL_EDIT_GUARDS) {
            if (tool === 'write' && NOT_AFTER_WRITE.has(id)) continue;
            addGuardNote(notes, id, () => build(cwd, relPath, prevEditContent, nextText));
          }
        }
      }

      if (tool === 'edit' || tool === 'write') {
        addGuardNote(notes, 'codegen-provenance', () => {
          const hit = resolveCodegenProvenance(cwd, relPath, prevEditContent ?? null);
          if (!hit?.bannerOnly) return hit;
          if (packCoveredBanners.has(hit.key)) return null;
          const saidByPack = Array.isArray(packActions) && packActions.some((action) =>
            action?.action_type === 'tell' &&
            action?.pack_layer === 'stack' &&
            GENERATED_EDIT_RULE_PACKS.get(action.rule_id) === action.pack_id);
          if (!saidByPack) return hit;
          packCoveredBanners.add(hit.key);
          return null;
        });
      }
    }

    // 4. Stuck-repair tabu ledger (+ Charnov clean-worktree projection)
    if (!cancelled && !timedOut && guardOn('stuck-repair-tabu-ledger')) {
      if ((tool === 'edit' || tool === 'write') && !isError && inCheckout) {
        editedFilesSinceLastVerify.add(relPath);
      }
      if (isShell) {
        const failedRuns = testRuns.filter((tr) => tr?.passed === false);
        const inlineVerifyFailure = failedRuns.length === 0 && isError && RE_VERIFY_CMD.test(shellCmd ?? '') && RE_VERIFY_ERR.test(rawText);
        if (editedFilesSinceLastVerify.size && (failedRuns.length > 0 || inlineVerifyFailure)) {
          const labels = [...new Set(failedRuns.flatMap((tr) => tr.failed_cases ?? []).map(testCaseName).filter(Boolean))];
          const regressed = labels.filter((label) => passedCaseHistory.has(label));
          const err = firstErrorLine(rawText);
          const sig = labels.length ? JSON.stringify(labels) : err || failedRuns[0]?.command || shellCmd;
          const repeated = Boolean(sig && failedVerifyAttempts.some((a) => a.sig === sig));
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
              ? safeCall(() => buildCharnovOscillationSnapshot(cwd), '')
              : '';
            notes.push([
              'Stuck-repair tabu ledger (do not repeat falsified attempts or re-break passing checks):',
              ...rows,
              ...(charnovBlock ? [charnovBlock] : []),
              'Stop patching incrementally around your previous hypothesis. Re-read the relevant specification clauses directly, check what invariant all failing and previously passing tests must satisfy together, and try a genuinely different fix.',
            ].join('\n'));
          }
        }
        if (testRuns.length > 0 || inlineVerifyFailure) editedFilesSinceLastVerify.clear();
      }
    }

    // 5. Shell test-result, error, and timeout guards
    if (isShell && !cancelled && !timedOut) {
      const ranTests = (passed) => testRuns.some((tr) => tr?.passed === passed &&
        safeCall(() => analyzeVerificationCommand(tr.command, { cwd }), null)?.testRunSegments?.some(
          (run) => run.kind === 'test_run' && !run.isMixCompile && !['lint', 'typecheck'].includes(run.scriptName),
        ));

      if (isError && rawText) {
        addGuardNote(notes, 'esm-linker-facts', () => buildEsmLinkerFactsNote(cwd, rawText));
        addGuardNote(notes, 'ochiai-failing-test-triage', () => ranTests(false) &&
          buildOchiaiFailingTestNote({ cwd, rawText, passedCaseHistory }));
      } else if (!isError && shellCmd) {
        addGuardNote(notes, 'nonvacuous-test-guard', () => buildNonVacuousTestNote(shellCmd, rawText));
        if (hasEditedFile) {
          addGuardNote(notes, 'cross-clause-reuse-check', () => {
            if (!ranTests(true)) return null;
            const note = buildCrossClauseReuseNote({
              cwd,
              editedSources: [...allSessionEditedPaths],
              reported: reportedReuseClasses,
              workbenchDir: null,
            });
            for (const name of note?.classes ?? []) reportedReuseClasses.add(name);
            return note;
          });
          addGuardNote(notes, 'caller-frame-mutation-guard', () => ranTests(true) &&
            buildUnverifiedCallerReferenceTestNote({
              cwd,
              editedSources: [...allSessionEditedPaths],
              workbenchDir: null,
            }));
          addGuardNote(notes, 'late-spec-recall', () => ranTests(true) &&
            lateSpecRecall.evaluatePostGreen({ cwd, turn }));
        }
        if (guardOn('repetitive-new-test-breadth')) {
          const breadthNote = safeCall(() => verificationIntegrity.maybeBuildRepetitiveNewTestNote({
            cwd,
            editedPaths: [...allSessionEditedPaths],
          }), null);
          if (breadthNote) notes.push(breadthNote);
        }
        if (guardOn('discovered-path-radar')) {
          const radarNote = safeCall(() => discoveredPathRadar.maybeBuildMidBuildRadarNote(
            discoveredPathRadar.evaluate({ cwd, editedPaths: [...allSessionEditedPaths] }),
          ), null);
          if (radarNote) notes.push(radarNote);
        }
      }

      for (const tr of testRuns) {
        for (const c of tr?.passed_cases ?? []) {
          const key = testCaseName(c);
          if (key && passedCaseHistory.size < MAX_PASSED_CASES) passedCaseHistory.add(key);
        }
      }
    }

    if (isShell && timedOut && !cancelled) {
      addGuardNote(notes, 'timeout-liveness-triage', () =>
        buildTimeoutLivenessNote({ cwd, command: shellCmd ?? '', rawText }));
    }

    // 6. Search / find fallback & discovery tracking
    if (!cancelled && !timedOut && (tool === 'find' || tool === 'grep' || isShell)) {
      if (!isError && rawText && (!isShell || RE_SEARCH_OR_LIST_SHELL_CMD.test(shellCmd ?? ''))) {
        // Persist search coordinates only. Native search responses can contain private source.
        const snippet = searchCoordinates(cwd, String(rawText).slice(0, 4000));
        if (tool === 'grep' || isShell) {
          const ssSearch = { k: 'ss_search', turn, tool, cmd: shellCmd ?? '', out: snippet };
          replayTrackerEvent(ssSearch);
          pushTrackerEvent(ssSearch);
        }
        if (guardOn('discovered-path-radar')) {
          const dpSearch = { k: 'dp_search', out: snippet };
          replayTrackerEvent(dpSearch);
          pushTrackerEvent(dpSearch);
        }
        if (guardOn('rothermel-verify') && rothermelSearchHitTests.size < MAX_SEARCH_TESTS &&
            (tool === 'find' || tool === 'grep' || RE_SEARCH_OR_LIST_SHELL_CMD.test(shellCmd ?? ''))) {
          for (const tp of safeCall(() => extractSearchTestHitPaths(cwd, rawText), [])) {
            rothermelSearchHitTests.add(tp);
            if (rothermelSearchHitTests.size >= MAX_SEARCH_TESTS) break;
          }
        }
      }
      if (tool === 'grep' || isShell) {
        const zeroQuery = safeCall(() => extractZeroHitSearchQuery({
          toolName: tool,
          inputObj: input ?? {},
          command: shellCmd ?? '',
          exitCode,
          rawText,
          isError,
        }), null);
        if (zeroQuery) {
          addGuardNote(notes, 'zero-hit-search-fallback', () => buildZeroHitSearchFallbackNote(cwd, zeroQuery));
        }
      }
    }

    return { notes };
  }

  // A pack refusal takes precedence. Reserve the review pass before evaluating the pack,
  // but consume the guard only when the adapter actually delivers its hold.
  function peekFinishHold({
    role,
    mode = 'active',
    turn = 1,
    git = null,
    baseRef = 'HEAD',
  } = {}) {
    if (role !== 'build' || mode !== 'active' || !capabilities.refuse_finish) {
      return null;
    }

    // 1. Rothermel affected-test verification gate (1-shot per build)
    if (guardOn('rothermel-verify') && !deliveredHolds.rothermel && rothermelRefusals < 1 && rothermelAllEditedSources.size > 0) {
      const gateEval = safeCall(() => explainRothermelVerifyGate({
        cwd,
        editedSinceCheck: rothermelEditedSinceCheck,
        lastCheckedContent: new Map(),
        allEditedSources: rothermelAllEditedSources,
        verifiedTestFiles: rothermelVerifiedTests,
        previouslyPassedTestFiles: rothermelEverVerifiedTests,
        unfilteredPassedTestFiles: rothermelPendingModules,
        narrowedModules: new Set(),
        priorHoldContent: new Map(),
        unavailableDrivers: rothermelUnavailableDrivers,
        unavailableSuites: rothermelUnavailableSuites,
        searchHitPaths: rothermelSearchHitTests,
      }), null);
      if (gateEval?.reason) {
        return { ruleIds: ['rothermel-verify'], reason: gateEval.reason, deliver() {
          rothermelRefusals += 1;
          deliveredHolds.rothermel = true;
        } };
      }
    }

    // 2. Late spec recall hold (long/compacted build without re-reading attached spec)
    const closeoutSpecRuleId = guardOn('late-spec-recall')
      ? 'late-spec-recall'
      : guardOn('sprinter-closeout-spec-recall') && turn >= 18
        ? 'sprinter-closeout-spec-recall'
        : null;
    if (closeoutSpecRuleId && !deliveredHolds.lateSpecRecall) {
      const reason = safeCall(() => lateSpecRecall.evaluateFinishHold({ cwd, turn }), null);
      if (reason) {
        return { ruleIds: [closeoutSpecRuleId], reason, deliver() {
          deliveredHolds.lateSpecRecall = true;
          safeCall(() => lateSpecRecall.markFinishHoldDelivered());
        } };
      }
    }

    // 3. Verification integrity hold (dependency stubs / path shims)
    let viSnapshot = null;
    if (guardOn('verification-integrity') || guardOn('repetitive-new-test-breadth')) {
      viSnapshot = safeCall(() => verificationIntegrity.evaluate({
        cwd,
        editedPaths: [...allSessionEditedPaths],
        changedFiles: git?.changed_files ?? [],
      }), null);
      if (guardOn('verification-integrity') && !deliveredHolds.verificationIntegrity && viSnapshot) {
        const reason = safeCall(() => verificationIntegrity.peekIntegrityFinishHold(viSnapshot), null);
        if (reason) {
          return { ruleIds: ['verification-integrity'], reason, deliver() {
            deliveredHolds.verificationIntegrity = true;
            safeCall(() => verificationIntegrity.markIntegrityFinishHoldDelivered());
          } };
        }
      }
    }

    // 4. Contradictory evidence ledger hold
    if (guardOn('contradictory-evidence-ledger') && !deliveredHolds.contradictoryEvidence) {
      const ceSnap = safeCall(() => contradictoryEvidence.evaluate({
        cwd,
        baseRef,
        currentRevision: evidenceRevision(git),
        reconciledTestFiles: [],
        retiredChecks: [],
      }), null);
      const reason = ceSnap ? safeCall(() => contradictoryEvidence.evaluateFinishHold(ceSnap, { preview: true }), null) : null;
      if (reason) {
        return { ruleIds: ['contradictory-evidence-ledger'], reason, deliver() {
          deliveredHolds.contradictoryEvidence = true;
        } };
      }
    }

    // 5. Workbench soft-failure hold
    if (guardOn('workbench-soft-failure-guard') && !deliveredHolds.workbenchSoftFailure) {
      const reason = safeCall(() => workbenchSoftFailure.peekFinishHold(), null);
      if (reason) {
        return { ruleIds: ['workbench-soft-failure-guard'], reason, deliver() {
          deliveredHolds.workbenchSoftFailure = true;
        } };
      }
    }

    // 6. Expected output format validity hold
    if (guardOn('expected-output-format-validity') && !deliveredHolds.expectedOutputFormat && hasEditedFile) {
      const eofSnap = safeCall(() => analyzeExpectedOutputFormat({ cwd, baseRef }), null);
      const hold = eofSnap ? safeCall(() => expectedOutputFormat.peekFinishHold(eofSnap, {
        hasPassingTestSinceLastEdit: passedRepositoryTestSinceEdit,
      }), null) : null;
      if (hold?.reason) {
        return { ruleIds: ['expected-output-format-validity'], reason: hold.reason, deliver() {
          deliveredHolds.expectedOutputFormat = true;
        } };
      }
    }

    // 7. Consolidated pre-review hold (sibling search + discovered path radar + repetitive test breadth)
    if (!deliveredHolds.preReview) {
      const parts = [];
      let ssSnap = null;
      if (guardOn('sibling-search-tracker')) {
        ssSnap = safeCall(() => siblingSearch.evaluate({
          cwd,
          editedPaths: [...allSessionEditedPaths],
          changedFiles: git?.changed_files ?? [],
          ruledOut: [],
        }), null);
        const reason = ssSnap ? safeCall(() => siblingSearch.peekFinishHold(ssSnap), null) : null;
        if (reason) parts.push({ id: 'sibling-search-tracker', text: reason });
      }
      if (guardOn('discovered-path-radar')) {
        const dpSnap = safeCall(() => discoveredPathRadar.evaluate({
          cwd,
          editedPaths: [
            ...allSessionEditedPaths,
            ...(git?.changed_files ?? []),
            ...(git?.untracked_files ?? []),
          ],
          ruledOutPaths: [],
        }), null);
        if (dpSnap) {
          const ssFiles = new Set(
            (ssSnap?.unresolvedClusters ?? []).flatMap((c) => c.unaddressedSiblings.map((s) => s.path)),
          );
          const hasDistinct = (dpSnap.unverifiedTargets ?? []).some((t) =>
            (t.files ?? []).some((f) => !ssFiles.has(f)),
          );
          if (hasDistinct || parts.length === 0) {
            const reason = safeCall(() => discoveredPathRadar.peekFinishHold(dpSnap), null);
            if (reason) parts.push({ id: 'discovered-path-radar', text: reason });
          }
        }
      }
      if (guardOn('repetitive-new-test-breadth') && viSnapshot) {
        const reason = safeCall(() => verificationIntegrity.peekBreadthFinishHold(viSnapshot), null);
        if (reason) parts.push({ id: 'repetitive-new-test-breadth', text: reason });
      }
      if (parts.length > 0) {
        return {
          deliver() {
            deliveredHolds.preReview = true;
            safeCall(() => siblingSearch.markFinishHoldDelivered());
            safeCall(() => discoveredPathRadar.markFinishHoldDelivered());
            safeCall(() => verificationIntegrity.markBreadthFinishHoldDelivered());
          },
          ruleIds: parts.map((p) => p.id),
          reason: parts.map((p) => p.text).join('\n\n'),
        };
      }
    }

    return null;
  }

  function onFinishAttempt(options) {
    const hold = peekFinishHold(options);
    if (!hold) return null;
    hold.deliver();
    return { ruleIds: hold.ruleIds, reason: hold.reason };
  }

  return {
    onToolResult,
    peekFinishHold,
    onFinishAttempt,
    onCompaction,
    setModel,
    setSpecPath,
    setDisabledRules,
    toJSON,
  };
}
