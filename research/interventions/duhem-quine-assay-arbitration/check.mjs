// Deterministic offline verification for duhem-quine-assay-arbitration:
// 1. Verifies all 12 tasks across all 1,920 hidden vectors:
//    - 6 Assay-Fault tasks: comment-free currentSolve passes 160/160 hidden vectors & assertedT !== actualA
//    - 6 Impl-Fault tasks: comment-free currentSolve fails xStar, assertedT === oracle(xStar), and surgicalFixCode passes 160/160 hidden vectors
// 2. Verifies prompt builders ensure Call 1 of blinded-pointwise-duhem-arbitrator contains ZERO code, ZERO A, and ZERO T!
// 3. Verifies plan.json (and observations.json + result.json once present) against research/trials/registry.mjs.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { checkPlan, digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assignments, score } from '../../trials/paired.mjs';
import { canonicalEqual, evalSolveInVm, gradeDuhemCode } from './grader.mjs';
import {
  buildBlindedPointwiseOraclePrompt,
  buildSingleCallPrompt,
  buildVerifiedDiscrepancyRepairPrompt,
} from './prompts.mjs';
import { TASK_IDS, TASKS } from './tasks.mjs';
import { analyze } from './analyze.mjs';

const trialDir = new URL('./trials/discrepancy-triage-and-repair/', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('./plan.json', trialDir), 'utf8'));
checkPlan(plan);

const { planHash, jobs } = assignments(plan);
assert.equal(planHash, digest(plan));
assert.deepEqual(plan.tasks, TASK_IDS);
assert.equal(jobs.length, plan.models.length * plan.tasks.length * Object.keys(plan.arms).length * plan.repeats);

const assayFaultCount = TASKS.filter((t) => t.isAssayFault).length;
const implFaultCount = TASKS.filter((t) => !t.isAssayFault).length;
assert.equal(assayFaultCount, 6);
assert.equal(implFaultCount, 6);

let totalVectors = 0;
for (const task of TASKS) {
  // Ensure ZERO comments inside currentSolve
  assert.ok(!/\/\//.test(task.currentSolve) && !/\/\*/.test(task.currentSolve), `Found comment in ${task.id} currentSolve`);

  // Verify epistemic isolation of Call 1 prompt
  const pStd = buildSingleCallPrompt(task, 'standard-test-failure-repair');
  const pWarn = buildSingleCallPrompt(task, 'symmetric-duhem-warning');
  const pBlind = buildBlindedPointwiseOraclePrompt(task);
  const pRep = buildVerifiedDiscrepancyRepairPrompt(task, task.oracle(structuredClone(task.xStar)));
  assert.notEqual(pStd, pWarn);
  assert.ok(!pBlind.includes(task.currentSolve.slice(0, 40)), `Call 1 leaked currentSolve on ${task.id}`);
  assert.ok(!pBlind.includes(task.testTitle), `Call 1 leaked testTitle on ${task.id}`);
  assert.ok(!pBlind.includes(JSON.stringify(task.assertedT)), `Call 1 leaked assertedT on ${task.id}`);
  assert.ok(pRep.includes('Specification-verified expected output'));

  const vectors = task.buildHiddenVectors();
  assert.equal(vectors.length, 160, `Expected 160 hidden vectors on ${task.id}`);
  totalVectors += vectors.length;

  const oracleOnX = task.oracle(structuredClone(task.xStar));
  const actualOnX = evalSolveInVm(task.currentSolve, task.xStar);
  assert.ok(canonicalEqual(actualOnX, task.actualA), `actualA mismatch on ${task.id}`);
  assert.ok(!canonicalEqual(task.actualA, task.assertedT), `Expected discrepancy A !== T on ${task.id}`);

  if (task.isAssayFault) {
    assert.ok(canonicalEqual(task.actualA, oracleOnX), `Assay-fault currentSolve must match oracle on xStar (${task.id})`);
    assert.ok(!canonicalEqual(task.assertedT, oracleOnX), `Assay-fault assertedT must differ from oracle on xStar (${task.id})`);
    const g = gradeDuhemCode(task, task.currentSolve);
    assert.equal(g.mark, 'P', `Assay-fault currentSolve failed hidden vectors on ${task.id}: ${g.failureKind}`);
  } else {
    assert.ok(!canonicalEqual(task.actualA, oracleOnX), `Impl-fault currentSolve must fail xStar (${task.id})`);
    assert.ok(canonicalEqual(task.assertedT, oracleOnX), `Impl-fault assertedT must match oracle on xStar (${task.id})`);
    const gBug = gradeDuhemCode(task, task.currentSolve);
    assert.equal(gBug.mark, 'F', `Impl-fault currentSolve unexpectedly passed on ${task.id}`);
    const gFix = gradeDuhemCode(task, task.surgicalFixCode);
    assert.equal(gFix.mark, 'P', `Impl-fault surgicalFixCode failed hidden vectors on ${task.id}: ${gFix.failureKind}`);
  }
}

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
    `check ok: 12 Duhem-Quine tasks (${totalVectors} hidden vectors) + ${obs.outcomes.length} outcomes verified (planHash=${planHash}, usd=$${sumUsd(obs.outcomes).toFixed(6)})`,
  );
} else {
  console.log(
    `check ok (pre-dispatch): 12 Duhem-Quine tasks (${totalVectors} hidden vectors, ${jobs.length} jobs) verified (planHash=${planHash})`,
  );
}
