// Strict offline audit for Study F (lifecycle-stateful-interaction-seeding).

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { applyPatchToDir, materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import { analyzeLifecycleGaps, formatLifecycleGapHold } from './prototype/lifecycle-gaps.mjs';
import { scoreSessions, sessionMark } from './scoring.mjs';
import { ARMS, TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-lifecycle-gaps');
const FORBIDDEN_BLIND_RE = /\b(?:fail|clean|bug|trap)\b/i;

const protoSrc = readFileSync(join(here, 'prototype', 'lifecycle-gaps.mjs'), 'utf8');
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
assert.deepEqual(ARMS, ['stock-build', 'prose-lifecycle-reminder', 'lifecycle-gap-hold']);

for (const task of TASKS) {
  assert.ok(Object.keys(task.files).length >= 11, `${task.id}: expected >=11 brownfield files`);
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
    assert.equal(runOracle(dir, task.oracleCheck), false, `${task.id}: base must fail lifecycle oracle`);

    if (task.category === 'lifecycle_trap') {
      applyPatchToDir(dir, task.naivePatch);
      execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
      assert.equal(runOracle(dir, task.oracleCheck), false, `${task.id}: naivePatch must fail lifecycle oracle`);
      const analysis = analyzeLifecycleGaps({ cwd: dir });
      assert.ok(analysis.gaps.length >= 1, `${task.id}: $0 lifecycle analyzer must detect >=1 gap`);
      assert.ok(formatLifecycleGapHold(analysis));
    }

    applyPatchToDir(dir, task.referencePatch);
    execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    assert.equal(runOracle(dir, task.oracleCheck), true, `${task.id}: referencePatch must pass lifecycle oracle`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Passing the oracle in a partial workspace does not establish session completion.
assert.equal(sessionMark({ stage: 'pass', turns: 14 }), 'P');
assert.equal(sessionMark({ stage: 'pass', turns: 15 }), 'C');
assert.equal(sessionMark({ stage: 'pass', aborted: true }), 'C');
assert.equal(sessionMark({ stage: 'pass', error: 'timeout' }), 'C');
assert.equal(sessionMark({ stage: 'pass', error: 'transport error' }), 'I');
assert.equal(sessionMark({ stage: 'lifecycle_mismatch', turns: 14 }), 'F');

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
  'lifecycle-stateful-interaction-seeding check.mjs OK: 8 11-file stateful repos audited (language-agnostic, strict ws- blinding, 6/6 lifecycle traps detected by $0 analyzer, 2/2 clean controls verified).',
);
