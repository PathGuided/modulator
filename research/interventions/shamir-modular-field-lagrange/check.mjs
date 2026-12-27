// Offline deterministic verification for shamir-modular-field-lagrange:
// 1. Verifies all 10 modular secret-sharing / Lagrange / CRT tasks have unique IDs and 3-gate check scripts.
// 2. Verifies every task's BigInt + extGcd `oracleCode` passes all 3 gates (g1..g3).
// 3. Verifies every task's `floatNumberDecoyCode` (JS Number `(a * b) % m`) deterministically
//    FAILS g1 (`ieee754_product_truncation_or_mod_bug`).
// 4. Verifies every task's `laxValidationDecoyCode` (omitting x === 0 mod p, overdetermined m > k
//    consistency, or composite extGcd checks) deterministically FAILS g1 or g2.
// 5. Verifies all trial folders against `registry.mjs` and `paired.mjs`.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { TASKS } from './tasks.mjs';
import { ARMS, buildShamirLagrangePrompt } from './prompts.mjs';
import { gradeShamirLagrangeCandidate } from './grader.mjs';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { score } from '../../trials/paired.mjs';

assert.equal(TASKS.length, 10, 'Expected 10 disjoint Shamir / Lagrange / CRT tasks');
assert.equal(new Set(TASKS.map(t => t.id)).size, 10, 'Duplicate task ID');

for (const task of TASKS) {
  for (const arm of ARMS) {
    const p = buildShamirLagrangePrompt(task, arm);
    assert.ok(p.includes(task.entryFn), `${task.id}/${arm} prompt missing entryFn`);
  }

  const oracleRes = gradeShamirLagrangeCandidate(task, task.oracleCode, 1500);
  assert.equal(
    oracleRes.pass,
    true,
    `Oracle failed on ${task.id}: ${oracleRes.primaryFault} (${oracleRes.detail})`,
  );
  assert.deepEqual(oracleRes.gates, { g1: true, g2: true, g3: true });

  const floatRes = gradeShamirLagrangeCandidate(task, task.floatNumberDecoyCode, 1500);
  assert.equal(floatRes.pass, false, `Float-Number decoy unexpectedly passed ${task.id}`);
  assert.equal(floatRes.gates.g1, false, `Float-Number decoy unexpectedly survived g1 on ${task.id}`);
  assert.equal(floatRes.primaryFault, 'ieee754_product_truncation_or_mod_bug');

  const laxRes = gradeShamirLagrangeCandidate(task, task.laxValidationDecoyCode, 1500);
  assert.equal(laxRes.pass, false, `Lax-validation decoy unexpectedly passed ${task.id}`);
  assert.equal(laxRes.gates.g2, false, `Lax-validation decoy unexpectedly survived g2 on ${task.id}`);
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

console.log('check.mjs passed: 10 BigInt Lagrange/CRT oracles, 10 IEEE-754 Number decoys, and 10 lax-validation decoys verified across all 3 gates.');
