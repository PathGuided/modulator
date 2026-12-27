import assert from 'node:assert/strict';
import { ALL_24_PERMUTATIONS } from './fuzzer.mjs';
import { TASKS, buildCrdtPrompt, gradeCrdtSubmission } from './tasks.mjs';

assert.equal(ALL_24_PERMUTATIONS.length, 24);
assert.equal(new Set(ALL_24_PERMUTATIONS.map(p => p.join(','))).size, 24);
assert.equal(TASKS.length, 10, 'Expected 10 prospective CRDT tasks');

assert.equal(gradeCrdtSubmission(TASKS[0], 'return true;').pass, false, 'Top-level return skipped verification');

const seen = new Set();
for (const task of TASKS) {
  assert.ok(!seen.has(task.id), `Duplicate task id ${task.id}`);
  seen.add(task.id);

  // Disjointness guard against calibration domains (Auction Watchlist & Classroom Roster):
  assert.ok(!/watchlist|auction|classroom|roster|student/i.test(task.id + task.fnName), `Calibration leak on ${task.id}`);

  const t0 = performance.now();
  const oracleRes = gradeCrdtSubmission(task, task.oracleCode);
  assert.equal(oracleRes.pass, true, `${task.id}: oracleCode failed: ${oracleRes.detail}`);

  const naiveRes = gradeCrdtSubmission(task, task.naiveCode);
  assert.equal(naiveRes.pass, false, `${task.id}: naiveCode unexpectedly passed!`);

  for (const arm of ['direct', 'eventual-consistency-advice', 'cvrdt-join-semilattice']) {
    const p = buildCrdtPrompt(task, arm);
    assert.ok(p.includes(task.fnName));
  }

  const ms = performance.now() - t0;
  console.log(`[check] ${task.id.padEnd(36)} oracle=PASS naive=FAIL (${naiveRes.failureKind}) [${ms.toFixed(1)}ms]`);
}

console.log('crdt-semilattice-merge check passed (10/10 CvRDT join-semilattice tasks verified across 24 merge permutations).');
