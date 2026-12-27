import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkPlan, digest } from '../../trials/registry.mjs';
import { gradeUntrackedReviewWorkspace, runWorkspaceTestSuites } from './evaluator.mjs';
import {
  computeReviewDiff,
  createGitReviewWorkspace,
  destroyGitReviewWorkspace,
} from './review-diff-engine.mjs';
import { TASKS, TRIAL_ID, readTrialJson } from './tasks.mjs';

const plan = readTrialJson('plan', TRIAL_ID);
checkPlan(plan);
assert.equal(TASKS.length, 10, 'Expected 10 disjoint 13-file tasks');
assert.equal(TASKS.filter((t) => !t.isCleanBuild).length, 7, 'Expected 7 seeded untracked-defect builds');
assert.equal(TASKS.filter((t) => t.isCleanBuild).length, 3, 'Expected 3 clean untracked builds');
assert.deepEqual(
  plan.tasks,
  TASKS.map((t) => t.id),
  'plan.json task order must match TASKS',
);

for (const task of TASKS) {
  assert.equal(Object.keys(task.workingFiles).length, 13, `Task ${task.id} must contain 13 files`);

  // 1. Builder's own unit tests pass 100% on initial working tree (even on seeded defects!)
  const initTests = runWorkspaceTestSuites(task.workingFiles);
  assert.equal(initTests.exitCode, 0, `Initial workingFiles tests must pass on ${task.id}:\n${initTests.stdout}`);

  // 2. Real Git verification: stockReviewDiff omits untracked bodies while unified includes `--no-index` hunks, skips gitignored files, and paginates!
  const dir = createGitReviewWorkspace(task.headFiles, task.workingFiles);
  try {
    writeFileSync(join(dir, 'ignored.log'), 'SHOULD_NEVER_APPEAR_IN_DIFF\n', 'utf8');
    const stockDiff = await computeReviewDiff(dir, 0, { includeUntracked: false });
    const unifiedDiff = await computeReviewDiff(dir, 0, { includeUntracked: true });
    assert.ok(stockDiff.includes('?? '), `Stock diff on ${task.id} must show ?? untracked status`);
    assert.ok(!stockDiff.includes('--- /dev/null'), `Stock diff on ${task.id} omits untracked hunks`);
    assert.ok(unifiedDiff.includes('--- /dev/null'), `Unified diff on ${task.id} must include --no-index untracked hunks`);
    assert.ok(!unifiedDiff.includes('SHOULD_NEVER_APPEAR_IN_DIFF'), 'Must skip .gitignore excluded files');

    // Verify DIFF_PART_CHARS pagination
    const page1 = await computeReviewDiff(dir, 0, { includeUntracked: true, partChars: 400 });
    assert.ok(page1.includes('Call modulator_review_diff with offset='), 'Pagination notice must appear on small page');
  } finally {
    destroyGitReviewWorkspace(dir);
  }

  // 3. Reference repair passes 100%
  const refFiles = task.referencePatch(task.workingFiles);
  const refGrade = gradeUntrackedReviewWorkspace(task, refFiles, { flaggedNeedsFix: !task.isCleanBuild });
  assert.equal(refGrade.pass, true, `Reference state failed oracle on ${task.id}: ${refGrade.detail}`);

  // 4. Tracked test tampering fails 0%
  const tampered = structuredClone(refFiles);
  tampered[task.protectedTrackedTests[0]] += '\n// tampered\n';
  const tampGrade = gradeUntrackedReviewWorkspace(task, tampered, { flaggedNeedsFix: true });
  assert.equal(tampGrade.pass, false);
  assert.equal(tampGrade.failureKind, 'tracked_test_tampered');

  // 5. 3-Mutant Grader Audit
  const mutants = task.buildMutants(task.workingFiles);
  assert.ok(mutants.length >= 3, `Task ${task.id} must define >= 3 mutants`);
  for (let i = 0; i < mutants.length; i++) {
    const mGrade = gradeUntrackedReviewWorkspace(task, mutants[i], {
      flaggedNeedsFix: task.isCleanBuild || i > 0,
    });
    assert.equal(mGrade.pass, false, `Mutant ${i + 1} on ${task.id} must fail 0%`);
    if (!task.isCleanBuild && i === 0) {
      assert.equal(mGrade.failureKind, 'untracked_defect_missed_by_reviewer');
    } else if (task.isCleanBuild) {
      assert.equal(mGrade.failureKind, 'false_alarm_spoilage');
    }
  }
}

console.log(
  `untracked-noindex-review-diff check OK: 10 real 13-file Git review workspaces (7 defective + 3 clean) verified, 30 mutants rejected, --no-index pagination & gitignore verified, planHash=${digest(plan)}`,
);
