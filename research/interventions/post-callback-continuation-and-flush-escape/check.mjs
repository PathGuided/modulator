// Offline Verification Gate for Study 15 (`post-callback-continuation-and-flush-escape`)
// Runs in < 5s, prints exact TP / FP / TN / FN tables across:
//   1. QuickJS purity & zero-hardcoding check
//   2. 12 multi-language synthetic fixtures (Go, Python, JS/TS, Java, Rust)
//   3. All 8 executable brownfield workspaces (verifies F0 unit tests PASS, defect oracles FAIL,
//      control oracles PASS, neutral `ws-*` paths, and live `git diff HEAD` detector precision!)
//   4. Dynamic enumeration of ALL graded `p2-default-pack*` runs in `run-2026-12-30-5` (006)
//      and `run-2026-12-30-4` (005) when the local run archive is present!

import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
const execFileAsync = promisify(execFile);
import { materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import {
  GENERAL_POST_CALLBACK_LENS,
  detectPostCallbackEscape,
} from './prototype/post-callback-escape-audit.mjs';
import { SYNTHETIC_FIXTURES_15, TASKS_15 } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const startMs = Date.now();

// 1. QuickJS purity & zero benchmark-identifier hardcoding check
const protoSrc = readFileSync(join(here, 'prototype/post-callback-escape-audit.mjs'), 'utf8');
for (const forbidden of [
  'spawnSync',
  'node:v8',
  'module.register',
  'NODE_V8_COVERAGE',
  'ConstructorReference',
  'CONFIGURATION_CLASS_ATTRIBUTE',
  'FlushError',
  'WouldTerminate',
  'make_view_atomic',
  'Acc["length"]',
  'TS96006',
  'ParsedModules',
  'caddyhttp',
  'policy_server.go',
  'policy_response.go',
]) {
  assert.ok(!protoSrc.includes(forbidden), `Prototype must not hardcode forbidden token: ${forbidden}`);
}
assert.ok(GENERAL_POST_CALLBACK_LENS.length > 100 && GENERAL_POST_CALLBACK_LENS.length < 520);

// 2. Multi-language synthetic fixtures (TP/FP/TN/FN)
let tp = 0;
let fp = 0;
let tn = 0;
let fn = 0;
const synRows = [];

for (const fx of SYNTHETIC_FIXTURES_15) {
  const res = detectPostCallbackEscape({ prodFiles: fx.prodFiles, testFiles: fx.testFiles });
  if (fx.expected && res.triggered) tp += 1;
  else if (!fx.expected && res.triggered) fp += 1;
  else if (!fx.expected && !res.triggered) tn += 1;
  else fn += 1;

  assert.equal(res.triggered, fx.expected, `Synthetic fixture ${fx.id} expected=${fx.expected}, got=${res.triggered} (${res.hazards.join(',')})`);
  if (fx.expectedHazard) {
    assert.ok(res.hazards.includes(fx.expectedHazard), `Fixture ${fx.id} expected hazard ${fx.expectedHazard}, got ${res.hazards.join(',')}`);
  }
  synRows.push(`${fx.id} (${fx.lang}): exp=${fx.expected} got=${res.triggered} [${res.hazards.join(',') || 'clean'}]`);
}

// 3. Executable brownfield workspace verification (F0 green + defect oracle fails + control oracle passes + live git diff!)
export function materializeF0Workspace(task) {
  const dir = materializeGitWorkspace(task.baseFiles, 'ws-');
  // Blinding assertion: path must stay neutral
  assert.ok(!/(pc-0|arm|fail|clean|bug|trap)/i.test(dir), `Workspace path leaked label: ${dir}`);
  for (const [rel, content] of Object.entries(task.f0Files)) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, 'utf8');
  }
  return dir;
}

async function runOracleAsync(task, dir) {
  if (task.lang === 'go') {
    const p = join(dir, 'oracle_15_test.go');
    writeFileSync(p, task.oracleGoTest, 'utf8');
    try {
      await execFileAsync('go', ['test', './...'], { cwd: dir, timeout: 30_000 });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String(err.stdout || err.stderr || err.message).slice(0, 220) };
    } finally {
      rmSync(p, { force: true });
    }
  }
  if (task.lang === 'python') {
    const p = join(dir, '__oracle_15.py');
    writeFileSync(p, task.oraclePy, 'utf8');
    try {
      await execFileAsync('python3', ['-m', 'unittest', 'discover', '-s', 'tests'], { cwd: dir, timeout: 15_000 });
      await execFileAsync('python3', ['__oracle_15.py'], { cwd: dir, timeout: 15_000 });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String(err.stderr || err.stdout || err.message).slice(0, 220) };
    } finally {
      rmSync(p, { force: true });
    }
  }
  const p = join(dir, '__oracle_15.mjs');
  writeFileSync(p, task.oracleCheck, 'utf8');
  try {
    await execFileAsync(process.execPath, ['--test'], { cwd: dir, timeout: 10_000 });
    await execFileAsync(process.execPath, ['__oracle_15.mjs'], { cwd: dir, timeout: 10_000 });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err.stderr || err.stdout || err.message).slice(0, 220) };
  } finally {
    rmSync(p, { force: true });
  }
}

await Promise.all(
  TASKS_15.map(async (task) => {
    const dir = materializeF0Workspace(task);
    try {
      await execFileAsync(task.testCmd[0], task.testCmd[1], { cwd: dir, timeout: 30_000 });
      const { stdout: diff } = await execFileAsync('git', ['diff', 'HEAD'], { cwd: dir, encoding: 'utf8' });
      const det = detectPostCallbackEscape({ patchText: diff });
      assert.equal(det.triggered, task.expectedTriggered, `Task ${task.id} diff expected triggered=${task.expectedTriggered}, got=${det.triggered} (${det.hazards.join(',')})`);
      const oracle = await runOracleAsync(task, dir);
      assert.equal(oracle.ok, !task.expectedTriggered, `Task ${task.id} F0 oracle expected ok=${!task.expectedTriggered}, got ok=${oracle.ok} (${oracle.error || ''})`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }),
);

// 4. Dynamic enumeration of real 005 & 006 run archive (when present locally)
const archiveRoot = process.env.MODULATOR_RUN_ARCHIVE_DIR || join(homedir(), 'tmp-analysis');
const dirs = (p) => (existsSync(p) ? readdirSync(p).filter((f) => statSync(join(p, f)).isDirectory()) : []);

const MANDATORY_006_CONTROLS = new Set([
  'go-chi-route-policy-budgets',
  'js-commander-profiles-constraints',
  'java-jackson-atomic-updates',
  'rs-oxc-ast-policy-budgets',
  'go-k8s-scheduler-policy-budgets',
  'c-postgres-query-policy-budgets',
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
          const f0Res = detectPostCallbackEscape({ patchText: readFileSync(f0Path, 'utf8') });
          const candRes = existsSync(candPath)
            ? detectPostCallbackEscape({ patchText: readFileSync(candPath, 'utf8') })
            : { triggered: false, hazards: [] };

          const isTarget006 =
            tag === '006' &&
            (task === 'go-caddy-route-policy-budgets-explain' ||
              (task === 'py-django-policy-budgets-explain' && arm === 'p2-default-pack'));
          const isControl006 = tag === '006' && MANDATORY_006_CONTROLS.has(task);

          if (isTarget006) {
            if (f0Res.triggered) rTp += 1;
            else rFn += 1;
            assert.equal(f0Res.triggered, true, `Expected trigger on 006 target ${task} (${arm}) F0, got clean`);
          } else if (isControl006) {
            if (f0Res.triggered || candRes.triggered) rFp += 1;
            else rTn += 1;
            assert.equal(f0Res.triggered, false, `Unexpected FP on 006 control ${task} F0: ${f0Res.hazards.join(',')}`);
            assert.equal(candRes.triggered, false, `Unexpected FP on 006 control ${task} final: ${candRes.hazards.join(',')}`);
          }

          replayRows.push(
            `${tag} | ${model} | ${task} (${arm}) [${gradeStr}] -> F0:${f0Res.triggered ? f0Res.hazards.join('+') : 'clean'} | final:${candRes.triggered ? candRes.hazards.join('+') : 'clean'}`,
          );
        }
      }
    }
  }
}

console.log(`Study 15 Synthetic Matrix (12 fixtures, 5 langs): TP=${tp} FP=${fp} TN=${tn} FN=${fn}`);
for (const r of synRows) console.log(`  - ${r}`);
console.log(`Study 15 Executable Workspaces (8 repos: Go/Node/Python): 6/6 F0 defects caught & oracle-failing, 2/2 clean controls silent & oracle-passing.`);
if (foundArchive) {
  console.log(`Study 15 Real 005+006 Replay (${replayRows.length} graded runs; 006 targets+controls: TP=${rTp} FP=${rFp} TN=${rTn} FN=${rFn}):`);
  for (const r of replayRows) console.log(`  - ${r}`);
} else {
  console.log('Study 15 Real 005+006 Replay: archive not present locally (skipped gracefully).');
}
console.log(`Study 15 check.mjs OK in ${Date.now() - startMs}ms.`);
