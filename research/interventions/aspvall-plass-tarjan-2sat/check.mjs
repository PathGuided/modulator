import assert from 'node:assert/strict';
import { TASKS, buildTwoSatPrompt, gradeTwoSatSubmission } from './tasks.mjs';

assert.equal(TASKS.length, 10, 'Expected 10 disjoint Aspvall-Plass-Tarjan 2-SAT tasks');

const ids = new Set();
const fns = new Set();

// Verify strict disjointness from reserved calibration domains (cryogenic qubits & maritime vessel berths/hazmat):
const FORBIDDEN_CALIBRATION_TOKENS = /\b(qubit|qubits|cryo|coupler|couplers|maritime|vessel|vessels|berth|hazmat)\b/i;

for (const task of TASKS) {
  assert.ok(!ids.has(task.id), `Duplicate task id: ${task.id}`);
  assert.ok(!fns.has(task.fnName), `Duplicate fnName: ${task.fnName}`);
  assert.ok(!FORBIDDEN_CALIBRATION_TOKENS.test(task.id + ' ' + task.spec), `Task ${task.id} leaks calibration domain`);
  ids.add(task.id);
  fns.add(task.fnName);

  for (const arm of ['direct', 'boolean-constraint-propagation-advice', 'apt-iterative-implication-scc']) {
    const p = buildTwoSatPrompt(task, arm);
    assert.ok(p.includes(task.fnName), `Prompt missing fnName for ${task.id}/${arm}`);
  }

  const oracleRes = gradeTwoSatSubmission(task, task.oracleCode);
  assert.equal(
    oracleRes.pass,
    true,
    `${task.id}: oracleCode failed verifier (${oracleRes.failureKind}: ${oracleRes.detail})`
  );

  const naiveRes = gradeTwoSatSubmission(task, task.naiveCode);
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
    `[check] ${task.id.padEnd(46)} fn=${task.fnName.padEnd(36)} oracle=PASS naive=${naiveRes.failureKind}`
  );
}

console.log('aspvall-plass-tarjan-2sat check passed (10/10 tasks verified).');
