import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { createPhaseAdaptiveController, MODEL_PHASE_BOUNDS } from './controller.mjs';
import { applyFilePatch, gradeWorkspace } from './workspace.mjs';
import { TASKS, ARMS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'multiturn-discovery-vs-synthesis-effort-control');

// 1. Unit-test Schmitt-trigger Phase-Adaptive Reasoning Controller across all 3 model families
for (const [model, expectedBounds] of Object.entries(MODEL_PHASE_BOUNDS)) {
  const floorCtrl = createPhaseAdaptiveController(model, 'static-floor-effort');
  assert.deepEqual(floorCtrl.nextTurnDecision(), { phase: 'STATIC_FLOOR', effort: expectedBounds.floor });

  const elevCtrl = createPhaseAdaptiveController(model, 'static-elevated-effort');
  assert.deepEqual(elevCtrl.nextTurnDecision(), { phase: 'STATIC_ELEVATED', effort: expectedBounds.elevated });

  const schmitt = createPhaseAdaptiveController(model, 'schmitt-phase-adaptive-effort');
  // Turn 1: initial recon -> floor
  assert.deepEqual(schmitt.nextTurnDecision(), { phase: 'RECON_DISCOVERY', effort: expectedBounds.floor });
  schmitt.recordTurnEvents([{ tool: 'list_files', isError: false }, { tool: 'read_file', path: 'README.md', isError: false }]);
  // Turn 2: only 1 non-test read so far -> still floor? Wait: README.md is 1 read; read 2nd file triggers synthesis
  assert.deepEqual(schmitt.nextTurnDecision(), { phase: 'RECON_DISCOVERY', effort: expectedBounds.floor });
  schmitt.recordTurnEvents([{ tool: 'read_file', path: 'src/a.js', isError: false }]);
  // Turn 3: 2 distinct non-test files read -> SYNTHESIS_CRUNCH (elevated)
  assert.deepEqual(schmitt.nextTurnDecision(), { phase: 'SYNTHESIS_CRUNCH', effort: expectedBounds.elevated });
  schmitt.recordTurnEvents([{ tool: 'edit_file', path: 'src/a.js', isError: false }, { tool: 'run_tests', exitCode: 1, isError: true }]);
  // Turn 4: failing test + dirty -> SYNTHESIS_CRUNCH (elevated)
  assert.deepEqual(schmitt.nextTurnDecision(), { phase: 'SYNTHESIS_CRUNCH', effort: expectedBounds.elevated });
  schmitt.recordTurnEvents([{ tool: 'edit_file', path: 'src/b.js', isError: false }, { tool: 'run_tests', exitCode: 0, isError: false }]);
  // Turn 5: edited + clean green run_tests -> VERIFIED_COOLDOWN (floor)
  assert.deepEqual(schmitt.nextTurnDecision(), { phase: 'VERIFIED_COOLDOWN', effort: expectedBounds.floor });
  // If another unverified edit occurs after green, immediately re-elevate!
  schmitt.recordTurnEvents([{ tool: 'edit_file', path: 'src/b.js', isError: false }]);
  assert.deepEqual(schmitt.nextTurnDecision(), { phase: 'SYNTHESIS_CRUNCH', effort: expectedBounds.elevated });
}

// 2. Verify task suite disjointness from scratch calibration, multi-file realism, and 3-Mutant Grader Audit
const FORBIDDEN_CALIBRATION_RE = /\b(museum|planetarium|dinosaur|greenhouse|fertigation|hydroponic|irrigation)\b/i;
assert.equal(TASKS.length, 8, 'Expected 8 multi-file repository tasks');

let totalMutantsVerified = 0;
for (const task of TASKS) {
  const filePaths = Object.keys(task.files);
  assert.ok(filePaths.length >= 9, `${task.id}: expected >=9 workspace files, got ${filePaths.length}`);
  const srcCount = filePaths.filter((p) => p.startsWith('src/')).length;
  assert.ok(srcCount >= 6, `${task.id}: expected >=6 src/ modules, got ${srcCount}`);

  const serializedTask = JSON.stringify({ id: task.id, prompt: task.prompt, files: task.files, hidden: task.hiddenAuditTest });
  assert.ok(!FORBIDDEN_CALIBRATION_RE.test(serializedTask), `${task.id}: leaked reserved calibration domain token`);
  assert.ok(!/\/\/\s*BUG/i.test(JSON.stringify(task.files)), `${task.id}: workspace files must not contain // BUG hint comments`);

  // Base unpatched workspace MUST fail
  const baseGrade = gradeWorkspace(task, task.files, { finished: true });
  assert.equal(baseGrade.pass, false, `${task.id}: unpatched workspace unexpectedly passed`);

  // Reference multi-file patch MUST touch >=2 src/ files and pass 100%
  const refPatchPaths = Object.keys(task.referencePatch);
  assert.ok(refPatchPaths.length >= 2 && refPatchPaths.every((p) => p.startsWith('src/')), `${task.id}: referencePatch must span >=2 src/ files`);
  const refFiles = applyFilePatch(task.files, task.referencePatch);
  const refGrade = gradeWorkspace(task, refFiles, { finished: true });
  assert.equal(refGrade.pass, true, `${task.id}: referencePatch failed grader: ${refGrade.detail}`);

  // 3-Mutant Audit: at least 3 distinct buggy/incomplete multi-file patches must each fail (0%)
  assert.ok(Array.isArray(task.mutantPatches) && task.mutantPatches.length >= 3, `${task.id}: expected >=3 mutantPatches`);
  const seenMutants = new Set();
  for (let i = 0; i < task.mutantPatches.length; i++) {
    const mKey = JSON.stringify(task.mutantPatches[i]);
    assert.ok(!seenMutants.has(mKey), `${task.id}: duplicate mutantPatch #${i + 1}`);
    seenMutants.add(mKey);
    const mutFiles = applyFilePatch(task.files, task.mutantPatches[i]);
    const mutGrade = gradeWorkspace(task, mutFiles, { finished: true });
    assert.equal(mutGrade.pass, false, `${task.id}: mutantPatch #${i + 1} unexpectedly passed grader!`);
    totalMutantsVerified += 1;
  }
}

// 3. Validate frozen plan.json and (if completed) observations.json + result.json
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
    `check ok: controller verified, 8 multi-file workspaces (9-10 files each), ${totalMutantsVerified}/24 mutants rejected, ${obs.observations.length} observations & result.json verified`
  );
} else {
  console.log(
    `check ok: controller verified, 8 multi-file workspaces (9-10 files each), ${totalMutantsVerified}/24 mutants rejected, planHash=${digest(plan)}`
  );
}
