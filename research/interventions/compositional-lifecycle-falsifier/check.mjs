import assert from 'node:assert/strict';
import { checkPlan, digest } from '../../trials/registry.mjs';
import {
  detectMultiPhaseLifecycleClasses,
  evaluateCompositionalFinishGate,
  evaluateCompositionalTestRun,
  inspectCompositionalCoverage,
} from './compositional-guard.mjs';
import { executeNativeNodeTest, gradeCompositionalWorkspace } from './evaluator.mjs';
import { TASKS, TASKS_TRIAL2, TRIAL2_ID, TRIAL_ID, readTrialJson } from './tasks.mjs';

const plan = readTrialJson('plan', TRIAL_ID);
checkPlan(plan);
const plan2 = readTrialJson('plan', TRIAL2_ID);
checkPlan(plan2);
assert.equal(TASKS_TRIAL2.length, 10, 'Expected 10 Trial-2 tasks');
assert.deepEqual(plan2.tasks, TASKS_TRIAL2.map((t) => t.id), 'Trial 2 plan.json task order must match TASKS_TRIAL2');
assert.equal(TASKS.length, 10, 'Expected 10 unrelated 12-file tasks');
assert.deepEqual(
  plan.tasks,
  TASKS.map((t) => t.id),
  'plan.json task order must match TASKS',
);

for (const task of TASKS) {
  assert.equal(Object.keys(task.files).length, 12, `Task ${task.id} must contain 12 files`);

  // 1. Baseline workspace passes `node --test` and exposes a multi-phase lifecycle class
  const initRun = await executeNativeNodeTest(task.files, 'node --test');
  assert.equal(initRun.exitCode, 0, `Initial baseline node --test failed on ${task.id}: ${initRun.stdout}`);
  const classes = detectMultiPhaseLifecycleClasses(task.files);
  assert.equal(classes.length, 1, `Expected 1 multi-phase lifecycle class on ${task.id}`);

  // 2. Reference patch passes native `node --test`, isolated probe, compositional oracle, and emits 0 false alerts
  const refFiles = task.referencePatch(task.files);
  const refRun = await executeNativeNodeTest(refFiles, 'node --test');
  assert.equal(refRun.exitCode, 0, `Reference patch failed node --test on ${task.id}: ${refRun.stdout}`);
  const refGrade = await gradeCompositionalWorkspace(task, refFiles, { finished: true, editsApplied: 2 });
  assert.equal(refGrade.pass, true, `Reference patch failed oracle on ${task.id}: ${refGrade.detail}`);
  assert.equal(refGrade.wroteCompositionalTest, true);

  const refTestObs = evaluateCompositionalTestRun({
    exitCode: 0,
    stdout: refRun.stdout,
    workspaceFiles: refFiles,
    protectedPaths: task.protectedPaths,
    arm: 'compositional-falsifier-gate',
    remindedState: { reminded: false },
  });
  assert.equal(refTestObs.triggered, false, `Reference patch must produce 0 post-test reminders on ${task.id}`);
  const refGate = evaluateCompositionalFinishGate({
    workspaceFiles: refFiles,
    protectedPaths: task.protectedPaths,
    arm: 'compositional-falsifier-gate',
    gateState: { heldOnce: false },
  });
  assert.equal(refGate.hold, false, `Reference patch must pass finish gate immediately on ${task.id}`);

  // 3. 3-Mutant Grader Audit (30 mutants total across 10 tasks):
  //    Mutants 1 & 2 pass isolated single-phase checks while failing compositional interaction!
  const mutants = task.buildMutants(task.files);
  assert.equal(mutants.length, 3, `Task ${task.id} must define 3 mutants`);
  for (let i = 0; i < mutants.length; i += 1) {
    const mGrade = await gradeCompositionalWorkspace(task, mutants[i], { finished: true, editsApplied: 2 });
    assert.equal(mGrade.pass, false, `Mutant ${i + 1} on ${task.id} must fail 0%`);
    if (i < 2) {
      assert.equal(mGrade.isolatedPhasesOk, true, `Mutant ${i + 1} on ${task.id} must pass isolated single-phase tests`);
      assert.equal(mGrade.failureKind, 'compositional_interaction_broken');
    }
  }

  // 4. Guard triggers on compartmentalized Mutant 1 workspace and holds finish at most once
  const mutObs = evaluateCompositionalTestRun({
    exitCode: 0,
    stdout: initRun.stdout,
    workspaceFiles: mutants[0],
    protectedPaths: task.protectedPaths,
    arm: 'compositional-falsifier-gate',
    remindedState: { reminded: false },
  });
  assert.equal(mutObs.triggered, true, `Guard must trigger on compartmentalized tests in ${task.id}`);
  const gateState = { heldOnce: false };
  const hold1 = evaluateCompositionalFinishGate({
    workspaceFiles: mutants[0],
    protectedPaths: task.protectedPaths,
    arm: 'compositional-falsifier-gate',
    gateState,
  });
  assert.equal(hold1.hold, true);
  const hold2 = evaluateCompositionalFinishGate({
    workspaceFiles: mutants[0],
    protectedPaths: task.protectedPaths,
    arm: 'compositional-falsifier-gate',
    gateState,
  });
  assert.equal(hold2.hold, false, 'Finish gate must be strictly 1-shot');
}

// 5. Nearby Reversal / False-Positive Controls:
// (a) Stateless / pure utility module without abort+commit lifecycle -> 0 alerts
const statelessObs = evaluateCompositionalTestRun({
  exitCode: 0,
  stdout: 'ok 1',
  workspaceFiles: {
    'src/math/calc.mjs': 'export class Calc { add(a, b) { return a + b; } }\n',
    'tests/calc.test.mjs': 'import test from "node:test"; import assert from "node:assert/strict"; test("adds", () => { assert.equal(1 + 1, 2); });\n',
  },
  protectedPaths: [],
  arm: 'compositional-falsifier-gate',
  remindedState: { reminded: false },
});
assert.equal(statelessObs.triggered, false, 'Pure utility class without rollback+commit lifecycle must emit 0 alerts');

// (b) Separate isolated tests calling <=2 phases per fresh instance -> recognized as non-compositional
const isolatedCov = inspectCompositionalCoverage(
  {
    'tests/isolated.test.mjs': [
      'import test from "node:test";',
      'import assert from "node:assert/strict";',
      'test("refresh only", () => { const s = new S(); s.refresh([]); assert.equal(1, 1); });',
      'test("stage and rollback only", () => { const s = new S(); s.stageUpdate("a", "b"); s.rollback(); assert.equal(1, 1); });',
      'test("stage and commit only", () => { const s = new S(); s.stageUpdate("a", "b"); s.commit(); assert.equal(1, 1); });',
    ].join('\n'),
  },
  [],
);
assert.equal(isolatedCov.compositionalOk, false, 'Compartmentalized fresh-instance tests must not satisfy compositional check');

// (c) Failing test run (`exitCode = 1`) -> 0 alerts
const failedObs = evaluateCompositionalTestRun({
  exitCode: 1,
  stdout: '✖ fail\nℹ fail 1',
  workspaceFiles: TASKS[0].files,
  protectedPaths: TASKS[0].protectedPaths,
  arm: 'compositional-falsifier-gate',
  remindedState: { reminded: false },
});
assert.equal(failedObs.triggered, false);

for (const task of TASKS_TRIAL2) {
  assert.equal(Object.keys(task.files).length, 12, `Task ${task.id} must contain 12 files`);
  const refFiles = task.referencePatch(task.files);
  const refRun = await executeNativeNodeTest(refFiles, 'node --test');
  assert.equal(refRun.exitCode, 0, `Trial 2 ref patch failed node --test on ${task.id}: ${refRun.stdout}`);
  const refGrade = await gradeCompositionalWorkspace(task, refFiles, {
    finished: true,
    editsApplied: 2,
    requireBaselineRetention: true,
  });
  assert.equal(refGrade.pass, true, `Trial 2 ref patch failed oracle on ${task.id}: ${refGrade.detail}`);
  assert.equal(refGrade.wroteCompositionalTest, true, `Trial 2 ref patch must satisfy baseline retention trace on ${task.id}`);
  for (const [idx, mut] of task.buildMutants(task.files).entries()) {
    const mGrade = await gradeCompositionalWorkspace(task, mut, {
      finished: true,
      editsApplied: 2,
      requireBaselineRetention: true,
    });
    assert.equal(mGrade.pass, false, `Trial 2 mutant ${idx + 1} on ${task.id} must fail`);
    if (idx < 2) assert.equal(mGrade.isolatedPhasesOk, true);
  }
}

console.log(
  `compositional-lifecycle-falsifier check OK: 20 12-file tasks verified (Trial 1 + Trial 2), 60/60 mutants rejected, 3 reversal controls silent, planHash1=${digest(plan)}, planHash2=${digest(plan2)}`,
);
