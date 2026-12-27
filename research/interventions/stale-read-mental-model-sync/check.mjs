import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { assignments } from '../../trials/paired.mjs';
import { checkPlan, studies } from '../../trials/registry.mjs';
import {
  TASKS,
  TRIAL_DIR,
  applyPatchMap,
  buildCoherenceEditResponse,
  gradeCoherenceWorkspace,
  readTrialJson,
  recordReadWindow,
  runLocalUnitSuite,
} from './tasks.mjs';

const plan = readTrialJson('plan');
checkPlan(plan);
const { planHash, jobs } = assignments(plan);
assert.equal(jobs.length, 90);
assert.deepEqual(plan.tasks, TASKS.map((t) => t.id));

for (const task of TASKS) {
  const fileCount = Object.keys(task.files).length;
  assert.equal(fileCount, 11, `${task.id}: expected 11 files, got ${fileCount}`);

  const coreLines = task.files[task.corePath].split('\n').length;
  assert.ok(coreLines >= 250, `${task.id}: expected >=250-line core module, got ${coreLines}`);

  // 1. Initial unedited workspace must fail grading
  const initGrade = gradeCoherenceWorkspace(task, task.files);
  assert.equal(initGrade.mark, 'F');

  // 2. Clean reference patch must pass 100%
  const refFiles = applyPatchMap(task.files, task.referencePatch);
  const refGrade = gradeCoherenceWorkspace(task, refFiles);
  assert.equal(refGrade.mark, 'P', `${task.id} ref failed: ${refGrade.detail}`);

  // 3. Verify MESI trigger fires cleanly when only lines 1-90 were read & hotpath edited,
  //    AND stays 100% silent when lines 1-290 were read in full!
  const mut1Files = applyPatchMap(task.files, task.mutants[0].patch);
  assert.ok(
    runLocalUnitSuite(task, mut1Files).startsWith('exit_code=0'),
    `${task.id}: mutant1 should pass local unit suite (proving hotpath tunnel vision!)`,
  );

  const partialReadDir = new Map();
  recordReadWindow(partialReadDir, task.corePath, 1, 90);
  const sliceResp = buildCoherenceEditResponse({
    arm: 'mesi-unread-lifecycle-slice',
    path: task.corePath,
    prevContent: task.files[task.corePath],
    nextContent: mut1Files[task.corePath],
    readDirectory: partialReadDir,
  });
  assert.ok(
    sliceResp.includes('[Modulator] State coherence radar'),
    `${task.id}: expected radar to trigger on partial-read state edit`,
  );

  const fullReadDir = new Map();
  recordReadWindow(fullReadDir, task.corePath, 1, 400);
  const silentResp = buildCoherenceEditResponse({
    arm: 'mesi-unread-lifecycle-slice',
    path: task.corePath,
    prevContent: task.files[task.corePath],
    nextContent: mut1Files[task.corePath],
    readDirectory: fullReadDir,
  });
  assert.equal(
    silentResp,
    `Applied edit in ${task.corePath}.`,
    `${task.id}: expected 0 noise when file already read in full`,
  );

  // 4. 3-Mutant Grader Audit: all 3 realistic partial/buggy mutants must fail grading (0% pass)
  assert.ok(task.mutants.length >= 3);
  for (const mut of task.mutants) {
    const mutFiles = applyPatchMap(task.files, mut.patch);
    const mutGrade = gradeCoherenceWorkspace(task, mutFiles);
    assert.equal(
      mutGrade.mark,
      'F',
      `${task.id} (${mut.name}): expected mutant to fail grading, got ${mutGrade.mark}`,
    );
  }

  console.log(
    `[check] ${task.id.padEnd(46)} files=${fileCount} coreLines=${coreLines} | ref=PASS | ${task.mutants.length}/${task.mutants.length} mutants=CAUGHT`,
  );
}

const found = [...studies()].find(
  (s) => s.key === 'stale-read-mental-model-sync/multifile-unread-lifecycle-coherence-radar',
);
assert.ok(found, 'Study not discovered by research/trials/registry.mjs');
if (existsSync(join(TRIAL_DIR, 'result.json'))) {
  assert.notEqual(found.status, 'planned');
}
console.log(`stale-read-mental-model-sync check passed (status=${found.status}, planHash=${planHash}).`);
