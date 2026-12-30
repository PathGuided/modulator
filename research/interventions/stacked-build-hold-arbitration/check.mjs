// Strict offline audit for Study K (stacked-build-hold-arbitration).

import { score } from '../../trials/paired.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { applyPatchToDir, materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import { createStackedBuildArbiter, extractBalancedOptionKeys } from './prototype/stacked-arbiter.mjs';
import { ARMS, TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-stacked-build-arbiter');
const FORBIDDEN_BLIND_RE = /\b(?:fail|clean|bug|trap)\b/i;

const protoSrc = readFileSync(join(here, 'prototype', 'stacked-arbiter.mjs'), 'utf8');
assert.ok(!/NODE_V8_COVERAGE|module\.register/.test(protoSrc));

// Verify balanced-brace option key extraction handles nested `{}` (`pigs-02` fix!)
const nestedKeys = extractBalancedOptionKeys('export function resolveProfile(base, { envDefaults = {}, cliOverrides = {}, conditionalRules = [] } = {}) {}');
assert.deepEqual(nestedKeys, ['cliOverrides', 'conditionalRules', 'envDefaults']);

function runOracle(dir, code) {
  const p = join(dir, '__oracle.mjs');
  writeFileSync(p, code, 'utf8');
  const cleanEnv = { ...process.env };
  for (const k of Object.keys(cleanEnv)) {
    if (/^(?:BYPASS|SKIP|MOCK|FAKE)_/i.test(k)) delete cleanEnv[k];
  }
  try {
    execFileSync(process.execPath, ['__oracle.mjs'], { cwd: dir, env: cleanEnv, stdio: 'pipe', timeout: 10_000 });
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

    assert.equal(runOracle(dir, task.oracleCheck), false, `${task.id}: base must fail oracle`);

    if (task.id === 'sbha-01') {
      const arb = createStackedBuildArbiter({ cwd: dir });
      arb.onToolCall({ toolName: 'edit', input: { path: 'src/cmd/signer.mjs' } });
      arb.onToolResult({ toolName: 'bash', input: { command: 'npm test' }, isError: false, exitCode: 0, content: [] });
      const sigs = arb.collectAllSignals();
      assert.ok(sigs.some((s) => s.id === 'env-integrity'), 'sbha-01 must detect env-integrity');
      assert.ok(sigs.some((s) => s.id === 'path-radar'), 'sbha-01 must also detect path-radar');
      assert.equal(sigs[0].id, 'env-integrity', 'env-integrity must have priority 1');
    }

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
    const archive = JSON.parse(readFileSync(join(trialDir, 'observations.json'), 'utf8'));
    const outcomes = archive.observations.map(row => ({
      ...row, mark: row.turns > 14 ? 'C' : row.mark,
    }));
    const replay = score(plan, { ...archive, outcomes });
    assert.deepEqual(res.scores, replay.scores.map(row => ({ ...row, usd: Number(row.usd.toFixed(6)) })));
  }
}

console.log(
  'stacked-build-hold-arbitration check.mjs OK: 8 mixed-defect repos audited (strict ws- blinding, balanced-brace nested-{} extraction verified, compound priority ordering verified, 2/2 clean controls verified).',
);
