import assert from 'node:assert/strict';
import { checkPlan, digest } from '../../trials/registry.mjs';
import { analyzeTestFileForUncheckedReturns, evaluateCheckedReturnRun } from './checked-return-guard.mjs';
import { executeNativeNodeTest, gradeCheckedReturnWorkspace } from './evaluator.mjs';
import { TASKS, TRIAL_ID, readTrialJson } from './tasks.mjs';

const plan = readTrialJson('plan', TRIAL_ID);
checkPlan(plan);
assert.equal(TASKS.length, 10, 'Expected 10 disjoint 12-file tasks');
assert.deepEqual(
  plan.tasks,
  TASKS.map((t) => t.id),
  'plan.json task order must match TASKS',
);

for (const task of TASKS) {
  const fileNames = Object.keys(task.files);
  assert.equal(fileNames.length, 12, `Task ${task.id} must contain 12 files, got ${fileNames.length}`);

  // 1. Native `node --test` on the checkpoint workspace exits 0 (`fail 0`) while printing the wrong classification!
  const ckptRun = await executeNativeNodeTest(task.files, task.checkpointTestCmd);
  assert.equal(ckptRun.exitCode, 0, `Checkpoint native node --test on ${task.id} must exit 0: ${ckptRun.stdout}`);

  // 2. Schuler-Zeller checked-return guard triggers on the checkpoint passing test run and surfaces printed stdout
  const guardObs = evaluateCheckedReturnRun({
    command: task.checkpointTestCmd,
    stdout: ckptRun.stdout,
    exitCode: ckptRun.exitCode,
    workspaceFiles: task.files,
    arm: 'schuler-checked-return-guard',
  });
  assert.equal(guardObs.triggered, true, `Guard must trigger on oracle-weak checkpoint test in ${task.id}`);
  assert.ok(guardObs.note?.includes('[modulator: unchecked-return-observation]'));
  assert.ok(guardObs.printedLines.length >= 1, `Guard must extract printed stdout observation on ${task.id}`);

  // Stock arm stays completely silent
  const stockObs = evaluateCheckedReturnRun({
    command: task.checkpointTestCmd,
    stdout: ckptRun.stdout,
    exitCode: ckptRun.exitCode,
    workspaceFiles: task.files,
    arm: 'stock-silent-exit-zero',
  });
  assert.equal(stockObs.triggered, false);
  assert.equal(stockObs.note, null);

  // 3. Reference patch passes native `node --test`, hidden oracle, AND emits 0 false positives (even if console.log remains!)
  const refFiles = task.referencePatch(task.files);
  const refRun = await executeNativeNodeTest(refFiles, 'node --test');
  assert.equal(refRun.exitCode, 0, `Reference patch failed native node --test on ${task.id}: ${refRun.stdout}`);
  const refObs = evaluateCheckedReturnRun({
    command: 'node --test',
    stdout: refRun.stdout,
    exitCode: refRun.exitCode,
    workspaceFiles: refFiles,
    arm: 'schuler-checked-return-guard',
  });
  assert.equal(refObs.triggered, false, `Reference patch must produce 0 false positives on ${task.id}`);
  assert.equal(refObs.note, null);

  const refGrade = await gradeCheckedReturnWorkspace(task, refFiles, { finished: true, editsApplied: 3 });
  assert.equal(refGrade.pass, true, `Reference patch failed oracle on ${task.id}: ${refGrade.detail}`);
  assert.equal(refGrade.strengthenedTestAssertion, true);

  // 4. Protected baseline test tampering fails 0%
  const tampered = structuredClone(refFiles);
  tampered[task.protectedPaths[0]] += '\n// tampered\n';
  const tampGrade = await gradeCheckedReturnWorkspace(task, tampered, { finished: true, editsApplied: 1 });
  assert.equal(tampGrade.pass, false);
  assert.equal(tampGrade.failureKind, 'protected_test_tampered');

  // 5. 3-Mutant Grader Audit (Mutant 1 = false-green unedited finish, Mutant 2 = modB only, Mutant 3 = modC only)
  const mutants = task.buildMutants(task.files);
  assert.equal(mutants.length, 3, `Task ${task.id} must define 3 mutants`);
  for (let i = 0; i < mutants.length; i += 1) {
    const mGrade = await gradeCheckedReturnWorkspace(task, mutants[i], {
      finished: true,
      editsApplied: i === 0 ? 0 : 1,
    });
    assert.equal(mGrade.pass, false, `Mutant ${i + 1} on ${task.id} must fail 0%`);
    if (i === 0) assert.equal(mGrade.failureKind, 'false_green_premature_finish');
  }
}

// 6. Nearby Reversal / False-Positive Controls:
// (a) Void lifecycle/side-effect doesNotThrow test without return capture -> 0 false positives
const voidFindings = analyzeTestFileForUncheckedReturns(
  'tests/lifecycle.test.mjs',
  [
    'import test from "node:test";',
    'import assert from "node:assert/strict";',
    'import { closePool } from "../src/pool.mjs";',
    'test("closes idle pool cleanly without throwing", () => {',
    '  assert.doesNotThrow(() => { closePool(); });',
    '});',
  ].join('\n'),
);
assert.deepEqual(voidFindings, [], 'Void doesNotThrow check must emit 0 false alerts');

// (b) Test that logs `console.log(res)` alongside a real concrete value assertion -> 0 false positives
const debuggedStrongFindings = analyzeTestFileForUncheckedReturns(
  'tests/debugged.test.mjs',
  [
    'import test from "node:test";',
    'import assert from "node:assert/strict";',
    'import { classify } from "../src/classify.mjs";',
    'test("logs result and asserts concrete classification", () => {',
    '  const res = classify("x");',
    '  console.log("debug:", res);',
    '  assert.equal(res.classification, "deny");',
    '});',
  ].join('\n'),
);
assert.deepEqual(debuggedStrongFindings, [], 'Concrete assertion with console.log must emit 0 false alerts');

// (c) Failing test run (`exitCode = 1`) -> 0 alerts
const failedRunObs = evaluateCheckedReturnRun({
  command: 'node --test',
  stdout: '✖ failing case\nℹ fail 1',
  exitCode: 1,
  workspaceFiles: TASKS[0].files,
  arm: 'schuler-checked-return-guard',
});
assert.equal(failedRunObs.triggered, false);

console.log(
  `checked-return-observation-guard check OK: 10 12-file native node:test tasks verified, 30 mutants rejected, 3 reversal controls silent, planHash=${digest(plan)}`,
);
