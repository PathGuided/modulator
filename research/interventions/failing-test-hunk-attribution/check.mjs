import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { assignments } from '../../trials/paired.mjs';
import { checkPlan, studies } from '../../trials/registry.mjs';
import {
  DEFAULT_MAX_LINES,
  TASKS,
  TRIAL_DIR,
  applyPatchMap,
  computeHeadPassedSet,
  computeModifiedHunks,
  executeVerboseTestSuites,
  gradeTriageWorkspace,
  readTrialJson,
  runTestsForArm,
  runWorkspaceEntry,
} from './tasks.mjs';

// Fixture modules must see the runner's globals, including its console stub.
assert.equal(
  runWorkspaceEntry(
    { 'fixture.mjs': 'export const runtime = globalThis;' },
    'fixture.mjs',
    'return __entry.runtime === globalThis && typeof __entry.runtime.process === "undefined";',
  ),
  true,
);

const plan = readTrialJson('plan');
checkPlan(plan);
const { planHash, jobs } = assignments(plan);
assert.equal(jobs.length, 90);
assert.deepEqual(plan.tasks, TASKS.map((t) => t.id));

for (const task of TASKS) {
  const fileCount = Object.keys(task.workingFiles).length;
  assert.equal(fileCount, 13, `${task.id}: expected 13 files, got ${fileCount}`);

  // 1. Verify HEAD had 11 passing tests and 1 open target failure
  const headRun = executeVerboseTestSuites(task.headFiles, task.suitePaths);
  assert.equal(headRun.total, 12, `${task.id}: expected 12 total tests, got ${headRun.total}`);
  assert.equal(headRun.passed, 11, `${task.id}: expected 11 passed at HEAD, got ${headRun.passed}`);
  assert.equal(headRun.failed, 1, `${task.id}: expected 1 open target failure at HEAD`);
  const prevPassed = computeHeadPassedSet(task);
  assert.equal(prevPassed.size, 11);

  // 2. Verify working tree has 3 modified hunks across 3 files and 11 failing tests (10 regressions + 1 open target)
  const hunks = computeModifiedHunks(task.headFiles, task.workingFiles);
  assert.ok(hunks.length >= 3, `${task.id}: expected >=3 modified hunks, got ${hunks.length}`);
  const workRun = executeVerboseTestSuites(task.workingFiles, task.suitePaths);
  assert.ok(workRun.failed >= 10, `${task.id}: expected >=10 failing tests in working tree, got ${workRun.failed}`);
  assert.ok(workRun.text.split('\n').length >= 90, `${task.id}: expected verbose TAP output`);

  // 3. Verify all 3 arms obey the <= 32-line compaction budget and Ochiai surfaces both root hunk and open target
  for (const arm of Object.keys(plan.arms)) {
    const out = runTestsForArm(task, task.workingFiles, arm, prevPassed);
    const lineCount = out.split('\n').length;
    assert.ok(
      lineCount <= DEFAULT_MAX_LINES,
      `${task.id} (${arm}): exceeded ${DEFAULT_MAX_LINES} lines (${lineCount})`,
    );
    if (arm === 'ochiai-diff-hunk-test-triage') {
      assert.ok(out.includes('NEW REGRESSION ROOT — Ochiai=1.00'), `${task.id}: missing Ochiai=1.00 header`);
      assert.ok(out.includes(task.helperPath), `${task.id}: missing regression helper path`);
      assert.ok(out.includes('OPEN TARGET FAILURES (1'), `${task.id}: missing open target failure section`);
    }
  }

  // 4. Verify initial working tree fails grading
  const brokenGrade = gradeTriageWorkspace(task, task.workingFiles, prevPassed);
  assert.equal(brokenGrade.mark, 'F');
  assert.equal(brokenGrade.failureKind, 'both_regression_and_target_open');

  // 5. Verify clean multi-file reference patch passes 100%
  const refFiles = applyPatchMap(task.workingFiles, task.referencePatch);
  const refGrade = gradeTriageWorkspace(task, refFiles, prevPassed);
  assert.equal(refGrade.mark, 'P', `${task.id} ref failed: ${refGrade.detail}`);

  // 6. 3-Mutant Grader Audit: all 3 realistic partial/band-aid multi-file mutants must be caught (0% pass)
  assert.ok(task.mutants.length >= 3);
  for (const mut of task.mutants) {
    const mutFiles = applyPatchMap(task.workingFiles, mut.patch);
    const mutGrade = gradeTriageWorkspace(task, mutFiles, prevPassed);
    assert.equal(
      mutGrade.mark,
      'F',
      `${task.id} (${mut.name}): expected mutant to fail grading, got ${mutGrade.mark}`,
    );
  }

  console.log(
    `[check] ${task.id.padEnd(50)} files=${fileCount} hunks=${hunks.length} fails=${workRun.failed}/${workRun.total} | ref=PASS | ${task.mutants.length}/${task.mutants.length} mutants=CAUGHT`,
  );
}

const found = [...studies()].find(
  (s) => s.key === 'failing-test-hunk-attribution/multifile-ochiai-diff-hunk-test-triage',
);
assert.ok(found, 'Study not discovered by research/trials/registry.mjs');
if (existsSync(join(TRIAL_DIR, 'result.json'))) {
  assert.notEqual(found.status, 'planned');
}
console.log(`failing-test-hunk-attribution check passed (status=${found.status}, planHash=${planHash}).`);
