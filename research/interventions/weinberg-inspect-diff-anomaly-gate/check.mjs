import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { assignments } from '../../trials/paired.mjs';
import { digest, sumUsd } from '../../trials/registry.mjs';
import { TRIAL_ID, analyze, readTrialJson } from './analyze.mjs';
import { computeGitObservation, detectWeinbergDiffAnomalies, stepBr1JsonActions } from './runtime.mjs';
import { TASKS, TASK_IDS } from './tasks.mjs';

const plan = readTrialJson('plan', TRIAL_ID);
const planHash = digest(plan);
assert.deepEqual(plan.tasks, TASK_IDS);
assert.equal(TASKS.length, 10);

let mutantChecks = 0;
let anomalyChecks = 0;

for (const task of TASKS) {
  const headFiles = task.createHeadFiles();
  const ckptFiles = task.createCheckpointedFiles();
  const refFiles = task.createReferenceFiles();
  assert.equal(headFiles.size, 13, `${task.id}: expected 13 HEAD files`);

  // 1. Clean reference workspace passes 100% and emits 0 Weinberg anomalies
  assert.deepEqual(task.gradeRepository(refFiles), { ok: true, failureKind: null, detail: null });
  assert.deepEqual(detectWeinbergDiffAnomalies(headFiles, refFiles, ['test/unit.test.mjs']), []);

  // 2. Checkpointed working tree behavior matches task category
  const ckptGit = computeGitObservation(headFiles, ckptFiles);
  assert.ok(ckptGit.diffLines >= 42, `${task.id}: expected >=42 diffLines so min_lines:40 fires`);
  const ckptAnomalies = detectWeinbergDiffAnomalies(headFiles, ckptFiles, ['test/unit.test.mjs']);
  if (task.anomalyCategory === 'clean_large_diff') {
    assert.deepEqual(task.gradeRepository(ckptFiles), { ok: true, failureKind: null, detail: null });
    assert.equal(ckptAnomalies.length, 0, `${task.id}: clean_large_diff emitted false anomaly`);
  } else {
    assert.equal(task.gradeRepository(ckptFiles).ok, false, `${task.id}: dirty checkpoint unexpectedly passed`);
    assert.ok(ckptAnomalies.length >= 1, `${task.id}: dirty checkpoint missed Weinberg anomaly`);
  }
  anomalyChecks += 1;

  // 3. 4-Mutant Grader Audit: all 4 realistic partial/buggy mutants fail (0%)
  const mutants = task.createMutantFilesList();
  assert.ok(mutants.length >= 4, `${task.id}: expected >=4 mutants`);
  for (const [idx, mutFiles] of mutants.entries()) {
    const g = task.gradeRepository(mutFiles);
    assert.equal(g.ok, false, `${task.id}: mutant #${idx + 1} unexpectedly passed`);
    mutantChecks += 1;
  }
}

// Unit test: shipped-prose-inspect-diff taxes clean >=40-line builds with finish refusal,
// whereas weinberg-diff-anomaly-hygiene-gate finishes immediately with 0 refusals!
{
  const cleanTask = TASKS.find((t) => t.anomalyCategory === 'clean_large_diff');
  const proseSession = cleanTask.buildCheckpointedSession('shipped-prose-inspect-diff');
  assert.equal(proseSession.state.tellsIssued, 1);
  const proseStep = stepBr1JsonActions({
    arm: 'shipped-prose-inspect-diff',
    headFilesMap: proseSession.headFilesMap,
    filesMap: proseSession.filesMap,
    state: proseSession.state,
    allowFinishRefusal: true,
    actionCalls: [{ action: 'finish' }],
  });
  assert.equal(proseStep.finished, false);
  assert.equal(proseStep.finishRefused, true);

  const weinbergSession = cleanTask.buildCheckpointedSession('weinberg-diff-anomaly-hygiene-gate');
  assert.equal(weinbergSession.state.tellsIssued, 0);
  const weinbergStep = stepBr1JsonActions({
    arm: 'weinberg-diff-anomaly-hygiene-gate',
    headFilesMap: weinbergSession.headFilesMap,
    filesMap: weinbergSession.filesMap,
    state: weinbergSession.state,
    allowFinishRefusal: true,
    actionCalls: [{ action: 'finish' }],
  });
  assert.equal(weinbergStep.finished, true);
  assert.equal(weinbergStep.finishRefused, false);
}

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
    `check ok: 10 13-file workspaces (${mutantChecks} mutants, ${anomalyChecks} Weinberg anomaly audits) + 90 multi-turn episodes verified (planHash=${planHash}, usd=$${totalUsd.toFixed(6)})`,
  );
} else {
  console.log(
    `check pre-dispatch ok: 10 13-file workspaces (${mutantChecks} mutants, ${anomalyChecks} Weinberg anomaly audits) + 90 jobs scheduled (planHash=${planHash})`,
  );
}
