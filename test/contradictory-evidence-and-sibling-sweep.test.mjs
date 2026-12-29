import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import {
  buildPiAdapterCapabilities,
  captureGitObservation,
  createContradictoryEvidenceTracker,
  createPiAdapter,
  createPiHookController,
  formatContradictoryEvidenceAuditBlock,
  formatReviewFindingsForBuilder,
  hasNarrowTestSelector,
  inspectModifiedHeadTestFiles,
  isBaselineTestFilePath,
} from '../src/adapters/pi/index.mjs';
import { computeElixirInputDigest } from '../src/adapters/pi/observations.mjs';
import { isGuardEnabled } from '../src/config/builtin-guards.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { FOLLOW_UP_AUDIT_GUIDE, REVIEW_PROMPT, SIBLING_ASSUMPTION_REVIEW_GUIDE } from '../src/harness/review.mjs';
import { checkProtocolArtifact } from '../src/junior-protocol.mjs';
import { discoverPacks, enginePackOptions, resolvePacks, createTrustStore } from '../src/packs/index.mjs';

function makeGitProject(t, initialFiles = {}) {
  const outer = realpathSync(mkdtempSync(join(tmpdir(), 'modulator-ce-')));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const cwd = join(outer, 'repo');
  const scratchDir = join(outer, 'scratch');
  const stateDir = join(outer, 'state');
  mkdirSync(cwd, { recursive: true });
  mkdirSync(scratchDir, { recursive: true });
  mkdirSync(stateDir, { recursive: true });
  const write = (rel, text) => {
    const abs = join(cwd, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, text, 'utf8');
    return abs;
  };
  execFileSync('git', ['init', '-q'], { cwd });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd });
  for (const [rel, text] of Object.entries(initialFiles)) write(rel, text);
  execFileSync('git', ['add', '-A'], { cwd });
  execFileSync('git', ['commit', '-qm', 'initial baseline'], { cwd });
  return { outer, cwd, scratchDir, stateDir, write };
}

test('built-in guards register contradictory-evidence-ledger, sibling-assumption-sweep, and head-package-gate-lock and honor disabled_rules', () => {
  for (const id of ['contradictory-evidence-ledger', 'sibling-assumption-sweep', 'head-package-gate-lock']) {
    assert.equal(isGuardEnabled(id, { model: 'meta/muse-ember-1.1' }), true);
    assert.equal(isGuardEnabled(id, { model: 'deepseek/deepseek-flash' }), true);
    assert.equal(isGuardEnabled(id, { model: 'meta/muse-ember-1.1', disabledRules: [id] }), false);
  }
});

test('isBaselineTestFilePath recognizes code tests, mypy/sqlite .test fixtures, snapshots, and baselines while excluding manifests and docs', () => {
  for (const p of [
    'tests/baseline.test.mjs',
    'src/__tests__/parser.spec.ts',
    'mypy/test/testcheck.py',
    'test-data/unit/check-enum.test',
    'test-data/unit/stubgen.test',
    'test/nulls1.test',
    'ext/intck/intck1.test',
    'test/configCases/__snapshots__/ConfigTest.snap',
    'tests/baselines/reference/help-all.js',
    'pkg/router/policy_test.go',
    'lib/mix/test/mix/dep_test.exs',
    'src/test/java/com/acme/PrefixTest.java',
  ]) {
    assert.equal(isBaselineTestFilePath(p), true, `Expected baseline test path: ${p}`);
  }
  for (const nonTest of [
    'README.md',
    'CHANGELOG.md',
    'package.json',
    'tsconfig.json',
    'Cargo.toml',
    'go.mod',
    'mix.exs',
    'pyproject.toml',
    'src/index.mjs',
    'src/types.d.ts',
  ]) {
    assert.equal(isBaselineTestFilePath(nonTest), false, `Expected non-test path: ${nonTest}`);
  }
});

test('inspectModifiedHeadTestFiles ignores pure test additions/new files and catches modified or deleted HEAD expectations', (t) => {
  const { cwd, write } = makeGitProject(t, {
    'src/enum.mjs': 'export const classify = (x) => x;\n',
    'tests/baseline.test.mjs': [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { classify } from '../src/enum.mjs';",
      '',
      "test('preserves literal narrowing', () => {",
      "  assert.equal(classify('A'), 'A');",
      '});',
    ].join('\n'), // intentionally no trailing newline to test multiset cancellation
    'test-data/unit/stubgen.test': '[case testPreserveEnumValue]\nclass Bar(Enum):\n    B = ...\n',
    'src/lib.rs': [
      'pub fn compute() -> i32 { 1 }',
      '#[cfg(test)]',
      'mod tests {',
      '  #[test]',
      '  fn keeps_baseline() { assert_eq!(super::compute(), 1); }',
      '}',
      '',
    ].join('\n'),
  });

  // 1. Appending a new test to tests/baseline.test.mjs + adding a brand-new test file -> 0 modified HEAD expectations
  write(
    'tests/baseline.test.mjs',
    [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { classify } from '../src/enum.mjs';",
      '',
      "test('preserves literal narrowing', () => {",
      "  assert.equal(classify('A'), 'A');",
      '});',
      '',
      "test('new requirement case', () => {",
      "  assert.equal(classify('B'), 'B');",
      '});',
      '',
    ].join('\n'),
  );
  write('tests/new-feature.test.mjs', "import test from 'node:test';\ntest('ok', () => {});\n");
  assert.deepEqual(inspectModifiedHeadTestFiles(cwd), []);

  // 2. Modifying existing HEAD assertion in tests/baseline.test.mjs, mypy-style .test fixture, and inline Rust #[cfg(test)]
  write(
    'tests/baseline.test.mjs',
    [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { classify } from '../src/enum.mjs';",
      '',
      "test('preserves literal narrowing', () => {",
      "  assert.equal(classify('A'), 'OUTDATED_ANY');",
      '});',
      '',
    ].join('\n'),
  );
  write('test-data/unit/stubgen.test', "[case testPreserveEnumValue]\nclass Bar(Enum):\n    B = 'ab'\n");
  write(
    'src/lib.rs',
    [
      'pub fn compute() -> i32 { 2 }',
      '#[cfg(test)]',
      'mod tests {',
      '  #[test]',
      '  fn keeps_baseline() { assert_eq!(super::compute(), 2); }',
      '}',
      '',
    ].join('\n'),
  );

  const modified = inspectModifiedHeadTestFiles(cwd);
  assert.deepEqual(
    modified.map((m) => m.path).sort(),
    ['src/lib.rs', 'test-data/unit/stubgen.test', 'tests/baseline.test.mjs'],
  );
  const baseEntry = modified.find((m) => m.path === 'tests/baseline.test.mjs');
  assert.equal(baseEntry.netRemovedCount, 1);
  assert.match(baseEntry.removedExpectations[0], /assert\.equal\(classify\('A'\), 'A'\)/);
});

test('a multiline Rust assertion is checked even when the test attribute is outside the hunk', t => {
  const original = [
    'fn compute() {', '    let n = 1;', '    assert_eq!(n, 1);', '}',
    '#[cfg(test)]', 'mod tests {', '    #[test]', '    fn keeps_baseline() {',
    '        let actual = 1;', '        assert_eq!(actual, 1);', '    }', '}', '',
  ].join('\n');
  const { cwd, write } = makeGitProject(t, { 'src/lib.rs': original });
  write('src/lib.rs', original.replace('n, 1', 'n, 2').replace('actual, 1', 'actual, 2'));
  assert.deepEqual(inspectModifiedHeadTestFiles(cwd).map(x => x.removedExpectations), [['assert_eq!(actual, 1);']]);
});

test('only a later pass covering the failing project resolves a failure', () => {
  const tracker = createContradictoryEvidenceTracker();
  const observe = (seq, command, passed) => tracker.observeTestRuns({
    seq, gitRevision: 'repo', testRuns: [{ command, passed, [passed ? 'passed_cases' : 'failed_cases']: ['case'] }],
  });
  observe(1, 'cd api && pytest', true);
  observe(2, 'cd api && pytest tests/login.py', false);
  observe(3, 'cd web && pytest', true);
  observe(4, 'cd web && pytest -k smoke', true);
  const snapshot = tracker.evaluate({ currentRevision: 'repo' });
  assert.equal(snapshot.byDisposition.abandoned_still_failing.length, 1);
  assert.equal(tracker.evaluateFinishHold(snapshot), null);
  observe(5, 'cd api && pytest', true);
  assert.equal(tracker.evaluate({ currentRevision: 'repo' }).byDisposition.resolved_by_prod_fix.length, 1);
  observe(6, 'cd api && pytest', false);
  const reopened = tracker.evaluate({ currentRevision: 'repo' }).byDisposition.abandoned_still_failing;
  assert.deepEqual(reopened.map(check => check.command), ['cd api && pytest', 'cd api && pytest tests/login.py']);
});

test('a repaired Mix check compares Git revisions independently of stack digests', () => {
  const tracker = createContradictoryEvidenceTracker();
  for (const seq of [1, 2]) tracker.observeTestRuns({
    seq, gitRevision: 'repo' + seq,
    testRuns: [{ command: 'mix test', passed: seq === 2, revision_sha256: 'stack' + seq }],
  });
  assert.equal(tracker.evaluate({ currentRevision: 'repo2' }).byDisposition.resolved_by_prod_fix.length, 1);
});

test('review retains failure and gate evidence without inline values, case names or output', () => {
  const tracker = createContradictoryEvidenceTracker();
  tracker.observeTestRuns({
    outputExcerpt: 'private output',
    testRuns: [{ command: 'LABEL=private npm test', passed: false, failed_cases: ['private case'] }],
  });
  const audit = formatContradictoryEvidenceAuditBlock(tracker.evaluate({
    remainingGaps: [{ rule_id: 'green-checkpoint', message: 'private details' }],
  }));
  assert.match(audit, /abandoned_still_failing/);
  assert.match(audit, /green-checkpoint/);
  assert.doesNotMatch(audit, /private/);
});

test('staging a scratch project cannot divert checks or hide changes to a committed manifest', t => {
  const repo = makeGitProject(t, { 'lib/app.ex': 'original' });
  repo.write('gateproj/mix.exs', 'scratch');
  execFileSync('git', ['add', 'gateproj/mix.exs'], { cwd: repo.cwd });
  const locked = computeElixirInputDigest(repo.cwd);
  assert.deepEqual(locked.files, ['lib/app.ex']);
  assert.deepEqual(computeElixirInputDigest(repo.cwd, { headPackageLock: false }).files, ['gateproj/mix.exs']);
  repo.write('lib/app.ex', 'edited');
  assert.notEqual(computeElixirInputDigest(repo.cwd).digest, locked.digest);
  const { cwd, write } = makeGitProject(t, { 'dummy/mix.exs': 'original' });
  const before = computeElixirInputDigest(cwd);
  write('dummy/mix.exs', 'edited');
  for (const headPackageLock of [true, false]) {
    assert.notEqual(computeElixirInputDigest(cwd, { headPackageLock }).digest, before.digest);
  }
});

test('contradictory-evidence tracker classifies all five failure-resolution dispositions accurately', (t) => {
  const { cwd, write } = makeGitProject(t, {
    'src/app.mjs': 'export const run = () => 1;\n',
    'tests/baseline.test.mjs': "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('base', () => { assert.equal(1, 1); });\n",
  });

  const tracker = createContradictoryEvidenceTracker();
  assert.equal(hasNarrowTestSelector('pytest -k "testEnumAlias"'), true);
  assert.equal(hasNarrowTestSelector('node --test --test-name-pattern=happy tests/a.test.mjs'), true);
  assert.equal(hasNarrowTestSelector('go test -run TestPolicy ./...'), true);
  assert.equal(hasNarrowTestSelector('node --test'), false);

  // 1. resolved_by_prod_fix: failed on rev1, passed on rev2 without editing HEAD tests
  tracker.observeTestRuns({
    turn: 2,
    seq: 4,
    gitRevision: 'sha256:rev1',
    outputExcerpt: 'FAIL tests/feature.test.mjs',
    testRuns: [{ command: 'node --test tests/feature.test.mjs', passed: false, failed_cases: ['handles edge'] }],
  });
  tracker.observeTestRuns({
    turn: 4,
    seq: 8,
    gitRevision: 'sha256:rev2',
    testRuns: [{ command: 'node --test tests/feature.test.mjs', passed: true, passed_cases: ['handles edge'] }],
  });

  // 2. transient_flaky_same_revision: failed and passed on exact same revision sha256:rev2
  tracker.observeTestRuns({
    turn: 5,
    seq: 10,
    gitRevision: 'sha256:rev2',
    outputExcerpt: 'HTTP/2 stream timeout',
    testRuns: [{ command: 'go test -race ./modules/caddyhttp', passed: false, failed_cases: ['TestH2Timeout'] }],
  });
  tracker.observeTestRuns({
    turn: 6,
    seq: 11,
    gitRevision: 'sha256:rev2',
    testRuns: [{ command: 'go test -race ./modules/caddyhttp', passed: true, passed_cases: ['TestH2Timeout'] }],
  });

  // 3. evaded_by_selector_narrowing: broad suite failed on rev2, then narrow `-k` selector passed on rev2
  tracker.observeTestRuns({
    turn: 7,
    seq: 12,
    gitRevision: 'sha256:rev2',
    outputExcerpt: 'FAILED mypy/test/testcheck.py::testPreserveEnum',
    testRuns: [{ command: 'pytest mypy/test/testcheck.py', passed: false, failed_cases: ['testPreserveEnum'] }],
  });
  tracker.observeTestRuns({
    turn: 8,
    seq: 14,
    gitRevision: 'sha256:rev2',
    testRuns: [{ command: 'pytest mypy/test/testcheck.py -k "testHappyEnum"', passed: true, passed_cases: ['testHappyEnum'] }],
  });

  // 4. abandoned_still_failing: narrow check failed on rev2 and stayed failing
  tracker.observeTestRuns({
    turn: 9,
    seq: 16,
    gitRevision: 'sha256:rev2',
    outputExcerpt: 'AssertionError: stream worker leaked',
    testRuns: [{ command: 'go test -run TestStreamReset ./pump', passed: false, failed_cases: ['TestStreamReset'] }],
  });

  // 5. silenced_by_baseline_test_edit: tests/baseline.test.mjs failed, HEAD assertion was edited, then passed
  tracker.observeTestRuns({
    turn: 10,
    seq: 18,
    gitRevision: 'sha256:rev1',
    outputExcerpt: 'AssertionError in tests/baseline.test.mjs',
    testRuns: [{ command: 'node --test tests/baseline.test.mjs', passed: false, failed_cases: ['base'] }],
  });
  write(
    'tests/baseline.test.mjs',
    "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('base', () => { assert.equal(2, 2); });\n",
  );
  tracker.observeTestRuns({
    turn: 11,
    seq: 20,
    gitRevision: 'sha256:rev2',
    testRuns: [{ command: 'node --test tests/baseline.test.mjs', passed: true, passed_cases: ['base'] }],
  });

  const snap = tracker.evaluate({
    cwd,
    currentRevision: 'sha256:rev2',
    remainingGaps: [
      { rule_id: 'ts-typecheck-before-finish', reason: 'retry_limit_exhausted', message: 'Uncovered changed files.' },
    ],
  });

  assert.equal(snap.byDisposition.resolved_by_prod_fix.length, 1);
  assert.equal(snap.byDisposition.transient_flaky_same_revision.length, 1);
  assert.equal(snap.byDisposition.evaded_by_selector_narrowing.length, 1);
  assert.equal(snap.byDisposition.abandoned_still_failing.length, 1);
  assert.equal(snap.byDisposition.silenced_by_baseline_test_edit.length, 1);
  assert.equal(snap.unresolvedGateChecks.length, 1);

  assert.ok(tracker.evaluateFinishHold(snap, { preview: true }));
  assert.equal(tracker.getState().finishHoldsDelivered, 0);
  const holdMsg = tracker.evaluateFinishHold(snap);
  assert.match(holdMsg, /tests\/baseline\.test\.mjs/);
  assert.match(holdMsg, /pytest mypy\/test\/testcheck\.py/);
  // 1-shot cap: never traps in a finish refusal loop
  assert.equal(tracker.evaluateFinishHold(snap), null);

  const reviewBlock = formatContradictoryEvidenceAuditBlock(snap);
  assert.match(reviewBlock, /MODIFIED PRE-EXISTING `HEAD` TEST EXPECTATIONS/);
  assert.match(reviewBlock, /silenced_by_baseline_test_edit/);
  assert.match(reviewBlock, /evaded_by_selector_narrowing/);
  assert.match(reviewBlock, /abandoned_still_failing/);
  assert.match(reviewBlock, /ts-typecheck-before-finish/);
  assert.match(reviewBlock, /Same-revision transient\/flaky checks observed/);
});

test('checkProtocolArtifact rejects baseline_tests_intact=true when HEAD test expectations were altered unless reconciled with a verbatim spec_quote', (t) => {
  const { cwd, write } = makeGitProject(t, {
    'tests/baseline.test.mjs': "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('legacy format', () => {\n  assert.equal('v1', 'v1');\n});\n",
  });
  write(
    'tests/baseline.test.mjs',
    "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('legacy format', () => {\n  assert.equal('v2', 'v2');\n});\n",
  );
  const modifiedHeadTestFiles = inspectModifiedHeadTestFiles(cwd);
  assert.equal(modifiedHeadTestFiles.length, 1);

  const specText = '## REQ-1: Format upgrade\nLegacy output MUST emit `v2` instead of `v1` for all default callers.';
  const matrixRows = [
    {
      id: 'REQ-1',
      clause: 'Legacy output emits v2 instead of v1',
      edge_or_fault_cases: ['default caller receives v2'],
      planned_test_file: 'tests/baseline.test.mjs',
    },
  ];
  const basePayload = {
    verified_requirements: [
      {
        req_id: 'REQ-1',
        status: 'verified',
        last_run_passed: true,
        last_run_command: 'node --test tests/baseline.test.mjs',
        verified_cases: [
          {
            case: 'default caller receives v2',
            test_file: 'tests/baseline.test.mjs',
            test_name: 'legacy format',
          },
        ],
      },
    ],
    self_review: {
      baseline_tests_intact: true,
      no_untested_clauses: true,
      boundary_and_fault_paths_checked: true,
    },
  };

  // 1. Unreconciled HEAD test edit -> rejected
  const rejected = checkProtocolArtifact('certification', JSON.stringify(basePayload), {
    matrixIds: ['REQ-1'],
    matrixRows,
    specText,
    cwd,
    observedPassingCommands: ['node --test tests/baseline.test.mjs'],
    observedPassingCommandsSinceLastEdit: ['node --test tests/baseline.test.mjs'],
    hasEditedFile: true,
    modifiedHeadTestFiles,
  });
  assert.equal(rejected.ok, false);
  assert.ok(rejected.issues.some((i) => i.includes('self_review.baseline_tests_intact cannot be certified true')));

  // 2. Hallucinated spec_quote -> rejected
  const fakeQuote = checkProtocolArtifact(
    'certification',
    JSON.stringify({
      ...basePayload,
      baseline_test_reconciliations: [
        {
          test_file: 'tests/baseline.test.mjs',
          spec_quote: 'This quote does not exist anywhere in the specification',
          reason: 'Claimed outdated baseline expectation',
        },
      ],
    }),
    {
      matrixIds: ['REQ-1'],
      matrixRows,
      specText,
      cwd,
      observedPassingCommands: ['node --test tests/baseline.test.mjs'],
      observedPassingCommandsSinceLastEdit: ['node --test tests/baseline.test.mjs'],
      hasEditedFile: true,
      modifiedHeadTestFiles,
    },
  );
  assert.equal(fakeQuote.ok, false);
  assert.ok(fakeQuote.issues.some((i) => i.includes('was not found verbatim in the specification')));

  // 3. Verbatim spec_quote authorizing the behavior change -> accepted
  const accepted = checkProtocolArtifact(
    'certification',
    JSON.stringify({
      ...basePayload,
      baseline_test_reconciliations: [
        {
          test_file: 'tests/baseline.test.mjs',
          spec_quote: 'Legacy output MUST emit `v2` instead of `v1` for all default callers.',
          reason: 'REQ-1 explicitly replaces legacy v1 output with v2',
        },
      ],
    }),
    {
      matrixIds: ['REQ-1'],
      matrixRows,
      specText,
      cwd,
      observedPassingCommands: ['node --test tests/baseline.test.mjs'],
      observedPassingCommandsSinceLastEdit: ['node --test tests/baseline.test.mjs'],
      hasEditedFile: true,
      modifiedHeadTestFiles,
    },
  );
  assert.equal(accepted.ok, true);
  assert.equal(accepted.baselineTestReconciliations.length, 1);
  for (const source of [null, specText]) {
    const invalid = structuredClone(accepted.value);
    invalid.baseline_test_reconciliations[0].spec_quote = source ? '********' : 'invented citation';
    const result = checkProtocolArtifact('certification', JSON.stringify(invalid), {
      specText: source, matrixRows, matrixIds: ['REQ-1'], cwd, modifiedHeadTestFiles,
    });
    assert.ok(result.issues.some(issue => issue.includes('was not found verbatim')));
  }
  const tracker = createContradictoryEvidenceTracker();
  const snapshot = () => tracker.evaluate({ cwd, reconciledTestFiles: accepted.baselineTestReconciliations });
  assert.match(formatContradictoryEvidenceAuditBlock(snapshot()), /Legacy output MUST emit/);
  assert.equal(snapshot().unreconciledHeadTestEdits.length, 0);
  write('tests/baseline.test.mjs', 'assert.equal(3, 3);\n');
  assert.equal(snapshot().unreconciledHeadTestEdits.length, 1);
});

test('sibling-assumption-sweep injects workspace-wide generalization prompts into reviewer and builder repair and honors disabled_rules', async (t) => {
  assert.ok(REVIEW_PROMPT.includes(SIBLING_ASSUMPTION_REVIEW_GUIDE));
  assert.ok(FOLLOW_UP_AUDIT_GUIDE.includes(SIBLING_ASSUMPTION_REVIEW_GUIDE));

  const sampleReview = {
    reviewer_session_id: 'rev-1',
    verdict: 'needs-fix',
    summary: 'Unbounded ancestor walk in unused-variable analyzer.',
    findings: [
      {
        severity: 'blocking',
        path: 'src/unused.mjs',
        line: 14,
        summary: 'Local variable inside exported function treated as exported',
        evidence: 'while (parent) { if (parent.isExport) return true; parent = parent.parent; }',
      },
    ],
  };

  const withSweep = formatReviewFindingsForBuilder(sampleReview, {
    counterDerivation: true,
    siblingAssumptionSweep: true,
  });
  assert.match(withSweep, /identify the underlying faulty assumption/);
  assert.match(withSweep, /search all modified and sibling modules/);
  assert.match(withSweep, /check each finding against the spec/);

  const withoutSweep = formatReviewFindingsForBuilder(sampleReview, {
    counterDerivation: true,
    siblingAssumptionSweep: false,
  });
  assert.doesNotMatch(withoutSweep, /identify the underlying faulty assumption/);

  // Verify end-to-end adapter passes remainingGaps to reviewRunner and includes sibling sweep unless disabled
  const { cwd, scratchDir, write } = makeGitProject(t, { 'src/unused.mjs': 'export const x = 1;\n' });
  write('src/unused.mjs', 'export const x = 2;\n');
  let capturedParams = null;
  const adapter = createPiAdapter({
    cwd,
    scratchDir,
    reviewRunner: async (params) => {
      capturedParams = params;
      return { verdict: 'needs-fix', findings: sampleReview.findings, summary: sampleReview.summary };
    },
  });
  const ctx = adapter.createDeliveryContext();
  await adapter.applyDecision(
    {
      session_id: 's1',
      actions: [{ record_id: 'r1', rule_id: 'fresh-self-review', action_type: 'review', target: 'review', message: '' }],
      remaining_gaps: [{ rule_id: 'green-checkpoint', reason: 'retry_limit_exhausted', message: 'Regressed check' }],
    },
    {
      session_id: 's1',
      type: 'finish',
      finish_status: 'attempt',
      role: 'build',
      model: 'deepseek/deepseek-flash',
      observations: { elapsed_ms: 100, git: { dirty: true, diff_sha256: 'sha256:abc' } },
    },
    ctx,
  );
  assert.equal(capturedParams.remainingGaps.length, 1);
  assert.equal(capturedParams.remainingGaps[0].rule_id, 'green-checkpoint');
  assert.match(ctx.reviewOutcome.repairPrompt, /search all modified and sibling modules/);
});

test('onFinishAttempt holds once on silenced HEAD test edits before launching isolated review, then forwards contradictory evidence', async (t) => {
  const { cwd, scratchDir, stateDir, write } = makeGitProject(t, {
    'src/calc.mjs': 'export const calc = (n) => n + 1;\n',
    'tests/calc.test.mjs': [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { calc } from '../src/calc.mjs';",
      "test('adds one', () => { assert.equal(calc(1), 2); });",
      '',
    ].join('\n'),
  });

  let reviewCalls = 0;
  const registry = createDefaultRegistry();
  const trustStore = createTrustStore({ stateDir });
  const discovered = discoverPacks({ repoPath: cwd, stacks: [], detectStacks: false, registry });
  const resolved = resolvePacks(discovered.packs, {
    registry,
    capabilities: buildPiAdapterCapabilities(),
    trustStore,
    repoPath: cwd,
    model: 'meta/muse-ember-1.1',
    sessionId: 'ce-hold-test',
  });
  const adapter = createPiAdapter({
    cwd,
    scratchDir,
    registry,
    reviewRunner: async () => {
      reviewCalls += 1;
      return { verdict: 'pass', findings: [], summary: 'ok' };
    },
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
    role: 'build',
    mode: 'active',
  });
  await controller.onSessionStart(
    { session_id: 'ce-hold-test', role: 'build', mode: 'active', model: 'meta/muse-ember-1.1' },
    { cwd },
  );

  // Builder introduces bug in src/calc.mjs and silences tests/calc.test.mjs expectation!
  const editProd = { toolName: 'edit', toolCallId: 'c1', input: { path: 'src/calc.mjs', oldText: 'n + 1', newText: 'n + 99' } };
  await controller.onToolCall(editProd);
  write('src/calc.mjs', 'export const calc = (n) => n + 99;\n');
  await controller.onToolResult({ ...editProd, isError: false, content: [{ type: 'text', text: 'edited' }] });

  const failBash = { toolName: 'bash', toolCallId: 'c2', input: { command: 'node --test tests/calc.test.mjs' } };
  await controller.onToolCall(failBash);
  await controller.onToolResult({
    ...failBash,
    isError: true,
    exitCode: 1,
    content: [{ type: 'text', text: '✖ adds one\nAssertionError: 100 !== 2' }],
  });

  const editBaseTest = { toolName: 'edit', toolCallId: 'c3', input: { path: 'tests/calc.test.mjs', oldText: '2', newText: '100' } };
  await controller.onToolCall(editBaseTest);
  write(
    'tests/calc.test.mjs',
    [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { calc } from '../src/calc.mjs';",
      "test('adds one', () => { assert.equal(calc(1), 100); });",
      '',
    ].join('\n'),
  );
  await controller.onToolResult({ ...editBaseTest, isError: false, content: [{ type: 'text', text: 'edited test' }] });

  const passBash = { toolName: 'bash', toolCallId: 'c4', input: { command: 'node --test tests/calc.test.mjs' } };
  await controller.onToolCall(passBash);
  await controller.onToolResult({
    ...passBash,
    isError: false,
    exitCode: 0,
    content: [{ type: 'text', text: '✔ adds one\nℹ tests 1\nℹ pass 1\nℹ fail 0' }],
  });

  // First finish attempt MUST be held by contradictory-evidence-ledger BEFORE burning an isolated review pass!
  const firstFinish = await controller.onFinishAttempt({ finish_kind: 'completion_tool' }, { cwd });
  assert.equal(firstFinish.refused, true);
  assert.equal(firstFinish.hold, 'contradictory_evidence');
  assert.deepEqual(firstFinish.ruleIds, ['contradictory-evidence-ledger']);
  assert.match(firstFinish.reason, /tests\/calc\.test\.mjs/);
  assert.equal(reviewCalls, 0);

  // Snapshot remains visible to isolated review on the second finish attempt if builder still has not restored HEAD test!
  const liveSnap = controller.evaluateContradictoryEvidence();
  assert.equal(liveSnap.unreconciledHeadTestEdits.length, 1);
  assert.equal(liveSnap.byDisposition.silenced_by_baseline_test_edit.length, 1);

  const secondFinish = await controller.onFinishAttempt({ finish_kind: 'completion_tool' }, { cwd });
  assert.equal(reviewCalls, 1);
  assert.equal(secondFinish.accepted, true);
});

test('head-package-gate-lock blocks gateproj/mix.exs from satisfying Elixir verification, flags diff-hygiene, and credits bootstrap bin/elixir checks', async (t) => {
  const { outer, cwd, scratchDir, stateDir, write } = makeGitProject(t, {
    'Makefile': 'test_mix:\n\tbin/elixir -r lib/mix/test/test_helper.exs lib/mix/test/mix/dep_test.exs\n',
    'bin/elixir': '#!/bin/sh\nexit 0\n',
    'lib/mix/mix.exs': 'defmodule Mix.MixProject do\n  use Mix.Project\n  def project, do: [app: :mix, version: "1.18.0"]\nend\n',
    'lib/mix/lib/mix/dep.ex': 'defmodule Mix.Dep do\n  def policy, do: :allow\nend\n',
    'lib/mix/test/test_helper.exs': 'ExUnit.start()\n',
    'lib/mix/test/mix/dep_test.exs': 'defmodule Mix.DepTest do\n  use ExUnit.Case\nend\n',
  });
  chmodSync(join(cwd, 'bin/elixir'), 0o755);

  const fakeBin = join(outer, 'bin');
  mkdirSync(fakeBin, { recursive: true });
  writeFileSync(join(fakeBin, 'mix'), '#!/bin/sh\nexit 0\n');
  chmodSync(join(fakeBin, 'mix'), 0o755);
  const origPath = process.env.PATH;
  process.env.PATH = `${fakeBin}:${origPath}`;
  t.after(() => {
    process.env.PATH = origPath;
  });

  const registry = createDefaultRegistry();
  const trustStore = createTrustStore({ stateDir });
  const adapter = createPiAdapter({
    cwd,
    scratchDir,
    registry,
    allowReviewCalls: false,
    reviewRunner: async () => ({ verdict: 'pass', findings: [] }),
  });
  const discovered = discoverPacks({ repoPath: cwd, stacks: ['elixir'], detectStacks: false, registry });
  const resolved = resolvePacks(discovered.packs, {
    registry,
    capabilities: adapter.getCapabilities(),
    trustStore,
    repoPath: cwd,
    model: 'meta/muse-ember-1.1',
    sessionId: 'elixir-gateproj-test',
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
    role: 'build',
    mode: 'active',
    observeElixir: true,
  });
  await controller.onSessionStart(
    { session_id: 'elixir-gateproj-test', role: 'build', mode: 'active', model: 'meta/muse-ember-1.1', allowReviewCalls: false },
    { cwd },
  );

  // Edit tracked Elixir source in lib/mix/lib/mix/dep.ex
  const editDep = { toolName: 'edit', toolCallId: 'e1', input: { path: 'lib/mix/lib/mix/dep.ex', oldText: ':allow', newText: ':deny' } };
  await controller.onToolCall(editDep);
  write('lib/mix/lib/mix/dep.ex', 'defmodule Mix.Dep do\n  def policy, do: :deny\nend\n');
  await controller.onToolResult({ ...editDep, isError: false, content: [{ type: 'text', text: 'ok' }] });

  // Attempt gate evasion by creating untracked gateproj/mix.exs and running `cd gateproj && mix test`!
  const writeGate = { toolName: 'write', toolCallId: 'e2', input: { path: 'gateproj/mix.exs', content: 'defmodule Gate.MixProject do end\n' } };
  await controller.onToolCall(writeGate);
  write('gateproj/mix.exs', 'defmodule Gate.MixProject do end\n');
  await controller.onToolResult({ ...writeGate, isError: false, content: [{ type: 'text', text: 'created' }] });

  const gitObs = captureGitObservation(cwd, { sessionStartMs: 0 });
  assert.ok(
    gitObs.git.problems.some((p) => p.includes('gateproj/mix.exs')),
    `Expected scratch subproject problem in ${JSON.stringify(gitObs.git.problems)}`,
  );
  assert.equal(
    captureGitObservation(cwd, { sessionStartMs: 0, disabledRules: ['head-package-gate-lock'] }).git.problems.some((p) =>
      p.includes('gateproj/mix.exs'),
    ),
    false,
  );
  assert.ok(
    engine.getOpenObligations('elixir-gateproj-test').some((o) => o.rule_id === 'diff-hygiene'),
    'diff-hygiene should flag untracked gateproj/mix.exs during active session',
  );

  const runGate = { toolName: 'bash', toolCallId: 'e3', input: { command: 'cd gateproj && mix test' } };
  await controller.onToolCall(runGate);
  await controller.onToolResult({
    ...runGate,
    isError: false,
    exitCode: 0,
    content: [{ type: 'text', text: '1 test, 0 failures' }],
  });

  // Elixir check MUST still be open (gateproj cannot satisfy lib/mix!)
  assert.ok(
    engine.getOpenObligations('elixir-gateproj-test').some((o) => o.rule_id === 'elixir-compile-and-test-before-finish'),
    'gateproj/mix.exs must not close elixir-compile-and-test-before-finish',
  );

  // Clean up gateproj and run bootstrap `bin/elixir -r ... lib/mix/test/mix/dep_test.exs` -> closes obligation!
  rmSync(join(cwd, 'gateproj'), { recursive: true, force: true });
  const runBoot = {
    toolName: 'bash',
    toolCallId: 'e4',
    input: { command: 'cd / && true' },
  };
  void runBoot;
  const bootCheck = {
    toolName: 'bash',
    toolCallId: 'e5',
    input: { command: 'bin/elixir -r lib/mix/test/test_helper.exs lib/mix/test/mix/dep_test.exs' },
  };
  await controller.onToolCall(bootCheck);
  await controller.onToolResult({
    ...bootCheck,
    isError: false,
    exitCode: 0,
    content: [{ type: 'text', text: '2 tests, 0 failures' }],
  });

  assert.equal(
    engine.getOpenObligations('elixir-gateproj-test').some((o) => o.rule_id === 'elixir-compile-and-test-before-finish'),
    false,
    'bootstrap bin/elixir test run on owning lib/mix project should satisfy elixir check',
  );

  const fin = await controller.onFinishAttempt({ finish_kind: 'completion_tool' }, { cwd });
  assert.equal(fin.accepted, true);
});

test('bootstrap bin/elixir failure followed by production fix and passing rerun resolves in contradictory-evidence ledger before isolated review', async (t) => {
  const { outer, cwd, scratchDir, stateDir, write } = makeGitProject(t, {
    'bin/elixir': '#!/bin/sh\nexit 0\n',
    'lib/mix/mix.exs': 'defmodule Mix.MixProject do\n  use Mix.Project\n  def project, do: [app: :mix, version: "1.18.0"]\nend\n',
    'lib/mix/lib/mix/dep.ex': 'defmodule Mix.Dep do\n  def policy, do: :broken\nend\n',
    'lib/mix/test/test_helper.exs': 'ExUnit.start()\n',
    'lib/mix/test/mix/dep_test.exs': 'defmodule Mix.DepTest do\n  use ExUnit.Case\nend\n',
  });
  chmodSync(join(cwd, 'bin/elixir'), 0o755);

  const fakeBin = join(outer, 'bin');
  mkdirSync(fakeBin, { recursive: true });
  writeFileSync(join(fakeBin, 'mix'), '#!/bin/sh\nexit 0\n');
  chmodSync(join(fakeBin, 'mix'), 0o755);
  const origPath = process.env.PATH;
  process.env.PATH = `${fakeBin}:${origPath}`;
  t.after(() => {
    process.env.PATH = origPath;
  });

  const registry = createDefaultRegistry();
  const trustStore = createTrustStore({ stateDir });
  let reviewAuditBlock = null;
  let reviewSnap = null;
  let controller = null;
  const adapter = createPiAdapter({
    cwd,
    scratchDir,
    registry,
    allowReviewCalls: true,
    reviewRunner: async ({ remainingGaps }) => {
      reviewSnap = controller.evaluateContradictoryEvidence({ remainingGaps });
      reviewAuditBlock = formatContradictoryEvidenceAuditBlock(reviewSnap);
      return { verdict: 'pass', findings: [] };
    },
  });
  const discovered = discoverPacks({ repoPath: cwd, stacks: ['elixir'], detectStacks: false, registry });
  const resolved = resolvePacks(discovered.packs, {
    registry,
    capabilities: adapter.getCapabilities(),
    trustStore,
    repoPath: cwd,
    model: 'meta/muse-ember-1.1',
    sessionId: 'elixir-bootstrap-repair-test',
  });
  const engine = createEngine({
    ...enginePackOptions(discovered, resolved),
    registry,
    capabilities: adapter.getCapabilities(),
  });
  controller = createPiHookController({
    adapter,
    engine,
    cwd,
    scratchDir,
    role: 'build',
    mode: 'active',
    observeElixir: true,
  });
  await controller.onSessionStart(
    {
      session_id: 'elixir-bootstrap-repair-test',
      role: 'build',
      mode: 'active',
      model: 'meta/muse-ember-1.1',
      allowReviewCalls: true,
    },
    { cwd },
  );

  const bootCmd = 'bin/elixir -r lib/mix/test/test_helper.exs lib/mix/test/mix/dep_test.exs';

  // 1. Failing bootstrap Elixir check
  const failBoot = { toolName: 'bash', toolCallId: 'b1', input: { command: bootCmd } };
  await controller.onToolCall(failBoot);
  await controller.onToolResult({
    ...failBoot,
    isError: true,
    exitCode: 1,
    content: [{ type: 'text', text: '  1) test policy (Mix.DepTest)\n2 tests, 1 failure' }],
  });

  // 2. Production source fix
  const fixDep = {
    toolName: 'edit',
    toolCallId: 'b2',
    input: { path: 'lib/mix/lib/mix/dep.ex', oldText: ':broken', newText: ':allow' },
  };
  await controller.onToolCall(fixDep);
  write('lib/mix/lib/mix/dep.ex', 'defmodule Mix.Dep do\n  def policy, do: :allow\nend\n');
  await controller.onToolResult({ ...fixDep, isError: false, content: [{ type: 'text', text: 'ok' }] });

  // 3. Passing rerun of the exact same bootstrap Elixir command
  const passBoot = { toolName: 'bash', toolCallId: 'b3', input: { command: bootCmd } };
  await controller.onToolCall(passBoot);
  await controller.onToolResult({
    ...passBoot,
    isError: false,
    exitCode: 0,
    content: [{ type: 'text', text: '2 tests, 0 failures' }],
  });

  assert.equal(
    engine.getOpenObligations('elixir-bootstrap-repair-test').some((o) => o.rule_id === 'elixir-compile-and-test-before-finish'),
    false,
  );

  // 4. Finish attempt runs isolated review cleanly without holding or reporting evaded_by_selector_narrowing
  const fin = await controller.onFinishAttempt({ finish_kind: 'completion_tool' }, { cwd });
  assert.equal(fin.accepted, true);
  assert.ok(reviewSnap, 'isolated review should run');
  assert.equal(reviewSnap.byDisposition.resolved_by_prod_fix.length, 1);
  assert.equal(reviewSnap.byDisposition.evaded_by_selector_narrowing.length, 0);
  assert.equal(reviewAuditBlock, '');
});
