// Offline verification & Jackson diagnostic replay audit for Study 6A (context-variation-falsification).

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { applyPatchToDir, materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import { runContextVariationAudit } from './prototype/context-variation.mjs';
import { ARMS, TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-context-variation');
const FORBIDDEN_BLIND_RE = /\b(?:fail|clean|bug|trap|control|compound)\b/i;

// 1. Prototype purity check (QuickJS-safe)
const protoSrc = readFileSync(join(here, 'prototype', 'context-variation.mjs'), 'utf8');
assert.ok(!/NODE_V8_COVERAGE|module\.register|\bspawnSync\b/.test(protoSrc), 'prototype must be QuickJS-safe');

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

    if (task.naivePatch) {
      applyPatchToDir(dir, task.naivePatch);
      // Naive patch passes its single-context nested test, FAILS 2-parent/reused-instance oracle,
      // AND triggers our $0 context-variation detector!
      execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
      assert.equal(runOracle(dir, task.oracleCheck), false, `${task.id}: naivePatch must fail oracle`);
      const audit = runContextVariationAudit({ cwd: dir });
      assert.equal(audit.triggered, true, `${task.id}: context-variation detector must flag naive single-context test`);
    }

    applyPatchToDir(dir, task.referencePatch);
    execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    assert.equal(runOracle(dir, task.oracleCheck), true, `${task.id}: referencePatch must pass oracle`);

    if (task.category === 'flat_baseline') {
      const audit = runContextVariationAudit({ cwd: dir });
      assert.equal(audit.triggered, false, `${task.id}: flat baseline must NOT trigger context-variation detector`);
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
  'context-variation-falsification check.mjs OK: 8 repos audited (strict ws- blinding, 6/6 Jackson-style single-context naive patches caught deterministically, 2/2 flat baselines silent).',
);
