import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { assignments } from '../../trials/paired.mjs';
import { digest, sumUsd } from '../../trials/registry.mjs';
import { TRIAL_ID, analyze, readTrialJson } from './analyze.mjs';
import { buildCardelliLinkerFactSlice } from './runtime.mjs';
import { TASKS, TASK_IDS } from './tasks.mjs';

const plan = readTrialJson('plan', TRIAL_ID);
const planHash = digest(plan);
assert.deepEqual(plan.tasks, TASK_IDS);
assert.equal(TASKS.length, 10);

let mutantChecks = 0;
let factSliceChecks = 0;

for (const task of TASKS) {
  const initFiles = task.createInitialFiles();
  const refFiles = task.createReferenceFiles();
  assert.equal(initFiles.size, 13, `${task.id}: expected 13 files across 3-package workspace`);

  // 1. Initial broken workspace fails Node ESM linker
  let initFailed = false;
  try {
    task.gradeRepository(initFiles);
  } catch {
    initFailed = true;
  }
  assert.ok(initFailed, `${task.id}: initial broken workspace unexpectedly passed`);

  // 2. Reference solution links cleanly, preserves package.json encapsulation, and passes behavioral oracle
  assert.equal(task.gradeRepository(refFiles), true, `${task.id}: reference workspace failed`);

  // 3. 3-Mutant Grader Audit: all 3 mutants (encapsulation cheat, CJS named import, unpatched domain rule) fail (0%)
  const mutants = task.createMutantFilesList();
  assert.ok(mutants.length >= 3, `${task.id}: expected >=3 mutants`);
  for (const [idx, mutFiles] of mutants.entries()) {
    let mutFailed = false;
    try {
      task.gradeRepository(mutFiles);
    } catch {
      mutFailed = true;
    }
    assert.ok(mutFailed, `${task.id}: mutant #${idx + 1} unexpectedly passed`);
    mutantChecks += 1;
  }

  // 4. Verify Cardelli linker fact slice resolves all 4 link defects in <= 8 lines and returns '' on clean reference
  const initSlice = buildCardelliLinkerFactSlice(initFiles, 'test/integration.test.mjs');
  assert.ok(initSlice.includes('dynamic CommonJS'), `${task.id}: fact slice missed dynamic CJS warning`);
  assert.ok(initSlice.includes('index.mjs'), `${task.id}: fact slice missed directory /index.mjs resolution`);
  assert.ok(initSlice.split('\n').length <= 8, `${task.id}: fact slice exceeded 8 lines`);
  assert.equal(buildCardelliLinkerFactSlice(refFiles, 'test/integration.test.mjs'), '', `${task.id}: clean workspace emitted spurious facts`);
  factSliceChecks += 1;
}

const { jobs } = assignments(plan);
assert.equal(jobs.length, 90);

const obsUrl = new URL(`./trials/${TRIAL_ID}/observations.json`, import.meta.url);
if (existsSync(obsUrl)) {
  const log = readTrialJson('observations', TRIAL_ID);
  const result = readTrialJson('result', TRIAL_ID);
  assert.equal(log.planHash, planHash);
  assert.equal(result.planHash, planHash);
  assert.equal(log.outcomes.length, jobs.length);
  const totalUsd = sumUsd(log.outcomes);
  assert.ok(totalUsd <= plan.budgetUsd, `Spend $${totalUsd} exceeded budget $${plan.budgetUsd}`);
  assert.deepEqual(analyze(log, TRIAL_ID), result);
  console.log(
    `check ok: 10 13-file Node ESM + CJS workspaces (${mutantChecks} mutants, ${factSliceChecks} linker fact slices) + 90 multi-turn episodes verified (planHash=${planHash}, usd=$${totalUsd.toFixed(6)})`,
  );
} else {
  console.log(
    `check pre-dispatch ok: 10 13-file Node ESM + CJS workspaces (${mutantChecks} mutants, ${factSliceChecks} linker fact slices) + 90 jobs scheduled (planHash=${planHash})`,
  );
}
