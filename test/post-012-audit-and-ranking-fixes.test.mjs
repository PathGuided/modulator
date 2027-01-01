import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import {
  analyzeLifecycleAndProvenance,
} from '../src/adapters/pi/lifecycle-and-provenance-audit.mjs';
import {
  analyzeHiddenSymbolAndReasonPair,
} from '../src/adapters/pi/hidden-symbol-and-reason-pair-audit.mjs';
import {
  createContradictoryEvidenceTracker,
  extractContraryPreservationClauses,
  formatContradictoryEvidenceAuditBlock,
} from '../src/adapters/pi/contradictory-evidence.mjs';
import {
  rankRelevantUnrunHeadTests,
} from '../src/adapters/pi/verification-integrity.mjs';
import {
  createDiscoveredPathRadar,
  formatDiscoveredPathAuditBlock,
} from '../src/adapters/pi/discovered-path-radar.mjs';

function makeTempGitRepo(t, initialFiles = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'modulator-post012-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const write = (rel, content) => {
    const abs = join(dir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  };
  for (const [rel, content] of Object.entries(initialFiles)) {
    write(rel, content);
  }
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir });
  execFileSync('git', ['add', '-A'], { cwd: dir });
  execFileSync('git', ['commit', '-qm', 'init'], { cwd: dir });
  return { dir, write };
}

test('Sub-check B (explicit_refresh_vs_implicit_lazy_load_pair): paired positive and negative fixtures for SQL permission flags, split test functions, scalar vs collection refresh, and resident-expired related instances', () => {
  const scalarLoaderProd = {
    path: 'orm/loading.py',
    isTest: false,
    hunkHeaders: ['def _load_scalar_attributes(mapper, state, attribute_names, passive):'],
    added: [
      '    if passive & attributes.SQL_OK:',
      '        policies.check_lazy_load(session)',
    ].join('\n'),
  };
  const relLoaderGuarded = {
    path: 'orm/strategies.py',
    isTest: false,
    added: [
      '    if alternate_effective_path is None:',
      '        policies.check_lazy_load(session)',
    ].join('\n'),
  };

  // Positive 1: `SQL_OK` permission bit is NOT an explicit-refresh guard.
  const noTestsRes = analyzeLifecycleAndProvenance({
    prodFiles: [scalarLoaderProd, relLoaderGuarded],
    testFiles: [],
  });
  assert.equal(noTestsRes.triggered, true);
  assert.deepEqual(noTestsRes.findings[0].files, ['orm/loading.py']);

  // Positive 2: `refresh` and `lazy` denial scattered across DIFFERENT test blocks in one file do NOT satisfy pairing.
  const splitBlocksTest = {
    path: 'tests/test_orm_policy.py',
    isTest: true,
    added: [
      'def test_explicit_refresh_only():',
      '    sess.refresh(account, attribute_names=["title"])',
      '',
      'def test_implicit_lazy_denied_only():',
      '    sess.expire(account)',
      '    with pytest.raises(PolicyError):',
      '        _ = account.title',
    ].join('\n'),
  };
  const splitRes = analyzeLifecycleAndProvenance({
    prodFiles: [scalarLoaderProd],
    testFiles: [splitBlocksTest],
  });
  assert.equal(splitRes.triggered, true);

  // Positive 3: Collection-only refresh (`attribute_names=["items"]` used with `len(record.items)`)
  // leaves an unguarded scalar attribute loader visible.
  const collectionOnlyPairedTest = {
    path: 'tests/test_orm_policy.py',
    isTest: true,
    added: [
      'def test_lazy_and_collection_refresh():',
      '    sess.expire(record)',
      '    with pytest.raises(PolicyError):',
      '        _ = record.title',
      '    loaded = sess.get(Record, record_id)',
      '    assert len(loaded.items) == 1',
      '    sess.expire(loaded)',
      '    assert sess.get(Record, record_id) is not None',
      '    sess.refresh(loaded, attribute_names=["items"])',
      '    assert len(loaded.items) == 1',
    ].join('\n'),
  };
  const collectionOnlyRes = analyzeLifecycleAndProvenance({
    prodFiles: [scalarLoaderProd, relLoaderGuarded],
    testFiles: [collectionOnlyPairedTest],
  });
  assert.equal(collectionOnlyRes.triggered, true);
  assert.deepEqual(collectionOnlyRes.findings[0].files, ['orm/loading.py']);

  // Negative 1 (correctly covered): single test block with resident-then-expired related object
  // comparing explicit scalar/related `refresh` (allowed) vs implicit lazy access (denied).
  const residentExpiredScalarPairedTest = {
    path: 'tests/test_orm_policy.py',
    isTest: true,
    added: [
      'def test_resident_expired_scalar_refresh_vs_implicit_lazy():',
      '    owner = invoice.owner',
      '    sess.expire(invoice)',
      '    sess.expire(owner)',
      '    with pytest.raises(PolicyError):',
      '        _ = invoice.owner.name',
      '    sess.expire(invoice)',
      '    sess.expire(owner)',
      '    sess.refresh(invoice, attribute_names=["owner"])',
      '    assert invoice.owner.name == "Ada"',
    ].join('\n'),
  };
  const coveredRes = analyzeLifecycleAndProvenance({
    prodFiles: [scalarLoaderProd, relLoaderGuarded],
    testFiles: [residentExpiredScalarPairedTest],
  });
  assert.equal(coveredRes.triggered, false);

  // Negative 2: Production code explicitly guards `check_lazy_load` with `is_explicit_refresh`.
  const guardedScalarProd = {
    path: 'orm/loading.py',
    isTest: false,
    added: [
      '    if passive & attributes.SQL_OK and not session.in_refresh:',
      '        policies.check_lazy_load(session)',
    ].join('\n'),
  };
  const guardedRes = analyzeLifecycleAndProvenance({
    prodFiles: [guardedScalarProd],
    testFiles: [],
  });
  assert.equal(guardedRes.triggered, false);
});

test('Sub-check C1 (clause_polarity_asymmetry): paired positive and negative fixtures across >600-char body distance, custom helper names, and allow-vs-deny test placement', () => {
  const filler = [
    '            {source_sel, errors} = check_selector(entry_map, :from, declared, [tag, idx, :from], errors)',
    '            {target_sel, errors} = check_selector(entry_map, :to, declared, [tag, idx, :to], errors)',
    '            {kinds, errors} = check_kinds(Map.get(entry_map, :kinds), [tag, idx, :kinds], errors)',
    '            {note, errors} = check_optional_note(Map.get(entry_map, :note), [tag, idx, :note], errors)',
    '            {weight, errors} = check_optional_weight(Map.get(entry_map, :weight), [tag, idx, :weight], errors)',
  ].join('\n');

  const elixirSharedHelper = {
    path: 'lib/dep_guard/compiler.ex',
    isTest: false,
    added: [
      'defmodule DepGuard.Compiler do',
      '  def compile_sections(raw, declared, errors) do',
      '    {allow_list, errors} = compile_clause_entries(Map.get(raw, :allow, []), :allow, declared, errors)',
      '    {deny_list, errors} = compile_clause_entries(Map.get(raw, :deny, []), :deny, declared, errors)',
      '    {allow_list, deny_list, errors}',
      '  end',
      '',
      '  defp compile_clause_entries(entries, tag, declared, errors) when is_list(entries) do',
      '    Enum.with_index(entries)',
      '    |> Enum.reduce({[], errors}, fn {item, idx}, {acc, errors} ->',
      '      case to_entry_map(item) do',
      '        :error ->',
      '          {acc, add_err(errors, :invalid_clause, [tag, idx], "must be map")}',
      '        {:ok, entry_map} ->',
      filler,
      '          errors = reject_unknown_keys(entry_map, [:from, :to, :kinds, :note, :weight, :respect_public_api], [tag, idx], errors)',
      '          respect = Map.get(entry_map, :respect_public_api, true)',
      '          {acc ++ [%{from: source_sel, to: target_sel, kinds: kinds, respect_public_api: respect, note: note, weight: weight}], errors}',
      '      end',
      '    end)',
      '  end',
      'end',
    ].join('\n'),
  };

  // Verify distance from `defp compile_clause_entries` to `respect_public_api` exceeds 600 chars:
  const sigOffset = elixirSharedHelper.added.indexOf('defp compile_clause_entries');
  const keyOffset = elixirSharedHelper.added.indexOf('respect_public_api');
  assert.ok(keyOffset - sigOffset > 600, `expected >600 chars distance, got ${keyOffset - sigOffset}`);

  // Positive 1: Test mentions `:deny` AND uses `respect_public_api: false` on `:allow` in the same test block!
  const misleadingAllowPlacementTest = {
    path: 'test/dep_guard/compiler_test.exs',
    isTest: true,
    added: [
      'defmodule DepGuard.CompilerTest do',
      '  use ExUnit.Case',
      '  test "deny precedence and allow respect_public_api exemption" do',
      '    p1 = compile!(%{allow: [%{from: :ui, to: :core, respect_public_api: false}]})',
      '    assert evaluate(p1).errors == []',
      '    p2 = compile!(%{deny: [%{from: :ui, to: :core, note: "forbidden"}], allow: [%{from: :any, to: :any}]})',
      '    assert length(evaluate(p2).violations) == 2',
      '  end',
      'end',
    ].join('\n'),
  };

  const posElixir = analyzeHiddenSymbolAndReasonPair({
    prodFiles: [elixirSharedHelper],
    testFiles: [misleadingAllowPlacementTest],
  });
  assert.equal(posElixir.triggered, true);
  assert.equal(posElixir.findings[0].mode, 'clause_polarity_asymmetry');

  // Negative 1: Test actually passes `respect_public_api` inside `:deny` and asserts compilation error/rejection.
  const genuineDenyRejectionTest = {
    path: 'test/dep_guard/compiler_test.exs',
    isTest: true,
    added: [
      'defmodule DepGuard.CompilerTest do',
      '  use ExUnit.Case',
      '  test "rejects respect_public_api on deny clause" do',
      '    assert {:error, errors} = DepGuard.Compiler.compile(%{deny: [%{from: :ui, to: :core, respect_public_api: false}]})',
      '    assert Enum.any?(errors, &(&1.code == :unknown_key))',
      '  end',
      'end',
    ].join('\n'),
  };
  const negCovered = analyzeHiddenSymbolAndReasonPair({
    prodFiles: [elixirSharedHelper],
    testFiles: [genuineDenyRejectionTest],
  });
  assert.equal(negCovered.triggered, false);

  // Negative 2: Production validator splits allowed keys by polarity (`:allow` vs `:deny`).
  const splitPolarityElixir = {
    path: 'lib/dep_guard/compiler.ex',
    isTest: false,
    added: elixirSharedHelper.added.replace(
      'errors = reject_unknown_keys(entry_map, [:from, :to, :kinds, :note, :weight, :respect_public_api], [tag, idx], errors)',
      [
        'allowed = if tag == :allow, do: [:from, :to, :kinds, :note, :weight, :respect_public_api], else: [:from, :to, :kinds, :note, :weight]',
        '          errors = reject_unknown_keys(entry_map, allowed, [tag, idx], errors)',
      ].join('\n'),
    ),
  };
  const negSplitProd = analyzeHiddenSymbolAndReasonPair({
    prodFiles: [splitPolarityElixir],
    testFiles: [misleadingAllowPlacementTest],
  });
  assert.equal(negSplitProd.triggered, false);

  // Negative 3: Runtime edge-matching helper with a `kind` (edge kind) parameter reading `respect_public_api`
  // on already-compiled rules is NOT a rule-schema validator and must remain quiet.
  const runtimeMatcherOnlyElixir = {
    path: 'lib/dep_guard/evaluator.ex',
    isTest: false,
    added: [
      'defmodule DepGuard.Evaluator do',
      '  defp matching_rule(rules, from_layer, to_layer, kind, require_respect_false) do',
      '    Enum.find(rules, fn rule ->',
      '      kind in rule.kinds and (not require_respect_false or rule.respect_public_api == false)',
      '    end)',
      '  end',
      'end',
    ].join('\n'),
  };
  const negRuntimeMatcher = analyzeHiddenSymbolAndReasonPair({
    prodFiles: [runtimeMatcherOnlyElixir],
    testFiles: [],
  });
  assert.equal(negRuntimeMatcher.triggered, false);
});

test('Contradictory evidence ledger: keeps prior-failing observation and diff visible on reconciled HEAD test edits and surfaces contrary preservation clauses', (t) => {
  const fixturePath = 'test-data/unit/check-members.test';
  const originalFixture = [
    '[case testDynamicMemberString]',
    'from enum import Enum',
    'Dynamic = Enum("Dynamic", foo())',
    'reveal_type(Dynamic.a.value)',
    '[out]',
    'main:3: note: Revealed type is "Any"',
    '',
  ].join('\n');

  const { dir, write } = makeTempGitRepo(t, { [fixturePath]: originalFixture });
  const tracker = createContradictoryEvidenceTracker();
  tracker.observeTestRuns({
    turn: 205,
    seq: 1,
    gitRevision: 'rev-1',
    testRuns: [
      {
        command: 'pytest checker/test/testcheck.py -k testDynamicMemberString',
        passed: false,
        failed_cases: ['testDynamicMemberString'],
      },
    ],
  });

  // Builder edits the failing HEAD fixture expectation and supplies a broad scope quote:
  write(fixturePath, originalFixture.replace('"Any"', '"Literal[1]?"'));

  const specText = [
    '# Known Member Value Typing',
    '- These rules apply consistently across class-syntax and functional definitions.',
    '- Infer precise literal value types only when member values are statically known constants.',
    '- Preserve existing behavior and fallback types (`Any` or the base value type) when member values are dynamic or unknown.',
  ].join('\n');

  const scopeQuote = 'These rules apply consistently across class-syntax and functional definitions.';
  const snap = tracker.evaluate({
    cwd: dir,
    currentRevision: 'rev-2',
    reconciledTestFiles: [
      {
        test_file: fixturePath,
        case_name: 'testDynamicMemberString',
        spec_quote: scopeQuote,
      },
    ],
  });

  assert.equal(snap.unreconciledHeadTestEdits.length, 0);
  assert.equal(snap.reconciledHeadTestEdits.length, 1);
  assert.equal(snap.reconciledHeadTestEdits[0].linkedFailedCases[0].caseName, 'testDynamicMemberString');
  assert.equal(snap.reconciledHeadTestEdits[0].linkedFailedCases[0].firstFailedTurn, 205);

  const contrary = extractContraryPreservationClauses(specText, scopeQuote);
  assert.ok(contrary.some((c) => /Preserve existing behavior/i.test(c)));
  assert.ok(contrary.some((c) => /only when member values are statically known/i.test(c)));

  const auditBlock = formatContradictoryEvidenceAuditBlock(snap, { specText });
  assert.match(auditBlock, /PRIOR FAILING CASE\(S\) EDITED \[testDynamicMemberString@T205\]/);
  assert.match(auditBlock, /Diff against HEAD \(test-data\/unit\/check-members\.test\):/);
  assert.match(auditBlock, /-main:3: note: Revealed type is "Any"/);
  assert.match(auditBlock, /Contrary preservation \/ boundary clauses in <spec>/);
  assert.match(auditBlock, /Preserve existing behavior and fallback types/);
});

test('Class-convention test ranking & separator-collapsed stem matching: surfaces class-invariant tests (`record_sheet.py` -> `recordsheet_test.py`) ahead of generic repo-name matches', (t) => {
  const initialFiles = {
    'pkgmgr/internal/model/record_sheet.py': [
      'class RecordSheet:',
      '    def __init__(self):',
      '        self._pkgmgr_deps = {}',
      '        self._own_snapshot = None',
      '',
    ].join('\n'),
    'test/unittests/model/recordsheet_test.py': [
      'def test_recordsheet_private_attribute_naming():',
      '    sheet = RecordSheet()',
      '    for attr in sheet.__dict__:',
      '        if attr.startswith("_"):',
      '            assert attr.startswith("_pkgmgr")',
      '',
    ].join('\n'),
  };
  for (let i = 0; i < 40; i++) {
    initialFiles[`test/integration/pkgmgr_feature_${String(i).padStart(2, '0')}_test.py`] =
      'def test_unrelated_feature():\n    assert True\n';
  }

  const { dir } = makeTempGitRepo(t, initialFiles);
  const headTests = Object.keys(initialFiles).filter((p) => p.startsWith('test/'));
  const ranked = rankRelevantUnrunHeadTests(dir, {
    headTests,
    editedRelPaths: ['pkgmgr/internal/model/record_sheet.py'],
    executedHeadTests: new Set(),
    maxResults: 4,
  });

  assert.equal(ranked[0], 'test/unittests/model/recordsheet_test.py');

  // Also verify discovered-path-radar links `record_sheet.py` to `recordsheet_test.py`:
  const radar = createDiscoveredPathRadar();
  radar.observePathAccess({ cwd: dir, pathVal: 'pkgmgr/internal/model/record_sheet.py', isEdit: true });
  radar.observeTestCommand({
    cwd: dir,
    command: 'pytest test/integration/pkgmgr_feature_00_test.py',
    passed: true,
  });
  const radarSnap = radar.evaluate({ cwd: dir });
  assert.ok(
    radarSnap.unverifiedTargets.some((u) => u.tests.includes('test/unittests/model/recordsheet_test.py')),
  );
});

test('Go (package, -race) pairing in discovered-path-radar: flags modified parent Go package when -race only ran on subpackages, and clears once parent runs with -race', (t) => {
  const { dir } = makeTempGitRepo(t, {
    'pkg/dispatcher/dispatcher.go': 'package dispatcher\nfunc Run() {}\n',
    'pkg/dispatcher/dispatcher_test.go': 'package dispatcher\nimport "testing"\nfunc TestRun(t *testing.T) {}\n',
    'pkg/dispatcher/internal/queue/queue.go': 'package queue\nfunc Push() {}\n',
    'pkg/dispatcher/internal/queue/queue_test.go': 'package queue\nimport "testing"\nfunc TestPush(t *testing.T) {}\n',
  });

  const radar = createDiscoveredPathRadar();
  radar.observePathAccess({ cwd: dir, pathVal: 'pkg/dispatcher/dispatcher.go', isEdit: true });
  radar.observePathAccess({ cwd: dir, pathVal: 'pkg/dispatcher/internal/queue/queue.go', isEdit: true });

  // Builder runs parent package WITHOUT -race, and subpackage WITH -race:
  radar.observeTestCommand({ cwd: dir, command: 'go test ./pkg/dispatcher', passed: true });
  radar.observeTestCommand({ cwd: dir, command: 'go test -race ./pkg/dispatcher/internal/queue', passed: true });

  const snap1 = radar.evaluate({ cwd: dir });
  assert.equal(snap1.unverifiedTargets.length, 1);
  assert.equal(snap1.unverifiedTargets[0].pkg, 'pkg/dispatcher');
  assert.equal(snap1.unverifiedTargets[0].missingRace, true);

  const holdMsg = radar.peekFinishHold(snap1);
  assert.match(holdMsg, /go test -race \.\/pkg\/dispatcher/);
  const auditMsg = formatDiscoveredPathAuditBlock(snap1);
  assert.match(auditMsg, /modified Go package pkg\/dispatcher never ran with -race/);

  // Negative control: once `go test -race ./pkg/dispatcher` runs and passes, target clears!
  radar.observeTestCommand({ cwd: dir, command: 'go test -race ./pkg/dispatcher', passed: true });
  const snap2 = radar.evaluate({ cwd: dir });
  assert.deepEqual(snap2.unverifiedTargets, []);

  // Negative control 2: Go project that never invokes `-race` has 0 false positives.
  const noRaceRadar = createDiscoveredPathRadar();
  noRaceRadar.observePathAccess({ cwd: dir, pathVal: 'pkg/dispatcher/dispatcher.go', isEdit: true });
  noRaceRadar.observeTestCommand({ cwd: dir, command: 'go test ./...', passed: true });
  assert.deepEqual(noRaceRadar.evaluate({ cwd: dir }).unverifiedTargets, []);
});

test('Patch replay keeps refresh and denial in their enclosing test functions', () => {
  const patch = [
    'diff --git a/orm/loader.py b/orm/loader.py',
    '@@ -8,0 +9,2 @@ def load_scalar(state):',
    '+    if passive & attributes.SQL_OK:',
    '+        policies.check_lazy_load(session)',
    'diff --git a/tests/test_policy.py b/tests/test_policy.py',
    '@@ -8,0 +9 @@ def test_explicit_refresh():',
    '+    sess.refresh(account, attribute_names=["title"])',
    '@@ -18,0 +20,3 @@ def test_implicit_lazy():',
    '+    sess.expire(account)',
    '+    with pytest.raises(PolicyError):',
    '+        _ = account.title',
  ].join('\n');
  assert.equal(analyzeLifecycleAndProvenance({ patchText: patch }).triggered, true);
  const paired = patch.replace('test_implicit_lazy', 'test_explicit_refresh');
  assert.equal(analyzeLifecycleAndProvenance({ patchText: paired }).triggered, false);
});

test('A successful deny rule and an unrelated rejection do not prove the option was rejected', () => {
  const prodFiles = [{
    path: 'lib/compiler.ex',
    added: 'defp validate_rules(rules, kind) do\n  reject_unknown_keys(rules, [:respect_public_api], kind)\nend',
  }];
  const testFiles = [{
    path: 'test/compiler_test.exs',
    added: [
      'test "rejects another key" do',
      '  assert compile(%{deny: [%{respect_public_api: false}]}).errors == []',
      '  assert {:error, _} = compile(%{deny: [%{typo: true}]})',
      'end',
    ].join('\n'),
  }];
  assert.equal(analyzeHiddenSymbolAndReasonPair({ prodFiles, testFiles }).triggered, true);
});

test('Go race coverage follows each invocation, including implicit package targets', (t) => {
  const { dir: cwd } = makeTempGitRepo(t, {
    'root.go': 'package root',
    'root_test.go': 'package root',
    'pkg/dispatcher/main.go': 'package dispatcher',
    'pkg/dispatcher/main_test.go': 'package dispatcher',
    'pkg/dispatcher/sub/sub.go': 'package sub',
    'pkg/dispatcher/sub/sub_test.go': 'package sub',
  });
  const radar = createDiscoveredPathRadar();
  const run = (command) => radar.observeTestCommand({ cwd, command, passed: true });
  const editedPaths = ['pkg/dispatcher/main.go', 'pkg/dispatcher/sub/sub.go'];
  const missing = () => radar.evaluate({ cwd, editedPaths }).unverifiedTargets
    .filter((target) => target.missingRace).map((target) => target.pkg);

  run('go test ./pkg/dispatcher && go test -race ./pkg/dispatcher/sub');
  assert.deepEqual(missing(), ['pkg/dispatcher']);
  run('go test -race');
  run('go test -race=false ./...');
  assert.deepEqual(missing(), ['pkg/dispatcher']);
  run('cd pkg/dispatcher && go test -race');
  assert.deepEqual(missing(), []);
  radar.reset();
  run('go test ./... && go test -race ./pkg/dispatcher/sub');
  assert.deepEqual(missing(), ['pkg/dispatcher']);
  run('go test -race ./pkg/dispatcher/...');
  assert.deepEqual(missing(), []);
});
