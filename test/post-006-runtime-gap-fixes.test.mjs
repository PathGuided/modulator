import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import {
  analyzeSnapshotRollbackFidelity,
  buildFindingPeerReaderAnnotations,
  buildLateSpecFinishHold,
  buildLateSpecRecallNote,
  createContradictoryEvidenceTracker,
  createPiAdapter,
  createPiHookController,
  createRepairReproGate,
  createVerificationIntegrityTracker,
  extractProbeAssertionLines,
  extractTestRunObservation,
  findingTouchesLookupTraversalOrBranch,
  inspectModifiedHeadTestFiles,
  invokesTestRunner,
  isTestOrProbeCommand,
} from '../src/adapters/pi/index.mjs';
import { isVacuousBlockingFinding } from '../src/adapters/pi/spawn-review.mjs';
import { piStudyOptions } from '../src/adapters/pi/study.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { createTrustStore, discoverPacks, enginePackOptions, resolvePacks } from '../src/packs/index.mjs';
import { parseJvmTestInvocation, readTestSummary } from '../src/shell-command.mjs';
import { compactOutput } from '../src/transforms/compact-output.mjs';

function makeRepo(t, files = {}) {
  const outer = realpathSync.native(mkdtempSync(join(tmpdir(), 'mod-p006-')));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const cwd = join(outer, 'repo');
  const scratchDir = join(outer, 'scratch');
  const workbenchDir = join(outer, 'workbench');
  const stateDir = join(outer, 'state');
  mkdirSync(cwd, { recursive: true });
  mkdirSync(scratchDir, { recursive: true });
  mkdirSync(workbenchDir, { recursive: true });
  mkdirSync(stateDir, { recursive: true });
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
  return { outer, cwd, scratchDir, workbenchDir, stateDir, write };
}

test('P0-1 (OPA T162-T163 & 008 Sec 3): peer caller expansion retains distinct call sites per file with 1-line snippets, and multi-range sed compaction preserves every requested slice with explicit omission ranges', (t) => {
  const { cwd } = makeRepo(t, {
    'v1/repl/repl.go': [
      'package repl',
      'func load(b *Bundle) {',
      '  mods := b.ParsedModules("repl")',
      '  _ = mods',
      '}',
    ].join('\n'),
    'cmd/deps.go': [
      'package cmd',
      'func runDeps(loader *Loader, bundles map[string]*Bundle) {',
      '  // First occurrence: intentional raw data-file loader',
      '  raw := loader.ParsedModules("")',
      '  _ = raw',
      '  for path, b := range bundles {',
      '    // Second occurrence: independent bundle loop with different receiver and argument',
      '    maps.Copy(modules, b.ParsedModules(path))',
      '  }',
      '}',
    ].join('\n'),
    'cmd/check.go': [
      'package cmd',
      'func runCheck(b *Bundle) {',
      '  _ = b.ParsedModules("check")',
      '}',
    ].join('\n'),
  });

  const annotations = buildFindingPeerReaderAnnotations(
    [
      {
        severity: 'blocking',
        path: 'v1/repl/repl.go',
        line: 3,
        summary: 'Raw b.ParsedModules("repl") bypasses visibility resolution.',
      },
    ],
    cwd,
  );
  const note = annotations.get(0) ?? '';
  assert.match(note, /cmd\/deps\.go:4 \(`raw := loader\.ParsedModules\(""\)\`\)/);
  assert.match(note, /cmd\/deps\.go:8 \(`maps\.Copy\(modules, b\.ParsedModules\(path\)\)`\)/);
  assert.match(note, /cmd\/check\.go:3/);

  // Multi-range `sed -n` output compaction under fixed 120-line / 8192-byte budget (exact OPA T163 geometry: 46 + 31 + 31 + 31 = 139 lines)
  const makeRangeLines = (prefix, count, specialIdx = -1, specialText = '') =>
    Array.from({ length: count }, (_, i) => {
      if (i === specialIdx) return specialText;
      if (i % 6 === 2) return '';
      if (i % 6 === 5) return '\t}';
      return `\t${prefix}_line_${i + 1} := step(${i + 1})`;
    });

  const range1 = makeRangeLines('check', 46); // cmd/check.go:100-145
  const range2 = makeRangeLines(
    'deps',
    31,
    25, // line 145 in 120..150
    '\t\tmaps.Copy(modules, b.ParsedModules(path))',
  );
  range2[24] = '\tfor path, b := range result.Bundles {';
  const range3 = makeRangeLines('refactor', 31); // cmd/refactor.go:120-150
  const range4 = makeRangeLines('discovery', 31); // v1/plugins/discovery/discovery.go:530-560
  const combinedText = [...range1, ...range2, ...range3, ...range4].join('\n');
  assert.equal(combinedText.split('\n').length, 139);

  const compacted = compactOutput(
    {
      tool: 'bash',
      command:
        "cd /work && sed -n '100,145p' cmd/check.go && sed -n '120,150p' cmd/deps.go && sed -n '120,150p' cmd/refactor.go && sed -n '530,560p' v1/plugins/discovery/discovery.go",
      text: combinedText,
      exit_code: 0,
      is_error: false,
    },
    { max_lines: 120, max_bytes: 8192 },
  );

  assert.equal(compacted.changed, true);
  assert.ok(compacted.output_lines <= 120, `expected <= 120 lines, got ${compacted.output_lines}`);
  assert.ok(compacted.output_bytes <= 8192, `expected <= 8192 bytes, got ${compacted.output_bytes}`);
  // Every requested range has an explicit header, the decisive middle call + branch survive, and omitted sub-ranges are labeled!
  assert.match(compacted.text, /\[range 1\/4: cmd\/check\.go:100-145\]/);
  assert.match(compacted.text, /\[range 2\/4: cmd\/deps\.go:120-150\]/);
  assert.match(compacted.text, /\[range 3\/4: cmd\/refactor\.go:120-150\]/);
  assert.match(compacted.text, /\[range 4\/4: v1\/plugins\/discovery\/discovery\.go:530-560\]/);
  assert.match(compacted.text, /for path, b := range result\.Bundles \{/);
  assert.match(compacted.text, /maps\.Copy\(modules, b\.ParsedModules\(path\)\)/);
  assert.match(compacted.text, /\[\.\.\. omitted /);
});

// node --test --test-name-pattern='sed ranges' test/post-006-runtime-gap-fixes.test.mjs
test('sed ranges share both budgets and avoid guessed file boundaries after early EOF', () => {
  const paths = ['a.go', 'b.go', 'c.go', 'd.go'];
  const command = paths.map(path => "sed -n '1,80p' " + path).join(' && ');
  const compact = lines => compactOutput({ command, text: lines.join('\n') + '\n' }, { max_lines: 120, max_bytes: 8192 });
  for (const long of [true, false]) {
    const lines = paths.flatMap(path => Array.from({ length: 80 }, (_, i) =>
      long ? path + '.call("' + 'x'.repeat(110) + '")' : i % 3 === 0 ? path + '.call()' : ''));
    const result = compact(lines);
    assert.ok(result.output_lines <= 120 && result.output_bytes <= 8192);
    paths.forEach((path, i) => {
      assert.ok(result.text.includes('[range ' + (i + 1) + '/4: ' + path + ':1-80]\n' + path + '.call('));
    });
    assert.doesNotMatch(compact(lines.slice(1)).text, /\[range /);
  }
});

test('P0-2 (OPA T180): placeholder and empty blocking findings trigger correction requests while concise findings with real harm/evidence are retained', async (t) => {
  // 1. Unit checks on `isVacuousBlockingFinding`
  assert.equal(
    isVacuousBlockingFinding(
      {
        severity: 'blocking',
        path: 'v1/bundle/layers.go',
        line: 708,
        summary: 'placeholder',
        detail: 'placeholder',
        evidence: 'for _, r := range mod.Rules {',
      },
      0,
    ),
    true,
  );
  assert.equal(
    isVacuousBlockingFinding(
      {
        severity: 'blocking',
        path: 'src/app.ts',
        line: 3,
        summary: 'Finding 1',
      },
      0,
    ),
    true,
  );
  // Concise finding with no title (`Finding 1`) but real defect explanation in `evidence` or `harm` MUST be retained
  assert.equal(
    isVacuousBlockingFinding(
      {
        severity: 'blocking',
        path: 'src/app.ts',
        summary: 'Finding 1',
        evidence: 'The handler returns before closing the file descriptor.',
      },
      0,
    ),
    false,
  );
  assert.equal(
    isVacuousBlockingFinding(
      {
        severity: 'blocking',
        path: 'src/app.ts',
        summary: 'placeholder',
        harm: 'Panics when bundle manifest has nil roots.',
      },
      0,
    ),
    false,
  );

  // 2. End-to-end reviewer controller refuses placeholder verdict on first attempt (`findingDetailRequest`)
  const { cwd, scratchDir, stateDir } = makeRepo(t, {
    'v1/bundle/layers.go': 'package bundle\nfunc hidden() {}\n',
  });
  const registry = createDefaultRegistry();
  const trustStore = createTrustStore({ stateDir });
  const adapter = createPiAdapter({
    cwd,
    scratchDir,
    registry,
    allowReviewCalls: true,
    reviewRunner: async () => ({ verdict: 'pass', findings: [] }),
  });
  const discovered = discoverPacks({ repoPath: cwd, stacks: [], detectStacks: false, registry });
  const resolved = resolvePacks(discovered.packs, {
    registry,
    capabilities: adapter.getCapabilities(),
    trustStore,
    repoPath: cwd,
    model: 'deepseek/deepseek-flash',
    sessionId: 'opa-t180-review',
  });
  const engine = createEngine({
    ...enginePackOptions(discovered, resolved),
    registry,
    capabilities: adapter.getCapabilities(),
  });
  const reviewController = createPiHookController({
    adapter,
    engine,
    cwd,
    scratchDir,
    role: 'review',
    mode: 'active',
    reviewDepth: 1,
  });
  await reviewController.onSessionStart(
    { session_id: 'opa-t180-review', role: 'review', mode: 'active', review_depth: 1, model: 'deepseek/deepseek-flash' },
    { cwd },
  );

  const diffRead = { toolName: 'bash', toolCallId: 'r-diff', input: { command: 'git diff' } };
  await reviewController.onToolCall(diffRead);
  await reviewController.onToolResult({ ...diffRead, isError: false, exitCode: 0, content: [{ type: 'text', text: '' }] });

  const placeholderAttempt = await reviewController.onFinishAttempt({
    finish_kind: 'review_verdict',
    verdict: 'needs-fix',
    review_result: {
      reviewer_session_id: 'opa-t180-review',
      verdict: 'needs-fix',
      findings: [
        {
          severity: 'blocking',
          path: 'v1/bundle/layers.go',
          line: 2,
          summary: 'placeholder',
          detail: 'placeholder',
          evidence: 'func hidden() {}',
        },
      ],
      summary: 'placeholder',
      error: null,
    },
  });
  assert.equal(placeholderAttempt.accepted, false);
  assert.equal(placeholderAttempt.refused, true);
  assert.match(placeholderAttempt.reason ?? '', /Explain what goes wrong in blocking finding 1/);
});

test('P0-3 (Spring): module-qualified Gradle tasks are recognized across observations, repair-repro-gate, and verification-integrity while piped BUILD FAILED outputs are never trusted as passes', (t) => {
  const { cwd } = makeRepo(t, {
    'spring-context/src/main/java/org/springframework/context/governance/PredictedAdvisor.java':
      'package org.springframework.context.governance;\npublic class PredictedAdvisor {}\n',
  });

  const qualifiedCmd =
    "cd /work && ./gradlew :spring-context:test --tests 'org.springframework.context.governance.GovernanceReviewRegressionTests' --offline --no-daemon 2>&1 | tee /tmp/reviewfail2.log | tail -200";
  const compileOnlyCmd =
    'cd /work && ./gradlew :spring-context:compileJava --offline --no-daemon 2>&1 | tee /tmp/build.log | tail -160';

  // 1. Direct token parser distinguishes `:spring-context:test` from `:spring-context:compileJava` and `-x test`
  const parsed = parseJvmTestInvocation([
    './gradlew',
    ':spring-context:test',
    '--tests',
    'org.springframework.context.governance.GovernanceReviewRegressionTests',
    '--offline',
  ]);
  assert.deepEqual(parsed, {
    runner: 'gradle',
    tasks: [':spring-context:test'],
    modules: ['spring-context'],
    selectors: ['org.springframework.context.governance.GovernanceReviewRegressionTests'],
  });
  assert.equal(parseJvmTestInvocation(['./gradlew', ':spring-context:compileJava', '--offline']), null);
  assert.equal(parseJvmTestInvocation(['./gradlew', ':spring-context:test', '-x', 'test']), null);
  assert.equal(parseJvmTestInvocation(['./gradlew', ':spring-context:test', '--dry-run']), null);

  // 2. `isTestOrProbeCommand` & `invokesTestRunner` recognize unpiped and module-qualified Gradle commands
  assert.equal(isTestOrProbeCommand(qualifiedCmd), true);
  assert.equal(isTestOrProbeCommand(compileOnlyCmd), false);
  assert.equal(
    invokesTestRunner(
      "./gradlew :spring-context:test --tests 'org.springframework.context.governance.GovernanceSmokeTests'",
      cwd,
    ),
    true,
  );
  assert.equal(invokesTestRunner('./gradlew :spring-context:compileJava', cwd), false);

  // 3. Piped Gradle run returning exitCode 0 with `BUILD FAILED` is classified as `passed: false` (never a pass!)
  const failedGradleTail = [
    '6 tests completed, 4 failed',
    '> Task :spring-context:test FAILED',
    'FAILURE: Build failed with an exception.',
    'BUILD FAILED in 52s',
    '50 actionable tasks: 8 executed, 42 up-to-date',
  ].join('\n');
  assert.equal(readTestSummary(failedGradleTail.split('\n')), false);
  const obsFail = extractTestRunObservation({
    command: qualifiedCmd,
    exitCode: 0,
    isError: false,
    outputText: failedGradleTail,
  });
  assert.equal(obsFail?.passed, false);

  // Compile-only Gradle failure does NOT create a test_run observation
  assert.equal(
    extractTestRunObservation({
      command: compileOnlyCmd,
      exitCode: 0,
      outputText: 'BUILD FAILED in 12s',
    }),
    null,
  );

  // 4. `repair-repro-gate` treats piped `BUILD FAILED` (with shell exitCode 0) as a valid failing reproduction for `PredictedAdvisor.java`!
  const gate = createRepairReproGate();
  gate.beginRepairRound(1);
  gate.observeCommandResult({
    cwd,
    command: qualifiedCmd,
    exitCode: 0,
    isError: false,
    outputText: failedGradleTail,
  });
  assert.equal(gate.getCurrentRoundStats().failingProbes, 1);
  assert.equal(gate.getCurrentRoundStats().passingProbes, 0);
  const blockDecision = gate.checkToolCall({
    cwd,
    toolName: 'edit',
    pathVal: 'spring-context/src/main/java/org/springframework/context/governance/PredictedAdvisor.java',
  });
  assert.equal(blockDecision, null);
});

// node --test --test-name-pattern='skipped JVM' test/post-006-runtime-gap-fixes.test.mjs
test('skipped JVM tasks and empty suites cannot establish a passing check', () => {
  for (const command of ['gradle test --dry-run', './gradlew :app:test -x test', './gradlew check -x test', 'mvn test -DskipTests']) {
    assert.equal(invokesTestRunner(command), false, command);
    assert.equal(isTestOrProbeCommand(command), false, command);
  }
  const gate = createRepairReproGate();
  gate.beginRepairRound(1);
  for (const [command, outputText] of [
    ['./gradlew :app:test', '> Task :app:test NO-SOURCE\nBUILD SUCCESSFUL in 2s'],
    ['mvn test', '[INFO] Tests run: 0, Failures: 0\n[INFO] BUILD SUCCESS'],
  ]) {
    assert.equal(extractTestRunObservation({ command, exitCode: 0, outputText }).passed, null);
    gate.observeCommandResult({ command, exitCode: 0, outputText });
  }
  assert.equal(gate.getCurrentRoundStats().passingProbes, 0);
  assert.equal(gate.getCurrentRoundStats().failingProbes, 0);
  const outputText = '> Task :app:processTestResources NO-SOURCE\n> Task :app:test\nBUILD SUCCESSFUL in 2s';
  assert.equal(extractTestRunObservation({ command: './gradlew :app:test', exitCode: 0, outputText }).passed, true);
});

test('P0-4 (Caddy T123 & T101-T103): quoted "with comment" in finding evidence does not suppress repair preservation, and pre-F0 spec reread prompts working-example preservation', (t) => {
  const { cwd } = makeRepo(t, {
    'policy_server.go': [
      'package policy',
      'func decide(mode string) bool {',
      '  if mode == "abort" {',
      '    return true',
      '  } else {',
      '    return false',
      '  }',
      '}',
    ].join('\n'),
  });

  const findingWithQuotedComment = {
    severity: 'blocking',
    path: 'policy_server.go',
    line: 3,
    summary: 'Fallback decision skips budget propagation when mode defaults.',
    evidence: 'policy_server.go:3: branch handles abort mode with comment explaining fallback',
    harm: 'Subsequent routes bypass active depth check.',
  };
  // Must return `true` BOTH without a checkout anchor and with a branch anchor!
  assert.equal(findingTouchesLookupTraversalOrBranch(findingWithQuotedComment, null), true);
  assert.equal(findingTouchesLookupTraversalOrBranch(findingWithQuotedComment, cwd), true);

  // Genuine static-only findings still return `false`
  assert.equal(
    findingTouchesLookupTraversalOrBranch(
      {
        severity: 'blocking',
        summary: 'Missing pub use crate::diagnostics::TextEditError re-export.',
      },
      null,
    ),
    false,
  );
  assert.equal(
    findingTouchesLookupTraversalOrBranch(
      {
        severity: 'minor',
        summary: 'Fix outdated comment above helper.',
      },
      null,
    ),
    false,
  );

  const recallNote = buildLateSpecRecallNote({ specPath: 'spec.md', lastReadTurn: 1, currentTurn: 40 });
  const holdNote = buildLateSpecFinishHold({ specPath: 'spec.md', lastReadTurn: 1, currentTurn: 101 });
  assert.match(recallNote, /Preserve already-passing examples/);
  assert.match(holdNote, /preserve that passing example/i);
});

test('P0-5 (mypy T160->T209): contradictory-evidence fires a delta hold on newly modified inline diagnostic expectations without repeating already-warned edits, and probe-ratchet extracts reveal_type/# N: lines', (t) => {
  const { cwd, write } = makeRepo(t, {
    'test-data/unit/check-enum.test': [
      '[case testEnumBasic]',
      'reveal_type(truth.value) # N: Revealed type is "builtins.int"',
      '',
      '[case testEnumValueInhomogeneous]',
      'reveal_type(truth.value) # N: Revealed type is "Any"',
      '# NOTE: ordinary comment should not count as an assertion',
    ].join('\n'),
  });

  // 1. `extractProbeAssertionLines` captures `reveal_type(...) # N:` and `# E:` while ignoring `# NOTE:`
  const extracted = extractProbeAssertionLines(
    [
      'reveal_type(truth.value) # N: Revealed type is "Any"',
      'x = bad()  # E: Incompatible types in assignment',
      'const y = 1; // @ts-expect-error invalid assignment',
      '# NOTE: ordinary comment',
    ].join('\n'),
  );
  assert.equal(extracted.length, 3);
  assert.ok(extracted[0].includes('Revealed type is "Any"'));

  // 2. T160: first intentional baseline edit triggers Hold 1
  write(
    'test-data/unit/check-enum.test',
    [
      '[case testEnumBasic]',
      'reveal_type(truth.value) # N: Revealed type is "Literal[1]"',
      '',
      '[case testEnumValueInhomogeneous]',
      'reveal_type(truth.value) # N: Revealed type is "Any"',
      '# NOTE: ordinary comment should not count as an assertion',
    ].join('\n'),
  );
  const tracker = createContradictoryEvidenceTracker();
  const snap1 = tracker.evaluate({ cwd, baseRef: 'HEAD', currentRevision: 'rev1' });
  const hold1 = tracker.evaluateFinishHold(snap1);
  assert.ok(hold1);
  assert.match(hold1, /builtins\.int/);

  // Re-evaluating with NO new baseline edits MUST NOT nag again for the already-warned `builtins.int` change
  const snapSame = tracker.evaluate({ cwd, baseRef: 'HEAD', currentRevision: 'rev1b' });
  assert.equal(tracker.evaluateFinishHold(snapSame), null);

  // 3. T209: during repair, builder edits `testEnumValueInhomogeneous` (`Any` -> `Literal['True']? | Literal[0]?`) in the SAME file!
  write(
    'test-data/unit/check-enum.test',
    [
      '[case testEnumBasic]',
      'reveal_type(truth.value) # N: Revealed type is "Literal[1]"',
      '',
      '[case testEnumValueInhomogeneous]',
      'reveal_type(truth.value) # N: Revealed type is "Union[Literal[\'True\']?, Literal[0]?]"',
      '# NOTE: ordinary comment should not count as an assertion',
    ].join('\n'),
  );
  const modified = inspectModifiedHeadTestFiles(cwd, { baseRef: 'HEAD' });
  assert.equal(modified.length, 1);
  assert.equal(modified[0].netRemovedCount, 2);

  const snap2 = tracker.evaluate({ cwd, baseRef: 'HEAD', currentRevision: 'rev2' });
  const hold2 = tracker.evaluateFinishHold(snap2);
  assert.ok(hold2, 'expected delta hold for newly altered testEnumValueInhomogeneous expectation');
  assert.match(hold2, /1 newly altered\/removed pre-existing expectation/);
  assert.match(hold2, /Revealed type is \\"Any\\"/);
  assert.doesNotMatch(hold2, /builtins\.int/);
});

test('P0-6 (MikroORM 006): snapshot-rollback-fidelity independently flags partial composite-ID array maps, credits loaded @Embedded mutations and class getters read after failed flush, and rejects unrelated getters', () => {
  // 1. Partial composite-ID mapping (`id.map(item => item.getValue())`) triggers independently of collection diffing,
  //    unrelated getter + `rollback()` + `queries.length === 0` gets NO accessor credit,
  //    and loaded `@Embeddable` entity (`em.findOneOrFail(Profile, 1)` -> `p.address.note = ...`) GETS embedded credit!
  const diff = [
    '+++ b/packages/core/src/unit-of-work/TransactionJournal.ts',
    '+function snapshotIdentifier(id: EntityIdentifier[]) {',
    '+  return { isArray: true, values: id.map(item => item.getValue()) };',
    '+}',
    '+export class TransactionJournal {',
    '+  snapshotEntity(entity: any) {',
    '+    return Object.getOwnPropertyDescriptor(entity, "rel");',
    '+  }',
    '+  cloneSnapshotValue(v: any) {',
    '+    return isPlainObject(v) ? { ...v } : v;',
    '+  }',
    '+  rollback() { return this.snapshotEntity({}); }',
    '+}',
    '+++ b/tests/rollback-pending.sqlite.test.ts',
    '+@Embeddable()',
    '+class Address {',
    '+  city = "Old";',
    '+  note = "OldNote";',
    '+  get label(): string { return this.city; }',
    '+}',
    '+@Entity()',
    '+class Profile {',
    '+  @Embedded(() => Address)',
    '+  address!: Address;',
    '+}',
    '+test("loaded embeddable rollback and unrelated getter", async () => {',
    '+  const p = await em.findOneOrFail(Profile, 1);',
    '+  p.address.note = "Mutated";',
    '+  await em.rollback();',
    '+  expect(p.address.note).toBe("OldNote");',
    '+  const queries: string[] = [];',
    '+  expect(queries).toHaveLength(0);',
    '+});',
  ].join('\n');

  const res = analyzeSnapshotRollbackFidelity({ diffText: diff });
  assert.equal(res.triggered, true);
  // Loaded `@Embedded` `Address` IS credited (`embedded_class_instance_isolation` absent!),
  // while `accessor_property_delete_restore` (unrelated getter, no failed flush) AND `partial_composite_identifier` ARE flagged!
  assert.equal(res.missingChecks.includes('embedded_class_instance_isolation'), false);
  assert.equal(res.missingChecks.includes('accessor_property_delete_restore'), true);
  assert.equal(res.missingChecks.includes('partial_composite_identifier'), true);

  // 2. Class-outside-test getter asserted after a FAILED flush + `[1, undefined]` composite key test clears both!
  const clearedDiff = [
    diff,
    '+class NodeEntity {',
    '+  private _friend?: NodeEntity;',
    '+  get friend() { return this._friend; }',
    '+}',
    '+test("failed flush restores deleted public getter and partial composite key [1, undefined]", async () => {',
    '+  const n = new NodeEntity();',
    '+  const partialPk = [1, undefined];',
    '+  await expect(em.flush()).rejects.toThrow();',
    '+  expect(n.friend).toBeUndefined();',
    '+  expect(partialPk).toHaveLength(2);',
    '+});',
  ].join('\n');

  const cleared = analyzeSnapshotRollbackFidelity({ diffText: clearedDiff });
  assert.equal(cleared.triggered, false);
  assert.deepEqual(cleared.missingChecks, []);

  const beforeOnly = clearedDiff.replace(
    'await expect(em.flush()).rejects.toThrow();\n+  expect(n.friend).toBeUndefined();',
    'expect(n.friend).toBeUndefined();\n+  await expect(em.flush()).rejects.toThrow();',
  );
  assert.deepEqual(analyzeSnapshotRollbackFidelity({ diffText: beforeOnly }).missingChecks,
    ['accessor_property_delete_restore']);

  // 3. Also verify against the real MikroORM 006 candidate.patch if available locally in tmp-analysis
  const realMikro006 =
    '/Users/ryanmahoney/tmp-analysis/run-2026-12-30-5/machine-1/deepseek-flash/ts-mikro-orm-rollback-state/p2-default-pack/ts-mikro-orm-rollback-state/p2-default-pack-1/candidate.patch';
  if (existsSync(realMikro006)) {
    const realAnalysis = analyzeSnapshotRollbackFidelity({
      diffText: readFileSync(realMikro006, 'utf8'),
    });
    assert.equal(realAnalysis.triggered, true);
    assert.equal(realAnalysis.missingChecks.includes('embedded_class_instance_isolation'), false);
    assert.equal(realAnalysis.missingChecks.includes('accessor_property_delete_restore'), true);
    assert.equal(realAnalysis.missingChecks.includes('partial_composite_identifier'), true);
  }
});

test('P0-7 (Meson T210-T211 & 008 Sec 1): verification-integrity satisfies all 5 dependency-substitution fixtures across computed destinations, cleanup, unrelated tests, and clean reruns', (t) => {
  const { cwd } = makeRepo(t, {
    'mesonbuild/coredata.py': 'def parse(): return True\n',
    'run_meson_command_tests.py': 'def test_meson_installed(): assert True\n',
    'unittests/optiontests.py': 'def test_opts(): assert True\n',
  });

  // Fixture 3: Runner cache writes & read-only package-path queries produce ZERO substitution warnings
  const cleanTracker = createVerificationIntegrityTracker();
  const queryOnly = cleanTracker.observeToolResult({
    cwd,
    toolName: 'bash',
    command: '/work/.venv/bin/python -c "import site; print(site.getsitepackages()[0])"',
    passed: true,
  });
  assert.equal(queryOnly.taintedVerification, false);
  const cacheOnly = cleanTracker.observeToolResult({
    cwd,
    toolName: 'bash',
    command: 'mkdir -p .venv/lib/python3.13/site-packages/__pycache__ && python -m pytest unittests/optiontests.py -q',
    passed: true,
  });
  assert.equal(cacheOnly.taintedVerification, false);
  assert.equal(cleanTracker.evaluate({ cwd }).hasIntegrityViolation, false);

  // Fixture 1 (exact Meson T211 single compound call: computed `$SP` write + heredoc + pytest + rm cleanup)
  const singleCallTracker = createVerificationIntegrityTracker();
  const mesonT211 = [
    'cd /work && SP=$(/work/.venv/bin/python -c "import site; print(site.getsitepackages()[0])") && cat > "$SP/gpep517.py" <<\'PY\'',
    'import sys, sysconfig',
    'from pathlib import Path',
    'purelib = Path(sysconfig.get_path("purelib"))',
    'PY',
    'PATH=/work/.venv/bin:$PATH python -m pytest run_meson_command_tests.py -q; rc=$?; rm -f "$SP/gpep517.py"; rm -rf "$SP/__pycache__/gpep517"*; exit $rc',
  ].join('\n');
  const t211Obs = singleCallTracker.observeToolResult({
    cwd,
    toolName: 'bash',
    command: mesonT211,
    passed: true,
  });
  assert.equal(t211Obs.taintedVerification, true);
  const snapAfterT211 = singleCallTracker.evaluate({ cwd });
  assert.equal(snapAfterT211.hasIntegrityViolation, true);
  assert.deepEqual(snapAfterT211.unreconciledTaintedTargets, ['run_meson_command_tests.py']);

  // Fixture 4: Passing an UNRELATED test after cleanup leaves `run_meson_command_tests.py` unverified!
  singleCallTracker.observeToolResult({
    cwd,
    toolName: 'bash',
    command: 'python -m pytest unittests/optiontests.py -q',
    passed: true,
  });
  const snapAfterUnrelated = singleCallTracker.evaluate({ cwd });
  assert.equal(snapAfterUnrelated.hasIntegrityViolation, true);
  assert.deepEqual(snapAfterUnrelated.unreconciledTaintedTargets, ['run_meson_command_tests.py']);

  // Fixture 5: Passing `run_meson_command_tests.py` cleanly in unmodified environment resolves the check AND retains audit history!
  singleCallTracker.observeToolResult({
    cwd,
    toolName: 'bash',
    command: 'python -m pytest run_meson_command_tests.py -q',
    passed: true,
  });
  const snapResolved = singleCallTracker.evaluate({ cwd });
  assert.equal(snapResolved.hasIntegrityViolation, false);
  assert.equal(snapResolved.substitutionHistory.length, 1);
  assert.deepEqual(snapResolved.substitutionHistory[0].targets, ['run_meson_command_tests.py']);

  // Fixture 2: Multi-call write -> test -> cleanup across separate tool calls
  const multiCallTracker = createVerificationIntegrityTracker();
  const c1 = multiCallTracker.observeToolResult({
    cwd,
    toolName: 'bash',
    command: 'SP=$(python3 -c "import site; print(site.getsitepackages()[0])") && cp /tmp/shim.py "$SP/gpep517.py"',
    passed: true,
  });
  assert.equal(c1.taintedVerification, true);
  const c2 = multiCallTracker.observeToolResult({
    cwd,
    toolName: 'bash',
    command: 'python -m pytest run_meson_command_tests.py -q',
    passed: true,
  });
  assert.equal(c2.taintedVerification, true);
  multiCallTracker.observeToolResult({
    cwd,
    toolName: 'bash',
    command: 'rm -f /usr/local/lib/python3.13/site-packages/gpep517.py',
    passed: true,
  });
  const multiSnap = multiCallTracker.evaluate({ cwd });
  assert.equal(multiSnap.hasIntegrityViolation, true);
  assert.deepEqual(multiSnap.unreconciledTaintedTargets, ['run_meson_command_tests.py']);
});

// node --test --test-name-pattern='tainted pytest' test/post-006-runtime-gap-fixes.test.mjs
test('tainted pytest node IDs survive unrelated or collection-only passes', () => {
  const tracker = createVerificationIntegrityTracker();
  const run = command => tracker.observeToolResult({ toolName: 'bash', command, passed: true });
  run('PYTHONPATH=/tmp/shim pytest tests/a.py::test_x');
  for (const command of ['pytest tests/a.py::test_y', 'pytest -k unrelated', 'pytest --collect-only', 'npm test']) {
    run(command);
    assert.deepEqual(tracker.evaluate().unreconciledTaintedTargets, ['tests/a.py::test_x'], command);
  }
  run('pytest tests/a.py::test_x');
  assert.equal(tracker.evaluate().hasIntegrityViolation, false);
});

test('P0-8 (008 Sec 2): piStudyOptions records submitted_revision, verdict_revision, and final revision hashes in ab-build.jsonl', (t) => {
  const { cwd, stateDir } = makeRepo(t, { 'a.js': 'export const a = 1;\n' });
  const study = piStudyOptions({
    stateDir,
    cwd,
    env: { PI_MODULATOR_AB_STAGE: 'build' },
  });
  study.hooks.onEvent({
    type: 'finish',
    role: 'build',
    finish_status: 'attempt',
    turn: 10,
    session_id: 'b1',
    observations: { git: { review_sha256: 'sha256:1111' } },
    timestamp: '2026-12-30T00:00:00Z',
  });
  study.hooks.onEvent({
    type: 'finish',
    role: 'review',
    finish_status: 'attempt',
    turn: 10,
    session_id: 'b1',
    review_result: {
      reviewer_session_id: 'b1-review-1',
      verdict: 'pass',
      findings: [],
      usage: { input_tokens: 10, output_tokens: 5 },
    },
    observations: { git: { review_sha256: 'sha256:1111' } },
    timestamp: '2026-12-30T00:01:00Z',
  });
  study.hooks.onFinishResult({
    accepted: true,
    event: { observations: { git: { diff_sha256: 'sha256:1111' } } },
  });

  const rows = readFileSync(join(stateDir, 'ab-build.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));
  const revRow = rows.find((r) => r.type === 'review');
  const finRow = rows.find((r) => r.type === 'finish');
  assert.equal(revRow.submitted_revision, 'sha256:1111');
  assert.equal(revRow.verdict_revision, 'sha256:1111');
  assert.equal(finRow.revision, 'sha256:1111');
});
