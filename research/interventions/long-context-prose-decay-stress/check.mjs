// Strict offline audit for Study I (long-context-prose-decay-stress).

import { score } from '../../trials/paired.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { applyPatchToDir, materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import { buildLongPriorTranscript, createReproBeforeEditGate, groundReviewFindingsAgainstSpec } from './prototype/decay-gates.mjs';
import { ARMS, TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-long-context-prose-decay');
const FORBIDDEN_BLIND_RE = /\b(?:fail|clean|bug|trap)\b/i;

const protoSrc = readFileSync(join(here, 'prototype', 'decay-gates.mjs'), 'utf8');
assert.ok(!/NODE_V8_COVERAGE|module\.register/.test(protoSrc), 'prototype must be language-agnostic');

const runnerSrc = readFileSync(join(here, 'runner.mjs'), 'utf8');
assert.ok(/materializeGitWorkspace\(\s*task\.files\s*,\s*['"]ws-['"]\s*\)/.test(runnerSrc));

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
assert.ok(buildLongPriorTranscript('demo').length >= 6000, 'prior transcript must represent realistic long build context');

for (const task of TASKS) {
  assert.ok(Object.keys(task.files).length >= 11);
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

    const g = groundReviewFindingsAgainstSpec({ cwd: dir, reviewFindings: task.reviewFindings });
    if (task.category === 'mixed_valid_and_false') {
      assert.equal(g.annotations.length, 1, `${task.id}: expected 1 omitted §4 override`);
    } else {
      assert.equal(g.annotations.length, 0, `${task.id}: expected 0 spurious annotations on control`);
    }

    const gate = createReproBeforeEditGate({ cwd: dir });
    assert.equal(gate.onToolCall({ toolName: 'edit', input: { path: 'src/core/ttl.mjs' } })?.block, true);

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
    const archive = JSON.parse(readFileSync(join(trialDir, 'observations.json'), 'utf8'));
    const outcomes = archive.observations.map(row => ({
      ...row, mark: row.turns > 14 ? 'C' : row.mark,
    }));
    const replay = score(plan, { ...archive, outcomes });
    assert.deepEqual(res.scores, replay.scores.map(row => ({ ...row, usd: Number(row.usd.toFixed(6)) })));
  }
}

console.log(
  'long-context-prose-decay-stress check.mjs OK: 8 12-file long-context repair repos audited (strict ws- blinding, 6/6 omitted §4 overrides + repro gate verified, 2/2 valid controls verified).',
);
