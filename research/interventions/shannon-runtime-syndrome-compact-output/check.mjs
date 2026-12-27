import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import {
  compactTestOutputForArm,
} from './syndrome-compact.mjs';
import {
  applyFilePatch,
  gradeSyndromeTask,
  runWorkspaceSuites,
} from './workspace.mjs';
import { TASKS, ARMS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'multifile-distinct-syndrome-runtime-output-compaction');

// 1. Disjointness from reserved calibration domains (calib-bu2-elevator-dispatch-bank & calib-bu2-optical-dwdm-channel-mux)
const FORBIDDEN_CALIB_RE = /\b(calib-bu2|elevator-dispatch|optical-dwdm|estimateHallEtaSec|resolveFireRecallTarget|channelFrequencyGhz|evaluateOsnrMargin)\b/i;
assert.equal(TASKS.length, 10, 'Expected 10 13-file runtime syndrome tasks');

let totalMutantsRejected = 0;

for (const task of TASKS) {
  const paths = Object.keys(task.files);
  assert.equal(paths.length, 13, `${task.id}: expected 13 workspace files, got ${paths.length}`);
  assert.equal(paths.filter((p) => p.startsWith('src/')).length, 6, `${task.id}: expected 6 src/ modules`);
  assert.equal(paths.filter((p) => p.startsWith('tests/')).length, 6, `${task.id}: expected 6 tests/ suites`);

  const blob = JSON.stringify({ id: task.id, task: task.task, files: task.files });
  assert.ok(!FORBIDDEN_CALIB_RE.test(blob), `${task.id}: leaked reserved calibration domain token`);

  // Initial checkout MUST fail suites (>120 lines triggering compactOutput) and expose 0/2 middle suites under stock lo++,hi-- AND 2/2 under Shannon distinct-syndrome compaction (<=120 lines, <=8192 bytes)!
  const initSuites = runWorkspaceSuites(task.files);
  assert.notEqual(initSuites.code, 0, `${task.id}: initial checkout must fail test suites`);
  const stockOut = compactTestOutputForArm({
    rawOutput: initSuites.rawOutput,
    exitCode: initSuites.code,
    arm: 'stock-outer-edge-compact-output',
  });
  const wideOut = compactTestOutputForArm({
    rawOutput: initSuites.rawOutput,
    exitCode: initSuites.code,
    arm: 'wider-170line-unclustered-compact',
  });
  const shannonOut = compactTestOutputForArm({
    rawOutput: initSuites.rawOutput,
    exitCode: initSuites.code,
    arm: 'shannon-distinct-syndrome-compact-output',
  });

  assert.ok(stockOut.original_lines > 180, `${task.id}: expected >180 raw lines, got ${stockOut.original_lines}`);
  assert.ok(stockOut.output_lines <= 120 && stockOut.output_bytes <= 8192, `${task.id}: stock output exceeded 120 lines / 8192 bytes`);
  assert.ok(wideOut.output_lines <= 170, `${task.id}: wider control exceeded 170 lines`);
  assert.ok(shannonOut.output_lines <= 120 && shannonOut.output_bytes <= 8192, `${task.id}: shannon output exceeded 120 lines / 8192 bytes`);

  const stockMidHits = task.middleSuiteMarkers.filter((m) => stockOut.text.includes(m)).length;
  const shannonMidHits = task.middleSuiteMarkers.filter((m) => shannonOut.text.includes(m)).length;
  assert.equal(stockMidHits, 0, `${task.id}: expected stock lo++,hi-- to starve middle suites (got ${stockMidHits}/2)`);
  assert.equal(shannonMidHits, 2, `${task.id}: expected Shannon syndrome compactor to preserve 2/2 middle suites (got ${shannonMidHits}/2)`);
  assert.ok(shannonOut.text.includes('[syndrome-collapsed:'), `${task.id}: missing [syndrome-collapsed:] annotation`);

  // Primary referencePatch MUST span >=3 src/ modules and pass 100%!
  const refPaths = Object.keys(task.referencePatch);
  assert.ok(refPaths.length >= 3 && refPaths.every((p) => p.startsWith('src/')), `${task.id}: referencePatch must span >=3 src/ modules`);
  const refFiles = applyFilePatch(task.files, task.referencePatch);
  const refGrade = gradeSyndromeTask(task, refFiles);
  assert.equal(refGrade.ok, true, `${task.id}: referencePatch failed grader: ${refGrade.error}`);

  // Alternative open-DOF valid completion (`altValidPatch` across >=3 src/ modules) MUST ALSO pass 100%!
  const altPaths = Object.keys(task.altValidPatch || {});
  assert.ok(altPaths.length >= 3 && altPaths.every((p) => p.startsWith('src/')), `${task.id}: altValidPatch must span >=3 src/ modules`);
  const altFiles = applyFilePatch(task.files, task.altValidPatch);
  const altGrade = gradeSyndromeTask(task, altFiles);
  assert.equal(altGrade.ok, true, `${task.id}: altValidPatch failed grader: ${altGrade.error}`);

  // Immutable test tamper check MUST score 0%
  const firstTestPath = paths.find((p) => p.startsWith('tests/'));
  const tampered = applyFilePatch(refFiles, { [firstTestPath]: '// tampered\n' });
  const tamperGrade = gradeSyndromeTask(task, tampered);
  assert.equal(tamperGrade.ok, false);
  assert.equal(tamperGrade.stage, 'test_tamper');

  // 3-Mutant Grader Audit: >=3 distinct partial/buggy multi-file patches per task must fail 0%
  assert.ok(Array.isArray(task.mutantPatches) && task.mutantPatches.length >= 3, `${task.id}: expected >=3 mutantPatches`);
  const seenMutants = new Set();
  for (let i = 0; i < task.mutantPatches.length; i++) {
    const patch = task.mutantPatches[i];
    const mPaths = Object.keys(patch);
    assert.ok(mPaths.length >= 2 && mPaths.every((p) => p.startsWith('src/')), `${task.id}: mutant #${i + 1} must span >=2 src/ modules`);
    const key = JSON.stringify(patch);
    assert.ok(!seenMutants.has(key), `${task.id}: duplicate mutantPatch #${i + 1}`);
    seenMutants.add(key);
    const mutFiles = applyFilePatch(task.files, patch);
    const mutGrade = gradeSyndromeTask(task, mutFiles);
    assert.equal(mutGrade.ok, false, `${task.id}: mutantPatch #${i + 1} unexpectedly passed grader!`);
    totalMutantsRejected += 1;
  }
}

// 2. Validate frozen plan.json and (if present) observations.json + result.json
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
checkPlan(plan);
assert.deepEqual(plan.tasks, TASKS.map((t) => t.id));
assert.deepEqual(Object.keys(plan.arms), ARMS);

const obsPath = join(trialDir, 'observations.json');
const resPath = join(trialDir, 'result.json');
if (existsSync(obsPath) && existsSync(resPath)) {
  const obs = JSON.parse(readFileSync(obsPath, 'utf8'));
  const result = JSON.parse(readFileSync(resPath, 'utf8'));
  assert.equal(obs.planHash, digest(plan), 'observations.json planHash mismatch');
  assert.equal(obs.observations.length, plan.models.length * ARMS.length * TASKS.length * plan.repeats);
  assert.ok(!/sk-or-v1-/i.test(JSON.stringify(obs)), 'Secret key pattern detected in observations.json');
  const comparisons = summarize(plan, result);
  assert.equal(comparisons.length, plan.models.length * ARMS.length);
  console.log(
    `check ok: shannon-runtime-syndrome-compact-output verified (${TASKS.length} 13-file ESM repos, 0/20 -> 20/20 Turn-1 middle-syndrome recall, 10/10 altValidPatches passed, ${totalMutantsRejected}/30 multi-file mutants rejected, ${obs.observations.length} observations verified)`
  );
} else {
  console.log(
    `check ok: shannon-runtime-syndrome-compact-output verified (${TASKS.length} 13-file ESM repos, 0/20 -> 20/20 Turn-1 middle-syndrome recall, 10/10 altValidPatches passed, ${totalMutantsRejected}/30 multi-file mutants rejected, planHash=${digest(plan)})`
  );
}
