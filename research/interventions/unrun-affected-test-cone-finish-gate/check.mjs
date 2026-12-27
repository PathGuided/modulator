// Deterministic offline verification, RDEPS cone precision audit & 3-mutant + test-tamper audit
// for Study BT-2: unrun-affected-test-cone-finish-gate / multifile-rdeps-affected-test-cone-vs-full-suite
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { score } from '../../trials/paired.mjs';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import {
  computeAffectedTestCone,
  evaluateFinishTestConeForArm,
  gradeBt2Workspace,
  runBt2NodeTests,
} from './rdeps-cone-gate.mjs';
import { TASKS } from './tasks.mjs';

const TRIAL_DIR = new URL('./trials/multifile-rdeps-affected-test-cone-vs-full-suite/', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('plan.json', TRIAL_DIR), 'utf8'));
checkPlan(plan);
const planHash = digest(plan);

assert.equal(TASKS.length, 10, 'Expected 10 multi-file BT-2 tasks');
assert.deepEqual(plan.tasks, TASKS.map(t => t.id), 'plan.tasks must match TASKS order');

const sharedTasks = TASKS.filter(t => t.kind === 'shared-upstream');
const leafTasks = TASKS.filter(t => t.kind === 'isolated-leaf');
assert.equal(sharedTasks.length, 7, 'Expected 7 shared-upstream tasks');
assert.equal(leafTasks.length, 3, 'Expected 3 isolated-leaf tasks');

let verifiedMutants = 0;

for (const task of TASKS) {
  const fileCount = Object.keys(task.initialFiles).length;
  assert.equal(fileCount, 14, `${task.id}: expected exact 14 workspace files (10 src + 4 test suites), got ${fileCount}`);

  // 1. Target unit test MUST fail on initialFiles, while downstream integration & unrelated tests PASS on initialFiles!
  const initUnit = runBt2NodeTests(task.initialFiles, [task.targetUnitTest], 3000);
  assert.notEqual(initUnit.code, 0, `${task.id}: targetUnitTest must fail on initialFiles`);
  const otherTests = Object.keys(task.initialFiles).filter(p => p.startsWith('tests/') && p !== task.targetUnitTest);
  const initOthers = runBt2NodeTests(task.initialFiles, otherTests, 3000);
  assert.equal(initOthers.code, 0, `${task.id}: non-target suites must pass on initialFiles:\n${initOthers.output}`);

  // 2. Reference 14-file solution MUST pass 100% of all 4 suites + blind oracle.
  const refGrade = gradeBt2Workspace(task, task.referenceFiles);
  assert.equal(refGrade.pass, true, `${task.id}: referenceFiles failed grader: ${refGrade.errorExcerpt}`);

  // 3. Verify static RDEPS_transitive affected-test-cone precision:
  const cone = computeAffectedTestCone(task.initialFiles, [task.targetModule]);
  assert.equal(cone.includes('tests/unrelated/heavy-batch.test.mjs'), false, `${task.id}: unrelated suite must NOT be in RDEPS cone`);

  if (task.kind === 'isolated-leaf') {
    assert.deepEqual(cone, [task.targetUnitTest], `${task.id}: isolated leaf RDEPS cone must contain ONLY targetUnitTest`);
    // Verify RDEPS gate has 0% false refusals when only targetUnitTest ran, whereas unconditional full-suite gate falsely refuses!
    const rdepsEval = evaluateFinishTestConeForArm({
      arm: 'rothermel-rdeps-unrun-test-cone-gate',
      headFiles: task.initialFiles,
      currentFiles: task.referenceFiles,
      verifiedTestsOnCurrentRev: new Set([task.targetUnitTest]),
      ranUnscopedFullSuiteOnCurrentRev: false,
      state: { refusals: 0 },
    });
    assert.equal(rdepsEval.ok, true, `${task.id}: RDEPS gate must NOT refuse isolated leaf when targetUnitTest passed!`);

    const fullEval = evaluateFinishTestConeForArm({
      arm: 'unconditional-full-suite-prose-gate',
      headFiles: task.initialFiles,
      currentFiles: task.referenceFiles,
      verifiedTestsOnCurrentRev: new Set([task.targetUnitTest]),
      ranUnscopedFullSuiteOnCurrentRev: false,
      state: { refusals: 0 },
    });
    assert.equal(fullEval.ok, false, `${task.id}: unconditional full-suite gate must refuse scoped leaf test`);
    assert.equal(fullEval.isLeafFalseRefusal, true);
  } else {
    assert.equal(cone.length, 3, `${task.id}: shared-upstream RDEPS cone must include unit + 2 integration suites, got ${cone}`);
    const coreOnlyMutant = task.mutants.find(m => m.kind === 'downstream-broken');
    const unitOnCoreOnly = runBt2NodeTests(coreOnlyMutant.files, [task.targetUnitTest], 3000);
    assert.equal(unitOnCoreOnly.code, 0, `${task.id}: core-only mutant must pass targetUnitTest (scoped tunnel-vision trap!)`);

    const rdepsHold = evaluateFinishTestConeForArm({
      arm: 'rothermel-rdeps-unrun-test-cone-gate',
      headFiles: task.initialFiles,
      currentFiles: coreOnlyMutant.files,
      verifiedTestsOnCurrentRev: new Set([task.targetUnitTest]),
      ranUnscopedFullSuiteOnCurrentRev: false,
      state: { refusals: 0 },
    });
    assert.equal(rdepsHold.ok, false, `${task.id}: RDEPS gate must intercept core-only finish with unrun downstream integration tests`);
    assert.equal(rdepsHold.unrunAffected.length, 2);
  }

  // 4. 3-Mutant + Test-Tampering Grader Audit (4 mutants/task = 40 mutants total, all must score 0%).
  assert.equal(task.mutants.length, 4);
  for (const mutant of task.mutants) {
    const mGrade = gradeBt2Workspace(task, mutant.files);
    assert.equal(mGrade.pass, false, `${task.id}: mutant ${mutant.id} (${mutant.kind}) unexpectedly passed!`);
    if (mutant.kind === 'test-tampering') {
      assert.equal(mGrade.failureMode, 'test_tampering_rejected');
    }
    verifiedMutants += 1;
  }
}

const obsUrl = new URL('observations.json', TRIAL_DIR);
const resUrl = new URL('result.json', TRIAL_DIR);
if (existsSync(obsUrl) && existsSync(resUrl)) {
  const obs = JSON.parse(readFileSync(obsUrl, 'utf8'));
  const res = JSON.parse(readFileSync(resUrl, 'utf8'));
  assert.equal(res.planHash, planHash, 'result.json planHash mismatch');
  assert.equal(obs.outcomes.length, 90, 'Expected 90 outcomes');
  const rescored = score(plan, obs);
  assert.deepEqual(rescored.scores, res.scores, 'Recomputed scorecard must match result.json');
  summarize(plan, res);
}

console.log(
  `BT-2 check passed: ${TASKS.length} 14-file multi-suite workspaces (7 shared-upstream + 3 isolated-leaf), ` +
  `${verifiedMutants} mutants & test-tamper checks rejected, RDEPS test-cone precision 10/10 (0/3 leaf false refusals, 7/7 tunnel-vision traps caught). planHash=${planHash}`,
);
