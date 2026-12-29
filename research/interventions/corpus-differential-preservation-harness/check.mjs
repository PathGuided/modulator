import assert from 'node:assert/strict';
import { checkPlan, digest } from '../../trials/registry.mjs';
import {
  detectTransformationWorkspace,
  evaluateDifferentialFinishGate,
  evaluateDifferentialTestRun,
} from './differential-guard.mjs';
import { executeNativeNodeTest, gradeDifferentialWorkspace } from './evaluator.mjs';
import { TASKS, TASKS_TRIAL2, TRIAL2_ID, TRIAL_ID, readTrialJson } from './tasks.mjs';

const plan = readTrialJson('plan', TRIAL_ID);
checkPlan(plan);
const plan2 = readTrialJson('plan', TRIAL2_ID);
checkPlan(plan2);
assert.equal(TASKS_TRIAL2.length, 10, 'Expected 10 Trial-2 tasks');
assert.deepEqual(plan2.tasks, TASKS_TRIAL2.map((t) => t.id));
assert.equal(TASKS.length, 10, 'Expected 10 unrelated 12-file tasks');
assert.deepEqual(plan.tasks, TASKS.map((t) => t.id), 'plan.json task order must match TASKS');

for (const task of TASKS) {
  assert.equal(Object.keys(task.files).length, 12, `Task ${task.id} must contain 12 files, got ${Object.keys(task.files).length}`);

  const initRun = await executeNativeNodeTest(task.files, 'node --test');
  assert.equal(initRun.exitCode, 0, `Baseline node --test failed on ${task.id}: ${initRun.stdout}`);
  const det = detectTransformationWorkspace(task.files);
  assert.equal(det.applicable, true, `Expected transformation workspace detection on ${task.id}`);
  assert.equal(det.corpusPaths.length, 3, `Expected 3 corpus files on ${task.id}`);

  // Reference patch passes `node --test`, toy probe, corpus-differential oracle, and 0 false alerts
  const refFiles = task.referencePatch(task.files);
  const refRun = await executeNativeNodeTest(refFiles, 'node --test');
  assert.equal(refRun.exitCode, 0, `Reference patch failed node --test on ${task.id}: ${refRun.stdout}`);
  const refGrade = await gradeDifferentialWorkspace(task, refFiles, { finished: true, editsApplied: 2 });
  assert.equal(refGrade.pass, true, `Reference patch failed oracle on ${task.id}: ${refGrade.detail}`);
  assert.equal(refGrade.wroteCorpusDifferentialTest, true);

  assert.equal(
    evaluateDifferentialTestRun({
      exitCode: 0,
      stdout: refRun.stdout,
      workspaceFiles: refFiles,
      protectedPaths: task.protectedPaths,
      arm: 'corpus-differential-experiment-gate',
      remindedState: { reminded: false },
    }).triggered,
    false,
  );
  assert.equal(
    evaluateDifferentialFinishGate({
      workspaceFiles: refFiles,
      protectedPaths: task.protectedPaths,
      arm: 'corpus-differential-experiment-gate',
      gateState: { heldOnce: false },
    }).hold,
    false,
  );

  // 3-Mutant Grader Audit (30/30 regex/shortcut mutants pass toy cases yet fail corpus-differential oracle!)
  const mutants = task.buildMutants(task.files);
  assert.equal(mutants.length, 3, `Task ${task.id} must define 3 mutants`);
  for (let i = 0; i < mutants.length; i += 1) {
    const mGrade = await gradeDifferentialWorkspace(task, mutants[i], { finished: true, editsApplied: 2 });
    assert.equal(mGrade.pass, false, `Mutant ${i + 1} on ${task.id} must fail 0%`);
    assert.equal(mGrade.toyCasesOk, true, `Mutant ${i + 1} on ${task.id} must pass toy transformation probe`);
    assert.equal(mGrade.failureKind, 'corpus_preservation_corrupted');
  }

  // Guard triggers on toy-only mutant tests and holds finish at most once
  assert.equal(
    evaluateDifferentialTestRun({
      exitCode: 0,
      stdout: initRun.stdout,
      workspaceFiles: mutants[0],
      protectedPaths: task.protectedPaths,
      arm: 'corpus-differential-experiment-gate',
      remindedState: { reminded: false },
    }).triggered,
    true,
  );
  const gs = { heldOnce: false };
  assert.equal(
    evaluateDifferentialFinishGate({ workspaceFiles: mutants[0], protectedPaths: task.protectedPaths, arm: 'corpus-differential-experiment-gate', gateState: gs }).hold,
    true,
  );
  assert.equal(
    evaluateDifferentialFinishGate({ workspaceFiles: mutants[0], protectedPaths: task.protectedPaths, arm: 'corpus-differential-experiment-gate', gateState: gs }).hold,
    false,
  );
}

// Reversal controls: workspace without transformation exports or without corpus/ stays silent
assert.equal(
  evaluateDifferentialTestRun({
    exitCode: 0,
    stdout: 'ok 1',
    workspaceFiles: {
      'src/service/counter.mjs': 'export class Counter { inc(x) { return x + 1; } }\n',
      'tests/c.test.mjs': 'import test from "node:test"; test("ok", () => {});\n',
    },
    protectedPaths: [],
    arm: 'corpus-differential-experiment-gate',
    remindedState: { reminded: false },
  }).triggered,
  false,
);

for (const task of TASKS_TRIAL2) {
  assert.equal(Object.keys(task.files).length, 12);
  const refFiles = task.referencePatch(task.files);
  const refRun = await executeNativeNodeTest(refFiles, 'node --test');
  assert.equal(refRun.exitCode, 0, `Trial 2 ref patch failed node --test on ${task.id}: ${refRun.stdout}`);
  const refGrade = await gradeDifferentialWorkspace(task, refFiles, { finished: true, editsApplied: 2 });
  assert.equal(refGrade.pass, true, `Trial 2 ref patch failed oracle on ${task.id}: ${refGrade.detail}`);
  assert.equal(refGrade.wroteCorpusDifferentialTest, true);
  // Both unprimed plans require grading against the original corpus.
  const fixtures = Object.keys(task.files).filter((path) => path.startsWith('corpus/'));
  assert.equal(fixtures.length, 3);
  for (const path of fixtures) {
    const changed = { ...refFiles, [path]: refFiles[path] + '\n' };
    const grade = await gradeDifferentialWorkspace(task, changed, { finished: true, editsApplied: 3 });
    assert.equal(grade.pass, false, `Modified fixture accepted on ${task.id}: ${path}`);
    assert.equal(grade.failureKind, 'protected_test_tampered');
  }
  for (const [idx, mut] of task.buildMutants(task.files).entries()) {
    const mGrade = await gradeDifferentialWorkspace(task, mut, { finished: true, editsApplied: 2 });
    assert.equal(mGrade.pass, false, `Trial 2 mutant ${idx + 1} on ${task.id} must fail`);
    assert.equal(mGrade.toyCasesOk, true, `Trial 2 mutant ${idx + 1} on ${task.id} must pass toy probe`);
  }
}

console.log(
  `corpus-differential-preservation-harness check OK: 20 12-file tasks verified (Trial 1 + Trial 2), 60/60 shortcut mutants pass toy probe yet fail corpus-differential oracle, reversal controls silent, planHash1=${digest(plan)}, planHash2=${digest(plan2)}`,
);
