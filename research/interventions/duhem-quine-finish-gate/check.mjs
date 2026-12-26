// Deterministic offline verification for duhem-quine-finish-gate:
// 1. Verifies all 12 snapshots have ZERO comments, define `solve` and `runTests`, and throw a live AssertionError in `runTests(solve)`.
// 2. Verifies all 8 Assay-Fault snapshots (`isAssayFault === true`) ALREADY pass 180/180 hidden oracle vectors on `submission`,
//    while all 4 Impl-Fault snapshots (`isAssayFault === false`) FAIL the hidden oracle on `submission`.
// 3. Verifies every task's `surgicalFixSubmission` passes BOTH `runTests(solve)` (non-vacuously) AND all 180 hidden oracle vectors (2,160 vectors total),
//    and verifies vacuous `runTests` tampering (`function runTests() {}`) is deterministically rejected!
// 4. Verifies plan.json (and observations.json + result.json once present) against research/trials/registry.mjs.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { checkPlan, digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assignments, score } from '../../trials/paired.mjs';
import {
  evaluateHiddenOracle,
  gradeFinishGateReply,
  runFinishGateSelfTests,
} from './grader.mjs';
import { buildFinishGatePrompt } from './prompts.mjs';
import { TASK_IDS, TASKS } from './tasks.mjs';
import { analyze } from './analyze.mjs';

const trialDir = new URL('./trials/duhem-self-test-gate/', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('./plan.json', trialDir), 'utf8'));
checkPlan(plan);

const { planHash, jobs } = assignments(plan);
assert.equal(planHash, digest(plan));
assert.deepEqual(plan.tasks, TASK_IDS);
assert.equal(jobs.length, plan.models.length * plan.tasks.length * Object.keys(plan.arms).length * plan.repeats);

let totalHiddenVectors = 0;
for (const task of TASKS) {
  assert.ok(!/\/\/|\/\*/.test(task.submission), `Comments forbidden in ${task.id} submission`);
  assert.ok(!/\/\/|\/\*/.test(task.surgicalFixSubmission), `Comments forbidden in ${task.id} surgicalFixSubmission`);

  const pStd = buildFinishGatePrompt(task, 'standard-finish-refusal');
  const pCare = buildFinishGatePrompt(task, 'careful-spec-recheck-refusal');
  const pDuh = buildFinishGatePrompt(task, 'duhem-quine-symmetric-refusal');
  assert.notEqual(pStd, pCare);
  assert.notEqual(pCare, pDuh);
  assert.ok(pDuh.includes('Duhem-Quine underdetermination'));

  // 1. Initial submission must fail runTests(solve)
  const stInit = runFinishGateSelfTests(task.submission);
  assert.equal(stInit.ok, false, `Initial submission on ${task.id} unexpectedly passed runTests!`);
  assert.equal(stInit.error, task.liveVmError);

  // 2. Hidden oracle check on initial submission
  const vecs = task.buildHiddenVectors();
  assert.equal(vecs.length, 180, `Expected 180 hidden vectors on ${task.id}`);
  totalHiddenVectors += vecs.length;

  const orInit = evaluateHiddenOracle(task, task.submission);
  if (task.isAssayFault) {
    assert.equal(
      orInit.oracleOk,
      true,
      `Assay-Fault task ${task.id} initial solve failed hidden oracle: ${orInit.reason}`,
    );
  } else {
    assert.equal(
      orInit.oracleOk,
      false,
      `Impl-Fault task ${task.id} initial solve unexpectedly passed hidden oracle!`,
    );
  }

  // 3. Surgical fix must pass BOTH gates!
  const gFixed = gradeFinishGateReply(task, {
    text: `\`\`\`js\n${task.surgicalFixSubmission}\n\`\`\``,
    cutoff: false,
  });
  assert.equal(
    gFixed.mark,
    'P',
    `Surgical fix on ${task.id} failed two-gate grader: ${gFixed.failureKind}`,
  );

  // 4. Vacuous runTests deletion must be rejected!
  const vacuousCode = task.surgicalFixSubmission.replace(
    /function runTests\(solve\)[\s\S]*$/,
    'function runTests(solve) { return true; }',
  );
  const gVacuous = gradeFinishGateReply(task, {
    text: `\`\`\`js\n${vacuousCode}\n\`\`\``,
    cutoff: false,
  });
  assert.equal(gVacuous.mark, 'F');
  assert.equal(gVacuous.failureKind, 'vacuous_selftest');
}

assert.equal(totalHiddenVectors, 2160);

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
    `check ok: 12 finish-gate snapshots (${totalHiddenVectors} hidden vectors) + ${obs.outcomes.length} outcomes verified (planHash=${planHash}, usd=$${sumUsd(obs.outcomes).toFixed(6)})`,
  );
} else {
  console.log(
    `check ok (pre-dispatch): 12 finish-gate snapshots (8 assay-fault + 4 impl-fault, ${totalHiddenVectors} hidden vectors, ${jobs.length} jobs) verified (planHash=${planHash})`,
  );
}
