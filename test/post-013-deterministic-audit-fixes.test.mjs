import './clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import {
  analyzeLifecycleAndProvenance,
} from '../src/adapters/pi/lifecycle-and-provenance-audit.mjs';
import {
  createContradictoryEvidenceTracker,
  formatContradictoryEvidenceAuditBlock,
} from '../src/adapters/pi/contradictory-evidence.mjs';
import {
  analyzeExceptionScopeAndCachedDelegate,
  createExceptionAndCachedDelegateTracker,
} from '../src/adapters/pi/exception-and-cached-delegate-audit.mjs';
import {
  annotateFindingsWithWorkspaceParityChecks,
  detectDisplacedHookAndRoundTripParityGap,
} from '../src/adapters/pi/displaced-hook-and-durable-parity-audit.mjs';
import {
  createSiblingSearchTracker,
  formatSiblingSearchAuditBlock,
} from '../src/adapters/pi/search-ledger.mjs';
import { piStudyOptions } from '../src/adapters/pi/study.mjs';

function makeTempRepo(t, files = {}) {
  const cwd = realpathSync.native(mkdtempSync(join(tmpdir(), 'mod-post013-')));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const write = (rel, content) => {
    const abs = join(cwd, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  };
  for (const [rel, content] of Object.entries(files)) {
    write(rel, content);
  }
  execFileSync('git', ['init', '-q'], { cwd });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd });
  execFileSync('git', ['add', '-A'], { cwd });
  execFileSync('git', ['commit', '-qm', 'init'], { cwd });
  return { cwd, write };
}

test('Post-013 Fix 1 (lifecycle-and-provenance-audit Sub-check A): rejects context literals, qualified Go condition braces, and unwired handlers while clearing on directly supplied or registered real child handlers', () => {
  const narrowLifecycleProd = [
    {
      path: 'pkg/server/pipeline.go',
      isTest: false,
      added: [
        'package server',
        'func (p *Pipeline) Provision(ctx runtime.Context) error {',
        '  for _, raw := range p.Handlers {',
        '    switch h := raw.(type) {',
        '    case *GuardStep:',
        '      if err := h.Provision(ctx); err != nil { return err }',
        '    case *SubPipeline:',
        '      if err := h.Provision(ctx); err != nil { return err }',
        '    }',
        '  }',
        '  return nil',
        '}',
      ].join('\n'),
    },
  ];

  // 1. Context literal (`runtime.Context{}`) + Go qualified condition brace (`if plan.WouldTerminate {`)
  //    with a synthetic zero-dependency dummy handler MUST NOT silence Sub-check A!
  const falseClearInputs = [
    // Both context literal and qualified condition brace
    [
      'func TestPipelineSynthetic(t *testing.T) {',
      '  ctx := runtime.Context{}',
      '  p := &Pipeline{Handlers: []Handler{&dummyHandler{}}}',
      '  if err := p.Provision(ctx); err != nil { t.Fatal(err) }',
      '  plan := p.ServeHTTP(w, req)',
      '  if plan.WouldTerminate {',
      '    t.Fatal("unexpected termination")',
      '  }',
      '}',
    ].join('\n'),
    // Only context literal
    [
      'func TestPipelineContextOnly(t *testing.T) {',
      '  p := &Pipeline{Handlers: []Handler{&dummyHandler{}}}',
      '  if err := p.Provision(runtime.Context{}); err != nil { t.Fatal(err) }',
      '  if status := p.ServeHTTP(w, req); status != 200 { t.Fatal(status) }',
      '}',
    ].join('\n'),
    // Only qualified condition brace
    [
      'func TestPipelineConditionBraceOnly(t *testing.T) {',
      '  p := &Pipeline{Handlers: []Handler{&dummyHandler{}}}',
      '  _ = p.Provision(ctx)',
      '  res := p.ServeHTTP(w, req)',
      '  if res.ShouldStop {',
      '    t.Fatal("stopped")',
      '  }',
      '}',
    ].join('\n'),
    // Unwired real handler literal sitting in test but never added to p.Handlers or registered
    [
      'func TestPipelineUnwiredHandler(t *testing.T) {',
      '  _ = &headers.Transform{Prefix: "/v1"}',
      '  p := &Pipeline{Handlers: []Handler{&dummyHandler{}}}',
      '  if err := p.Provision(runtime.Context{}); err != nil { t.Fatal(err) }',
      '  if status := p.ServeHTTP(w, req); status != 200 { t.Fatal(status) }',
      '}',
    ].join('\n'),
    // Map-literal middleware (`VarsMiddleware{"a": "1"}`) and already-switched `&SubPipeline{}`
    [
      'func TestPipelineMapMiddlewareAndAlreadySwitchedType(t *testing.T) {',
      '  p := &Pipeline{Handlers: []Handler{VarsMiddleware{"a": "1"}, &SubPipeline{}}}',
      '  if err := p.Provision(runtime.Context{}); err != nil { t.Fatal(err) }',
      '  if status := p.ServeHTTP(w, req); status != 200 { t.Fatal(status) }',
      '}',
    ].join('\n'),
  ];

  for (const [idx, body] of falseClearInputs.entries()) {
    const res = analyzeLifecycleAndProvenance({
      prodFiles: narrowLifecycleProd,
      testFiles: [{ path: `pkg/server/pipeline_${idx}_test.go`, isTest: true, added: body }],
    });
    assert.equal(res.triggered, true, `expected Sub-check A warning on negative fixture #${idx}`);
  }

  // 2. Positive control A: directly supplied concrete child handler inside `Handlers` slice clears Sub-check A
  const directSupplyRes = analyzeLifecycleAndProvenance({
    prodFiles: narrowLifecycleProd,
    testFiles: [
      {
        path: 'pkg/server/pipeline_direct_test.go',
        isTest: true,
        added: [
          'func TestPipelineDirectRealChild(t *testing.T) {',
          '  p := &Pipeline{Handlers: []Handler{&headers.Transform{Prefix: "/v1"}}}',
          '  if err := p.Provision(runtime.Context{}); err != nil { t.Fatal(err) }',
          '  if status := p.ServeHTTP(w, req); status != 200 { t.Fatal(status) }',
          '}',
        ].join('\n'),
      },
    ],
  });
  assert.equal(directSupplyRes.triggered, false);

  // 3. Positive control B: variable-bound concrete child handler registered via `.Use(child)` clears Sub-check A
  const registeredChildRes = analyzeLifecycleAndProvenance({
    prodFiles: narrowLifecycleProd,
    testFiles: [
      {
        path: 'pkg/server/pipeline_reg_test.go',
        isTest: true,
        added: [
          'func TestPipelineRegisteredRealChild(t *testing.T) {',
          '  child := &headers.Transform{Prefix: "/v1"}',
          '  p := &Pipeline{}',
          '  p.Use(child)',
          '  if err := p.Provision(runtime.Context{}); err != nil { t.Fatal(err) }',
          '  if status := p.ServeHTTP(w, req); status != 200 { t.Fatal(status) }',
          '}',
        ].join('\n'),
      },
    ],
  });
  assert.equal(registeredChildRes.triggered, false);
});

test('Post-013 Fix 2 (contradictory-evidence): reconciles failed compound prerequisite chains against equivalent current-revision test runs while keeping genuinely narrowed or non-race reruns open', () => {
  // 1. Compound `gofmt && go vet ./... && go test -race -count=1 ./...` fails in `go vet` at T14,
  //    passes at T30 on `rev-1`, edits on `rev-2`, runs an intermediate narrow `-run` check AND
  //    full `go test -race -count=1 ./...` on `rev-2` -> MUST resolve cleanly (`narrowerGreenFollowed: false`)!
  const cleanTracker = createContradictoryEvidenceTracker();
  cleanTracker.observeTestRuns({
    turn: 14,
    seq: 14,
    gitRevision: 'rev-0',
    outputExcerpt: '# example.com/router\n./policy.go:42:11: undefined: budgetLimit\n',
    testRuns: [
      {
        command: 'gofmt -s -w . && go vet ./... && go test -race -count=1 ./...',
        passed: false,
        failed_cases: [],
      },
    ],
  });
  cleanTracker.observeTestRuns({
    turn: 30,
    seq: 30,
    gitRevision: 'rev-1',
    testRuns: [
      {
        command: 'gofmt -s -w . && go vet ./... && go test -race -count=1 ./...',
        passed: true,
        passed_cases: [],
      },
    ],
  });
  cleanTracker.observeTestRuns({
    turn: 36,
    seq: 36,
    gitRevision: 'rev-2',
    testRuns: [
      {
        command: 'go test -race -count=1 -run ^TestIsolation$ .',
        passed: true,
        passed_cases: ['TestIsolation'],
      },
    ],
  });
  cleanTracker.observeTestRuns({
    turn: 37,
    seq: 37,
    gitRevision: 'rev-2',
    testRuns: [
      {
        command: 'go vet ./...',
        passed: true,
      },
      {
        command: 'go test -race -count=1 ./...',
        passed: true,
      },
    ],
  });

  const cleanSnap = cleanTracker.evaluate({ currentRevision: 'rev-2' });
  assert.equal(cleanSnap.byDisposition.evaded_by_selector_narrowing.length, 0);
  assert.equal(cleanSnap.byDisposition.resolved_by_prod_fix.length, 1);
  assert.equal(cleanSnap.byDisposition.resolved_by_prod_fix[0].failedStage, 'prerequisite');
  assert.equal(cleanSnap.byDisposition.resolved_by_prod_fix[0].narrowerGreenFollowed, false);
  assert.equal(cleanTracker.evaluateFinishHold(cleanSnap, { preview: true }), null);

  // 2. Safeguard A: Genuinely narrowed rerun (`-run ^TestIsolation$` only, no full `./...` pass on `rev-2`) stays open!
  const narrowedTracker = createContradictoryEvidenceTracker();
  narrowedTracker.observeTestRuns({
    turn: 14,
    seq: 14,
    gitRevision: 'rev-0',
    outputExcerpt: '# example.com/router\n./policy.go:42:11: undefined: budgetLimit\n',
    testRuns: [
      {
        command: 'gofmt -s -w . && go vet ./... && go test -race -count=1 ./...',
        passed: false,
        failed_cases: [],
      },
    ],
  });
  narrowedTracker.observeTestRuns({
    turn: 37,
    seq: 37,
    gitRevision: 'rev-2',
    testRuns: [
      {
        command: 'go test -race -count=1 -run ^TestIsolation$ ./...',
        passed: true,
      },
    ],
  });
  const narrowedSnap = narrowedTracker.evaluate({ currentRevision: 'rev-2' });
  assert.equal(narrowedSnap.byDisposition.evaded_by_selector_narrowing.length, 1);
  assert.equal(narrowedSnap.byDisposition.evaded_by_selector_narrowing[0].narrowerGreenFollowed, true);

  // 3. Safeguard B: Dropping `-race` (`go test -count=1 ./...` after `go test -race -count=1 ./...`) does NOT clear!
  const noRaceTracker = createContradictoryEvidenceTracker();
  noRaceTracker.observeTestRuns({
    turn: 14,
    seq: 14,
    gitRevision: 'rev-0',
    testRuns: [
      {
        command: 'go vet ./... && go test -race -count=1 ./...',
        passed: false,
        failed_cases: [],
      },
    ],
  });
  noRaceTracker.observeTestRuns({
    turn: 20,
    seq: 20,
    gitRevision: 'rev-1',
    testRuns: [
      {
        command: 'go test -count=1 ./...',
        passed: true,
      },
    ],
  });
  const noRaceSnap = noRaceTracker.evaluate({ currentRevision: 'rev-1' });
  assert.equal(noRaceSnap.byDisposition.evaded_by_selector_narrowing.length, 1);
});

test('Post-013 Fix 3 (contradictory-evidence): extracts Tcl do_execsql_test headers, links parameterized $tn IDs with file testprefix, and distinguishes unresolved parameter expansion from missing explanation', (t) => {
  const { cwd, write } = makeTempRepo(t, {
    'test/reindex.test': [
      'set testdir [file dirname $argv0]',
      'source $testdir/tester.tcl',
      'set testprefix reindex',
      '',
      'foreach {tn decl} {',
      '  1 "PRIMARY KEY(a, b)"',
      '  2 "PRIMARY KEY(a DESC, b) WITHOUT ROWID"',
      '} {',
      '  do_execsql_test 4.$tn.3 {',
      '    SELECT a FROM t1;',
      '  } {1 2 3 4 5}',
      '}',
      '',
      'do_execsql_test 5.1 {',
      '  SELECT count(*) FROM t1;',
      '} {5}',
      'finish_test',
    ].join('\n'),
  });

  // Modify expectation inside `do_execsql_test 4.$tn.3`
  write(
    'test/reindex.test',
    readFileSync(join(cwd, 'test/reindex.test'), 'utf8').replace('} {1 2 3 4 5}', '} {5 4 3 2 1}'),
  );

  const tracker = createContradictoryEvidenceTracker();
  tracker.observeTestRuns({
    turn: 670,
    seq: 670,
    gitRevision: 'rev-fail',
    testRuns: [
      {
        command: 'tclsh test/tester.tcl test/reindex.test',
        passed: false,
        failed_cases: ['reindex-4.2.3'],
      },
    ],
  });

  // 1. Without explanation -> linked directly to `reindex-4.2.3` with `missing_explanation`
  const unrecSnap = tracker.evaluate({ cwd, currentRevision: 'rev-edit' });
  assert.equal(unrecSnap.unreconciledHeadTestEdits.length, 1);
  assert.equal(unrecSnap.unreconciledHeadTestEdits[0].reconciliationStatus, 'missing_explanation');
  assert.deepEqual(
    unrecSnap.unreconciledHeadTestEdits[0].linkedFailedCases.map((c) => ({
      caseName: c.caseName,
      templateCaseName: c.templateCaseName,
    })),
    [{ caseName: 'reindex-4.2.3', templateCaseName: '4.$tn.3' }],
  );

  // 2. With non-matching `case_name` on a parameterized Tcl test -> explicitly marked `unresolved_parameter_expansion`
  const mismatchSnap = tracker.evaluate({
    cwd,
    currentRevision: 'rev-edit',
    reconciledTestFiles: [
      {
        test_file: 'test/reindex.test',
        case_name: 'reindex-9.9.9',
        spec_quote: 'Explicit descending primary keys sort rows in descending order.',
        before_after: '1..5 -> 5..1',
      },
    ],
  });
  assert.equal(mismatchSnap.unreconciledHeadTestEdits.length, 1);
  assert.equal(
    mismatchSnap.unreconciledHeadTestEdits[0].reconciliationStatus,
    'unresolved_parameter_expansion',
  );
  assert.match(
    formatContradictoryEvidenceAuditBlock(mismatchSnap),
    /unresolved parameter expansion against supplied case_name/,
  );

  // 3. Supplying either `4.2.3` or `reindex-4.2.3` reconciles `do_execsql_test 4.$tn.3` cleanly!
  for (const suppliedCase of ['4.2.3', 'reindex-4.2.3']) {
    const recSnap = tracker.evaluate({
      cwd,
      currentRevision: 'rev-edit',
      reconciledTestFiles: [
        {
          test_file: 'test/reindex.test',
          case_name: suppliedCase,
          spec_quote: 'Explicit descending primary keys sort rows in descending order.',
          before_after: '1..5 -> 5..1',
        },
      ],
    });
    assert.equal(recSnap.unreconciledHeadTestEdits.length, 0, `expected ${suppliedCase} to reconcile 4.$tn.3`);
    assert.equal(recSnap.reconciledHeadTestEdits.length, 1);
  }
});

test('Post-013 Fix 4 (exception-and-cached-delegate-audit): delivers newly introduced hybrid_preparse_budget_report even when early_stub_return never went clear, and logs structured audit_decision telemetry', (t) => {
  const stateDir = realpathSync.native(mkdtempSync(join(tmpdir(), 'mod-study013-')));
  const repoDir = realpathSync.native(mkdtempSync(join(tmpdir(), 'mod-repo013-')));
  t.after(() => {
    rmSync(stateDir, { recursive: true, force: true });
    rmSync(repoDir, { recursive: true, force: true });
  });
  execFileSync('git', ['init', '-q'], { cwd: repoDir });

  const study = piStudyOptions({
    stateDir,
    cwd: repoDir,
    env: { PI_MODULATOR_AB_STAGE: 'build' },
  });

  const tracker = createExceptionAndCachedDelegateTracker({
    onDecision: (rec) => study.hooks.onAuditDecision(rec),
  });

  const earlyStubSnap = analyzeExceptionScopeAndCachedDelegate({
    prodFiles: [
      {
        path: 'src/compiler/policy.js',
        isTest: false,
        added: [
          'export function explainCompile(source, opts) {',
          '  if (source.length > opts.maxSourceBytes) {',
          '    return { runes: false, hasCss: false, nodeCount: 0, imports: [], violations: ["SOURCE_BYTES"] };',
          '  }',
          '  return fullAnalyze(source, opts);',
          '}',
        ].join('\n'),
      },
    ],
    testFiles: [],
  });
  assert.deepEqual(earlyStubSnap.modes, ['early_stub_return']);

  const hybridPreparseSnap = analyzeExceptionScopeAndCachedDelegate({
    prodFiles: [
      {
        path: 'src/compiler/policy.js',
        isTest: false,
        added: [
          'function make_preparse_budget_report(limit) {',
          '  return {',
          '    templateDepth: { observed: null, limit },',
          '    templateNodes: { observed: null, limit },',
          '    cssSelectors: { observed: null, limit },',
          '  };',
          '}',
          'export function explainCompile(source, opts) {',
          '  const summary = _parse(source);',
          '  if (opts.budgetMode === "enforce" && source.length > opts.maxSourceBytes) {',
          '    return { summary, budget: make_preparse_budget_report(opts.maxSourceBytes) };',
          '  }',
          '  return { summary, budget: measure(summary) };',
          '}',
        ].join('\n'),
      },
    ],
    testFiles: [],
  });
  assert.deepEqual(hybridPreparseSnap.modes, ['hybrid_preparse_budget_report']);

  // Round 0: `early_stub_return` fires at first-green
  const fg = tracker.peekFirstGreenBullets(earlyStubSnap, { revision: 'rev-f0', turn: 40, round: 0 });
  assert.equal(fg.length, 1);
  tracker.markFirstGreenNoteDelivered({ revision: 'rev-f0', turn: 40, round: 0 });

  // Round 1: `early_stub_return` still unfixed -> suppressed with `already_delivered_without_clear`
  const r1 = tracker.peekRepairBullets(earlyStubSnap, { revision: 'rev-r1', turn: 80, round: 1 });
  assert.equal(r1.length, 0);

  // Round 4 (T141): Direct transition from `early_stub_return` to `hybrid_preparse_budget_report`
  // WITHOUT any intervening clean scan! Must STILL fire immediately for the newly introduced mode!
  const r4 = tracker.peekRepairBullets(hybridPreparseSnap, { revision: 'rev-r4', turn: 141, round: 4 });
  assert.equal(r4.length, 1);
  assert.match(r4[0], /observed: null/);
  tracker.markRepairNoteDelivered({ revision: 'rev-r4', turn: 141, round: 4 });

  const rows = readFileSync(join(stateDir, 'ab-build.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
    .filter((r) => r.type === 'audit_decision');

  assert.equal(rows.length, 3);
  assert.deepEqual(
    rows.map((r) => ({
      recipient: r.recipient,
      mode: r.mode,
      revision: r.revision,
      eligible: r.eligible,
      delivered: r.delivered,
      suppression_reason: r.suppression_reason ?? null,
    })),
    [
      {
        recipient: 'builder_first_green',
        mode: 'early_stub_return',
        revision: 'rev-f0',
        eligible: true,
        delivered: true,
        suppression_reason: null,
      },
      {
        recipient: 'builder_repair',
        mode: 'early_stub_return',
        revision: 'rev-r1',
        eligible: false,
        delivered: false,
        suppression_reason: 'already_delivered_without_clear',
      },
      {
        recipient: 'builder_repair',
        mode: 'hybrid_preparse_budget_report',
        revision: 'rev-r4',
        eligible: true,
        delivered: true,
        suppression_reason: null,
      },
    ],
  );
});

test('Post-013 Fix 5 (displaced-hook-and-durable-parity-audit): suppresses unlinked mega-repo cycle, options, and refactoring false attachments while detecting cross-file pre-repair -> post-repair hook displacement', (t) => {
  // Build a >12-file workspace containing an untouched proxy creator, an untouched lockfile, and untouched CLI refactoring helpers
  const baseFiles = {
    'aop/proxy_creator.js':
      'export const WRAPPED_TARGET = Symbol("t");\nexport function wrapWithAdvisor(x) { return new Proxy(x, { get(o, p) { return p === WRAPPED_TARGET ? o : o[p]; } }); }\n',
    'graph/cycle_detector.js': 'export function findCycles(nodes) { return nodes.filter(Boolean); }\n',
    'config/options.py': 'def merge_options(a, b):\n    return {**a, **b}\n',
    'lock/lockfile.py':
      'import json\ndef write_lock(g):\n    return json.dumps({k: v._chosen_candidate for k, v in g.items()})\ndef load_lock(s):\n    return json.loads(s)\n',
    'cli/move_helper.go':
      'package cli\nfunc MoveAll(items []Item, out Writer) error {\n  for _, it := range items {\n    if err := out.WriteEntry(it); err != nil { return err }\n  }\n  return nil\n}\n',
    'cli/state_cmd.go':
      'package cli\nimport "os"\nfunc OpenState(p string) ([]byte, error) { return os.ReadFile(p) }\nfunc SaveState(p string, b []byte) error { return os.WriteFile(p, b, 0o600) }\nfunc (s *StateCmd) RefreshState() error { return nil }\n',
    'plan/pending.go': 'package plan\nfunc PendingActions(xs []int) []int { return xs }\n',
  };
  for (let i = 0; i < 10; i += 1) {
    baseFiles[`filler/mod_${i}.js`] = `export const v${i} = ${i};\n`;
  }
  const { cwd } = makeTempRepo(t, baseFiles);

  const unrelatedFindings = [
    {
      severity: 'blocking',
      path: 'graph/cycle_detector.js',
      line: 1,
      summary: 'Cycle traversal skips self-referential edges and misses transitive dependency cycles.',
    },
    {
      severity: 'blocking',
      path: 'config/options.py',
      line: 1,
      summary: 'Consumer option pattern override does not supersede default option value.',
    },
    {
      severity: 'blocking',
      path: 'plan/pending.go',
      line: 1,
      summary: 'Interrupted plan evaluation leaves pending state action reason unset.',
    },
  ];

  const ann = annotateFindingsWithWorkspaceParityChecks(unrelatedFindings, {
    cwd,
    changedFiles: ['graph/cycle_detector.js', 'config/options.py', 'plan/pending.go'],
  });
  assert.equal(ann.triggered, false, `expected 0 false parity attachments, got: ${ann.triggers.join(', ')}`);

  // Cross-file pre-repair -> post-repair snapshot delta check:
  // Positive: accounting `this.counts.set(...)` moved from `src/registry.js` into newly created `src/lifecycle.js`
  // while `aop/proxy_creator.js` wraps targets without inner unwrapping -> triggers!
  const crossFileMovedHook = detectDisplacedHookAndRoundTripParityGap({
    preRepairFiles: {
      'aop/proxy_creator.js': baseFiles['aop/proxy_creator.js'],
      'src/registry.js':
        'export class Registry { postInit(name, svc) { this.counts.set(name, 1); return svc; } }\n',
    },
    postRepairFiles: {
      'aop/proxy_creator.js': baseFiles['aop/proxy_creator.js'],
      'src/registry.js': 'export class Registry { postInit(name, svc) { return svc; } }\n',
      'src/lifecycle.js':
        'export function finalizeExposure(counts, name, svc) { counts.set(name, 1); return svc; }\n',
    },
  });
  assert.equal(crossFileMovedHook.triggered, true);
  assert.deepEqual(crossFileMovedHook.triggers, ['post_edit:displaced_hook_composition:src/lifecycle.js']);

  // Negative control: moving unrelated formatting helper across files while preserving `this.counts.set` in place -> silent!
  const unrelatedMoveCtrl = detectDisplacedHookAndRoundTripParityGap({
    preRepairFiles: {
      'aop/proxy_creator.js': baseFiles['aop/proxy_creator.js'],
      'src/registry.js':
        'export function formatName(n) { return n.trim(); }\nexport class Registry { postInit(name, svc) { this.counts.set(name, 1); return svc; } }\n',
    },
    postRepairFiles: {
      'aop/proxy_creator.js': baseFiles['aop/proxy_creator.js'],
      'src/registry.js':
        'import { formatName } from "./names.js";\nexport class Registry { postInit(name, svc) { this.counts.set(name, 1); return svc; } }\n',
      'src/names.js': 'export function formatName(n) { return n.trim(); }\n',
    },
  });
  assert.equal(unrelatedMoveCtrl.triggered, false);
});

test('Post-013 Fix 6 (search-ledger): does not clip general completion notes onto unrelated sibling paths and retains verified reads across unrelated revisions', (t) => {
  const { cwd } = makeTempRepo(t, {
    'src/store.go': 'package app\nfunc LoadItems() {}\n',
    'src/cmd_a.go': 'package app\nfunc RunA() { LoadItems() }\n',
    'src/cmd_b.go': 'package app\nfunc RunB() { LoadItems() }\n',
  });

  const tracker = createSiblingSearchTracker();
  tracker.observeSearch({
    cwd,
    turn: 1,
    toolName: 'grep',
    outputText: [
      'src/store.go:2:func LoadItems()',
      'src/cmd_a.go:2:func RunA() { LoadItems() }',
      'src/cmd_b.go:2:func RunB() { LoadItems() }',
    ].join('\n'),
  });
  tracker.observeEdit({ cwd, turn: 2, path: 'src/store.go' });

  // Unread dismissal submitted alongside general build completion notes that do NOT mention cmd_a.go or cmd_b.go:
  tracker.recordRuledOutSiblings(cwd, ['src/cmd_a.go', 'src/cmd_b.go'], {
    reasonText: 'Implemented policy enforcement budgets and verified all 48 unit tests pass.',
    fromGeneralNotes: true,
    revision: 'rev-1',
  });
  const unreadBlock = formatSiblingSearchAuditBlock(tracker.evaluate({ cwd, revision: 'rev-1' }));
  assert.match(unreadBlock, /src\/cmd_a\.go:2/);
  assert.doesNotMatch(
    unreadBlock,
    /Implemented policy enforcement budgets/,
    'general build summary must not be clipped onto specific dismissed paths',
  );

  // Path-specific note in general completion notes IS attached only to the named path:
  tracker.recordRuledOutSiblings(cwd, ['src/cmd_a.go'], {
    reasonText: 'Implemented budgets.\nsrc/cmd_a.go only loads static help fixtures.',
    fromGeneralNotes: true,
    revision: 'rev-1',
  });
  const pathScopedBlock = formatSiblingSearchAuditBlock(tracker.evaluate({ cwd, revision: 'rev-1' }));
  assert.match(pathScopedBlock, /src\/cmd_a\.go only loads static help fixtures/);
});
