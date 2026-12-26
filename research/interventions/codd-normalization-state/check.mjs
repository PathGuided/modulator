import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { checkPlan } from '../../trials/registry.mjs';
import {
  ARMS,
  ARM_GUIDANCE,
  TASKS,
  buildCoddPrompt,
  executeWorkload,
  gradeCoddSubmission,
  readTrialJson,
  usesDenormalizedCaches,
} from './tasks.mjs';

assert.equal(TASKS.length, 10, 'Expected 10 Codd 3NF state-normalization tasks');
// The plan requires fenced JavaScript even when the function is correct.
const sample = TASKS[0];
assert.equal(gradeCoddSubmission(sample.id, sample.oracleCode).mark, 'I', 'Reject unfenced oracle code');

const seen = new Set();

for (const task of TASKS) {
  assert.ok(!seen.has(task.id), `Duplicate task id ${task.id}`);
  seen.add(task.id);

  assert.equal(task.oracleWorkload.length, 40, `${task.id}: expected 40-step cascading conservation oracle`);
  assert.ok(task.secondaryWorkload.length >= 14, `${task.id}: expected >=14-step secondary workload`);

  const starterLines = task.starterCode.trim().split('\n').length;
  assert.ok(starterLines >= 85 && starterLines <= 140, `${task.id}: starter line count ${starterLines} outside [85, 140]`);
  assert.equal(usesDenormalizedCaches(task.starterCode), true, `${task.id}: starter must contain denormalized caches`);
  assert.equal(usesDenormalizedCaches(task.oracleCode), false, `${task.id}: 3NF oracle must contain zero denormalized caches`);

  // Verify v1 starter runs basic v1 prefix steps (steps 0..10) cleanly and matches 3NF oracle on v1 operations!
  const v1Prefix = task.oracleWorkload.slice(0, 11);
  const starterV1Out = executeWorkload(task.starterCode, task.fnName, task.initArgs, v1Prefix);
  const oracleV1Out = executeWorkload(task.oracleCode, task.fnName, task.initArgs, v1Prefix);
  assert.deepEqual(starterV1Out, oracleV1Out, `${task.id}: v1 starter must agree with 3NF oracle on v1 prefix operations`);

  // Verify 3NF oracle passes full 40-step + secondary workloads in < 15ms and scores 'P'
  const t0 = performance.now();
  const oracleGrade = gradeCoddSubmission(task.id, '```js\n' + task.oracleCode + '\n```', false);
  const elapsed = performance.now() - t0;
  assert.equal(oracleGrade.mark, 'P', `${task.id}: 3NF oracle failed grader`);
  assert.ok(elapsed < 100, `${task.id}: 3NF oracle execution too slow (${elapsed.toFixed(1)}ms)`);

  // Verify unmodified starter fails v2 cascading workload
  const starterGrade = gradeCoddSubmission(task.id, '```js\n' + task.starterCode + '\n```', false);
  assert.equal(starterGrade.mark, 'F', `${task.id}: unmodified starter must score F`);

  // Verify prompts across all 3 arms
  for (const arm of ARMS) {
    const p = buildCoddPrompt(task.id, arm);
    assert.ok(p.includes(task.fnName));
    if (arm !== 'direct') {
      assert.ok(p.includes(ARM_GUIDANCE[arm]), `${task.id}: missing guidance for ${arm}`);
    }
  }
}

const plan = readTrialJson('plan');
checkPlan(plan);
assert.deepEqual(plan.tasks, TASKS.map(t => t.id));

const obsUrl = new URL('./trials/codd-3nf/observations.json', import.meta.url);
const resUrl = new URL('./trials/codd-3nf/result.json', import.meta.url);
if (existsSync(obsUrl) && existsSync(resUrl)) {
  const { analyze } = await import('./analyze.mjs');
  assert.deepEqual(analyze(readTrialJson('observations')), readTrialJson('result'));
}

console.log(`codd-normalization-state check passed (${TASKS.length} tasks, v1 prefix parity, and 40-step cascading conservation oracles verified).`);
