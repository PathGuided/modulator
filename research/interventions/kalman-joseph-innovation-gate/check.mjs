// Offline deterministic verification for kalman-joseph-innovation-gate:
// 1. Verifies all 10 multi-sensor Kalman fusion tasks have unique IDs and 4-gate check scripts.
// 2. Verifies every task's Bucy-Joseph + Mahalanobis `oracleCode` passes all 4 gates (g1..g4).
// 3. Verifies every task's `naiveCovDecoyCode` (standard `(I - K H) P`) passes g2, g3, g4 and
//    deterministically FAILS g1 (`non_psd_or_asymmetric_cov`).
// 4. Verifies every task's `rawResidualDecoyCode` (gating unnormalized `||z - H x||^2`)
//    deterministically FAILS g2 (`outlier_or_dropout_gate_bug`).
// 5. Verifies all trial folders against `registry.mjs` and `paired.mjs`.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { TASKS } from './tasks.mjs';
import { ARMS, buildKalmanJosephPrompt } from './prompts.mjs';
import { gradeKalmanJosephCandidate } from './grader.mjs';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { score } from '../../trials/paired.mjs';

assert.equal(TASKS.length, 10, 'Expected 10 disjoint Kalman sensor-fusion tasks');
assert.equal(new Set(TASKS.map(t => t.id)).size, 10, 'Duplicate task ID');

for (const task of TASKS) {
  for (const arm of ARMS) {
    const p = buildKalmanJosephPrompt(task, arm);
    assert.ok(p.includes(task.entryFn), `${task.id}/${arm} prompt missing entryFn`);
  }

  const oracleRes = gradeKalmanJosephCandidate(task, task.oracleCode, 1500);
  assert.equal(
    oracleRes.pass,
    true,
    `Oracle failed on ${task.id}: ${oracleRes.primaryFault} (${oracleRes.detail})`,
  );
  assert.deepEqual(oracleRes.gates, { g1: true, g2: true, g3: true, g4: true });

  const naiveRes = gradeKalmanJosephCandidate(task, task.naiveCovDecoyCode, 1500);
  assert.equal(naiveRes.pass, false, `Naive (I-KH)P decoy unexpectedly passed ${task.id}`);
  assert.equal(naiveRes.gates.g1, false, `Naive decoy unexpectedly survived g1 on ${task.id}`);
  assert.equal(naiveRes.gates.g2, true, `Naive decoy failed g2 on ${task.id}: ${naiveRes.detail}`);
  assert.equal(naiveRes.gates.g3, true, `Naive decoy failed g3 on ${task.id}: ${naiveRes.detail}`);
  assert.equal(naiveRes.gates.g4, true, `Naive decoy failed g4 on ${task.id}: ${naiveRes.detail}`);
  assert.equal(naiveRes.primaryFault, 'non_psd_or_asymmetric_cov');

  const rawRes = gradeKalmanJosephCandidate(task, task.rawResidualDecoyCode, 1500);
  assert.equal(rawRes.pass, false, `Raw-residual decoy unexpectedly passed ${task.id}`);
  assert.equal(rawRes.gates.g2, false, `Raw-residual decoy unexpectedly survived g2 on ${task.id}`);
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

console.log('check.mjs passed: 10 Bucy-Joseph + Mahalanobis oracles, 10 naive (I-KH)P decoys, and 10 raw-residual decoys verified across all 4 gates.');
