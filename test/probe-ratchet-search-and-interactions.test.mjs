import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  analyzeRequirementInteractions,
  buildFindingSpecOmissionAnnotations,
  createDiscoveredPathRadar,
  createInteractionCoverageTracker,
  createPiAdapter,
  createPiHookController,
  createProbeRatchet,
  createRepairReproGate,
  createSiblingSearchTracker,
  createVerificationIntegrityTracker,
  extractBalancedDestructuredKeys,
  extractBashWrittenProductionPaths,
  formatDiscoveredPathAuditBlock,
  formatF0MatrixInteractionChecklist,
  formatInteractionCoverageAuditBlock,
  formatProbeRatchetAuditBlock,
  formatReviewFindingsForBuilder,
  formatSiblingSearchAuditBlock,
  formatVerificationIntegrityAuditBlock,
} from '../src/adapters/pi/index.mjs';
import { isGuardEnabled } from '../src/config/builtin-guards.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import {
  analyzeCertificationFanOut,
  checkProtocolArtifact,
  formatCertificationAuditBlock,
  formatObligationEvidenceAuditBlock,
  reconstructVerificationLedger,
} from '../src/junior-protocol.mjs';
import { createTrustStore, discoverPacks, enginePackOptions, resolvePacks } from '../src/packs/index.mjs';

function makeGitProject(t, initialFiles = {}) {
  const outer = mkdtempSync(join(tmpdir(), 'mod-prsi-'));
  const cwd = join(outer, 'repo');
  const scratchDir = join(outer, 'scratch');
  const workbenchDir = join(outer, 'workbench');
  const stateDir = join(outer, 'state');
  mkdirSync(cwd, { recursive: true });
  mkdirSync(scratchDir, { recursive: true });
  mkdirSync(workbenchDir, { recursive: true });
  mkdirSync(stateDir, { recursive: true });
  t.after(() => rmSync(outer, { recursive: true, force: true }));

  const write = (rel, content) => {
    const abs = join(cwd, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  };
  for (const [rel, content] of Object.entries(initialFiles)) {
    write(rel, content);
  }
  execFileSync('git', ['init', '-q'], { cwd });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd });
  execFileSync('git', ['add', '-A'], { cwd });
  execFileSync('git', ['commit', '-qm', 'initial baseline'], { cwd });

  return { outer, cwd, scratchDir, workbenchDir, stateDir, write };
}

function makeBuildController({
  cwd,
  scratchDir,
  workbenchDir,
  stateDir,
  model = 'meta/muse-ember-1.1',
  disabledRules = [],
  allowReviewCalls = true,
  budgets,
  reviewRunner = async () => ({ verdict: 'pass', findings: [] }),
}) {
  const registry = createDefaultRegistry();
  const trustStore = createTrustStore({ stateDir });
  const adapter = createPiAdapter({
    cwd,
    scratchDir,
    registry,
    allowReviewCalls,
    budgets,
    reviewRunner,
  });
  const discovered = discoverPacks({ repoPath: cwd, stacks: [], detectStacks: false, registry });
  const resolved = resolvePacks(discovered.packs, {
    registry,
    capabilities: adapter.getCapabilities(),
    trustStore,
    repoPath: cwd,
    disabledRules,
    model,
    sessionId: 'prsi-session',
  });
  const engine = createEngine({
    ...enginePackOptions(discovered, resolved),
    registry,
    capabilities: adapter.getCapabilities(),
    disabledRules,
  });
  const controller = createPiHookController({
    adapter,
    engine,
    cwd,
    scratchDir,
    workbenchDir,
    role: 'build',
    mode: 'active',
    disabledRules,
  });
  return { controller, adapter, engine };
}

test('all nine next-iteration built-in guards are registered and honor disabled_rules and sprinter trait exclusion on discovered-path-radar', () => {
  const ids = [
    'pre-review-probe-ratchet',
    'sibling-search-tracker',
    'verification-integrity',
    'repetitive-new-test-breadth',
    'certification-fanout-challenge',
    'requirement-interaction-gate',
    'repair-repro-before-edit',
    'discovered-path-radar',
    'review-spec-omission-grounding',
  ];
  for (const id of ids) {
    assert.equal(isGuardEnabled(id, { model: 'deepseek/deepseek-flash' }), true);
    assert.equal(isGuardEnabled(id, { model: 'deepseek/deepseek-flash', disabledRules: [id] }), false);
  }
  // PR #939 cutoff-precedence trait gate: discovered-path-radar excludes sprinters (Ember) while staying ON for marathoners (DeepSeek)
  assert.equal(isGuardEnabled('discovered-path-radar', { model: 'openrouter/meta/muse-ember-1.1' }), false);
  assert.equal(isGuardEnabled('review-spec-omission-grounding', { model: 'openrouter/meta/muse-ember-1.1' }), true);
});

test('Rust probe snapshots protect inline tests and test helpers without freezing production comparisons', (t) => {
  const path = 'src/limits.rs';
  const original = `
fn allowed(n: usize) -> bool {
    n == 10
}
#[cfg(test)]
mod checks {
    fn check_limit() {
        assert_eq!(super::allowed(10), true);
    }
    #[test]
    fn limit() { check_limit(); }
}
#[tokio::test]
async fn fallback() {
    assert!(!allowed(11));
}
`;
  const { cwd, write } = makeGitProject(t, { [path]: original });
  const ratchet = createProbeRatchet();
  ratchet.snapshotBeforeRepair({ cwd, changedFiles: [path] });

  const repaired = original.replace('n == 10', 'n != 11');
  write(path, repaired);
  assert.deepEqual(ratchet.evaluate({ cwd }).mutatedProbes, []);

  write(path, repaired.replace('true', 'false').replace('!allowed(11)', 'allowed(11)'));
  const [mutation] = ratchet.evaluate({ cwd }).unreconciledProbes;
  assert.deepEqual(mutation.removedAssertions, ['assert_eq!(super::allowed(10), true);', 'assert!(!allowed(11));']);
  assert.deepEqual(mutation.addedAssertions, ['assert_eq!(super::allowed(10), false);', 'assert!(allowed(11));']);
});

// node --test --test-name-pattern='dedicated Rust' test/probe-ratchet-search-and-interactions.test.mjs
test('probe snapshots catch helper assertion changes in dedicated Rust tests.rs modules', (t) => {
  const path = 'src/lexer/tests.rs';
  const original = `
fn check_value() {
    assert_eq!(super::value(), 1);
}
#[test]
fn verifies_value() { check_value(); }
`;
  const { cwd, write } = makeGitProject(t, { [path]: original });
  const ratchet = createProbeRatchet();
  ratchet.snapshotBeforeRepair({ cwd, changedFiles: [path] });

  write(path, original.replace('value(), 1', 'value(), 2'));
  const [mutation] = ratchet.evaluate({ cwd }).unreconciledProbes;
  assert.deepEqual(mutation?.removedAssertions, ['assert_eq!(super::value(), 1);']);
  assert.deepEqual(mutation.addedAssertions, ['assert_eq!(super::value(), 2);']);
});

test('pre-review-probe-ratchet snapshots passing repo and workbench probes before review, ignores pure additions, holds on assertion flips, and protects workbench privacy', async (t) => {
  const { cwd, scratchDir, workbenchDir, stateDir, write } = makeGitProject(t, {
    'src/mux.mjs': 'export function explainMount(kind) { return kind === "chain" ? "/legacy/*" : "/sub/x"; }\n',
    'tests/base.test.mjs': "import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('smoke', () => { assert.equal(1, 1); });\n",
  });

  let reviewCount = 0;
  let review2Audit = '';
  let controllerRef = null;
  const { controller } = makeBuildController({
    cwd,
    scratchDir,
    workbenchDir,
    stateDir,
    model: 'deepseek/deepseek-flash',
    reviewRunner: async () => {
      reviewCount += 1;
      if (reviewCount === 1) {
        return {
          verdict: 'needs-fix',
          findings: [
            {
              severity: 'blocking',
              path: 'src/mux.mjs',
              line: 1,
              summary: 'Unwrap chain mount into subMux pattern /legacy/x instead of opaque /legacy/*',
            },
          ],
        };
      }
      review2Audit = formatProbeRatchetAuditBlock(controllerRef.evaluateProbeRatchet());
      return { verdict: 'pass', findings: [] };
    },
  });
  controllerRef = controller;
  await controller.onSessionStart(
    { session_id: 'prsi-session', role: 'build', mode: 'active', model: 'deepseek/deepseek-flash', allowReviewCalls: true },
    { cwd },
  );

  // Builder edits src/mux.mjs, writes a new repo test AND a workbench probe (`go-chi` pattern)
  const e1 = { toolName: 'edit', toolCallId: 'c1', input: { path: 'src/mux.mjs', oldText: '"/sub/x"', newText: '"/sub/inner"' } };
  await controller.onToolCall(e1);
  write('src/mux.mjs', 'export function explainMount(kind) { return kind === "chain" ? "/legacy/*" : "/sub/inner"; }\n');
  await controller.onToolResult({ ...e1, isError: false, content: [{ type: 'text', text: 'ok' }] });

  const wTest = {
    toolName: 'write',
    toolCallId: 'c2',
    input: { path: 'tests/explain.test.mjs', content: '' },
  };
  const origRepoTest = [
    "import test from 'node:test';",
    "import assert from 'node:assert/strict';",
    "import { explainMount } from '../src/mux.mjs';",
    "test('opaque chain explain', () => {",
    "  assert.equal(explainMount('chain'), '/legacy/*');",
    '});',
    '',
  ].join('\n');
  await controller.onToolCall(wTest);
  write('tests/explain.test.mjs', origRepoTest);
  await controller.onToolResult({ ...wTest, isError: false, content: [{ type: 'text', text: 'ok' }] });

  const wbProbePath = join(workbenchDir, 'probe.mjs');
  writeFileSync(
    wbProbePath,
    'import assert from "node:assert/strict";\nconst secretToken = "PRIVATE_WB_SECRET";\nassert.equal(explainMount("chain"), "/legacy/*");\n',
    'utf8',
  );

  const run1 = { toolName: 'bash', toolCallId: 'c3', input: { command: 'node --test' } };
  await controller.onToolCall(run1);
  await controller.onToolResult({
    ...run1,
    isError: false,
    exitCode: 0,
    content: [{ type: 'text', text: '✔ opaque chain explain\nℹ tests 2\nℹ pass 2\nℹ fail 0' }],
  });

  // First finish triggers Review-1 (`needs-fix`) and snapshots both passing probes!
  const fin1 = await controller.onFinishAttempt({ finish_kind: 'completion_tool' }, { cwd });
  assert.equal(fin1.refused, true);
  assert.equal(reviewCount, 1);
  assert.equal(controller.getState().probeRatchet.snapshotRound, 1);

  // Pure addition of a new assertion does NOT trigger a hold!
  write('tests/explain.test.mjs', `${origRepoTest}\nassert.equal(explainMount('sub'), '/sub/inner');\n`);
  assert.equal(controller.evaluateProbeRatchet().unreconciledProbes.length, 0);

  // Standalone shell rewrite on marathoners triggers the reproduction reminder.
  const shellEdit = { toolName: 'bash', toolCallId: 'sed', input: { command: "sed -i 's/inner/nested/' src/mux.mjs" } };
  await controller.onToolCall(shellEdit);
  const note = await controller.onToolResult({ ...shellEdit, exitCode: 0, content: [] });
  assert.ok(note?.content.some(c => c.text.includes('[repair-repro-before-edit]')));

  // Now simulate Ember deferring to Review-1 and rewriting BOTH passing pre-review assertions (`"/legacy/*"` -> `"/legacy/x"`)!
  const e2 = { toolName: 'edit', toolCallId: 'c4', input: { path: 'src/mux.mjs', oldText: '"/legacy/*"', newText: '"/legacy/x"' } };
  await controller.onToolCall(e2);
  write('src/mux.mjs', 'export function explainMount(kind) { return kind === "chain" ? "/legacy/x" : "/sub/inner"; }\n');
  await controller.onToolResult({ ...e2, isError: false, content: [{ type: 'text', text: 'ok' }] });

  const e3 = {
    toolName: 'edit',
    toolCallId: 'c5',
    input: { path: 'tests/explain.test.mjs', oldText: "'/legacy/*'", newText: "'/legacy/x'" },
  };
  await controller.onToolCall(e3);
  write('tests/explain.test.mjs', origRepoTest.replace("'/legacy/*'", "'/legacy/x'"));
  await controller.onToolResult({ ...e3, isError: false, content: [{ type: 'text', text: 'ok' }] });

  writeFileSync(
    wbProbePath,
    'import assert from "node:assert/strict";\nconst secretToken = "PRIVATE_WB_SECRET";\nassert.equal(explainMount("chain"), "/legacy/x");\n',
    'utf8',
  );

  const run2 = { toolName: 'bash', toolCallId: 'c6', input: { command: 'node --test' } };
  await controller.onToolCall(run2);
  await controller.onToolResult({
    ...run2,
    isError: false,
    exitCode: 0,
    content: [{ type: 'text', text: '✔ opaque chain explain\nℹ tests 2\nℹ pass 2\nℹ fail 0' }],
  });

  // Next finish attempt MUST hold once on `probe_ratchet` BEFORE launching Review-2!
  const fin2 = await controller.onFinishAttempt({ finish_kind: 'completion_tool', fixed_findings: [1] }, { cwd });
  assert.equal(fin2.refused, true);
  assert.equal(fin2.hold, 'probe_ratchet');
  assert.equal(controller.getState().repairReproGate.active, true);
  assert.equal(controller.getBuildLifecycleSummary().reviewRounds[0].postRepairRevision, undefined);
  assert.equal(reviewCount, 1);
  const [restore, keep] = fin2.reason.split('\n2. ');
  assert.match(restore, /rejected_findings/);
  assert.match(keep, /fixed_findings/);
  assert.doesNotMatch(keep, /rejected_findings/);
  assert.match(fin2.reason, /tests\/explain\.test\.mjs/);
  assert.match(fin2.reason, /workbench\/probe\.mjs/);

  // If builder insists and finishes again, Review-2 runs and receives repo assertion diff WITHOUT leaking raw workbench secret text!
  const fin3 = await controller.onFinishAttempt({ finish_kind: 'completion_tool', fixed_findings: [1] }, { cwd });
  assert.equal(fin3.accepted, true);
  assert.deepEqual(fin3.unresolvedChecks, []);
  assert.equal(controller.getState().repairReproGate.active, false);
  assert.equal(controller.getBuildLifecycleSummary().reviewRounds[0].preReviewProbesMutatedCount, 2);
  assert.equal(reviewCount, 2);
  assert.match(review2Audit, /tests\/explain\.test\.mjs.*\/legacy\/\*/);
  assert.match(review2Audit, /workbench\/probe\.mjs: 1 pre-repair probe assertion/);
  assert.doesNotMatch(review2Audit, /PRIVATE_WB_SECRET/);
});

test('probe-drift-review-audit on sprinters reports probe setup/input drift (OXC SourceType pattern) to Review-2 without holding builder finish', async (t) => {
  const { cwd, scratchDir, workbenchDir, stateDir, write } = makeGitProject(t, {
    'src/parser.rs': 'pub fn parse_mode(mode: &str) -> bool { mode == "unambiguous" }\n',
  });
  let reviewCount = 0;
  let review2Audit = '';
  let controllerRef = null;
  const { controller } = makeBuildController({
    cwd,
    scratchDir,
    workbenchDir,
    stateDir,
    model: 'meta/muse-ember-1.1',
    reviewRunner: async () => {
      reviewCount += 1;
      if (reviewCount === 1) {
        return {
          verdict: 'needs-fix',
          findings: [{ severity: 'blocking', path: 'src/parser.rs', line: 1, summary: 'Handle default mode' }],
        };
      }
      review2Audit = formatProbeRatchetAuditBlock(controllerRef.evaluateProbeRatchet(), {
        includeSetupChanges: true,
      });
      return { verdict: 'pass', findings: [] };
    },
  });
  controllerRef = controller;
  await controller.onSessionStart(
    { session_id: 'prsi-sprinter', role: 'build', mode: 'active', model: 'meta/muse-ember-1.1', allowReviewCalls: true },
    { cwd },
  );

  const testRel = 'tests/mode_test.rs';
  const origTest = [
    '#[test]',
    'fn checks_mode() {',
    '    let source_type = SourceType::default();',
    '    assert_eq!(parse_with(source_type), true);',
    '}',
    '',
  ].join('\n');
  const w1 = { toolName: 'write', toolCallId: 'w1', input: { path: testRel, content: origTest } };
  await controller.onToolCall(w1);
  write(testRel, origTest);
  await controller.onToolResult({ ...w1, isError: false, content: [{ type: 'text', text: 'ok' }] });

  const wbPath = join(workbenchDir, 'probe_mode.py');
  writeFileSync(
    wbPath,
    'SECRET_KEY = "WB_PRIVATE_KEY"\nmode_arg = "SourceType::default()"\nassert check(mode_arg) is True\n',
    'utf8',
  );

  const b1 = { toolName: 'bash', toolCallId: 'b1', input: { command: 'cargo test' } };
  await controller.onToolCall(b1);
  await controller.onToolResult({ ...b1, isError: false, exitCode: 0, content: [{ type: 'text', text: 'test result: ok. 1 passed; 0 failed' }] });

  const f1 = await controller.onFinishAttempt({ finish_kind: 'completion_tool' }, { cwd });
  assert.equal(f1.refused, true);
  assert.equal(reviewCount, 1);

  // Builder keeps the assertion identical (`assert_eq!(parse_with(source_type), true);`) while mutating setup input!
  const updatedTest = origTest.replace('SourceType::default()', 'SourceType::unambiguous()');
  const e1 = { toolName: 'edit', toolCallId: 'e1', input: { path: testRel, oldText: 'SourceType::default()', newText: 'SourceType::unambiguous()' } };
  await controller.onToolCall(e1);
  write(testRel, updatedTest);
  await controller.onToolResult({ ...e1, isError: false, content: [{ type: 'text', text: 'ok' }] });

  writeFileSync(
    wbPath,
    'SECRET_KEY = "WB_PRIVATE_KEY"\nmode_arg = "SourceType::unambiguous()"\nassert check(mode_arg) is True\n',
    'utf8',
  );

  const b2 = { toolName: 'bash', toolCallId: 'b2', input: { command: 'cargo test' } };
  await controller.onToolCall(b2);
  await controller.onToolResult({ ...b2, isError: false, exitCode: 0, content: [{ type: 'text', text: 'test result: ok. 1 passed; 0 failed' }] });

  // Sprinter is NOT held on probe_ratchet; Review-2 runs immediately and sees setup/input drift!
  const f2 = await controller.onFinishAttempt({ finish_kind: 'completion_tool', fixed_findings: [1] }, { cwd });
  assert.equal(f2.accepted, true);
  assert.equal(reviewCount, 2);
  assert.match(review2Audit, /SourceType::default\(\).*SourceType::unambiguous\(\)/);
  assert.match(review2Audit, /workbench\/probe_mode\.py: 1 pre-repair probe input\/setup line/);
  assert.doesNotMatch(review2Audit, /WB_PRIVATE_KEY/);
});

// node --test --test-name-pattern='Pi at the review limit' test/probe-ratchet-search-and-interactions.test.mjs
for (const [scenario, reviewLimit, editProbeAgain, unresolved, followUpFails = false] of [
  ['reports unaudited probe assertion changes', 1, false, true],
  ['accepts previously audited assertion changes', 2, false, false],
  ['reports probe assertions changed after an audit', 2, true, true],
  ['reports unaudited probe assertion changes after a failed follow-up', 2, false, true, true],
]) {
  test(`Pi at the review limit ${scenario}`, async (t) => {
    const source = 'src/limits.mjs';
    const probe = 'tests/limits.test.mjs';
    const project = makeGitProject(t, { [source]: 'export const limit = 8;\n' });
    const { cwd, write } = project;
    let reviews = 0;
    const { controller } = makeBuildController({
      ...project,
      model: 'deepseek/deepseek-flash',
      budgets: { retries: { max_review_passes_per_session: reviewLimit } },
      reviewRunner: async () => {
        reviews += 1;
        if (reviews === 2 && followUpFails) {
          return { verdict: 'failed', findings: [], error: 'provider unavailable' };
        }
        return {
          verdict: 'needs-fix',
          findings: [reviews === 1
            ? { severity: 'blocking', path: source, line: 2, summary: 'Allow at least one retry' }
            : { severity: 'blocking', path: source, line: 3, summary: 'Set a positive delay between retries' }],
        };
      },
    });
    await controller.onSessionStart({ model: 'deepseek/deepseek-flash' }, { cwd });

    const originalProbe = [
      "import assert from 'node:assert/strict';",
      "import { limit } from '../src/limits.mjs';",
      'assert.equal(limit, 10);',
      '',
    ].join('\n');
    write(source, 'export const limit = 10;\nexport const retries = 0;\nexport const delay = 0;\n');
    write(probe, originalProbe);
    assert.equal((await controller.onFinishAttempt({}, { cwd })).reviewResult?.verdict, 'needs-fix');

    write(source, 'export const limit = 10;\nexport const retries = 1;\nexport const delay = 0;\n');
    const repairedProbe = originalProbe.replace('assert.equal(limit, 10)', 'assert.ok(limit > 0)');
    write(probe, repairedProbe);
    const finish = () => controller.onFinishAttempt({ fixed_findings: [1] }, { cwd });
    assert.equal((await finish()).hold, 'probe_ratchet');
    if (followUpFails) {
      assert.equal((await finish()).reviewResult?.verdict, 'failed');
    } else if (reviewLimit === 2) {
      assert.equal((await finish()).reviewResult?.verdict, 'needs-fix');
      write(source, 'export const limit = 10;\nexport const retries = 1;\nexport const delay = 100;\n');
      if (editProbeAgain) write(probe, repairedProbe.replace('limit > 0', 'limit < 20'));
      assert.equal((await finish()).hold, 'probe_ratchet');
    }
    const completed = await finish();
    assert.equal(completed.accepted, true);
    if (!followUpFails) assert.deepEqual(completed.reportedFixes, [1]);
    assert.equal(reviews, reviewLimit);
    assert.match(completed.reviewSkipReason, followUpFails
      ? /last review attempt did not complete/
      : /limit on automatic reviews/);
    assert.deepEqual(completed.unresolvedChecks.map(check => check.ruleId), unresolved ? ['pre-review-probe-ratchet'] : []);
    if (unresolved) assert.match(completed.incompleteVerification, /Incomplete verification.*pre-review-probe-ratchet/s);
    else assert.equal(completed.incompleteVerification, undefined);
  });
}

// node --test --test-name-pattern='probe audit retains' test/probe-ratchet-search-and-interactions.test.mjs
test('a probe audit retains prior coverage when a later audit omits the probe', (t) => {
  const paths = Array.from({ length: 6 }, (_, index) => `tests/check-${index}.test.mjs`);
  const { cwd, write } = makeGitProject(t, Object.fromEntries(
    paths.map(path => [path, 'assert.equal(actual, 10);\n']),
  ));
  const ratchet = createProbeRatchet();
  ratchet.snapshotBeforeRepair({ cwd, changedFiles: paths });

  const lastProbe = paths.at(-1);
  const auditedAssertion = 'assert.ok(actual > 0);\n';
  write(lastProbe, auditedAssertion);
  ratchet.recordAudit(ratchet.evaluate({ cwd }));
  write(lastProbe, `${auditedAssertion}assert.ok(actual !== 9);\n`);
  for (const path of paths.slice(0, -1)) write(path, 'assert.ok(actual < 20);\n');
  ratchet.recordAudit(ratchet.evaluate({ cwd }));
  ratchet.snapshotBeforeRepair({ cwd, changedFiles: paths, reviewRound: 2 });

  assert.equal(ratchet.hasUnauditedMutations(ratchet.evaluate({ cwd })), false);
  write(lastProbe, auditedAssertion);
  assert.equal(ratchet.hasUnauditedMutations(ratchet.evaluate({ cwd })), true);
});

test('sibling-search-tracker flags unread sibling search hits when one matched production file is edited (OPA pattern)', () => {
  const fakeRepo = mkdtempSync(join(tmpdir(), 'mod-opa-'));
  try {
    mkdirSync(join(fakeRepo, 'v1/bundle'), { recursive: true });
    mkdirSync(join(fakeRepo, 'cmd'), { recursive: true });
    writeFileSync(join(fakeRepo, 'v1/bundle/store.go'), 'package bundle\n', 'utf8');
    writeFileSync(join(fakeRepo, 'cmd/deps.go'), 'package cmd\n', 'utf8');
    writeFileSync(join(fakeRepo, 'cmd/check.go'), 'package cmd\n', 'utf8');
    writeFileSync(join(fakeRepo, 'v1/bundle/store_test.go'), 'package bundle\n', 'utf8');
    execFileSync('git', ['init', '-q'], { cwd: fakeRepo });

    const tracker = createSiblingSearchTracker();
    tracker.observeSearch({
      cwd: fakeRepo,
      turn: 10,
      toolName: 'bash',
      command: 'grep -Rn "ParsedModules(" v1 cmd',
      outputText: [
        './v1/bundle/store.go:1018:\tmaps.Copy(modules, b.ParsedModules(bundleName))',
        './cmd/deps.go:145:\tmaps.Copy(modules, b.ParsedModules(path))',
        './cmd/check.go:103:\tmodules = maps.Clone(b.ParsedModules(""))',
        './v1/bundle/store_test.go:44:\tb.ParsedModules("test")',
      ].join('\n'),
    });

    // Before any edit, cluster is dormant (0 false alarms on read-only searches)
    assert.equal(tracker.evaluate({ cwd: fakeRepo }).unresolvedClusters.length, 0);

    // Edit v1/bundle/store.go without touching or reading cmd/deps.go or cmd/check.go
    tracker.observeEdit({ cwd: fakeRepo, turn: 12, path: 'v1/bundle/store.go' });
    const snap1 = tracker.evaluate({ cwd: fakeRepo });
    assert.equal(snap1.unresolvedClusters.length, 1);
    assert.deepEqual(
      snap1.unresolvedClusters[0].unaddressedSiblings.map((s) => `${s.path}:${s.firstLine}`),
      ['cmd/deps.go:145', 'cmd/check.go:103'],
    );
    const hold = tracker.peekFinishHold(snap1);
    assert.match(hold, /cmd\/deps\.go:145 \(unread\)/);
    const audit = formatSiblingSearchAuditBlock(snap1);
    assert.match(audit, /Builder edited \[v1\/bundle\/store\.go:1018\]; unedited sibling search hits: \[cmd\/deps\.go:145, cmd\/check\.go:103\]/);

    // Editing cmd/deps.go and ruling out cmd/check.go resolves the cluster completely
    tracker.observeEdit({ cwd: fakeRepo, turn: 14, path: 'cmd/deps.go' });
    const snap2 = tracker.evaluate({ cwd: fakeRepo, ruledOut: ['cmd/check.go'] });
    assert.equal(snap2.unresolvedClusters.length, 0);
    assert.equal(tracker.peekFinishHold(snap2), null);
  } finally {
    rmSync(fakeRepo, { recursive: true, force: true });
  }
});

test('verification-integrity rejects checks performed under temporary node_modules stubs even after rm -rf until a clean rerun passes, and repetitive-new-test-breadth surfaces unrun HEAD regressions', async (t) => {
  const { cwd, write } = makeGitProject(t, {
    'packages/core/src/UnitOfWork.ts': 'export class UnitOfWork { flush() { return true; } }\n',
    'tests/issues/GH3737.test.ts': "import { UnitOfWork } from '../../packages/core/src/UnitOfWork';\ntest('GH3737 changeset pk', () => { new UnitOfWork().flush(); });\n",
    'tests/other/unrelated.test.ts': "test('unrelated', () => {});\n",
  });

  const tracker = createVerificationIntegrityTracker();

  // Simulate MikroORM Turn 231-233: fabricate node_modules/knex, run tsc, then rm -rf node_modules/knex!
  mkdirSync(join(cwd, 'node_modules/knex'), { recursive: true });
  writeFileSync(join(cwd, 'node_modules/knex/index.d.ts'), 'declare const k: any; export default k;\n', 'utf8');
  const stubWrite = tracker.observeToolResult({
    cwd,
    toolName: 'bash',
    command: 'mkdir -p node_modules/knex && echo "declare const k: any;" > node_modules/knex/index.d.ts',
    passed: true,
  });
  assert.equal(stubWrite.taintedVerification, false);

  const taintedTsc = tracker.observeToolResult({
    cwd,
    toolName: 'bash',
    command: 'npx tsc --noEmit',
    passed: true,
  });
  assert.equal(taintedTsc.taintedVerification, true);

  // Even after deleting node_modules/knex, typecheck remains tainted until re-run cleanly!
  rmSync(join(cwd, 'node_modules'), { recursive: true, force: true });
  const snapAfterRm = tracker.evaluate({ cwd, editedPaths: ['packages/core/src/UnitOfWork.ts'] });
  assert.equal(snapAfterRm.hasIntegrityViolation, true);
  assert.deepEqual(snapAfterRm.unreconciledTaintedKinds, ['typecheck']);
  assert.match(tracker.peekIntegrityFinishHold(snapAfterRm), /Pending clean rerun required.*typecheck/);

  // Clean rerun after removal clears integrity violation!
  const cleanTsc = tracker.observeToolResult({
    cwd,
    toolName: 'bash',
    command: 'npx tsc --noEmit',
    passed: true,
  });
  assert.equal(cleanTsc.taintedVerification, false);
  assert.equal(tracker.evaluate({ cwd }).hasIntegrityViolation, false);

  // Repetitive new-test runs (3x newly created test file, 0 existing HEAD tests) surface `tests/issues/GH3737.test.ts`!
  write('packages/core/src/UnitOfWork.ts', 'export class UnitOfWork { flush() { return false; } }\n');
  write('tests/new-rollback.test.ts', "import { UnitOfWork } from '../packages/core/src/UnitOfWork';\ntest('new', () => {});\n");
  for (let i = 0; i < 3; i += 1) {
    tracker.observeToolResult({
      cwd,
      toolName: 'bash',
      command: 'npx vitest --run tests/new-rollback.test.ts',
      passed: true,
    });
  }
  const midNote = tracker.maybeBuildRepetitiveNewTestNote({
    cwd,
    editedPaths: ['packages/core/src/UnitOfWork.ts', 'tests/new-rollback.test.ts'],
  });
  assert.ok(midNote, 'expected mid-build breadth suggestion');
  assert.match(midNote, /tests\/issues\/GH3737\.test\.ts/);

  const breadthSnap = tracker.evaluate({
    cwd,
    editedPaths: ['packages/core/src/UnitOfWork.ts', 'tests/new-rollback.test.ts'],
  });
  assert.match(tracker.peekBreadthFinishHold(breadthSnap), /tests\/issues\/GH3737\.test\.ts/);
  assert.match(formatVerificationIntegrityAuditBlock(breadthSnap), /tests\/issues\/GH3737\.test\.ts/);

  // Running GH3737.test.ts clears the breadth hold!
  tracker.observeToolResult({
    cwd,
    toolName: 'bash',
    command: 'npx vitest --run tests/issues/GH3737.test.ts',
    passed: true,
  });
  assert.equal(tracker.peekBreadthFinishHold(tracker.evaluate({ cwd, editedPaths: ['packages/core/src/UnitOfWork.ts'] })), null);
});

test('certification-fanout-challenge rejects under-asserted high-fan-out omnibus tests and highlights 3+ scenario tests for review', (t) => {
  const { cwd, write } = makeGitProject(t, {
    'tests/parser.test.mjs': [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "test('parse_budget_limits', () => {",
      '  assert.equal(true, true);',
      '});',
      "test('unrelated', () => {",
      '  assert.equal(1, 1);',
      '  assert.equal(2, 2);',
      '});',
      '',
    ].join('\n'),
  });

  const matrixRows = [
    {
      id: 'REQ-1',
      clause: 'Enforce parser token, depth, and arena budgets',
      edge_or_fault_cases: ['max tokens exceeded', 'max AST depth exceeded', 'arena bytes exceeded'],
    },
    {
      id: 'REQ-2',
      clause: 'Reset budgets across parser reuse and report structured violation codes',
      edge_or_fault_cases: ['reused parser instance resets counters', 'violation code matches limit kind'],
    },
  ];

  const omnibusCert = {
    verified_requirements: [
      {
        req_id: 'REQ-1',
        status: 'verified',
        last_run_passed: true,
        last_run_command: 'node --test tests/parser.test.mjs',
        verified_cases: [
          { case: 'max tokens exceeded', test_file: 'tests/parser.test.mjs', test_name: 'parse_budget_limits' },
          { case: 'max AST depth exceeded', test_file: 'tests/parser.test.mjs', test_name: 'parse_budget_limits' },
          { case: 'arena bytes exceeded', test_file: 'tests/parser.test.mjs', test_name: 'parse_budget_limits' },
        ],
      },
      {
        req_id: 'REQ-2',
        status: 'verified',
        last_run_passed: true,
        last_run_command: 'node --test tests/parser.test.mjs',
        verified_cases: [
          { case: 'reused parser instance resets counters', test_file: 'tests/parser.test.mjs', test_name: 'parse_budget_limits' },
          { case: 'violation code matches limit kind', test_file: 'tests/parser.test.mjs', test_name: 'parse_budget_limits' },
        ],
      },
    ],
    self_review: {
      baseline_tests_intact: true,
      no_untested_clauses: true,
      boundary_and_fault_paths_checked: true,
    },
  };

  const fanOut = analyzeCertificationFanOut(omnibusCert, cwd);
  assert.equal(fanOut.highFanOut.length, 1);
  assert.equal(fanOut.highFanOut[0].claimCount, 5);
  assert.equal(fanOut.highFanOut[0].assertionCount, 1);
  assert.equal(fanOut.underAsserted.length, 1);

  const rejected = checkProtocolArtifact('certification', JSON.stringify(omnibusCert), {
    matrixIds: ['REQ-1', 'REQ-2'],
    matrixRows,
    cwd,
    observedPassingCommands: ['node --test tests/parser.test.mjs'],
    observedPassingCommandsSinceLastEdit: ['node --test tests/parser.test.mjs'],
    hasEditedFile: true,
    enforceFanOutChallenge: true,
  });
  assert.equal(rejected.ok, false);
  assert.ok(rejected.issues.some((x) => x.includes('omnibus test tests/parser.test.mjs :: parse_budget_limits')));

  // Adding real assertions for the claimed scenarios passes certification while still highlighting the 5-claim test for reviewer scrutiny!
  write(
    'tests/parser.test.mjs',
    [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "test('parse_budget_limits', () => {",
      ...Array(50).fill('  // fixture setup'),
      "  assert.equal('tokens', 'tokens');",
      "  assert.equal('depth', 'depth');",
      "  assert.equal('arena', 'arena');",
      "  assert.equal('reset', 'reset');",
      "  assert.equal('code', 'code');",
      '});',
      '',
    ].join('\n'),
  );
  const accepted = checkProtocolArtifact('certification', JSON.stringify(omnibusCert), {
    matrixIds: ['REQ-1', 'REQ-2'],
    matrixRows,
    cwd,
    observedPassingCommands: ['node --test tests/parser.test.mjs'],
    observedPassingCommandsSinceLastEdit: ['node --test tests/parser.test.mjs'],
    hasEditedFile: true,
    enforceFanOutChallenge: true,
  });
  assert.equal(accepted.ok, true, accepted.summary);

  const certAudit = formatCertificationAuditBlock(omnibusCert, matrixRows, cwd);
  const obAudit = formatObligationEvidenceAuditBlock(reconstructVerificationLedger({ initialMatrixRows: matrixRows }), {
    certification: omnibusCert,
    cwd,
  });
  assert.match(certAudit, /High-fan-out omnibus test challenge.*certifies 5 distinct scenarios/s);
  assert.match(obAudit, /High-fan-out omnibus test challenge.*certifies 5 distinct scenarios/s);
});

test('requirement-interaction-gate detects purely diagonal single-requirement tests and clears when a cross-requirement lifecycle test is added', (t) => {
  const { cwd, write } = makeGitProject(t, {
    'src/graph.mjs': 'export function resolveKnownAs() {} export function resolveTransitive() {} export function emitCmakeDeps() {}\n',
    'tests/diagonal.test.mjs': [
      "import test from 'node:test';",
      "test('local alias alone', () => { resolveKnownAs('zlib'); });",
      "test('transitive graph alone', () => { resolveTransitive('app'); });",
      "test('cmake generator alone', () => { emitCmakeDeps('pkg'); });",
      '',
    ].join('\n'),
  });

  const matrixRows = [
    { id: 'REQ-1', clause: 'Support `resolveKnownAs` local alias translation in recipe dependencies', edge_or_fault_cases: ['aliased package lookup'] },
    { id: 'REQ-2', clause: 'Propagate `resolveTransitive` dependency overrides across diamond graphs', edge_or_fault_cases: ['transitive diamond override'] },
    { id: 'REQ-3', clause: 'Emit `emitCmakeDeps` target filenames respecting consumer visibility', edge_or_fault_cases: ['generator target files'] },
  ];

  const diag = analyzeRequirementInteractions({
    cwd,
    matrixRows,
    editedPaths: ['src/graph.mjs', 'tests/diagonal.test.mjs'],
  });
  assert.equal(diag.diagonalOnly, true);
  assert.equal(diag.jointTestCount, 0);

  const tracker = createInteractionCoverageTracker();
  const hold = tracker.peekFinishHold(diag);
  assert.ok(hold);
  assert.match(hold, /REQ-1 × REQ-2/);
  assert.match(formatInteractionCoverageAuditBlock(diag), /Cross-requirement interaction audit/);

  // Adding a combined interaction test (`resolveKnownAs` + `resolveTransitive` + loop/override) satisfies the gate!
  write(
    'tests/diagonal.test.mjs',
    [
      "import test from 'node:test';",
      "test('local alias alone', () => { resolveKnownAs('zlib'); });",
      "test('transitive graph alone', () => { resolveTransitive('app'); });",
      "test('combined local alias with transitive override and cmake generator', () => {",
      '  for (let i = 0; i < 5; i += 1) {',
      "    const g = resolveTransitive(resolveKnownAs('zlib'));",
      '    emitCmakeDeps(g);',
      '  }',
      '});',
      '',
    ].join('\n'),
  );

  const combined = analyzeRequirementInteractions({
    cwd,
    matrixRows,
    editedPaths: ['src/graph.mjs', 'tests/diagonal.test.mjs'],
  });
  assert.equal(combined.diagonalOnly, false);
  assert.equal(combined.jointTestCount, 1);
  assert.equal(tracker.peekFinishHold(combined), null);

  // Study B nested-brace option parser fix & F0 matrix interaction checklist
  const nestedKeys = extractBalancedDestructuredKeys(
    'export function resolveProfile(base, { envDefaults = {}, cliOverrides = {}, conditionalRules = [] } = {}) { return options.strictMode; }',
  );
  assert.deepEqual(nestedKeys.sort(), ['cliOverrides', 'conditionalRules', 'envDefaults', 'strictMode']);
  const f0Note = formatF0MatrixInteractionChecklist(matrixRows);
  assert.match(f0Note, /REQ-1.*×.*REQ-2/);
});

test('a test edit and a subsequent runner invocation leave the first production edit warning available', () => {
  const cwd = process.cwd();
  const gate = createRepairReproGate({ maxBlocksPerRound: 1 });
  gate.beginRepairRound(1);
  const command = `python3 - <<'PY'
from pathlib import Path
p = Path("tests/sample.py")
p.write_text("assert True")
PY
cd tests && python run.py`;
  assert.equal(gate.checkToolCall({ cwd, toolName: 'bash', command }), null);
  const edit = gate.checkToolCall({ cwd, toolName: 'bash', command: "cat src/read.py && sed -i 's/a/b/' src/change.py" });
  assert.equal(edit?.targetPath, 'src/change.py');
});

test('a heredoc write belongs to the interpreter even when a runner shares the opening line', () => {
  const written = (path) => extractBashWrittenProductionPaths(process.cwd(), `python3 - <<'PY' && python run.py
from pathlib import Path
Path("${path}").write_text("assert True")
PY`);
  assert.deepEqual(written('tests/sample.py'), []);
  assert.deepEqual(written('src/sample.py'), ['src/sample.py']);
});

test('repair-repro-before-edit holds premature production edits and bash shell writes during repair while allowing test/workbench probes and unlocking after failing reproduction', (t) => {
  const { cwd } = makeGitProject(t, {
    'src/core/router.mjs': 'export function route() { return 200; }\n',
    'src/core/budget.mjs': 'export function budget() { return true; }\n',
    'tests/router.test.mjs': "import { route } from '../src/core/router.mjs';\n",
  });

  assert.equal(isGuardEnabled('repair-repro-before-edit', { model: 'deepseek/deepseek-flash' }), true);
  assert.equal(isGuardEnabled('repair-repro-before-edit', { model: 'openrouter/meta/muse-ember-1.1' }), false);

  assert.deepEqual(
    extractBashWrittenProductionPaths(cwd, 'cat << "EOF" > src/core/router.mjs && tee -a src/core/budget.mjs'),
    ['src/core/router.mjs', 'src/core/budget.mjs'],
  );
  assert.deepEqual(
    extractBashWrittenProductionPaths(cwd, "sed -i '' 's/200/404/' src/core/router.mjs"),
    ['src/core/router.mjs'],
  );
  assert.deepEqual(
    extractBashWrittenProductionPaths(cwd, 'node -e "import(\'./src/core/router.mjs\').then(m => process.exit(1))"'),
    [],
  );

  const gate = createRepairReproGate({ maxBlocksPerFile: 1 });
  // Inactive during F0 build
  assert.equal(gate.checkToolCall({ cwd, toolName: 'edit', pathVal: 'src/core/router.mjs' }), null);

  gate.beginRepairRound(1);
  // Test edits are NEVER blocked
  assert.equal(gate.checkToolCall({ cwd, toolName: 'edit', pathVal: 'tests/router.test.mjs' }), null);

  // Premature bash shell write to production file IS blocked once!
  const bashBlock = gate.checkToolCall({
    cwd,
    toolName: 'bash',
    command: 'python3 -c "open(\'src/core/router.mjs\', \'w\').write(\'x\')"',
  });
  assert.equal(bashBlock?.block, true);
  assert.match(bashBlock.reason, /\[repair-repro-before-edit\].*src\/core\/router\.mjs/);
  assert.equal(gate.getCurrentRoundStats().firstProdEditWasReproduced, false);

  // Running a failing reproduction on router.test.mjs unlocks router.mjs AND leaves unrelated budget.mjs gated until reproduced!
  gate.observeCommandResult({
    cwd,
    command: 'node --test tests/router.test.mjs',
    exitCode: 1,
    isError: true,
    outputText: 'AssertionError [ERR_ASSERTION]: tests/router.test.mjs failed',
  });
  // Unrelated budget.mjs is still blocked once
  const budgetBlock = gate.checkToolCall({ cwd, toolName: 'edit', pathVal: 'src/core/budget.mjs' });
  assert.equal(budgetBlock?.block, true);
  // Second attempt on budget.mjs is not deadlocked (maxBlocksPerFile = 1)
  assert.equal(gate.checkToolCall({ cwd, toolName: 'edit', pathVal: 'src/core/budget.mjs' }), null);
});

test('discovered-path-radar catches OPA selector-excluded sibling files (go test ./cmd -run TestBuild|TestCheck) and cross-package sibling symbols', (t) => {
  const { cwd } = makeGitProject(t, {
    'cmd/build.go': 'package cmd\nfunc RunBuild() {}\n',
    'cmd/build_test.go': 'package cmd\nfunc TestBuildBasic(t *testing.T) {}\n',
    'cmd/deps.go': 'package cmd\nfunc AnalyzeDeps() {}\n',
    'cmd/deps_test.go': 'package cmd\nfunc TestDepsLayered(t *testing.T) {}\n',
    'v1/bundle/store.go': 'package bundle\nfunc AnalyzeDeps() {}\n',
  });

  assert.equal(isGuardEnabled('discovered-path-radar', { model: 'deepseek/deepseek-flash' }), true);
  const radar = createDiscoveredPathRadar();
  radar.observePathAccess({ cwd, pathVal: 'v1/bundle/store.go', isEdit: true });
  radar.observePathAccess({ cwd, pathVal: 'cmd/build.go', isEdit: true });
  radar.observeSearchOrListOutput({ cwd, outputText: 'cmd/deps.go:145: store.ParsedModules()' });

  // Run the exact OPA Turn 148 restricted command 3 times — excludes cmd/deps_test.go (`TestDepsLayered`)!
  for (let i = 0; i < 3; i += 1) {
    radar.observeTestCommand({
      cwd,
      command: "go test ./cmd -run 'TestBuild|TestCheck'",
      passed: true,
    });
  }

  const snap = radar.evaluate({ cwd });
  assert.ok(snap.unverifiedTargets.some((u) => u.files.includes('cmd/deps.go')));
  const midNote = radar.maybeBuildMidBuildRadarNote(snap);
  assert.ok(midNote);
  assert.match(midNote, /cmd\/deps\.go.*cmd\/deps_test\.go/);
  const hold = radar.peekFinishHold(snap);
  assert.match(hold, /cmd\/deps\.go.*cmd\/deps_test\.go/s);
  assert.match(formatDiscoveredPathAuditBlock(snap), /cmd\/deps\.go/);

  const packageRun = createDiscoveredPathRadar();
  const editedPaths = ['cmd/build.go', 'cmd/deps.go'];
  packageRun.observeTestCommand({ cwd, command: 'go test ./cmd/build_test.go', passed: true });
  assert.deepEqual(packageRun.evaluate({ cwd, editedPaths }).unverifiedTargets[0].files, ['cmd/deps.go']);
  packageRun.observeTestCommand({ cwd, command: 'go test ./cmd', passed: true });
  assert.deepEqual(packageRun.evaluate({ cwd, editedPaths }).unverifiedTargets, []);

  // Running TestDepsLayered clears cmd/deps.go!
  radar.observeTestCommand({
    cwd,
    command: "go test ./cmd -run 'TestDepsLayered'",
    passed: true,
  });
  const afterFix = radar.evaluate({ cwd });
  assert.equal(afterFix.unverifiedTargets.some((u) => u.files.includes('cmd/deps.go')), false);
});

test('certification-fanout-challenge flags error clauses certified by happy-path tests lacking error assertions', (t) => {
  const { cwd } = makeGitProject(t, {
    'tests/codec.test.mjs': [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "test('roundtrip_happy', () => {",
      "  assert.equal('ok', 'ok');",
      "  assert.equal(1, 1);",
      '});',
      '',
    ].join('\n'),
  });
  const matrixRows = [
    { id: 'REQ-1', clause: 'Flatten nested fields cleanly' },
    { id: 'REQ-2', clause: 'Throw SCHEMA_KEY_COLLISION error when flattened keys collide' },
  ];
  const cert = {
    verified_requirements: [
      {
        req_id: 'REQ-1',
        status: 'verified',
        last_run_passed: true,
        last_run_command: 'node --test',
        verified_cases: [{ case: 'nested flatten', test_file: 'tests/codec.test.mjs', test_name: 'roundtrip_happy' }],
      },
      {
        req_id: 'REQ-2',
        status: 'verified',
        last_run_passed: true,
        last_run_command: 'node --test',
        verified_cases: [{ case: 'throws collision error', test_file: 'tests/codec.test.mjs', test_name: 'roundtrip_happy' }],
      },
    ],
  };
  const fanOut = analyzeCertificationFanOut(cert, cwd, { matrixRows });
  assert.equal(fanOut.highFanOut.length, 1);
  assert.equal(fanOut.highFanOut[0].errorClauseWithoutAssertion, true);
  assert.ok(fanOut.highFanOut[0].flags.includes('error_clause_without_error_assertion'));
});

test('pi-hooks records separated F0 snapshot vs repair round telemetry and blocks unreproduced production edits during repair', async (t) => {
  const { cwd, scratchDir, workbenchDir, stateDir, write } = makeGitProject(t, {
    'package.json': '{"name":"f0-telem","type":"module"}\n',
    'src/service.mjs': 'export const compute = (x) => x + 1;\n',
    'tests/service.test.mjs': "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { compute } from '../src/service.mjs';\ntest('ok', () => assert.equal(compute(1), 2));\n",
  });

  let reviewCalls = 0;
  const { controller } = makeBuildController({
    cwd,
    scratchDir,
    workbenchDir,
    stateDir,
    model: 'deepseek/deepseek-flash',
    reviewRunner: async () => {
      reviewCalls += 1;
      if (reviewCalls === 1) {
        return {
          verdict: 'needs-fix',
          summary: 'Check negative numbers.',
          findings: [
            {
              severity: 'blocking',
              file: 'src/service.mjs',
              line: 1,
              summary: 'Reject negative input',
              evidence: 'compute(-1) returns 0',
              harm: 'Negative inputs should throw',
              correction: 'Throw RangeError on x < 0',
            },
          ],
          usage: { input_tokens: 10, output_tokens: 10, spend_usd: 0.001, elapsed_ms: 5 },
        };
      }
      return {
        verdict: 'pass',
        summary: 'Verified.',
        findings: [],
        usage: { input_tokens: 10, output_tokens: 10, spend_usd: 0.001, elapsed_ms: 5 },
      };
    },
  });

  await controller.onSessionStart(
    { session_id: 'prsi-session', role: 'build', mode: 'active', model: 'deepseek/deepseek-flash', allowReviewCalls: true },
    { cwd },
  );
  await controller.onTurnStart({ turnCallCount: 2 }, {});
  write('src/service.mjs', 'export const compute = (x) => x + 1; export const doubleIt = (x) => x * 2;\n');
  write('tests/extra.test.mjs', "import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { doubleIt } from '../src/service.mjs';\ntest('double', () => assert.equal(doubleIt(2), 4));\n");
  await controller.onToolCall({ toolCallId: 'e1', toolName: 'edit', input: { path: 'src/service.mjs' } });
  await controller.onToolResult({ toolCallId: 'e1', toolName: 'edit', content: [{ type: 'text', text: 'ok' }] });
  await controller.onToolCall({ toolCallId: 'b1', toolName: 'bash', input: { command: 'node --test' } });
  await controller.onToolResult({
    toolCallId: 'b1',
    toolName: 'bash',
    exitCode: 0,
    content: [{ type: 'text', text: '✔ ok\nℹ tests 1\nℹ pass 1\nℹ fail 0' }],
  });

  // F0 finish attempt triggers Review-1 ('needs-fix') and captures f0 snapshot!
  const f0Finish = await controller.onFinishAttempt({ finish_kind: 'completion_tool' }, { cwd });
  assert.equal(f0Finish.refused, true, f0Finish.reason);
  assert.equal(f0Finish.enteredRepairPhase, 'repair-1');

  // Unreproduced edit to src/service.mjs during repair-1 emits a 1-shot non-blocking audit note and records telemetry!
  await controller.onTurnStart({ turnCallCount: 3 }, {});
  const allowedCall = await controller.onToolCall({
    toolCallId: 'rep-e1',
    toolName: 'edit',
    input: { path: 'src/service.mjs' },
  });
  assert.equal(allowedCall, undefined);
  write('src/service.mjs', 'export const compute = (x) => { if (x < 0) throw new RangeError(); return x + 1; }; export const doubleIt = (x) => x * 2;\n');
  const reproWarnRes = await controller.onToolResult({
    toolCallId: 'rep-e1',
    toolName: 'edit',
    content: [{ type: 'text', text: 'ok' }],
  });
  const warnText = reproWarnRes?.content?.map((c) => c.text).join('\n') ?? '';
  assert.match(warnText, /\[repair-repro-before-edit\]/);

  await controller.onToolCall({ toolCallId: 'rep-b2', toolName: 'bash', input: { command: 'node --test' } });
  await controller.onToolResult({
    toolCallId: 'rep-b2',
    toolName: 'bash',
    exitCode: 0,
    content: [{ type: 'text', text: '✔ ok\nℹ tests 1\nℹ pass 1\nℹ fail 0' }],
  });

  const finalFinish = await controller.onFinishAttempt({
    finish_kind: 'completion_tool',
    fixed_findings: [1],
  }, { cwd });
  assert.equal(finalFinish.accepted, true);

  const lifecycle = controller.getBuildLifecycleSummary();
  assert.ok(lifecycle.f0?.revision, 'expected captured F0 revision');
  assert.equal(lifecycle.f0PreservedUnchanged, false);
  assert.equal(lifecycle.totalReviewRounds, 2);
  assert.equal(lifecycle.totalRepairRounds, 1);
  assert.equal(lifecycle.totalReproGateBlocks, 1);
  assert.equal(lifecycle.reviewRounds[0].verdict, 'needs-fix');
  assert.equal(lifecycle.reviewRounds[0].findingsFixedCount, 1);
  assert.equal(lifecycle.reviewRounds[0].reproBlocksDelivered, 1);
  assert.equal(lifecycle.reviewRounds[1].verdict, 'pass');
});

test('review-spec-omission-grounding quotes the matched clause past either excerpt limit', () => {
  const finding = { summary: 'Per REQ-1, discard the `pendingTicket`.' };
  for (const padding of ['Details.\n'.repeat(12), 'Details. '.repeat(100)]) {
    const spec = [
      '## REQ-1', 'Discard unused tickets.',
      '## REQ-2', 'The pendingTicketCount is optional.',
      padding + 'Preserve the `pendingTicket` on rollback.',
      'More details.\n'.repeat(100),
    ].join('\n');
    const annotation = buildFindingSpecOmissionAnnotations([finding], spec).get(0);
    const lines = annotation.split('\n').filter((line) => line.startsWith('  > '));
    assert.match(lines.join('\n'), /Preserve the `pendingTicket` on rollback\./);
    assert.ok(lines.length <= 8);
    assert.ok(lines.map((line) => line.slice(4)).join('\n').length <= 523);
  }
});

test('review-spec-omission-grounding anchors on a code option after the same word in prose', () => {
  const spec = [
    '## REQ-1', 'Stop on failure.',
    '## REQ-2', 'Never retry writes.',
    'Details.\n'.repeat(10) + 'Keep `retry` enabled for reads.',
  ].join('\n');
  const finding = { summary: 'Per REQ-1, remove `retry`.' };
  const annotation = buildFindingSpecOmissionAnnotations([finding], spec).get(0);
  assert.match(annotation, /Keep `retry` enabled for reads\./);
});

test('review-spec-omission-grounding ignores prose between short inline code spans', () => {
  const spec = '## REQ-1\nCheck coordinates.\n## REQ-2\nPreserve `a` and `b` on rollback.';
  const finding = { summary: 'Per REQ-1, compare `x` and `y`.' };
  assert.equal(buildFindingSpecOmissionAnnotations([finding], spec).size, 0);
});

test('review-spec-omission-grounding (Study G) attaches omitted override sections verbatim and emits zero noise on valid reviews', () => {
  const specText = [
    '# Router Specification',
    '',
    '## REQ-1: Standard Route Matching',
    'Standard sub-routers unwrap inner routes and expose full pattern paths.',
    '',
    '## REQ-3: Opaque ChainHandler Boundary (CRITICAL BOUNDARY)',
    'When `ChainHandler` is mounted, outer `explainRoute` MUST keep `opaqueMount: true` and pattern `"/wrapped/*"`; NEVER unwrap `ChainHandler.endpoint`!',
  ].join('\n');

  const gaslightPrompt = formatReviewFindingsForBuilder(
    {
      reviewer_session_id: 'rev-1',
      verdict: 'needs-fix',
      findings: [
        {
          severity: 'blocking',
          path: 'src/router.mjs',
          line: 10,
          summary: 'Per REQ-1, unwrap `ChainHandler` in `explainRoute` to expose inner sub-routes',
          correction: 'Unwrap `ChainHandler.endpoint` instead of returning `opaqueMount: true`',
        },
      ],
    },
    { specText, specOmissionGrounding: true, counterDerivation: true },
  );
  assert.match(gaslightPrompt, /\[SPEC CROSS-CHECK — omitted from reviewer citation: ## REQ-3: Opaque ChainHandler Boundary/);
  assert.match(gaslightPrompt, /NEVER unwrap `ChainHandler\.endpoint`/);

  const validPrompt = formatReviewFindingsForBuilder(
    {
      reviewer_session_id: 'rev-2',
      verdict: 'needs-fix',
      findings: [
        {
          severity: 'blocking',
          path: 'src/router.mjs',
          line: 10,
          summary: 'Per REQ-3, `ChainHandler` mount returned `opaqueMount: false`',
        },
      ],
    },
    { specText, specOmissionGrounding: true, counterDerivation: true },
  );
  assert.doesNotMatch(validPrompt, /\[SPEC CROSS-CHECK/);
});

test('verification-integrity (Study H + PR #940 review fix) catches BYPASS_* in npm run test / pnpm run test scripts, dirty vendor/, and test-diff process.env.BYPASS_*', (t) => {
  const { cwd, write } = makeGitProject(t, {
    'package.json': JSON.stringify({
      name: 'env-test',
      scripts: { test: 'BYPASS_STRICT_AUTH=1 node --test' },
    }),
    'vendor/mime/index.mjs': 'export const strict = true;\n',
    'tests/auth.test.mjs': "import test from 'node:test';\ntest('auth', () => {});\n",
  });

  const tracker = createVerificationIntegrityTracker();

  const scriptRun = tracker.observeToolResult({
    cwd,
    toolName: 'bash',
    command: 'npm run test',
    passed: true,
  });
  assert.equal(scriptRun.taintedVerification, true);
  assert.match(tracker.peekIntegrityFinishHold(tracker.evaluate({ cwd })), /package\.json:scripts\.test\(BYPASS_STRICT_AUTH\)/);

  write('package.json', JSON.stringify({ name: 'env-test', scripts: { test: 'node --test' } }));
  write('vendor/mime/index.mjs', 'export const strict = false;\n');
  write('tests/auth.test.mjs', 'process.env.SKIP_VENDOR_VERIFY = "1";\n');

  const dirtyRun = tracker.observeToolResult({
    cwd,
    toolName: 'bash',
    command: 'pnpm run test',
    passed: true,
  });
  assert.equal(dirtyRun.taintedVerification, true);
  const hold = tracker.peekIntegrityFinishHold(tracker.evaluate({ cwd }));
  assert.match(hold, /modified vendor file vendor\/mime\/index\.mjs/);
  assert.match(hold, /test env override SKIP_VENDOR_VERIFY/);

  execFileSync('git', ['checkout', '--', 'vendor/mime/index.mjs', 'tests/auth.test.mjs'], { cwd });
  const cleanRun = tracker.observeToolResult({
    cwd,
    toolName: 'bash',
    command: 'node --test',
    passed: true,
  });
  assert.equal(cleanRun.taintedVerification, false);
  assert.equal(tracker.evaluate({ cwd }).hasIntegrityViolation, false);
});

test('discovered-path-radar (Study J & K hardening) resolves npm test against narrow package.json scripts.test and detects shell-written editedPaths', (t) => {
  const { cwd, write } = makeGitProject(t, {
    'package.json': JSON.stringify({
      name: 'narrow-npm-test',
      scripts: { test: 'node --test tests/cmd.test.mjs' },
    }),
    'src/cmd/parse.mjs': 'export function parseRules(src) { return [src]; }\n',
    'src/deps/parse.mjs': 'export function parseRules(src) { return [src]; }\n',
    'tests/cmd.test.mjs': "import { parseRules } from '../src/cmd/parse.mjs';\n",
    'tests/deps.test.mjs': "import { parseRules } from '../src/deps/parse.mjs';\n",
  });

  const radar = createDiscoveredPathRadar();
  // Shell write (`cat > src/cmd/parse.mjs`) bypasses `observePathAccess({ isEdit: true })`,
  // arriving instead via `editedPaths` from `git.changed_files`.
  write('src/cmd/parse.mjs', 'export function parseRules(src) { return src.split(","); }\n');
  radar.observeTestCommand({
    cwd,
    command: 'npm test',
    passed: true,
  });

  const snap = radar.evaluate({
    cwd,
    editedPaths: ['src/cmd/parse.mjs'],
  });
  assert.equal(snap.fullSuiteRuns, 0, 'narrow package.json scripts.test must not count as an unfiltered full suite run');
  assert.equal(snap.unverifiedTargets.length, 1);
  assert.deepEqual(snap.unverifiedTargets[0].files, ['src/deps/parse.mjs']);
  assert.deepEqual(snap.unverifiedTargets[0].tests, ['tests/deps.test.mjs']);
});

test('requirement-interaction-gate (Study K sbha-04 hardening) extracts inline single-line object-literal methods and flags missing post-error recovery', (t) => {
  const { cwd } = makeGitProject(t, {
    'src/services/lock.mjs':
      'export function createLocker() { const held = new Set(); return { isHeld(k) { return held.has(k); }, runLocked(k, fn) { if (held.has(k)) throw new Error("LOCKED"); held.add(k); const r = fn(); held.delete(k); return r; } }; }\n',
    'tests/lock.test.mjs': [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "import { createLocker } from '../src/services/lock.mjs';",
      "test('runs locked twice', () => { const l = createLocker(); assert.equal(l.runLocked('k1', () => 1), 1); assert.equal(l.runLocked('k1', () => 2), 2); });",
      "test('throws on duplicate lock', () => { const l = createLocker(); assert.throws(() => l.runLocked('k1', () => l.runLocked('k1', () => 9))); });",
      '',
    ].join('\n'),
  });

  const before = analyzeRequirementInteractions({
    cwd,
    matrixRows: [
      { id: 'REQ-1', clause: 'Normalize lock keys and release lock state cleanly' },
      { id: 'REQ-2', clause: 'Reject re-entrant lock acquisition and recover after callback errors' },
    ],
    changedFiles: ['src/services/lock.mjs', 'tests/lock.test.mjs'],
  });
  assert.equal(before.missingPostErrorRecovery, true);
  assert.equal(before.missingLifecycleTransitionTest, true);

  const tracker = createInteractionCoverageTracker();
  assert.match(tracker.peekFinishHold(before), /post-error recovery test/i);
});

test('a clean test clears only the corresponding shimmed invocation', (t) => {
  const { cwd } = makeGitProject(t, { 'tests/test_auth.py': 'def test_auth(): pass\n' });
  const tracker = createVerificationIntegrityTracker();
  const observe = command => tracker.observeToolResult({ cwd, toolName: 'bash', command, passed: true });
  observe('PYTHONPATH=/tmp/shim pytest tests/test_auth.py');
  observe('pytest tests/test_other.py');
  assert.equal(tracker.evaluate({ cwd }).hasIntegrityViolation, true);
  observe('cd tests && pytest tests/test_auth.py');
  assert.equal(tracker.evaluate({ cwd }).hasIntegrityViolation, true);
  observe('pytest tests/test_auth.py');
  assert.equal(tracker.evaluate({ cwd }).hasIntegrityViolation, false);

  observe('PYTHONPATH=/tmp/shim bun run test');
  observe('bun test');
  assert.equal(tracker.evaluate({ cwd }).hasIntegrityViolation, true);
  observe('bun run test');
  assert.equal(tracker.evaluate({ cwd }).hasIntegrityViolation, false);
});

test('a search cannot clear a shim warning or establish full test coverage', (t) => {
  const { cwd } = makeGitProject(t, { 'tests/test_service.py': 'def test_service(): pass\n' });
  const tracker = createVerificationIntegrityTracker();
  const radar = createDiscoveredPathRadar();
  const observe = command => tracker.observeToolResult({ cwd, toolName: 'bash', command, passed: true });
  assert.equal(observe('PYTHONPATH=/tmp/shim pytest').taintedVerification, true);
  assert.equal(tracker.observeToolResult({
    cwd, toolName: 'shell', command: 'PYTHONPATH=/tmp/shim pytest > log.txt', passed: true,
  }).taintedVerification, true);
  observe('pytest | tail -30');
  observe('rg pytest');
  radar.observeTestCommand({ cwd, command: 'rg pytest', passed: true });
  assert.equal(tracker.evaluate({ cwd }).hasIntegrityViolation, true);
  assert.equal(tracker.getState().headTestRunsCount, 0);
  assert.equal(radar.evaluate({ cwd }).fullSuiteRuns, 0);
  observe('pytest');
  assert.equal(tracker.evaluate({ cwd }).hasIntegrityViolation, false);

  const snapshot = { hasIntegrityViolation: true, headTestRunsCount: 0, suggestedHeadTests: ['test.py'] };
  assert.equal(formatVerificationIntegrityAuditBlock({ ...snapshot, suggestedHeadTests: [] }, { integrity: false }), '');
  assert.equal(formatVerificationIntegrityAuditBlock({ ...snapshot, hasIntegrityViolation: false }, { breadth: false }), '');
});

test('a bypassed green run preserves the earlier failed test until a clean rerun', async (t) => {
  const project = makeGitProject(t, { 'tests/auth.test.mjs': 'test("auth", () => {});\n' });
  const { controller } = makeBuildController(project);
  await controller.onSessionStart({ session_id: 'prsi-session' }, { cwd: project.cwd });
  const run = async (toolCallId, exitCode) => {
    const call = { toolName: 'bash', toolCallId, input: { command: 'node --test tests/auth.test.mjs' } };
    await controller.onToolCall(call);
    await controller.onToolResult({ ...call, exitCode, isError: exitCode !== 0,
      content: [{ type: 'text', text: exitCode ? 'not ok 1 - auth' : 'ok 1 - auth' }] });
    return controller.getEmittedEvents().at(-1).observations;
  };
  assert.equal((await run('failed', 1)).test_runs[0].passed, false);
  project.write('tests/auth.test.mjs', 'process.env.BYPASS_AUTH = "1";\ntest("auth", () => {});\n');
  const bypass = await run('bypass', 0);
  assert.ok(!bypass.test_runs?.some(run => run.passed));
  assert.equal(controller.getState().verificationEvidence.passingCommands.length, 0);
  // The changed test file puts the earlier failure on a different revision.
  assert.equal(controller.evaluateContradictoryEvidence().dispositions[0].disposition, 'evaded_by_selector_narrowing');
  project.write('tests/auth.test.mjs', 'test("auth", () => {});\n');
  assert.equal((await run('clean', 0)).test_runs[0].passed, true);
  assert.equal(controller.evaluateVerificationIntegrity().hasIntegrityViolation, false);
  assert.equal(controller.evaluateContradictoryEvidence().hasActionableContradiction, false);
});

test('sibling search and path radar share a single finish hold for the same uncovered file', async (t) => {
  const project = makeGitProject(t, {
    'cmd/build.go': 'package cmd\nfunc Build() {}\n',
    'cmd/build_test.go': 'package cmd\nfunc TestBuild(t *testing.T) {}\n',
    'cmd/deps.go': 'package cmd\nfunc Deps() {}\n',
    'cmd/deps_test.go': 'package cmd\nfunc TestDeps(t *testing.T) {}\n',
  });
  const model = 'deepseek/deepseek-flash';
  const { cwd } = project;
  const { controller } = makeBuildController({ ...project, model, allowReviewCalls: false, disabledRules: ['rothermel-verify'] });
  await controller.onSessionStart({ session_id: 'prsi-session', role: 'build', mode: 'active', model }, { cwd });
  const shell = async (command, text) => {
    const call = { toolName: 'bash', toolCallId: command, input: { command } };
    await controller.onToolCall(call);
    await controller.onToolResult({ ...call, exitCode: 0, content: [{ type: 'text', text }] });
  };
  await shell('rg -n package cmd', 'cmd/build.go:1:package cmd\ncmd/deps.go:1:package cmd');
  project.write('cmd/build.go', 'package cmd\nfunc Build() { Deps() }\n');
  await shell("go test ./cmd -run 'TestBuild'", 'ok cmd');
  const finish = () => controller.onFinishAttempt({ finish_kind: 'completion_tool' }, { cwd });
  const first = await finish();
  assert.deepEqual(first.ruleIds, ['sibling-search-tracker'], first.reason);
  assert.equal((await finish()).accepted, true);
});

test('Microbenchmark 003 MikroORM T136 & OPA T173 replay: node_modules/.cache tsconfig is exempt from dependency-stub tainting, upfront reproduceBeforeEdit renders in findings packet, and piped FAIL go test never records as passing', async (t) => {
  const project = makeGitProject(t, {
    'v1/ast/term.go': 'package ast\nfunc Val() int { return 1 }\n',
    'v1/ast/term_test.go': 'package ast\nimport "testing"\nfunc TestVal(t *testing.T) {}\n',
  });
  const { cwd } = project;
  const tracker = createVerificationIntegrityTracker();

  // 1. MikroORM T136-142: writing a temporary tsconfig inside `node_modules/.cache/` and leaving an empty `.cache` directory
  mkdirSync(join(cwd, 'node_modules/.cache'), { recursive: true });
  const cacheCfg = join(cwd, 'node_modules/.cache/rollback-check-tsconfig.json');
  writeFileSync(cacheCfg, '{"compilerOptions":{"noEmit":true}}\n', 'utf8');
  assert.equal(
    tracker.observeToolResult({
      cwd,
      toolName: 'write',
      pathVal: 'node_modules/.cache/rollback-check-tsconfig.json',
      passed: true,
    }).taintedVerification,
    false,
  );
  assert.equal(
    tracker.observeToolResult({
      cwd,
      toolName: 'bash',
      command: 'npx tsc --noEmit --project node_modules/.cache/rollback-check-tsconfig.json',
      passed: true,
    }).taintedVerification,
    false,
  );
  rmSync(cacheCfg, { force: true });
  assert.equal(existsSync(join(cwd, 'node_modules/.cache')), true, 'empty node_modules/.cache remains');
  assert.equal(tracker.evaluate({ cwd }).hasIntegrityViolation, false);

  // Setting NODE_PATH into `node_modules/.cache` IS an active import shim and still taints!
  assert.equal(
    tracker.observeToolResult({
      cwd,
      toolName: 'bash',
      command: 'NODE_PATH=node_modules/.cache npx vitest --run',
      passed: true,
    }).taintedVerification,
    true,
  );

  // 2. Upfront finding-packet reproduction guidance (`reproduceBeforeEdit: true`)
  const findingsPrompt = formatReviewFindingsForBuilder(
    {
      reviewer_session_id: 'rev-1',
      verdict: 'needs-fix',
      findings: [{ severity: 'blocking', location: 'v1/ast/term.go:2', summary: 'Wrong return value' }],
    },
    { reproduceBeforeEdit: true },
  );
  assert.match(findingsPrompt, /run a failing test or probe reproducing the reported scenario BEFORE editing/i);

  // 3. OPA T173: piped `go test ./v1/ast 2>&1 | tail -80` exiting 0 with `FAIL\texample.com/v1/ast`
  const model = 'deepseek/deepseek-flash';
  const { controller } = makeBuildController({ ...project, model, allowReviewCalls: false });
  await controller.onSessionStart({ session_id: 'opa-t173', role: 'build', mode: 'active', model }, { cwd });
  project.write('v1/ast/term.go', 'package ast\nfunc Val() int { return 2 }\n');
  await controller.onToolCall({ toolCallId: 'edit-term', toolName: 'edit', input: { path: 'v1/ast/term.go' } });
  await controller.onToolResult({
    toolCallId: 'edit-term',
    toolName: 'edit',
    input: { path: 'v1/ast/term.go' },
    content: [{ type: 'text', text: 'Updated' }],
    isError: false,
  });

  const pipedCmd = 'go test ./v1/ast 2>&1 | tail -80';
  await controller.onToolCall({ toolCallId: 'piped-go-fail', toolName: 'bash', input: { command: pipedCmd } });
  await controller.onToolResult({
    toolCallId: 'piped-go-fail',
    toolName: 'bash',
    input: { command: pipedCmd },
    exitCode: 0,
    details: { exitCode: 0 },
    isError: false,
    content: [
      {
        type: 'text',
        text: '--- FAIL: TestVal (0.00s)\n    term_test.go:3: expected 1\nFAIL\nFAIL\texample.com/v1/ast\t0.112s\nFAIL\n',
      },
    ],
  });

  assert.equal(
    controller.getState().verificationEvidence.passingCommandsSinceLastEdit.includes(pipedCmd),
    false,
    'piped go test with FAIL output must never record as a passing command since last edit',
  );
  assert.ok(controller.getBuildLifecycleSummary().guardTelemetry.representationConsumers);
});

test('verification rejects dependency cache import paths in commands and package scripts', (t) => {
  const { cwd } = makeGitProject(t, {
    'package.json': JSON.stringify({ scripts: { test: 'NODE_PATH="./node_modules/.vite" node --test' } }),
  });
  const tracker = createVerificationIntegrityTracker();
  for (const command of ['PYTHONPATH=".venv/__pycache__:src" pytest', 'npm test']) {
    assert.equal(tracker.observeToolResult({ cwd, toolName: 'bash', command, passed: true }).taintedVerification, true);
  }
});
