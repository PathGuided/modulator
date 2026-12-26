import assert from 'node:assert/strict';
import {
  TASKS,
  buildShadowPrompt,
  evalFactory,
  gradeShadowSubmission,
  readTrialJson,
} from './tasks.mjs';

const plan = readTrialJson('plan');
assert.deepEqual(plan.tasks, TASKS.map(t => t.id));
assert.equal(TASKS.length, 8);

for (const task of TASKS) {
  const starterLines = task.starterCode.trim().split('\n').length;
  assert.ok(starterLines >= 35 && starterLines <= 110, `${task.id}: starter lines=${starterLines}`);

  // 1. Oracle implementation passes all abort + commit checks
  const oracleGrade = gradeShadowSubmission(task.id, '```js\n' + task.oracleCode + '\n```', false);
  assert.equal(oracleGrade.mark, 'P', `${task.id}: oracle failed (${JSON.stringify(oracleGrade)})`);

  // 2. Unimplemented starter code fails with F (not I)
  const starterGrade = gradeShadowSubmission(task.id, '```js\n' + task.starterCode + '\n```', false);
  assert.equal(starterGrade.mark, 'F', `${task.id}: starter should mark F`);

  // 3. Verify testDriver actually contains at least one mid-operation abort check ({ ok: false } followed by snapshot)
  const oracleTrace = task.testDriver(evalFactory(task.oracleCode, task.fnName));
  const abortChecks = oracleTrace.filter((item, idx) => idx % 2 === 0 && item && item.ok === false);
  assert.ok(abortChecks.length >= 1, `${task.id}: expected >=1 mid-batch abort check`);

  // 4. Cutoff and invalid replies graded properly
  assert.equal(gradeShadowSubmission(task.id, '```js\n' + task.oracleCode + '\n```', true).mark, 'C');
  assert.equal(gradeShadowSubmission(task.id, 'prose without code', false).mark, 'I');
  assert.equal(gradeShadowSubmission(task.id, '```js\nfunction wrongFactory() {}\n```', false).mark, 'I');

  // 5. Prompt check across all 3 arms
  const pDirect = buildShadowPrompt(task.id, 'direct');
  const pRollback = buildShadowPrompt(task.id, 'manual-rollback-advice');
  const pShadow = buildShadowPrompt(task.id, 'shadow-frame-commit');
  assert.ok(pRollback.length > pDirect.length && pShadow.length > pDirect.length);
}

console.log('shadow-paging-commits check.mjs: all 8 transactional oracles, abort-leak detectors, and graders passed.');
