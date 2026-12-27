import assert from 'node:assert/strict';
import { TASKS, buildFenwickPrompt, gradeFenwickSubmission } from './tasks.mjs';

assert.equal(TASKS.length, 10, 'Expected 10 disjoint Fenwick order-statistic & prefix-inversion tasks');

const ids = new Set();
const fns = new Set();

// Verify strict disjointness from reserved calibration domains (network packet sizes & GPU VRAM pages):
const FORBIDDEN_CALIBRATION_TOKENS = /\b(vram|packetSize|byteSize|recordPackets|pageId)\b/i;

for (const task of TASKS) {
  assert.ok(!ids.has(task.id), `Duplicate task id: ${task.id}`);
  assert.ok(!fns.has(task.fnName), `Duplicate fnName: ${task.fnName}`);
  assert.ok(!FORBIDDEN_CALIBRATION_TOKENS.test(task.id + ' ' + task.spec), `Task ${task.id} leaks calibration domain`);
  ids.add(task.id);
  fns.add(task.fnName);

  for (const arm of ['direct', 'logarithmic-prefix-tree-advice', 'fenwick-1based-bit-lifting']) {
    const p = buildFenwickPrompt(task, arm);
    assert.ok(p.includes(task.fnName), `Prompt missing fnName for ${task.id}/${arm}`);
  }

  const t0 = performance.now();
  const oracleRes = gradeFenwickSubmission(task, task.oracleCode);
  const oracleMs = (performance.now() - t0).toFixed(1);
  assert.equal(
    oracleRes.pass,
    true,
    `${task.id}: oracleCode failed verifier (${oracleRes.failureKind}: ${oracleRes.detail})`
  );

  const naiveRes = gradeFenwickSubmission(task, task.naiveCode);
  assert.equal(
    naiveRes.pass,
    false,
    `${task.id}: naiveCode unexpectedly passed verifier!`
  );
  assert.equal(
    naiveRes.failureKind,
    'linear_scan_or_zero_index_timeout',
    `${task.id}: expected naiveCode to hit linear_scan_or_zero_index_timeout, got ${naiveRes.failureKind} (${naiveRes.detail})`
  );

  console.log(
    `[check] ${task.id.padEnd(44)} fn=${task.fnName.padEnd(42)} oracle=PASS (${oracleMs}ms) naive=${naiveRes.failureKind}`
  );
}

const latency = TASKS.find(task => task.fnName === 'createLatencyWindowStats');
const invalidMean = gradeFenwickSubmission(latency, `
  const makeStats = ${latency.oracleCode};
  function createLatencyWindowStats(max) {
    const stats = makeStats(max);
    const mean = stats.trimmedMeanMicros;
    stats.trimmedMeanMicros = trim => trim === 1 / 3 ? NaN : mean(trim);
    return stats;
  }
`);
assert.equal(invalidMean.failureKind, 'partial_bucket_or_rank_mismatch', 'NaN trimmed mean must fail');

console.log('fenwick-order-statistic-lifting check passed (10/10 tasks verified).');
