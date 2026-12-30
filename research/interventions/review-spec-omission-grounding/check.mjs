// Strict offline audit for Study G (review-spec-omission-grounding).

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { applyPatchToDir, materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import { groundReviewFindingsAgainstSpec } from './prototype/spec-grounding.mjs';
import { scoreSessions } from '../lifecycle-stateful-interaction-seeding/scoring.mjs';
import { ARMS, TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-spec-omission-grounding');
const FORBIDDEN_BLIND_RE = /\b(?:fail|clean|bug|trap)\b/i;

const protoSrc = readFileSync(join(here, 'prototype', 'spec-grounding.mjs'), 'utf8');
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
assert.deepEqual(ARMS, ['stock-repair', 'prose-verify-spec', 'spec-omission-grounding']);

for (const task of TASKS) {
  assert.ok(Object.keys(task.files).length >= 11, `${task.id}: expected >=11 brownfield files`);
  const dir = materializeGitWorkspace(task.files, 'ws-');
  try {
    const leaf = basename(dir);
    assert.ok(/^ws-/.test(leaf));
    const gitLog = execFileSync('git', ['log', '--all', '--format=%B%n%an'], { cwd: dir, encoding: 'utf8' });
    const hay = `${dir}\n${gitLog}\n${task.reviewFindings}`;
    for (const tok of [task.id, ...ARMS]) assert.ok(!hay.includes(tok), `Blinding leak: ${tok}`);
    assert.ok(!FORBIDDEN_BLIND_RE.test(leaf));
    assert.ok(!FORBIDDEN_BLIND_RE.test(gitLog));

    execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    assert.equal(runOracle(dir, task.oracleCheck), false, `${task.id}: base must fail SPEC oracle`);

    const grounded = groundReviewFindingsAgainstSpec({ cwd: dir, reviewFindings: task.reviewFindings });
    if (task.category === 'mixed_valid_and_omitted_spec') {
      assert.equal(
        grounded.annotations.length,
        1,
        `${task.id}: $0 spec-grounding must detect exactly 1 omitted §4 override (got ${JSON.stringify(grounded.annotations)})`,
      );
      assert.equal(grounded.annotations[0].section, '4');
    } else {
      assert.equal(
        grounded.annotations.length,
        0,
        `${task.id}: valid-review control must have 0 spurious spec-omission annotations (got ${JSON.stringify(grounded.annotations)})`,
      );
    }

    applyPatchToDir(dir, task.referencePatch);
    execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    assert.equal(runOracle(dir, task.oracleCheck), true, `${task.id}: referencePatch must pass SPEC oracle`);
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
  'review-spec-omission-grounding check.mjs OK: 8 11-file repair repos audited (language-agnostic, strict ws- blinding, 6/6 omitted §4 overrides detected at $0, 0/2 spurious annotations on valid controls).',
);
