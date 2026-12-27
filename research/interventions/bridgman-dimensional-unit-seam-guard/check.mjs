import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { scanDimensionalUnitMismatches } from './dimensional-guard.mjs';
import { gradeDimensionalWorkspace, runWorkspaceTestSuites } from './evaluator.mjs';
import { TASKS } from './tasks.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const TRIAL_DIR = join(HERE, 'trials/multifile-dimensional-unit-seam-slice');
const plan = JSON.parse(readFileSync(join(TRIAL_DIR, 'plan.json'), 'utf8'));

checkPlan(plan);
const computedHash = digest(plan);

assert.equal(TASKS.length, 10, 'Expected 10 disjoint 14-file dimensional tasks');
assert.deepEqual(
  TASKS.map((t) => t.id),
  plan.tasks,
  'TASKS ids must match plan.tasks in exact order',
);

let totalMutants = 0;
let totalExpectedConflicts = 0;
let detectedConflicts = 0;
let siblingFalsePositives = 0;
let residualAfterRef = 0;

for (const task of TASKS) {
  const fileKeys = Object.keys(task.files);
  assert.equal(fileKeys.length, 14, `Task ${task.id} must have 14 files, got ${fileKeys.length}`);

  // 1. Base unedited workspace must fail local unit tests
  assert.equal(
    runWorkspaceTestSuites(task.files).exitCode,
    1,
    `Base workspace for ${task.id} must fail local unit tests initially`,
  );
  assert.equal(gradeDimensionalWorkspace(task, task.files).pass, false);

  // 2. Reference multi-file patch must pass 100%
  const refFiles = task.referencePatch(task.files);
  const refGrade = gradeDimensionalWorkspace(task, refFiles);
  assert.equal(refGrade.pass, true, `Reference patch failed for ${task.id}: ${refGrade.detail}`);

  // 3. Protected test tampering must fail 0%
  const tampered = structuredClone(refFiles);
  tampered[task.protectedPaths[0]] += '\n// tampered\n';
  const tampGrade = gradeDimensionalWorkspace(task, tampered);
  assert.equal(tampGrade.pass, false);
  assert.equal(tampGrade.failureKind, 'unit_test_tampered');

  // 4. 3-Mutant Grader Audit (0% mutant pass rate)
  const mutants = task.buildMutants(task.files);
  assert.equal(mutants.length, 3, `Expected 3 mutants on ${task.id}`);
  mutants.forEach((mFiles, idx) => {
    totalMutants++;
    const g = gradeDimensionalWorkspace(task, mFiles);
    assert.equal(g.pass, false, `Mutant #${idx + 1} unexpectedly passed on ${task.id}`);
  });

  // 5. Dimensional-Unit Seam Slicer exact recall, 0 false positives on aligned sibling caller, 0 residual post-fix
  // Mutant #0 is the realistic local-only edit (passes local unit test 100%, leaves cross-file unit seam unadapted!)
  const localOnlyFiles = mutants[0];
  assert.equal(
    runWorkspaceTestSuites(localOnlyFiles).exitCode,
    0,
    `Mutant #1 on ${task.id} must pass local unit test (Green-Unit-Test Dimensional Tunnel Vision)`,
  );

  const hits = scanDimensionalUnitMismatches(
    localOnlyFiles,
    task.targetFile,
    task.files[task.targetFile],
    localOnlyFiles[task.targetFile],
  );
  const matchedFiles = [...new Set(hits.map((h) => h.otherFile))].sort();
  assert.deepEqual(
    matchedFiles,
    [...task.expectedConflictFiles].sort(),
    `Expected exact conflict files on ${task.id}: expected ${JSON.stringify(task.expectedConflictFiles)}, got ${JSON.stringify(matchedFiles)}`,
  );
  totalExpectedConflicts += task.expectedConflictFiles.length;
  detectedConflicts += matchedFiles.length;
  if (matchedFiles.includes(task.siblingCleanFile)) siblingFalsePositives++;

  const postRefHits = scanDimensionalUnitMismatches(
    refFiles,
    task.targetFile,
    task.files[task.targetFile],
    refFiles[task.targetFile],
  );
  residualAfterRef += postRefHits.length;
}

assert.equal(totalMutants, 30);
assert.equal(detectedConflicts, totalExpectedConflicts);
assert.equal(siblingFalsePositives, 0);
assert.equal(residualAfterRef, 0);

const resultPath = join(TRIAL_DIR, 'result.json');
const obsPath = join(TRIAL_DIR, 'observations.json');
if (existsSync(resultPath) && existsSync(obsPath)) {
  const result = JSON.parse(readFileSync(resultPath, 'utf8'));
  const obs = JSON.parse(readFileSync(obsPath, 'utf8'));
  assert.equal(result.planHash, computedHash, 'result.json planHash mismatch');
  assert.equal(obs.planHash, computedHash, 'observations.json planHash mismatch');
  assert.equal(obs.observations.length, 90);
  summarize(plan, result);
}

console.log(
  `check.mjs OK: planHash=${computedHash} | tasks=10 (14 files each) | ref=10/10 | mutants=0/${totalMutants} | seams=${detectedConflicts}/${totalExpectedConflicts} (siblingFP=${siblingFalsePositives}, residual=${residualAfterRef})`,
);
