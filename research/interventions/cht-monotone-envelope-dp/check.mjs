// Offline deterministic verification for cht-monotone-envelope-dp:
// 1. Verifies all 10 monotone CHT tasks have unique IDs and 2-gate check scripts.
// 2. Verifies every task's BigInt CHT `oracleCode` passes both gates (g1 & g2).
// 3. Verifies every task's O(N^2) `quadraticDecoyCode` passes g1 (exact on small N) and
//    deterministically FAILS g2 (`quadratic_scale_timeout`).
// 4. Verifies every task's linear `greedyDecoyCode` deterministically FAILS g1
//    (`suboptimal_or_formula_mismatch`).
// 5. Verifies all trial folders against `registry.mjs` and `paired.mjs`.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { TASKS } from './tasks.mjs';
import { ARMS, buildChtEnvelopePrompt } from './prompts.mjs';
import { gradeChtEnvelopeCandidate } from './grader.mjs';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { score } from '../../trials/paired.mjs';

assert.equal(TASKS.length, 10, 'Expected 10 disjoint monotone CHT DP tasks');
assert.equal(new Set(TASKS.map(t => t.id)).size, 10, 'Duplicate task ID');

for (const task of TASKS) {
  for (const arm of ARMS) {
    const p = buildChtEnvelopePrompt(task, arm);
    assert.ok(p.includes(task.entryFn), `${task.id}/${arm} prompt missing entryFn`);
  }

  const oracleRes = gradeChtEnvelopeCandidate(task, task.oracleCode, 1500);
  assert.equal(
    oracleRes.pass,
    true,
    `Oracle failed on ${task.id}: ${oracleRes.primaryFault} (${oracleRes.detail})`,
  );
  assert.deepEqual(oracleRes.gates, { g1: true, g2: true });

  const quadRes = gradeChtEnvelopeCandidate(task, task.quadraticDecoyCode, 1500);
  assert.equal(quadRes.pass, false, `Quadratic decoy unexpectedly passed ${task.id}`);
  assert.equal(quadRes.gates.g1, true, `Quadratic decoy failed g1 on ${task.id}: ${quadRes.detail}`);
  assert.equal(quadRes.gates.g2, false, `Quadratic decoy unexpectedly survived g2 on ${task.id}`);
  assert.equal(quadRes.primaryFault, 'quadratic_scale_timeout');

  const greedyRes = gradeChtEnvelopeCandidate(task, task.greedyDecoyCode, 1500);
  assert.equal(greedyRes.pass, false, `Greedy decoy unexpectedly passed ${task.id}`);
  assert.equal(greedyRes.gates.g1, false, `Greedy decoy unexpectedly passed g1 on ${task.id}`);
  assert.equal(greedyRes.primaryFault, 'suboptimal_or_formula_mismatch');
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

console.log('check.mjs passed: 10 BigInt CHT oracles, 10 O(N^2) DP decoys, and 10 greedy decoys verified across all gates.');
