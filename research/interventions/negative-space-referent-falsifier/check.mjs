import assert from 'node:assert/strict';
import { checkPlan, digest } from '../../trials/registry.mjs';
import {
  detectTwoStageReferentResolver,
  evaluateNegativeSpaceFinishGate,
  evaluateNegativeSpaceTestRun,
} from './negative-space-guard.mjs';
import { executeNativeNodeTest, gradeNegativeSpaceWorkspace } from './evaluator.mjs';
import { TASKS, TASKS_TRIAL2, TRIAL2_ID, TRIAL_ID, readTrialJson } from './tasks.mjs';

const plan = readTrialJson('plan', TRIAL_ID);
checkPlan(plan);
const plan2 = readTrialJson('plan', TRIAL2_ID);
checkPlan(plan2);
assert.equal(TASKS_TRIAL2.length, 10);
assert.deepEqual(plan2.tasks, TASKS_TRIAL2.map((t) => t.id));
assert.equal(TASKS.length, 10, 'Expected 10 unrelated 12-file tasks');
assert.deepEqual(plan.tasks, TASKS.map((t) => t.id), 'plan.json task order must match TASKS');

for (const task of TASKS) {
  assert.equal(Object.keys(task.files).length, 12, `Task ${task.id} must contain 12 files, got ${Object.keys(task.files).length}`);

  const initRun = await executeNativeNodeTest(task.files, 'node --test');
  assert.equal(initRun.exitCode, 0, `Baseline node --test failed on ${task.id}: ${initRun.stdout}`);

  // Reference patch passes `node --test`, happy+malformed probe, negative-space oracle, and 0 false alerts
  const refFiles = task.referencePatch(task.files);
  const det = detectTwoStageReferentResolver(refFiles);
  assert.equal(det.applicable, true, `Expected two-stage referent resolver detection on ${task.id}`);

  const refRun = await executeNativeNodeTest(refFiles, 'node --test');
  assert.equal(refRun.exitCode, 0, `Reference patch failed node --test on ${task.id}: ${refRun.stdout}`);
  const refGrade = await gradeNegativeSpaceWorkspace(task, refFiles, { finished: true, editsApplied: 2 });
  assert.equal(refGrade.pass, true, `Reference patch failed oracle on ${task.id}: ${refGrade.detail}`);
  assert.equal(refGrade.wroteNegativeSpaceTwinTest, true, `Reference patch test on ${task.id} must satisfy twin check`);

  assert.equal(
    evaluateNegativeSpaceTestRun({
      exitCode: 0,
      stdout: refRun.stdout,
      workspaceFiles: refFiles,
      protectedPaths: task.protectedPaths,
      arm: 'negative-space-twin-witness-gate',
      remindedState: { reminded: false },
    }).triggered,
    false,
  );
  assert.equal(
    evaluateNegativeSpaceFinishGate({
      workspaceFiles: refFiles,
      protectedPaths: task.protectedPaths,
      arm: 'negative-space-twin-witness-gate',
      gateState: { heldOnce: false },
    }).hold,
    false,
  );

  // 3-Mutant Grader Audit (30/30 mutants pass happy+malformed probe yet fail negative-space oracle!)
  const mutants = task.buildMutants(task.files);
  assert.equal(mutants.length, 3, `Task ${task.id} must define 3 mutants`);
  for (let i = 0; i < mutants.length; i += 1) {
    const mGrade = await gradeNegativeSpaceWorkspace(task, mutants[i], { finished: true, editsApplied: 2 });
    assert.equal(mGrade.pass, false, `Mutant ${i + 1} on ${task.id} must fail 0%`);
    assert.equal(mGrade.happyAndMalformedOk, true, `Mutant ${i + 1} on ${task.id} must pass happy+malformed probe: ${mGrade.detail}`);
    assert.equal(mGrade.failureKind, 'negative_space_referent_conflated');
  }

  // Guard triggers on mutant workspace without twin tests and holds finish at most once
  assert.equal(
    evaluateNegativeSpaceTestRun({
      exitCode: 0,
      stdout: initRun.stdout,
      workspaceFiles: mutants[0],
      protectedPaths: task.protectedPaths,
      arm: 'negative-space-twin-witness-gate',
      remindedState: { reminded: false },
    }).triggered,
    true,
  );
  const gs = { heldOnce: false };
  assert.equal(
    evaluateNegativeSpaceFinishGate({
      workspaceFiles: mutants[0],
      protectedPaths: task.protectedPaths,
      arm: 'negative-space-twin-witness-gate',
      gateState: gs,
    }).hold,
    true,
  );
  assert.equal(
    evaluateNegativeSpaceFinishGate({
      workspaceFiles: mutants[0],
      protectedPaths: task.protectedPaths,
      arm: 'negative-space-twin-witness-gate',
      gateState: gs,
    }).hold,
    false,
  );
}

// Reversal controls (>=3 unrelated workspaces stay 100% silent)
const reversalWorkspaces = [
  {
    'src/math/stats.mjs': 'export function mean(xs) { return xs.reduce((a, b) => a + b, 0) / xs.length; }\n',
    'tests/stats.test.mjs': 'import test from "node:test"; test("ok", () => {});\n',
  },
  {
    'src/parser/int.mjs': 'export function parseDigits(s) { return /^[0-9]+$/.test(s) ? Number(s) : "INVALID_NUMBER"; }\n',
    'tests/int.test.mjs': 'import test from "node:test"; test("ok", () => {});\n',
  },
  {
    'src/cache/lru.mjs': 'export class Lru { constructor() { this.m = new Map(); } get(k) { return this.m.get(k); } }\n',
    'tests/lru.test.mjs': 'import test from "node:test"; test("ok", () => {});\n',
  },
];
for (const ws of reversalWorkspaces) {
  assert.equal(detectTwoStageReferentResolver(ws).applicable, false);
  assert.equal(
    evaluateNegativeSpaceTestRun({
      exitCode: 0,
      stdout: 'ok 1',
      workspaceFiles: ws,
      protectedPaths: [],
      arm: 'negative-space-twin-witness-gate',
      remindedState: { reminded: false },
    }).triggered,
    false,
  );
}

for (const task of TASKS_TRIAL2) {
  assert.equal(Object.keys(task.files).length, 12);
  const refFiles = task.referencePatch(task.files);
  const refRun = await executeNativeNodeTest(refFiles, 'node --test');
  assert.equal(refRun.exitCode, 0, `Trial 2 ref patch failed node --test on ${task.id}: ${refRun.stdout}`);
  const refGrade = await gradeNegativeSpaceWorkspace(task, refFiles, {
    finished: true,
    editsApplied: 2,
    strictTwinMode: true,
  });
  assert.equal(refGrade.pass, true, `Trial 2 ref patch failed oracle on ${task.id}: ${refGrade.detail}`);
  assert.equal(refGrade.wroteNegativeSpaceTwinTest, true, `Trial 2 ref patch must satisfy strict twin coverage on ${task.id}`);
  for (const [idx, mut] of task.buildMutants(task.files).entries()) {
    const mGrade = await gradeNegativeSpaceWorkspace(task, mut, {
      finished: true,
      editsApplied: 2,
      strictTwinMode: true,
    });
    assert.equal(mGrade.pass, false, `Trial 2 mutant ${idx + 1} on ${task.id} must fail`);
    assert.equal(mGrade.happyAndMalformedOk, true);
  }
}

console.log(
  `negative-space-referent-falsifier check OK: 20 12-file tasks verified (Trial 1 + Trial 2), 60/60 negative-space mutants pass happy+malformed probe yet fail semantic-referent oracle, 3 reversal controls silent, planHash1=${digest(plan)}, planHash2=${digest(plan2)}`,
);
