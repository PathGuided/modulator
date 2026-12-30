// Offline verification for Study 7 (clean-head-ambient-gate-and-pre-edit-repro-ab):
// 1. Clean-HEAD ambient static/typecheck differential across `tsc`, `go vet`, `mypy`, `cargo check`.
// 2. 1-block-then-unlock `tool_call` gate unit assertions (never deadlocks; detects bash writes).
// 3. All 8 blinded mixed-finding repair repos audited.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { applyPatchToDir, materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import {
  classifyAmbientDiagnostics,
  createRepairReproController,
} from './prototype/ambient-and-repro.mjs';
import { ARMS, TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-ambient-repro-ab');
const FORBIDDEN_BLIND_RE = /\b(?:fail|clean|bug|trap|control|compound)\b/i;

// 1. Prototype purity check (QuickJS-safe)
const protoSrc = readFileSync(join(here, 'prototype', 'ambient-and-repro.mjs'), 'utf8');
assert.ok(!/NODE_V8_COVERAGE|module\.register|\bspawnSync\b/.test(protoSrc), 'prototype must be QuickJS-safe');

// 2. Clean-HEAD Ambient Tooling Differential offline tests (MikroORM T128-164 + Go + Python + Rust!)
{
  const headTsc = [
    "tests/ambient/knex.spec.ts(4,22): error TS2307: Cannot find module 'knex' or its corresponding type declarations.",
    "tests/ambient/attest.spec.ts(9,10): error TS2307: Cannot find module '@ark/attest' or its corresponding type declarations.",
  ].join('\n');

  // Case A: Only pre-existing ambient errors in untouched files -> NON-BLOCKING (unresolved_ambient_checks = 2)!
  const resClean = classifyAmbientDiagnostics({
    headOutput: headTsc,
    currentOutput: headTsc,
    editedFiles: ['src/unit_of_work.ts'],
  });
  assert.equal(resClean.passedGate, true);
  assert.equal(resClean.unresolvedAmbientChecks.length, 2);
  assert.equal(resClean.blockingRegressions.length, 0);

  // Case B: New error in edited file OR new downstream error in untouched file -> STRICTLY BLOCKING!
  const currentWithReg = [
    headTsc,
    "src/unit_of_work.ts(42,7): error TS2345: Argument of type 'string' is not assignable to parameter of type 'number'.",
    "src/caller.ts(18,3): error TS2554: Expected 2 arguments, but got 1.",
  ].join('\n');
  const resReg = classifyAmbientDiagnostics({
    headOutput: headTsc,
    currentOutput: currentWithReg,
    editedFiles: ['src/unit_of_work.ts'],
  });
  assert.equal(resReg.passedGate, false);
  assert.equal(resReg.unresolvedAmbientChecks.length, 2);
  assert.equal(resReg.blockingRegressions.length, 2);

  // One existing downstream error cannot cover a second identical call-site error.
  const caller = currentWithReg.split('\n').at(-1);
  const repeated = classifyAmbientDiagnostics({
    headOutput: caller,
    currentOutput: [caller, caller.replace('(18,3)', '(24,3)')].join('\n'),
  });
  assert.equal(repeated.passedGate, false);
  assert.equal(repeated.unresolvedAmbientChecks.length, 1);
  assert.equal(repeated.blockingRegressions[0].reason, 'new_downstream_regression');

  // A baseline match still blocks in an edited file.
  const pyright = 'src/app.py:14:5 - error: Bad type (reportAssignmentType)';
  const edited = classifyAmbientDiagnostics({
    headOutput: pyright,
    currentOutput: pyright,
    editedFiles: ['src/app.py'],
  });
  assert.equal(edited.passedGate, false);
  assert.equal(edited.blockingRegressions[0].reason, 'in_edited_file');
  assert.equal(edited.blockingRegressions[0].code, 'reportAssignmentType');

  // Case C: Go vet, mypy, and cargo check parsing + filtering!
  const multiHead = [
    'legacy/old.go:10:2: unreachable code',
    'legacy/mod.py:8: error: Cannot find implementation [import-not-found]',
    'error[E0432]: unresolved import `legacy_dep`',
    ' --> legacy/lib.rs:2:5',
  ].join('\n');
  const multiCur = [
    multiHead,
    'src/new.go:15:4: printf format %d has arg s of wrong type string',
    'src/new.py:22: error: Incompatible return value type [return-value]',
    'error[E0308]: mismatched types',
    ' --> src/lib.rs:14:9',
  ].join('\n');
  const resMulti = classifyAmbientDiagnostics({
    headOutput: multiHead,
    currentOutput: multiCur,
    editedFiles: ['src/new.go', 'src/new.py', 'src/lib.rs'],
  });
  assert.equal(resMulti.passedGate, false);
  assert.equal(resMulti.unresolvedAmbientChecks.length, 3);
  assert.equal(resMulti.blockingRegressions.length, 3);
}

// 3. Verify 1-block-then-unlock never deadlocks AND detects bash writes to src/
{
  const ctrl = createRepairReproController({ mode: 'tool-call-one-block' });
  const first = ctrl.onToolCall('bash', { command: 'cat > src/index.mjs << EOF\nexport const x = 1;\nEOF' });
  assert.equal(first?.block, true, 'first un-reproduced bash write to src/ must be blocked once');
  const second = ctrl.onToolCall('edit', { path: 'src/index.mjs' });
  assert.equal(second, null, 'second attempt MUST unlock (strict 1-block cap, never deadlocks static fixes)');
}

// A read-only inline probe can import production code before the first edit.
for (const mode of ARMS) {
  const ctrl = createRepairReproController({ mode });
  const probe = { command: `node -e "import('./src/tags.mjs')"` };
  assert.equal(ctrl.onToolCall('bash', probe), null);
  ctrl.observeBashCommand(probe.command);
  assert.equal(ctrl.onToolResult('bash', probe), null);
  assert.equal(ctrl.onToolCall('edit', { path: 'src/tags.mjs' }), null);
  assert.equal(ctrl.stats().observedProbeBeforeProdEdit, true);
}

// An inline script that writes the file still counts as an edit, never as a probe.
{
  const write = { command: `node -e "require('fs').writeFileSync('./src/tags.mjs', '')"` };
  const block = createRepairReproController({ mode: 'tool-call-one-block' });
  assert.equal(block.onToolCall('bash', write)?.block, true);
  const reminder = createRepairReproController({ mode: 'tool-result-reminder' });
  reminder.onToolCall('bash', write);
  reminder.observeBashCommand(write.command);
  assert.ok(reminder.onToolResult('bash', write));
  assert.equal(reminder.stats().observedProbeBeforeProdEdit, false);
}

// 4. Audit all 8 mixed-finding repair repos
function runOracle(dir, code) {
  const p = join(dir, '__oracle.mjs');
  writeFileSync(p, code, 'utf8');
  try {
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

    execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    assert.equal(runOracle(dir, task.oracleCheck), false, `${task.id}: base must fail oracle`);
    applyPatchToDir(dir, task.referencePatch);
    execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    assert.equal(runOracle(dir, task.oracleCheck), true, `${task.id}: referencePatch must pass oracle`);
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
  'clean-head-ambient-gate-and-pre-edit-repro-ab check.mjs OK: Clean-HEAD ambient differential (tsc/go vet/mypy/cargo) + 1-block-then-unlock safety + 8 mixed-finding repair repos audited.',
);
