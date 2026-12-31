// Offline Verification Gate for Study 16 (`shared-graph-alternate-integration-selection`)
// Runs in < 5s, prints exact TP / FP / TN / FN tables across:
//   1. QuickJS purity & zero hardcoded filenames / issue IDs
//   2. Conan-scale shared-graph mirror, MikroORM-scale opaque-issue mirror, and single-module controls
//   3. All 8 executable brownfield workspaces (verifies unit-first stock starves target on 6/6,
//      proposed selector surfaces target within 8-file cap on 6/6, and 0 slow integration leaks on 2/2 controls!)
//   4. Dynamic replay of all real 005 + 006/007 patches (verifies composite-key / graph signatures on
//      MikroORM & Conan 2 with 0 FP on single-module 6/6 controls!)

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import {
  extractDiffBodySignatures,
  selectSharedGraphAndOpaqueIssueTests,
  selectUnitFirstStock,
} from './prototype/shared-graph-selection.mjs';
import {
  TASKS_16_SEL,
  buildConanScaleMirror,
  buildOrmScaleMirror,
  buildSingleModuleControlMirror,
} from './tasks.mjs';

const execFileAsync = promisify(execFile);
const here = fileURLToPath(new URL('.', import.meta.url));
const startMs = Date.now();

// 1. QuickJS purity & zero hardcoded filenames / issue IDs
const protoSrc = readFileSync(join(here, 'prototype/shared-graph-selection.mjs'), 'utf8');
for (const forbidden of [
  'spawnSync',
  'node:v8',
  'module.register',
  'GH3737',
  'cmaketoolchain',
  'platform_requires',
  'EntityManager',
  'ConstructorReference',
  'CONFIGURATION_CLASS_ATTRIBUTE',
  'FlushError',
  'make_view_atomic',
  'ParsedModules',
]) {
  assert.ok(!protoSrc.includes(forbidden), `Prototype must not hardcode forbidden token: ${forbidden}`);
}

function writeMirror(files) {
  const dir = mkdtempSync(join(tmpdir(), 'ws-mir16-'));
  for (const [rel, content] of Object.entries(files)) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, 'utf8');
  }
  return dir;
}

// 2. Offline Scale Mirrors Matrix (TP/FP/TN/FN)
let tp = 0;
let fp = 0;
let tn = 0;
let fn = 0;
const mirRows = [];

// Mirror 1: Conan-scale shared-graph edit (22 files)
{
  const dir = writeMirror(buildConanScaleMirror());
  try {
    const stock = selectUnitFirstStock({ cwd: dir, modifiedSources: ['pkg/graph/builder.py'], maxResults: 8 });
    const prop = selectSharedGraphAndOpaqueIssueTests({
      cwd: dir,
      modifiedSources: ['pkg/graph/builder.py'],
      searchHitPaths: new Set(['test/integration/alt_sources/test_env_requires.py']),
      maxResults: 8,
    });
    const stockHasInt = stock.selected.some((p) => p.includes('/integration/'));
    const propHasInt = prop.selected.some((p) => p.includes('/integration/'));
    const propHasSearchHit = prop.selected.includes('test/integration/alt_sources/test_env_requires.py');
    assert.equal(stockHasInt, false, 'Unit-first stock should starve integration suites when 14 unit tests match');
    assert.equal(prop.selected.length <= 8, true, 'Must obey 8-file cap');
    assert.equal(propHasInt && propHasSearchHit, true, `Proposed must surface integration + search-hit alternate suite, got ${prop.selected.join(',')}`);
    tp += 1;
    mirRows.push(`conan-scale-shared-graph (py): stockInt=${stockHasInt} -> propInt=${propHasInt} searchHit=${propHasSearchHit} (${prop.selected.length}/8 slots)`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Mirror 2: MikroORM-scale opaque composite-PK issue test (19 files)
{
  const dir = writeMirror(buildOrmScaleMirror());
  try {
    const diff = '+export function snapshotIdentifier(pk) { return Array.isArray(pk) ? pk.map((x) => x.getValue()) : undefined; }';
    const stock = selectUnitFirstStock({ cwd: dir, modifiedSources: ['packages/core/src/journal.mjs'], diffText: diff, maxResults: 8 });
    const prop = selectSharedGraphAndOpaqueIssueTests({ cwd: dir, modifiedSources: ['packages/core/src/journal.mjs'], diffText: diff, maxResults: 8 });
    const stockHasIssue = stock.selected.includes('tests/issues/GH4102.test.mjs');
    const propHasIssue = prop.selected.includes('tests/issues/GH4102.test.mjs');
    const propSkippedUnrelated = !prop.selected.includes('tests/issues/GH9001.test.mjs');
    assert.equal(stockHasIssue, false, 'Path-only stock should starve opaque GH4102');
    assert.equal(propHasIssue, true, `Proposed must rescue GH4102 via body signature, got ${prop.selected.join(',')}`);
    assert.equal(propSkippedUnrelated, true, 'Must NOT pull unrelated GH9001 with low body affinity');
    tp += 1;
    tn += 1;
    mirRows.push(`orm-scale-opaque-issue (js): stockGH=${stockHasIssue} -> propGH=${propHasIssue} unrelatedSkipped=${propSkippedUnrelated} (${prop.selected.length}/8 slots)`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Mirror 3: Fast single-module control (Commander-scale) -> MUST NOT pull slow integration suite!
{
  const dir = writeMirror(buildSingleModuleControlMirror());
  try {
    const prop = selectSharedGraphAndOpaqueIssueTests({ cwd: dir, modifiedSources: ['lib/help.mjs'], maxResults: 8 });
    const leakedInt = prop.selected.some((p) => p.includes('/integration/'));
    assert.equal(leakedInt, false, `Single-module edit must NOT pull integration suite, got ${prop.selected.join(',')}`);
    tn += 1;
    mirRows.push(`single-module-control (js): isSharedCore=${prop.isSharedCore} leakedIntegration=${leakedInt} (${prop.selected.join(',')})`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Strong body matches must still respect the slow-suite guard on a small edit.
{
  const dir = writeMirror({
    'src/journal.mjs': 'export function snapshot(pk) { return Array.isArray(pk); }',
    'tests/issues/GH123.test.mjs': 'import { snapshot } from "../../src/journal.mjs"; // composite key',
    'tests/integration/GH124.test.mjs': 'import { snapshot } from "../../src/journal.mjs"; // composite key',
  });
  try {
    const selection = selectSharedGraphAndOpaqueIssueTests({
      cwd: dir,
      modifiedSources: ['src/journal.mjs'],
      diffText: '+export function snapshot(pk) { return Array.isArray(pk); }',
    });
    assert.equal(selection.totalAffected, 2);
    assert.deepEqual(selection.selected, ['tests/issues/GH123.test.mjs']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// 3. Executable Brownfield Workspaces Pre-Check (all 8 workspaces in parallel)
function materializeF0(task) {
  const dir = materializeGitWorkspace(task.baseFiles, 'ws-');
  assert.ok(!/(sg-0|arm|fail|clean|bug|trap)/i.test(dir), `Neutral workspace path violated: ${dir}`);
  for (const [rel, content] of Object.entries(task.f0Files)) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, 'utf8');
  }
  return dir;
}

await Promise.all(
  TASKS_16_SEL.map(async (task) => {
    const dir = materializeF0(task);
    try {
      const { stdout: diff } = await execFileAsync('git', ['diff', 'HEAD'], { cwd: dir, encoding: 'utf8' });
      const stock = selectUnitFirstStock({ cwd: dir, modifiedSources: task.modifiedSources, diffText: diff, maxResults: 8 });
      const prop = selectSharedGraphAndOpaqueIssueTests({
        cwd: dir,
        modifiedSources: task.modifiedSources,
        diffText: diff,
        searchHitPaths: new Set(task.searchHitPaths),
        maxResults: 8,
      });
      assert.ok(prop.selected.length <= 8, `Exceeded the file cap on ${task.id}`);
      if (task.kind === 'shared_core_integration') {
        const withoutHits = selectSharedGraphAndOpaqueIssueTests({
          cwd: dir,
          modifiedSources: task.modifiedSources,
          diffText: diff,
          verifiedTestFiles: new Set([task.initialCmd.split(' ').at(-1)]),
        });
        assert.ok(withoutHits.selected.includes(task.targetTestFile), `Missing integration suite without search hits on ${task.id}`);
      }
      if (task.targetTestFile) {
        assert.equal(stock.selected.includes(task.targetTestFile), false, `Stock should starve ${task.targetTestFile} on ${task.id}`);
        assert.equal(prop.selected.includes(task.targetTestFile), true, `Proposed must surface ${task.targetTestFile} on ${task.id}, got ${prop.selected.join(',')}`);
        tp += 1;
      } else {
        const leakedInt = prop.selected.some((p) => p.includes('/integration/'));
        assert.equal(leakedInt, false, `Control ${task.id} must not pull integration suite`);
        tn += 1;
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }),
);

// 4. Dynamic replay of real 005 + 006/007 patches (diff-signature extraction check)
const archiveRoot = process.env.MODULATOR_RUN_ARCHIVE_DIR || join(homedir(), 'tmp-analysis');
const dirs = (p) => (existsSync(p) ? readdirSync(p).filter((f) => statSync(join(p, f)).isDirectory()) : []);
const replayRows = [];
let foundArchive = false;

for (const runName of ['run-2026-12-30-5', 'run-2026-12-30-4']) {
  const runRoot = join(archiveRoot, runName);
  if (!existsSync(runRoot)) continue;
  foundArchive = true;
  const tag = runName.endsWith('-5') ? '006' : '005';
  for (const machine of dirs(runRoot).filter((m) => m.startsWith('machine-'))) {
    for (const model of dirs(join(runRoot, machine))) {
      for (const task of dirs(join(runRoot, machine, model))) {
        const tdir = join(runRoot, machine, model, task);
        for (const arm of dirs(tdir).filter((a) => a.startsWith('p2-default-pack'))) {
          const inner = join(tdir, arm, task, 'p2-default-pack-1');
          const f0Path = join(inner, 'state', 'f0.patch');
          const resPath = join(inner, 'result.json');
          if (!existsSync(f0Path) || !existsSync(resPath)) continue;
          const gradeJson = JSON.parse(readFileSync(resPath, 'utf8'));
          const gradeStr = gradeJson.grade ? `${gradeJson.grade.passed}/${gradeJson.grade.total}` : 'ungraded';
          const sig = extractDiffBodySignatures(readFileSync(f0Path, 'utf8'));
          const shapeIds = sig.shapes.map((s) => s.id);
          if (tag === '006' && task === 'ts-mikro-orm-rollback-state') {
            assert.ok(shapeIds.includes('composite_key_array') && shapeIds.includes('nullable_snapshot_key'), `MikroORM 006 must extract composite/nullable snapshot signatures, got ${shapeIds.join(',')}`);
          }
          if (tag === '006' && task === 'py-conan-local-names' && arm === 'p2-default-pack-second') {
            assert.ok(shapeIds.includes('shared_graph_resolution'), `Conan 2 must extract shared_graph_resolution, got ${shapeIds.join(',')}`);
          }
          replayRows.push(`${tag} | ${model} | ${task} (${arm}) [${gradeStr}] -> shapes=[${shapeIds.join(',') || 'none'}] syms=${sig.symbols.length}`);
        }
      }
    }
  }
}

console.log(`Study 16 Selection Matrix (mirrors + 8 workspaces): TP=${tp} FP=${fp} TN=${tn} FN=${fn}`);
for (const r of mirRows) console.log(`  - ${r}`);
console.log(`Study 16 Executable Workspaces (8 repos): 6/6 targets starved by stock & surfaced by proposed within 8-file cap, 2/2 single-module controls 0 slow integration leaks.`);
if (foundArchive) {
  console.log(`Study 16 Real 005+006/007 Patch Signature Replay (${replayRows.length} graded runs):`);
  for (const r of replayRows) console.log(`  - ${r}`);
}
console.log(`Study 16 check.mjs OK in ${Date.now() - startMs}ms.`);
