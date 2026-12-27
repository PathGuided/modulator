// Offline deterministic verification for vose-exact-rational-alias-sampling:
// 1. Verifies all 10 Walker-Vose alias sampling tasks have unique IDs and 4-gate check scripts.
// 2. Verifies every task's BigInt scaled-integer `oracleCode` passes all 4 gates (g1..g4).
// 3. Verifies every task's `floatVoseDecoyCode` (standard Float64 Vose `(w / W) * K`) passes
//    g2, g3, g4 and deterministically FAILS g1 (`float_skew_conservation_drift`).
// 4. Verifies every task's `walkerBugDecoyCode` (Walker drain without small-worklist cleanup)
//    deterministically FAILS g2 (`zero_weight_or_walker_drain_bug`).
// 5. Verifies all trial folders against `registry.mjs` and `paired.mjs`.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { TASKS } from './tasks.mjs';
import { ARMS, buildVoseAliasPrompt } from './prompts.mjs';
import { gradeVoseAliasCandidate } from './grader.mjs';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { score } from '../../trials/paired.mjs';

assert.equal(TASKS.length, 10, 'Expected 10 disjoint Walker-Vose alias sampling tasks');
assert.equal(new Set(TASKS.map(t => t.id)).size, 10, 'Duplicate task ID');

for (const task of TASKS) {
  for (const arm of ARMS) {
    const p = buildVoseAliasPrompt(task, arm);
    assert.ok(p.includes(task.entryFn), `${task.id}/${arm} prompt missing entryFn`);
  }

  const oracleRes = gradeVoseAliasCandidate(task, task.oracleCode, 1500);
  assert.equal(
    oracleRes.pass,
    true,
    `Oracle failed on ${task.id}: ${oracleRes.primaryFault} (${oracleRes.detail})`,
  );
  assert.deepEqual(oracleRes.gates, { g1: true, g2: true, g3: true, g4: true });

  const floatRes = gradeVoseAliasCandidate(task, task.floatVoseDecoyCode, 1500);
  assert.equal(floatRes.pass, false, `Float64 Vose decoy unexpectedly passed ${task.id}`);
  assert.equal(floatRes.gates.g1, false, `Float64 Vose decoy unexpectedly survived g1 on ${task.id}`);
  assert.equal(floatRes.gates.g2, true, `Float64 Vose decoy failed g2 on ${task.id}: ${floatRes.detail}`);
  assert.equal(floatRes.gates.g3, true, `Float64 Vose decoy failed g3 on ${task.id}: ${floatRes.detail}`);
  assert.equal(floatRes.gates.g4, true, `Float64 Vose decoy failed g4 on ${task.id}: ${floatRes.detail}`);
  assert.equal(floatRes.primaryFault, 'float_skew_conservation_drift');

  const walkerRes = gradeVoseAliasCandidate(task, task.walkerBugDecoyCode, 1500);
  assert.equal(walkerRes.pass, false, `Walker drain-bug decoy unexpectedly passed ${task.id}`);
  assert.equal(walkerRes.gates.g2, false, `Walker drain-bug decoy unexpectedly survived g2 on ${task.id}`);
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

console.log('check.mjs passed: 10 scaled-integer Vose oracles, 10 Float64 Vose decoys, and 10 Walker drain-bug decoys verified across all 4 gates.');
