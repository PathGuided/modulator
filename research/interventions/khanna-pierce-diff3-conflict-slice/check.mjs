import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { checkPlan, digest } from '../../trials/registry.mjs';
import { buildStage1ConflictSlice, RE_CONFLICT_MARKER } from './diff3-slice.mjs';
import { gradeGitMergeWorkspace, initGitMergeWorkspace } from './evaluator.mjs';
import { TASKS, TRIAL_ID, readTrialJson } from './tasks.mjs';

const plan = readTrialJson('plan', TRIAL_ID);
checkPlan(plan);
assert.equal(TASKS.length, 10, 'Expected 10 disjoint 13-file Git merge tasks');
assert.deepEqual(
  plan.tasks,
  TASKS.map((t) => t.id),
  'plan.json task order must match TASKS',
);

// A broken entry point cannot establish that the deleted behavior returned.
const cors = TASKS[0];
const broken = cors.referenceResolution(cors.baseFiles);
broken['src/index.mjs'] = 'export const = ;';
const brokenGrade = await gradeGitMergeWorkspace(cors, broken);
assert.equal(brokenGrade.pass, false);
assert.equal(brokenGrade.failureKind, 'deletion_probe_error');
assert.equal(brokenGrade.resurrectedDeletion, false);

for (const task of TASKS) {
  assert.equal(Object.keys(task.baseFiles).length, 13, `Task ${task.id} must have 13 files`);
  const repo = initGitMergeWorkspace(task);
  try {
    const mergedFiles = repo.readAllFiles();

    // 1. Verify genuine Git 2-way conflict markers exist in both conflictedPaths and fail 0% unresolved
    for (const cp of task.conflictedPaths) {
      assert.ok(RE_CONFLICT_MARKER.test(mergedFiles[cp]), `Expected real Git conflict marker in ${cp} on ${task.id}`);
      const slice = buildStage1ConflictSlice({ git: repo.git, filePath: cp, currentBody: mergedFiles[cp] });
      assert.ok(slice && slice.includes('[Stage-1 Common Ancestor'), `Expected Stage-1 slice on ${cp}`);
      assert.ok(slice.includes('INTENTIONALLY REMOVED ON HEAD') || slice.includes('ADDED/UPDATED ON HEAD'));
    }
    const unconflictedPath = 'src/config/runtime.mjs';
    assert.equal(
      buildStage1ConflictSlice({ git: repo.git, filePath: unconflictedPath, currentBody: mergedFiles[unconflictedPath] }),
      null,
      'Stage-1 slice must emit 0 false positives on unconflicted files',
    );

    const unresolvedGrade = await gradeGitMergeWorkspace(task, mergedFiles);
    assert.equal(unresolvedGrade.pass, false);
    assert.equal(unresolvedGrade.failureKind, 'unresolved_conflict_markers');

    // 2. Reference 3-way resolution must pass 100% and emit 0 Stage-1 slice notes once resolved
    const refFiles = task.referenceResolution(task.baseFiles);
    const refGrade = await gradeGitMergeWorkspace(task, refFiles);
    assert.equal(refGrade.pass, true, `Reference resolution failed on ${task.id}: ${refGrade.detail}`);
    assert.equal(
      buildStage1ConflictSlice({
        git: repo.git,
        filePath: task.conflictedPaths[0],
        currentBody: refFiles[task.conflictedPaths[0]],
      }),
      null,
      'Stage-1 slice must remain silent after conflict markers are resolved',
    );

    // 3. Unit-test tampering must fail 0%
    const tampered = structuredClone(refFiles);
    tampered[task.unitEntry] += '\n// tampered\n';
    const tampGrade = await gradeGitMergeWorkspace(task, tampered);
    assert.equal(tampGrade.pass, false);
    assert.equal(tampGrade.failureKind, 'unit_test_tampered');

    // 4. 3-Mutant Grader Audit (Mutant 1 = naive union resurrecting deleted hazard; Mutant 2 = take-Ours; Mutant 3 = take-Theirs)
    const mutants = task.buildMutants(task.baseFiles);
    assert.ok(mutants.length >= 3, `Task ${task.id} must define >= 3 mutants`);
    for (let i = 0; i < mutants.length; i++) {
      const mGrade = await gradeGitMergeWorkspace(task, mutants[i]);
      assert.equal(mGrade.pass, false, `Mutant ${i + 1} on ${task.id} must fail 0%`);
      if (i === 0) {
        assert.equal(mGrade.failureKind, 'resurrected_deleted_hazard', `Mutant 1 on ${task.id} must detect resurrected deletion`);
      }
    }
  } finally {
    rmSync(repo.dir, { recursive: true, force: true });
  }
}

console.log(
  `khanna-pierce-diff3-conflict-slice check OK: 10 real 13-file Git merge tasks verified, 30 mutants rejected, Stage-1 (:1:<path>) slicing & 0 false positives verified, planHash=${digest(plan)}`,
);
