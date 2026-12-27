// Offline deterministic integrity & fixture verification for peterson-gf2-crc-polynomials:
// 1. Verifies all 10 GF(2) / quasigroup / Galois tasks have unique IDs and valid 2-gate checks.
// 2. Verifies every task's reference `oracleCode` passes both Gate 1 and Gate 2 (`timeout: 1500` ms).
// 3. Verifies every task's `buggyDecoyCode` (exhibiting signed Int32 overflow, bit-direction mismatch,
//    leading-zero seed blindness, non-homogeneous differential XOR, Z_{2^m} zero-divisor collapse,
//    or unbound sector-index swap blindness) deterministically FAILS the grader.
// 4. Verifies all trial folders against `registry.mjs` and `paired.mjs`.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { TASKS } from './tasks.mjs';
import { ARMS, buildGf2Prompt } from './prompts.mjs';
import { gradeGf2Candidate } from './grader.mjs';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { score } from '../../trials/paired.mjs';

assert.equal(TASKS.length, 10, 'Expected 10 disjoint GF(2)/quasigroup error-detection tasks');
assert.equal(new Set(TASKS.map(t => t.id)).size, 10, 'Duplicate task ID');

for (const task of TASKS) {
  for (const arm of ARMS) {
    const p = buildGf2Prompt(task, arm);
    assert.ok(p.includes(task.entryFn), `${task.id}/${arm} prompt missing entryFn`);
  }

  const oracleRes = gradeGf2Candidate(task, task.oracleCode, 1500);
  assert.equal(
    oracleRes.pass,
    true,
    `Oracle failed on ${task.id}: ${oracleRes.primaryFault} (${oracleRes.detail})`,
  );
  assert.deepEqual(oracleRes.gates, { g1: true, g2: true });

  const decoyRes = gradeGf2Candidate(task, task.buggyDecoyCode, 1500);
  assert.equal(
    decoyRes.pass,
    false,
    `Buggy decoy unexpectedly passed ${task.id}`,
  );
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

console.log('check.mjs passed: 10 Peterson/Damm GF(2) oracles and 10 coding-theory decoys verified.');
