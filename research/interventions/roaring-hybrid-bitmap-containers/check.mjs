// Offline deterministic verification for roaring-hybrid-bitmap-containers:
// 1. Verifies all 10 Roaring 32-bit hybrid bitmap tasks have unique IDs and 3-gate check scripts.
// 2. Verifies every task's Lemire Roaring `oracleCode` passes all 3 gates (g1..g3).
// 3. Verifies every task's `signedBitwiseDecoyCode` (missing `>>> 0` egress coercion & bit-31 rank mask)
//    deterministically FAILS g1 (`unsigned_u32_or_bit31_rank_select_bug`).
// 4. Verifies every task's `noDemotionDecoyCode` (omitting `Bitmap -> Uint16Array` demotion when
//    cardinality drops `<= 4096`) passes g1 & g2 and deterministically FAILS g3
//    (`missing_demotion_or_empty_chunk_leak`).
// 5. Verifies all trial folders against `registry.mjs` and `paired.mjs`.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { TASKS } from './tasks.mjs';
import { ARMS, buildRoaringBitmapPrompt } from './prompts.mjs';
import { gradeRoaringBitmapCandidate } from './grader.mjs';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { score } from '../../trials/paired.mjs';

assert.equal(TASKS.length, 10, 'Expected 10 disjoint Roaring hybrid bitmap tasks');
assert.equal(new Set(TASKS.map(t => t.id)).size, 10, 'Duplicate task ID');

for (const task of TASKS) {
  for (const arm of ARMS) {
    const p = buildRoaringBitmapPrompt(task, arm);
    assert.ok(p.includes(task.entryFn), `${task.id}/${arm} prompt missing entryFn`);
  }

  const oracleRes = gradeRoaringBitmapCandidate(task, task.oracleCode, 1500);
  assert.equal(
    oracleRes.pass,
    true,
    `Oracle failed on ${task.id}: ${oracleRes.primaryFault} (${oracleRes.detail})`,
  );
  assert.deepEqual(oracleRes.gates, { g1: true, g2: true, g3: true });

  const signedRes = gradeRoaringBitmapCandidate(task, task.signedBitwiseDecoyCode, 1500);
  assert.equal(signedRes.pass, false, `Signed-bitwise decoy unexpectedly passed ${task.id}`);
  assert.equal(signedRes.gates.g1, false, `Signed-bitwise decoy unexpectedly survived g1 on ${task.id}`);
  assert.equal(signedRes.primaryFault, 'unsigned_u32_or_bit31_rank_select_bug');

  const noDemoteRes = gradeRoaringBitmapCandidate(task, task.noDemotionDecoyCode, 1500);
  assert.equal(noDemoteRes.pass, false, `No-demotion decoy unexpectedly passed ${task.id}`);
  assert.equal(noDemoteRes.gates.g1, true, `No-demotion decoy failed g1 on ${task.id}: ${noDemoteRes.detail}`);
  assert.equal(noDemoteRes.gates.g2, true, `No-demotion decoy failed g2 on ${task.id}: ${noDemoteRes.detail}`);
  assert.equal(noDemoteRes.gates.g3, false, `No-demotion decoy unexpectedly survived g3 on ${task.id}`);
  assert.equal(noDemoteRes.primaryFault, 'missing_demotion_or_empty_chunk_leak');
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

console.log('check.mjs passed: 10 Lemire Roaring oracles, 10 signed-bitwise decoys, and 10 no-demotion decoys verified across all 3 gates.');
