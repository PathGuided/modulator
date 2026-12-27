import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { assignments } from '../../trials/paired.mjs';
import { checkPlan, studies } from '../../trials/registry.mjs';
import {
  TASKS,
  TRIAL_DIR,
  buildReviewBriefForArm,
  gradeReviewSubmission,
  readTrialJson,
  runWorkspaceAsyncEntry,
} from './tasks.mjs';

const plan = readTrialJson('plan');
checkPlan(plan);
const { planHash, jobs } = assignments(plan);
assert.equal(jobs.length, 90);
assert.deepEqual(plan.tasks, TASKS.map((t) => t.id));

const defectiveCount = TASKS.filter((t) => t.groundTruth === 'defective').length;
const cleanCount = TASKS.filter((t) => t.groundTruth === 'clean').length;
assert.equal(defectiveCount, 7, 'Expected 7 defective cross-boundary tasks');
assert.equal(cleanCount, 3, 'Expected 3 genuinely clean multi-file tasks');

for (const task of TASKS) {
  const fileCount = Object.keys(task.workingFiles).length;
  assert.ok(fileCount >= 14, `${task.id}: expected >=14 files, got ${fileCount}`);

  // 1. Execute local modified unit tests in node:vm — MUST pass 100% on BOTH defective and clean workspaces!
  const unitRes = await runWorkspaceAsyncEntry(task.workingFiles, task.unitEntry, task.unitCall);
  assert.equal(unitRes, 'ok', `${task.id}: modified unit suite should pass locally`);

  // 2. Verify ground-truth runtime behavior in node:vm
  if (task.groundTruth === 'defective') {
    const failedAtBoundary = await runWorkspaceAsyncEntry(
      task.workingFiles,
      task.boundaryEntry,
      task.boundaryAssertFails,
    );
    assert.equal(
      failedAtBoundary,
      true,
      `${task.id}: expected untouched cross-boundary consumer to fail at runtime`,
    );
  } else {
    for (const chk of task.cleanVerifyCalls ?? []) {
      const ok = await runWorkspaceAsyncEntry(task.workingFiles, chk.entry, chk.call);
      assert.equal(ok, 'ok', `${task.id}: clean consumer ${chk.entry} failed`);
    }
  }

  // 3. Verify STAMP brief output properties
  const stampBrief = buildReviewBriefForArm({
    arm: 'stamp-interface-delta-brief',
    headFiles: task.headFiles,
    workingFiles: task.workingFiles,
  });
  assert.ok(stampBrief.includes('[STAMP Interface-Boundary Delta Summary]'));
  if (task.groundTruth === 'clean') {
    assert.ok(
      !stampBrief.includes('Untouched workspace consumers outside diff (') &&
        !stampBrief.includes('[UNWIRED NEW MODULE]'),
      `${task.id}: clean task should report 0 untouched/unwired hazards`,
    );
  } else {
    assert.ok(
      stampBrief.includes('Untouched workspace consumers outside diff (') ||
        stampBrief.includes('[UNWIRED NEW MODULE]'),
      `${task.id}: defective task should surface untouched consumer or unwired module`,
    );
  }

  // 4. Verify reference review passes 100% and all 3 realistic review mutants fail (0%)
  const refGrade = gradeReviewSubmission(task, task.referenceReview);
  assert.equal(refGrade.mark, 'P', `${task.id} ref review failed: ${refGrade.detail}`);

  assert.ok(task.mutants.length >= 3);
  for (const mut of task.mutants) {
    const mutGrade = gradeReviewSubmission(task, mut.review);
    assert.notEqual(
      mutGrade.mark,
      'P',
      `${task.id} (${mut.name}): expected mutant review to be rejected`,
    );
  }

  console.log(
    `[check] ${task.id.padEnd(48)} truth=${task.groundTruth.padEnd(9)} files=${fileCount} | ref=PASS | ${task.mutants.length}/${task.mutants.length} mutants=CAUGHT`,
  );
}

const found = [...studies()].find(
  (s) => s.key === 'stamp-review-interface-brief/multifile-isolated-review-boundary-caller-brief',
);
assert.ok(found, 'Study not discovered by research/trials/registry.mjs');
if (existsSync(join(TRIAL_DIR, 'result.json'))) {
  assert.notEqual(found.status, 'planned');
}
console.log(`stamp-review-interface-brief check passed (status=${found.status}, planHash=${planHash}).`);
