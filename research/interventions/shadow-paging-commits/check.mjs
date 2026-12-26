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

  // A driver that only aborts can accept a method that always rejects.
  const oracleTrace = task.testDriver(evalFactory(task.oracleCode, task.fnName));
  const results = oracleTrace.filter((_, idx) => idx % 2 === 0);
  assert.ok(results.some(r => r.ok === false), `${task.id}: expected an abort`);
  assert.ok(results.some(r => r.ok === true), `${task.id}: expected a commit`);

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

// The recorded shard trial never placed S2. Keep its limits reproducible.
const shard = TASKS.find(t => t.id === 'shard-ring-migration');
const factory = evalFactory(shard.oracleCode, shard.fnName);
const recorded = shard.testDriver(factory, { recordedSetup: true });
assert.deepEqual([recorded[0].ok, recorded[2].ok], [false, false]);
assert.equal(recorded[1].shards.S2, undefined);

const [abort, beforeCommit, commit, afterCommit] = shard.testDriver(factory);
assert.equal(abort.ok, false);
assert.equal(beforeCommit.shards.S1.primaryNode, 'N1');
assert.equal(beforeCommit.shards.S2.primaryNode, 'N2');
assert.equal(beforeCommit.nodes.N4.peakGb, 0);
assert.equal(commit.ok, true);
assert.equal(afterCommit.shards.S1.primaryNode, 'N2');
assert.equal(afterCommit.shards.S2.primaryNode, 'N4');

console.log('shadow-paging-commits check.mjs: all 8 transactional oracles, abort-leak detectors, and graders passed.');
