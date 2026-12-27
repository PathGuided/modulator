// Offline deterministic verification for dijkstra-tricolor-gc-write-barrier:
// 1. Verifies all 10 incremental GC & ephemeron tasks have unique IDs and 4-gate check scripts.
// 2. Verifies every task's Dijkstra+Hayes `oracleCode` passes all 4 gates (g1..g4).
// 3. Verifies every task's `noWriteBarrierDecoyCode` (incremental tri-color + ephemerons WITHOUT
//    the mutator insertion write barrier) passes g1 & g4 and deterministically FAILS g2
//    (`black_to_white_lost_object`).
// 4. Verifies all trial folders against `registry.mjs` and `paired.mjs`.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { TASKS } from './tasks.mjs';
import { ARMS, buildTricolorGcPrompt } from './prompts.mjs';
import { gradeTricolorGcCandidate } from './grader.mjs';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { score } from '../../trials/paired.mjs';

assert.equal(TASKS.length, 10, 'Expected 10 disjoint incremental GC & ephemeron tasks');
assert.equal(new Set(TASKS.map(t => t.id)).size, 10, 'Duplicate task ID');

for (const task of TASKS) {
  for (const arm of ARMS) {
    const p = buildTricolorGcPrompt(task, arm);
    assert.ok(p.includes(task.entryFn), `${task.id}/${arm} prompt missing entryFn`);
  }

  const oracleRes = gradeTricolorGcCandidate(task, task.oracleCode, 1500);
  assert.equal(
    oracleRes.pass,
    true,
    `Oracle failed on ${task.id}: ${oracleRes.primaryFault} (${oracleRes.detail})`,
  );
  assert.deepEqual(oracleRes.gates, { g1: true, g2: true, g3: true, g4: true });

  const decoyRes = gradeTricolorGcCandidate(task, task.noWriteBarrierDecoyCode, 1500);
  assert.equal(decoyRes.pass, false, `No-write-barrier decoy unexpectedly passed ${task.id}`);
  assert.equal(decoyRes.gates.g1, true, `Decoy failed g1 on ${task.id}`);
  assert.equal(decoyRes.gates.g2, false, `Decoy unexpectedly survived g2 write-barrier trap on ${task.id}`);
  assert.equal(decoyRes.gates.g4, true, `Decoy failed g4 on ${task.id}`);
  assert.equal(decoyRes.primaryFault, 'black_to_white_lost_object');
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

console.log('check.mjs passed: 10 Dijkstra+Hayes tri-color GC oracles and 10 write-barrier decoys verified across all 4 gates.');
