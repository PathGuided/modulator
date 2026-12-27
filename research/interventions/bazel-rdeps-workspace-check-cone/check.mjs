import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { assignments } from '../../trials/paired.mjs';
import { digest, sumUsd } from '../../trials/registry.mjs';
import { TRIAL_ID, analyze, readTrialJson } from './analyze.mjs';
import {
  buildWorkspacePackageDag,
  computeAffectedRdeps,
  detectEditedPackages,
  stepMonorepoActions,
} from './runtime.mjs';
import { TASKS, TASK_IDS } from './tasks.mjs';

const plan = readTrialJson('plan', TRIAL_ID);
const planHash = digest(plan);
assert.deepEqual(plan.tasks, TASK_IDS);
assert.equal(TASKS.length, 10);

let mutantChecks = 0;
let rdepsChecks = 0;

for (const task of TASKS) {
  const initFiles = task.createInitialFiles();
  const refFiles = task.createReferenceFiles();
  assert.equal(initFiles.size, 16, `${task.id}: expected 16 files across 4-package monorepo`);

  // 1. Unpatched repository must fail hidden cross-package oracle
  let initFailed = false;
  try {
    task.gradeRepository(initFiles);
  } catch {
    initFailed = true;
  }
  assert.ok(initFailed, `${task.id}: initial monorepo unexpectedly passed`);

  // 2. Clean 4-package reference patch passes 100%
  assert.equal(task.gradeRepository(refFiles), true, `${task.id}: reference monorepo failed`);

  // 3. 3-Mutant Grader Audit: all 3 partial/buggy multi-package mutants fail (0%)
  const mutants = task.createMutantFilesList();
  assert.ok(mutants.length >= 3, `${task.id}: expected >=3 mutants`);
  for (const [idx, mutFiles] of mutants.entries()) {
    let mutFailed = false;
    try {
      task.gradeRepository(mutFiles);
    } catch {
      mutFailed = true;
    }
    assert.ok(mutFailed, `${task.id}: mutant #${idx + 1} unexpectedly passed`);
    mutantChecks += 1;
  }

  // 4. Verify Bazel `rdeps` DAG computation on Mutant 1 (shared+domain edited -> api & 2-hop worker included!)
  const dag = buildWorkspacePackageDag(initFiles);
  const editedOnMutant1 = detectEditedPackages(initFiles, mutants[0], dag);
  const cone = computeAffectedRdeps(dag, editedOnMutant1);
  assert.ok(cone.includes('@acme/api') && cone.includes('@acme/worker'), `${task.id}: rdeps cone missed downstream packages`);
  rdepsChecks += 1;
}

// A successful module load must not stand in for the last affected suite.
function checkSourceLoadDoesNotVerifyPackage(task) {
  const state = {
    arm: 'bazel-rdeps-affected-check-gate',
    initialFilesMap: task.createInitialFiles(),
    filesMap: task.createReferenceFiles(),
    verifiedAtTreeSha: new Map(),
    allowFinishHold: true,
    finishHoldCount: 0,
  };
  const check = command => ({ name: 'run_check', attrs: { command } });
  const first = stepMonorepoActions({
    ...state,
    actionCalls: [
      check('npm -w @acme/shared test'),
      check('npm -w @acme/domain test'),
      check('npm -w @acme/worker test'),
      check('node packages/api/src/index.mjs'),
      { name: 'finish' },
    ],
  });
  assert.equal(first.finished, false);
  assert.equal(first.finishHoldCount, 1);
  assert.equal(state.verifiedAtTreeSha.has('@acme/api'), false);
  const retry = stepMonorepoActions({
    ...state,
    finishHoldCount: first.finishHoldCount,
    actionCalls: [check('node packages/api/test/api.test.mjs'), { name: 'finish' }],
  });
  assert.equal(retry.finished, true);
}
checkSourceLoadDoesNotVerifyPackage(TASKS[0]);

const { jobs } = assignments(plan);
assert.equal(jobs.length, 90);

const obsUrl = new URL(`./trials/${TRIAL_ID}/observations.json`, import.meta.url);
if (existsSync(obsUrl)) {
  const log = readTrialJson('observations', TRIAL_ID);
  const result = readTrialJson('result', TRIAL_ID);
  assert.equal(log.planHash, planHash);
  assert.equal(result.planHash, planHash);
  assert.equal(log.outcomes.length, jobs.length);
  const totalUsd = sumUsd(log.outcomes);
  assert.ok(totalUsd <= plan.budgetUsd, `Spend $${totalUsd} exceeded budget $${plan.budgetUsd}`);
  assert.deepEqual(analyze(log, TRIAL_ID), result);
  console.log(
    `check ok: 10 16-file 4-package monorepos (${mutantChecks} mutants, ${rdepsChecks} rdeps cones) + 90 multi-turn episodes verified (planHash=${planHash}, usd=$${totalUsd.toFixed(6)})`,
  );
} else {
  console.log(
    `check pre-dispatch ok: 10 16-file 4-package monorepos (${mutantChecks} mutants, ${rdepsChecks} rdeps cones) + 90 jobs scheduled (planHash=${planHash})`,
  );
}
