import assert from 'node:assert/strict';
import { TASKS, buildShewchukPrompt, gradeShewchukSubmission } from './tasks.mjs';

assert.equal(TASKS.length, 10, 'Expected 10 prospective tasks');
const seenIds = new Set();
const seenFns = new Set();

for (const task of TASKS) {
  assert.ok(!seenIds.has(task.id), `Duplicate task id ${task.id}`);
  assert.ok(!seenFns.has(task.fnName), `Duplicate fnName ${task.fnName}`);
  seenIds.add(task.id);
  seenFns.add(task.fnName);

  // Disjointness guard against calibration domains (Maritime EEZ Beacons & Wafer-Stepper Laser Beam):
  assert.ok(
    !/\b(maritime|eez|beacon|wafer|laser)\b/i.test(task.id + ' ' + task.fnName + ' ' + task.spec),
    `Calibration domain leak on ${task.id}`
  );

  // Ensure baseline specification contains zero spoilers:
  assert.ok(
    !/shewchuk|edelsbrunner|bigint/i.test(task.spec),
    `Architecture spoiler leaked into baseline spec on ${task.id}`
  );

  const oracleRes = gradeShewchukSubmission(task, task.oracleCode);
  assert.equal(oracleRes.pass, true, `${task.id}: oracleCode failed verifier: ${oracleRes.detail}`);
  assert.equal(oracleRes.failureKind, null);

  const naiveRes = gradeShewchukSubmission(task, task.naiveCode);
  assert.equal(naiveRes.pass, false, `${task.id}: naiveCode unexpectedly passed verifier!`);
  assert.ok(
    [
      'ray_vertex_or_boundary_degeneracy',
      'float64_determinant_cancellation',
      'hull_or_polygon_topology_mismatch',
    ].includes(naiveRes.failureKind),
    `${task.id}: unexpected naive failureKind=${naiveRes.failureKind}`
  );

  for (const arm of ['direct', 'geometry-degeneracy-advice', 'exact-bigint-orient2d-halfopen']) {
    const prompt = buildShewchukPrompt(task, arm);
    assert.ok(prompt.includes(task.fnName));
    assert.ok(!prompt.includes('orient2dBig'));
    if (arm !== 'exact-bigint-orient2d-halfopen') {
      assert.ok(!/shewchuk|bigint/i.test(prompt), `Spoiler leaked into ${arm} prompt on ${task.id}`);
    }
  }

  console.log(`[check] ${task.id.padEnd(38)} fn=${task.fnName.padEnd(32)} oracle=PASS naive=${naiveRes.failureKind}`);
}

console.log('shewchuk-exact-geometric-predicates check passed (10/10 exact 2D predicate & degeneracy tasks verified).');
