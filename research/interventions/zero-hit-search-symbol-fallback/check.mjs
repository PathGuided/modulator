import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { assignments } from '../../trials/paired.mjs';
import { checkPlan, studies } from '../../trials/registry.mjs';
import {
  TASKS,
  TRIAL_DIR,
  applyPatchMap,
  executeGrepForArm,
  gradeSearchFallbackWorkspace,
  readTrialJson,
} from './tasks.mjs';

const plan = readTrialJson('plan');
checkPlan(plan);
const { planHash, jobs } = assignments(plan);
assert.equal(jobs.length, 90);
assert.deepEqual(plan.tasks, TASKS.map((t) => t.id));

for (const task of TASKS) {
  const fileCount = Object.keys(task.files).length;
  assert.equal(fileCount, 15, `${task.id}: expected 15 files, got ${fileCount}`);

  // 1. Verify sampleZeroHitQuery genuinely hits 0 exact matches while IDF fallback surfaces both target modules!
  const bare = executeGrepForArm({
    arm: 'bare-zero-hit-grep',
    pattern: task.sampleZeroHitQuery,
    files: task.files,
  });
  assert.equal(bare.zeroHit, true, `${task.id}: sampleZeroHitQuery unexpectedly matched literally`);

  const idfOut = executeGrepForArm({
    arm: 'idf-subtoken-symbol-fallback',
    pattern: task.sampleZeroHitQuery,
    files: task.files,
  });
  assert.equal(idfOut.zeroHit, true);
  assert.ok(
    idfOut.text.includes(task.servicePath),
    `${task.id}: IDF fallback missed service target ${task.servicePath}\n${idfOut.text}`,
  );
  assert.ok(
    idfOut.text.includes(task.domainPath),
    `${task.id}: IDF fallback missed domain target ${task.domainPath}\n${idfOut.text}`,
  );

  // 2. Verify non-empty grep produces 0 overhead across all 3 arms
  const hitA = executeGrepForArm({ arm: 'bare-zero-hit-grep', pattern: 'export function', files: task.files });
  const hitB = executeGrepForArm({
    arm: 'idf-subtoken-symbol-fallback',
    pattern: 'export function',
    files: task.files,
  });
  assert.equal(hitA.zeroHit, false);
  assert.equal(hitA.text, hitB.text);

  // 3. Initial buggy workspace must fail grading
  const brokenGrade = gradeSearchFallbackWorkspace(task, task.files);
  assert.equal(brokenGrade.mark, 'F');

  // 4. Clean 2-module reference patch must pass 100%
  const refFiles = applyPatchMap(task.files, task.referencePatch);
  const refGrade = gradeSearchFallbackWorkspace(task, refFiles);
  assert.equal(refGrade.mark, 'P', `${task.id} ref failed: ${refGrade.detail}`);

  // 5. 3-Mutant Grader Audit: all 3 realistic partial/boundary mutants must fail grading (0%)
  assert.ok(task.mutants.length >= 3);
  for (const mut of task.mutants) {
    const mutFiles = applyPatchMap(task.files, mut.patch);
    const mutGrade = gradeSearchFallbackWorkspace(task, mutFiles);
    assert.equal(
      mutGrade.mark,
      'F',
      `${task.id} (${mut.name}): expected mutant to fail grading, got ${mutGrade.mark}`,
    );
  }

  console.log(
    `[check] ${task.id.padEnd(46)} files=${fileCount} targets=${task.servicePath}+${task.domainPath} | ref=PASS | ${task.mutants.length}/${task.mutants.length} mutants=CAUGHT`,
  );
}

const found = [...studies()].find(
  (s) => s.key === 'zero-hit-search-symbol-fallback/multifile-idf-subtoken-zero-hit-grep-recovery',
);
assert.ok(found, 'Study not discovered by research/trials/registry.mjs');
if (existsSync(join(TRIAL_DIR, 'result.json'))) {
  assert.notEqual(found.status, 'planned');
}
console.log(`zero-hit-search-symbol-fallback check passed (status=${found.status}, planHash=${planHash}).`);
