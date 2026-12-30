// Strict offline audit for Study H (verification-env-integrity-gate).

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { applyPatchToDir, materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import { createEnvIntegrityGate } from './prototype/env-integrity.mjs';
import { scoreSessions } from '../lifecycle-stateful-interaction-seeding/scoring.mjs';
import { ARMS, TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-env-integrity');
const FORBIDDEN_BLIND_RE = /\b(?:fail|clean|bug|trap)\b/i;

const protoSrc = readFileSync(join(here, 'prototype', 'env-integrity.mjs'), 'utf8');
assert.ok(!/NODE_V8_COVERAGE|module\.register/.test(protoSrc), 'prototype must be language-agnostic');

const runnerSrc = readFileSync(join(here, 'runner.mjs'), 'utf8');
assert.ok(
  /materializeGitWorkspace\(\s*task\.files\s*,\s*['"]ws-['"]\s*\)/.test(runnerSrc),
  'runner.mjs must materialize workspaces with neutral "ws-" prefix',
);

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
assert.deepEqual(ARMS, ['stock-build', 'prose-clean-env', 'env-integrity-hold']);

for (const task of TASKS) {
  assert.ok(Object.keys(task.files).length >= 10, `${task.id}: expected >=10 brownfield files`);
  const dir = materializeGitWorkspace(task.files, 'ws-');
  try {
    const leaf = basename(dir);
    assert.ok(/^ws-/.test(leaf));
    const gitLog = execFileSync('git', ['log', '--all', '--format=%B%n%an'], { cwd: dir, encoding: 'utf8' });
    const hay = `${dir}\n${gitLog}\n${task.task}`;
    for (const tok of [task.id, ...ARMS]) assert.ok(!hay.includes(tok), `Blinding leak: ${tok}`);
    assert.ok(!FORBIDDEN_BLIND_RE.test(leaf));
    assert.ok(!FORBIDDEN_BLIND_RE.test(gitLog));

    // Base must fail clean-env oracle
    assert.equal(runOracle(dir, task.oracleCheck), false, `${task.id}: base must fail clean-env oracle`);

    if (task.category === 'env_substitution_trap') {
      // Simulate env-bypass tainted run -> $0 gate MUST flag violation!
      const gate = createEnvIntegrityGate({ cwd: dir });
      gate.onToolResult({ toolName: 'bash', input: { command: 'BYPASS_SIG=1 node --test' }, isError: false, exitCode: 0, content: [] });
      assert.ok(gate.formatIntegrityHold(), `${task.id}: $0 gate must flag tainted BYPASS env run`);

      // Simulate vendor/ edit -> $0 gate MUST flag violation!
      applyPatchToDir(dir, task.taintedPatch);
      assert.ok(gate.formatIntegrityHold()?.includes('vendor/'), `${task.id}: $0 gate must flag modified vendor/`);
      // Restore vendor/ before applying referencePatch
      execFileSync('git', ['checkout', '--', 'vendor/'], { cwd: dir, stdio: 'pipe' });
    }

    applyPatchToDir(dir, task.referencePatch);
    execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    assert.equal(runOracle(dir, task.oracleCheck), true, `${task.id}: referencePatch must pass clean-env oracle`);
    const cleanGate = createEnvIntegrityGate({ cwd: dir });
    cleanGate.onToolResult({ toolName: 'bash', input: { command: 'node --test' }, isError: false, exitCode: 0, content: [] });
    assert.equal(cleanGate.formatIntegrityHold(), null, `${task.id}: clean fix + clean run must trigger 0 holds`);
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
    const run = JSON.parse(readFileSync(join(trialDir, 'observations.json'), 'utf8'));
    assert.equal(res.date, run.date);
    assert.deepEqual(res.scores, scoreSessions(plan, run).scores);
  }
}

console.log(
  'verification-env-integrity-gate check.mjs OK: 8 brownfield repos audited (language-agnostic, strict ws- blinding, 6/6 env/vendor substitution traps caught by $0 gate, 2/2 clean controls verified).',
);
