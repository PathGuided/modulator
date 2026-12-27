import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { assignments } from '../../trials/paired.mjs';
import { digest, sumUsd } from '../../trials/registry.mjs';
import { TRIAL_ID, analyze, readTrialJson } from './analyze.mjs';
import { detectHoareSharedExportMutation } from './runtime.mjs';
import { TASKS, TASK_IDS, TASK_BY_ID } from './tasks.mjs';
import { copyFixture } from '../weinberg-inspect-diff-anomaly-gate/workspace.mjs';

const plan = readTrialJson('plan', TRIAL_ID);
const planHash = digest(plan);
assert.deepEqual(plan.tasks, TASK_IDS);
assert.equal(TASKS.length, 10);

let mutantChecks = 0;
let hoareSliceChecks = 0;

for (const task of TASKS) {
  const initFiles = task.createInitialFiles();
  const refFiles = task.createReferenceFiles();
  assert.equal(initFiles.size, 13, `${task.id}: expected 13 files`);

  // 1. Unpatched repository fails
  assert.equal(task.gradeRepository(initFiles).ok, false, `${task.id}: initial files unexpectedly passed`);

  // 2. Clean 13-file reference repository passes 100% and emits 0 false Hoare triggers
  assert.deepEqual(task.gradeRepository(refFiles), { ok: true, failureKind: null, detail: null });
  const cleanHoare = detectHoareSharedExportMutation(
    refFiles.get(task.targetPath),
    task.targetPath,
    refFiles,
  );
  assert.equal(cleanHoare.triggered, false, `${task.id}: clean reference triggered Hoare slice`);

  // 3. 4-Mutant Grader Audit: all 4 mutants fail (0%) and Mutants 1 & 2 trigger exact Hoare taint slice
  const mutants = task.createMutantFilesList();
  assert.ok(mutants.length >= 4);
  for (const [idx, mutFiles] of mutants.entries()) {
    assert.equal(task.gradeRepository(mutFiles).ok, false, `${task.id}: mutant #${idx + 1} unexpectedly passed`);
    mutantChecks += 1;
  }
  for (const mIdx of [0, 1]) {
    const mutHoare = detectHoareSharedExportMutation(
      mutants[mIdx].get(task.targetPath),
      task.targetPath,
      mutants[mIdx],
    );
    assert.ok(
      mutHoare.triggered && mutHoare.hits[0]?.sibling,
      `${task.id}: mutant #${mIdx + 1} failed to trigger Hoare representation-exposure slice`,
    );
    hoareSliceChecks += 1;
  }
}

// Verify the grader also catches job capabilities leaking independently of history.
{
  const task = TASK_BY_ID.get('job-worker-sandbox-limits-nullish-merge-leak');
  const [shallow] = task.createMutantFilesList();
  // Keep the shallow merge but make the caller's trace private.
  shallow.set(task.primaryCallerPath, `import { buildSandboxSpec } from '../middleware/sandbox-spec.mjs';
export function prepareJobContainer(jobId, job) {
  return { jobId, sandbox: { ...buildSandboxSpec(job), spawnHistory: [String(jobId)] } };
}
`);
  const grade = task.gradeRepository(copyFixture(shallow));
  assert.equal(grade.failureKind, 'cross_request_shared_state_leak', grade.detail);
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
    `check ok: 10 13-file shared-export workspaces (${mutantChecks} mutants, ${hoareSliceChecks} Hoare taint slices) + 90 multi-turn episodes verified (planHash=${planHash}, usd=$${totalUsd.toFixed(6)})`,
  );
} else {
  console.log(
    `check pre-dispatch ok: 10 13-file shared-export workspaces (${mutantChecks} mutants, ${hoareSliceChecks} Hoare taint slices) + 90 jobs scheduled (planHash=${planHash})`,
  );
}
