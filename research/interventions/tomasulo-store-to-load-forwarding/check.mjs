import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { checkPlan, digest, studies } from '../../trials/registry.mjs';
import {
  TASKS,
  TRIAL_DIR,
  buildTomasuloPrompt,
  getTaskTraces,
  gradeTomasuloSubmission,
  readTrialJson,
} from './tasks.mjs';

// 1. Verify VM infinite-loop timeout guard (must terminate cleanly in ~350ms without hanging host thread)
{
  const t0 = TASKS[0];
  const hangCode = `class ${t0.className} { constructor() { while (true) {} } }`;
  const hangGrade = gradeTomasuloSubmission(t0, hangCode, false);
  assert.equal(hangGrade.pass, false);
  assert.equal(hangGrade.mark, 'F');
  assert.equal(hangGrade.failureKind, 'timeout_or_runtime_crash');
}

// 2. Verify all 10 prospective buffered overlay tasks (80 x 36 = 2,880 operations per task)
assert.equal(TASKS.length, 10, 'Expected 10 prospective tasks');
const seenIds = new Set();

for (const task of TASKS) {
  assert.ok(!seenIds.has(task.id), `Duplicate task id ${task.id}`);
  seenIds.add(task.id);

  // Strict disjointness against scratch calibration tasks
  assert.ok(
    !/cal-ab2|LedgerUnitOfWork|StagedInventorySession|VfsMoveTree/i.test(task.id + task.className),
    `Calibration leak on ${task.id}`,
  );

  const traces = getTaskTraces(task);
  assert.equal(traces.length, 80, `${task.id}: expected 80 traces`);
  for (const tr of traces) assert.equal(tr.ops.length, 36);

  const oracleGrade = gradeTomasuloSubmission(task, task.oracleSource, false);
  assert.equal(oracleGrade.pass, true, `${task.id}: oracleSource failed: ${oracleGrade.detail}`);
  assert.equal(oracleGrade.mark, 'P');
  assert.equal(oracleGrade.tracesPassed, 80);

  const decoyGrade = gradeTomasuloSubmission(task, task.naiveDecoySource, false);
  assert.equal(decoyGrade.pass, false, `${task.id}: naiveDecoySource unexpectedly passed!`);
  assert.equal(decoyGrade.mark, 'F');

  for (const arm of ['direct', 'cache-coherence-advice', 'tomasulo-forwarding-view']) {
    const prompt = buildTomasuloPrompt(task, arm);
    assert.ok(prompt.includes(task.className));
    assert.ok(!prompt.includes('oracleSource'));
  }

  console.log(
    `[check] ${task.id.padEnd(36)} class=${task.className.padEnd(28)} oracle=80/80 traces | decoy caught at ${decoyGrade.tracesPassed}/80 (${decoyGrade.failureKind})`,
  );
}

// 3. Validate plan.json and trial directory integrity via registry studies()
const plan = readTrialJson('plan');
checkPlan(plan);
assert.deepEqual(plan.tasks, TASKS.map((t) => t.id));
const trialState = [...studies()].find(
  (s) => s.key === 'tomasulo-store-to-load-forwarding/write-buffer-hazard-forwarding',
);
assert.ok(trialState, 'Trial entry not found in registry studies()');
console.log(
  `tomasulo-store-to-load-forwarding check passed (status=${trialState.status}, planHash=${digest(plan)}).`,
);

if (existsSync(join(TRIAL_DIR, 'observations.json')) && existsSync(join(TRIAL_DIR, 'result.json'))) {
  await import('./analyze.mjs');
}
