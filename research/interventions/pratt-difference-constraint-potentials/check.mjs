import assert from 'node:assert/strict';
import { TASKS, buildPrattPrompt, gradePrattSubmission } from './tasks.mjs';

assert.equal(TASKS.length, 10, 'Expected 10 disjoint Pratt difference-constraint tasks');

const ids = new Set();
const fns = new Set();

// Verify strict disjointness from reserved calibration domains (orbital satellite burns & microfluidics):
const FORBIDDEN_CALIBRATION_TOKENS = /\b(orbital|thruster|microfluidic|pascal)\b/i;

for (const task of TASKS) {
  assert.ok(!ids.has(task.id), `Duplicate task id: ${task.id}`);
  assert.ok(!fns.has(task.fnName), `Duplicate fnName: ${task.fnName}`);
  assert.ok(!FORBIDDEN_CALIBRATION_TOKENS.test(task.id + ' ' + task.spec), `Task ${task.id} leaks calibration domain`);
  ids.add(task.id);
  fns.add(task.fnName);

  for (const arm of ['direct', 'constraint-feasibility-advice', 'pratt-supersource-bellman-potentials']) {
    const p = buildPrattPrompt(task, arm);
    assert.ok(p.includes(task.fnName), `Prompt missing fnName for ${task.id}/${arm}`);
  }

  const oracleRes = gradePrattSubmission(task, task.oracleCode);
  assert.equal(
    oracleRes.pass,
    true,
    `${task.id}: oracleCode failed verifier (${oracleRes.failureKind}: ${oracleRes.detail})`
  );

  const naiveRes = gradePrattSubmission(task, task.naiveCode);
  assert.equal(
    naiveRes.pass,
    false,
    `${task.id}: naiveCode unexpectedly passed verifier!`
  );
  assert.notEqual(
    naiveRes.failureKind,
    'runtime_or_api_error',
    `${task.id}: naiveCode failed with runtime error instead of domain failure: ${naiveRes.detail}`
  );

  console.log(
    `[check] ${task.id.padEnd(45)} fn=${task.fnName.padEnd(36)} oracle=PASS naive=${naiveRes.failureKind}`
  );
}

const mvcc = TASKS.find(task => task.fnName === 'assignMvccCommitTimestamps');
function gradeMvcc(timestamps, cycle) {
  return gradePrattSubmission(mvcc, `function assignMvccCommitTimestamps(n) {
    return n === 4
      ? { serializable: true, commitTimestamps: ${timestamps}, cycleTxns: null }
      : { serializable: false, commitTimestamps: null, cycleTxns: ${cycle} };
  }`);
}
assert.equal(gradeMvcc('[]', '[2, 3, 4]').failureKind, 'inequality_or_optimum_violation');
assert.equal(gradeMvcc('[0, NaN, 20, 20]', '[2, 3, 4]').failureKind, 'inequality_or_optimum_violation');
for (const cycle of ['[]', '[2, 3, 3]']) {
  assert.equal(gradeMvcc('[0, 10, 20, 20]', cycle).failureKind, 'missed_contradictory_negative_cycle');
}

console.log('pratt-difference-constraint-potentials check passed (10/10 tasks verified).');
