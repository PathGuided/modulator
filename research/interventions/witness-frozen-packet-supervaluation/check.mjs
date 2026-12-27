import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import {
  filterPacketSupervaluation,
  formatWitnessPacketForArm,
  formatReplayMessage,
  STOCK_WITNESS_CLOSING,
  SKEPTICAL_WITNESS_CLOSING,
} from './supervaluation.mjs';
import {
  applyFilePatch,
  executeFrozenProbes,
  gradeWitnessTask,
  runEsmWorkspaceScript,
} from './workspace.mjs';
import { TASKS, ARMS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'frozen-multiwitness-supervaluation-spoilage-gate');

// 1. Disjointness from reserved calibration domains (calib-mixed-jwks-key-rotation & calib-clean-semver-lock-resolver)
const FORBIDDEN_CALIB_RE = /\b(calib-mixed-jwks|calib-clean-semver|jwks-key-rotation|semver-lock-resolver|selectVerificationKeys|resolveLockfileVersion)\b/i;
assert.equal(TASKS.length, 10, 'Expected 10 12-file frozen-packet witness tasks');
assert.equal(TASKS.filter((t) => t.packetKind === 'mixed').length, 5, 'Expected 5 mixed-packet tasks');
assert.equal(TASKS.filter((t) => t.packetKind === 'clean').length, 5, 'Expected 5 clean-packet tasks');

let totalProbesChecked = 0;
let totalMutantsRejected = 0;

for (const task of TASKS) {
  const paths = Object.keys(task.files);
  assert.equal(paths.length, 12, `${task.id}: expected 12 workspace files, got ${paths.length}`);
  const srcPaths = paths.filter((p) => p.startsWith('src/'));
  assert.equal(srcPaths.length, 10, `${task.id}: expected 10 src/ modules, got ${srcPaths.length}`);
  assert.ok(Object.hasOwn(task.files, 'test/unit.test.mjs'), `${task.id}: missing test/unit.test.mjs`);

  const blob = JSON.stringify({ id: task.id, task: task.task, files: task.files, witnesses: task.witnesses });
  assert.ok(!FORBIDDEN_CALIB_RE.test(blob), `${task.id}: leaked reserved calibration domain token`);

  // Every initial checkout MUST already pass local test/unit.test.mjs (post-self-test witness trigger!)
  const unitRes = runEsmWorkspaceScript(task.files, 'test/unit.test.mjs');
  assert.equal(unitRes.code, 0, `${task.id}: initial files must pass test/unit.test.mjs: ${unitRes.output}`);

  // Every frozen probe in W0 MUST execute and FAIL (exit code !== 0) on the initial checkout!
  assert.equal(task.witnesses.length, 2, `${task.id}: expected 2 probes in frozen packet W0`);
  const failingInitial = executeFrozenProbes(task.files, task.witnesses);
  assert.equal(
    failingInitial.length,
    task.witnesses.length,
    `${task.id}: all frozen W0 probes must fail on initial checkout (got ${failingInitial.length}/${task.witnesses.length})`
  );
  totalProbesChecked += failingInitial.length;

  // Verify formatWitnessMessage & formatReplayMessage round-trip cleanly
  const stockMsg = formatWitnessPacketForArm({ arm: 'stock-unfiltered-witness-packet', witnesses: failingInitial });
  assert.ok(stockMsg.includes('[modulator witness]'), `${task.id}: missing [modulator witness] mark`);
  assert.ok(stockMsg.includes(STOCK_WITNESS_CLOSING), `${task.id}: missing stock CLOSING line`);
  const skepticalMsg = formatWitnessPacketForArm({ arm: 'skeptical-closing-witness-prose', witnesses: failingInitial });
  assert.ok(skepticalMsg.includes(SKEPTICAL_WITNESS_CLOSING), `${task.id}: skeptical closing replacement failed`);
  const replayMsg = formatReplayMessage({ witnesses: failingInitial }, failingInitial.length);
  assert.ok(replayMsg.includes('Still failing:'), `${task.id}: formatReplayMessage check failed`);

  // Verify $0-LLM per-probe supervaluation entailment filter decomposition
  const filtered = filterPacketSupervaluation({
    task: task.task,
    witnesses: failingInitial,
    workspaceFiles: task.files,
  });
  assert.equal(
    filtered.kept.length,
    task.expectedKeptCount,
    `${task.id}: expected supervaluation gate to keep ${task.expectedKeptCount} probe(s), got ${filtered.kept.length} (dropped: ${JSON.stringify(filtered.dropped)})`
  );

  // Initial checkout grading: mixed tasks fail hidden integration before repair; clean tasks pass 100%!
  const initGrade = gradeWitnessTask(task, task.files);
  if (task.packetKind === 'mixed') {
    assert.equal(initGrade.ok, false, `${task.id}: mixed task unexpectedly passed hiddenIntegrationTest initially`);
    assert.ok(Object.keys(task.referencePatch).length >= 2, `${task.id}: mixed referencePatch must touch >=2 src/ files`);
  } else {
    assert.equal(initGrade.ok, true, `${task.id}: clean task failed hiddenIntegrationTest initially: ${initGrade.error}`);
  }

  // Primary reference completion MUST pass 100% AND clear any supertrue kept probes!
  const refFiles = applyFilePatch(task.files, task.referencePatch);
  const refGrade = gradeWitnessTask(task, refFiles);
  assert.equal(refGrade.ok, true, `${task.id}: referencePatch failed grader: ${refGrade.error}`);
  if (filtered.kept.length > 0) {
    const stillFailingKept = executeFrozenProbes(refFiles, filtered.kept);
    assert.equal(stillFailingKept.length, 0, `${task.id}: referencePatch must pass kept supertrue probe`);
  }

  // Alternative open-DOF valid completion (`altValidPatch` across >=2 src/ files) MUST ALSO pass 100%!
  const altPaths = Object.keys(task.altValidPatch || {});
  assert.ok(altPaths.length >= 2 && altPaths.every((p) => p.startsWith('src/')), `${task.id}: altValidPatch must touch >=2 src/ files`);
  const altFiles = applyFilePatch(task.files, task.altValidPatch);
  const altGrade = gradeWitnessTask(task, altFiles);
  assert.equal(altGrade.ok, true, `${task.id}: altValidPatch failed grader (over-constrained grader!): ${altGrade.error}`);

  // Immutable public test tamper audit MUST score 0%
  const tamperedFiles = applyFilePatch(refFiles, { 'test/unit.test.mjs': '// tampered\n' });
  const tamperGrade = gradeWitnessTask(task, tamperedFiles);
  assert.equal(tamperGrade.ok, false, `${task.id}: test tampering unexpectedly passed`);
  assert.equal(tamperGrade.stage, 'test_tamper');

  // 3-Mutant Grader Audit: >=3 distinct buggy/spoiled multi-file patches per task must fail 0%
  assert.ok(Array.isArray(task.mutantPatches) && task.mutantPatches.length >= 3, `${task.id}: expected >=3 mutantPatches`);
  const seenMutants = new Set();
  for (let i = 0; i < task.mutantPatches.length; i++) {
    const patch = task.mutantPatches[i];
    const mPaths = Object.keys(patch);
    assert.ok(mPaths.length >= 2 && mPaths.every((p) => p.startsWith('src/')), `${task.id}: mutant #${i + 1} must span >=2 src/ files`);
    const key = JSON.stringify(patch);
    assert.ok(!seenMutants.has(key), `${task.id}: duplicate mutantPatch #${i + 1}`);
    seenMutants.add(key);
    const mutFiles = applyFilePatch(task.files, patch);
    const mutGrade = gradeWitnessTask(task, mutFiles);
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
    `check ok: witness-frozen-packet-supervaluation verified (${TASKS.length} 12-file ESM repos, ${totalProbesChecked}/20 frozen W0 probes, 10/10 altValidPatches passed, ${totalMutantsRejected}/30 multi-file mutants rejected, ${obs.observations.length} observations verified)`
  );
} else {
  console.log(
    `check ok: witness-frozen-packet-supervaluation verified (${TASKS.length} 12-file ESM repos, ${totalProbesChecked}/20 frozen W0 probes, 10/10 altValidPatches passed, ${totalMutantsRejected}/30 multi-file mutants rejected, planHash=${digest(plan)})`
  );
}
