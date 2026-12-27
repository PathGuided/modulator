import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { assignments } from '../../trials/paired.mjs';
import { digest, sumUsd } from '../../trials/registry.mjs';
import { TRIAL_ID, analyze, readTrialJson } from './analyze.mjs';
import { detectCoddSchemaQueryCoupling } from './runtime.mjs';
import { TASKS, TASK_IDS } from './tasks.mjs';

const plan = readTrialJson('plan', TRIAL_ID);
const planHash = digest(plan);
assert.deepEqual(plan.tasks, TASK_IDS);
assert.equal(TASKS.length, 10);

let mutantChecks = 0;
let coddSliceChecks = 0;

for (const task of TASKS) {
  const initFiles = task.createInitialFiles();
  const refFiles = task.createReferenceFiles();
  assert.equal(initFiles.size, 13, `${task.id}: expected 13 files`);

  // 1. Unpatched repository fails
  assert.equal(task.gradeRepository(initFiles).ok, false, `${task.id}: initial files unexpectedly passed`);

  // 2. Clean 13-file reference repository passes 100% and emits 0 unresolved Codd findings
  assert.deepEqual(task.gradeRepository(refFiles), { ok: true, failureKind: null, detail: null });
  const cleanCodd = detectCoddSchemaQueryCoupling(
    initFiles.get('src/db/schema.sql'),
    refFiles.get('src/db/schema.sql'),
    'src/db/schema.sql',
    refFiles,
  );
  assert.equal(cleanCodd.findings.length, 0, `${task.id}: clean reference emitted residual Codd findings`);

  // 3. 4-Mutant Grader Audit: all 4 mutants fail (0%) and Mutant 1 triggers exact Codd coupling slice
  const mutants = task.createMutantFilesList();
  assert.ok(mutants.length >= 4);
  for (const [idx, mutFiles] of mutants.entries()) {
    assert.equal(task.gradeRepository(mutFiles).ok, false, `${task.id}: mutant #${idx + 1} unexpectedly passed`);
    mutantChecks += 1;
  }
  const m1Codd = detectCoddSchemaQueryCoupling(
    initFiles.get('src/db/schema.sql'),
    mutants[0].get('src/db/schema.sql'),
    'src/db/schema.sql',
    mutants[0],
  );
  assert.ok(m1Codd.triggered && m1Codd.findings.length >= 1);
  coddSliceChecks += 1;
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
    `check ok: 10 13-file node:sqlite workspaces (${mutantChecks} mutants, ${coddSliceChecks} Codd schema-query slices) + 90 multi-turn episodes verified (planHash=${planHash}, usd=$${totalUsd.toFixed(6)})`,
  );
} else {
  console.log(
    `check pre-dispatch ok: 10 13-file node:sqlite workspaces (${mutantChecks} mutants, ${coddSliceChecks} Codd schema-query slices) + 90 jobs scheduled (planHash=${planHash})`,
  );
}
