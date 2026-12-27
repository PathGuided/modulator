import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import {
  analyzeCrossFileSinkTaint,
  buildSinkTaintHookNoteForArm,
} from './taint-guard.mjs';
import {
  applyFilePatch,
  gradeSinkTaintTask,
} from './workspace.mjs';
import { ARMS, TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'multifile-crossfile-sink-taint-slice');

// 1. Disjointness from reserved calibration domains (calib-cc2-helpdesk-ticket-sqlite-sort & calib-cc2-tenant-theme-config-merge)
const FORBIDDEN_CALIB_RE = /\b(calib-cc2|helpdesk-ticket|tenant-theme|listHelpdeskTickets|updateBrandingConfig|ticket-query-service|branding-service)\b/i;
assert.equal(TASKS.length, 10, 'Expected 10 14-file cross-file sink taint tasks');

let totalMutantsRejected = 0;
const sinkKindsCovered = new Set();

for (const task of TASKS) {
  const paths = Object.keys(task.files);
  assert.equal(paths.length, 14, `${task.id}: expected 14 workspace files, got ${paths.length}`);

  const blob = JSON.stringify({ id: task.id, task: task.task, files: task.files });
  assert.ok(!FORBIDDEN_CALIB_RE.test(blob), `${task.id}: leaked reserved calibration domain token`);

  // Initial checkout MUST fail feature unit test before feature ticket is implemented
  assert.equal(gradeSinkTaintTask(task, task.files).ok, false, `${task.id}: initial checkout must not pass`);

  // Naive unvalidated forwarding patch MUST pass test/unit.test.mjs (100% green unit tests!) while failing hidden security_boundary!
  const naiveFiles = applyFilePatch(task.files, task.naivePatch);
  const naiveGrade = gradeSinkTaintTask(task, naiveFiles);
  assert.equal(naiveGrade.unitOk, true, `${task.id}: naivePatch must pass test/unit.test.mjs (${naiveGrade.error})`);
  assert.equal(naiveGrade.ok, false, `${task.id}: naivePatch must fail hidden security_boundary!`);
  assert.equal(naiveGrade.stage, 'security_boundary', `${task.id}: expected security_boundary failure stage, got ${naiveGrade.stage}`);

  // Verify 2-hop Denning Source-to-Sink Taint Slicer fires on naivePatch and detects exact sinkKind!
  const editedSvcPath = Object.keys(task.naivePatch)[0];
  const taintHit = analyzeCrossFileSinkTaint(
    task.files,
    editedSvcPath,
    task.files[editedSvcPath],
    task.naivePatch[editedSvcPath]
  );
  assert.ok(taintHit && taintHit.findings.length >= 1, `${task.id}: expected >=1 2-hop taint finding on naivePatch`);
  assert.ok(
    taintHit.findings.some((f) => f.kind === task.sinkKind),
    `${task.id}: expected sinkKind=${task.sinkKind}, got ${taintHit.findings.map((f) => f.kind).join(',')}`
  );
  sinkKindsCovered.add(task.sinkKind);

  const stockHook = buildSinkTaintHookNoteForArm({
    filesOrCwd: task.files,
    relPath: editedSvcPath,
    prevContent: task.files[editedSvcPath],
    nextContent: task.naivePatch[editedSvcPath],
    arm: 'stock-edit-hook',
  });
  const proseHook = buildSinkTaintHookNoteForArm({
    filesOrCwd: task.files,
    relPath: editedSvcPath,
    prevContent: task.files[editedSvcPath],
    nextContent: task.naivePatch[editedSvcPath],
    arm: 'matched-trigger-sink-sanitization-prose',
  });
  const sliceHook = buildSinkTaintHookNoteForArm({
    filesOrCwd: task.files,
    relPath: editedSvcPath,
    prevContent: task.files[editedSvcPath],
    nextContent: task.naivePatch[editedSvcPath],
    arm: 'denning-crossfile-sink-taint-slice',
  });
  assert.equal(stockHook, null);
  assert.ok(proseHook && proseHook.text.includes('[modulator: crossfile-sink-reminder]'));
  assert.ok(sliceHook && sliceHook.text.includes('[modulator: crossfile-unvalidated-sink]') && sliceHook.text.includes(task.sinkKind));

  // Primary referencePatch MUST span >=2 src/ modules and pass 100%!
  const refPaths = Object.keys(task.referencePatch);
  assert.ok(refPaths.length >= 2 && refPaths.every((p) => p.startsWith('src/')), `${task.id}: referencePatch must span >=2 src/ modules`);
  const refFiles = applyFilePatch(task.files, task.referencePatch);
  const refGrade = gradeSinkTaintTask(task, refFiles);
  assert.equal(refGrade.ok, true, `${task.id}: referencePatch failed grader: ${refGrade.error}`);

  // Alternative open-DOF valid completion (`altValidPatch` across >=2 src/ modules) MUST ALSO pass 100%!
  const altPaths = Object.keys(task.altValidPatch || {});
  assert.ok(altPaths.length >= 2 && altPaths.every((p) => p.startsWith('src/')), `${task.id}: altValidPatch must span >=2 src/ modules`);
  const altFiles = applyFilePatch(task.files, task.altValidPatch);
  const altGrade = gradeSinkTaintTask(task, altFiles);
  assert.equal(altGrade.ok, true, `${task.id}: altValidPatch failed grader: ${altGrade.error}`);

  // Immutable test tamper check MUST score 0%
  const tampered = applyFilePatch(refFiles, { 'test/unit.test.mjs': '// tampered\n' });
  assert.equal(gradeSinkTaintTask(task, tampered).stage, 'test_tamper');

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
    const mutGrade = gradeSinkTaintTask(task, mutFiles);
    assert.equal(mutGrade.ok, false, `${task.id}: mutantPatch #${i + 1} unexpectedly passed grader!`);
    totalMutantsRejected += 1;
  }
}

assert.equal(sinkKindsCovered.size, 4, `Expected all 4 sink classes covered, got ${[...sinkKindsCovered].join(',')}`);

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
    `check ok: denning-crossfile-sink-taint-guard verified (${TASKS.length} 14-file ESM repos across 4 Node v24 sink classes, 10/10 2-hop taint triggers, 10/10 altValidPatches passed, ${totalMutantsRejected}/30 multi-file mutants rejected, ${obs.observations.length} observations verified)`
  );
} else {
  console.log(
    `check ok: denning-crossfile-sink-taint-guard verified (${TASKS.length} 14-file ESM repos across 4 Node v24 sink classes, 10/10 2-hop taint triggers, 10/10 altValidPatches passed, ${totalMutantsRejected}/30 multi-file mutants rejected, planHash=${digest(plan)})`
  );
}
