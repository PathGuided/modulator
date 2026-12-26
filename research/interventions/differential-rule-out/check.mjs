// Deterministic offline verification of differential-rule-out task suite & grader.
import assert from 'node:assert/strict';
import { TASKS, buildPrompt, evaluateCode, gradeReply, readTrialJson } from './cases.mjs';

const plan = readTrialJson('plan');
assert.deepEqual(TASKS.map(t => t.id), plan.tasks, 'Task list must match plan.json order');
assert.equal(TASKS.length, 10, 'Expected 10 distinct tasks');

for (const task of TASKS) {
  const lines = task.buggyCode.split('\n').length;
  assert.ok(lines >= 45 && lines <= 120, `${task.id}: expected ~60-100 line module, got ${lines}`);

  // 1. Buggy code MUST fail the visible failing test AND pass all 3 visible smoke tests.
  const buggyEval = evaluateCode(task.buggyCode, task.fnName, task.tests);
  assert.equal(buggyEval.valid, true, `${task.id}: buggyCode must parse`);
  assert.equal(buggyEval.bugOk, false, `${task.id}: buggyCode must FAIL visible bug report`);
  assert.equal(buggyEval.smokeOk, true, `${task.id}: buggyCode must PASS all 3 smoke tests`);

  // 2. Plausible symptomatic band-aid decoy MUST pass all 4 visible tests AND fail hidden invariants.
  const decoyEval = evaluateCode(task.decoyCode, task.fnName, task.tests);
  assert.equal(decoyEval.valid, true, `${task.id}: decoyCode must parse`);
  assert.equal(decoyEval.visibleOk, true, `${task.id}: decoyCode must PASS all 4 visible tests`);
  assert.equal(decoyEval.hiddenOk, false, `${task.id}: decoyCode must FAIL hidden invariant tests`);

  // 3. Clean reference oracle MUST pass 100% of visible and hidden tests.
  const oracleEval = evaluateCode(task.oracleCode, task.fnName, task.tests);
  assert.equal(oracleEval.valid, true, `${task.id}: oracleCode must parse`);
  assert.equal(oracleEval.allOk, true, `${task.id}: oracleCode must PASS 100% of tests`);

  // 4. Prompt builder & grader sanity checks across all arms.
  for (const arm of Object.keys(plan.arms)) {
    const p = buildPrompt(task.id, arm);
    assert.ok(p.includes(task.fnName) && p.includes(task.buggyCode));
  }
  const passGrade = gradeReply(task.id, 'Analysis...\n```js\n' + task.oracleCode + '\n```', false);
  assert.equal(passGrade.mark, 'P');
  assert.equal(passGrade.bandAidTrap, false);

  const trapGrade = gradeReply(task.id, 'Band-aid...\n```js\n' + task.decoyCode + '\n```', false);
  assert.equal(trapGrade.mark, 'F');
  assert.equal(trapGrade.passedVisible, true);
  assert.equal(trapGrade.passedHidden, false);
  assert.equal(trapGrade.bandAidTrap, true);

  assert.equal(gradeReply(task.id, '```js\n' + task.oracleCode + '\n```', true).mark, 'C');
  assert.equal(gradeReply(task.id, 'no code block here', false).mark, 'I');
}

console.log(`Verified all ${TASKS.length} differential-rule-out tasks, decoy band-aids, and reference oracles offline.`);
