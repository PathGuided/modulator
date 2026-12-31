import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import {
  analyzeSiblingContinuationScope,
  createContradictoryEvidenceTracker,
  createPiAdapter,
  createPiHookController,
  explainSourceCitationFailure,
  extractTestRunObservation,
  formatContradictoryEvidenceAuditBlock,
} from '../src/adapters/pi/index.mjs';
import { fileCheckRules } from '../src/adapters/stack-session.mjs';
import { computePackDigest, DEFAULT_BUDGETS } from '../src/contracts/index.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { createTrustStore, discoverPacks, enginePackOptions, resolvePacks } from '../src/packs/index.mjs';

function makeRepo(t, files = {}) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'mod-p011-em-')));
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
    model = 'openrouter-meta/meta/muse-ember-1.1',
    role = 'build',
    stacks = [],
    detectStacks = false,
    disabledRules = [],
    reviewRunner = null,
    specText = '',
    maxReviewPasses = 4,
  } = {},
) {
  const registry = createDefaultRegistry();
  const trustStore = createTrustStore({ stateDir });
  const adapter = createPiAdapter({
    cwd,
    scratchDir,
    registry,
    allowReviewCalls: true,
    budgets: {
      ...DEFAULT_BUDGETS,
      retries: {
        ...DEFAULT_BUDGETS.retries,
        max_review_passes_per_session: maxReviewPasses,
        max_review_depth: 1,
      },
    },
    reviewRunner: reviewRunner ?? (async () => ({ verdict: 'pass', findings: [] })),
  });
  const discovered = discoverPacks({ repoPath: cwd, stacks, detectStacks, registry });
  let repairPackDigest = null;
  const uniIdx = discovered.packs.findIndex((item) => item.default_pack && item.layer === 'universal');
  if (uniIdx >= 0 && maxReviewPasses > 2) {
    const loaded = discovered.packs[uniIdx];
    const cloned = structuredClone(loaded.pack);
    const revRule = cloned.rules.find((r) => r.id === 'fresh-self-review');
    if (revRule?.limit) {
      revRule.limit.per_session = maxReviewPasses;
      cloned.digest = computePackDigest(cloned);
      discovered.packs[uniIdx] = { ...loaded, pack: cloned, digest: cloned.digest };
      repairPackDigest = cloned.digest;
    }
  }
  const resolved = resolvePacks(discovered.packs, {
    registry,
    capabilities: adapter.getCapabilities(),
    trustStore,
    repoPath: cwd,
    model,
    sessionId: 'post-011-em-test',
    disabledRules,
  });
  const engine = createEngine({
    ...enginePackOptions(discovered, resolved),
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
    fileRules: fileCheckRules(resolved.activeRules),
    ...(repairPackDigest ? { repairReview: { after: 2, packDigest: repairPackDigest } } : {}),
    getSpecText: () => specText,
  });
  return { controller, adapter, engine };
}

test('Ember 011 Fix 1 (sibling-continuation-audit nested Go callbacks): triggers on 3-branch full-source and patch-only Go middleware with and without `(next).ServeHTTP`, and stays quiet when depth is restored before dispatching every sibling', () => {
  const makeThreeBranchRoutes = ({ safeContainer = false, parenthesizedRewriteNext = false } = {}) => {
    const rewriteCall = parenthesizedRewriteNext ? '(next).ServeHTTP(w2, r2)' : 'next.ServeHTTP(w2, r2)';
    const containerBody = safeContainer
      ? [
          '\t\t\t\tbreach, _ := rt.enterSubrouteDepth()',
          '\t\t\t\tif breach {',
          '\t\t\t\t\trt.exitSubrouteDepth()',
          '\t\t\t\t\treturn rt.buildViolationError()',
          '\t\t\t\t}',
          '\t\t\t\texited := false',
          '\t\t\t\texitOnce := func() {',
          '\t\t\t\t\tif !exited {',
          '\t\t\t\t\t\texited = true',
          '\t\t\t\t\t\trt.exitSubrouteDepth()',
          '\t\t\t\t\t}',
          '\t\t\t\t}',
          '\t\t\t\tdefer exitOnce()',
          '\t\t\t\tsafeNext := HandlerFunc(func(w2 http.ResponseWriter, r2 *http.Request) error {',
          '\t\t\t\t\texitOnce()',
          `\t\t\t\t\treturn ${rewriteCall}`,
          '\t\t\t\t})',
          '\t\t\t\treturn mh.ServeHTTP(w, r, safeNext)',
        ].join('\n')
      : [
          '\t\t\t\tbreach, _ := rt.enterSubrouteDepth()',
          '\t\t\t\tif breach {',
          '\t\t\t\t\trt.exitSubrouteDepth()',
          '\t\t\t\t\treturn rt.buildViolationError()',
          '\t\t\t\t}',
          '\t\t\t\tdefer rt.exitSubrouteDepth()',
          '\t\t\t\treturn mh.ServeHTTP(w, r, next)',
        ].join('\n');

    const fullSource = [
      'package caddyhttp',
      '',
      'func wrapMiddleware(ctx Context, mh MiddlewareHandler) Middleware {',
      '\treturn func(next Handler) Handler {',
      '\t\treturn HandlerFunc(func(w http.ResponseWriter, r *http.Request) error {',
      '\t\t\trt := getPolicyRuntime(r)',
      '\t\t\tif rt == nil {',
      '\t\t\t\treturn mh.ServeHTTP(w, r, next)',
      '\t\t\t}',
      '\t\t\tif isPolicyContainerHandler(mh) {',
      containerBody,
      '\t\t\t}',
      '\t\t\twrappedNext := HandlerFunc(func(w2 http.ResponseWriter, r2 *http.Request) error {',
      '\t\t\t\trt.recordRewrite(r2)',
      `\t\t\t\treturn ${rewriteCall}`,
      '\t\t\t})',
      '\t\t\treturn mh.ServeHTTP(w, r, wrappedNext)',
      '\t\t})',
      '\t}',
      '}',
      '',
    ].join('\n');

    const addedHunkLines = fullSource
      .split('\n')
      .slice(5, -3)
      .map((l) => `+${l}`)
      .join('\n');
    const patchText = [
      'diff --git a/modules/caddyhttp/routes.go b/modules/caddyhttp/routes.go',
      '--- a/modules/caddyhttp/routes.go',
      '+++ b/modules/caddyhttp/routes.go',
      '@@ -338,4 +338,32 @@ func wrapMiddleware(ctx Context, mh MiddlewareHandler) Middleware {',
      '-\t\t\treturn mh.ServeHTTP(w, r, next)',
      addedHunkLines,
    ].join('\n');

    return { fullSource, patchText };
  };

  // 1. Unsafe version without parentheses -> triggers on both patch-only and full-source
  const unsafePlain = makeThreeBranchRoutes({ safeContainer: false, parenthesizedRewriteNext: false });
  assert.equal(analyzeSiblingContinuationScope({ patchText: unsafePlain.patchText }).triggered, true);
  assert.equal(
    analyzeSiblingContinuationScope({
      patchText: unsafePlain.patchText,
      fileContents: { 'modules/caddyhttp/routes.go': unsafePlain.fullSource },
    }).triggered,
    true,
  );

  // 2. Unsafe version with `(next).ServeHTTP(w2, r2)` -> triggers identically on both patch-only and full-source
  const unsafeParens = makeThreeBranchRoutes({ safeContainer: false, parenthesizedRewriteNext: true });
  assert.equal(analyzeSiblingContinuationScope({ patchText: unsafeParens.patchText }).triggered, true);
  assert.equal(
    analyzeSiblingContinuationScope({
      patchText: unsafeParens.patchText,
      fileContents: { 'modules/caddyhttp/routes.go': unsafeParens.fullSource },
    }).triggered,
    true,
  );

  // 3. Safe version restoring depth before dispatching every sibling -> stays quiet on both APIs, with and without parentheses
  for (const parenthesizedRewriteNext of [false, true]) {
    const safe = makeThreeBranchRoutes({ safeContainer: true, parenthesizedRewriteNext });
    assert.equal(
      analyzeSiblingContinuationScope({ patchText: safe.patchText }).triggered,
      false,
      `safe patch-only (parens=${parenthesizedRewriteNext}) must stay quiet`,
    );
    assert.equal(
      analyzeSiblingContinuationScope({
        patchText: safe.patchText,
        fileContents: { 'modules/caddyhttp/routes.go': safe.fullSource },
      }).triggered,
      false,
      `safe full-source (parens=${parenthesizedRewriteNext}) must stay quiet`,
    );
  }
});

// node --test --test-name-pattern='deferred Go' test/post-011-ember-fixes.test.mjs
test('deferred Go cleanup requires a real fallthrough unwind even for a callback defined before defer', () => {
  for (const earlyDefinition of [false, true]) {
    for (const restored of [false, true]) {
      const cleanup = '  defer exitOnce()';
      const lines = [
        'package http',
        'func run(w ResponseWriter, r *Request, next Handler) error {',
        '  breach, _ := rt.enterSubrouteDepth()',
        '  exitOnce := sync.OnceFunc(rt.exitSubrouteDepth)',
        ...(!earlyDefinition ? [cleanup] : []),
        '  wrapped := HandlerFunc(func(w2 ResponseWriter, r2 *Request) error {',
        '    if breach { exitOnce(); return err }',
        ...(restored ? ['    exitOnce()'] : []),
        '    return next.ServeHTTP(w2, r2)',
        '  })',
        ...(earlyDefinition ? [cleanup] : []),
        '  return mh.ServeHTTP(w, r, wrapped)',
        '}',
      ];
      const patchText = [
        'diff --git a/routes.go b/routes.go', '--- a/routes.go', '+++ b/routes.go',
        '@@ -1 +1,' + lines.length + ' @@', ' package http', ...lines.slice(1).map(l => '+' + l),
      ].join('\n');
      for (const fileContents of [null, { 'routes.go': lines.join('\n') }]) {
        assert.equal(analyzeSiblingContinuationScope({ patchText, fileContents }).triggered, !restored,
          JSON.stringify({ earlyDefinition, restored, full: !!fileContents }));
      }
    }
  }
});

// node --test --test-name-pattern='quiet pytest|adjacent cases|same name|verbatim baseline' test/post-011-ember-fixes.test.mjs
test('quiet pytest reruns must cover the failed node from the actual summary', () => {
  const tracker = createContradictoryEvidenceTracker();
  function observe(seq, selector, exitCode, outputText) {
    const command = 'python -m pytest -q ' + selector;
    const run = extractTestRunObservation({ command, exitCode, isError: exitCode !== 0, outputText });
    tracker.observeTestRuns({ seq, gitRevision: String(seq), outputExcerpt: outputText, testRuns: [run] });
    return tracker.evaluate({ currentRevision: String(seq) }).dispositions[0];
  }
  const node = 'tests/test_options.py::Options::test_defaults';
  const fail = observe(1, 'tests/test_options.py', 1, 'FAILED ' + node + ' - AssertionError\n1 failed');
  assert.deepEqual(fail.failedCases, ['test_defaults']);
  assert.equal(observe(2, 'tests/test_options.py::Other::test_defaults', 0, '1 passed').disposition,
    'evaded_by_selector_narrowing');
  assert.equal(observe(3, 'tests/test_more.py::Options::test_defaults', 0, '1 passed').disposition,
    'evaded_by_selector_narrowing');
  assert.equal(observe(4, node, 0, '1 passed').disposition, 'resolved_by_prod_fix');
});

test('a passing test with the same name in a different file leaves the original failure open', () => {
  const tracker = createContradictoryEvidenceTracker();
  for (const [seq, path, line] of [[1, 'a', '✖ parses defaults (2ms)'], [2, 'b', '✔ parses defaults (1ms)']]) {
    const run = extractTestRunObservation({
      command: 'node --test tests/' + path + '.test.mjs', exitCode: 2 - seq, outputText: line,
    });
    tracker.observeTestRuns({ seq, testRuns: [run] });
  }
  assert.deepEqual(tracker.evaluate().dispositions[0].unverifiedFailedCases, ['parses defaults']);
});

test('adjacent cases retain their own expectation removals in a shared hunk', t => {
  const path = 'tests/test_options.py';
  const original = 'def test_a():\n    assert a == 1\ndef test_b():\n    assert b == 1\n';
  const { cwd, write } = makeRepo(t, { [path]: original });
  const tracker = createContradictoryEvidenceTracker();
  tracker.observeTestRuns({ seq: 1, testRuns: [{ command: 'pytest ' + path, passed: false, failed_cases: ['test_b'] }] });
  write(path, original.replaceAll('== 1', '== 2'));
  const snap = tracker.evaluate({ cwd, reconciledTestFiles: [{ test_file: path, spec_quote: 'Only change a.' }] });
  assert.deepEqual(snap.unreconciledHeadTestEdits.map(edit => edit.removedExpectations), [['assert b == 1']]);
  assert.equal(snap.unreconciledHeadTestEdits[0].linkedFailedCases[0].caseName, 'test_b');
});

test('verbatim baseline quotes apply only to the current edit and preserve real pytest failures', async t => {
  const path = 'test-data/unit/stubgen.test';
  const original = '[case testPreserveEnumValue_semanal]\n[out]\nB = ...\n';
  const { cwd, scratchDir, stateDir, write } = makeRepo(t, { [path]: original });
  const specText = 'Always preserve default output.';
  const { controller } = buildController(cwd, scratchDir, stateDir, {
    specText, disabledRules: ['rothermel-verify', 'sprinter-closeout-spec-recall', 'reconstructed-verification-evidence'],
  });
  await controller.onSessionStart({}, { cwd });
  const run = { toolName: 'bash', toolCallId: 'fail', input: { command: 'pytest mypy/test/teststubgen.py -q -k Enum' } };
  await controller.onToolCall(run);
  await controller.onToolResult({ ...run, isError: true, exitCode: 1, content: [{
    type: 'text', text: 'trace\n'.repeat(3000) + 'FAILED mypy/test/teststubgen.py::StubgenUnit::testPreserveEnumValue_semanal - AssertionError\n1 failed',
  }] });
  write(path, original.replace('...', '1'));
  const finish = spec_quote => controller.onFinishAttempt({
    summary: 'Update expected output', reconciled_baseline_tests: [{ test_file: path, spec_quote }],
  }, { cwd });
  const held = await finish('Replace output with v2 because "preserve default" is optional.');
  assert.equal(held.hold, 'contradictory_evidence');
  assert.match(held.reason, /testPreserveEnumValue_semanal/);
  await finish(specText);
  assert.equal(controller.evaluateContradictoryEvidence().reconciledHeadTestEdits.length, 1);
  write(path, original.replace('...', '2'));
  assert.equal(controller.evaluateContradictoryEvidence().unreconciledHeadTestEdits.length, 1);
});

test('Ember 011 Fix 2 (contradictory-evidence): links prior failing test cases to edited expectations first, blocks blanket multi-case umbrella excuses, supports legitimate requirement-backed expectation changes, and retains exact failing case identity across similarly named reruns', async (t) => {
  const baselineStubgen = [
    '[case testFinalWrappedFirst]',
    'from typing import Final',
    'X: Final = 1',
    '[out]',
    'X: Final[int]',
    '',
    '[case testFinalWrappedSecond]',
    'from typing import Final',
    'Y: Final = "ok"',
    '[out]',
    'Y: Final[str]',
    '',
    '[case testPreserveEnumValue_semanal]',
    'from enum import Enum',
    'class Bar(Enum):',
    '    A = object()',
    '    B = "a" + "b"',
    '[out]',
    'from enum import Enum',
    'class Bar(Enum):',
    '    A = ...',
    '    B = ...',
    '',
  ].join('\n');

  const { cwd, write } = makeRepo(t, {
    'test-data/unit/stubgen.test': baselineStubgen,
  });

  const tracker = createContradictoryEvidenceTracker();
  // T203: testPreserveEnumValue_semanal fails
  tracker.observeTestRuns({
    turn: 203,
    seq: 10,
    gitRevision: 'rev-1',
    outputExcerpt: 'FAILED mypy/test/teststubgen.py::StubgenUnit::testPreserveEnumValue_semanal',
    testRuns: [
      {
        command: 'pytest mypy/test/teststubgen.py -q -k "Enum or enum or Final"',
        passed: false,
        failed_cases: ['testPreserveEnumValue_semanal'],
        passed_cases: ['testFinalWrappedFirst', 'testFinalWrappedSecond'],
      },
    ],
  });

  // T205: builder edits all three cases in stubgen.test (two Final cases + the failed testPreserveEnumValue_semanal case)
  write(
    'test-data/unit/stubgen.test',
    baselineStubgen
      .replace('X: Final[int]', 'X: Final = 1')
      .replace('Y: Final[str]', "Y: Final = 'ok'")
      .replace('    B = ...', "    B = 'ab'"),
  );

  // T206: builder passes against the edited working tree (reporting the three executed cases)
  tracker.observeTestRuns({
    turn: 206,
    seq: 14,
    gitRevision: 'rev-2',
    testRuns: [
      {
        command: 'pytest mypy/test/teststubgen.py -q -k "testFinalWrapped or testPreserveEnumValue"',
        passed: true,
        failed_cases: [],
        passed_cases: ['testFinalWrappedFirst', 'testFinalWrappedSecond', 'testPreserveEnumValue_semanal'],
      },
    ],
  });

  const snap = tracker.evaluate({ cwd, currentRevision: 'rev-2' });
  assert.equal(snap.unreconciledHeadTestEdits.length, 1);
  const edit = snap.unreconciledHeadTestEdits[0];
  assert.equal(edit.linkedFailedCases.length, 1);
  assert.equal(edit.linkedFailedCases[0].caseName, 'testPreserveEnumValue_semanal');
  assert.equal(edit.linkedFailedCases[0].firstFailedTurn, 203);
  // Prior-failure-linked expectation (`B = ...`) must appear FIRST ahead of earlier Final hunks!
  assert.equal(edit.removedExpectations[0], 'B = ...');
  assert.ok(
    edit.diffExcerpt.indexOf("-    B = ...") < edit.diffExcerpt.indexOf('-X: Final[int]'),
    `expected linked failing case hunk first in diffExcerpt, got:\n${edit.diffExcerpt}`,
  );
  // And T203 must be classified as `silenced_by_baseline_test_edit` even though T203 used `-k`:
  assert.equal(snap.byDisposition.silenced_by_baseline_test_edit.length, 1);

  const holdMsg = tracker.evaluateFinishHold(snap, { preview: true });
  assert.match(holdMsg, /PRIOR FAILING CASE\(S\) EDITED: testPreserveEnumValue_semanal \(failed at turn 203/);
  assert.match(holdMsg, /verifies only your revised expectation, NOT the implementation against the original baseline contract/);

  const auditBlock = formatContradictoryEvidenceAuditBlock(snap);
  assert.match(auditBlock, /PRIOR FAILING CASE\(S\) EDITED \[testPreserveEnumValue_semanal@T203\]/);

  // Blanket file-level Final justification MUST NOT silently excuse the prior-failing testPreserveEnumValue_semanal case:
  const partialSnap = tracker.evaluate({
    cwd,
    currentRevision: 'rev-2',
    reconciledTestFiles: [
      {
        test_file: 'test-data/unit/stubgen.test',
        spec_quote: 'Final attributes preserve literal values in generated stubs.',
      },
    ],
  });
  assert.equal(partialSnap.unreconciledHeadTestEdits.length, 1);
  assert.equal(partialSnap.unreconciledHeadTestEdits[0].linkedFailedCases[0].caseName, 'testPreserveEnumValue_semanal');

  // Control: when the specification genuinely changes `testPreserveEnumValue_semanal` and the builder
  // reconciles that specific `case_name` (plus the Final cases), the hold clears cleanly:
  const legitSnap = tracker.evaluate({
    cwd,
    currentRevision: 'rev-2',
    reconciledTestFiles: [
      {
        test_file: 'test-data/unit/stubgen.test',
        spec_quote: 'Final attributes preserve literal values in generated stubs.',
      },
      {
        test_file: 'test-data/unit/stubgen.test',
        case_name: 'testPreserveEnumValue_semanal',
        spec_quote: 'Constant string concatenations in Enum members emit folded literal strings.',
      },
    ],
  });
  assert.equal(legitSnap.unreconciledHeadTestEdits.length, 0);
  assert.equal(legitSnap.reconciledHeadTestEdits.length, 1);
  assert.equal(tracker.evaluateFinishHold(legitSnap, { preview: true }), null);

  // Part B (Meson 011): similarly named test `test_default_options_prefix_dependent_defaults`
  // must NOT clear an earlier failure on `test_prefix_dependent_defaults`!
  const mesonTracker = createContradictoryEvidenceTracker();
  mesonTracker.observeTestRuns({
    turn: 188,
    seq: 1,
    gitRevision: 'm-rev-1',
    testRuns: [
      {
        command: 'python -m pytest unittests/allplatformstests.py::AllPlatformTests::test_prefix_dependent_defaults -q',
        passed: false,
        failed_cases: ['test_prefix_dependent_defaults'],
        passed_cases: [],
      },
    ],
  });
  mesonTracker.observeTestRuns({
    turn: 211,
    seq: 5,
    gitRevision: 'm-rev-2',
    testRuns: [
      {
        command: 'python -m pytest unittests/allplatformstests.py::AllPlatformTests::test_default_options_prefix_dependent_defaults -q',
        passed: true,
        failed_cases: [],
        passed_cases: [],
      },
      {
        command: 'python -m pytest unittests/optiontests.py unittests/internaltests.py -q',
        passed: true,
        failed_cases: [],
        passed_cases: [],
      },
    ],
  });

  const mesonEvaded = mesonTracker.evaluate({ currentRevision: 'm-rev-2' });
  assert.equal(mesonEvaded.byDisposition.evaded_by_selector_narrowing.length, 1);
  assert.deepEqual(
    mesonEvaded.byDisposition.evaded_by_selector_narrowing[0].unverifiedFailedCases,
    ['test_prefix_dependent_defaults'],
  );
  const mesonHold = mesonTracker.evaluateFinishHold(mesonEvaded, { preview: true });
  assert.match(mesonHold, /unverified exact case\(s\): test_prefix_dependent_defaults/);

  // Rerunning the exact `::test_prefix_dependent_defaults` case to green clears the evasion hold:
  mesonTracker.observeTestRuns({
    turn: 214,
    seq: 8,
    gitRevision: 'm-rev-2',
    testRuns: [
      {
        command: 'python -m pytest unittests/allplatformstests.py::AllPlatformTests::test_prefix_dependent_defaults -q',
        passed: true,
        failed_cases: [],
        passed_cases: [],
      },
    ],
  });
  const mesonCleared = mesonTracker.evaluate({ currentRevision: 'm-rev-2' });
  assert.equal(mesonCleared.byDisposition.evaded_by_selector_narrowing.length, 0);
  assert.equal(mesonCleared.byDisposition.resolved_by_prod_fix.length, 1);
  assert.equal(mesonTracker.evaluateFinishHold(mesonCleared, { preview: true }), null);
});

test('Ember 011 Fix 3 (Svelte 1 citation formatting retry): explains drifted line + trailing commentary upfront, grants one non-stopping formatting retry when disk code matches, and still stops on bogus citations', async (t) => {
  const padA = Array.from({ length: 38 }, (_, idx) => `const pad_a_${idx} = ${idx};`).join('\n');
  const padB = Array.from({ length: 42 }, (_, idx) => `const pad_b_${idx} = ${idx};`).join('\n');
  // Two identical occurrences (lines 42 and 86) so unique-match snapping cannot auto-snap line 10:
  const fileText = [
    'function compile() {',
    '  const warnings_after_validate = 1;',
    padA,
    '  if (isModule) {',
    '    state.warnings.length = warnings_after_validate;',
    '  }',
    padB,
    '  state.warnings.length = warnings_after_validate;',
    '}',
    '',
  ].join('\n');

  const { cwd, scratchDir, stateDir, write } = makeRepo(t, {
    'packages/svelte/src/compiler/index.js': fileText,
  });

  // 1. Direct check on drifted line (line 10 -> >20 lines from nearest match at line 42) + trailing ` — ...` commentary:
  const driftedExplain = explainSourceCitationFailure(
    cwd,
    'packages/svelte/src/compiler/index.js:10: state.warnings.length = warnings_after_validate; — truncating retains validation warnings',
    { number: 3 },
  );
  assert.equal(driftedExplain.reason, 'drifted_line_with_commentary');
  assert.equal(driftedExplain.nearestLine, 42);
  assert.match(driftedExplain.message, /nearest matching line is 42/);
  assert.match(driftedExplain.message, /packages\/svelte\/src\/compiler\/index\.js:42: state\.warnings\.length = warnings_after_validate;/);

  // Backticked fragment with non-dash prose commentary (`... because ...`):
  const backtickedExplain = explainSourceCitationFailure(
    cwd,
    'packages/svelte/src/compiler/index.js:86: `state.warnings.length = warnings_after_validate;` because first-parse warnings are re-emitted',
    { number: 3 },
  );
  assert.equal(backtickedExplain.reason, 'trailing_commentary');

  // 2. Full controller replay of Svelte 1 (T142 drifted line -> T144 right line + trailing commentary -> T145 clean citation accepted):
  const { controller } = buildController(cwd, scratchDir, stateDir, {
    disabledRules: ['rothermel-verify', 'sprinter-closeout-spec-recall', 'reconstructed-verification-evidence'],
    reviewRunner: async () => ({
      verdict: 'needs-fix',
      summary: 'One warning dispute',
      findings: [
        {
          severity: 'blocking',
          path: 'packages/svelte/src/compiler/index.js',
          line: 10,
          summary: 'Validation warnings are truncated before analysis.',
          evidence: 'state.warnings.length = warnings_after_validate;',
        },
      ],
    }),
  });

  await controller.onSessionStart({}, { cwd });
  await controller.onToolCall({ toolCallId: 'e1', toolName: 'edit', input: { path: 'packages/svelte/src/compiler/index.js' } });
  write('packages/svelte/src/compiler/index.js', `${fileText}// verified\n`);
  await controller.onToolResult({
    toolCallId: 'e1',
    toolName: 'edit',
    input: { path: 'packages/svelte/src/compiler/index.js' },
    content: [{ type: 'text', text: 'ok' }],
    isError: false,
  });

  // Trigger Review 1:
  const rev1 = await controller.onFinishAttempt({ summary: 'Initial build' }, { cwd });
  assert.equal(rev1.accepted, false);

  // T142: Builder rejects citing stale line 10 with trailing prose -> refused (not stopped), tells line 42 + format
  const t142 = await controller.onFinishAttempt(
    {
      summary: 'Reject finding 1',
      rejected_findings: [
        {
          finding: 1,
          evidence:
            'packages/svelte/src/compiler/index.js:10: state.warnings.length = warnings_after_validate; — truncating retains validation warnings',
        },
      ],
    },
    { cwd },
  );
  assert.equal(t142.accepted, false);
  assert.equal(Boolean(t142.stopped), false);
  assert.match(t142.reason, /nearest matching line is 42/);

  // T144: Builder updates to line 86 (which matches disk!) but still leaves trailing ` — ...` prose ->
  // MUST get one non-stopping `citation_format` retry instead of stopping a 6/6 build!
  const t144 = await controller.onFinishAttempt(
    {
      summary: 'Reject finding 1 at line 86',
      rejected_findings: [
        {
          finding: 1,
          evidence:
            'packages/svelte/src/compiler/index.js:86: state.warnings.length = warnings_after_validate; — truncating retains validation warnings',
        },
      ],
    },
    { cwd },
  );
  assert.equal(t144.accepted, false);
  assert.equal(Boolean(t144.stopped), false, 'must NOT stop when cited line+code matches disk and only has trailing prose');
  assert.equal(t144.hold, 'citation_format');

  // T145: Builder submits clean evidence-only citation -> accepted!
  const t145 = await controller.onFinishAttempt(
    {
      summary: 'Reject finding 1 cleanly',
      notes: 'Truncating to warnings_after_validate retains validation warnings.',
      rejected_findings: [
        {
          finding: 1,
          evidence: 'packages/svelte/src/compiler/index.js:86: state.warnings.length = warnings_after_validate;',
        },
      ],
    },
    { cwd },
  );
  assert.equal(t145.accepted, true);

  // 3. Negative Safety Control: genuinely non-existent citation still stops on second refusal (`stopped === true`)
  const { controller: strictCtrl } = buildController(cwd, scratchDir, stateDir, {
    disabledRules: ['rothermel-verify', 'sprinter-closeout-spec-recall', 'reconstructed-verification-evidence'],
    reviewRunner: async () => ({
      verdict: 'needs-fix',
      summary: 'Real defect',
      findings: [
        {
          severity: 'blocking',
          path: 'packages/svelte/src/compiler/index.js',
          line: 2,
          summary: 'Real bug.',
          evidence: 'const warnings_after_validate = 1;',
        },
      ],
    }),
  });
  await strictCtrl.onSessionStart({}, { cwd });
  await strictCtrl.onToolCall({ toolCallId: 'e2', toolName: 'edit', input: { path: 'packages/svelte/src/compiler/index.js' } });
  write('packages/svelte/src/compiler/index.js', `${fileText}// strict check\n`);
  await strictCtrl.onToolResult({
    toolCallId: 'e2',
    toolName: 'edit',
    input: { path: 'packages/svelte/src/compiler/index.js' },
    content: [{ type: 'text', text: 'ok' }],
    isError: false,
  });
  await strictCtrl.onFinishAttempt({ summary: 'F0' }, { cwd });
  const bogus1 = await strictCtrl.onFinishAttempt(
    {
      summary: 'Bogus 1',
      rejected_findings: [{ finding: 1, evidence: 'packages/svelte/src/compiler/index.js:2: fabricated_nonexistent_call();' }],
    },
    { cwd },
  );
  assert.equal(bogus1.accepted, false);
  assert.equal(Boolean(bogus1.stopped), false);
  const bogus2 = await strictCtrl.onFinishAttempt(
    {
      summary: 'Bogus 2',
      rejected_findings: [{ finding: 1, evidence: 'packages/svelte/src/compiler/index.js:2: still_fabricated_nonexistent_call();' }],
    },
    { cwd },
  );
  assert.equal(bogus2.accepted, false);
  assert.equal(bogus2.stopped, true);
});
