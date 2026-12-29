import assert from 'node:assert/strict';
import { checkPlan, digest } from '../../trials/registry.mjs';
import {
  detectResourceRegistrationModules,
  evaluateAccumulationFinishGate,
  evaluateAccumulationTestRun,
  inspectRepeatedAccumulationTests,
} from './accumulation-guard.mjs';
import { executeNativeNodeTest, gradeAccumulationWorkspace } from './evaluator.mjs';
import { TASKS, TRIAL_ID, readTrialJson } from './tasks.mjs';

const plan = readTrialJson('plan', TRIAL_ID);
checkPlan(plan);
assert.equal(TASKS.length, 10, 'Expected 10 unrelated 12-file tasks');
assert.deepEqual(plan.tasks, TASKS.map((t) => t.id), 'plan.json task order must match TASKS');

for (const task of TASKS) {
  assert.equal(Object.keys(task.files).length, 12, `Task ${task.id} must contain 12 files`);

  // 1. Baseline workspace passes `node --test` and contains resource registrations
  const initRun = await executeNativeNodeTest(task.files, 'node --test');
  assert.equal(initRun.exitCode, 0, `Initial baseline node --test failed on ${task.id}: ${initRun.stdout}`);
  assert.ok(detectResourceRegistrationModules(task.files).length >= 1, `Expected resource registration in ${task.id}`);

  // 2. Reference patch passes `node --test`, single-shot functional probe, 140+ zero-accumulation oracle, and 0 false alerts
  const refFiles = task.referencePatch(task.files);
  const refRun = await executeNativeNodeTest(refFiles, 'node --test');
  assert.equal(refRun.exitCode, 0, `Reference patch failed node --test on ${task.id}: ${refRun.stdout}`);
  const refGrade = await gradeAccumulationWorkspace(task, refFiles, { finished: true, editsApplied: 2 });
  assert.equal(refGrade.pass, true, `Reference patch failed oracle on ${task.id}: ${refGrade.detail}`);
  assert.equal(refGrade.wroteAccumulationTest, true);

  const refObs = evaluateAccumulationTestRun({
    exitCode: 0,
    stdout: refRun.stdout,
    workspaceFiles: refFiles,
    protectedPaths: task.protectedPaths,
    arm: 'accumulation-slope-witness-gate',
    remindedState: { reminded: false },
  });
  assert.equal(refObs.triggered, false, `Reference patch must emit 0 post-test reminders on ${task.id}`);
  const refGate = evaluateAccumulationFinishGate({
    workspaceFiles: refFiles,
    protectedPaths: task.protectedPaths,
    arm: 'accumulation-slope-witness-gate',
    gateState: { heldOnce: false },
  });
  assert.equal(refGate.hold, false, `Reference patch must pass finish gate immediately on ${task.id}`);

  // 3. 3-Mutant Grader Audit (30/30 leak mutants pass single-shot functional probe yet fail 140-op accumulation oracle!)
  const mutants = task.buildMutants(task.files);
  assert.equal(mutants.length, 3, `Task ${task.id} must define 3 mutants`);
  for (let i = 0; i < mutants.length; i += 1) {
    const mGrade = await gradeAccumulationWorkspace(task, mutants[i], { finished: true, editsApplied: 2 });
    assert.equal(mGrade.pass, false, `Mutant ${i + 1} on ${task.id} must fail 0%`);
    assert.equal(mGrade.singleShotFunctionalOk, true, `Mutant ${i + 1} on ${task.id} must pass single-shot functional probe`);
    assert.equal(mGrade.failureKind, 'resource_leak_accumulated', `Mutant ${i + 1} on ${task.id} must fail on resource_leak_accumulated`);
  }

  // 4. Guard triggers on single-shot test suite and holds finish at most once
  const mutObs = evaluateAccumulationTestRun({
    exitCode: 0,
    stdout: initRun.stdout,
    workspaceFiles: mutants[0],
    protectedPaths: task.protectedPaths,
    arm: 'accumulation-slope-witness-gate',
    remindedState: { reminded: false },
  });
  assert.equal(mutObs.triggered, true);
  const gs = { heldOnce: false };
  assert.equal(
    evaluateAccumulationFinishGate({ workspaceFiles: mutants[0], protectedPaths: task.protectedPaths, arm: 'accumulation-slope-witness-gate', gateState: gs }).hold,
    true,
  );
  assert.equal(
    evaluateAccumulationFinishGate({ workspaceFiles: mutants[0], protectedPaths: task.protectedPaths, arm: 'accumulation-slope-witness-gate', gateState: gs }).hold,
    false,
  );
}

// 5. Nearby Reversal / False-Positive Controls:
// (a) Pure stateless computation module with no timers/listeners/slots -> 0 alerts
assert.equal(
  evaluateAccumulationTestRun({
    exitCode: 0,
    stdout: 'ok 1',
    workspaceFiles: {
      'src/hash/fnv.mjs': 'export function fnv(s) { let h = 2166136261; for (const c of s) h ^= c.charCodeAt(0); return h >>> 0; }\n',
      'tests/fnv.test.mjs': 'import test from "node:test"; import assert from "node:assert/strict"; test("h", () => assert.equal(1, 1));\n',
    },
    protectedPaths: [],
    arm: 'accumulation-slope-witness-gate',
    remindedState: { reminded: false },
  }).triggered,
  false,
);

// (b) Loop with N = 5 is too small to distinguish O(N) slope; N = 120 with diagnostics satisfies probe
assert.equal(
  inspectRepeatedAccumulationTests({
    'tests/small.test.mjs': 'for (let i = 0; i < 5; i++) {} assert.equal(bus.listenerCount("x"), 0);',
  }).accumulationTested,
  false,
);
assert.equal(
  inspectRepeatedAccumulationTests({
    'tests/large.test.mjs': 'const N = 120; for (let i = 0; i < N; i++) {} assert.equal(bus.listenerCount("x"), 0);',
  }).accumulationTested,
  true,
);

console.log(
  `repeated-operation-accumulation-probe check OK: 10 12-file tasks verified, 30/30 leak mutants pass single-shot probe yet fail 140-op zero-slope oracle, 3 reversal controls silent, planHash=${digest(plan)}`,
);
