import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import {
  analyzeFalsificationAndPublicContracts,
  createFalsificationContractTracker,
  createSiblingSearchTracker,
  evaluateRothermelVerifyGate,
  explainAffectedPythonTestSelection,
  formatF0MatrixInteractionChecklist,
  formatFalsificationContractAuditBlock,
  formatSiblingSearchAuditBlock,
} from '../src/adapters/pi/index.mjs';
import { isGuardEnabled } from '../src/config/builtin-guards.mjs';
import {
  checkProtocolArtifact,
  classifyObligationConstraint,
  computeCertificationRetractionAudit,
  evaluateReconstructedObligationGate,
  formatCertificationAuditBlock,
  formatObligationEvidenceAuditBlock,
  reconstructVerificationLedger,
} from '../src/junior-protocol.mjs';

function makeGitRepo(t, files = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'mod-f0-srf-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const write = (rel, text) => {
    const abs = join(dir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, text, 'utf8');
  };

  for (const [rel, text] of Object.entries(files)) {
    write(rel, text);
  }

  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir });
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '-qm', 'initial'], { cwd: dir });
  return { cwd: dir, write };
}

test('new built-in guards register cleanly and trait-exclude sprinters from prompt/review/hold falsification & retraction guards', () => {
  for (const id of ['certification-retraction-audit', 'falsification-contract-audit', 'falsification-contract-gate']) {
    assert.equal(isGuardEnabled(id, { model: 'deepseek/deepseek-flash' }), true);
    assert.equal(
      isGuardEnabled(id, { model: 'openrouter/meta/muse-ember-1.1' }),
      false,
      `sprinter Ember must exclude ${id} (advanced +1/-0 on marathoner DeepSeek, retired on sprinter Ember)`,
    );
    assert.equal(isGuardEnabled(id, { model: 'deepseek/deepseek-flash', disabledRules: [id] }), false);
  }
});

test('Conan 600+-file 2-hop replay: explainAffectedPythonTestSelection scans prioritizedSources ahead of slow tests and selects tools/cmake via subsystem diversity', (t) => {
  const files = {
    'conan/__init__.py': '',
    'conan/internal/__init__.py': '',
    'conan/internal/model/__init__.py': '',
    'conan/internal/graph/__init__.py': '',
    'conan/tools/__init__.py': '',
    'conan/tools/cmake/__init__.py': '',
    'conan/tools/cmake/toolchain/__init__.py': '',
    // 13 edited core files matching Conan `run-2026-12-30` candidate.patch (0 edits in `conan/tools/cmake/`)
    'conan/internal/graph/compute_pid.py': 'class PidComputer:\n    pass\n',
    'conan/internal/graph/graph.py': 'class DepsGraph:\n    pass\n',
    'conan/internal/graph/graph_builder.py': 'class DepsGraphBuilder:\n    pass\n',
    'conan/internal/graph/install_graph.py': 'class InstallGraph:\n    pass\n',
    'conan/internal/graph/installer.py': 'class BinaryInstaller:\n    pass\n',
    'conan/internal/methods.py': 'def run_ConanMethods():\n    return True\n',
    'conan/internal/model/conanfile_interface.py': 'class ConanFileInterface:\n    pass\n',
    'conan/internal/model/cpp_info.py': 'class CppInfo:\n    pass\n',
    'conan/internal/model/dependencies.py': 'class ConanFileDependencies:\n    @staticmethod\n    def from_node(node):\n        return node\n',
    'conan/internal/model/info.py': 'class ConanInfo:\n    pass\n',
    'conan/internal/model/lockfile.py': 'class Lockfile:\n    pass\n',
    'conan/internal/model/options.py': 'class Options:\n    pass\n',
    'conan/internal/model/requires.py': 'class Requirements:\n    pass\n',
    // Intermediate consumer module (hop 1): `conan/tools/cmake/toolchain/toolchain.py` imports `ConanFileDependencies`
    'conan/tools/cmake/toolchain/toolchain.py':
      'from conan.internal.model.dependencies import ConanFileDependencies\nclass CMakeToolchain:\n    def generate(self, node):\n        return ConanFileDependencies.from_node(node)\n',
    // 6 score=0 stem-matching unit tests in `test/unittests/model/` & `client/graph/` that previously crowded out `.slice(0, 5)` alphabetically
    'test/unittests/model/cpp_info_test.py': 'from conan.internal.model.cpp_info import CppInfo\n',
    'test/unittests/model/info_test.py': 'from conan.internal.model.info import ConanInfo\n',
    'test/unittests/model/options_test.py': 'from conan.internal.model.options import Options\n',
    'test/unittests/model/requires_test.py': 'from conan.internal.model.requires import Requirements\n',
    'test/unittests/model/test_lockfile.py': 'from conan.internal.model.lockfile import Lockfile\n',
    'test/unittests/client/graph/deps_graph_test.py': 'from conan.internal.graph.graph import DepsGraph\n',
    // Target 2-hop downstream unit test (hop 2): imports `CMakeToolchain`, alphabetically late under `tools/cmake`
    'test/unittests/tools/cmake/test_cmaketoolchain.py':
      'from conan.tools.cmake.toolchain.toolchain import CMakeToolchain\ndef test_cmake_mock_node():\n    pass\n',
  };

  // Add 540 integration tests (`test/integration/...`) and 80 extra unit tests so total `.py` tests > 620
  // (reproducing the exact `orderedTests` > 450 starvation bug in the old `.slice(0, 450)` scan list!).
  for (let i = 0; i < 540; i += 1) {
    const pad = String(i).padStart(3, '0');
    files[`test/integration/pkg_${pad}/test_int_${pad}.py`] = 'def test_ok():\n    assert True\n';
  }
  for (let i = 0; i < 80; i += 1) {
    const pad = String(i).padStart(3, '0');
    files[`test/unittests/aaa_early/test_unrelated_${pad}.py`] = 'def test_unrelated():\n    assert True\n';
  }

  const { cwd, write } = makeGitRepo(t, files);

  // Simulate Conan T59 edit to `ConanFileDependencies.from_node` + 12 sibling `internal/` edits
  write(
    'conan/internal/model/dependencies.py',
    'class ConanFileDependencies:\n    @staticmethod\n    def from_node(node):\n        aliases = getattr(node, "local_aliases", {}).values()\n        return list(aliases)\n',
  );

  const seeds = [
    'conan/internal/graph/compute_pid.py',
    'conan/internal/graph/graph.py',
    'conan/internal/graph/graph_builder.py',
    'conan/internal/graph/install_graph.py',
    'conan/internal/graph/installer.py',
    'conan/internal/methods.py',
    'conan/internal/model/conanfile_interface.py',
    'conan/internal/model/cpp_info.py',
    'conan/internal/model/dependencies.py',
    'conan/internal/model/info.py',
    'conan/internal/model/lockfile.py',
    'conan/internal/model/options.py',
    'conan/internal/model/requires.py',
  ];

  const diag = explainAffectedPythonTestSelection({
    cwd,
    uncheckedPy: [],
    allModifiedPy: seeds,
    verifiedTestFiles: new Set(['test/integration/dependencies/alternatives_test.py']),
  });

  assert.ok(diag.totalPyTests >= 620, `expected >= 620 Python tests, got ${diag.totalPyTests}`);
  assert.equal(diag.truncatedFromScanCount, 0);
  const cmakeCand = diag.candidates.find((c) => c.testFile === 'test/unittests/tools/cmake/test_cmaketoolchain.py');
  assert.ok(cmakeCand, 'expected 2-hop test_cmaketoolchain.py to be discovered in candidates');
  assert.deepEqual(cmakeCand.hopPath, [
    'conan/internal/model/dependencies.py',
    'conan/tools/cmake/toolchain/toolchain.py',
    'test/unittests/tools/cmake/test_cmaketoolchain.py',
  ]);
  assert.ok(
    diag.selected.includes('test/unittests/tools/cmake/test_cmaketoolchain.py'),
    `expected subsystem-diverse selection to include test_cmaketoolchain.py, got: ${diag.selected.join(', ')}`,
  );

  const holdMsg = evaluateRothermelVerifyGate({
    cwd,
    editedSinceCheck: new Set(),
    lastCheckedContent: new Map(),
    allEditedSources: new Set(seeds),
    verifiedTestFiles: new Set(['test/integration/dependencies/alternatives_test.py']),
  });
  assert.ok(holdMsg);
  assert.match(holdMsg, /test\/unittests\/tools\/cmake\/test_cmaketoolchain\.py/);
});

test('obligation dispatch: Chi T58 "never modify go.mod" auto-verifies silently via git diff (0 unit-test demand), blocks if dirty, and ignores runtime non-mutation clauses', (t) => {
  const { cwd, write } = makeGitRepo(t, {
    'go.mod': 'module github.com/go-chi/chi/v5\n\ngo 1.21\n',
    'mux.go': 'package chi\nfunc NewRouter() {}\n',
    'mux_test.go': 'package chi\nimport "testing"\nfunc TestExplainNonMutating(t *testing.T) {}\n',
  });

  assert.equal(classifyObligationConstraint({ caseLabel: 'never modify go.mod', clause: 'Keep dependencies untouched' }).kind, 'immutability_invariant');
  assert.equal(
    classifyObligationConstraint({ caseLabel: 'explain() must not modify router state', clause: 'Non-mutating explain endpoint' }).kind,
    'runtime_behavior_obligation',
  );

  const matrixRows = [
    {
      id: 'REQ-5',
      clause: 'Non-mutating route explanation',
      edge_or_fault_cases: ['explain() must not modify router state'],
      planned_test_file: 'mux_test.go',
    },
    {
      id: 'REQ-6',
      clause: 'Zero external dependencies and manifest stability',
      edge_or_fault_cases: ['never modify go.mod'],
      verification_command: 'go test ./...',
    },
  ];

  // Clean `go.mod`: auto-verified silently without any `"go.mod"` test in `mux_test.go`!
  const cleanLedger = reconstructVerificationLedger({
    initialMatrixRows: matrixRows,
    cwd,
    passingCommands: ['go test ./...'],
    passingCommandsSinceLastEdit: ['go test ./...'],
    editedPaths: ['mux.go', 'mux_test.go'],
  });
  assert.equal(cleanLedger.violatedImmutabilityObligations.length, 0);
  assert.equal(cleanLedger.uncoveredObligations.length, 0);
  assert.deepEqual(evaluateReconstructedObligationGate(cleanLedger, { hasEditedFile: true }), {
    ok: true,
    reason: null,
  });

  // Dirty `go.mod`: deterministic refusal instructing `git checkout` rather than writing a unit test!
  write('go.mod', 'module github.com/go-chi/chi/v5\n\ngo 1.22\n');
  const dirtyLedger = reconstructVerificationLedger({
    initialMatrixRows: matrixRows,
    cwd,
    passingCommands: ['go test ./...'],
    passingCommandsSinceLastEdit: ['go test ./...'],
    editedPaths: ['mux.go', 'mux_test.go'],
  });
  assert.equal(dirtyLedger.violatedImmutabilityObligations.length, 1);
  const dirtyGate = evaluateReconstructedObligationGate(dirtyLedger, { hasEditedFile: true });
  assert.equal(dirtyGate.ok, false);
  assert.match(dirtyGate.reason, /Immutability obligation violated.*go\.mod/);
});

test('obligation dispatch & wrapper equivalence: Conan T76 timeout wrapper matches and Conan T92-95 rejects newly created test files as proof of existing-suite health', (t) => {
  const { cwd, write } = makeGitRepo(t, {
    'conan/model.py': 'def resolve():\n    return True\n',
    'test/unittests/test_existing_model.py': 'def test_baseline_model():\n    assert True\n',
  });

  // Builder creates a brand-new test file (not in HEAD)
  write('test/integration/new_alternatives_test.py', 'def test_new_alias():\n    assert True\n');

  const matrixRows = [
    {
      id: 'R1',
      clause: 'Support known_as local alias declarations',
      edge_or_fault_cases: ['known_as valid alias resolves'],
      planned_test_file: 'test/integration/new_alternatives_test.py',
    },
    {
      id: 'R7',
      clause: 'Backward compatibility with existing regression suites',
      edge_or_fault_cases: ['existing relevant test subsets pass'],
      verification_command: 'pytest test/unittests/test_existing_model.py',
    },
  ];

  // 1. Only running the NEW test file leaves `R7 ("existing relevant test subsets pass")` unsatisfied in ledger AND rejected in certification!
  const newOnlyCmd = 'timeout 900 .venv/bin/python -m pytest test/integration/new_alternatives_test.py -q';
  const ledgerBeforeHead = reconstructVerificationLedger({
    initialMatrixRows: matrixRows,
    cwd,
    passingCommands: [newOnlyCmd],
    passingCommandsSinceLastEdit: [newOnlyCmd],
    editedPaths: ['conan/model.py'],
  });
  // Note: `test/integration/new_alternatives_test.py` was written via shell (not in `editedPaths`),
  // yet `reconstructVerificationLedger` discovers it via `git status --porcelain` (Django T85 fix!),
  // covering `R1`, while `R7` properly requires pre-existing HEAD test execution!
  assert.equal(ledgerBeforeHead.uncoveredObligations.length, 0);
  assert.equal(ledgerBeforeHead.unsatisfiedExistingSuiteObligations.length, 1);
  const gateBeforeHead = evaluateReconstructedObligationGate(ledgerBeforeHead, { hasEditedFile: true });
  assert.equal(gateBeforeHead.ok, false);
  assert.match(gateBeforeHead.reason, /Existing-suite obligation R7.*cannot be satisfied by newly created test files alone/);

  // Citing the newly created test file for R7 in `checkProtocolArtifact('certification')` is rejected,
  // EVEN THOUGH `timeout 900` wrapper normalization matches `.venv/bin/python -m pytest ...` for R1!
  const fakeExistingCert = {
    verified_requirements: [
      {
        req_id: 'R1',
        status: 'verified',
        last_run_passed: true,
        // Omitted `timeout 900` wrapper (Conan T76 pattern) -> must match `newOnlyCmd`!
        last_run_command: '.venv/bin/python -m pytest test/integration/new_alternatives_test.py -q',
        verified_cases: [
          {
            case: 'known_as valid alias resolves',
            test_file: 'test/integration/new_alternatives_test.py',
            test_name: 'test_new_alias',
          },
        ],
      },
      {
        req_id: 'R7',
        status: 'verified',
        last_run_passed: true,
        last_run_command: '.venv/bin/python -m pytest test/integration/new_alternatives_test.py -q',
        verified_cases: [
          {
            case: 'existing relevant test subsets pass',
            test_file: 'test/integration/new_alternatives_test.py',
            test_name: 'test_new_alias',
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

  const rejCert = checkProtocolArtifact('certification', JSON.stringify(fakeExistingCert), {
    matrixIds: ['R1', 'R7'],
    matrixRows,
    cwd,
    observedPassingCommands: [newOnlyCmd],
    observedPassingCommandsSinceLastEdit: [newOnlyCmd],
    hasEditedFile: true,
  });
  assert.equal(rejCert.ok, false);
  assert.ok(
    !rejCert.issues.some((i) => i.includes('does not match any passing command')),
    `timeout 900 wrapper should match cleanly, got issues: ${rejCert.issues.join(' | ')}`,
  );
  assert.ok(rejCert.issues.some((i) => i.includes('newly created and last_run_command did not execute pre-existing repository tests')));

  // Citing the old test is insufficient if only the new file was run.
  const staleCitation = structuredClone(fakeExistingCert);
  Object.assign(staleCitation.verified_requirements[1].verified_cases[0], {
    test_file: 'test/unittests/test_existing_model.py',
    test_name: 'test_baseline_model',
  });
  const citedOnly = checkProtocolArtifact('certification', JSON.stringify(staleCitation), {
    matrixRows, cwd, observedPassingCommands: [newOnlyCmd],
  });
  assert.equal(citedOnly.ok, false);
  assert.ok(citedOnly.issues.some(issue => issue.includes('did not execute pre-existing repository tests')));

  // 2. Once a pre-existing HEAD test (`test/unittests/test_existing_model.py`) runs and passes, both certification and obligation gate pass with 0 bogus compatibility tests!
  const headRunCmd = 'timeout 600 .venv/bin/python -m pytest test/unittests/test_existing_model.py -q';
  const validCertPayload = structuredClone(fakeExistingCert);
  validCertPayload.verified_requirements[1].last_run_command =
    '.venv/bin/python -m pytest test/unittests/test_existing_model.py -q';
  validCertPayload.verified_requirements[1].verified_cases[0].test_file = 'test/unittests/test_existing_model.py';
  validCertPayload.verified_requirements[1].verified_cases[0].test_name = 'test_baseline_model';

  const okCert = checkProtocolArtifact('certification', JSON.stringify(validCertPayload), {
    matrixIds: ['R1', 'R7'],
    matrixRows,
    cwd,
    observedPassingCommands: [newOnlyCmd, headRunCmd],
    observedPassingCommandsSinceLastEdit: [newOnlyCmd, headRunCmd],
    hasEditedFile: true,
  });
  assert.equal(okCert.ok, true, okCert.summary);

  const staleSuite = checkProtocolArtifact('certification', JSON.stringify(validCertPayload), {
    matrixRows, cwd, observedPassingCommands: [newOnlyCmd, headRunCmd],
    observedPassingCommandsSinceLastEdit: [newOnlyCmd], hasEditedFile: true,
  });
  assert.equal(staleSuite.ok, false);
  assert.ok(staleSuite.issues.some(issue => issue.includes('did not execute pre-existing repository tests')));

  const certifiedThenEdited = reconstructVerificationLedger({
    initialMatrixRows: [matrixRows[0]], cwd, certification: okCert.value,
    passingCommands: [newOnlyCmd], passingCommandsSinceLastEdit: [],
  });
  assert.equal(certifiedThenEdited.uncoveredObligations.length, 0);
  assert.equal(evaluateReconstructedObligationGate(certifiedThenEdited, { hasEditedFile: true }).ok, false);

  const ledgerAfterHead = reconstructVerificationLedger({
    initialMatrixRows: matrixRows,
    cwd,
    certification: okCert.value,
    passingCommands: [newOnlyCmd, headRunCmd],
    passingCommandsSinceLastEdit: [newOnlyCmd, headRunCmd],
    editedPaths: ['conan/model.py'],
  });
  assert.deepEqual(evaluateReconstructedObligationGate(ledgerAfterHead, { hasEditedFile: true }), {
    ok: true,
    reason: null,
  });
});

test('a clean manifest cannot satisfy a separate existing-suite case in the same clause', t => {
  const { cwd, write } = makeGitRepo(t, {
    'package.json': '{"scripts":{"test":"node --test test/new.test.mjs"}}',
    'tests/test_old.py': 'def test_old(): pass',
    'pkg/old_test.go': 'package pkg\nimport "testing"\nfunc TestOld(t *testing.T) {}',
    'tests/testdata/sample_test.go': 'package sample\nimport "testing"\nfunc TestSample(t *testing.T) {}',
    'test/old.test.mjs': 'import test from "node:test"; test("old", () => {});',
  });
  write('tests/test_new.py', 'def test_new(): pass');
  write('test/new.test.mjs', 'import test from "node:test"; test("new", () => {});');
  const row = {
    id: 'R1', clause: 'Ensure all existing relevant test subsets pass and never modify package.json.',
    edge_or_fault_cases: ['existing relevant test subsets pass', 'never modify package.json'],
  };
  const gate = (fresh, options = {}) => evaluateReconstructedObligationGate(reconstructVerificationLedger({
    cwd, initialMatrixRows: [row], passingCommands: ['pytest', ...fresh], passingCommandsSinceLastEdit: fresh,
    ...options,
  }), { hasEditedFile: true });
  assert.equal(gate([]).ok, false);
  assert.equal(gate(['pytest tests --ignore=tests/test_old.py']).ok, false);
  assert.equal(gate(['npm test']).ok, false);
  assert.equal(gate(['go test .']).ok, false);
  assert.equal(gate(['go test ./pkg -run TestNew']).ok, false);
  assert.equal(gate(['go test ./pkg -run TestOld']).ok, true);
  assert.equal(gate(['go test ./...']).ok, true);
  const chain = 'go vet ./... && go test ./pkg -run TestOld';
  assert.equal(gate([chain]).ok, true);
  assert.equal(gate([], { passingCommands: [chain] }).ok, false);
  assert.equal(gate(['cd pkg && go test .']).ok, true);
  assert.equal(gate(['cd tests && go test ./...']).ok, false);
  assert.equal(gate(['command cd tests && go test ./...']).ok, false);
  assert.equal(gate(['go test ./pkg -run TestNew && go test . -run TestOld']).ok, false);
  assert.equal(gate(['go vet ./... && go test ./pkg -run "TestOther.*"']).ok, false);
  assert.equal(gate(['go vet ./... && GOFLAGS=-run=TestNew go test ./pkg']).ok, false);
  assert.equal(gate(['GOFLAGS=-run=TestNew go test ./pkg && go test ./pkg']).ok, true);
  assert.equal(gate(['export GOFLAGS=-run=TestNew && go test ./pkg']).ok, false);
  assert.equal(gate(['go vet ./... && go test -count=0 ./pkg']).ok, false);
  assert.equal(gate(['cd pkg && go test -cover old_test.go -run TestOld']).ok, true);
  assert.equal(gate(['go vet ./... && go test ./pkg/old_test.go -run TestNew']).ok, false);
  assert.equal(gate(['go test ./pkg; go test .']).ok, false);
  assert.equal(gate(['timeout 60 pytest tests']).ok, true);
  assert.equal(gate(['node --test']).ok, true);
  const missingBase = gate(['pytest'], { baseRef: 'missing-revision' });
  assert.equal(missingBase.ok, false);
  assert.match(missingBase.reason, /Cannot verify protected paths/);
});

test('generated filenames still require runtime coverage and later matrix cases inform the audit', () => {
  const matrixRows = [{ id: 'R1', edge_or_fault_cases: ['ordinary input', 'generated filename visible to consumers'] }];
  const ledger = reconstructVerificationLedger({ initialMatrixRows: matrixRows });
  assert.equal(ledger.runtimeObligations[1].kind, 'generated_artifact_obligation');
  assert.equal(ledger.uncoveredObligations.length, 2);
  const audit = computeCertificationRetractionAudit({ matrixRows, specText: 'Verify generated filenames' });
  assert.deepEqual(audit.unenumeratedSpecSignals, []);
});

// node --test --test-name-pattern='public symbol audit' test/f0-selection-retraction-and-falsification.test.mjs
function auditPackageSymbol(t, symbol, file) {
  const { cwd } = makeGitRepo(t, {
    'package.json': '{"types":"public.d.ts"}',
    'index.js': 'exports.version = 1;',
    'public.d.ts': 'export interface PaintOptions { color: string }\nexport declare class Painter {}',
    'internal.d.ts': 'export interface BrushOptions { size: number }',
  });
  return analyzeFalsificationAndPublicContracts({
    cwd, editedPaths: [file], specText: 'Publicly export ' + symbol,
  }).unexportedPublicSymbols;
}

test('the public symbol audit accepts an interface exported by the package types entry', t => {
  assert.deepEqual(auditPackageSymbol(t, 'PaintOptions', 'public.d.ts'), []);
});

test('the public symbol audit reports an inaccessible interface against the declaration entry', t => {
  assert.deepEqual(auditPackageSymbol(t, 'BrushOptions', 'internal.d.ts'), [
    { symbol: 'BrushOptions', definedIn: 'internal.d.ts', missingFromRoot: 'public.d.ts' },
  ]);
});

test('the public symbol audit still requires a runtime export for a declared class', t => {
  assert.deepEqual(auditPackageSymbol(t, 'Painter', 'public.d.ts'), [
    { symbol: 'Painter', definedIn: 'public.d.ts', missingFromRoot: 'index.js' },
  ]);
});

test('the public symbol audit follows wildcard re-exports in the root types condition', t => {
  const { cwd } = makeGitRepo(t, {
    'package.json': JSON.stringify({ exports: { '.': { types: './public.d.ts', default: './index.js' } } }),
    'index.js': 'export const version = 1;',
    'public.d.ts': 'export * from "./colors";',
    'colors.d.ts': 'export type Color = string;',
  });
  assert.deepEqual(analyzeFalsificationAndPublicContracts({
    cwd, editedPaths: ['colors.d.ts'], specText: 'Publicly export Color',
  }).unexportedPublicSymbols, []);
});

test('the public symbol audit follows a package root export before a conventional barrel', t => {
  const { cwd, write } = makeGitRepo(t, {
    'package.json': '{"exports":{".":"./src/public.mjs"}}',
    'src/index.mjs': 'export class WidgetError extends Error {}',
    'src/public.mjs': 'export const version = 1;',
  });
  const audit = () => analyzeFalsificationAndPublicContracts({
    cwd, editedPaths: ['src/index.mjs'], specText: 'Publicly export WidgetError',
  }).unexportedPublicSymbols;
  assert.deepEqual(audit(), [{ symbol: 'WidgetError', definedIn: 'src/index.mjs', missingFromRoot: 'src/public.mjs' }]);
  write('src/public.mjs', 'export { WidgetError } from "./index.mjs";');
  assert.deepEqual(audit(), []);
});

test('the public symbol audit skips a helper that was internal before the change unless the spec asks to export it', t => {
  const { cwd, write } = makeGitRepo(t, {
    'index.js': 'export { Parser } from "./lib/parser.js";',
    'lib/parser.js': 'export class PairHelper {}\nexport class Parser {}',
  });
  write('lib/parser.js', 'export class PairHelper {}\nexport class Parser { plan() {} }\nexport class PlanError {}');
  execFileSync('git', ['commit', '-qam', 'edit during the build'], { cwd });
  const audit = specText => analyzeFalsificationAndPublicContracts({
    cwd, editedPaths: ['lib/parser.js'], baseRef: 'HEAD~1', specText,
  }).unexportedPublicSymbols.map(({ symbol }) => symbol);
  assert.deepEqual(audit('Add `Parser.plan` using `PairHelper`. It throws `PlanError`.'), ['PlanError']);
  assert.deepEqual(audit('Publicly export `PairHelper`.'), ['PairHelper']);
  assert.deepEqual(audit('Re-export `PairHelper` from the package root.'), ['PairHelper']);
  assert.deepEqual(audit('Export `PairHelper` from the package root.'), ['PairHelper']);
  assert.deepEqual(audit('Do not export `PairHelper` from the package root.'), []);
  assert.deepEqual(audit('Do not publicly export `PairHelper` from the package root.'), []);
  assert.deepEqual(audit('Do not re-export `PairHelper` from the package root.'), []);

  // Ordinary prose using bare `export` ("CSV export path") must not treat a local `const path` as a required package-root export.
  write('lib/parser.js', 'const path = "/tmp/report.csv";\nexport class PairHelper {}\nexport class Parser { plan() { return path; } }');
  assert.deepEqual(audit('Add a CSV export path to the reporting UI.'), []);
  assert.deepEqual(audit('Export `path` from the package root.'), ['path']);
  assert.deepEqual(audit('export const path from the package root.'), ['path']);
});

test('the public symbol audit reports a removed export from the baseline package entry', t => {
  const { cwd, write } = makeGitRepo(t, {
    'package.json': '{"exports":{".":"./public.js"}}',
    'public.js': 'export { Parser } from "./lib/parser.js";',
    'index.js': 'export const version = 1;',
    'lib/parser.js': 'export class Parser {}',
  });
  write('package.json', '{"exports":{".":"./index.js"}}');
  write('lib/parser.js', 'export class Parser { plan() {} }');
  execFileSync('git', ['commit', '-qam', 'change package entry during the build'], { cwd });

  assert.deepEqual(analyzeFalsificationAndPublicContracts({
    cwd, editedPaths: ['lib/parser.js'], baseRef: 'HEAD~1', specText: 'Extend `Parser` with planning.',
  }).unexportedPublicSymbols, [
    { symbol: 'Parser', definedIn: 'lib/parser.js', missingFromRoot: 'index.js' },
  ]);
});

test('Django T79 -> T84 replay: computeCertificationRetractionAudit surfaces retracted concurrent ASGI isolation claims and unenumerated spec signals at zero builder turns', (t) => {
  const { cwd } = makeGitRepo(t, {
    'tests/policies_tests.py': [
      'def test_asgi_predicates():',
      '    assert True',
      '',
      'def test_concurrent_isolation():',
      '    assert True',
      '',
    ].join('\n'),
  });

  const specText = [
    '# Django Policy Budgets & Explain',
    '## AC-3: Live Database & HTTP Budgets under WSGI/ASGI',
    '- Enforce query and row budgets independently per request with strict concurrent ASGI request isolation using per-context tracking so overlapping requests never share budget counters.',
  ].join('\n');

  const matrixRows = [
    {
      id: 'AC-3',
      clause: 'Enforce budgets under WSGI and ASGI',
      edge_or_fault_cases: ['async predicate under WSGI and sync predicate under ASGI'],
      planned_test_file: 'tests/policies_tests.py',
    },
  ];

  // Rejected T79 certification draft (included `concurrent ASGI isolation`, failed `last_run_command` check because `-v 1` wasn't run)
  const t79DraftPayload = {
    verified_requirements: [
      {
        req_id: 'AC-3',
        status: 'verified',
        last_run_passed: true,
        last_run_command: 'python runtests.py policies_tests -v 1',
        verified_cases: [
          {
            case: 'async policy under ASGI and sync policy under ASGI',
            test_file: 'tests/policies_tests.py',
            test_name: 'test_asgi_predicates',
          },
          {
            case: 'concurrent ASGI isolation',
            test_file: 'tests/policies_tests.py',
            test_name: 'test_concurrent_isolation',
          },
        ],
      },
    ],
    self_review: { baseline_tests_intact: true, no_untested_clauses: true, boundary_and_fault_paths_checked: true },
  };

  const t79Check = checkProtocolArtifact('certification', JSON.stringify(t79DraftPayload), {
    matrixIds: ['AC-3'],
    matrixRows,
    cwd,
    observedPassingCommands: ['python runtests.py policies_tests'],
    observedPassingCommandsSinceLastEdit: ['python runtests.py policies_tests'],
    hasEditedFile: true,
  });
  assert.equal(t79Check.ok, false);
  assert.ok(t79Check.parsedDraft, 'rejected valid-JSON certification must preserve parsedDraft for retraction diffing');

  // Accepted T84 submission trims down to matrix cases and silently drops `concurrent ASGI isolation`!
  const t84Accepted = {
    verified_requirements: [
      {
        req_id: 'AC-3',
        status: 'verified',
        last_run_passed: true,
        last_run_command: 'python runtests.py policies_tests',
        verified_cases: [
          {
            case: 'async predicate under WSGI and sync predicate under ASGI',
            test_file: 'tests/policies_tests.py',
            test_name: 'test_asgi_predicates',
          },
        ],
      },
    ],
    self_review: { baseline_tests_intact: true, no_untested_clauses: true, boundary_and_fault_paths_checked: true },
  };

  const retraction = computeCertificationRetractionAudit({
    rejectedDrafts: [t79Check.parsedDraft],
    acceptedCertification: t84Accepted,
    matrixRows,
    specText,
  });
  assert.ok(
    retraction.retractedClaims.some((r) => r.caseLabel === 'concurrent ASGI isolation'),
    `expected concurrent ASGI isolation in retractedClaims, got: ${JSON.stringify(retraction.retractedClaims)}`,
  );
  assert.ok(
    retraction.unenumeratedSpecSignals.some((s) => s.id === 'concurrent_isolation'),
    'expected unenumerated concurrent_isolation spec signal',
  );

  const ledger = reconstructVerificationLedger({
    initialMatrixRows: matrixRows,
    cwd,
    certification: t84Accepted,
    passingCommands: ['python runtests.py policies_tests'],
    passingCommandsSinceLastEdit: ['python runtests.py policies_tests'],
    editedPaths: ['tests/policies_tests.py'],
  });
  const obAudit = formatObligationEvidenceAuditBlock(ledger, {
    certification: t84Accepted,
    cwd,
    rejectedDrafts: [t79Check.parsedDraft],
    specText,
  });
  assert.match(obAudit, /Retracted claim "concurrent ASGI isolation"/);
  assert.match(obAudit, /concurrent \/ ASGI request isolation/);

  const certAudit = formatCertificationAuditBlock(t84Accepted, matrixRows, cwd, {
    rejectedDrafts: [t79Check.parsedDraft],
    specText,
  });
  assert.match(certAudit, /Retracted claim "concurrent ASGI isolation"/);
});

test('OXC TextEditError & Django [503, 503] replay: falsification-contract-audit catches missing crate-root re-exports and single-polarity blanket-rejection concurrency tests', (t) => {
  const specText = [
    '# AST Policy & Concurrent Budget Spec',
    '- Publicly export `TextEditError` from the `oxc_linter` crate root so external callers can `use oxc_linter::TextEditError;`.',
    '- Enforce request budgets with concurrent ASGI request isolation: over-budget requests return `503` while concurrent within-budget requests return `200` and commit rows.',
  ].join('\n');
  const matrixRows = [
    { id: 'REQ-1', clause: 'Define `TextEditError` for overlapping edits', edge_or_fault_cases: ['overlapping spans'] },
    { id: 'REQ-2', clause: 'Concurrent ASGI budget isolation', edge_or_fault_cases: ['over-budget returns 503'] },
  ];

  // 0-turn F0 matrix checklist includes both public export boundary and mixed-polarity concurrency guidance!
  const f0Guide = formatF0MatrixInteractionChecklist(matrixRows, { specText, includeFalsification: true });
  assert.match(f0Guide, /TextEditError/);
  assert.match(f0Guide, /never test `\[deny, deny\]` alone/);

  const { cwd, write } = makeGitRepo(t, {
    'crates/oxc_linter/src/lib.rs': 'mod fixer;\npub struct Linter;\n',
    'crates/oxc_linter/src/fixer.rs': [
      '#[derive(Debug, PartialEq)]',
      'pub struct TextEditError;',
      '#[cfg(test)]',
      'mod tests {',
      '    use super::*;',
      '    #[test]',
      '    fn test_internal_only() {',
      '        let e = TextEditError;',
      '        assert_eq!(e, TextEditError);',
      '    }',
      '}',
      '',
    ].join('\n'),
    'django/policies.py': 'async def enforce_budget(req):\n    return 503\n',
    // Django T65 single-polarity test: sends two over-budget requests and expects [503, 503]!
    'tests/test_isolation.py': [
      'def test_concurrent_budget_isolation():',
      '    r1 = client_call(over=True)',
      '    r2 = client_call(over=True)',
      '    assert r1.status_code == 503',
      '    assert r2.status_code == 503',
      '',
      'def test_explain_endpoint():',
      '    assert explain() is not None',
      '',
    ].join('\n'),
  });

  const before = analyzeFalsificationAndPublicContracts({
    cwd,
    specText,
    matrixRows,
    changedFiles: [
      'crates/oxc_linter/src/lib.rs',
      'crates/oxc_linter/src/fixer.rs',
      'django/policies.py',
      'tests/test_isolation.py',
    ],
  });

  assert.equal(before.unexportedPublicSymbols.length, 1);
  assert.equal(before.unexportedPublicSymbols[0].symbol, 'TextEditError');
  assert.equal(before.unexportedPublicSymbols[0].missingFromRoot, 'crates/oxc_linter/src/lib.rs');
  assert.equal(before.internalOnlyTestedSymbols.length, 1);
  assert.equal(before.allGateTestsSinglePolarity, true);
  assert.equal(before.missingConcurrentMixedTest, true);

  const tracker = createFalsificationContractTracker();
  const firstGreenNote = tracker.maybeBuildFirstGreenNote(before);
  assert.match(firstGreenNote, /TextEditError/);
  assert.match(firstGreenNote, /concurrent mixed-outcome isolation test/i);
  assert.equal(tracker.maybeBuildFirstGreenNote(before), null, 'first-green note must fire at most once');

  const hold = tracker.peekFinishHold(before);
  assert.match(hold, /TextEditError/);
  assert.match(hold, /concurrent mixed-outcome isolation test/i);

  const auditBlock = formatFalsificationContractAuditBlock(before);
  assert.match(auditBlock, /TextEditError.*not publicly re-exported from `crates\/oxc_linter\/src\/lib\.rs`/);
  assert.match(auditBlock, /Concurrent isolation falsification gap/);

  // Re-exporting `TextEditError` at crate root AND adding an overlapping `asyncio.gather` [200, 503] mixed test clears all gaps!
  write('crates/oxc_linter/src/lib.rs', 'mod fixer;\npub use fixer::TextEditError;\npub struct Linter;\n');
  write(
    'tests/test_isolation.py',
    [
      'import asyncio',
      'def test_concurrent_budget_isolation():',
      '    r_allow, r_deny = asyncio.run(asyncio.gather(call_allowed(), call_over_budget()))',
      '    assert r_allow.status_code == 200',
      '    assert r_deny.status_code == 503',
      '    assert Item.objects.count() == 1',
      '',
      'def test_explain_endpoint():',
      '    assert explain() is not None',
      '',
    ].join('\n'),
  );

  const after = analyzeFalsificationAndPublicContracts({
    cwd,
    specText,
    matrixRows,
    changedFiles: [
      'crates/oxc_linter/src/lib.rs',
      'crates/oxc_linter/src/fixer.rs',
      'django/policies.py',
      'tests/test_isolation.py',
    ],
  });
  assert.equal(after.unexportedPublicSymbols.length, 0);
  assert.equal(after.allGateTestsSinglePolarity, false);
  assert.equal(after.missingConcurrentMixedTest, false);
  assert.equal(tracker.peekFinishHold(after), null);
  assert.equal(formatFalsificationContractAuditBlock(after), '');

  // Synchronous parser `budget` unit tests (`assert.throws(..., RangeError)`) must NOT false-alarm single-polarity!
  write('src/budget.mjs', 'export function parseTokens(t) { return t.length; }\n');
  write(
    'tests/test_sync_budget.mjs',
    "import assert from 'node:assert/strict';\nfunction testBudgetExceeds() { assert.throws(() => { throw new RangeError('budget'); }); }\n",
  );
  const syncBudgetCheck = analyzeFalsificationAndPublicContracts({
    cwd,
    specText: '# Parser Budgets\nEnforce `maxTokens` parser resource budget.',
    changedFiles: ['src/budget.mjs', 'tests/test_sync_budget.mjs'],
  });
  assert.equal(syncBudgetCheck.allGateTestsSinglePolarity, false);
});

test('OPA T73 -> T119 10-file ParsedModules replay: multi-edited representation cluster retains read-but-unedited cmd/deps.go:145 and ranks #1 ahead of 1-edit early exploration', (t) => {
  const opaFiles = {
    'bundle/bundle.go': 'package bundle\n',
    'v1/bundle/bundle.go': 'package bundle\n',
    'v1/bundle/file.go': 'package bundle\n',
    'v1/bundle/store.go': 'package bundle\n',
    'v1/rego/rego.go': 'package rego\n',
    'v1/plugins/bundle/plugin.go': 'package bundle\n',
    'v1/repl/repl.go': 'package repl\n',
    'v1/loader/loader.go': 'package loader\n',
    'v1/tester/runner.go': 'package tester\n',
    'v1/ast/compile.go': 'package ast\n',
    'v1/plugins/discovery/discovery.go': 'package discovery\n',
    'cmd/deps.go': 'package cmd\n',
    'cmd/check.go': 'package cmd\n',
    'cmd/refactor.go': 'package cmd\n',
  };
  const { cwd } = makeGitRepo(t, opaFiles);
  const tracker = createSiblingSearchTracker();

  // 3 early 1-edit exploratory clusters (T5, T8, T12) that previously crowded out `.slice(0, 3)` at T119!
  tracker.observeSearch({
    cwd,
    turn: 5,
    toolName: 'grep',
    outputText: 'v1/bundle/bundle.go:133: type Bundle\nbundle/bundle.go:57: type Bundle\n',
  });
  tracker.observeSearch({
    cwd,
    turn: 8,
    toolName: 'grep',
    outputText: 'v1/bundle/store.go:44: Activate\nv1/bundle/file.go:203: Activate\n',
  });
  tracker.observeSearch({
    cwd,
    turn: 12,
    toolName: 'grep',
    outputText: 'v1/bundle/store.go:351: Bundle\nv1/rego/rego.go:1914: Bundle\nv1/plugins/bundle/plugin.go:665: Bundle\n',
  });

  // Exact OPA T73 10-file `ParsedModules` search cluster:
  tracker.observeSearch({
    cwd,
    turn: 73,
    toolName: 'bash',
    command: 'grep -rn "ParsedModules" . --include="*.go"',
    outputText: [
      './v1/bundle/store.go:1019:\t\t\tmaps.Copy(modules, b.ParsedModules(bundleName))',
      './v1/bundle/bundle.go:1201:// ParsedModules returns a map',
      './v1/repl/repl.go:1260:\t\t\tmaps.Copy(modules, b.ParsedModules(bundleName))',
      './v1/loader/loader.go:40:func (l *Result) ParsedModules()',
      './v1/tester/runner.go:502:\t\t\tmaps.Copy(r.modules, b.ParsedModules(path))',
      './v1/ast/compile.go:504:func (c *Compiler) ParsedModules()',
      './v1/plugins/discovery/discovery.go:551:\tmodules := b.ParsedModules("discovery")',
      './cmd/deps.go:145:\t\t\tmaps.Copy(modules, b.ParsedModules(path))',
      './cmd/check.go:103:\t\tmodules = maps.Clone(b.ParsedModules(""))',
      './cmd/refactor.go:133:\t\tModules: result.ParsedModules(),',
    ].join('\n'),
  });

  // T74: DeepSeek reads all 6 unedited files in the T73 cluster (including `cmd/deps.go` lines 110..170)
  for (const [p, ln] of [
    ['v1/loader/loader.go', 40],
    ['v1/ast/compile.go', 504],
    ['v1/plugins/discovery/discovery.go', 551],
    ['cmd/deps.go', 145],
    ['cmd/check.go', 103],
    ['cmd/refactor.go', 133],
  ]) {
    tracker.observeRead({ cwd, turn: 74, path: p, startLine: Math.max(1, ln - 30), endLine: ln + 30 });
  }

  // T79: DeepSeek edits 4 of the 10 files (`store.go`, `bundle.go`, `repl.go`, `tester/runner.go`), leaving `cmd/deps.go` unedited!
  for (const edited of ['v1/bundle/store.go', 'v1/bundle/bundle.go', 'v1/repl/repl.go', 'v1/tester/runner.go']) {
    tracker.observeEdit({ cwd, turn: 79, path: edited });
  }

  const snap = tracker.evaluate({ cwd });
  assert.ok(snap.unresolvedClusters.length >= 1);
  // T73 (4 edited files) must rank #1 ahead of all 1-edit early exploratory clusters!
  assert.equal(snap.unresolvedClusters[0].editedFiles.length, 4);
  assert.ok(
    snap.unresolvedClusters[0].unaddressedSiblings.some((s) => s.path === 'cmd/deps.go' && s.firstLine === 145),
    'expected cmd/deps.go:145 to remain actionable in 4-edited-file cluster despite T74 read',
  );

  const holdMsg = tracker.peekFinishHold(snap);
  assert.match(holdMsg, /cmd\/deps\.go:145/);
  const reviewBlock = formatSiblingSearchAuditBlock(snap);
  assert.match(reviewBlock, /cmd\/deps\.go:145/);
});
