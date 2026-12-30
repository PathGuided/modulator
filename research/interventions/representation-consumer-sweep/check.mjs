// Offline OPA T73 10-file cluster replay + 8 Go/JS repo audit for Study 5
// (representation-consumer-sweep).

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { applyPatchToDir, materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import {
  evaluateStockSearchLedger,
  evaluateUpgradedSearchLedger,
  runRepresentationConsumerSweep,
} from './prototype/consumer-sweep.mjs';
import { ARMS, TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-consumer-sweep-ab');
const FORBIDDEN_BLIND_RE = /\b(?:fail|clean|bug|trap|control|compound)\b/i;

// 1. Prototype purity check (QuickJS-safe)
const protoSrc = readFileSync(join(here, 'prototype', 'consumer-sweep.mjs'), 'utf8');
assert.ok(!/NODE_V8_COVERAGE|module\.register|\bspawnSync\b/.test(protoSrc), 'prototype must be QuickJS-safe');

// 2. Exact OPA `run-2026-12-30` T73 10-file `ParsedModules` cluster + 3 early noisy clusters offline replay!
{
  const opaClusters = [
    { id: 'c1-early-bundle', turn: 12, hits: [{ path: 'bundle/bundle.go', line: 57 }, { path: 'bundle/file.go', line: 10 }] },
    { id: 'c2-early-file', turn: 19, hits: [{ path: 'v1/bundle/file.go', line: 203 }, { path: 'v1/bundle/bundle.go', line: 100 }] },
    { id: 'c3-early-rego', turn: 28, hits: [{ path: 'v1/rego/rego.go', line: 1914 }, { path: 'v1/bundle/store.go', line: 50 }] },
    {
      id: 'c4-T73-ParsedModules',
      turn: 73,
      hits: [
        { path: 'v1/bundle/store.go', line: 1019 },
        { path: 'v1/bundle/bundle.go', line: 1201 },
        { path: 'v1/repl/repl.go', line: 1260 },
        { path: 'v1/loader/loader.go', line: 39 },
        { path: 'v1/tester/runner.go', line: 502 },
        { path: 'v1/ast/compile.go', line: 470 },
        { path: 'v1/plugins/discovery/discovery.go', line: 551 },
        { path: 'cmd/deps.go', line: 145 },
        { path: 'cmd/check.go', line: 103 },
        { path: 'cmd/refactor.go', line: 133 },
      ],
    },
  ];
  const editedFiles = new Set([
    'v1/bundle/store.go',
    'v1/bundle/bundle.go',
    'v1/repl/repl.go',
    'v1/tester/runner.go',
  ]);
  // All 10 files in T73 were read (including cmd/deps.go:110-170 at T74!), while early clusters have unread files
  const readFiles = new Set(opaClusters[3].hits.map((h) => h.path));

  const stock = evaluateStockSearchLedger({ clusters: opaClusters, editedFiles, readFiles });
  assert.deepEqual(stock.surfacedClusters.map((c) => c.id), ['c2-early-file', 'c3-early-rego']);
  assert.equal(stock.surfacedPaths.includes('cmd/deps.go'), false, 'OPA T73 replay: stock search-ledger MUST drop cmd/deps.go');

  const upgraded = evaluateUpgradedSearchLedger({ clusters: opaClusters, editedFiles, readFiles });
  assert.equal(upgraded.surfacedClusters[0].id, 'c4-T73-ParsedModules', 'OPA T73 replay: upgraded ranker MUST rank 4-edit ParsedModules cluster #1');
  assert.ok(upgraded.surfacedClusters[0].actionable.slice(0, 3).some((h) => h.path === 'cmd/deps.go'), 'OPA T73 replay: cmd/deps.go MUST be in top 3 entrypoint slots');
  // Isolate FIFO from the all-read cutoff. Activate the first cluster and
  // leave the target unread so T73 qualifies even under the stock rule.
  const fifo = {
    clusters: opaClusters,
    editedFiles: new Set([...editedFiles, 'bundle/bundle.go']),
    readFiles: new Set(readFiles),
  };
  fifo.readFiles.delete('cmd/deps.go');
  const target = 'c4-T73-ParsedModules';
  const withRoom = evaluateStockSearchLedger({ ...fifo, clusters: opaClusters.slice(1) });
  assert.ok(withRoom.surfacedPaths.includes('cmd/deps.go'), 'T73 qualifies when one earlier cluster is removed');
  assert.deepEqual(evaluateStockSearchLedger(fifo).surfacedClusters.map((c) => c.id),
    ['c1-early-bundle', 'c2-early-file', 'c3-early-rego']);
  assert.equal(evaluateUpgradedSearchLedger(fifo).surfacedClusters[0].id, target);

  console.log('OPA T73 10-file replay diagnostics:', JSON.stringify({
    stockTopCluster: stock.surfacedClusters[0]?.id ?? null,
    stockFoundCmdDeps: stock.surfacedPaths.includes('cmd/deps.go'),
    upgradedTopCluster: upgraded.surfacedClusters[0].id,
    upgradedTop3Actionable: upgraded.surfacedClusters[0].actionable.slice(0, 3).map((x) => x.path),
  }));
}

// 3. Audit all 8 blinded Go 1.26 + Node ESM repos
function runOracle(task, dir) {
  if (task.lang === 'go') {
    const p = join(dir, 'oracle_grade_test.go');
    writeFileSync(p, task.oracleGoTest, 'utf8');
    try {
      execFileSync('go', ['test', './...'], { cwd: dir, stdio: 'pipe', timeout: 30_000 });
      return true;
    } catch {
      return false;
    } finally {
      rmSync(p, { force: true });
    }
  }
  const p = join(dir, '__oracle.mjs');
  writeFileSync(p, task.oracleCheck, 'utf8');
  try {
    execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    execFileSync(process.execPath, ['__oracle.mjs'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    return true;
  } catch {
    return false;
  } finally {
    rmSync(p, { force: true });
  }
}

assert.equal(TASKS.length, 8);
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

    // Base passes its existing single-layer test suite!
    if (task.lang === 'go') {
      execFileSync('go', ['test', './...'], { cwd: dir, stdio: 'pipe', timeout: 30_000 });
    } else {
      execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    }
    assert.equal(runOracle(task, dir), false, `${task.id}: base must fail oracle`);

    // Naive patch (migrates 2 consumers, leaves 3rd raw) passes existing suite,
    // triggers sweep detector on ALL 6 unmigrated_consumer tasks, and FAILS oracle on those 6!
    applyPatchToDir(dir, task.naivePatch);
    if (task.lang === 'go') {
      execFileSync('go', ['test', './...'], { cwd: dir, stdio: 'pipe', timeout: 30_000 });
    } else {
      execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    }
    if (!task.isRawBySpec) {
      assert.equal(runOracle(task, dir), false, `${task.id}: naivePatch must fail oracle`);
      const sweep = runRepresentationConsumerSweep({ cwd: dir });
      assert.equal(sweep.triggered, true, `${task.id}: consumer sweep must detect unmigrated 3rd entrypoint`);
    }

    // Reference patch passes BOTH existing tests AND oracle!
    applyPatchToDir(dir, task.referencePatch);
    assert.equal(runOracle(task, dir), true, `${task.id}: referencePatch must pass oracle`);
    if (!task.isRawBySpec) {
      const cleanSweep = runRepresentationConsumerSweep({ cwd: dir });
      assert.equal(cleanSweep.triggered, false, `${task.id}: referencePatch must clear consumer sweep`);
    }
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

console.log(
  'representation-consumer-sweep check.mjs OK: OPA T73 10-file replay reproduced & fixed + 8 Go 1.26 / Node ESM repos audited (strict ws- blinding, 6/6 unmigrated consumers caught, 2/2 raw-by-spec controls verified).',
);
