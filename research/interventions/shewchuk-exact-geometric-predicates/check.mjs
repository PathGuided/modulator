import assert from 'node:assert/strict';
import { TASKS, buildShewchukPrompt, gradeShewchukSubmission } from './tasks.mjs';

assert.equal(TASKS.length, 10, 'Expected 10 prospective tasks');
assert.equal(gradeShewchukSubmission(TASKS[0], 'return true;').pass, false, 'Top-level return skipped verification');
// Exercise reference implementations independently of the scored examples.
function checkReference(name, verifierSource) {
  const task = TASKS.find(t => t.fnName === name);
  const result = gradeShewchukSubmission({ ...task, verifierSource }, task.oracleCode);
  assert.equal(result.pass, true, name + ': ' + result.detail);
}

checkReference('computeExactConvexHull', `hull => {
  const a = { x: 0, y: 0 }, b = { x: 1, y: 0 }, c = { x: 0, y: 1 };
  return JSON.stringify(hull([a, c, b], false)) === JSON.stringify([a, b, c]);
}`);
checkReference('classifyQuadPairOverlap', `overlap => {
  const square = [{x:0,y:0}, {x:10,y:0}, {x:10,y:10}, {x:0,y:10}];
  return overlap(square, square.map(({x, y}) => ({x: x + 9, y}))) === 'AREA_OVERLAP';
}`);

const triangulation = TASKS.find(t => t.fnName === 'triangulateSimplePolygon');
const repeated = gradeShewchukSubmission(triangulation, `function triangulateSimplePolygon(vertices) {
  if (vertices.length === 8) return [[0,7,1],[7,6,1],[6,5,1],[0,7,1],[5,4,2],[4,3,2]];
  return [[0,1,2],[0,2,3]];
}`);
assert.equal(repeated.failureKind, 'hull_or_polygon_topology_mismatch', 'Duplicate comb triangle');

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
