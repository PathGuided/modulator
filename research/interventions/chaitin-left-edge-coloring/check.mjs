import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { checkPlan, digest, studies } from '../../trials/registry.mjs';
import {
  TASKS,
  TRIAL_DIR,
  buildChaitinPrompt,
  getTaskCases,
  gradeChaitinSubmission,
  readTrialJson,
} from './tasks.mjs';

// 1. Verify VM infinite-loop timeout guard (must terminate cleanly in ~400ms without hanging host thread)
{
  const t0 = TASKS[0];
  const hangCode = `function ${t0.fnName}() { while (true) {} }`;
  const hangGrade = gradeChaitinSubmission(t0, hangCode, false);
  assert.equal(hangGrade.pass, false);
  assert.equal(hangGrade.mark, 'F');
  assert.equal(hangGrade.failureKind, 'runtime_error_or_timeout');
}

// 2. Verify all 10 prospective coloring tasks (5 interval + 5 interference, 28 cases each = 280 cases)
assert.equal(TASKS.length, 10, 'Expected 10 prospective tasks');
assert.equal(TASKS.filter((t) => t.kind === 'interval').length, 5);
assert.equal(TASKS.filter((t) => t.kind === 'interference').length, 5);
const seenIds = new Set();

for (const task of TASKS) {
  assert.ok(!seenIds.has(task.id), `Duplicate task id ${task.id}`);
  seenIds.add(task.id);

  // Strict disjointness against scratch calibration tasks
  assert.ok(
    !/cal-af1|assignChargingPads|packProcedureSuites|allocateUniformBanks/i.test(task.id + task.fnName),
    `Calibration leak on ${task.id}`,
  );

  const cases = getTaskCases(task);
  assert.equal(cases.length, 28, `${task.id}: expected 28 test cases, got ${cases.length}`);

  const oracleGrade = gradeChaitinSubmission(task, task.oracleSource, false);
  assert.equal(oracleGrade.pass, true, `${task.id}: oracleSource failed: ${oracleGrade.detail}`);
  assert.equal(oracleGrade.mark, 'P');
  assert.equal(oracleGrade.casesPassed, 28);

  const decoyGrade = gradeChaitinSubmission(task, task.decoySource, false);
  assert.equal(decoyGrade.pass, false, `${task.id}: decoySource unexpectedly passed!`);
  assert.equal(decoyGrade.mark, 'F');

  for (const arm of ['direct', 'slot-packing-efficiency-advice', 'hashimoto-chaitin-coloring']) {
    const prompt = buildChaitinPrompt(task, arm);
    assert.ok(prompt.includes(task.fnName));
    assert.ok(!prompt.includes('oracleSource'));
  }

  console.log(
    `[check] ${task.id.padEnd(36)} kind=${task.kind.padEnd(12)} oracle=28/28 | decoy caught at ${decoyGrade.casesPassed}/28 (${decoyGrade.failureKind})`,
  );
}

// 3. Validate plan.json and trial directory integrity via registry studies()
const plan = readTrialJson('plan');
checkPlan(plan);
assert.deepEqual(plan.tasks, TASKS.map((t) => t.id));
const trialState = [...studies()].find(
  (s) => s.key === 'chaitin-left-edge-coloring/conflict-graph-slot-and-register-packing',
);
assert.ok(trialState, 'Trial entry not found in registry studies()');
console.log(
  `chaitin-left-edge-coloring check passed (status=${trialState.status}, planHash=${digest(plan)}).`,
);

if (existsSync(join(TRIAL_DIR, 'observations.json')) && existsSync(join(TRIAL_DIR, 'result.json'))) {
  await import('./analyze.mjs');
}
