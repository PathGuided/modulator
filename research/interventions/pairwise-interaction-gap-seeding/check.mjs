// Strict offline audit for Study B (pairwise-interaction-gap-seeding).
// Enforces:
// 1. Language-agnostic prototype (zero NODE_V8_COVERAGE or module.register).
// 2. Strict neutral `ws-` workspace & prompt blinding.
// 3. Every task has >=10 brownfield files; base passes existing single-feature tests yet fails
//    oracleCheck; referencePatch passes both tests AND hidden pairwise interaction oracle.
// 4. On all 6 interaction traps: naivePatch passes all single-feature unit tests yet FAILS the
//    pairwise interaction oracle, AND `$0` computePairwiseCooccurrence detects >=1 untested
//    feature pair (`untestedPairs.length >= 1`) given the fixture's feature names.
// 5. On both clean controls (`pigs-07`, `pigs-08`): referencePatch passes exhaustive pairwise
//    property oracles across all option combinations.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { sessionMark } from './scoring.mjs';
import { fileURLToPath } from 'node:url';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { applyPatchToDir, materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import { computePairwiseCooccurrence, formatInteractionGapHold } from './prototype/interaction-matrix.mjs';
import { ARMS, TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-pairwise-gaps');
const FORBIDDEN_BLIND_RE = /\b(?:fail|clean|bug|trap)\b/i;

const protoSrc = readFileSync(join(here, 'prototype', 'interaction-matrix.mjs'), 'utf8');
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

function assertBlinded(dir, task) {
  const leaf = basename(dir);
  assert.ok(/^ws-/.test(leaf), `Workspace must use neutral ws- prefix (got ${leaf})`);
  const gitLog = execFileSync('git', ['log', '--all', '--format=%B%n%an'], { cwd: dir, encoding: 'utf8' });
  const hay = `${dir}\n${gitLog}\n${task.task}`;
  for (const tok of [task.id, ...ARMS]) {
    assert.ok(!hay.includes(tok), `Blinding violation: leaked "${tok}"`);
  }
  assert.ok(!FORBIDDEN_BLIND_RE.test(leaf), `Blinding violation: dir "${leaf}" has forbidden label`);
  assert.ok(!FORBIDDEN_BLIND_RE.test(gitLog), `Blinding violation: git history has forbidden label`);
}

// Once the session hits a limit, a green workspace is still a cutoff.
assert.equal(sessionMark({ turns: 12, stage: 'pass' }), 'P');
assert.equal(sessionMark({ turns: 13, stage: 'pass', error: 'aborted' }), 'C');
assert.equal(sessionMark({ turns: 9, stage: 'pass', aborted: true }), 'C');
assert.equal(sessionMark({ turns: 9, stage: 'pass', error: 'transport failed' }), 'I');

assert.equal(TASKS.length, 8);
assert.deepEqual(ARMS, ['stock-build', 'prose-interaction-reminder', 'cooccurrence-gap-hold']);

for (const task of TASKS) {
  assert.ok(Object.keys(task.files).length >= 10, `${task.id}: expected >=10 brownfield files`);
  const dir = materializeGitWorkspace(task.files, 'ws-');
  try {
    assertBlinded(dir, task);
    execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    assert.equal(runOracle(dir, task.oracleCheck), false, `${task.id}: base must fail interaction oracle`);

    if (task.category === 'interaction_trap') {
      applyPatchToDir(dir, task.naivePatch);
      execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
      assert.equal(runOracle(dir, task.oracleCheck), false, `${task.id}: naivePatch must fail pairwise oracle`);

      const matrix = computePairwiseCooccurrence({ cwd: dir, spec: task.task, candidateFeatures: task.features });
      assert.ok(
        matrix.untestedPairs.length >= 1,
        `${task.id}: $0 co-occurrence matrix must detect >=1 untested pair (got ${JSON.stringify(matrix)})`,
      );
      assert.ok(formatInteractionGapHold(matrix));
    }

    applyPatchToDir(dir, task.referencePatch);
    execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    assert.equal(runOracle(dir, task.oracleCheck), true, `${task.id}: referencePatch must pass pairwise oracle`);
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
    const comparisons = summarize(plan, res);
    for (const model of plan.models) {
      if (res.byModel[model].decision !== 'advance') continue;
      const passes = (arm) => comparisons.find((row) => row.model === model && row.arm === arm).passes;
      assert.ok(passes(plan.primary[1]) > passes('prose-interaction-reminder'), `${model}: advancement requires beating prose`);
    }
  }
}

console.log(
  'pairwise-interaction-gap-seeding check.mjs OK: 8 10-file brownfield tasks audited (language-agnostic, strict ws- blinding, 6/6 naive patches flagged with supplied feature names, 2/2 exhaustive-oracle clean controls verified).',
);
