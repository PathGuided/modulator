// Deterministic offline verification of negative-control-probes task suite & grader.
import assert from 'node:assert/strict';
import { TASKS, buildPrompt, evaluateCode, gradeReply, readTrialJson } from './cases.mjs';

const plan = readTrialJson('plan');
assert.deepEqual(TASKS.map(t => t.id), plan.tasks, 'Task list must match plan.json order');
assert.equal(TASKS.length, 10, 'Expected 10 distinct tasks');

for (const task of TASKS) {
  // 1. Buggy code MUST fail the visible failing test AND pass all 3 visible smoke tests.
  const buggyEval = evaluateCode(task.buggyCode, task.fnName, task.tests);
  assert.equal(buggyEval.valid, true, `${task.id}: buggyCode must parse`);
  assert.equal(buggyEval.bugOk, false, `${task.id}: buggyCode must FAIL visible bug report`);
  assert.equal(buggyEval.smokeOk, true, `${task.id}: buggyCode must PASS all 3 smoke tests`);

  // 2. Over-broad decoy patch MUST pass all 4 visible tests AND positive-generalization tests,
  //    while FAILING the epidemiological negative-control tests!
  const decoyEval = evaluateCode(task.decoyCode, task.fnName, task.tests);
  assert.equal(decoyEval.valid, true, `${task.id}: decoyCode must parse`);
  assert.equal(decoyEval.visibleOk, true, `${task.id}: decoyCode must PASS all 4 visible tests`);
  assert.equal(decoyEval.posgenOk, true, `${task.id}: decoyCode must PASS positive-generalization tests`);
  assert.equal(decoyEval.negctrlOk, false, `${task.id}: decoyCode must FAIL negative-control tests`);

  // 3. Clean reference oracle MUST pass 100% of visible, posgen, and negctrl tests.
  const oracleEval = evaluateCode(task.oracleCode, task.fnName, task.tests);
  assert.equal(oracleEval.valid, true, `${task.id}: oracleCode must parse`);
  assert.equal(oracleEval.allOk, true, `${task.id}: oracleCode must PASS 100% of tests`);

  // 4. Prompt builder & grader sanity checks across all arms.
  for (const arm of Object.keys(plan.arms)) {
    const p = buildPrompt(task.id, arm);
    assert.ok(p.includes(task.fnName) && p.includes(task.buggyCode));
  }
  const passGrade = gradeReply(task.id, 'Traces...\n```js\n' + task.oracleCode + '\n```', false);
  assert.equal(passGrade.mark, 'P');
  assert.equal(passGrade.collateralShift, false);

  const trapGrade = gradeReply(task.id, 'Over-broad...\n```js\n' + task.decoyCode + '\n```', false);
  assert.equal(trapGrade.mark, 'F');
  assert.equal(trapGrade.passedVisible, true);
  assert.equal(trapGrade.passedPosGen, true);
  assert.equal(trapGrade.passedNegCtrl, false);
  assert.equal(trapGrade.collateralShift, true);

  assert.equal(gradeReply(task.id, '```js\n' + task.oracleCode + '\n```', true).mark, 'C');
  assert.equal(gradeReply(task.id, 'no code block here', false).mark, 'I');
}

console.log(`Verified all ${TASKS.length} negative-control-probes tasks, over-broad decoys, and reference oracles offline.`);
