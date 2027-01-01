import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import {
  analyzeBoundaryPurityAndStdoutContract,
  analyzeExceptionScopeAndCachedDelegate,
  createPiAdapter,
  createPiHookController,
  createSiblingSearchTracker,
  formatBoundaryPurityAuditBlock,
  formatExceptionAndCachedDelegateAuditBlock,
  formatSiblingSearchAuditBlock,
  runIsolatedReview,
} from '../src/adapters/pi/index.mjs';
import { hasOnlyVacuousEffectiveBlockers, isVacuousBlockingFinding } from '../src/adapters/pi/isolated-review.mjs';
import { piStudyOptions } from '../src/adapters/pi/study.mjs';
import { isGuardEnabled } from '../src/config/builtin-guards.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { createTrustStore, discoverPacks, enginePackOptions, resolvePacks } from '../src/packs/index.mjs';

function makeRepo(t, files = {}) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'mod-p010-w8-')));
  const cwd = join(root, 'repo');
  const scratchDir = join(root, 'scratch');
  const stateDir = join(root, 'state');
  mkdirSync(cwd, { recursive: true });
  mkdirSync(scratchDir, { recursive: true });
  mkdirSync(stateDir, { recursive: true });
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const write = (rel, text) => {
    const abs = join(cwd, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, text, 'utf8');
  };
  for (const [rel, text] of Object.entries(files)) write(rel, text);

  execFileSync('git', ['init', '-q'], { cwd });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd });
  execFileSync('git', ['add', '-A'], { cwd });
  execFileSync('git', ['commit', '-qm', 'init'], { cwd });

  return { root, cwd, scratchDir, stateDir, write };
}

function buildController(
  cwd,
  scratchDir,
  stateDir,
  {
    model = 'deepseek/deepseek-flash',
    role = 'build',
    disabledRules = [],
    reviewRunner = null,
    specText = '',
    withStudy = false,
    reviewDepth = 0,
  } = {},
) {
  const registry = createDefaultRegistry();
  const trustStore = createTrustStore({ stateDir });
  const study = withStudy
    ? piStudyOptions({ stateDir, cwd, env: { PI_MODULATOR_AB_STAGE: 'build' } })
    : null;
  study?.activated();
  const adapter = createPiAdapter({
    cwd,
    scratchDir,
    registry,
    allowReviewCalls: true,
    reviewRunner: reviewRunner ?? (async () => ({ verdict: 'pass', findings: [] })),
  });
  const discovered = discoverPacks({ repoPath: cwd, stacks: [], detectStacks: false, registry });
  const resolved = resolvePacks(discovered.packs, {
    registry,
    capabilities: adapter.getCapabilities(),
    trustStore,
    repoPath: cwd,
    model,
    sessionId: 'post-010-w8-test',
    disabledRules,
  });
  const engine = createEngine({
    ...enginePackOptions(discovered, resolved),
    ...(study?.engine ?? {}),
    registry,
    capabilities: adapter.getCapabilities(),
  });
  const controller = createPiHookController({
    adapter,
    engine,
    cwd,
    scratchDir,
    role,
    mode: 'active',
    disabledRules,
    reviewDepth,
    getSpecText: () => specText,
    ...(study?.hooks ?? {}),
  });
  return { controller, adapter, engine };
}

test('Wave 8 Promotion 1 (boundary-purity-audit, PR #999): enabled on both profiles, catches CLI stdout child-manifest gaps and post-F0 lazy-import cold-purity regressions, rejects sliced stdout tests, and caps deliveries cleanly', async (t) => {
  assert.equal(isGuardEnabled('boundary-purity-audit', { model: 'deepseek/deepseek-flash' }), true);
  assert.equal(isGuardEnabled('boundary-purity-audit', { model: 'meta/muse-ember-1.1' }), true);

  const { root, cwd, scratchDir, stateDir, write } = makeRepo(t, {
    'bin/cli.mjs': 'import { buildGraph } from "../src/graph.mjs";\nconsole.log(JSON.stringify(buildGraph()));\n',
    'src/graph.mjs': 'export function buildGraph() { return { nodes: [] }; }\n',
    'src/scope.py': 'def enter_scope():\n    return True\n',
  });

  // Out-of-checkout symlink must be ignored safely
  const outside = join(root, 'outside.mjs');
  writeFileSync(outside, 'function evalChildManifest() { return import("./x.mjs"); }\n', 'utf8');
  symlinkSync(outside, join(cwd, 'src/escaped.mjs'));
  assert.equal(analyzeBoundaryPurityAndStdoutContract({ cwd }).triggered, false);
  rmSync(join(cwd, 'src/escaped.mjs'));

  // 1. Sub-check A: CLI structured stdout + child manifest evaluation without clean-subprocess raw stdout parse
  write(
    'src/graph.mjs',
    [
      'export async function loadChildManifest(childDir) {',
      '  return await import(childDir + "/manifest.mjs");',
      '}',
      'export function buildGraph() { return { nodes: [] }; }',
    ].join('\n'),
  );
  // Sliced stdout test (`stdout.slice(stdout.indexOf('{'))`) MUST NOT satisfy Sub-check A!
  write(
    'test/cli.test.mjs',
    [
      'import assert from "node:assert/strict";',
      'import { execFileSync } from "node:child_process";',
      'import test from "node:test";',
      'test("cli json", () => {',
      '  const stdout = execFileSync("node", ["bin/cli.mjs"], { encoding: "utf8" });',
      '  const parsed = JSON.parse(stdout.slice(stdout.indexOf("{")));',
      '  assert.deepEqual(parsed.nodes, []);',
      '});',
    ].join('\n'),
  );
  const subAFlagged = analyzeBoundaryPurityAndStdoutContract({ cwd });
  assert.equal(subAFlagged.triggered, true);
  assert.deepEqual(subAFlagged.triggers, ['cli_structured_stdout_subprocess_gap']);

  // Direct whole-stdout parse (`JSON.parse(stdout)`) clears Sub-check A!
  write(
    'test/cli.test.mjs',
    [
      'import assert from "node:assert/strict";',
      'import { execFileSync } from "node:child_process";',
      'import test from "node:test";',
      'test("cli json whole stdout", () => {',
      '  const stdout = execFileSync("node", ["bin/cli.mjs"], { encoding: "utf8" });',
      '  const parsed = JSON.parse(stdout);',
      '  assert.deepEqual(parsed.nodes, []);',
      '});',
    ].join('\n'),
  );
  assert.equal(analyzeBoundaryPurityAndStdoutContract({ cwd }).triggered, false);

  // 2. Post-F0 repair delta lazy import (`reviewRound > 0`) with staged external spec purity contract
  let reviewCalls = 0;
  const { controller } = buildController(cwd, scratchDir, stateDir, {
    model: 'openrouter-meta/meta/muse-ember-1.1',
    specText: '# Runtime Policy\n\nEntering or explaining a policy scope must preserve `sys.modules` module-set purity.\n',
    disabledRules: [
      'sprinter-closeout-spec-recall',
      'reconstructed-verification-evidence',
      'rothermel-verify',
    ],
    reviewRunner: async () => {
      reviewCalls += 1;
      if (reviewCalls === 1) {
        return {
          verdict: 'needs-fix',
          findings: [{ id: 'F1', severity: 'blocking', path: 'src/scope.py', line: 1, summary: 'Track context depth.' }],
        };
      }
      return { verdict: 'pass', findings: [] };
    },
  });

  await controller.onSessionStart({}, { cwd });
  // F0 has NO lazy import in `src/scope.py`
  const e0 = { toolName: 'edit', toolCallId: 'e0', input: { path: 'src/scope.py' } };
  await controller.onToolCall(e0);
  write('src/scope.py', 'def enter_scope():\n    return {"depth": 1}\n');
  await controller.onToolResult({ ...e0, isError: false, content: [{ type: 'text', text: 'ok' }] });

  const f0Finish = await controller.onFinishAttempt({ summary: 'Initial scope entry' }, { cwd });
  assert.equal(f0Finish.accepted, false);
  assert.equal(reviewCalls, 1);
  assert.equal(controller.getState().boundaryPurity.hasPreReviewSnapshot, true);

  // During repair (`reviewRound === 1`), builder introduces a function-local lazy import!
  const e1 = { toolName: 'edit', toolCallId: 'e1', input: { path: 'src/scope.py' } };
  await controller.onToolCall(e1);
  write('src/scope.py', 'def enter_scope():\n    import platform\n    return {"depth": 1, "arch": platform.machine()}\n');
  await controller.onToolResult({ ...e1, isError: false, content: [{ type: 'text', text: 'ok' }] });

  const greenRepair = { toolName: 'bash', toolCallId: 'b-rep', input: { command: 'node --test test/cli.test.mjs' } };
  await controller.onToolCall(greenRepair);
  const resGreen = await controller.onToolResult({
    ...greenRepair,
    isError: false,
    exitCode: 0,
    content: [{ type: 'text', text: '✔ cli json whole stdout (2ms)\nℹ tests 1\nℹ pass 1\nℹ fail 0\n' }],
  });
  const noteText = (resGreen?.content ?? []).map((c) => c.text).join('\n');
  assert.match(noteText, /\[boundary-purity-audit\]/);
  assert.match(noteText, /lazy_import_or_process_state_purity_gap/);

  // Reviewer audit block caps at 2 deliveries
  const rev1 = controller.evaluateBoundaryPurity();
  const rev2 = controller.evaluateBoundaryPurity();
  const rev3 = controller.evaluateBoundaryPurity();
  assert.ok(formatBoundaryPurityAuditBlock(rev1).includes('lazy_import_or_process_state_purity_gap'));
  assert.ok(formatBoundaryPurityAuditBlock(rev2).includes('lazy_import_or_process_state_purity_gap'));
  assert.equal(formatBoundaryPurityAuditBlock(rev3), '');
});

test('Wave 8 Promotion 2 (exception-and-cached-delegate-audit, PR #1000): catches explain early stubs, live enforcement mapping-option omissions, and cached-delegate hierarchical transform gaps, and clears on discriminating tests', (t) => {
  assert.equal(isGuardEnabled('exception-and-cached-delegate-audit', { model: 'deepseek/deepseek-flash' }), true);
  assert.equal(isGuardEnabled('exception-and-cached-delegate-audit', { model: 'meta/muse-ember-1.1' }), true);

  // 1. Mode A1 (`early_stub_return`): explainPlan returns hardcoded false/0/[] on maxBytes guard
  const stubRepo = makeRepo(t, {
    'src/compiler.ts': 'export function explainPlan(src: string) { return { hasStyles: true, ruleCount: 1, rules: ["a"] }; }\n',
  });
  stubRepo.write(
    'src/compiler.ts',
    [
      'export function explainPlan(src: string, maxBytes = 100) {',
      '  if (src.length > maxBytes) {',
      '    return { violations: ["MAX_BYTES_EXCEEDED"], hasStyles: false, ruleCount: 0, rules: [] };',
      '  }',
      '  return { violations: [], hasStyles: src.includes("<style>"), ruleCount: 1, rules: ["a"] };',
      '}',
    ].join('\n'),
  );
  const a1Flagged = analyzeExceptionScopeAndCachedDelegate({ cwd: stubRepo.cwd });
  assert.equal(a1Flagged.triggered, true);
  assert.deepEqual(a1Flagged.triggers, ['explain_early_stub_and_enforcement_option_parity']);
  assert.match(formatExceptionAndCachedDelegateAuditBlock(a1Flagged), /Counter-derivation rule:/);

  stubRepo.write(
    'test/explain.test.ts',
    [
      'import assert from "node:assert/strict";',
      'function testOverBudgetPreservesStyles() {',
      '  const plan = explainPlan("<style>.a{}</style>", 5);',
      '  assert.equal(plan.violations.length, 1);',
      '  assert.equal(plan.hasStyles, true);',
      '}',
    ].join('\n'),
  );
  assert.equal(analyzeExceptionScopeAndCachedDelegate({ cwd: stubRepo.cwd }).triggered, false);

  // 2. Mode A2 (`enforcement_option_parity`): `schema_translate_map` read in `policies.py` but omitted from `engine/executor.py`
  const parityRepo = makeRepo(t, {
    'lib/policies.py': 'def explain_query(stmt, opts): return stmt\n',
    'lib/engine/executor.py': 'def execute(stmt, opts): return stmt\n',
  });
  parityRepo.write(
    'lib/policies.py',
    'def explain_query(stmt, opts):\n    m = opts.get("schema_translate_map")\n    return apply_map(stmt, m)\n',
  );
  parityRepo.write(
    'lib/engine/executor.py',
    'def execute(stmt, opts):\n    check_policy(str(stmt))\n    return run_raw(stmt)\n',
  );
  const a2Flagged = analyzeExceptionScopeAndCachedDelegate({ cwd: parityRepo.cwd });
  assert.equal(a2Flagged.triggered, true);
  assert.equal(a2Flagged.findings[0].mode, 'enforcement_option_parity');

  parityRepo.write(
    'test/test_translate_enforcement.py',
    [
      'import pytest',
      'def test_live_denial_with_translate_map():',
      '    with pytest.raises(PolicyError):',
      '        connection.execute(stmt, {"schema_translate_map": {"app": "restricted"}})',
    ].join('\n'),
  );
  assert.equal(analyzeExceptionScopeAndCachedDelegate({ cwd: parityRepo.cwd }).triggered, false);

  // 3. Sub-check B (`cached_delegate_hierarchical_composition_check`): `delegateCache` + `chainedTransformer`
  const cacheRepo = makeRepo(t, {
    'src/Writer.java': 'class Writer {}\n',
  });
  cacheRepo.write(
    'src/Writer.java',
    [
      'class Writer {',
      '  Object resolve(Map<Class<?>, Object> delegateCache, NameTransformer outer) {',
      '    Object s = delegateCache.get(Bean.class);',
      '    return NameTransformer.chainedTransformer(outer, inner);',
      '  }',
      '}',
    ].join('\n'),
  );
  const bFlagged = analyzeExceptionScopeAndCachedDelegate({ cwd: cacheRepo.cwd });
  assert.equal(bFlagged.triggered, true);
  assert.deepEqual(bFlagged.triggers, ['cached_delegate_hierarchical_composition_check']);

  cacheRepo.write(
    'src/WriterTest.java',
    [
      'class WriterTest {',
      '  void testWarmThenTwoLevelNestedMatchesCold() {',
      '    String warmStandalone = sharedMapper.writeValueAsString(inner);',
      '    String warmNested = sharedMapper.writeValueAsString(outerWithMiddleAndInner);',
      '    String coldNested = freshMapper.writeValueAsString(outerWithMiddleAndInner);',
      '    assertEquals(coldNested, warmNested);',
      '  }',
      '}',
    ].join('\n'),
  );
  assert.equal(analyzeExceptionScopeAndCachedDelegate({ cwd: cacheRepo.cwd }).triggered, false);
});

test('DeepSeek 010-2 Fix (vacuous effective review verdict): rejects 0-finding placeholder needs-fix in reviewer and isolated-review runner without turning into pass or forcing builder rejection, preserves substantive summary-only defects, and logs raw + actionable counts', async (t) => {
  // 1. Predicate checks across empty placeholder, substantive summary-only defect, and short title + substantive detail
  assert.equal(hasOnlyVacuousEffectiveBlockers({ verdict: 'needs-fix', findings: [], summary: 'placeholder' }), true);
  assert.equal(hasOnlyVacuousEffectiveBlockers({ verdict: 'needs-fix', findings: [], summary: '' }), true);
  assert.equal(
    hasOnlyVacuousEffectiveBlockers({
      verdict: 'needs-fix',
      findings: [],
      summary: 'captureEntityForRollback invokes pkSerializer on embedded value objects lacking entity metadata.',
    }),
    false,
  );
  assert.equal(
    isVacuousBlockingFinding(
      {
        severity: 'blocking',
        summary: 'Finding 1',
        detail: 'Concurrent cleanup iterates the shared slice while another goroutine clears it.',
      },
      0,
    ),
    false,
  );

  // 2. Inside a child reviewer session (`role: "review"`, `review_depth: 1`), `findingDetailRequest` asks once on `findings: [], summary: "placeholder"`
  const revRepo = makeRepo(t, { 'src/entity.ts': 'export const x = 1;\n' });
  const { controller: revController } = buildController(revRepo.cwd, revRepo.scratchDir, revRepo.stateDir, {
    role: 'review',
    reviewDepth: 1,
  });
  await revController.onSessionStart({}, { cwd: revRepo.cwd });
  const firstVerdictAttempt = await revController.onFinishAttempt({
    finish_kind: 'review_verdict',
    verdict: 'needs-fix',
    review_result: {
      reviewer_session_id: 'rev-child-1',
      verdict: 'needs-fix',
      findings: [],
      summary: 'placeholder',
    },
  });
  assert.equal(firstVerdictAttempt.accepted, false);
  assert.equal(firstVerdictAttempt.refused, true);
  assert.match(firstVerdictAttempt.reason, /no concrete findings and only a placeholder or empty summary/);

  // 3. `runIsolatedReview` fails closed (`ok: false`, `verdict: "failed"`) on a remaining vacuous 0-finding `needs-fix`,
  //    while preserving a substantive summary-only `needs-fix`!
  const vacuousIsolated = await runIsolatedReview({
    cwd: revRepo.cwd,
    scratchDir: revRepo.scratchDir,
    parentSessionId: 'parent-1',
    model: 'deepseek/deepseek-flash',
    reviewRunner: async () => ({ verdict: 'needs-fix', findings: [], summary: 'placeholder' }),
  });
  assert.equal(vacuousIsolated.ok, false);
  assert.equal(vacuousIsolated.review_result.verdict, 'failed');
  assert.match(vacuousIsolated.failure_reason, /Incomplete review verdict/);

  const substantiveSummaryIsolated = await runIsolatedReview({
    cwd: revRepo.cwd,
    scratchDir: revRepo.scratchDir,
    parentSessionId: 'parent-1',
    model: 'deepseek/deepseek-flash',
    reviewRunner: async () => ({
      verdict: 'needs-fix',
      findings: [],
      summary: 'Rollback capture hashes embedded values without entity primary-key metadata.',
    }),
  });
  assert.equal(substantiveSummaryIsolated.ok, true);
  assert.equal(substantiveSummaryIsolated.review_result.verdict, 'needs-fix');

  // 4. End-to-end build session with study log: vacuous 0-finding `needs-fix` records an incomplete review (`raw_findings: 0, actionable_findings: 0`)
  //    without creating `openReview` (`1. [blocking]: placeholder`), and substantive summary-only `needs-fix` records `raw_findings: 0, actionable_findings: 1`!
  const buildRepo = makeRepo(t, { 'src/app.ts': 'export const v = 1;\n' });
  let round = 0;
  const { controller: buildCtrl } = buildController(buildRepo.cwd, buildRepo.scratchDir, buildRepo.stateDir, {
    withStudy: true,
    disabledRules: ['late-spec-recall', 'rothermel-verify', 'pre-review-probe-ratchet'],
    reviewRunner: async () => {
      round += 1;
      if (round === 1) return { verdict: 'needs-fix', findings: [], summary: 'placeholder' };
      return {
        verdict: 'needs-fix',
        findings: [],
        summary: 'Embedded value objects lack primary-key serializer metadata during rollback.',
      };
    },
  });
  await buildCtrl.onSessionStart({}, { cwd: buildRepo.cwd });
  const ed = { toolName: 'edit', toolCallId: 'ed1', input: { path: 'src/app.ts' } };
  await buildCtrl.onToolCall(ed);
  buildRepo.write('src/app.ts', 'export const v = 2;\n');
  await buildCtrl.onToolResult({ ...ed, isError: false, content: [{ type: 'text', text: 'ok' }] });

  const afterVacuous = await buildCtrl.onFinishAttempt({ summary: 'First try' }, { cwd: buildRepo.cwd });
  assert.equal(afterVacuous.accepted, false);
  assert.equal(afterVacuous.reviewResult.verdict, 'failed');
  assert.doesNotMatch(afterVacuous.reason, /\[blocking\].*placeholder/i);

  // Modify revision so a second review runs and returns the substantive summary-only `needs-fix`
  const ed2 = { toolName: 'edit', toolCallId: 'ed2', input: { path: 'src/app.ts' } };
  await buildCtrl.onToolCall(ed2);
  buildRepo.write('src/app.ts', 'export const v = 3;\n');
  await buildCtrl.onToolResult({ ...ed2, isError: false, content: [{ type: 'text', text: 'ok' }] });

  const afterSubstantive = await buildCtrl.onFinishAttempt({ summary: 'Second try' }, { cwd: buildRepo.cwd });
  assert.equal(afterSubstantive.accepted, false);
  assert.equal(afterSubstantive.reviewResult.verdict, 'needs-fix');
  assert.match(afterSubstantive.reason, /Embedded value objects lack primary-key serializer metadata/);

  const reviewRows = readFileSync(join(buildRepo.stateDir, 'ab-build.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l))
    .filter((r) => r.type === 'review');
  assert.equal(reviewRows.length, 2);
  assert.deepEqual(
    [reviewRows[0].verdict, reviewRows[0].raw_findings, reviewRows[0].actionable_findings],
    ['failed', 0, 0],
  );
  assert.deepEqual(
    [reviewRows[1].verdict, reviewRows[1].raw_findings, reviewRows[1].actionable_findings],
    ['needs-fix', 0, 1],
  );
});

test('DeepSeek 010 Fix (hit- & revision-bound unread caller dismissals): retains unread ruled_out_siblings with rationale for isolated review without extra builder holds, stays silent on read/shell-inspected/cited wrappers, and does not blanket future searches at new lines', (t) => {
  const { cwd } = makeRepo(t, {
    'pkg/bundle/store.go': 'package bundle\nfunc ParsedModules() map[string]Module { return nil }\n',
    'pkg/tester/runner.go': [
      'package tester',
      '// line 2',
      'func runTests(b Bundle) {',
      '  mods := b.ParsedModules()',
      '  _ = mods',
      '}',
      '// line 7',
      'func rebuildRaw(b Bundle) {',
      '  raw := b.ParsedModules()',
      '  _ = raw',
      '}',
    ].join('\n'),
    'pkg/rego/eval.go': [
      'package rego',
      'func evalAll(b Bundle) {',
      '  // pure delegation wrapper',
      '  return runVisible(b.ParsedModules())',
      '}',
    ].join('\n'),
  });

  // 1. Unread dismissal (`pkg/tester/runner.go:4` & `pkg/rego/eval.go:4`) clears builder hold (no loop!)
  //    while retaining BOTH unread coordinates + rationale in `formatSiblingSearchAuditBlock` for review!
  const tracker = createSiblingSearchTracker();
  tracker.observeSearch({
    cwd,
    turn: 10,
    toolName: 'grep',
    outputText: [
      'pkg/bundle/store.go:2:func ParsedModules()',
      'pkg/tester/runner.go:4:  mods := b.ParsedModules()',
      'pkg/rego/eval.go:4:  return runVisible(b.ParsedModules())',
    ].join('\n'),
  });
  tracker.observeEdit({ cwd, turn: 11, path: 'pkg/bundle/store.go' });

  const snap1 = tracker.evaluate({ cwd });
  assert.equal(snap1.unresolvedClusters.length, 1);
  assert.ok(tracker.peekFinishHold(snap1));
  tracker.markFinishHoldDelivered();
  assert.equal(tracker.peekFinishHold(snap1), null);

  // Builder dismisses both paths without reading either file
  tracker.recordRuledOutSiblings(cwd, ['pkg/tester/runner.go', 'pkg/rego/eval.go'], {
    reasonText: 'Callers all enter the updated activation or merge path.',
    revision: 'rev-f0',
    turn: 12,
  });

  const snap2 = tracker.evaluate({ cwd });
  assert.equal(snap2.unresolvedClusters.length, 0);
  assert.equal(snap2.unverifiedDismissals.length, 2);
  assert.deepEqual(tracker.getState().ruledOutPaths, []);
  assert.deepEqual(tracker.getState().unverifiedRuledOutPaths, ['pkg/tester/runner.go', 'pkg/rego/eval.go']);

  const auditBlock = formatSiblingSearchAuditBlock(snap2);
  assert.match(auditBlock, /Unread sibling callers dismissed in `ruled_out_siblings`/);
  assert.match(auditBlock, /pkg\/tester\/runner\.go:4/);
  assert.match(auditBlock, /pkg\/rego\/eval\.go:4/);
  assert.match(auditBlock, /Callers all enter the updated activation or merge path\./);
  assert.match(auditBlock, /Follow the shared operation's return value to its next use/);

  // A later search hitting a DIFFERENT line (`pkg/tester/runner.go:9`) is NOT blanketed out by line 4's dismissal!
  tracker.observeSearch({
    cwd,
    turn: 20,
    toolName: 'grep',
    outputText: [
      'pkg/bundle/store.go:2:func ParsedModules()',
      'pkg/tester/runner.go:9:  raw := b.ParsedModules()',
      'pkg/rego/eval.go:4:  return runVisible(b.ParsedModules())',
    ].join('\n'),
  });
  const snapNewLine = tracker.evaluate({ cwd });
  assert.equal(snapNewLine.unresolvedClusters.length, 1);
  assert.equal(snapNewLine.unresolvedClusters[0].unaddressedSiblings[0].path, 'pkg/tester/runner.go');
  assert.equal(snapNewLine.unresolvedClusters[0].unaddressedSiblings[0].firstLine, 9);

  // 2. Verified dismissals (via `observeRead`, shell excerpt `sed -n`, OR `path:line: <source>` citation) produce ZERO reviewer noise!
  const verifiedTracker = createSiblingSearchTracker();
  verifiedTracker.observeSearch({
    cwd,
    turn: 5,
    toolName: 'grep',
    outputText: [
      'pkg/bundle/store.go:2:func ParsedModules()',
      'pkg/tester/runner.go:4:  mods := b.ParsedModules()',
      'pkg/rego/eval.go:4:  return runVisible(b.ParsedModules())',
    ].join('\n'),
  });
  verifiedTracker.observeEdit({ cwd, turn: 6, path: 'pkg/bundle/store.go' });
  // Inspect `runner.go` via shell `sed -n` and cite `eval.go:4` directly in notes!
  verifiedTracker.observeShellInspection({
    cwd,
    turn: 7,
    command: "sed -n '1,6p' pkg/tester/runner.go",
    outputText: 'func runTests(b Bundle) {\n  mods := b.ParsedModules()\n',
  });
  verifiedTracker.recordRuledOutSiblings(cwd, ['pkg/tester/runner.go', 'pkg/rego/eval.go'], {
    reasonText: 'Delegation verified at pkg/rego/eval.go:4: return runVisible(b.ParsedModules())',
    revision: 'rev-clean',
    turn: 8,
  });

  const cleanSnap = verifiedTracker.evaluate({ cwd });
  assert.equal(cleanSnap.unresolvedClusters.length, 0);
  assert.equal(cleanSnap.unverifiedDismissals.length, 0);
  assert.deepEqual(verifiedTracker.getState().ruledOutPaths, ['pkg/tester/runner.go', 'pkg/rego/eval.go']);
  assert.equal(formatSiblingSearchAuditBlock(cleanSnap), '');
});

// node --test --test-name-pattern='grounding leaves' test/post-010-wave8-and-deepseek-fixes.test.mjs
test('a review fails when grounding leaves only a placeholder blocker', async t => {
  const { cwd, scratchDir } = makeRepo(t, { 'app.js': 'export const count = 1;\n' });
  const result = await runIsolatedReview({
    cwd, scratchDir, parentSessionId: 'parent', model: 'fixture/model', groundFindings: true,
    reviewRunner: async () => ({
      verdict: 'needs-fix',
      findings: [
        { severity: 'blocking', path: 'missing.js', summary: 'The counter loses updates.' },
        { severity: 'blocking', path: 'app.js', summary: 'placeholder' },
      ],
    }),
  });
  assert.equal(result.ok, false);
  assert.equal(result.review_result.verdict, 'failed');
  assert.match(result.failure_reason, /Incomplete review verdict/);
});

// node --test --test-name-pattern='redacted detail' test/post-010-wave8-and-deepseek-fixes.test.mjs
test('a blocker explained by redacted detail counts as actionable in the study', async t => {
  const { cwd, scratchDir, stateDir, write } = makeRepo(t, { 'app.js': 'export const count = 1;\n' });
  const { controller } = buildController(cwd, scratchDir, stateDir, {
    withStudy: true,
    disabledRules: ['late-spec-recall', 'rothermel-verify', 'pre-review-probe-ratchet'],
    reviewRunner: async () => ({
      verdict: 'needs-fix',
      findings: [{ severity: 'blocking', detail: 'The counter starts below the required minimum.' }],
    }),
  });
  await controller.onSessionStart({}, { cwd });
  write('app.js', 'export const count = 0;\n');
  const result = await controller.onFinishAttempt({ summary: 'Update count' }, { cwd });
  assert.equal(result.reviewResult.verdict, 'needs-fix');
  const rows = readFileSync(join(stateDir, 'ab-build.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(rows.find(row => row.type === 'review').actionable_findings, 1);
});

// node --test --test-name-pattern='dismissal evidence' test/post-010-wave8-and-deepseek-fixes.test.mjs
test('dismissal evidence covers inspected lines, retains unchanged consumer+producer evidence across unrelated revisions, and marks modified producer revisions stale', t => {
  const { cwd, write } = makeRepo(t, {
    'lib.js': 'export function load() {}\n',
    'caller.js': 'import { load } from "./lib.js";\nload(first);\n' + '\n'.repeat(50) + 'load(second);\n',
  });
  const tracker = createSiblingSearchTracker();
  const search = (turn, line) => tracker.observeSearch({
    cwd, turn, toolName: 'grep', outputText: 'lib.js:1:load\ncaller.js:' + line + ':load',
  });
  search(1, 2);
  tracker.observeEdit({ cwd, turn: 2, path: 'lib.js' });
  tracker.observeRead({ cwd, turn: 3, path: 'caller.js', startLine: 1, endLine: 2 });
  const dismiss = () => tracker.evaluate({
    cwd, ruledOut: ['caller.js'], revision: 'r1', reasonText: 'caller.js:2: load(first);',
  });
  assert.equal(formatSiblingSearchAuditBlock(dismiss()), '');
  search(4, 53);
  tracker.observeShellInspection({
    cwd, turn: 5, command: 'head -2 caller.js', outputText: 'import { load } from "./lib.js";\nload(first);',
  });
  const mixed = dismiss();
  assert.equal(tracker.peekFinishHold(mixed), null);
  assert.deepEqual(mixed.unverifiedDismissals.map(d => d.lines), [[53]]);
  assert.match(formatSiblingSearchAuditBlock(mixed), /caller\.js:53/);
  assert.deepEqual(tracker.getState().ruledOutPaths, []);
  tracker.observeShellInspection({ cwd, turn: 6, command: 'tail -1 caller.js', outputText: 'load(second);' });
  assert.equal(formatSiblingSearchAuditBlock(tracker.evaluate({ cwd, revision: 'r1' })), '');

  // Unrelated revision change (`r1 -> r1b`) where neither `lib.js` nor `caller.js` changed on disk:
  // bound read evidence and verified dismissal MUST be retained (`0` false reviewer alarm!).
  const unrelatedRev = tracker.evaluate({ cwd, revision: 'r1b' });
  assert.equal(unrelatedRev.unresolvedClusters.length, 0);
  assert.deepEqual(tracker.getState('r1b', cwd).ruledOutPaths, ['caller.js']);
  assert.equal(formatSiblingSearchAuditBlock(unrelatedRev), '');

  // Actual producer edit on `lib.js` (`r1b -> r2`): invalidates old dismissal and distinguishes
  // previously inspected lines (`staleDismissals`) from never-inspected lines (`unverifiedDismissals`).
  write('lib.js', 'export function load(options = {}) { return options; }\n');
  tracker.observeEdit({ cwd, turn: 7, path: 'lib.js' });
  const changed = tracker.evaluate({ cwd, revision: 'r2' });
  assert.equal(changed.unresolvedClusters.length, 1);
  assert.deepEqual(tracker.getState().ruledOutPaths, []);
  const repeated = tracker.evaluate({ cwd, revision: 'r2', ruledOut: ['caller.js'] });
  assert.deepEqual(repeated.unverifiedDismissals, []);
  assert.deepEqual(repeated.staleDismissals.map(d => d.lines), [[2, 53]]);
  assert.match(formatSiblingSearchAuditBlock(repeated), /Previously inspected sibling callers/);
});
