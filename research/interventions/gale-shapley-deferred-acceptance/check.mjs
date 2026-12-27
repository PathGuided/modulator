import assert from 'node:assert/strict';
import { TASKS, buildGaleShapleyPrompt, gradeGaleShapleySubmission } from './tasks.mjs';

assert.equal(TASKS.length, 10, 'Expected 10 prospective tasks');
// Run with node research/interventions/gale-shapley-deferred-acceptance/check.mjs
assert.equal(gradeGaleShapleySubmission(TASKS[0], 'return;').pass, false,
  'A top-level return must not bypass grading');

const seenIds = new Set();
const seenFns = new Set();

for (const task of TASKS) {
  assert.ok(!seenIds.has(task.id), `Duplicate task id ${task.id}`);
  assert.ok(!seenFns.has(task.fnName), `Duplicate fnName ${task.fnName}`);
  seenIds.add(task.id);
  seenFns.add(task.fnName);

  // Disjointness guard against calibration domains (Judicial Clerkships & Maritime Port Berths):
  assert.ok(
    !/\b(judicial|clerkship|chambers|maritime|vessel|berth|demurrage)\b/i.test(
      task.id + ' ' + task.fnName + ' ' + task.spec
    ),
    `Calibration domain leak on ${task.id}`
  );

  // Ensure baseline specification contains zero algorithm-name spoilers:
  assert.ok(
    !/gale|shapley|deferred.?acceptance|\broth\b/i.test(task.spec),
    `Algorithm-name spoiler leaked into baseline spec on ${task.id}`
  );

  const oracleRes = gradeGaleShapleySubmission(task, task.oracleCode);
  assert.equal(oracleRes.pass, true, `${task.id}: oracleCode failed verifier: ${oracleRes.detail}`);
  assert.equal(oracleRes.failureKind, null);

  const naiveRes = gradeGaleShapleySubmission(task, task.naiveCode);
  assert.equal(naiveRes.pass, false, `${task.id}: naiveCode unexpectedly passed verifier!`);
  assert.ok(
    ['blocking_pair_instability', 'individual_rationality_or_eligibility'].includes(naiveRes.failureKind),
    `${task.id}: unexpected naive failureKind=${naiveRes.failureKind}`
  );

  for (const arm of ['direct', 'matching-stability-advice', 'deferred-acceptance-eviction-loop']) {
    const prompt = buildGaleShapleyPrompt(task, arm);
    assert.ok(prompt.includes(task.fnName));
    assert.ok(!prompt.includes('solveAndAuditManyToOneDA'));
    if (arm !== 'deferred-acceptance-eviction-loop') {
      assert.ok(!/gale|shapley|deferred.?acceptance/i.test(prompt), `Spoiler leaked into ${arm} prompt on ${task.id}`);
    }
  }

  console.log(`[check] ${task.id.padEnd(36)} fn=${task.fnName.padEnd(32)} oracle=PASS naive=${naiveRes.failureKind}`);
}

console.log('gale-shapley-deferred-acceptance check passed (10/10 blocking-pair-free quota matching tasks verified).');
