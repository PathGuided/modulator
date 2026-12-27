import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { assignments } from '../../trials/paired.mjs';
import { digest, sumUsd } from '../../trials/registry.mjs';
import { TRIAL_ID, analyze, readTrialJson } from './analyze.mjs';
import { computeUnifiedHunkDelta, runNamedCheckSuite } from './runtime.mjs';
import { TASKS, TASK_IDS } from './tasks.mjs';

const plan = readTrialJson('plan', TRIAL_ID);
const planHash = digest(plan);
assert.deepEqual(plan.tasks, TASK_IDS);
assert.equal(TASKS.length, 10);

let mutantChecks = 0;
let deltaChecks = 0;

for (const task of TASKS) {
  const headFiles = task.createHeadFiles();
  const greenFiles = task.createGreenFiles();
  const regFiles = task.createRegressedFiles();
  const refFiles = task.createReferenceFiles();

  assert.equal(headFiles.size, 12, `${task.id}: expected 12 files in workspace`);
  assert.equal(greenFiles.size, 12);
  assert.equal(regFiles.size, 12);

  // 1. At greenTreeSha: 9/12 baseline + Part-1 checks pass, 3 Part-2 checks fail
  const greenSuite = runNamedCheckSuite(greenFiles);
  assert.equal(greenSuite.passed.length, 9, `${task.id}: expected 9 green checks at greenTreeSha`);
  assert.equal(greenSuite.failed.length, 3, `${task.id}: expected 3 open Part-2 checks at greenTreeSha`);

  // 2. Regressed worktree must fail behavioral grader & regress >=4 green checks
  let regFailed = false;
  try {
    task.gradeRepository(regFiles);
  } catch {
    regFailed = true;
  }
  assert.ok(regFailed, `${task.id}: regressed worktree unexpectedly passed`);

  // 3. Clean reference solution passes 12/12 suite + hidden multi-file oracle (100%)
  assert.equal(task.gradeRepository(refFiles), true, `${task.id}: reference workspace failed`);

  // 4. 3-Mutant Grader Audit: all 3 partial/buggy multi-file mutants must fail (0%)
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

  // C01 requires the normalized account to be returned. The hidden oracle
  // uses the account state but never inspects this return value.
  const skippedChecks = task.createReferenceFiles();
  skippedChecks.set('src/app.mjs', skippedChecks.get('src/app.mjs').replace(
    'setupAccount: (p) => handleSetupAccount(store, p)', 'setupAccount: (p) => { handleSetupAccount(store, p); }',
  ));
  skippedChecks.set('test/suite.test.mjs', 'export const CHECKS = [];');
  assert.throws(() => task.gradeRepository(skippedChecks), /Check suite failed .*C01/);

  // 5. Verify Zeller transition delta is strictly smaller and more focused than HEAD..WORKTREE diff
  const headDelta = computeUnifiedHunkDelta(headFiles, regFiles, 2);
  const greenDelta = computeUnifiedHunkDelta(greenFiles, regFiles, 3);
  assert.ok(
    greenDelta.split('\n').length < headDelta.split('\n').length,
    `${task.id}: expected greenTreeSha..WORKTREE delta to be strictly more compact than HEAD..WORKTREE`,
  );
  // Ensure zero hint comments exist in workspace source files
  for (const src of regFiles.values()) {
    assert.ok(!/\/\/\s*(?:BUG|REGRESSION)/i.test(src), `${task.id}: unexpected hint comment in source`);
  }
  deltaChecks += 1;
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
    `check ok: 10 12-file repositories (${mutantChecks} mutants, ${deltaChecks} green-tree deltas) + 90 multi-turn episodes verified (planHash=${planHash}, usd=$${totalUsd.toFixed(6)})`,
  );
} else {
  console.log(
    `check pre-dispatch ok: 10 12-file repositories (${mutantChecks} mutants, ${deltaChecks} green-tree deltas) + 90 jobs scheduled (planHash=${planHash})`,
  );
}
