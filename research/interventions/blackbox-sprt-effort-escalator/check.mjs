import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { createWaldSurpriseEscalator, MODEL_SPRT_GEARS } from './escalator.mjs';
import { applyFilePatch, gradeBlackboxWorkspace, runWorkspaceTestSuite } from './workspace.mjs';
import { TASKS, ARMS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'blackbox-multifile-surprise-effort-escalation');

// 1. Unit-test 3-gear Wald SPRT Diagnostic-Surprise Effort Escalator across all 3 models
for (const [model, gears] of Object.entries(MODEL_SPRT_GEARS)) {
  const shipped = createWaldSurpriseEscalator(model, 'shipped-static-build-effort');
  assert.equal(shipped.nextTurnDecision().effort, gears.nominal);

  const elev = createWaldSurpriseEscalator(model, 'static-elevated-all-turns');
  assert.equal(elev.nextTurnDecision().effort, gears.escalated);

  const wald = createWaldSurpriseEscalator(model, 'wald-surprise-effort-escalator');
  // Turn 1: pure initial recon -> floor
  assert.deepEqual(wald.nextTurnDecision(), { gear: 'RECON_FLOOR', effort: gears.floor, surprise: false });
  wald.recordTurnEvents([{ tool: 'list_files', isError: false }, { tool: 'read_file', path: 'test/x.test.js', isError: false }]);
  assert.deepEqual(wald.nextTurnDecision(), { gear: 'RECON_FLOOR', effort: gears.floor, surprise: false });
  // Turn 2: 1 source file read, 0 errors -> nominal low
  wald.recordTurnEvents([{ tool: 'read_file', path: 'src/a.js', isError: false }]);
  assert.deepEqual(wald.nextTurnDecision(), { gear: 'NOMINAL_TRIAGE_LOW', effort: gears.nominal, surprise: false });
  // Turn 3: 3 source files read without green fix -> WALD_SURPRISE_ESCALATED
  wald.recordTurnEvents([{ tool: 'read_file', path: 'src/b.js', isError: false }, { tool: 'read_file', path: 'src/c.js', isError: false }]);
  assert.deepEqual(wald.nextTurnDecision(), { gear: 'WALD_SURPRISE_ESCALATED', effort: gears.escalated, surprise: true });
  // Turn 4: edit + failing run_tests -> stays WALD_SURPRISE_ESCALATED
  wald.recordTurnEvents([{ tool: 'edit_file', path: 'src/a.js', isError: false }, { tool: 'run_tests', exitCode: 1, isError: true }]);
  assert.deepEqual(wald.nextTurnDecision(), { gear: 'WALD_SURPRISE_ESCALATED', effort: gears.escalated, surprise: true });
  // Turn 5: edit + passing run_tests -> decays to VERIFIED_COOLDOWN_FLOOR
  wald.recordTurnEvents([{ tool: 'edit_file', path: 'src/b.js', isError: false }, { tool: 'run_tests', exitCode: 0, isError: false }]);
  assert.deepEqual(wald.nextTurnDecision(), { gear: 'VERIFIED_COOLDOWN_FLOOR', effort: gears.floor, surprise: false });
}

// 2. Verify disjointness from ALL scratch calibration tasks, 13–15-file repository scale, zero README/code spoilers, and 3-Mutant Grader Audit (24/24!)
const FORBIDDEN_CALIBRATION_RE =
  /\b(maritime|demurrage|laytime|podcast|scte35|elevator|counterweight|aquaculture|biofilter|washsale|buildcache|clob|iceberg)\b/i;
assert.equal(TASKS.length, 8, 'Expected 8 13–15-file black-box customer incident tasks');

let totalMutantsVerified = 0;

for (const task of TASKS) {
  const paths = Object.keys(task.files);
  assert.ok(paths.length >= 13 && paths.length <= 15, `${task.id}: expected 13-15 workspace files, got ${paths.length}`);
  const srcCount = paths.filter((p) => p.startsWith('src/')).length;
  assert.ok(srcCount >= 9, `${task.id}: expected >=9 src/ modules, got ${srcCount}`);

  const serialized = JSON.stringify({ id: task.id, prompt: task.prompt, files: task.files, hidden: task.hiddenAuditTest });
  assert.ok(!FORBIDDEN_CALIBRATION_RE.test(serialized), `${task.id}: leaked reserved calibration domain token`);
  assert.ok(!/\/\/\s*BUG/i.test(JSON.stringify(task.files)), `${task.id}: workspace files must not contain // BUG hint comments`);
  assert.ok(task.files['README.md'].length < 420, `${task.id}: README.md must remain a concise directory map without formula spoilers`);

  // The grader rejects empty patches before running either suite.
  const incident = paths.find((p) => p.startsWith('test/'));
  for (const source of [task.files[incident], task.hiddenAuditTest]) {
    const baseline = runWorkspaceTestSuite(task.files, source);
    assert.equal(baseline.exitCode, 1, `${task.id}: unpatched fixture unexpectedly passed`);
    assert.match(baseline.output, /^FAIL .*\n  AssertionError: Expected /m,
      `${task.id}: expected an incident or audit assertion failure, got ${baseline.output}`);
  }
  assert.equal(gradeBlackboxWorkspace(task, task.files, { finished: true }).pass, false, `${task.id}: unpatched workspace passed`);

  // Clean multi-file referencePatch MUST span >=3 src/ modules and pass 100%
  const refPaths = Object.keys(task.referencePatch);
  assert.ok(refPaths.length >= 3 && refPaths.every((p) => p.startsWith('src/')), `${task.id}: referencePatch must span >=3 src/ modules`);
  const refFiles = applyFilePatch(task.files, task.referencePatch);
  const refGrade = gradeBlackboxWorkspace(task, refFiles, { finished: true });
  assert.equal(refGrade.pass, true, `${task.id}: referencePatch failed grader: ${refGrade.detail}`);

  // 3-Mutant Grader Audit: >=3 distinct buggy multi-file patches per task must fail 0%
  assert.ok(Array.isArray(task.mutantPatches) && task.mutantPatches.length >= 3, `${task.id}: expected >=3 mutantPatches`);
  const seenMutants = new Set();
  for (let i = 0; i < task.mutantPatches.length; i++) {
    const mKey = JSON.stringify(task.mutantPatches[i]);
    assert.ok(!seenMutants.has(mKey), `${task.id}: duplicate mutantPatch #${i + 1}`);
    seenMutants.add(mKey);
    const mutFiles = applyFilePatch(task.files, task.mutantPatches[i]);
    const mutGrade = gradeBlackboxWorkspace(task, mutFiles, { finished: true });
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
    `check ok: Wald SPRT escalator verified, 8 13–15-file black-box workspaces, ${totalMutantsVerified}/24 mutants rejected, ${obs.observations.length} observations & result.json verified`
  );
} else {
  console.log(
    `check ok: Wald SPRT escalator verified, 8 13–15-file black-box workspaces, ${totalMutantsVerified}/24 mutants rejected, planHash=${digest(plan)}`
  );
}
