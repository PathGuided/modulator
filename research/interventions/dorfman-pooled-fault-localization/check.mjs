import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { checkPlan, digest, studies } from '../../trials/registry.mjs';
import {
  MAX_DORFMAN_PROBES,
  TASKS,
  TRIAL_DIR,
  buildDorfmanPrompt,
  getTaskDiagnostics,
  gradeDorfmanSubmission,
  hwangBinarySplitAssay,
  readTrialJson,
} from './tasks.mjs';

// 1. Exhaustively verify Hwang (1972) adaptive binary-splitting across ALL (16 choose 2) = 120 defective pairs,
//    all 16 (16 choose 1) singletons, and d = 0 all-clean!
{
  const unitIds = Array.from({ length: 16 }, (_, k) => `U_${k}`);
  let maxPairProbes = 0;
  for (let i = 0; i < 16; i++) {
    for (let j = i + 1; j < 16; j++) {
      const target = [`U_${i}`, `U_${j}`];
      const res = hwangBinarySplitAssay(
        unitIds,
        (pool) => {
          const hit = pool.find((u) => u === `U_${i}` || u === `U_${j}`);
          return hit ? { defective: true, witness: { hit } } : { defective: false, witness: null };
        },
        MAX_DORFMAN_PROBES,
      );
      assert.ok(
        res.probesUsed <= MAX_DORFMAN_PROBES,
        `Pair (${i},${j}) exceeded probe cap: ${res.probesUsed}`,
      );
      maxPairProbes = Math.max(maxPairProbes, res.probesUsed);
      assert.deepEqual(
        res.isolated.map((x) => x.unitId).sort(),
        [...target].sort(),
        `Pair (${i},${j}) failed exact isolation`,
      );
    }
  }
  for (let i = 0; i < 16; i++) {
    const res = hwangBinarySplitAssay(
      unitIds,
      (pool) => (pool.includes(`U_${i}`) ? { defective: true, witness: i } : { defective: false, witness: null }),
      MAX_DORFMAN_PROBES,
    );
    assert.ok(res.probesUsed <= MAX_DORFMAN_PROBES);
    assert.deepEqual(res.isolated.map((x) => x.unitId), [`U_${i}`]);
    assert.equal(res.certifiedCleanUnits.length, 15);
  }
  const cleanAll = hwangBinarySplitAssay(unitIds, () => ({ defective: false, witness: null }), MAX_DORFMAN_PROBES);
  assert.equal(cleanAll.isolated.length, 0);
  assert.equal(cleanAll.certifiedCleanUnits.length, 16);
  console.log(`[check] Hwang binary-splitting verified across all 120 pairs (maxProbes=${maxPairProbes}/${MAX_DORFMAN_PROBES}), 16 singletons, and d=0.`);
}

// 2. Verify VM infinite-loop timeout guard (must terminate cleanly in ~400ms without hanging host thread)
{
  const t0 = TASKS[0];
  const hangCode = `const UNITS = []; function ${t0.fnName}() { while (true) {} }`;
  const hangGrade = gradeDorfmanSubmission(t0, hangCode, false);
  assert.equal(hangGrade.pass, false);
  assert.equal(hangGrade.mark, 'F');
}

// 3. Verify all 10 prospective 16-stage double-entry tasks, Dorfman zero-oracle localization, and collateral detection
assert.equal(TASKS.length, 10, 'Expected 10 prospective tasks');
const seenIds = new Set();
const coveredDefectPositions = new Set();

for (const task of TASKS) {
  assert.ok(!seenIds.has(task.id), `Duplicate task id ${task.id}`);
  seenIds.add(task.id);

  // Strict disjointness against scratch calibration tasks
  assert.ok(
    !/cal-ab1|evaluateMarginBatch|planReplenishmentBatch|settleClearingBatch|reconcileWarehouseBatch/i.test(
      task.id + task.fnName,
    ),
    `Calibration leak on ${task.id}`,
  );

  const lines = task.buggyCode.trim().split('\n').length;
  assert.ok(lines >= 220 && lines <= 320, `${task.id}: expected 220-320 lines, got ${lines}`);
  assert.equal(task.defectiveUnits.length, 2, `${task.id}: expected d=2 defectiveUnits`);
  for (const u of task.defectiveUnits) coveredDefectPositions.add(u);

  const cleanGrade = gradeDorfmanSubmission(task, task.cleanCode, false);
  assert.equal(cleanGrade.pass, true, `${task.id}: cleanCode failed: ${cleanGrade.detail}`);
  assert.equal(cleanGrade.mark, 'P');
  assert.equal(cleanGrade.defectiveFixedCount, 2);
  assert.equal(cleanGrade.collateralBrokenCleanUnits.length, 0);

  const buggyGrade = gradeDorfmanSubmission(task, task.buggyCode, false);
  assert.equal(buggyGrade.pass, false, `${task.id}: buggyCode unexpectedly passed`);
  assert.equal(buggyGrade.mark, 'F');
  assert.equal(buggyGrade.failureKind, 'incomplete_defect_repair');
  assert.deepEqual(buggyGrade.unfixedDefectiveUnits.sort(), [...task.defectiveUnits].sort());
  assert.equal(buggyGrade.collateralBrokenCleanUnits.length, 0);

  // Verify collateral healthy-unit corruption detector
  const healthyTarget = Array.from({ length: 16 }, (_, i) => `U_${i}`).find(
    (u) => !task.defectiveUnits.includes(u),
  );
  const sabotagedClean = task.cleanCode.replace(
    new RegExp(`(id: '${healthyTarget}',[\\s\\S]*?)apply\\(rec, st\\) \\{`),
    `$1apply(rec, st) { st.flags ^= 0x3ffff; return;`,
  );
  const collateralGrade = gradeDorfmanSubmission(task, sabotagedClean, false);
  assert.equal(collateralGrade.pass, false);
  assert.equal(collateralGrade.failureKind, 'collateral_clean_unit_corruption');
  assert.ok(collateralGrade.collateralBrokenCleanUnits.includes(healthyTarget));

  // Verify real $0-LLM Dorfman-Hwang assay on buggyCode (zero cleanCode access!)
  const diag = getTaskDiagnostics(task);
  assert.ok(diag.dorfman.probesUsed <= MAX_DORFMAN_PROBES, `${task.id}: probesUsed=${diag.dorfman.probesUsed}`);
  assert.equal(diag.dorfman.certifiedCleanUnits.length, 14, `${task.id}: expected 14 certified clean units, got ${diag.dorfman.certifiedCleanUnits.length}`);
  assert.deepEqual(
    diag.dorfman.isolated.map((x) => x.unitId).sort(),
    [...task.defectiveUnits].sort(),
    `${task.id}: Dorfman isolated wrong units`,
  );
  assert.equal(diag.unpooledSubbatches.length, MAX_DORFMAN_PROBES);
  assert.ok(
    diag.compositeReport.massConservationViolations + diag.compositeReport.subsetAuditViolations > 0,
    `${task.id}: compositeReport had 0 violations`,
  );

  for (const arm of [
    'end-to-end-composite-failure',
    'unpooled-subbatch-failures',
    'dorfman-binary-splitting-certificate',
  ]) {
    const prompt = buildDorfmanPrompt(task, arm);
    assert.ok(prompt.includes(task.fnName));
    assert.ok(!prompt.includes('cleanCode'));
  }

  console.log(
    `[check] ${task.id.padEnd(38)} lines=${lines} defects=${task.defectiveUnits.join(',').padEnd(8)} dorfmanProbes=${diag.dorfman.probesUsed}/10 clean=${diag.dorfman.certifiedCleanUnits.length}/14 (${diag.dorfman.assayMs}ms)`,
  );
}

assert.equal(
  coveredDefectPositions.size,
  16,
  `Expected all 16 positions U_0..U_15 covered across 10 tasks, got ${coveredDefectPositions.size}`,
);

// 4. Validate plan.json and trial directory integrity via registry studies()
const plan = readTrialJson('plan');
checkPlan(plan);
assert.deepEqual(plan.tasks, TASKS.map((t) => t.id));
const trialState = [...studies()].find(
  (s) => s.key === 'dorfman-pooled-fault-localization/adaptive-group-testing-localization',
);
assert.ok(trialState, 'Trial entry not found in registry studies()');
console.log(
  `dorfman-pooled-fault-localization check passed (status=${trialState.status}, planHash=${digest(plan)}).`,
);

if (existsSync(join(TRIAL_DIR, 'observations.json')) && existsSync(join(TRIAL_DIR, 'result.json'))) {
  await import('./analyze.mjs');
}
