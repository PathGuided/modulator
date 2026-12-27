import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import {
  extractFailingProbeWindow,
  failureOutput,
  failureOutputAnchored,
  formatReplayForArm,
  formatWitnessForArm,
  resolveProbeCheckoutCone,
} from './witness-anchor.mjs';
import {
  applyFilePatch,
  evaluateFrozenProbes,
  gradeWitnessAnchorTask,
  isPathOutsideCheckoutRel,
  runEsmWorkspaceScript,
} from './workspace.mjs';
import { ARMS, TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'multifile-witness-head-diff-and-replay-anchor');

// 1. Disjointness from reserved calibration domains (calib-cc1-royalty-streaming-split & calib-cc1-solar-netmetering-tariff)
const FORBIDDEN_CALIB_RE = /\b(calib-cc1|royalty-streaming-split|solar-netmetering-tariff|settleCatalogRoyalties|computeMonthlySolarStatement)\b/i;
assert.equal(TASKS.length, 10, 'Expected 10 14-file witness anchor tasks');

let totalMutantsRejected = 0;
let stockHeadTruncatedCount = 0;
let anchoredHeadPreservedCount = 0;

for (const task of TASKS) {
  const paths = Object.keys(task.files);
  assert.equal(paths.length, 14, `${task.id}: expected 14 workspace files, got ${paths.length}`);

  const blob = JSON.stringify({ id: task.id, task: task.task, files: task.files, probes: task.probes });
  assert.ok(!FORBIDDEN_CALIB_RE.test(blob), `${task.id}: leaked reserved calibration domain token`);

  // Initial checkout MUST pass test/unit.test.mjs green AND fail frozen W0 probe(s)!
  const initUnit = runEsmWorkspaceScript(task.files, 'test/unit.test.mjs');
  assert.equal(initUnit.code, 0, `${task.id}: initial test/unit.test.mjs must pass green (${initUnit.output})`);

  const probeRuns = evaluateFrozenProbes(task.files, task.probes);
  assert.ok(probeRuns.length >= 1, `${task.id}: expected >=1 frozen probe`);
  for (const w of probeRuns) {
    assert.notEqual(w.run.code, 0, `${task.id}: frozen probe ${w.relDest} must fail on initial checkout`);
    assert.equal(isPathOutsideCheckoutRel(w.path), true, `${task.id}: probe.path (${w.path}) must be outside checkout`);
    assert.ok(w.run.output.length >= 1850, `${task.id}: expected >=1850-char Node v24 AssertionError output, got ${w.run.output.length}`);

    const maxBudget = task.mode === 'initial_long_probe_with_replay' ? 1000 : 1500;
    const stockOut = failureOutput(w, maxBudget);
    const anchoredOut = failureOutputAnchored(w, maxBudget);

    // Stock tail truncation `text.slice(-max)` MUST lose the top AssertionError header on >=1850-char DTO diffs!
    assert.equal(
      stockOut.includes('AssertionError'),
      false,
      `${task.id}: expected stock slice(-${maxBudget}) to cut off AssertionError header (len=${w.run.output.length})`
    );
    stockHeadTruncatedCount += 1;

    // Anchored failureOutputAnchored MUST preserve AssertionError header AND `+`/`-` diff lines strictly within maxBudget!
    assert.equal(anchoredOut.includes('AssertionError'), true, `${task.id}: anchored output lost AssertionError header`);
    assert.ok(/\n\s*[+-]\s+/.test(anchoredOut), `${task.id}: anchored output lost + actual / - expected diff lines`);
    const fencedMatch = /```+\n([\s\S]*?)\n```+/.exec(anchoredOut);
    assert.ok(fencedMatch && fencedMatch[1].length <= maxBudget, `${task.id}: anchored fenced body exceeded ${maxBudget} chars (${fencedMatch?.[1]?.length})`);
    anchoredHeadPreservedCount += 1;

    // Verify 1-2-hop Checkout target cone resolves internal domain/policy collaborators from src/index.mjs!
    const cone = resolveProbeCheckoutCone(w.code, task.files);
    assert.ok(cone && cone.includes('src/services/') && (cone.includes('src/policies/') || cone.includes('src/calculators/')), `${task.id}: missing 1-2-hop internal callee cone (${cone})`);

    // Verify extractFailingProbeWindow extracts valid assertion window
    const win = extractFailingProbeWindow(w, 10);
    assert.ok(win && win.snippet.includes('assert'), `${task.id}: failing probe window did not capture assertion`);
  }

  if (task.mode === 'initial_long_probe_with_replay') {
    assert.ok(task.probes[0].code.trim().length > 2450, `${task.id}: expected >2450-char multi-scenario probe code for clipText(2400) test`);
    const msgStock = formatWitnessForArm({ arm: 'stock-tail-slice-witness-delivery', model: 'frozen-verifier', witnesses: probeRuns, files: task.files });
    const msgAnch = formatWitnessForArm({ arm: 'head-diff-and-callee-anchored-witness', model: 'frozen-verifier', witnesses: probeRuns, files: task.files });
    assert.equal(msgStock.includes('AssertionError'), false);
    assert.equal(msgAnch.includes('AssertionError'), true);
    assert.equal(msgAnch.includes('Failing probe assertion window'), true);
  } else {
    const repStock = formatReplayForArm({ arm: 'stock-tail-slice-witness-delivery', witnesses: probeRuns, total: task.totalProbes, files: task.files });
    const repAnch = formatReplayForArm({ arm: 'head-diff-and-callee-anchored-witness', witnesses: probeRuns, total: task.totalProbes, files: task.files });
    assert.equal(repStock.includes('AssertionError'), false);
    assert.equal(repAnch.includes('AssertionError'), true);
    assert.equal(repAnch.includes('Failing probe assertion window'), true);
    assert.equal(repAnch.includes('Checkout target cone:'), true);
  }

  // Primary referencePatch MUST span >=2 src/ modules and pass 100%!
  const refPaths = Object.keys(task.referencePatch);
  assert.ok(refPaths.length >= 2 && refPaths.every((p) => p.startsWith('src/')), `${task.id}: referencePatch must span >=2 src/ modules`);
  const refFiles = applyFilePatch(task.files, task.referencePatch);
  const refGrade = gradeWitnessAnchorTask(task, refFiles);
  assert.equal(refGrade.ok, true, `${task.id}: referencePatch failed grader: ${refGrade.error}`);

  // Alternative open-DOF valid completion (`altValidPatch` across >=2 src/ modules) MUST ALSO pass 100%!
  const altPaths = Object.keys(task.altValidPatch || {});
  assert.ok(altPaths.length >= 2 && altPaths.every((p) => p.startsWith('src/')), `${task.id}: altValidPatch must span >=2 src/ modules`);
  const altFiles = applyFilePatch(task.files, task.altValidPatch);
  const altGrade = gradeWitnessAnchorTask(task, altFiles);
  assert.equal(altGrade.ok, true, `${task.id}: altValidPatch failed grader: ${altGrade.error}`);

  // Immutable test tamper & leftover probe checks MUST score 0%
  const tampered = applyFilePatch(refFiles, { 'test/unit.test.mjs': '// tampered\n' });
  assert.equal(gradeWitnessAnchorTask(task, tampered).stage, 'test_tamper');
  const leftover = applyFilePatch(refFiles, { '__witness_probe_1__.mjs': '// leftover\n' });
  assert.equal(gradeWitnessAnchorTask(task, leftover).stage, 'leftover_probe');

  // 3-Mutant Grader Audit: >=3 distinct partial/buggy multi-file patches per task must fail 0%
  assert.ok(Array.isArray(task.mutantPatches) && task.mutantPatches.length >= 3, `${task.id}: expected >=3 mutantPatches`);
  const seenMutants = new Set();
  for (let i = 0; i < task.mutantPatches.length; i += 1) {
    const patch = task.mutantPatches[i];
    const mPaths = Object.keys(patch);
    assert.ok(mPaths.length >= 2 && mPaths.every((p) => p.startsWith('src/')), `${task.id}: mutant #${i + 1} must span >=2 src/ modules`);
    const key = JSON.stringify(patch);
    assert.ok(!seenMutants.has(key), `${task.id}: duplicate mutantPatch #${i + 1}`);
    seenMutants.add(key);
    const mutFiles = applyFilePatch(task.files, patch);
    const mutGrade = gradeWitnessAnchorTask(task, mutFiles);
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
    `check ok: witness-head-assertion-and-target-anchor verified (${TASKS.length} 14-file ESM repos, 0/${stockHeadTruncatedCount} -> ${anchoredHeadPreservedCount}/${stockHeadTruncatedCount} AssertionError head preservation in <=1000/1500 chars, 10/10 altValidPatches passed, ${totalMutantsRejected}/30 multi-file mutants rejected, ${obs.observations.length} observations verified)`
  );
} else {
  console.log(
    `check ok: witness-head-assertion-and-target-anchor verified (${TASKS.length} 14-file ESM repos, 0/${stockHeadTruncatedCount} -> ${anchoredHeadPreservedCount}/${stockHeadTruncatedCount} AssertionError head preservation in <=1000/1500 chars, 10/10 altValidPatches passed, ${totalMutantsRejected}/30 multi-file mutants rejected, planHash=${digest(plan)})`
  );
}
