import assert from 'node:assert/strict';
import { TASKS, buildDsuPrompt, gradeDsuSubmission } from './tasks.mjs';

assert.equal(TASKS.length, 10, 'Expected 10 disjoint Weighted-Potential Rollback DSU tasks');

const ids = new Set();
const fns = new Set();

// Verify strict disjointness from reserved calibration domains (DC rail buses & quantum Pauli qubits):
const FORBIDDEN_CALIBRATION_TOKENS = /\b(rail|traction|qubit|pauli|stabilizer|decoherence)\b/i;

for (const task of TASKS) {
  assert.ok(!ids.has(task.id), `Duplicate task id: ${task.id}`);
  assert.ok(!fns.has(task.fnName), `Duplicate fnName: ${task.fnName}`);
  assert.ok(!FORBIDDEN_CALIBRATION_TOKENS.test(task.id + ' ' + task.spec), `Task ${task.id} leaks calibration domain`);
  ids.add(task.id);
  fns.add(task.fnName);

  for (const arm of ['direct', 'rollback-equivalence-advice', 'tarjan-rank-potential-undo-dsu']) {
    const p = buildDsuPrompt(task, arm);
    assert.ok(p.includes(task.fnName), `Prompt missing fnName for ${task.id}/${arm}`);
  }

  const t0 = performance.now();
  const oracleRes = gradeDsuSubmission(task, task.oracleCode);
  const oracleMs = (performance.now() - t0).toFixed(1);
  assert.equal(
    oracleRes.pass,
    true,
    `${task.id}: oracleCode failed verifier (${oracleRes.failureKind}: ${oracleRes.detail})`
  );

  if (['createTypeClassUnifier', 'createModularPhaseSync'].includes(task.fnName)) {
    // Introduce only the unlogged parent and offset writes in an otherwise correct solver.
    const compressing = task.oracleCode.replace('return [c, acc];', 'parent[x] = c; pot[x] = acc; return [c, acc];');
    assert.equal(gradeDsuSubmission(task, compressing).failureKind, 'path_compression_rollback_corruption', task.id);
  }

  const naiveRes = gradeDsuSubmission(task, task.naiveCode);
  assert.equal(
    naiveRes.pass,
    false,
    `${task.id}: naiveCode unexpectedly passed verifier!`
  );
  assert.notEqual(
    naiveRes.failureKind,
    'runtime_or_api_error',
    `${task.id}: naiveCode hit runtime error instead of domain failure: ${naiveRes.detail}`
  );

  console.log(
    `[check] ${task.id.padEnd(44)} fn=${task.fnName.padEnd(38)} oracle=PASS (${oracleMs}ms) naive=${naiveRes.failureKind}`
  );
}

console.log('weighted-potential-rollback-dsu check passed (10/10 tasks verified).');
