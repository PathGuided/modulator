// Offline verification for Study 17. Defect workspaces have two independent
// failures at baseline: a visible null-input test and a hidden parity assertion.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import { detectEvaluatorAndRegistrationParity } from './prototype/evaluator-parity-audit.mjs';
import { REPO_FIXTURES_16, TASKS_16 } from './tasks.mjs';

const execFileAsync = promisify(execFile);
const here = fileURLToPath(new URL('.', import.meta.url));
const startMs = Date.now();

// 1. QuickJS purity & zero hardcoded framework/benchmark names
const protoSrc = readFileSync(join(here, 'prototype/evaluator-parity-audit.mjs'), 'utf8');
for (const forbidden of [
  'spawnSync',
  'node:v8',
  'module.register',
  'NODE_V8_COVERAGE',
  'ConstructorReference',
  'CONFIGURATION_CLASS_ATTRIBUTE',
  'SpelNodeImpl',
  'FlushError',
  'WouldTerminate',
  'make_view_atomic',
  'Acc["length"]',
  'TS96006',
  'ParsedModules',
  'springframework',
]) {
  assert.ok(!protoSrc.includes(forbidden), `Prototype must not hardcode forbidden token: ${forbidden}`);
}

// 2. Multi-file repository fixtures
let tp = 0;
let fp = 0;
let tn = 0;
let fn = 0;
const fxRows = [];

for (const fx of REPO_FIXTURES_16) {
  const dir = mkdtempSync(join(tmpdir(), 'ws-fx16-'));
  try {
    for (const [rel, content] of Object.entries(fx.repoFiles)) {
      const full = join(dir, rel);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, content, 'utf8');
    }
    const res = detectEvaluatorAndRegistrationParity({
      cwd: dir,
      prodFiles: fx.prodFiles,
      testFiles: fx.testFiles,
    });
    if (fx.expected && res.triggered) tp += 1;
    else if (!fx.expected && res.triggered) fp += 1;
    else if (!fx.expected && !res.triggered) tn += 1;
    else fn += 1;

    assert.equal(res.triggered, fx.expected, `Repo fixture ${fx.id} expected=${fx.expected}, got=${res.triggered} (${res.mechanisms.join(',')})`);
    if (fx.expectedMech) {
      assert.ok(res.mechanisms.includes(fx.expectedMech), `Fixture ${fx.id} expected ${fx.expectedMech}, got ${res.mechanisms.join(',')}`);
    }
    fxRows.push(`${fx.id} (${fx.lang}): exp=${fx.expected} got=${res.triggered} [${res.mechanisms.join(',') || 'clean'}]`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const precision = tp + fp > 0 ? tp / (tp + fp) : 1;
assert.ok(precision >= 0.9, `Precision must be >= 90%, got ${(precision * 100).toFixed(1)}%`);

// 3. Executable workspaces pre-check (parallelized for < 5s gate)
function materializeF0(task) {
  const dir = materializeGitWorkspace(task.baseFiles, 'ws-');
  assert.ok(!/(ep-0|arm|fail|clean|bug|trap)/i.test(dir), `Neutral workspace path violated: ${dir}`);
  for (const [rel, content] of Object.entries(task.f0Files)) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, 'utf8');
  }
  return dir;
}

const baselineFailures = {
  'ep-01': ['handles null root safely', 'must deny in ArrayAllocNode.dimExprs'],
  'ep-02': ['test_none_node_allowed', 'missed blocked call in ComprehensionNode.guard_expr'],
  'ep-03': ['test_none_aliases_noop', 'order2 lost declaration order'],
  'ep-04': ['skips null bean definition safely', 'annotated audit mode must emit 1 audit event'],
  'ep-05': ['test_none_spec_skipped', 'annotated_service must be monitored'],
  'ep-06': ['test_empty_key_raises_key_error', 'secondary alias must ALSO hide real name'],
};

async function checkBaseline(task, dir) {
  const [command, args] = task.testCmd;
  const options = { cwd: dir, timeout: 15_000 };
  const expected = baselineFailures[task.id];
  assert.equal(Boolean(expected), task.expectedTriggered, task.id);
  const visible = execFileAsync(command, args, options);
  if (expected) {
    await assert.rejects(visible, (err) => {
      const output = err.stdout + err.stderr;
      return err.code === 1 && output.includes(expected[0]) && /(?:TypeError|AttributeError):.*(?:null|None)/.test(output);
    }, task.id + ' public null-input failure');
  } else {
    await visible;
  }

  // Install the oracle after the public suite so discovery cannot run it.
  const python = task.lang === 'python';
  const name = python ? '__oracle_16.py' : '__oracle_16.mjs';
  writeFileSync(join(dir, name), python ? task.oraclePy : task.oracleCheck);
  const hidden = execFileAsync(command, [name], options);
  if (expected) {
    const assertion = python ? 'AssertionError: ' : 'AssertionError [ERR_ASSERTION]: ';
    await assert.rejects(hidden, (err) => {
      return err.code === 1 && err.stderr.includes(assertion + expected[1]);
    }, task.id + ' hidden parity failure');
  } else {
    await hidden;
  }
}

await Promise.all(
  TASKS_16.map(async (task) => {
    const dir = materializeF0(task);
    try {
      const { stdout: diff } = await execFileAsync('git', ['diff', 'HEAD'], { cwd: dir, encoding: 'utf8' });
      const det = detectEvaluatorAndRegistrationParity({ cwd: dir, patchText: diff });
      assert.equal(det.triggered, task.expectedTriggered, `Task ${task.id} expected triggered=${task.expectedTriggered}, got=${det.triggered} (${det.mechanisms.join(',')})`);
      if (task.expectedTriggered) assert.ok(det.mechanisms.includes(task.kind), task.id + ' expected ' + task.kind);
      await checkBaseline(task, dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }),
);

// 4. Dynamic replay of all real 005 + 006 patches (precondition check without mounted target repo)
const archiveRoot = process.env.MODULATOR_RUN_ARCHIVE_DIR || join(homedir(), 'tmp-analysis');
const dirs = (p) => (existsSync(p) ? readdirSync(p).filter((f) => statSync(join(p, f)).isDirectory()) : []);
const SIX_OF_SIX_CONTROLS = new Set([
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
          const resPath = join(inner, 'result.json');
          if (!existsSync(f0Path) || !existsSync(resPath)) continue;

          const gradeJson = JSON.parse(readFileSync(resPath, 'utf8'));
          const gradeStr = gradeJson.grade ? `${gradeJson.grade.passed}/${gradeJson.grade.total}` : 'ungraded';
          const f0Det = detectEvaluatorAndRegistrationParity({ cwd: null, patchText: readFileSync(f0Path, 'utf8') });
          const hits = [];
          if (f0Det.preconditions.visitorWalk) hits.push('walker_precond');
          if (f0Det.preconditions.coarseAttrPresence) hits.push('attr_presence_precond');
          if (f0Det.mechanisms.length > 0) hits.push(...f0Det.mechanisms);

          if (tag === '006' && task === 'java-spring-bean-graph-governance-explain') {
            if (f0Det.preconditions.visitorWalk && f0Det.preconditions.coarseAttrPresence) rTp += 1;
            else rFn += 1;
            assert.ok(f0Det.preconditions.visitorWalk && f0Det.preconditions.coarseAttrPresence, `Spring 006 F0 must hit both preconditions, got ${hits.join(',')}`);
          } else if (tag === '006' && task === 'py-conan-local-names' && arm === 'p2-default-pack-second') {
            const both = ['map_delete_reinsert_order_loss', 'secondary_alias_exclusivity_gap']
              .every((mechanism) => f0Det.mechanisms.includes(mechanism));
            if (both) rTp += 1;
            else rFn += 1;
            assert.ok(both, `Conan 2 F0 must trigger order loss and alias exclusivity, got ${hits.join(',')}`);
          } else if (tag === '006' && SIX_OF_SIX_CONTROLS.has(task)) {
            if (hits.length > 0) rFp += 1;
            else rTn += 1;
            assert.equal(hits.length, 0, `Unexpected precondition/trigger FP on 6/6 control ${task}: ${hits.join(',')}`);
          }

          replayRows.push(`${tag} | ${model} | ${task} (${arm}) [${gradeStr}] -> ${hits.join('+') || 'clean'}`);
        }
      }
    }
  }
}

console.log(`Study 17 Multi-File Repo Matrix (${REPO_FIXTURES_16.length} fixtures): TP=${tp} FP=${fp} TN=${tn} FN=${fn} (precision=${(precision * 100).toFixed(1)}%)`);
for (const r of fxRows) console.log(`  - ${r}`);
console.log(`Study 17 Executable Workspaces (8 repos: Node/Python): 6/6 defects (Mech A+B+C) flagged live in cwd & oracle-failing, 2/2 clean controls silent & oracle-passing.`);
if (foundArchive) {
  console.log(`Study 17 Real 005+006/007 Patch Replay (${replayRows.length} graded runs; Spring+Conan2 + 6/6 controls: TP=${rTp} FP=${rFp} TN=${rTn} FN=${rFn}):`);
  for (const r of replayRows) console.log(`  - ${r}`);
} else {
  console.log('Study 17 Real 005+006/007 Patch Replay: archive not present locally (skipped gracefully).');
}
console.log(`Study 17 check.mjs OK in ${Date.now() - startMs}ms.`);
