import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { checkPlan, digest, studies } from '../../trials/registry.mjs';
import {
  TASKS,
  TRIAL_DIR,
  buildWfqPrompt,
  gradeWfqSubmission,
  readTrialJson,
} from './tasks.mjs';

// 1. Verify VM infinite-loop timeout guard (must terminate cleanly in ~450ms without hanging host thread)
{
  const t0 = TASKS[0];
  const hangCode = `class ${t0.className} { constructor() { while (true) {} } }`;
  const hangGrade = gradeWfqSubmission(t0, hangCode, false);
  assert.equal(hangGrade.pass, false);
  assert.equal(hangGrade.mark, 'F');
}

// 2. Verify all 10 prospective WFQ tasks (4 discrete-event probes each = 40 probes + 10 decoys)
assert.equal(TASKS.length, 10, 'Expected 10 prospective tasks');
const seenIds = new Set();

for (const task of TASKS) {
  assert.ok(!seenIds.has(task.id), `Duplicate task id ${task.id}`);
  seenIds.add(task.id);

  // Strict disjointness against scratch calibration tasks
  assert.ok(
    !/cal-af2|FairTranscodeMux|WeightedMailRelayQueue/i.test(task.id + task.className),
    `Calibration leak on ${task.id}`,
  );

  assert.equal(task.probes.length, 4, `${task.id}: expected 4 probes`);

  const oracleGrade = gradeWfqSubmission(task, task.oracleSource, false);
  assert.equal(oracleGrade.pass, true, `${task.id}: oracleSource failed: ${oracleGrade.detail}`);
  assert.equal(oracleGrade.mark, 'P');
  assert.equal(oracleGrade.probesPassed, 4);

  const decoyGrade = gradeWfqSubmission(task, task.decoySource, false);
  assert.equal(decoyGrade.pass, false, `${task.id}: decoySource unexpectedly passed!`);
  assert.equal(decoyGrade.mark, 'F');

  for (const arm of ['direct', 'fair-scheduling-advice', 'wfq-virtual-clock-clamp']) {
    const prompt = buildWfqPrompt(task, arm);
    assert.ok(prompt.includes(task.className));
    assert.ok(!prompt.includes('oracleSource'));
  }

  console.log(
    `[check] ${task.id.padEnd(36)} class=${task.className.padEnd(28)} oracle=4/4 probes | decoy caught (${decoyGrade.failureKind})`,
  );
}

// 3. Validate plan.json and trial directory integrity via registry studies()
const plan = readTrialJson('plan');
checkPlan(plan);
assert.deepEqual(plan.tasks, TASKS.map((t) => t.id));
const trialState = [...studies()].find(
  (s) => s.key === 'demers-virtual-time-fair-queuing/wfq-virtual-clock-and-idle-rejoin',
);
assert.ok(trialState, 'Trial entry not found in registry studies()');
console.log(
  `demers-virtual-time-fair-queuing check passed (status=${trialState.status}, planHash=${digest(plan)}).`,
);

if (existsSync(join(TRIAL_DIR, 'observations.json')) && existsSync(join(TRIAL_DIR, 'result.json'))) {
  await import('./analyze.mjs');
}
