import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { assignments } from '../../trials/paired.mjs';
import { digest, sumUsd } from '../../trials/registry.mjs';
import { TRIAL_ID, analyze, readTrialJson } from './analyze.mjs';
import {
  LARGE_FILE_RAW_READ_LIMIT,
  SMALL_FILE_MAX_LINES,
  formatReadObservation,
} from './runtime.mjs';
import { TASKS, TASK_IDS } from './tasks.mjs';

const plan = readTrialJson('plan', TRIAL_ID);
const planHash = digest(plan);
assert.deepEqual(plan.tasks, TASK_IDS);
assert.equal(TASKS.length, 10);

let mutantChecks = 0;
let fisheyeChecks = 0;

for (const task of TASKS) {
  const initFiles = task.createInitialFiles();
  assert.equal(initFiles.size, 11, `${task.id}: expected 11 files in workspace`);
  assert.ok(
    task.engineLines > SMALL_FILE_MAX_LINES + 100,
    `${task.id}: expected engine file >350 lines (above widenSmallRead 250-line cap), got ${task.engineLines}`,
  );

  // 1. Unpatched repository must fail multi-file behavioral integration grader
  let initFailed = false;
  try {
    task.gradeRepository(initFiles);
  } catch {
    initFailed = true;
  }
  assert.ok(initFailed, `${task.id}: unpatched workspace unexpectedly passed`);

  // 2. Clean multi-file reference solution must pass 100%
  assert.equal(task.gradeRepository(task.createReferenceFiles()), true, `${task.id}: reference patch failed`);

  // 3. 3-Mutant Grader Audit: all 3 partial/buggy multi-file mutants must fail (0%)
  const mutants = task.createMutantFilesList();
  assert.ok(mutants.length >= 3, `${task.id}: expected >=3 mutants`);
  for (const [idx, mutFiles] of mutants.entries()) {
    let mutFailed = false;
    try {
      task.gradeRepository(mutFiles);
    } catch {
      mutFailed = true;
    }
    assert.ok(mutFailed, `${task.id}: mutant #${idx + 1} unexpectedly passed`);
    mutantChecks += 1;
  }

  const missingAudit = task.createReferenceFiles();
  missingAudit.set(task.enginePath, missingAudit.get(task.enginePath).replace(/^  recordAuditEvent\(.*$/m, ''));
  assert.throws(() => task.gradeRepository(missingAudit), /Audit log differs/);

  const missingExport = task.createReferenceFiles();
  missingExport.set(task.enginePath, missingExport.get(task.enginePath).replace(
    'export function resetEphemeralMetrics', 'function resetEphemeralMetrics',
  ));
  assert.throws(() => task.gradeRepository(missingExport), /Missing or incompatible engine export: resetEphemeralMetrics/);

  // 4. Verify Turn-0 window geometry across all 3 arms
  const engineSrc = initFiles.get(task.enginePath);
  const rawObs = formatReadObservation(
    'stock-raw-line-window',
    task.enginePath,
    engineSrc,
    task.initialReadStart,
    LARGE_FILE_RAW_READ_LIMIT,
  );
  const padObs = formatReadObservation(
    'symmetric-raw-line-padding',
    task.enginePath,
    engineSrc,
    task.initialReadStart,
    LARGE_FILE_RAW_READ_LIMIT,
  );
  const fishObs = formatReadObservation(
    'furnas-fisheye-block-read',
    task.enginePath,
    engineSrc,
    task.initialReadStart,
    LARGE_FILE_RAW_READ_LIMIT,
  );

  // Raw window severs both top signature and bottom return of primaryFn
  assert.ok(rawObs.startLine > task.primaryStartLine, `${task.id}: raw read did not sever function header`);
  assert.ok(rawObs.endLine < task.primaryEndLine, `${task.id}: raw read did not sever function tail`);
  // Symmetric padding uses identical +35 line budget (100 lines total) without snapping to primaryStartLine
  assert.equal(padObs.endLine - padObs.startLine + 1, 100);
  assert.ok(padObs.startLine > task.primaryStartLine, `${task.id}: symmetric pad unexpectedly reached function header`);
  // Furnas fisheye uses identical <=100 source-line budget while snapping cleanly across [primaryStartLine .. primaryEndLine] + outline
  assert.ok(fishObs.endLine - fishObs.startLine + 1 <= 100);
  assert.ok(fishObs.startLine <= task.primaryStartLine, `${task.id}: fisheye failed to snap to function header`);
  assert.ok(fishObs.endLine >= task.primaryEndLine, `${task.id}: fisheye failed to snap to function end`);
  assert.ok(fishObs.text.includes('[Fisheye declaration outline'), `${task.id}: missing fisheye outline`);
  fisheyeChecks += 1;
}

const { jobs } = assignments(plan);
assert.equal(jobs.length, 90);

const obsUrl = new URL(`./trials/${TRIAL_ID}/observations.json`, import.meta.url);
if (existsSync(obsUrl)) {
  const log = readTrialJson('observations', TRIAL_ID);
  const result = readTrialJson('result', TRIAL_ID);
  assert.equal(log.planHash, planHash);
  assert.equal(result.planHash, planHash);
  assert.equal(log.outcomes.length, jobs.length);
  const totalUsd = sumUsd(log.outcomes);
  assert.ok(totalUsd <= plan.budgetUsd, `Spend $${totalUsd} exceeded budget $${plan.budgetUsd}`);
  assert.deepEqual(analyze(log, TRIAL_ID), result);
  console.log(
    `check ok: 10 11-file repositories (${mutantChecks} mutants, ${fisheyeChecks} fisheye snaps) + 90 multi-turn episodes verified (planHash=${planHash}, usd=$${totalUsd.toFixed(6)})`,
  );
} else {
  console.log(
    `check pre-dispatch ok: 10 11-file repositories (${mutantChecks} mutants, ${fisheyeChecks} fisheye snaps) + 90 jobs scheduled (planHash=${planHash})`,
  );
}
