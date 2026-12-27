// Deterministic offline verification for bresenham-integer-error-dda:
// 1. Verifies all 10 reference OracleClasses pass all 4 DDA gates directly AND inside single-realm node:vm.
// 2. Verifies all 30 orthogonal negative-control mutants (10 FloatDriftBugClass, 10 BoundaryPrecisionBugClass,
//    10 SlowSteppingBugClass) fail UNIQUELY on their respective gate while passing the other 3 gates!
// 3. Verifies arm prompt builders (direct, drift-free-stepping-advice, bresenham-integer-accumulator-dda).
// 4. Verifies plan.json (and observations.json + result.json once present) against research/trials/registry.mjs.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { checkPlan, digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assignments, score } from '../../trials/paired.mjs';
import { buildBresenhamPrompt } from './prompts.mjs';
import { gradeBresenhamSubmission, TASK_IDS, TASKS } from './tasks.mjs';
import { analyze } from './analyze.mjs';

const trialDir = new URL('./trials/drift-free-integer-dda-and-grid-traversal/', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('./plan.json', trialDir), 'utf8'));
checkPlan(plan);

const { planHash, jobs } = assignments(plan);
assert.equal(planHash, digest(plan));
assert.deepEqual(plan.tasks, TASK_IDS);
assert.equal(jobs.length, plan.models.length * plan.tasks.length * Object.keys(plan.arms).length * plan.repeats);

for (const task of TASKS) {
  const pDir = buildBresenhamPrompt(task, 'direct');
  const pAdv = buildBresenhamPrompt(task, 'drift-free-stepping-advice');
  const pBre = buildBresenhamPrompt(task, 'bresenham-integer-accumulator-dda');
  assert.notEqual(pDir, pAdv);
  assert.notEqual(pAdv, pBre);
  assert.ok(pBre.includes('Bresenham (1965)') && pBre.includes('BigInt'));

  // 1. OracleClass passes all 4 gates directly
  task.runBasicProbe(task.OracleClass);
  task.runZeroDriftProbe(task.OracleClass);
  task.runBoundaryProbe(task.OracleClass);
  task.runSpeedProbe(task.OracleClass);

  // 2. FloatDriftBugClass fails UNIQUELY on runZeroDriftProbe
  task.runBasicProbe(task.FloatDriftBugClass);
  task.runBoundaryProbe(task.FloatDriftBugClass);
  task.runSpeedProbe(task.FloatDriftBugClass);
  let driftPassed = false;
  try {
    task.runZeroDriftProbe(task.FloatDriftBugClass);
    driftPassed = true;
  } catch {}
  assert.equal(driftPassed, false, `Expected FloatDriftBugClass to fail zeroDrift probe on ${task.id}`);

  // 3. BoundaryPrecisionBugClass fails UNIQUELY on runBoundaryProbe
  task.runBasicProbe(task.BoundaryPrecisionBugClass);
  task.runZeroDriftProbe(task.BoundaryPrecisionBugClass);
  task.runSpeedProbe(task.BoundaryPrecisionBugClass);
  let bndPassed = false;
  try {
    task.runBoundaryProbe(task.BoundaryPrecisionBugClass);
    bndPassed = true;
  } catch {}
  assert.equal(bndPassed, false, `Expected BoundaryPrecisionBugClass to fail boundary probe on ${task.id}`);

  // 4. SlowSteppingBugClass fails UNIQUELY on runSpeedProbe
  task.runBasicProbe(task.SlowSteppingBugClass);
  task.runZeroDriftProbe(task.SlowSteppingBugClass);
  task.runBoundaryProbe(task.SlowSteppingBugClass);
  let speedPassed = false;
  try {
    task.runSpeedProbe(task.SlowSteppingBugClass);
    speedPassed = true;
  } catch {}
  assert.equal(speedPassed, false, `Expected SlowSteppingBugClass to fail speed probe on ${task.id}`);

  // 5. Single-realm node:vm grader check on OracleSource
  const wrapped = `\`\`\`js\n${task.oracleSource}\n\`\`\``;
  const g = gradeBresenhamSubmission(task, { text: wrapped, cutoff: false });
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
    `check ok: 10 Bresenham integer DDA engines (40 gates + 30 orthogonal mutants) + ${obs.outcomes.length} outcomes verified (planHash=${planHash}, usd=$${sumUsd(obs.outcomes).toFixed(6)})`,
  );
} else {
  console.log(
    `check ok (pre-dispatch): 10 Bresenham integer DDA engines (40 gates + 30 orthogonal mutants, ${jobs.length} jobs) verified (planHash=${planHash})`,
  );
}
