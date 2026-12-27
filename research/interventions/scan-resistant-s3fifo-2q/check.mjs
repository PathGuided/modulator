// Deterministic offline verification for scan-resistant-s3fifo-2q:
// 1. Verifies all 10 reference OracleClasses pass all 4 cache gates directly AND inside single-realm node:vm.
// 2. Verifies all 30 orthogonal negative-control mutants (10 ShadowCapBugClass, 10 PlainLruBugClass,
//    10 UnagedLfuBugClass) fail UNIQUELY on their respective gate while passing the other 3 gates!
// 3. Verifies arm prompt builders (direct, scan-shift-cache-advice, yang-s3fifo-probation-ghost).
// 4. Verifies plan.json (and observations.json + result.json once present) against research/trials/registry.mjs.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { checkPlan, digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assignments, score } from '../../trials/paired.mjs';
import { buildS3FifoPrompt } from './prompts.mjs';
import { gradeS3FifoSubmission, TASK_IDS, TASKS } from './tasks.mjs';
import { analyze } from './analyze.mjs';

const trialDir = new URL('./trials/scan-and-shift-resistant-cache-eviction/', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('./plan.json', trialDir), 'utf8'));
checkPlan(plan);

const { planHash, jobs } = assignments(plan);
assert.equal(planHash, digest(plan));
assert.deepEqual(plan.tasks, TASK_IDS);
assert.equal(jobs.length, plan.models.length * plan.tasks.length * Object.keys(plan.arms).length * plan.repeats);

for (const task of TASKS) {
  const pDir = buildS3FifoPrompt(task, 'direct');
  const pAdv = buildS3FifoPrompt(task, 'scan-shift-cache-advice');
  const pS3f = buildS3FifoPrompt(task, 'yang-s3fifo-probation-ghost');
  assert.notEqual(pDir, pAdv);
  assert.notEqual(pAdv, pS3f);
  assert.ok(pS3f.includes('S3-FIFO') && pS3f.includes('Ghost'));

  // 1. OracleClass passes all 4 gates directly
  task.runFunctionalCapProbe(task.OracleClass);
  task.runScanResistanceProbe(task.OracleClass);
  task.runPhaseShiftProbe(task.OracleClass);
  task.runLinearSpeedProbe(task.OracleClass);

  // 2. ShadowCapBugClass fails UNIQUELY on runFunctionalCapProbe
  task.runScanResistanceProbe(task.ShadowCapBugClass);
  task.runPhaseShiftProbe(task.ShadowCapBugClass);
  task.runLinearSpeedProbe(task.ShadowCapBugClass);
  let capPassed = false;
  try {
    task.runFunctionalCapProbe(task.ShadowCapBugClass);
    capPassed = true;
  } catch {}
  assert.equal(capPassed, false, `Expected ShadowCapBugClass to fail functional/cap probe on ${task.id}`);

  // 3. PlainLruBugClass fails UNIQUELY on runScanResistanceProbe
  task.runFunctionalCapProbe(task.PlainLruBugClass);
  task.runPhaseShiftProbe(task.PlainLruBugClass);
  task.runLinearSpeedProbe(task.PlainLruBugClass);
  let scanPassed = false;
  try {
    task.runScanResistanceProbe(task.PlainLruBugClass);
    scanPassed = true;
  } catch {}
  assert.equal(scanPassed, false, `Expected PlainLruBugClass to fail scanResistance probe on ${task.id}`);

  // 4. UnagedLfuBugClass fails UNIQUELY on runPhaseShiftProbe
  task.runFunctionalCapProbe(task.UnagedLfuBugClass);
  task.runScanResistanceProbe(task.UnagedLfuBugClass);
  task.runLinearSpeedProbe(task.UnagedLfuBugClass);
  let shiftPassed = false;
  try {
    task.runPhaseShiftProbe(task.UnagedLfuBugClass);
    shiftPassed = true;
  } catch {}
  assert.equal(shiftPassed, false, `Expected UnagedLfuBugClass to fail phaseShift probe on ${task.id}`);

  // 5. Single-realm node:vm grader check on OracleSource
  const wrapped = `\`\`\`js\n${task.oracleSource}\n\`\`\``;
  const g = gradeS3FifoSubmission(task, { text: wrapped, cutoff: false });
  assert.equal(g.mark, 'P', `VM grader failed OracleClass on ${task.id}: ${g.failureKind}`);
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
    `check ok: 10 S3-FIFO caches (40 gates + 30 orthogonal mutants) + ${obs.outcomes.length} outcomes verified (planHash=${planHash}, usd=$${sumUsd(obs.outcomes).toFixed(6)})`,
  );
} else {
  console.log(
    `check ok (pre-dispatch): 10 S3-FIFO caches (40 gates + 30 orthogonal mutants, ${jobs.length} jobs) verified (planHash=${planHash})`,
  );
}
