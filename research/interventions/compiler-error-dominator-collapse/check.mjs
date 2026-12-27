import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { checkPlan, digest, studies } from '../../trials/registry.mjs';
import {
  COMPACT_MAX_LINES,
  TASKS,
  TRIAL_DIR,
  applyPatchMap,
  checkMultiFileWorkspace,
  formatCheckForArm,
  gradeCascadeWorkspace,
  readTrialJson,
  runWorkspaceEntry,
} from './tasks.mjs';

// 1. Verify VM infinite-loop timeout guard inside multi-file runner
{
  let caughtTimeout = false;
  try {
    runWorkspaceEntry({ 'src/hang.mjs': 'while (true) {}\nexport const x = 1;\n' }, 'src/hang.mjs');
  } catch (err) {
    caughtTimeout = /timed out/i.test(String(err?.message || err));
  }
  assert.equal(caughtTimeout, true, 'Expected 1,500ms VM timeout guard on infinite loop');
}

// 2. Verify all 10 multi-file workspaces (11 files each) + 3-Mutant Grader Audit (30 mutants!)
assert.equal(TASKS.length, 10, 'Expected 10 prospective multi-file tasks');
const seenIds = new Set();

for (const task of TASKS) {
  assert.ok(!seenIds.has(task.id), `Duplicate task id ${task.id}`);
  seenIds.add(task.id);

  // Strict disjointness against scratch calibration tasks
  assert.ok(!/cal-ay1|invoice-line|claims-schema/i.test(task.id), `Calibration leak on ${task.id}`);

  const fileCount = Object.keys(task.files).length;
  assert.equal(fileCount, 11, `${task.id}: expected 11 files in workspace, got ${fileCount}`);

  // Verify initial broken workspace emits >= 50 cascade diagnostics
  const initRaw = checkMultiFileWorkspace(task.files, task.probes);
  assert.equal(initRaw.ok, false, `${task.id}: initial workspace unexpectedly passed check`);
  assert.ok(initRaw.diagCount >= 50, `${task.id}: expected >= 50 cascade diagnostics, got ${initRaw.diagCount}`);

  // Verify all 3 output transforms respect COMPACT_MAX_LINES = 24, and dominator surfaces rootCorePath!
  for (const arm of ['raw-middle-cut-output', 'first-k-head-truncation', 'dominator-cascade-collapse']) {
    const out = formatCheckForArm(task, task.files, arm);
    const lineLen = out.trim().split('\n').length;
    assert.ok(lineLen <= COMPACT_MAX_LINES, `${task.id}/${arm}: exceeded ${COMPACT_MAX_LINES} lines (${lineLen})`);
    if (arm === 'dominator-cascade-collapse') {
      assert.ok(
        out.includes(task.rootCorePath) && out.includes(task.rootContractPath),
        `${task.id}: dominator transform failed to surface both Tier-1 upstream roots`,
      );
    } else {
      assert.ok(
        !out.includes(task.rootCorePath),
        `${task.id}/${arm}: baseline unexpectedly retained alphabetical-middle rootCorePath`,
      );
    }
  }

  // Verify unedited workspace fails grading
  const uneditedGrade = gradeCascadeWorkspace(task, task.files);
  assert.equal(uneditedGrade.pass, false);

  // Verify clean multi-file referencePatch passes 100%
  const cleanFiles = applyPatchMap(task.files, task.referencePatch);
  const cleanGrade = gradeCascadeWorkspace(task, cleanFiles);
  assert.equal(cleanGrade.pass, true, `${task.id}: referencePatch failed: ${cleanGrade.detail}`);
  assert.equal(cleanGrade.mark, 'P');

  // Mandatory 3-Mutant Grader Audit: all 3 realistic buggy/partial multi-file patches MUST fail (0%)!
  assert.ok(task.mutants.length >= 3, `${task.id}: expected >= 3 mutant patches`);
  for (const mut of task.mutants) {
    const mutFiles = applyPatchMap(task.files, mut.patch);
    const mutGrade = gradeCascadeWorkspace(task, mutFiles);
    assert.equal(
      mutGrade.pass,
      false,
      `${task.id}: mutant '${mut.name}' unexpectedly passed multi-file grader!`,
    );
    assert.equal(mutGrade.mark, 'F');
  }

  console.log(
    `[check] ${task.id.padEnd(42)} files=${fileCount} cascade=${initRaw.diagCount} diags | ref=PASS | 3/3 mutants=CAUGHT`,
  );
}

// 3. Validate plan.json and registry integration
const plan = readTrialJson('plan');
checkPlan(plan);
assert.deepEqual(plan.tasks, TASKS.map((t) => t.id));
const trialState = [...studies()].find(
  (s) => s.key === 'compiler-error-dominator-collapse/multifile-cascade-root-ranking-transform',
);
assert.ok(trialState, 'Trial entry not found in registry studies()');
console.log(
  `compiler-error-dominator-collapse check passed (status=${trialState.status}, planHash=${digest(plan)}).`,
);

if (existsSync(join(TRIAL_DIR, 'observations.json')) && existsSync(join(TRIAL_DIR, 'result.json'))) {
  await import('./analyze.mjs');
}
