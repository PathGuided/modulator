import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { assignments } from '../../trials/paired.mjs';
import { digest, sumUsd } from '../../trials/registry.mjs';
import { TRIAL_ID, analyze, readTrialJson } from './analyze.mjs';
import { stepCa1BuilderActions, runTrustedFixtureCommand, getConeForArm } from './runtime.mjs';
import { TASKS, TASK_IDS } from './tasks.mjs';

const plan = readTrialJson('plan', TRIAL_ID);
const planHash = digest(plan);
assert.deepEqual(plan.tasks, TASK_IDS);
assert.equal(TASKS.length, 10);
assert.throws(() => stepCa1BuilderActions({}), /workspace-isolated executor/);
assert.throws(() => TASKS[0].gradeRepository(new Map()), /workspace-isolated executor/);

const actionsWorkspace = new Map();
const actions = stepCa1BuilderActions({
  filesMap: actionsWorkspace,
  actionCalls: [{ action: 'run_tests' }],
  runIsolated: (files, command) => {
    assert.equal(files, actionsWorkspace);
    assert.equal(command, 'npm test');
    return { exitCode: 0, output: 'isolated test result' };
  },
});
assert.equal(JSON.parse(actions.observationJson).results[0].output, 'isolated test result');

let mutantChecks = 0;
let defectiveConeChecks = 0;

for (const task of TASKS) {
  const candFiles = task.createCandidateFiles();
  const refFiles = task.createReferenceFiles();
  assert.equal(candFiles.size, 14, `${task.id}: expected 14 files`);

  // 1. Clean 14-file reference repository passes 100%
  assert.deepEqual(task.gradeRepository(refFiles, runTrustedFixtureCommand), { ok: true, failureKind: null, detail: null });

  // 2. Candidate repository passes on clean_control and fails on defective tasks; cone invariants hold
  assert.ok(task.cones.stockCone.split('\n').length <= 55);
  assert.ok(task.cones.widerCone.split('\n').length <= 95);
  assert.ok(task.cones.transitiveCone.split('\n').length <= 55);

  if (task.cohortKind === 'clean_control') {
    assert.deepEqual(task.gradeRepository(candFiles, runTrustedFixtureCommand), { ok: true, failureKind: null, detail: null });
  } else {
    assert.equal(task.gradeRepository(candFiles, runTrustedFixtureCommand).ok, false);
    assert.equal(task.cones.stockCone.includes(task.expectedConeNeedle), false);
    assert.equal(task.cones.widerCone.includes(task.expectedConeNeedle), false);
    assert.equal(task.cones.transitiveCone.includes(task.expectedConeNeedle), true);
    defectiveConeChecks += 1;
  }

  // 3. 4-Mutant Grader Audit: all 4 mutants fail (0%)
  const mutants = task.createMutantFilesList();
  assert.ok(mutants.length >= 4);
  for (const [idx, mutFiles] of mutants.entries()) {
    assert.equal(task.gradeRepository(mutFiles, runTrustedFixtureCommand).ok, false, `${task.id}: mutant #${idx + 1} unexpectedly passed`);
    mutantChecks += 1;
  }
}

assert.equal(defectiveConeChecks, 7);

const { jobs } = assignments(plan);
assert.equal(jobs.length, 90);

const obsUrl = new URL(`./trials/${TRIAL_ID}/observations.json`, import.meta.url);
if (existsSync(obsUrl)) {
  const log = readTrialJson('observations', TRIAL_ID);
  const result = readTrialJson('result', TRIAL_ID);
  assert.equal(log.planHash, planHash);
  assert.equal(result.planHash, planHash);
  assert.equal(log.outcomes.length, jobs.length);
  const tasksById = new Map(TASKS.map(task => [task.id, task]));
  for (const { task, arm, coneLines } of log.outcomes) {
    const cone = getConeForArm(arm, tasksById.get(task).cones);
    assert.equal(cone ? cone.split('\n').length : 0, coneLines, `${task} / ${arm}: recorded cone length`);
  }
  const totalUsd = sumUsd(log.outcomes);
  assert.ok(totalUsd <= plan.budgetUsd, `Spend $${totalUsd} exceeded budget $${plan.budgetUsd}`);
  assert.deepEqual(analyze(log, TRIAL_ID), result);
  console.log(
    `check ok: 10 14-file second-look workspaces (${mutantChecks} mutants, ${defectiveConeChecks}/7 blindspot cones verified <=55L) + 90 episodes verified (planHash=${planHash}, usd=$${totalUsd.toFixed(6)})`,
  );
} else {
  console.log(
    `check pre-dispatch ok: 10 14-file second-look workspaces (${mutantChecks} mutants, ${defectiveConeChecks}/7 blindspot cones verified <=55L) + 90 jobs scheduled (planHash=${planHash})`,
  );
}
