// Offline Verification Gate for Study 18 (`recursion-cutoff-and-symbolic-stop-audit`)
// Runs in < 5s, prints exact TP / FP / TN / FN tables across:
//   1. QuickJS purity & zero benchmark-identifier hardcoding check
//   2. 12 multi-language synthetic fixtures (TS/JS, Rust, Python, Java, Go)
//   3. All 8 executable brownfield workspaces (F0 tests PASS, defect oracles FAIL, controls PASS, live diff matches!)
//   4. Dynamic replay of ALL graded `005` + `006/007` runs:
//      - MUST catch `Ember TypeScript 006` (`F0` AND `F0 -> final` `80->5000`, `2000->500000` inflation!)
//      - MUST produce `0` FP on `Ember OXC 006` (`4 -> 6/6`), `Chi`, `Kubernetes`, `PostgreSQL`, `Commander`, `Jackson`!

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import { detectRecursionCutoffAndSymbolicStop } from './prototype/recursion-cutoff-audit.mjs';
import { SYNTHETIC_FIXTURES_18, TASKS_18 } from './tasks.mjs';

const execFileAsync = promisify(execFile);
const here = fileURLToPath(new URL('.', import.meta.url));
const startMs = Date.now();

// 1. QuickJS purity & zero hardcoded benchmark tokens
const protoSrc = readFileSync(join(here, 'prototype/recursion-cutoff-audit.mjs'), 'utf8');
for (const forbidden of [
  'spawnSync',
  'node:v8',
  'module.register',
  'Acc["length"]',
  'TS96006',
  'expandTypeNodeDepth',
  'maxTypeInstantiationDepth',
  'ConstructorReference',
  'CONFIGURATION_CLASS_ATTRIBUTE',
  'FlushError',
  'WouldTerminate',
  'make_view_atomic',
  'ParsedModules',
]) {
  assert.ok(!protoSrc.includes(forbidden), `Prototype must not hardcode forbidden token: ${forbidden}`);
}

// 2. 12 multi-language synthetic fixtures (TP/FP/TN/FN)
let tp = 0;
let fp = 0;
let tn = 0;
let fn = 0;
const synRows = [];

for (const fx of SYNTHETIC_FIXTURES_18) {
  const res = detectRecursionCutoffAndSymbolicStop({
    beforeProdFiles: fx.beforeProdFiles || null,
    prodFiles: fx.prodFiles,
    testFiles: fx.testFiles,
  });
  if (fx.expected && res.triggered) tp += 1;
  else if (!fx.expected && res.triggered) fp += 1;
  else if (!fx.expected && !res.triggered) tn += 1;
  else fn += 1;

  assert.equal(res.triggered, fx.expected, `Fixture ${fx.id} expected=${fx.expected}, got=${res.triggered} (${res.triggers.join(',')})`);
  if (fx.expectedTrigger) {
    assert.ok(res.triggers.includes(fx.expectedTrigger), `Fixture ${fx.id} expected ${fx.expectedTrigger}, got ${res.triggers.join(',')}`);
  }
  if (fx.id === 'syn-py-cutoff-inflation') {
    const { inflations } = res.findings.find((f) => f.trigger === fx.expectedTrigger);
    assert.ok(inflations.some((g) => g.guardKey === 'stack' && g.beforeVal === 50 && g.afterVal === 2500),
      'The len(stack) increase must be detected independently of MAX_RECURSION_STEPS');
  }
  synRows.push(`${fx.id} (${fx.lang}): exp=${fx.expected} got=${res.triggered} [${res.triggers.join(',') || 'clean'}]`);
}

// 3. Executable workspace pre-check (parallelized)
function materializeF0(task) {
  const dir = materializeGitWorkspace(task.baseFiles, 'ws-');
  assert.ok(!/(rc-0|arm|fail|clean|bug|trap)/i.test(dir), `Neutral path violated: ${dir}`);
  for (const [rel, content] of Object.entries(task.f0Files)) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, 'utf8');
  }
  return dir;
}

async function verifyWorkspace(task, dir) {
  const python = task.lang === 'python';
  const executable = python ? 'python3' : process.execPath;
  const options = { cwd: dir, timeout: python ? 15_000 : 10_000 };
  const tests = python ? ['-m', 'unittest', 'discover', '-s', 'tests'] : ['--test'];
  await execFileAsync(executable, tests, options);

  const oracle = python ? '__oracle_18.py' : '__oracle_18.mjs';
  writeFileSync(join(dir, oracle), python ? task.oraclePy : task.oracleCheck, 'utf8');
  const runOracle = () => execFileAsync(executable, [oracle], options);
  if (!task.expectedTriggered) {
    await runOracle();
    return;
  }
  await assert.rejects(
    runOracle,
    (err) => err.code === 1 && /AssertionError(?: \[ERR_ASSERTION\])?: shallow .* must emit 0 diagnostics/.test(err.stderr),
    `${task.id} must fail specifically on the shallow diagnostic assertion`,
  );
}

await Promise.all(
  TASKS_18.map(async (task) => {
    const dir = materializeF0(task);
    try {
      const { stdout: diff } = await execFileAsync('git', ['diff', 'HEAD'], { cwd: dir, encoding: 'utf8' });
      const det = detectRecursionCutoffAndSymbolicStop({ patchText: diff });
      assert.equal(det.triggered, task.expectedTriggered, `Task ${task.id} expected triggered=${task.expectedTriggered}, got=${det.triggered}`);
      if (task.expectedTriggered) {
        const path = task.lang === 'python' ? 'tests/test_stop.py' : 'test/stop.test.mjs';
        const control = (task.oraclePy ?? task.oracleCheck).split('\n').map((line) => '+' + line).join('\n');
        const covered = detectRecursionCutoffAndSymbolicStop({
          patchText: `${diff}\ndiff --git a/${path} b/${path}\n${control}\n`,
        });
        assert.equal(covered.triggered, false, `${task.id} should credit the oracle's shallow control`);
      }
      await verifyWorkspace(task, dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }),
);

// 4. Dynamic replay of ALL real 005 + 006/007 graded runs
const archiveRoot = process.env.MODULATOR_RUN_ARCHIVE_DIR || join(homedir(), 'tmp-analysis');
const dirs = (p) => (existsSync(p) ? readdirSync(p).filter((f) => statSync(join(p, f)).isDirectory()) : []);
const MANDATORY_006_CONTROLS = new Set([
  'rs-oxc-ast-policy-budgets',
  'go-chi-route-policy-budgets',
  'go-k8s-scheduler-policy-budgets',
  'c-postgres-query-policy-budgets',
  'js-commander-profiles-constraints',
  'java-jackson-atomic-updates',
]);

const replayRows = [];
let rTp = 0;
let rFp = 0;
let rTn = 0;
let rFn = 0;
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
          const candPath = join(inner, 'candidate.patch');
          const resPath = join(inner, 'result.json');
          if (!existsSync(f0Path) || !existsSync(resPath)) continue;

          const gradeJson = JSON.parse(readFileSync(resPath, 'utf8'));
          const gradeStr = gradeJson.grade ? `${gradeJson.grade.passed}/${gradeJson.grade.total}` : 'ungraded';
          const f0Patch = readFileSync(f0Path, 'utf8');
          const candPatch = existsSync(candPath) ? readFileSync(candPath, 'utf8') : '';

          const f0Res = detectRecursionCutoffAndSymbolicStop({ patchText: f0Patch });
          const deltaRes = candPatch
            ? detectRecursionCutoffAndSymbolicStop({ beforePatchText: f0Patch, afterPatchText: candPatch })
            : { triggered: false, triggers: [] };

          if (tag === '006' && task === 'ts-typescript-compiler-policy-budgets') {
            const okF0 = f0Res.triggers.includes('recursive_budget_missing_shallow_stop_control');
            const okDelta = deltaRes.triggers.includes('repair_threshold_inflation');
            if (okF0 && okDelta) rTp += 1;
            else rFn += 1;
            assert.ok(okF0, `TypeScript 006 F0 must trigger recursive_budget_missing_shallow_stop_control, got ${f0Res.triggers.join(',')}`);
            assert.ok(okDelta, `TypeScript 006 F0->final must trigger repair_threshold_inflation, got ${deltaRes.triggers.join(',')}`);
          } else if (tag === '006' && MANDATORY_006_CONTROLS.has(task)) {
            if (f0Res.triggered || deltaRes.triggered) rFp += 1;
            else rTn += 1;
            assert.equal(f0Res.triggered, false, `Unexpected FP on 006 control ${task} F0: ${f0Res.triggers.join(',')}`);
            assert.equal(deltaRes.triggered, false, `Unexpected FP on 006 control ${task} F0->final: ${deltaRes.triggers.join(',')}`);
          }

          replayRows.push(
            `${tag} | ${model} | ${task} (${arm}) [${gradeStr}] -> F0:${f0Res.triggers.join('+') || 'clean'} | delta:${deltaRes.triggers.join('+') || 'clean'}`,
          );
        }
      }
    }
  }
}

console.log(`Study 18 Synthetic Matrix (12 fixtures, 5 langs): TP=${tp} FP=${fp} TN=${tn} FN=${fn}`);
for (const r of synRows) console.log(`  - ${r}`);
console.log(`Study 18 Executable Workspaces (8 repos: Node/Python): 6/6 broken symbolic-stop tasks flagged & oracle-failing, 2/2 parser-guard controls silent & oracle-passing.`);
if (foundArchive) {
  console.log(`Study 18 Real 005+006/007 Replay (${replayRows.length} graded runs; TypeScript + 6 controls: TP=${rTp} FP=${rFp} TN=${rTn} FN=${rFn}):`);
  for (const r of replayRows) console.log(`  - ${r}`);
} else {
  console.log('Study 18 Real 005+006/007 Replay: archive not present locally (skipped gracefully).');
}
console.log(`Study 18 check.mjs OK in ${Date.now() - startMs}ms.`);
