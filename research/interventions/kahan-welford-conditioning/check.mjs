import assert from 'node:assert/strict';
import { TASKS, buildNumericalPrompt, gradeNumericalSubmission } from './tasks.mjs';

assert.equal(TASKS.length, 10, 'Expected 10 prospective IEEE-754 numerical conditioning tasks');

assert.equal(gradeNumericalSubmission(TASKS[0], 'return true;').pass, false, 'Top-level return skipped verification');

const ewma = TASKS.find(t => t.id === 'ewma-bollinger-band-scorer');
const flat = `function createEwmaAnomalyScorer() {
  let count = 0;
  return { step(x) {
    return { count: ++count, mean: x, variance: 0, stdDev: 0, upperBand: x, lowerBand: x, zScore: 0 };
  } };
}`;
assert.equal(gradeNumericalSubmission(ewma, flat).failureKind, 'catastrophic_cancellation',
  'A constant zero variance is shift invariant but wrong for a varying stream');

const seen = new Set();
for (const task of TASKS) {
  assert.ok(!seen.has(task.id), `Duplicate task id ${task.id}`);
  seen.add(task.id);

  // Disjointness guard against calibration domains (Barometric Altimeter & Boltzmann Ensemble):
  assert.ok(!/baromet|altimet|boltzmann|ensemble/i.test(task.id + task.exports.join(',')), `Calibration leak on ${task.id}`);

  const t0 = performance.now();
  const oracleRes = gradeNumericalSubmission(task, task.oracleCode);
  assert.equal(oracleRes.pass, true, `${task.id}: oracleCode failed: ${oracleRes.detail}`);

  const naiveRes = gradeNumericalSubmission(task, task.naiveCode);
  assert.equal(naiveRes.pass, false, `${task.id}: naiveCode unexpectedly passed!`);

  for (const arm of ['direct', 'numerical-stability-advice', 'kahan-welford-lse-conditioning']) {
    const p = buildNumericalPrompt(task, arm);
    for (const expName of task.exports) assert.ok(p.includes(expName));
  }

  const ms = performance.now() - t0;
  console.log(`[check] ${task.id.padEnd(40)} oracle=PASS naive=FAIL (${naiveRes.failureKind}) [${ms.toFixed(1)}ms]`);
}

console.log('kahan-welford-conditioning check passed (10/10 IEEE-754 continuous conditioning tasks verified).');
