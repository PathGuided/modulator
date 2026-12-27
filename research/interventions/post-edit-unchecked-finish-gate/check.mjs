import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { assignments } from '../../trials/paired.mjs';
import { digest, sumUsd } from '../../trials/registry.mjs';
import { TRIAL_ID, analyze, readTrialJson } from './analyze.mjs';
import { analyzeUncheckedEdits } from './runtime.mjs';
import { TASKS, TASK_IDS } from './tasks.mjs';

const plan = readTrialJson('plan', TRIAL_ID);
const planHash = digest(plan);
assert.deepEqual(plan.tasks, TASK_IDS);
assert.equal(TASKS.length, 10);

let mutantChecks = 0;
let rothermelChecks = 0;

for (const task of TASKS) {
  const preFiles = task.createPreCheckFiles();
  const ckptFiles = task.createCheckpointedFiles();
  const refFiles = task.createReferenceFiles();
  assert.equal(preFiles.size, 13, `${task.id}: expected 13 files in workspace`);

  // 1. Reference solution passes smoke, affected domain suite, and hidden audit
  assert.deepEqual(
    task.gradeRepository(refFiles),
    { ok: true, failureKind: null, detail: null },
    `${task.id}: reference workspace failed`,
  );

  // 2. 4-Mutant Grader Audit (3 multi-file / syntax / behavioral mutants + 1 test-tampering mutant all score 0%)
  const mutants = task.createMutantFilesList();
  assert.equal(mutants.length, 4, `${task.id}: expected 4 mutants`);
  for (const [idx, mutFiles] of mutants.entries()) {
    const g = task.gradeRepository(mutFiles);
    assert.equal(g.ok, false, `${task.id}: mutant #${idx + 1} unexpectedly passed`);
    mutantChecks += 1;
  }

  // 3. Verify Rothermel-Harrold selective impact & static pre-screen deterministically
  const diag = analyzeUncheckedEdits(ckptFiles, preFiles, [task.corePath, task.handlerPath]);
  if (task.kind === 'comment_only_polish') {
    assert.equal(diag.semanticFiles.length, 0, `${task.id}: comment-only edit must bypass refusal`);
  } else {
    assert.equal(diag.semanticFiles.length, 2, `${task.id}: expected 2 semantic unchecked files`);
    assert.equal(diag.staticIssues.length, 1, `${task.id}: expected 1 broken sibling importer static issue`);
    assert.ok(
      diag.affectedTests.includes(task.affectedTestPath),
      `${task.id}: reverse-import cone missed ${task.affectedTestPath}`,
    );
  }
  const refDiag = analyzeUncheckedEdits(refFiles, preFiles, [task.corePath, task.handlerPath, task.pipelinePath]);
  assert.equal(refDiag.staticIssues.length, 0, `${task.id}: clean reference emitted spurious staticIssues`);
  rothermelChecks += 1;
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
    `check ok: 10 13-file post-edit workspaces (${mutantChecks} mutants, ${rothermelChecks} Rothermel cones) + 90 multi-turn episodes verified (planHash=${planHash}, usd=$${totalUsd.toFixed(6)})`,
  );
} else {
  console.log(
    `check pre-dispatch ok: 10 13-file post-edit workspaces (${mutantChecks} mutants, ${rothermelChecks} Rothermel cones) + 90 jobs scheduled (planHash=${planHash})`,
  );
}
