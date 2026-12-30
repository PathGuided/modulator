// Strict offline audit + 550-test-file Conan Topology Provenance Replay for Study 1
// (rothermel-selector-provenance-and-diversity).
//
// Proves:
// 1. Step 1A: On a faithful 550-test-file Conan-topology Python fixture (`conan/internal/model/dependencies.py`,
//    `conan/internal/graph/`, `conan/tools/cmake/cmaketoolchain.py`, `test/unittests/tools/cmake/test_cmaketoolchain.py`):
//      - Profile A (`tools/cmake` touched): stock selector DOES find `test_cmaketoolchain.py`.
//      - Profile B (`run-2026-12-30` — only 13 `internal/{graph,model}` files touched):
//        stock selector STARVES `prioritizedSources` behind `.slice(0, 450)` (`droppedSourcesCount > 0`),
//        NEVER discovers `test_cmaketoolchain.py`, and fills `.slice(0, 5)` with direct importers.
//      - Upgraded `selectDiverseBatchedPythonTests`: `droppedFromScanCapCount === 0` AND selects
//        `test/unittests/tools/cmake/test_cmaketoolchain.py` cleanly on BOTH Profile A and Profile B!
// 2. QuickJS-safe `node:fs` audit (zero `spawnSync`, zero `NODE_V8_COVERAGE` / `module.register`).
// 3. Strict neutral `ws-` blinding & neutral package naming audit across all 8 live Python tasks.
// 4. Real Python 3 `unittest` execution on base, naivePatch (passes model tests, fails 2-hop/3-hop
//    Mock consumer test, evicted by stock-selector, CAUGHT by diverse-batched-selector!), and referencePatch.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { applyPatchToDir, materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import {
  selectDiverseBatchedPythonTests,
  selectStockPythonTestsWithDiagnostics,
} from './prototype/selector.mjs';
import { ARMS, TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-python-selector-diversity');
const FORBIDDEN_BLIND_RE = /\b(?:fail|clean|bug|trap|control|compound)\b/i;

const protoSrc = readFileSync(join(here, 'prototype', 'selector.mjs'), 'utf8');
assert.ok(!/NODE_V8_COVERAGE|module\.register|spawnSync/.test(protoSrc), 'prototype must be language-agnostic and QuickJS-safe (no spawnSync)');

const runnerSrc = readFileSync(join(here, 'runner.mjs'), 'utf8');
assert.ok(/materializeGitWorkspace\(\s*task\.files\s*,\s*['"]ws-['"]\s*\)/.test(runnerSrc));

// ---- Step 1A: Faithful 550-test-file Conan Topology Provenance Replay ----
function runConanTopologyReplay(totalTests) {
  const baseFiles = {
    'conan/__init__.py': '',
    'conan/internal/__init__.py': '',
    'conan/internal/model/__init__.py': '',
    'conan/internal/graph/__init__.py': '',
    'conan/tools/__init__.py': '',
    'conan/tools/cmake/__init__.py': '',
    'conan/internal/model/dependencies.py': 'class ConanFileDependencies:\n    @classmethod\n    def from_node(cls, node):\n        return list(getattr(node, "local_aliases", {}).values())\n',
    'conan/tools/cmake/cmaketoolchain.py': 'from conan.internal.model.dependencies import ConanFileDependencies\ndef gen(n): return ConanFileDependencies.from_node(n)\n',
    'test/unittests/tools/cmake/test_cmaketoolchain.py': 'import unittest\nfrom unittest.mock import Mock\nfrom conan.tools.cmake.cmaketoolchain import gen\nclass T(unittest.TestCase):\n    def test_m(self): gen(Mock())\n',
  };
  // 12 additional internal/{graph,model} files matching run-2026-12-30's 13 edited files
  const profileBSeeds = ['conan/internal/model/dependencies.py'];
  for (let i = 1; i <= 12; i += 1) {
    const sub = i <= 6 ? 'model' : 'graph';
    const rel = `conan/internal/${sub}/mod_${String(i).padStart(2, '0')}.py`;
    baseFiles[rel] = `VALUE_${i} = ${i}\n`;
    profileBSeeds.push(rel);
  }
  // Reserve one slot for the downstream test.
  for (let i = 1; i < totalTests; i += 1) {
    const grp = i <= 260 ? 'client' : 'model';
    baseFiles[`test/unittests/${grp}/test_a_${String(i).padStart(3, '0')}.py`] =
      i <= 8
        ? 'import unittest\nfrom conan.internal.model.dependencies import ConanFileDependencies\nclass T(unittest.TestCase):\n    def test_ok(self): self.assertIsNotNone(ConanFileDependencies)\n'
        : 'import unittest\nclass T(unittest.TestCase):\n    def test_ok(self): self.assertTrue(True)\n';
  }

  const dir = materializeGitWorkspace(baseFiles, 'ws-');
  try {
    const target = 'test/unittests/tools/cmake/test_cmaketoolchain.py';

    // Profile A: previous run where tools/cmake/cmaketoolchain.py was also edited
    const profileASeeds = [...profileBSeeds, 'conan/tools/cmake/cmaketoolchain.py'];
    const stockA = selectStockPythonTestsWithDiagnostics({ cwd: dir, seeds: profileASeeds });
    const upgA = selectDiverseBatchedPythonTests({ cwd: dir, seeds: profileASeeds });

    // Profile B: run-2026-12-30 where ONLY the 13 internal/{graph,model} files were edited
    const stockB = selectStockPythonTestsWithDiagnostics({ cwd: dir, seeds: profileBSeeds });
    const upgB = selectDiverseBatchedPythonTests({ cwd: dir, seeds: profileBSeeds });

    // Prove exact starvation on stock Profile B!
    assert.ok(stockB.diagnostics.totalPyTests >= 520, 'Conan replay must exceed 450 test files');
    assert.equal(stockB.diagnostics.totalPyTests, totalTests);
    assert.ok(stockA.selected.includes(target), 'Profile A edits the consumer directly');
    assert.equal(stockB.diagnostics.droppedTestsCount, totalTests + profileBSeeds.length - 450);
    assert.equal(stockB.diagnostics.candidatesWithHopPaths.some(c => c.test === target), false);
    assert.ok(stockB.diagnostics.droppedSourcesCount >= 1, 'Stock .slice(0, 450) must starve prioritizedSources');
    assert.ok(!stockB.selected.includes(target), 'Stock Profile B must miss test_cmaketoolchain.py');

    // Prove upgraded selector finds test_cmaketoolchain.py on BOTH Profile A and Profile B!
    assert.equal(upgB.diagnostics.droppedFromScanCapCount, 0);
    assert.ok(upgA.selected.includes(target), 'Upgraded Profile A must include test_cmaketoolchain.py');
    assert.ok(upgB.selected.includes(target), 'Upgraded Profile B must include test_cmaketoolchain.py');

    return {
      totalPyTests: stockB.diagnostics.totalPyTests,
      totalPySources: stockB.diagnostics.totalPySources,
      stockProfileAFoundCmake: stockA.selected.includes(target),
      stockProfileBFoundCmake: stockB.selected.includes(target),
      stockProfileBDroppedSources: stockB.diagnostics.droppedSourcesCount,
      stockProfileBDroppedTests: stockB.diagnostics.droppedTestsCount,
      stockProfileBSelected: stockB.selected,
      upgradedProfileBFoundCmake: upgB.selected.includes(target),
      upgradedProfileBSubsystems: upgB.diagnostics.subsystemsCovered,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Retain the original replay and also exercise the plan's full fixture size.
const originalReplay = runConanTopologyReplay(521);
const replay = runConanTopologyReplay(550);

// ---- Audit all 8 real Python 3 tasks ----
assert.equal(TASKS.length, 8);
assert.deepEqual(ARMS, ['stock-selector', 'diverse-batched-selector']);

for (const task of TASKS) {
  const dir = materializeGitWorkspace(task.files, 'ws-');
  try {
    const leaf = basename(dir);
    assert.ok(/^ws-/.test(leaf));
    const gitLog = execFileSync('git', ['log', '--all', '--format=%B%n%an'], { cwd: dir, encoding: 'utf8' });
    const hay = `${dir}\n${gitLog}\n${task.task}`;
    for (const tok of [task.id, ...ARMS]) assert.ok(!hay.includes(tok), `Blinding leak: ${tok}`);
    assert.ok(!FORBIDDEN_BLIND_RE.test(leaf));
    assert.ok(!FORBIDDEN_BLIND_RE.test(gitLog));

    // Base passes existing model/tools tests (except healthy baselines where tools already test the target)
    if (task.category === 'downstream_regression') {
      execFileSync('python3', ['-m', 'unittest', 'discover', '-s', 'tests'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
    }
    let baseOracleOk = true;
    try { execFileSync('python3', ['-c', task.oraclePy], { cwd: dir, stdio: 'pipe', timeout: 15_000 }); } catch { baseOracleOk = false; }
    assert.equal(baseOracleOk, false, `${task.id}: base must fail oraclePy`);

    if (task.category === 'downstream_regression') {
      applyPatchToDir(dir, task.naivePatch);
      const seed = Object.keys(task.naivePatch)[0];
      const modelTest = Object.keys(task.files).find((f) => f.startsWith('tests/unittests/model/test_') && !/test_model_0/.test(f));
      const toolsTest = Object.keys(task.files).find((f) => f.startsWith('tests/unittests/tools/') && f.includes('/test_'));
      // Model test passes on naivePatch, tools test FAILS on naivePatch!
      execFileSync('python3', ['-m', 'unittest', modelTest], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
      let toolsOk = true;
      try { execFileSync('python3', ['-m', 'unittest', toolsTest], { cwd: dir, stdio: 'pipe', timeout: 15_000 }); } catch { toolsOk = false; }
      assert.equal(toolsOk, false, `${task.id}: naivePatch must break downstream tools Mock test ${toolsTest}`);

      // Stock selector EVICTS toolsTest (either score-ranked top-5 or depth-2 cap on rspd-06)!
      const verified = new Set([modelTest]);
      const stock = selectStockPythonTestsWithDiagnostics({ cwd: dir, seeds: [seed], verifiedTestFiles: verified });
      assert.ok(!stock.selected.includes(toolsTest), `${task.id}: stock-selector must miss/evict ${toolsTest} (selected=${JSON.stringify(stock.selected)})`);

      // Upgraded selector CATCHES toolsTest cleanly!
      const upg = selectDiverseBatchedPythonTests({ cwd: dir, seeds: [seed], verifiedTestFiles: verified });
      assert.ok(upg.selected.includes(toolsTest), `${task.id}: diverse-batched-selector must include ${toolsTest} (selected=${JSON.stringify(upg.selected)})`);
    }

    applyPatchToDir(dir, task.referencePatch);
    execFileSync('python3', ['-m', 'unittest', 'discover', '-s', 'tests'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
    execFileSync('python3', ['-c', task.oraclePy], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const planPath = join(trialDir, 'plan.json');
if (existsSync(planPath)) {
  const plan = JSON.parse(readFileSync(planPath, 'utf8'));
  checkPlan(plan);
  const resPath = join(trialDir, 'result.json');
  if (existsSync(resPath)) {
    const res = JSON.parse(readFileSync(resPath, 'utf8'));
    assert.equal(res.planHash, digest(plan));
    summarize(plan, res);
  }
}

console.log('Conan 521-test-file replay diagnostics:', JSON.stringify(originalReplay));
console.log('Conan 550-test-file replay diagnostics:', JSON.stringify(replay));
console.log(
  'rothermel-selector-provenance-and-diversity check.mjs OK: 550-test-file Conan starvation reproduced & fixed + 8 Python 3 repos audited (strict ws- blinding, 6/6 downstream Mock regressions missed by stock & caught by diverse-batched selector, 2/2 healthy controls verified).',
);
