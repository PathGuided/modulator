import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { checkPlan, digest, studies } from '../../trials/registry.mjs';
import {
  TASKS,
  TRIAL_DIR,
  applyPatchMap,
  buildEditToolResponse,
  detectModifiedExportSymbols,
  gradeCallerWorkspace,
  readTrialJson,
  runLocalUnitCheck,
  runWorkspaceEntry,
} from './tasks.mjs';

// 1. Verify VM infinite-loop timeout guard
{
  let caught = false;
  try {
    runWorkspaceEntry({ 'src/inf.mjs': 'while (true) {}\nexport const v = 1;\n' }, 'src/inf.mjs');
  } catch (err) {
    caught = /timed out/i.test(String(err?.message || err));
  }
  assert.equal(caught, true, 'Expected 1,500ms VM timeout guard on infinite loop');
}

// 2. Verify all 10 13-file workspaces (130 files), Caller-Radar trigger precision, & 3-Mutant Grader Audit (30 mutants!)
assert.equal(TASKS.length, 10, 'Expected 10 prospective multi-file refactoring tasks');
const seenIds = new Set();

for (const task of TASKS) {
  assert.ok(!seenIds.has(task.id), `Duplicate task id ${task.id}`);
  seenIds.add(task.id);

  // Strict disjointness against scratch calibration tasks
  assert.ok(
    !/cal-ay2|computeRetryDelay|formatMoney/i.test(task.id + task.exportSymbol),
    `Calibration leak on ${task.id}`,
  );

  const fileCount = Object.keys(task.files).length;
  assert.equal(fileCount, 13, `${task.id}: expected 13 files in workspace, got ${fileCount}`);

  // Initial TDD unit test must fail before core+api migration
  const initUnit = runLocalUnitCheck(task, task.files);
  assert.ok(initUnit.includes('exit_code=1'), `${task.id}: expected initial TDD unit test to fail`);
  assert.equal(gradeCallerWorkspace(task, task.files).pass, false);

  // Verify Caller-Impact Radar precision:
  // (a) Internal body-only edit (no export header change) produces ZERO radar noise
  const prevCore = task.files[task.corePath];
  const bodyOnlyEdit = prevCore + '\n// internal comment\n';
  assert.deepEqual(detectModifiedExportSymbols(prevCore, bodyOnlyEdit), []);
  assert.equal(
    buildEditToolResponse({
      arm: 'deterministic-caller-impact-radar',
      path: task.corePath,
      prevContent: prevCore,
      nextContent: bodyOnlyEdit,
      files: task.files,
      touchedPaths: new Set([task.corePath]),
    }),
    `Applied edit in ${task.corePath}.`,
  );

  // (b) Editing the exported signature triggers radar listing all 4 untouched call sites (api, worker, barrel-aliased cli, job) within <= 12 lines!
  const nextCore = task.referencePatch[task.corePath];
  assert.deepEqual(detectModifiedExportSymbols(prevCore, nextCore), [task.exportSymbol]);
  const radarAck = buildEditToolResponse({
    arm: 'deterministic-caller-impact-radar',
    path: task.corePath,
    prevContent: prevCore,
    nextContent: nextCore,
    files: { ...task.files, [task.corePath]: nextCore },
    touchedPaths: new Set([task.corePath]),
  });
  assert.ok(radarAck.split('\n').length <= 12, `${task.id}: radar exceeded 12 lines`);
  for (const expectedCaller of [task.apiPath, task.workerPath, task.cliPath, task.jobPath]) {
    assert.ok(radarAck.includes(expectedCaller), `${task.id}: radar missed caller ${expectedCaller}`);
  }
  assert.ok(
    radarAck.includes(task.barrelAliasInCli),
    `${task.id}: radar missed barrel alias '${task.barrelAliasInCli}'`,
  );

  // Verify clean multi-file referencePatch (5 files updated) passes 100%
  const cleanFiles = applyPatchMap(task.files, task.referencePatch);
  const cleanGrade = gradeCallerWorkspace(task, cleanFiles);
  assert.equal(cleanGrade.pass, true, `${task.id}: referencePatch failed: ${cleanGrade.detail}`);
  assert.equal(cleanGrade.mark, 'P');

  // Mandatory 3-Mutant Grader Audit: all 3 realistic buggy/partial multi-file patches MUST fail (0%)!
  assert.ok(task.mutants.length >= 3, `${task.id}: expected >= 3 mutant patches`);
  for (const mut of task.mutants) {
    const mutFiles = applyPatchMap(task.files, mut.patch);
    // Notice mutant1 & mutant2 pass the local unit check (`exit_code=0`) yet MUST be caught by full-repo integration grading!
    if (mut.name !== 'mutant3_broken_core_edge_invariant') {
      assert.ok(
        runLocalUnitCheck(task, mutFiles).includes('exit_code=0'),
        `${task.id}/${mut.name}: expected local unit check to pass`,
      );
    }
    const mutGrade = gradeCallerWorkspace(task, mutFiles);
    assert.equal(
      mutGrade.pass,
      false,
      `${task.id}: mutant '${mut.name}' unexpectedly passed multi-file grader!`,
    );
    assert.equal(mutGrade.mark, 'F');
  }

  console.log(
    `[check] ${task.id.padEnd(40)} files=${fileCount} sym=${task.exportSymbol.padEnd(22)} | ref=PASS | 3/3 mutants=CAUGHT`,
  );
}

// 3. Validate plan.json and registry integration
const plan = readTrialJson('plan');
checkPlan(plan);
assert.deepEqual(plan.tasks, TASKS.map((t) => t.id));
const trialState = [...studies()].find(
  (s) => s.key === 'caller-impact-radar-transform/multifile-export-signature-caller-radar',
);
assert.ok(trialState, 'Trial entry not found in registry studies()');
console.log(
  `caller-impact-radar-transform check passed (status=${trialState.status}, planHash=${digest(plan)}).`,
);

if (existsSync(join(TRIAL_DIR, 'observations.json')) && existsSync(join(TRIAL_DIR, 'result.json'))) {
  await import('./analyze.mjs');
}
