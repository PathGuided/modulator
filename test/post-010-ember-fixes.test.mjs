import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import {
  analyzeSiblingContinuationScope,
  createPassingSelectionRetentionTracker,
  createPiAdapter,
  createPiHookController,
  evaluateSiblingContinuationTests,
  parsePassingTestSelections,
} from '../src/adapters/pi/index.mjs';
import { piStudyOptions } from '../src/adapters/pi/study.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { createTrustStore, discoverPacks, enginePackOptions, resolvePacks } from '../src/packs/index.mjs';
import {
  readBuildAcceptance,
  readSelfReview,
  reviewActivityRows,
  reviewReasonLines,
  summarizeReviewActivity,
} from '../scripts/ab-reviews.mjs';
import { buildSummaryData, collectResults } from '../scripts/ab.mjs';

function makeRepo(t, files = {}) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'mod-p010-ember-')));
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
    disabledRules = [],
    reviewRunner = null,
    withStudy = false,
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
    sessionId: 'post-010-ember-test',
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
    role: 'build',
    mode: 'active',
    disabledRules,
    ...(study?.hooks ?? {}),
  });
  return { controller, adapter, engine };
}

test('Item 1 (sibling-continuation-audit): detects standard and reversed counter names, suppresses unrelated decrements, terminal paths, and wrapped continuations, and separates test recognition from full unwind coverage', (t) => {
  // 1a. Reversed counter names (`st.depthCur = candidate`, `st.errorDepthCur++`) paired with `defer` decrement + `mh.ServeHTTP(w, r, next)`
  const reversedRepo = makeRepo(t, {
    'modules/http/routes.go': [
      'package http',
      'func wrapMiddleware(mh MiddlewareHandler) Middleware {',
      '  return func(next Handler) Handler {',
      '    return HandlerFunc(func(w ResponseWriter, r *Request) error {',
      '      return mh.ServeHTTP(w, r, next)',
      '    })',
      '  }',
      '}',
    ].join('\n'),
  });
  reversedRepo.write(
    'modules/http/routes.go',
    [
      'package http',
      'func wrapMiddleware(mh MiddlewareHandler) Middleware {',
      '  return func(next Handler) Handler {',
      '    return HandlerFunc(func(w ResponseWriter, r *Request) error {',
      '      st := stateFromContext(r)',
      '      if st.inErrors {',
      '        st.errorDepthCur++',
      '        defer func() { st.errorDepthCur-- }()',
      '        return mh.ServeHTTP(w, r, next)',
      '      }',
      '      candidate := st.depthCur + 1',
      '      if candidate > st.depthPeak { st.depthPeak = candidate }',
      '      st.depthCur = candidate',
      '      defer func() { if st.depthCur > 0 { st.depthCur-- } }()',
      '      return mh.ServeHTTP(w, r, next)',
      '    })',
      '  }',
      '}',
    ].join('\n'),
  );
  const reversedSnap = analyzeSiblingContinuationScope({ cwd: reversedRepo.cwd });
  assert.equal(reversedSnap.triggered, true);
  assert.deepEqual(reversedSnap.flaggedFiles, ['modules/http/routes.go']);

  // 1b. Standard counter order (`st.curDepth = candidate` / `st.curDepth--`)
  const standardRepo = makeRepo(t, {
    'modules/http/routes.go': 'package http\nfunc run(w ResponseWriter, r *Request, next Handler) error {\n  return dispatch(w, r, next)\n}\n',
  });
  standardRepo.write(
    'modules/http/routes.go',
    [
      'package http',
      'func run(w ResponseWriter, r *Request, next Handler) error {',
      '  st.curDepth = st.curDepth + 1',
      '  defer func() { st.curDepth-- }()',
      '  return dispatch(w, r, next)',
      '}',
    ].join('\n'),
  );
  assert.equal(analyzeSiblingContinuationScope({ cwd: standardRepo.cwd }).triggered, true);

  // 1c. Unrelated counter decrement (`st.inflight++` / `st.inflight--`) must NOT trigger
  const unrelatedRepo = makeRepo(t, {
    'modules/http/routes.go': 'package http\nfunc run(w ResponseWriter, r *Request, next Handler) error {\n  return mh.ServeHTTP(w, r, next)\n}\n',
  });
  unrelatedRepo.write(
    'modules/http/routes.go',
    [
      'package http',
      'func run(w ResponseWriter, r *Request, next Handler) error {',
      '  st.inflight++',
      '  defer func() { st.inflight-- }()',
      '  return mh.ServeHTTP(w, r, next)',
      '}',
    ].join('\n'),
  );
  assert.equal(analyzeSiblingContinuationScope({ cwd: unrelatedRepo.cwd }).triggered, false);

  // 1d. Terminal handler with `next Handler` in method signature that NEVER forwards or calls `next` must NOT trigger
  const terminalRepo = makeRepo(t, {
    'modules/http/terminal.go': 'package http\nfunc (h *Responder) ServeHTTP(w ResponseWriter, r *Request, next Handler) error {\n  return w.Write("ok")\n}\n',
  });
  terminalRepo.write(
    'modules/http/terminal.go',
    [
      'package http',
      'func (h *Responder) ServeHTTP(w ResponseWriter, r *Request, next Handler) error {',
      '  st.depthCur = st.depthCur + 1',
      '  defer func() { st.depthCur-- }()',
      '  if next == nil { return nil }',
      '  return w.Write("ok")',
      '}',
    ].join('\n'),
  );
  assert.equal(analyzeSiblingContinuationScope({ cwd: terminalRepo.cwd }).triggered, false);

  // 1e. Already-repaired continuations (both helper-wrapped `wrapContainerNext(next, exit)` and inline unwinding closure) must NOT trigger
  const wrappedRepo = makeRepo(t, {
    'modules/http/invoke.go': [
      'package http',
      'func (inv *Invoke) ServeHTTP(w ResponseWriter, r *Request, next Handler) error {',
      '  return route.Compile(next).ServeHTTP(w, r)',
      '}',
    ].join('\n'),
    'modules/http/subroute.go': [
      'package http',
      'func (sr *Subroute) ServeHTTP(w ResponseWriter, r *Request, next Handler) error {',
      '  return sr.Routes.Compile(next).ServeHTTP(w, r)',
      '}',
    ].join('\n'),
  });
  wrappedRepo.write(
    'modules/http/invoke.go',
    [
      'package http',
      'func (inv *Invoke) ServeHTTP(w ResponseWriter, r *Request, next Handler) error {',
      '  exit, err := enterContainerDepth(w, r)',
      '  if err != nil { return err }',
      '  defer exit()',
      '  return route.Compile(wrapContainerNext(next, exit)).ServeHTTP(w, r)',
      '}',
    ].join('\n'),
  );
  wrappedRepo.write(
    'modules/http/subroute.go',
    [
      'package http',
      'func (sr *Subroute) ServeHTTP(w ResponseWriter, r *Request, next Handler) error {',
      '  st.depthCur++',
      '  defer func() { if !exited { st.depthCur-- } }()',
      '  wrappedNext := HandlerFunc(func(w2 ResponseWriter, r2 *Request) error {',
      '    st.depthCur--',
      '    exited = true',
      '    return next.ServeHTTP(w2, r2)',
      '  })',
      '  return sr.Routes.Compile(wrappedNext).ServeHTTP(w, r)',
      '}',
    ].join('\n'),
  );
  assert.equal(analyzeSiblingContinuationScope({ cwd: wrappedRepo.cwd }).triggered, false);

  // 1f. Measure test recognition independently: `MaxSubrouteDepth: 1`, `rec.Code != 200`, and `plan.PolicyReport.SubrouteDepth != 1`
  // credit `hasSiblingPassAndPeak` + `hasNestedBreach`, while `satisfied` stays FALSE until restoration & terminal unwind are asserted!
  const partialTestCov = evaluateSiblingContinuationTests([
    {
      path: 'modules/http/policy_test.go',
      added: [
        'package http',
        'import "testing"',
        'func TestPolicySubrouteSiblingDepth(t *testing.T) {',
        '  cfg := &Budgets{MaxSubrouteDepth: 1}',
        '  _ = cfg',
        '  if rec.Code != 200 { t.Fatalf("expected 200 got %d", rec.Code) }',
        '  if plan.PolicyReport.SubrouteDepth != 1 { t.Fatalf("expected peak 1") }',
        '  // Nested grandchild breach',
        '  nestedCfg := &Budgets{MaxSubrouteDepth: 1}',
        '  _ = nestedCfg',
        '  if nestedRec.Code != 508 { t.Fatalf("expected 508") }',
        '}',
      ].join('\n'),
    },
  ]);
  assert.equal(partialTestCov.hasSiblingPassAndPeak, true);
  assert.equal(partialTestCov.hasNestedBreach, true);
  assert.equal(partialTestCov.hasLegalSequentialSibling, false);
  assert.equal(partialTestCov.hasUnwind, false);
  assert.equal(partialTestCov.satisfied, false);

  const fullTestCov = evaluateSiblingContinuationTests([
    {
      path: 'modules/http/policy_test.go',
      added: [
        'package http',
        'import "testing"',
        'func TestPolicySubrouteSiblingDepth(t *testing.T) {',
        '  cfg := &Budgets{MaxSubrouteDepth: 1}',
        '  _ = cfg',
        '  if rec.Code != 200 { t.Fatalf("expected 200") }',
        '  if plan.PolicyReport.SubrouteDepth != 1 { t.Fatalf("expected peak 1") }',
        '  if st.depthCur != 0 { t.Fatalf("expected depthCur restored to 0") }',
        '}',
        'func TestNestedGrandchildBreach(t *testing.T) {',
        '  cfg := &Budgets{MaxSubrouteDepth: 1}',
        '  _ = cfg',
        '  if rec.Code != 508 { t.Fatalf("expected 508") }',
        '}',
        'func TestTerminalChildErrorUnwind(t *testing.T) {',
        '  if st.depthCur != 0 { t.Fatalf("expected unwind to 0") }',
        '}',
      ].join('\n'),
    },
  ]);
  assert.equal(fullTestCov.hasLegalSequentialSibling, true);
  assert.equal(fullTestCov.hasNestedBreach, true);
  assert.equal(fullTestCov.hasUnwind, true);
  assert.equal(fullTestCov.satisfied, true);
});

test('Item 2a (empty disposition retry): prose claims with empty arrays prompt structured IDs once without inferring fixes or spending the final retry, then either stop on repeated empty arrays or recover on valid mixed fix/rejection', async (t) => {
  // Confirm schema guidance in extensions/modulator.ts explicitly warns prose in summary never closes findings
  const extText = readFileSync(new URL('../extensions/modulator.ts', import.meta.url), 'utf8');
  assert.match(extText, /Prose in summary never closes findings/);

  async function setupReviewedBuild() {
    const repo = makeRepo(t, {
      'lib/policies.py': [
        'def explain_policy(stmt, joinedload=True):',
        '    return {"join_count": 1, "tables": ["users", "orders"]}',
        '',
        'def flush_postcheck(projected):',
        '    return projected',
      ].join('\n'),
      'test/test_policies.py': 'from lib.policies import explain_policy\ndef test_ok(): assert explain_policy("SELECT 1")["join_count"] == 1\n',
    });

    let reviewCalls = 0;
    const { controller } = buildController(repo.cwd, repo.scratchDir, repo.stateDir, {
      withStudy: true,
      disabledRules: [
        'late-spec-recall',
        'pre-review-probe-ratchet',
        'repair-repro-before-edit',
        'rothermel-verify',
      ],
      reviewRunner: async () => {
        reviewCalls += 1;
        if (reviewCalls === 1) {
          return {
            verdict: 'needs-fix',
            findings: [
              { id: 'F1', severity: 'blocking', path: 'lib/policies.py', line: 1, summary: 'Dry-run ignores joinedload.' },
              { id: 'F2', severity: 'blocking', path: 'lib/policies.py', line: 4, summary: 'Flush cap uses passive projection.' },
              { id: 'F3', severity: 'blocking', path: 'lib/policies.py', line: 4, summary: 'Snapshot misses lazy ledgers.' },
              { id: 'F4', severity: 'advisory', path: 'lib/policies.py', line: 1, summary: 'Consider deduplicating winners.' },
            ],
          };
        }
        return { verdict: 'pass', findings: [] };
      },
    });

    await controller.onSessionStart({}, { cwd: repo.cwd });
    repo.write(
      'lib/policies.py',
      [
        'def explain_policy(stmt, joinedload=True):',
        '    return {"join_count": 1, "tables": ["users", "orders"]}',
        '',
        'def flush_postcheck(projected):',
        '    return max(0, projected)',
      ].join('\n'),
    );
    const e0 = { toolName: 'edit', toolCallId: 'e0', input: { path: 'lib/policies.py' } };
    await controller.onToolCall(e0);
    await controller.onToolResult({ ...e0, isError: false, content: [{ type: 'text', text: 'ok' }] });
    const run0 = { toolName: 'bash', toolCallId: 'run0', input: { command: 'pytest -q test/test_policies.py' } };
    await controller.onToolCall(run0);
    await controller.onToolResult({ ...run0, isError: false, exitCode: 0, content: [{ type: 'text', text: '1 passed in 0.05s\n' }] });

    const r1 = await controller.onFinishAttempt({ summary: 'Initial implementation' }, { cwd: repo.cwd });
    assert.equal(r1.accepted, false);
    assert.equal(reviewCalls, 1);

    // Edit production code during repair
    repo.write(
      'lib/policies.py',
      [
        'def explain_policy(stmt, joinedload=True):',
        '    return {"join_count": 1, "tables": ["users", "orders"]}',
        '',
        'def flush_postcheck(projected, actual_delta=0):',
        '    return max(projected, actual_delta)',
      ].join('\n'),
    );
    const e1 = { toolName: 'edit', toolCallId: 'e1', input: { path: 'lib/policies.py' } };
    await controller.onToolCall(e1);
    await controller.onToolResult({ ...e1, isError: false, content: [{ type: 'text', text: 'ok' }] });
    const run1 = { toolName: 'bash', toolCallId: 'run1', input: { command: 'pytest -q test/test_policies.py' } };
    await controller.onToolCall(run1);
    await controller.onToolResult({ ...run1, isError: false, exitCode: 0, content: [{ type: 'text', text: '1 passed in 0.05s\n' }] });

    return { ...repo, controller, getReviewCalls: () => reviewCalls };
  }

  // Branch A: Unchanged empty resubmission -> findings_format -> findings -> findings_stopped (no infinite loop, no prose inference)
  {
    const { controller, stateDir } = await setupReviewedBuild();
    const proseCall = {
      summary: 'Fixed findings 2 and 3; rejected findings 1 and 4 in prose.',
      fixed_findings: [],
    };

    const first = await controller.onFinishAttempt(proseCall);
    assert.equal(first.accepted, false);
    assert.equal(first.stopped, undefined);
    assert.equal(first.hold, 'findings_format');
    assert.deepEqual(first.openFindings, [1, 2, 3]);
    assert.match(first.reason, /Structured dispositions required for open finding ID\(s\) \[1, 2, 3\]/);
    assert.match(first.reason, /Prose in summary never closes findings/);

    const second = await controller.onFinishAttempt(proseCall);
    assert.equal(second.accepted, false);
    assert.equal(second.stopped, undefined);
    assert.equal(second.hold, 'findings');
    assert.deepEqual(second.openFindings, [1, 2, 3]);

    const third = await controller.onFinishAttempt(proseCall);
    assert.equal(third.accepted, false);
    assert.equal(third.stopped, true);
    assert.equal(third.hold, 'findings_stopped');
    assert.deepEqual(third.openFindings, [1, 2, 3]);

    const rows = readFileSync(join(stateDir, 'ab-build.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    const acc = readBuildAcceptance({ rows });
    assert.deepEqual(acc, {
      accepted: false,
      reviewResolution: 'unresolved',
      openFindings: [1, 2, 3],
      hold: 'findings_stopped',
      skipReason: null,
    });
  }

  // Branch B: Valid mixed fix/rejection after empty-array prompt (even with one source-citation retry like PostgreSQL 2!)
  {
    const { controller, stateDir, getReviewCalls } = await setupReviewedBuild();
    const first = await controller.onFinishAttempt({
      summary: 'Fixed findings 2 and 3; rejected findings 1 and 4.',
      fixed_findings: [],
    });
    assert.equal(first.hold, 'findings_format');
    assert.deepEqual(first.openFindings, [1, 2, 3]);

    // First structured attempt has a wrong line number on finding 1; because final retry was preserved, it does NOT stop!
    const badCitation = await controller.onFinishAttempt({
      summary: 'Fixed findings 2 and 3; rejected finding 1.',
      fixed_findings: [2, 3],
      rejected_findings: [
        { finding: 1, evidence: 'lib/policies.py:99: return {"join_count": 1, "tables": ["users", "orders"]}' },
      ],
    });
    assert.equal(badCitation.accepted, false);
    assert.equal(badCitation.stopped, undefined);
    assert.equal(badCitation.hold, 'findings');
    assert.deepEqual(badCitation.openFindings, [1]);

    // Corrected citation closes finding 1, triggers Review 2 (`pass`), and accepts the build!
    const recovered = await controller.onFinishAttempt({
      summary: 'Fixed findings 2 and 3; rejected finding 1 with exact line.',
      fixed_findings: [2, 3],
      rejected_findings: [
        { finding: 1, evidence: 'lib/policies.py:2: return {"join_count": 1, "tables": ["users", "orders"]}' },
      ],
    });
    assert.equal(recovered.accepted, true);
    assert.equal(getReviewCalls(), 2);

    const rows = readFileSync(join(stateDir, 'ab-build.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    const acc = readBuildAcceptance({ rows });
    assert.equal(acc.accepted, true);
    assert.equal(acc.reviewResolution, 'accepted');
    assert.deepEqual(acc.openFindings, []);
  }
});

test('Item 2b (acceptance vs process exit telemetry): collectResults, buildSummaryData, and summarizeReviewActivity separate completed process exit from accepted, limited, and unresolved review sessions', (t) => {
  const outDir = realpathSync.native(mkdtempSync(join(tmpdir(), 'mod-p010-ab-')));
  t.after(() => rmSync(outDir, { recursive: true, force: true }));

  const writeRun = (taskName, rows, graderPassed) => {
    const runDir = join(outDir, taskName, 'p2-default-pack-1');
    mkdirSync(join(runDir, 'state'), { recursive: true });
    writeFileSync(
      join(runDir, 'state', 'ab-build.jsonl'),
      rows.map((r) => JSON.stringify(r)).join('\n') + '\n',
      'utf8',
    );
    const selfReview = {
      eligible: true,
      ineligibleReason: null,
      ...readSelfReview({ rows, records: [], jsonl: '', cutOff: false }),
    };
    writeFileSync(
      join(runDir, 'result.json'),
      JSON.stringify(
        {
          task: taskName,
          role: 'build',
          arm: 'p2-default-pack',
          engine: 'v2',
          repeat: 1,
          model: 'meta/muse-ember-1.1',
          exitReason: 'completed',
          pass: graderPassed,
          graderPassed,
          checksPassed: graderPassed ? 6 : 1,
          checksTotal: 6,
          buildCompleted: rows.at(-1)?.accepted === true,
          selfReview,
        },
        null,
        2,
      ) + '\n',
      'utf8',
    );
    writeFileSync(
      join(runDir, 'events.jsonl'),
      JSON.stringify({ type: 'message_end', message: { role: 'assistant', content: [], usage: { cost: { total: 0.01 } } } }) + '\n',
      'utf8',
    );
  };

  // 1) Accepted via reviewer pass
  writeRun(
    't-pass',
    [
      { type: 'activated' },
      { type: 'review', reviewer_session_id: 'r1', verdict: 'needs-fix', findings: 2, usage: { spend_usd: 0.02 }, at: '2026-01-01T00:00:10Z' },
      { type: 'review', reviewer_session_id: 'r2', verdict: 'pass', findings: 0, usage: { spend_usd: 0.02 }, at: '2026-01-01T00:00:20Z' },
      { type: 'finish', turn: 20, accepted: true, skip_reason: null, blocked_reason: null },
    ],
    true,
  );
  // 2) Accepted at review limit with final repair unreviewed
  writeRun(
    't-limit',
    [
      { type: 'activated' },
      { type: 'review', reviewer_session_id: 'r1', verdict: 'needs-fix', findings: 4, usage: { spend_usd: 0.02 }, at: '2026-01-01T00:00:10Z' },
      { type: 'finish', turn: 35, accepted: true, skip_reason: 'the limit on automatic reviews for this session was reached', blocked_reason: null },
    ],
    true,
  );
  // 3) Process exited normally (`exitReason: "completed"`), but Modulator withheld acceptance (`findings_stopped`, open [1, 2, 3])
  writeRun(
    't-open',
    [
      { type: 'activated' },
      { type: 'review', reviewer_session_id: 'r1', verdict: 'needs-fix', findings: 4, usage: { spend_usd: 0.02 }, at: '2026-01-01T00:00:10Z' },
      { type: 'finish', turn: 40, accepted: false, stopped: true, open_findings: [1, 2, 3], hold: 'findings_stopped', skip_reason: null, blocked_reason: null },
    ],
    false,
  );

  const collected = collectResults(outDir);
  const openRun = collected.find((r) => r.task === 't-open');
  assert.equal(openRun.exitReason, 'completed');
  assert.equal(openRun.buildAccepted, false);
  assert.equal(openRun.reviewResolution, 'unresolved');
  assert.deepEqual(openRun.openFindings, [1, 2, 3]);
  assert.equal(openRun.buildFinishHold, 'findings_stopped');

  const summary = buildSummaryData(outDir);
  const activity = summarizeReviewActivity(collected)['p2-default-pack'];
  assert.equal(activity.reviewed, 3);
  assert.equal(activity.accepted, 1);
  assert.equal(activity.limited, 1);
  assert.equal(activity.unresolved, 1);
  assert.equal(activity.accepted_share, 0.333333);
  assert.equal(activity.limited_share, 0.333333);
  assert.equal(activity.unresolved_share, 0.333333);

  const [row] = reviewActivityRows({ 'p2-default-pack': activity });
  assert.equal(row.Accepted, '1');
  assert.equal(row['At limit'], '1');
  assert.equal(row.Unresolved, '1');
  assert.match(reviewReasonLines({ 'p2-default-pack': activity }).join('\n'), /accepted 1\/3 \(33\.3%\); limited 1\/3 \(33\.3%\); unresolved 1\/3 \(33\.3%\)/);

  const summaryOpen = summary.runs.find((r) => r.task === 't-open');
  assert.equal(summaryOpen.exitReason, 'completed');
  assert.equal(summaryOpen.buildAccepted, false);
  assert.equal(summaryOpen.reviewResolution, 'unresolved');
  assert.deepEqual(summaryOpen.openFindings, [1, 2, 3]);
});

test('Item 3 (broader passing test selection retention): retains broad targeted selections across shared-code repair edits, names dropped selection and invalidating edit, rejects unverified tail pipes, and clears on equivalent rerun or explicit notes rationale', async (t) => {
  // 3a. Negative control: piped `| tail` without a passing runner summary must NOT record a passing selection
  assert.deepEqual(
    parsePassingTestSelections(
      'node node_modules/jest-cli/bin/jest --testMatch "<rootDir>/test/ConfigTestCases.basictest.js" --testNamePattern "(commonjs|concatenate)" 2>&1 | tail -10',
      'Compiling fixtures...\nDone output chunk\n',
    ),
    [],
  );

  // 3b. Full controller lifecycle: T426 broad 5,797-test selection -> review -> shared-code edit -> T472 narrow 176-test selection -> T473 hold -> broad rerun clears!
  async function runRepairSelectionScenario({ resolveViaNotes = false } = {}) {
    const repo = makeRepo(t, {
      'lib/optimize/ConcatenatedModule.js': 'export function renderConcatenated(m) { return m.id; }\n',
      'lib/dependencies/esm/ESMExportImportedSpecifierDependency.js': 'export function getReexport(d) { return d.name; }\n',
      'test/ConfigTestCases.basictest.js': 'export const suite = "config";\n',
    });

    let reviewCalls = 0;
    const { controller } = buildController(repo.cwd, repo.scratchDir, repo.stateDir, {
      disabledRules: [
        'late-spec-recall',
        'pre-review-probe-ratchet',
        'repair-repro-before-edit',
      ],
      reviewRunner: async () => {
        reviewCalls += 1;
        if (reviewCalls === 1) {
          return {
            verdict: 'needs-fix',
            findings: [
              {
                id: 'F1',
                severity: 'blocking',
                path: 'lib/optimize/ConcatenatedModule.js',
                line: 1,
                summary: 'Handle dynamic CJS export replacement inside concatenated scope.',
              },
            ],
          };
        }
        return { verdict: 'pass', findings: [] };
      },
    });

    await controller.onSessionStart({}, { cwd: repo.cwd });

    // Pre-review edits + broad 5,797-test targeted Jest selection piped through `| tail -12`
    repo.write('lib/optimize/ConcatenatedModule.js', 'export function renderConcatenated(m) { return m.id + ":v1"; }\n');
    const ePre = { toolName: 'edit', toolCallId: 'e-pre', input: { path: 'lib/optimize/ConcatenatedModule.js' } };
    await controller.onToolCall(ePre);
    await controller.onToolResult({ ...ePre, isError: false, content: [{ type: 'text', text: 'ok' }] });

    const broadCmd =
      'timeout 1500 node --expose-gc --max-old-space-size=4096 --experimental-vm-modules node_modules/jest-cli/bin/jest --testMatch "<rootDir>/test/ConfigTestCases.basictest.js" --testNamePattern "(commonjs|concatenate|reexport|namespace|side-effects|esm|json|harmony|library)" 2>&1 | tail -12';
    const broadOut = [
      'Test Suites: 1 passed, 1 total',
      'Tests:       4935 skipped, 5797 passed, 10732 total',
      'Snapshots:   42 passed, 42 total',
      'Time:        62.858 s',
    ].join('\n');
    const bPre = { toolName: 'bash', toolCallId: 'b-pre', input: { command: broadCmd } };
    await controller.onToolCall(bPre);
    await controller.onToolResult({ ...bPre, isError: false, exitCode: 0, content: [{ type: 'text', text: broadOut }] });

    const r1 = await controller.onFinishAttempt({ summary: 'Initial implementation' }, { cwd: repo.cwd });
    assert.equal(r1.accepted, false);
    assert.equal(reviewCalls, 1);

    // Repair edits shared `ConcatenatedModule.js` and `ESMExportImportedSpecifierDependency.js`
    const eRep1 = { toolName: 'edit', toolCallId: 'e-rep1', input: { path: 'lib/optimize/ConcatenatedModule.js' } };
    await controller.onToolCall(eRep1);
    repo.write('lib/optimize/ConcatenatedModule.js', 'export function renderConcatenated(m) { return m.live ? m.exports : m.id; }\n');
    await controller.onToolResult({ ...eRep1, isError: false, content: [{ type: 'text', text: 'ok' }] });

    const eRep2 = {
      toolName: 'edit',
      toolCallId: 'e-rep2',
      input: { path: 'lib/dependencies/esm/ESMExportImportedSpecifierDependency.js' },
    };
    await controller.onToolCall(eRep2);
    repo.write('lib/dependencies/esm/ESMExportImportedSpecifierDependency.js', 'export function getReexport(d) { return d.live ?? d.name; }\n');
    await controller.onToolResult({ ...eRep2, isError: false, content: [{ type: 'text', text: 'ok' }] });

    // Builder runs ONLY a narrowed 176-test selection after a multiline heredoc
    const narrowCmd = [
      "python3 - <<'EOF'",
      'print("updated fixture")',
      'EOF',
      'timeout 1500 node --expose-gc --max-old-space-size=4096 --experimental-vm-modules node_modules/jest-cli/bin/jest --testMatch "<rootDir>/test/ConfigTestCases.basictest.js" --testMatch "<rootDir>/test/ConfigCacheTestCases.basictest.js" --testNamePattern "module-exports|cjs-live|export-star-cjs-live" 2>&1 | tail -8',
    ].join('\n');
    const narrowOut = [
      'Test Suites: 2 passed, 2 total',
      'Tests:       17550 skipped, 176 passed, 17726 total',
      'Snapshots:   2 passed, 2 total',
      'Time:        10.726 s',
    ].join('\n');
    const bNarrow = { toolName: 'bash', toolCallId: 'b-narrow', input: { command: narrowCmd } };
    await controller.onToolCall(bNarrow);
    await controller.onToolResult({ ...bNarrow, isError: false, exitCode: 0, content: [{ type: 'text', text: narrowOut }] });

    if (resolveViaNotes) {
      // Proactive explicit rationale in `notes` explaining why the dropped test selection cases are unaffected
      const acceptedViaNotes = await controller.onFinishAttempt(
        {
          summary: 'Updated live CJS exports in concatenated scope.',
          notes:
            'Did not rerun broader concatenate / json / library test selection cases because the guard only activates when cjs-live flag is enabled and leaves other test suites unaffected.',
          fixed_findings: [1],
        },
        { cwd: repo.cwd },
      );
      assert.equal(acceptedViaNotes.accepted, true);
      assert.equal(reviewCalls, 2);
      return;
    }

    // Ordinary Done-Done prose mentioning domain words ("ESM namespace behavior unchanged for...") must NOT bypass the hold!
    const held = await controller.onFinishAttempt(
      {
        summary: 'ESM namespace behavior remains unchanged for commonjs reexport consumers.',
        fixed_findings: [1],
      },
      { cwd: repo.cwd },
    );
    assert.equal(held.accepted, false);
    assert.equal(held.hold, 'verify');
    assert.deepEqual(held.ruleIds, ['rothermel-verify']);
    assert.match(held.reason, /lib\/optimize\/ConcatenatedModule\.js/);
    assert.match(held.reason, /lib\/dependencies\/esm\/ESMExportImportedSpecifierDependency\.js/);
    assert.match(held.reason, /5797 passed/);
    assert.match(held.reason, /176 passed/);
    assert.match(held.reason, /commonjs, concatenate, reexport, namespace/);
    assert.match(held.reason, /respecting repository targeted-test instructions/);

    // Re-running the broader targeted selection clears the hold and enters Review 2 (`pass`)!
    const bCover = { toolName: 'bash', toolCallId: 'b-cover', input: { command: broadCmd } };
    await controller.onToolCall(bCover);
    await controller.onToolResult({ ...bCover, isError: false, exitCode: 0, content: [{ type: 'text', text: broadOut }] });

    const accepted = await controller.onFinishAttempt(
      {
        summary: 'Re-verified broader 5,797-test targeted selection after ConcatenatedModule repair.',
        fixed_findings: [1],
      },
      { cwd: repo.cwd },
    );
    assert.equal(accepted.accepted, true);
    assert.equal(reviewCalls, 2);
  }

  await runRepairSelectionScenario({ resolveViaNotes: false });
  await runRepairSelectionScenario({ resolveViaNotes: true });

  // 3c. Tracker unit check: comment-only / Prettier formatting edits on JS do not invalidate a retained passing selection
  const fmtRepo = makeRepo(t, {
    'src/shared.js': 'export function calc(x) { return x + 1; }\n',
  });
  const tracker = createPassingSelectionRetentionTracker();
  tracker.observePassingCommand({
    cwd: fmtRepo.cwd,
    command: 'jest --testMatch "<rootDir>/test/suite.test.js" --testNamePattern "(alpha|beta|gamma|delta)"',
    outputText: 'Test Suites: 1 passed, 1 total\nTests: 120 passed, 120 total\n',
    editedSources: ['src/shared.js'],
    summaryVerifiedPass: true,
    turn: 10,
  });
  assert.equal(tracker.getState().retainedCount, 1);
  fmtRepo.write('src/shared.js', '// formatted comment\nexport function calc(x) {\n  return x + 1;\n}\n');
  tracker.observeSourcesEdited({ cwd: fmtRepo.cwd });
  assert.equal(tracker.evaluateFinishHold({ cwd: fmtRepo.cwd }), null);
});

// node --test --test-name-pattern='direct Go selectors' test/post-010-ember-fixes.test.mjs
test('direct Go selectors retain quoted alternatives without trusting an unverified pipeline', () => {
  const command = "go test ./pkg -run 'A|B|C|D'";
  const [selection] = parsePassingTestSelections(command, 'ok  example/pkg  0.12s');
  assert.deepEqual(selection.selectorTerms, ['a', 'b', 'c', 'd']);
  assert.deepEqual(parsePassingTestSelections(command + ' | tail -5', 'partial output'), []);
});

// node --test --test-name-pattern='Vitest pass counts' test/post-010-ember-fixes.test.mjs
test('Vitest pass counts expose narrowing on the same file after an edit', t => {
  const { cwd, write } = makeRepo(t, { 'src/shared.js': 'export const n = 1;' });
  const tracker = createPassingSelectionRetentionTracker();
  const pass = (filter, count) => tracker.observePassingCommand({
    cwd, editedSources: ['src/shared.js'],
    command: `vitest run auth.test.js -t ${filter}`,
    outputText: ` Test Files  1 passed (1)\n      Tests  ${count} passed (${count})`,
  });
  pass('auth', 42);
  write('src/shared.js', 'export const n = 2;');
  pass('auth-login', 5);
  assert.deepEqual(tracker.evaluateFinishHold({ cwd })?.invalidatingEdits, ['src/shared.js']);
});

// node --test --test-name-pattern='multi-file selection' test/post-010-ember-fixes.test.mjs
test('a multi-file selection holds once and a full run clears it without adding a suite obligation', t => {
  const { cwd, write } = makeRepo(t, { 'src/shared.py': 'n = 1' });
  const tracker = createPassingSelectionRetentionTracker();
  const pass = command => tracker.observePassingCommand({
    cwd, editedSources: ['src/shared.py'], command, outputText: '120 passed in 1.00s',
  });
  pass('pytest tests/test_a.py tests/test_b.py');
  write('src/shared.py', 'n = 2');
  const hold = tracker.evaluateFinishHold({ cwd });
  assert.ok(hold);
  tracker.markHoldDelivered(hold.holdSignature);
  assert.equal(tracker.evaluateFinishHold({ cwd }), null);
  pass('pytest');
  const { entries } = tracker.getState();
  assert.deepEqual(entries.map(e => [e.target, e.invalidatingEdits]), [
    ['tests/test_a.py', []], ['tests/test_b.py', []],
  ]);
});
