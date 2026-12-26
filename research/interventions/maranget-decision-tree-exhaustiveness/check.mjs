import assert from 'node:assert/strict';
import { TASKS, buildMarangetPrompt, gradeMarangetSubmission } from './tasks.mjs';

assert.equal(TASKS.length, 10, 'Expected 10 prospective tasks');
const seenIds = new Set();
const seenFns = new Set();

for (const task of TASKS) {
  assert.ok(!seenIds.has(task.id), `Duplicate task id ${task.id}`);
  assert.ok(!seenFns.has(task.fnName), `Duplicate fnName ${task.fnName}`);
  seenIds.add(task.id);
  seenFns.add(task.fnName);

  // Disjointness guard against calibration domains (Library Circulation/Loan & Drone Airspace):
  assert.ok(
    !/\b(library|patron|monograph|folio|drone|airspace|helipad|squawk7700)\b/i.test(
      task.id + ' ' + task.fnName + ' ' + task.spec
    ),
    `Calibration domain leak on ${task.id}`
  );

  // Ensure baseline specification contains zero Maranget/SSA spoilers:
  assert.ok(
    !/maranget|phi-?join|makeResult|cytron/i.test(task.spec),
    `Architecture spoiler leaked into baseline spec on ${task.id}`
  );

  const axisEntries = Object.entries(task.axes);
  assert.ok(axisEntries.length >= 3 && axisEntries.length <= 4, `${task.id}: expected 3-4 axes`);
  const expectedTotal = axisEntries.reduce((prod, [, vals]) => prod * vals.length, 1);
  assert.ok(expectedTotal >= 216, `${task.id}: expected >= 216 Cartesian variant cells, got ${expectedTotal}`);
  assert.ok(task.requiredKeys.length >= 7, `${task.id}: expected >= 7 output schema fields`);

  const oracleRes = gradeMarangetSubmission(task, task.oracleCode);
  assert.equal(oracleRes.pass, true, `${task.id}: oracleCode failed: ${oracleRes.detail}`);
  assert.equal(oracleRes.cellsPassed, expectedTotal);
  assert.equal(oracleRes.failureKind, null);

  const naiveRes = gradeMarangetSubmission(task, task.naiveCode);
  assert.equal(naiveRes.pass, false, `${task.id}: naiveCode unexpectedly passed all ${expectedTotal} cells!`);
  assert.ok(
    [
      'shadowed_override_or_clause_mismatch',
      'partial_phi_schema',
      'uncovered_fallthrough_or_undefined',
    ].includes(naiveRes.failureKind),
    `${task.id}: unexpected naive failureKind=${naiveRes.failureKind}`
  );

  for (const arm of ['direct', 'branch-completeness-advice', 'maranget-specificity-totality']) {
    const prompt = buildMarangetPrompt(task, arm);
    assert.ok(prompt.includes(task.fnName));
    if (arm !== 'maranget-specificity-totality') {
      assert.ok(!/maranget|makeResult/i.test(prompt), `Spoiler leaked into ${arm} prompt on ${task.id}`);
    }
  }

  console.log(
    `[check] ${task.id.padEnd(36)} cells=${String(expectedTotal).padStart(4)} keys=${task.requiredKeys.length} oracle=PASS naive=${naiveRes.failureKind} (${naiveRes.cellsPassed}/${expectedTotal})`
  );
}

console.log('maranget-decision-tree-exhaustiveness check passed (10/10 exhaustive tagged-union variant matrices verified).');
