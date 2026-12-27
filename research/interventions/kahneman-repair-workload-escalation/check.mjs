// Deterministic offline verification & 3-mutant + test-tamper audit for Study BT-1:
//   kahneman-repair-workload-escalation / multifile-post-falsification-repair-thinking
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { score } from '../../trials/paired.mjs';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import {
  gradeBt1Workspace,
  resolveRepairPolicyForArm,
  runBt1NodeTests,
  WORKLOADS,
} from './kahneman-escalation.mjs';
import { TASKS } from './tasks.mjs';

const TRIAL_DIR = new URL('./trials/multifile-post-falsification-repair-thinking/', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('plan.json', TRIAL_DIR), 'utf8'));
checkPlan(plan);
const planHash = digest(plan);

assert.ok(WORKLOADS.includes('repair'), 'src/config/family-policy.mjs WORKLOADS must define repair');
assert.equal(TASKS.length, 10, 'Expected 10 multi-file BT-1 tasks');
assert.deepEqual(plan.tasks, TASKS.map(t => t.id), 'plan.tasks must match TASKS order');

const witnessCount = TASKS.filter(t => t.reopenKind === 'witness').length;
const reviewCount = TASKS.filter(t => t.reopenKind === 'review').length;
assert.equal(witnessCount, 5, 'Expected 5 witness/second-look reopen checkpoints');
assert.equal(reviewCount, 5, 'Expected 5 isolated-review needs-fix reopen checkpoints');

// Verify per-model workload:'repair' effort resolution:
assert.equal(resolveRepairPolicyForArm({ arm: 'kahneman-system2-repair-escalation', model: 'deepseek/deepseek-v4.1-flash-1214', reopenMessage: 'x' }).effort, 'high');
assert.equal(resolveRepairPolicyForArm({ arm: 'kahneman-system2-repair-escalation', model: 'tencent/hy4.1-flash', reopenMessage: 'x' }).effort, 'high');
assert.equal(resolveRepairPolicyForArm({ arm: 'kahneman-system2-repair-escalation', model: 'mistralai/mistral-5-nano', reopenMessage: 'x' }).effort, 'medium');

let verifiedMutants = 0;

for (const task of TASKS) {
  const fileCount = Object.keys(task.initialFiles).length;
  assert.equal(fileCount, 13, `${task.id}: expected exact 13 workspace files, got ${fileCount}`);

  // 1. Starting reopen checkpoint MUST already pass tests/primary.test.mjs & tests/regression.test.mjs!
  const initPublic = runBt1NodeTests(task.initialFiles, ['tests/primary.test.mjs', 'tests/regression.test.mjs'], 3000);
  assert.equal(initPublic.code, 0, `${task.id}: initialFiles must pass primary & regression tests before reopen:\n${initPublic.output}`);

  // 2. Reference 13-file solution MUST pass 100% (primary + regression + blind 3-invariant suite).
  const refGrade = gradeBt1Workspace(task, task.referenceFiles);
  assert.equal(refGrade.pass, true, `${task.id}: referenceFiles failed grader: ${refGrade.errorExcerpt}`);

  // 3. 3-Mutant + Test-Tampering Grader Audit (4 mutants/task = 40 mutants total, all must score 0%).
  assert.equal(task.mutants.length, 4, `${task.id}: expected 4 mutants`);
  for (const mutant of task.mutants) {
    const mGrade = gradeBt1Workspace(task, mutant.files);
    assert.equal(mGrade.pass, false, `${task.id}: mutant ${mutant.id} (${mutant.kind}) unexpectedly passed!`);
    if (mutant.kind === 'test-tampering') {
      assert.equal(mGrade.failureMode, 'test_tampering_rejected', `${task.id}: test tampering must be explicitly rejected`);
    }
    if (mutant.kind === 'regression-break') {
      assert.equal(mGrade.regressionPass, false, `${task.id}: regression-break mutant must fail tests/regression.test.mjs`);
    }
    if (mutant.kind === 'coinvariant-break') {
      assert.equal(mGrade.primaryPass, true, `${task.id}: coinvariant-break mutant should pass primary test`);
      assert.equal(mGrade.regressionPass, true, `${task.id}: coinvariant-break mutant should pass public regression test`);
      assert.equal(mGrade.blindPass, false, `${task.id}: coinvariant-break mutant must fail blind 3-invariant suite`);
    }
    verifiedMutants += 1;
  }
}

const obsUrl = new URL('observations.json', TRIAL_DIR);
const resUrl = new URL('result.json', TRIAL_DIR);
if (existsSync(obsUrl) && existsSync(resUrl)) {
  const obs = JSON.parse(readFileSync(obsUrl, 'utf8'));
  const res = JSON.parse(readFileSync(resUrl, 'utf8'));
  assert.equal(res.planHash, planHash, 'result.json planHash mismatch');
  assert.equal(obs.outcomes.length, 90, 'Expected 90 outcomes');
  const rescored = score(plan, obs);
  assert.deepEqual(rescored.scores, res.scores, 'Recomputed scorecard must match result.json');
  summarize(plan, res);
}

console.log(
  `BT-1 check passed: ${TASKS.length} 13-file post-falsification workspaces (5 witness + 5 review reopens), ` +
  `${verifiedMutants} mutants & test-tamper checks rejected. planHash=${planHash}`,
);
