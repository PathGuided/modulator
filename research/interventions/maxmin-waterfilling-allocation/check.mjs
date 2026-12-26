import assert from 'node:assert/strict';
import { TASKS, buildWaterfillingPrompt, gradeWaterfillingSubmission } from './tasks.mjs';

assert.equal(TASKS.length, 10, 'Expected 10 prospective tasks');
const seenIds = new Set();
const seenFns = new Set();

for (const task of TASKS) {
  assert.ok(!seenIds.has(task.id), `Duplicate task id ${task.id}`);
  assert.ok(!seenFns.has(task.fnName), `Duplicate fnName ${task.fnName}`);
  seenIds.add(task.id);
  seenFns.add(task.fnName);

  // Disjointness guard against calibration domains (Irrigation Canals & Conference Travel Grants):
  assert.ok(
    !/irrigation|canal|acre|conference|travel.?grant/i.test(task.id + ' ' + task.fnName + ' ' + task.spec),
    `Calibration domain leak on ${task.id}`
  );

  // Ensure specification itself is declarative and contains zero algorithm-name spoilers:
  assert.ok(
    !/water-?fill|bertsekas|gallager|moulin/i.test(task.spec),
    `Algorithm-name spoiler leaked into baseline spec on ${task.id}`
  );

  const oracleRes = gradeWaterfillingSubmission(task, task.oracleCode);
  assert.equal(oracleRes.pass, true, `${task.id}: oracleCode failed verifier: ${oracleRes.detail}`);
  assert.equal(oracleRes.failureKind, null);

  const naiveRes = gradeWaterfillingSubmission(task, task.naiveCode);
  assert.equal(naiveRes.pass, false, `${task.id}: naiveCode unexpectedly passed verifier!`);
  assert.ok(
    [
      'stranded_supply_conservation',
      'cap_or_floor_violation',
      'monotonicity_violation',
      'waterlevel_or_tiebreak_mismatch',
    ].includes(naiveRes.failureKind),
    `${task.id}: unexpected naive failureKind=${naiveRes.failureKind} (${naiveRes.detail})`
  );

  for (const arm of ['direct', 'allocation-invariants-advice', 'progressive-waterfilling-loop']) {
    const prompt = buildWaterfillingPrompt(task, arm);
    assert.ok(prompt.includes(task.fnName));
    assert.ok(!prompt.includes('solveParametricWaterfill'));
    if (arm !== 'progressive-waterfilling-loop') {
      assert.ok(!/water-?fill/i.test(prompt), `Spoiler leaked into ${arm} prompt on ${task.id}`);
    }
  }

  console.log(`[check] ${task.id.padEnd(34)} fn=${task.fnName.padEnd(32)} oracle=PASS naive=${naiveRes.failureKind}`);
}

// Run with node research/interventions/maxmin-waterfilling-allocation/check.mjs
// The GPU record has no specified insertion order. Keep totals fixed when testing a wrong tie.
const gpu = TASKS.find(t => t.id === 'cloud-gpu-quota-allocator');
function gradeReorderedGpu(change) {
  const code = gpu.oracleCode + `
    function reordered(total, tenants) {
      const result = allocateClusterGpus(total, tenants);
      result.assigned = Object.fromEntries(Object.entries(result.assigned).reverse());
      ${change}
      return result;
    }`;
  return gradeWaterfillingSubmission({ ...gpu, fnName: 'reordered' }, code);
}
assert.equal(gradeReorderedGpu('').pass, true);
assert.equal(gradeReorderedGpu('result.assigned.T4--; result.assigned.T5++;').failureKind,
  'waterlevel_or_tiebreak_mismatch');

console.log('maxmin-waterfilling-allocation check passed (10/10 multi-wave constrained allocation tasks verified).');
