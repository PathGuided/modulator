// Deterministic offline verification for goldberg-exact-integer-basis:
// 1. Verifies all 10 tasks generate 120 vectors each (1,200 total), that `oracle` executes cleanly on all 1,200 vectors,
//    AND that `naiveFloatStub` (standard IEEE-754 Number arithmetic + Math.round(x * 100) + float Hamilton)
//    diverges from `oracle` on EVERY SINGLE TASK (10/10 float-drift sensitivity proof!).
// 2. Verifies arm prompt builders and IIFE-isolated node:vm grader.
// 3. Verifies plan.json (and observations.json + result.json once present) against research/trials/registry.mjs.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { checkPlan, digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assignments, score } from '../../trials/paired.mjs';
import { gradeGoldbergReply } from './math-basis.mjs';
import { buildGoldbergPrompt } from './prompts.mjs';
import { TASK_IDS, TASKS } from './tasks.mjs';
import { analyze } from './analyze.mjs';

const trialDir = new URL('./trials/exact-rational-hamilton-basis/', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('./plan.json', trialDir), 'utf8'));
checkPlan(plan);

const { planHash, jobs } = assignments(plan);
assert.equal(planHash, digest(plan));
assert.deepEqual(plan.tasks, TASK_IDS);
assert.equal(jobs.length, plan.models.length * plan.tasks.length * Object.keys(plan.arms).length * plan.repeats);

let totalVectors = 0;
for (const task of TASKS) {
  const pDir = buildGoldbergPrompt(task, 'direct');
  const pCau = buildGoldbergPrompt(task, 'floating-point-caution');
  const pGol = buildGoldbergPrompt(task, 'goldberg-bigint-hamilton-basis');
  assert.notEqual(pDir, pCau);
  assert.notEqual(pCau, pGol);
  assert.ok(pGol.includes('Goldberg-Fourier-Hamilton') && pGol.includes('BigInt'));

  const vectors = task.buildVectors();
  assert.equal(vectors.length, 120, `Expected 120 vectors on ${task.id}`);
  totalVectors += vectors.length;

  let floatDivergences = 0;
  for (let i = 0; i < vectors.length; i++) {
    const exp = task.oracle(structuredClone(vectors[i]));
    const flt = task.naiveFloatStub(structuredClone(vectors[i]));
    assert.ok(exp && typeof exp === 'object');
    try {
      assert.deepStrictEqual(flt, exp);
    } catch {
      floatDivergences += 1;
    }
  }
  assert.ok(
    floatDivergences > 0,
    `Expected naiveFloatStub to fail at least 1 IEEE-754 trap vector on ${task.id}, but 0/120 diverged!`,
  );
}

assert.equal(totalVectors, 1200);

// Verify IIFE isolation allows `const assert = require('assert')` without outer lexical collision
const dummyCode = "```js\nconst assert = { ok: true };\nfunction solve(x) { return JSON.parse(JSON.stringify(x)); }\n```";
const dummyTask = {
  buildVectors: () => [{ a: '1.00' }],
  oracle: (x) => x,
};
assert.equal(gradeGoldbergReply(dummyTask, { text: dummyCode, cutoff: false }).mark, 'P');

const obsUrl = new URL('./observations.json', trialDir);
const resUrl = new URL('./result.json', trialDir);
if (existsSync(obsUrl) || existsSync(resUrl)) {
  assert.ok(existsSync(obsUrl) && existsSync(resUrl), 'Expected both observations.json and result.json');
  const obs = JSON.parse(readFileSync(obsUrl, 'utf8'));
  const res = JSON.parse(readFileSync(resUrl, 'utf8'));
  assert.equal(obs.planHash, planHash);
  assert.equal(res.planHash, planHash);
  const recomputed = analyze(obs);
  assert.deepStrictEqual(recomputed, res);
  assert.deepStrictEqual(res.scores, score(plan, obs).scores);
  summarize(plan, res);
  console.log(
    `check ok: 10 exact-arithmetic tasks (${totalVectors} vectors) + ${obs.outcomes.length} outcomes verified (planHash=${planHash}, usd=$${sumUsd(obs.outcomes).toFixed(6)})`,
  );
} else {
  console.log(
    `check ok (pre-dispatch): 10 exact-arithmetic tasks (${totalVectors} vectors, 10/10 float-drift traps confirmed, ${jobs.length} jobs) verified (planHash=${planHash})`,
  );
}
