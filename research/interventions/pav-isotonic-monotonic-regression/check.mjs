import assert from 'node:assert/strict';
import { TASKS, buildPavaPrompt, gradePavaSubmission } from './tasks.mjs';

assert.equal(TASKS.length, 10, 'Expected 10 disjoint PAVA isotonic regression tasks');

const ids = new Set();
const fns = new Set();

// Verify strict disjointness from reserved calibration domains (solar PV irradiance & underwater sonar pings):
const FORBIDDEN_CALIBRATION_TOKENS = /\b(solar|irradiance|photovoltaic|sonar|ping|pings)\b/i;

for (const task of TASKS) {
  assert.ok(!ids.has(task.id), `Duplicate task id: ${task.id}`);
  assert.ok(!fns.has(task.fnName), `Duplicate fnName: ${task.fnName}`);
  assert.ok(!FORBIDDEN_CALIBRATION_TOKENS.test(task.id + ' ' + task.spec), `Task ${task.id} leaks calibration domain`);
  ids.add(task.id);
  fns.add(task.fnName);

  for (const arm of ['direct', 'monotonic-l2-optimality-advice', 'ayer-pava-monotone-stack']) {
    const p = buildPavaPrompt(task, arm);
    assert.ok(p.includes(task.fnName), `Prompt missing fnName for ${task.id}/${arm}`);
  }

  const oracleRes = gradePavaSubmission(task, task.oracleCode);
  assert.equal(
    oracleRes.pass,
    true,
    `${task.id}: oracleCode failed verifier (${oracleRes.failureKind}: ${oracleRes.detail})`
  );

  const naiveRes = gradePavaSubmission(task, task.naiveCode);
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

// Keep all other oracle outputs correct to isolate false passes on required fields.
for (const [fnName, override] of [
  ['fitDoseToxicityMonotonicMle', 'maxLogLikelihood: NaN'],
  ['estimateMonotonicHazardMle', 'maxKernelLogLik: 0'],
  ['projectNonCrossingQuantileGrid', 'totalProjectionSse: undefined'],
  ['projectNonCrossingQuantileGrid', 'repairedRows: [[20, 18, 16], [1, 10, 20]]'],
]) {
  const task = TASKS.find(t => t.fnName === fnName);
  const code = `function ${fnName}(...args) {
    return { ...(${task.oracleCode})(...args), ${override} };
  }`;
  const result = gradePavaSubmission(task, code);
  assert.equal(result.failureKind, 'myopic_clamping_or_l2_suboptimal', `${fnName}: ${override}`);
}

console.log('pav-isotonic-monotonic-regression check passed (10/10 tasks verified).');
