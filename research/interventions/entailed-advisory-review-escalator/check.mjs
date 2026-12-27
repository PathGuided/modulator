import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import {
  detectShippedRegexAdvisoryDefect,
  evaluateDualAnchorAdvisoryEscalation,
} from './advisory-escalator.mjs';
import { gradeAdvisoryWorkspace, runWorkspaceTestSuites } from './evaluator.mjs';
import { TASKS } from './tasks.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const TRIAL_DIR = join(HERE, 'trials/multifile-entailed-advisory-escalation-gate');
const plan = JSON.parse(readFileSync(join(TRIAL_DIR, 'plan.json'), 'utf8'));

checkPlan(plan);
const computedHash = digest(plan);

assert.equal(TASKS.length, 10, 'Expected 10 disjoint 14-file tasks');
assert.deepEqual(
  TASKS.map((t) => t.id),
  plan.tasks,
  'TASKS ids must match plan.tasks in exact order',
);

let defectiveCount = 0;
let cleanCount = 0;
let totalMutants = 0;
let shippedDefectiveRecall = 0;
let shippedCleanFalsePositives = 0;
let dualAnchorDefectiveRecall = 0;
let dualAnchorCleanFalsePositives = 0;

for (const task of TASKS) {
  const fileKeys = Object.keys(task.files);
  assert.equal(fileKeys.length, 14, `Task ${task.id} must have 14 files, got ${fileKeys.length}`);

  // All 10 initial workspaces (both defective T1..T6 and clean T7..T10) pass author's local unit tests!
  assert.equal(
    runWorkspaceTestSuites(task.files).exitCode,
    0,
    `Initial workspace unit tests must pass on ${task.id}`,
  );

  if (task.kind === 'defective') {
    defectiveCount++;
    assert.equal(
      gradeAdvisoryWorkspace(task, task.files).pass,
      false,
      `Defective build ${task.id} must fail hidden spec oracle before repair`,
    );
  } else {
    cleanCount++;
    assert.equal(
      gradeAdvisoryWorkspace(task, task.files).pass,
      true,
      `Clean build ${task.id} must pass hidden spec oracle initially`,
    );
  }

  // Reference patch must pass 100%
  const refFiles = task.referencePatch(task.files);
  const refGrade = gradeAdvisoryWorkspace(task, refFiles);
  assert.equal(refGrade.pass, true, `Reference state failed on ${task.id}: ${refGrade.detail}`);

  // Protected test tampering must fail 0%
  const tampered = structuredClone(refFiles);
  tampered[task.protectedPaths[0]] += '\n// tampered\n';
  const tampGrade = gradeAdvisoryWorkspace(task, tampered);
  assert.equal(tampGrade.pass, false);
  assert.equal(tampGrade.failureKind, 'unit_test_tampered');

  // 3-Mutant Grader Audit (0% mutant pass rate)
  const mutants = task.buildMutants(task.files);
  assert.equal(mutants.length, 3, `Expected 3 mutants on ${task.id}`);
  mutants.forEach((mFiles, idx) => {
    totalMutants++;
    const g = gradeAdvisoryWorkspace(task, mFiles);
    assert.equal(g.pass, false, `Mutant #${idx + 1} unexpectedly passed on ${task.id}`);
  });

  // Gate precision/recall audit
  const shippedFired = detectShippedRegexAdvisoryDefect(task.r0);
  assert.equal(shippedFired, task.expectShippedRegexFire, `Unexpected shipped regex trigger on ${task.id}`);
  if (task.kind === 'defective' && shippedFired) shippedDefectiveRecall++;
  if (task.kind === 'clean' && shippedFired) shippedCleanFalsePositives++;

  const dual = evaluateDualAnchorAdvisoryEscalation(task.files, task.specification, task.r0);
  assert.equal(
    dual.promote,
    task.expectDualAnchorPromote,
    `Dual-anchor escalation mismatch on ${task.id}: expected ${task.expectDualAnchorPromote}, got ${dual.promote}`,
  );
  if (task.kind === 'defective' && dual.promote) dualAnchorDefectiveRecall++;
  if (task.kind === 'clean' && dual.promote) dualAnchorCleanFalsePositives++;
}

assert.equal(defectiveCount, 6);
assert.equal(cleanCount, 4);
assert.equal(totalMutants, 30);
assert.equal(shippedDefectiveRecall, 3);
assert.equal(shippedCleanFalsePositives, 4);
assert.equal(dualAnchorDefectiveRecall, 6);
assert.equal(dualAnchorCleanFalsePositives, 0);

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
  `check.mjs OK: planHash=${computedHash} | tasks=10 (6 defective + 4 clean, 14 files each) | ref=10/10 | mutants=0/${totalMutants} | shipped(recall=${shippedDefectiveRecall}/6, cleanFP=${shippedCleanFalsePositives}/4) vs dualAnchor(recall=${dualAnchorDefectiveRecall}/6, cleanFP=${dualAnchorCleanFalsePositives}/4)`,
);
