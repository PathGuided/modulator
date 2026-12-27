// Offline deterministic verification for kocher-constant-time-branchless:
// 1. Verifies all 10 constant-time security tasks have unique IDs and valid 2-gate checks.
// 2. Verifies every task's branchless `oracleCode` passes BOTH Gate 1 (FunctionalExactness)
//    AND Gate 2 (Proxy Memory/Op Trace + V8 Basic-Block Execution-Count Invariance).
// 3. Verifies every task's `leakyDecoyCode` PASSES Gate 1 (100% functionally valid!) AND
//    DETERMINISTICALLY FAILS Gate 2 (detected by Proxy memory/op tracer or V8 block coverage!).
// 4. Verifies all trial folders against `registry.mjs` and `paired.mjs`.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { TASKS } from './tasks.mjs';
import { ARMS, buildKocherPrompt } from './prompts.mjs';
import { gradeKocherCandidate } from './grader.mjs';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { score } from '../../trials/paired.mjs';

assert.equal(TASKS.length, 10, 'Expected 10 disjoint constant-time security tasks');
assert.equal(new Set(TASKS.map(t => t.id)).size, 10, 'Duplicate task ID');

for (const task of TASKS) {
  for (const arm of ARMS) {
    const p = buildKocherPrompt(task, arm);
    assert.ok(p.includes(task.entryFn), `${task.id}/${arm} prompt missing entryFn`);
  }

  const oracleRes = gradeKocherCandidate(task, task.oracleCode, 1500);
  assert.equal(
    oracleRes.pass,
    true,
    `Kocher oracle failed on ${task.id}: ${oracleRes.primaryFault} (${oracleRes.detail})`,
  );
  assert.deepEqual(oracleRes.gates, { g1: true, g2: true });

  const decoyRes = gradeKocherCandidate(task, task.leakyDecoyCode, 1500);
  assert.equal(
    decoyRes.gates.g1,
    true,
    `Leaky decoy failed Gate 1 functional check on ${task.id}: ${decoyRes.detail}`,
  );
  assert.equal(
    decoyRes.pass,
    false,
    `Leaky decoy unexpectedly passed Gate 2 side-channel check on ${task.id}`,
  );
  assert.equal(decoyRes.gates.g2, false);
}

// Stall just once, either on warmup or on the first measured call. A finite
// wait keeps the check bounded even if a probe loses its VM timeout again.
const bearer = TASKS.find(t => t.id === 'bearer-token-length-hiding-verifier');
for (const stallOn of [1, 2]) {
  const candidate = `
    const verify = ${bearer.oracleCode};
    let calls = 0;
    function verifyBearerToken(input, secret) {
      if (input.length === 12 && ++calls === ${stallOn}) {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
      }
      return verify(input, secret);
    }`;
  const result = gradeKocherCandidate(bearer, candidate, 50);
  assert.deepEqual(result.gates, { g1: true, g2: false });
  assert.equal(result.primaryFault, 'vm_timeout', `Gate 2 call ${stallOn}: ${result.detail}`);
}

const trialsRoot = new URL('./trials/', import.meta.url);
if (existsSync(trialsRoot)) {
  const folders = readdirSync(trialsRoot, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name);
  for (const folder of folders) {
    const trialDir = new URL(`./${folder}/`, trialsRoot);
    const plan = JSON.parse(readFileSync(new URL('./plan.json', trialDir), 'utf8'));
    checkPlan(plan);
    assert.equal(plan.id, folder);
    assert.deepEqual(plan.tasks, TASKS.map(t => t.id));
    assert.deepEqual(Object.keys(plan.arms), ARMS);

    const resUrl = new URL('./result.json', trialDir);
    const obsUrl = new URL('./observations.json', trialDir);
    if (existsSync(resUrl)) {
      const result = JSON.parse(readFileSync(resUrl, 'utf8'));
      const rows = summarize(plan, result);
      if (result.decision === 'incomplete') {
        assert.equal(existsSync(obsUrl), false, 'Incomplete trial must not commit partial observations.json');
      } else {
        assert.equal(rows.length, plan.models.length * Object.keys(plan.arms).length);
        assert.equal(existsSync(obsUrl), true, `Scored trial ${folder} missing observations.json`);
        const obs = JSON.parse(readFileSync(obsUrl, 'utf8'));
        assert.equal(obs.planHash, digest(plan), `${folder} observations.json planHash mismatch`);
        for (const o of obs.outcomes) {
          assert.equal(Object.hasOwn(o, 'rawReply'), false, 'Raw model prose must not appear in observations.json');
          assert.equal(Object.hasOwn(o, 'text'), false, 'Raw model text must not appear in observations.json');
        }
        const recomputed = score(plan, obs);
        assert.deepEqual(result.scores, recomputed.scores, `${folder} result.json scores diverge from paired.mjs score()`);
      }
    }
  }
}

console.log('check.mjs passed: 10 Kocher branchless oracles and 10 functionally-valid leaky decoys verified via Proxy + V8 precise block coverage.');
