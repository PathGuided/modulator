import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { checkPlan, digest, studies } from '../../trials/registry.mjs';
import {
  TASKS,
  TRIAL_DIR,
  buildHrwPrompt,
  gradeHrwSubmission,
  readTrialJson,
} from './tasks.mjs';

// 1. Verify VM infinite-loop timeout guard
{
  const t0 = TASKS[0];
  const hangCode = `class ${t0.className} { constructor() { while (true) {} } }`;
  const hangGrade = gradeHrwSubmission(t0, hangCode, false);
  assert.equal(hangGrade.pass, false);
  assert.equal(hangGrade.mark, 'F');
  assert.equal(hangGrade.failureKind, 'infinite_loop_or_timeout');
}

// 2. Verify all 10 prospective weighted consistent-sharding tasks (4 gates each)
assert.equal(TASKS.length, 10, 'Expected 10 prospective tasks');
const seenIds = new Set();

for (const task of TASKS) {
  assert.ok(!seenIds.has(task.id), `Duplicate task id ${task.id}`);
  seenIds.add(task.id);

  // Strict disjointness against scratch calibration tasks
  assert.ok(
    !/cal-al2|RelayClusterRouter|MqttBrokerSharder/i.test(task.id + task.className),
    `Calibration leak on ${task.id}`,
  );

  const oracleGrade = gradeHrwSubmission(task, task.oracleSource, false);
  assert.equal(oracleGrade.pass, true, `${task.id}: oracleSource failed: ${oracleGrade.detail}`);
  assert.equal(oracleGrade.mark, 'P');
  assert.equal(oracleGrade.gatesPassed, 4);

  const decoyGrade = gradeHrwSubmission(task, task.naiveDecoySource, false);
  assert.equal(decoyGrade.pass, false, `${task.id}: naiveDecoySource unexpectedly passed!`);
  assert.equal(decoyGrade.mark, 'F');

  for (const arm of ['direct', 'consistent-sharding-advice', 'hrw-exponential-bounded-spillover']) {
    const prompt = buildHrwPrompt(task, arm);
    assert.ok(prompt.includes(task.className));
    assert.ok(!prompt.includes('oracleSource'));
  }

  console.log(
    `[check] ${task.id.padEnd(36)} class=${task.className.padEnd(28)} oracle=4/4 gates | decoy caught at gate ${decoyGrade.gatesPassed + 1}/4 (${decoyGrade.failureKind})`,
  );
}

// Keep the first three gates correct so each bad batch actually reaches Gate 4.
// Run with node research/interventions/bounded-load-consistent-hashing/check.mjs
for (const [className, method, result] of [
  ['StreamConsumerAssigner', 'rebalanceBounded', '[]'],
  ['CdnEdgePopRouter', 'routeBurstWithCap', 'keys.map(() => "unknown")'],
  ['KvRackShardPlacer', 'placeWriteBatchBounded', '{ unknown: keys.length }'],
  ['MetricsIngesterRing', 'ingestBatchBounded', '{ assigned: keys.map(() => "i1"), spilledCount: 175 }'],
  ['LedgerCellRouter', 'routeTransactionsBounded', '{ cellByIndex: keys.map(() => "c1"), loadByCell: { c1: 400, c2: 400 } }'],
  ['FeatureCacheSharder', 'routeReadsBounded', 'keys.map((_, i) => i % 5 < 3 ? "s1" : "s2")'],
]) {
  const task = TASKS.find(t => t.className === className);
  const source = `${task.oracleSource}\n${className}.prototype.${method} = keys => (${result});`;
  const grade = gradeHrwSubmission(task, source);
  assert.equal(grade.gatesPassed, 3, method);
  assert.equal(grade.failureKind, 'unbounded_overload_or_cap_violation', method);
}

// 3. Validate plan.json and trial directory integrity via registry studies()
const plan = readTrialJson('plan');
checkPlan(plan);
assert.deepEqual(plan.tasks, TASKS.map((t) => t.id));
const trialState = [...studies()].find(
  (s) => s.key === 'bounded-load-consistent-hashing/monotonic-weighted-sharding-and-capacity-caps',
);
assert.ok(trialState, 'Trial entry not found in registry studies()');
console.log(
  `bounded-load-consistent-hashing check passed (status=${trialState.status}, planHash=${digest(plan)}).`,
);

if (existsSync(join(TRIAL_DIR, 'observations.json')) && existsSync(join(TRIAL_DIR, 'result.json'))) {
  await import('./analyze.mjs');
}
