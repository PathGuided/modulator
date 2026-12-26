import assert from 'node:assert/strict';
import { TASKS, buildBloomSketchPrompt, gradeBloomSketchSubmission } from './tasks.mjs';

assert.equal(TASKS.length, 10, 'Expected 10 prospective tasks');
// Run with node research/interventions/bloom-sketch-one-sided-soundness/check.mjs
assert.equal(gradeBloomSketchSubmission(TASKS[0], 'return {};').pass, false,
  'A top-level return must not bypass grading');

const seenIds = new Set();
const seenFns = new Set();

for (const task of TASKS) {
  assert.ok(!seenIds.has(task.id), `Duplicate task id ${task.id}`);
  assert.ok(!seenFns.has(task.fnName), `Duplicate fnName ${task.fnName}`);
  seenIds.add(task.id);
  seenFns.add(task.fnName);

  // Disjointness guard against calibration domains (SMTP Hard-Bounce Suppression & Webhook Nonce Replay Guard):
  assert.ok(
    !/\b(smtp|bounce|newsletter|nonce|webhook)\b/i.test(task.id + ' ' + task.fnName + ' ' + task.spec),
    `Calibration domain leak on ${task.id}`
  );

  // Ensure baseline specification contains zero named-paper spoilers:
  assert.ok(
    !/kirsch|mitzenmacher|cormode|muthukrishnan|count-?min/i.test(task.spec),
    `Algorithm-name spoiler leaked into baseline spec on ${task.id}`
  );

  // A submission can use the same variable names as the grader.
  const oracleRes = gradeBloomSketchSubmission(task, 'const out = 1;\n' + task.oracleCode);
  assert.equal(oracleRes.pass, true, `${task.id}: oracleCode failed 2-realm verifier: ${oracleRes.detail}`);
  assert.equal(oracleRes.failureKind, null);

  const naiveRes = gradeBloomSketchSubmission(task, task.naiveCode);
  assert.equal(naiveRes.pass, false, `${task.id}: naiveCode unexpectedly passed 2-realm verifier!`);
  assert.ok(
    [
      'false_negative_corruption',
      'false_positive_unverified',
      'shield_bypass_excessive_io',
      'sketch_memory_or_format_violation',
    ].includes(naiveRes.failureKind),
    `${task.id}: unexpected naive failureKind=${naiveRes.failureKind}`
  );

  for (const arm of ['direct', 'probabilistic-filter-advice', 'kirsch-one-sided-polarity-shield']) {
    const prompt = buildBloomSketchPrompt(task, arm);
    assert.ok(prompt.includes(task.fnName));
    assert.ok(!prompt.includes('createCountingBloomBuffer'));
    if (arm !== 'kirsch-one-sided-polarity-shield') {
      assert.ok(!/kirsch|mitzenmacher|cormode/i.test(prompt), `Spoiler leaked into ${arm} prompt on ${task.id}`);
    }
  }

  console.log(`[check] ${task.id.padEnd(38)} fn=${task.fnName.padEnd(35)} oracle=PASS naive=${naiveRes.failureKind}`);
}

console.log('bloom-sketch-one-sided-soundness check passed (10/10 two-realm rehydrated sketch tasks verified).');
