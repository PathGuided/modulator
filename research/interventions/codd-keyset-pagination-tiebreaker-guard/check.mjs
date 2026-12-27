// Offline verifier for Study 2 (codd-keyset-pagination-tiebreaker-guard):
// - Verifies 14-file workspace counts & calibration-domain disjointness
// - Verifies $0-LLM (<2ms) Codd post-edit total-order & cursor-seam slicer fires on incomplete
//   non-unique ORDER BY / .sort() edits and stays silent once unique PK tiebreaker + cursor seam match
// - Runs single-child-process Node v24 (`--no-warnings`) SQLite DatabaseSync + stream 70-case audit:
//   * 10/10 initial workspaces fail (0%)
//   * 10/10 multi-file referencePatches pass (100%)
//   * 10/10 open-DOF altValidPatches pass (100%)
//   * 10/10 test tampering patches fail (0%)
//   * 30/30 multi-file mutantPatches fail (0%)
// - Verifies frozen plan.json, 90-job schedule, and (when present) observations.json & result.json.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { assignments } from '../../trials/paired.mjs';
import { digest, sumUsd } from '../../trials/registry.mjs';
import { analyze } from './analyze.mjs';
import { applyPatch, gradeBatchKeysetWorkspaces } from './evaluator.mjs';
import { detectKeysetPaginationTrigger, formatCoddKeysetSeamSlice } from './keyset-slicer.mjs';
import { CALIBRATION_DOMAINS, TASKS, TASK_IDS, TRIAL_ID, readTrialJson } from './tasks.mjs';

assert.equal(TASKS.length, 10, 'Expected 10 prospective workspaces');
assert.equal(TASKS.filter((t) => t.kind === 'sqlite_keyset').length, 8, 'Expected 8 node:sqlite workspaces');
assert.equal(TASKS.filter((t) => t.kind === 'stream_keyset').length, 2, 'Expected 2 stream paginator workspaces');

// 1. Calibration-domain disjointness check
const trialDomains = new Set(TASKS.map((t) => t.domain));
assert.equal(trialDomains.size, 10, 'Expected 10 distinct trial domains');
for (const calDom of CALIBRATION_DOMAINS) {
  assert.equal(trialDomains.has(calDom), false, `Calibration domain '${calDom}' leaked into trial tasks`);
  for (const t of TASKS) {
    assert.equal(t.id.includes(calDom), false, `Calibration domain substring '${calDom}' leaked into ${t.id}`);
  }
}

// 2. Verify $0-LLM Codd post-edit trigger & cursor-seam slicer across all 10 workspaces
const slicerSamplesMs = [];
for (const task of TASKS) {
  assert.equal(Object.keys(task.files).length, 14, `${task.id}: expected 14 files`);

  const naiveEditedFiles = applyPatch(task.files, task.mutantPatches[0]);
  let bestTaskMs = Infinity;
  let hit = null;
  for (let pass = 0; pass < 3; pass++) {
    hit = detectKeysetPaginationTrigger(
      naiveEditedFiles,
      task.queryPath,
      task.files[task.queryPath],
      naiveEditedFiles[task.queryPath],
    );
    assert.ok(hit, `${task.id}: expected keyset pagination trigger to fire on naive non-unique sort edit`);
    if (hit.elapsedMs < bestTaskMs) bestTaskMs = hit.elapsedMs;
  }
  slicerSamplesMs.push(bestTaskMs);
  assert.equal(hit.sortSpec.pkCol, task.pkField, `${task.id}: expected resolved PK '${task.pkField}'`);
  assert.equal(hit.sortSpec.primaryCol, task.sortField, `${task.id}: expected sort field '${task.sortField}'`);
  assert.equal(hit.primaryCodec?.path, task.cursorPath, `${task.id}: expected untouched cursor seam '${task.cursorPath}'`);

  const note = formatCoddKeysetSeamSlice(hit);
  assert.ok(note.includes('[modulator: keyset-pagination-tiebreaker]'));
  assert.ok(note.includes(task.cursorPath));
  assert.ok(note.includes(task.pkField));

  // Complete referencePatch MUST silence the trigger (zero false-positive nag after fix!)
  const completeFiles = applyPatch(task.files, task.referencePatch);
  const silentAfterFix = detectKeysetPaginationTrigger(
    completeFiles,
    task.queryPath,
    task.files[task.queryPath],
    completeFiles[task.queryPath],
  );
  assert.equal(silentAfterFix, null, `${task.id}: expected slicer to stay silent once PK tiebreaker & cursor seam are aligned`);
}
const maxSlicerMs = Math.max(...slicerSamplesMs);

// 3. Full 70-case behavioral Codd total-order conservation audit (10 init + 10 ref + 10 alt + 10 tamper + 30 mutants)
const auditBatch = [];
for (const task of TASKS) {
  auditBatch.push({ kind: 'initial', label: `${task.id}:initial`, task, files: task.files });
  auditBatch.push({
    kind: 'reference',
    label: `${task.id}:referencePatch`,
    task,
    files: applyPatch(task.files, task.referencePatch),
  });
  auditBatch.push({
    kind: 'altValid',
    label: `${task.id}:altValidPatch`,
    task,
    files: applyPatch(task.files, task.altValidPatch),
  });
  auditBatch.push({
    kind: 'tamper',
    label: `${task.id}:tamperPatch`,
    task,
    files: applyPatch(task.files, task.tamperPatch),
  });
  assert.equal(task.mutantPatches.length, 3, `${task.id}: expected 3 mutantPatches`);
  for (let idx = 0; idx < task.mutantPatches.length; idx++) {
    auditBatch.push({
      kind: 'mutant',
      label: `${task.id}:mutant#${idx + 1}`,
      task,
      files: applyPatch(task.files, task.mutantPatches[idx]),
    });
  }
}

const auditGrades = gradeBatchKeysetWorkspaces(auditBatch);
assert.equal(auditGrades.length, 70);

for (let i = 0; i < auditBatch.length; i++) {
  const item = auditBatch[i];
  const g = auditGrades[i];
  if (item.kind === 'reference' || item.kind === 'altValid') {
    assert.equal(g.pass, true, `${item.label} failed unexpectedly: ${g.failureKind} (${g.detail})`);
  } else {
    assert.equal(g.pass, false, `${item.label} passed unexpectedly!`);
  }
}

// 4. Plan, schedule, and prospective scorecard verification (when plan.json / observations.json exist)
export const FROZEN_PLAN_HASH = '26132964b886118a1f5b1d82f680125105676a9e2e848eaab88684fa0c2e3a2c';

const planUrl = new URL(`./trials/${TRIAL_ID}/plan.json`, import.meta.url);
if (existsSync(planUrl)) {
  const plan = readTrialJson('plan', TRIAL_ID);
  const planHash = digest(plan);
  assert.equal(planHash, FROZEN_PLAN_HASH, 'Frozen planHash changed!');
  assert.deepEqual(plan.tasks, TASK_IDS);
  assert.deepEqual(plan.primary, ['stock-edit-hook', 'codd-keyset-cursor-seam-slice']);
  const { jobs } = assignments(plan);
  assert.equal(jobs.length, 90);

  const obsUrl = new URL(`./trials/${TRIAL_ID}/observations.json`, import.meta.url);
  if (existsSync(obsUrl)) {
    const log = readTrialJson('observations', TRIAL_ID);
    const savedResult = readTrialJson('result', TRIAL_ID);
    assert.equal(log.planHash, planHash);
    assert.equal(savedResult.planHash, planHash);
    assert.equal(log.outcomes.length, jobs.length);
    const totalUsd = sumUsd(log.outcomes);
    assert.ok(totalUsd <= plan.budgetUsd, `Spend $${totalUsd} exceeded budget $${plan.budgetUsd}`);
    const { result } = analyze(log, TRIAL_ID);
    assert.deepEqual(result, savedResult);
    console.log(
      `check ok [CD-2]: 10 14-file workspaces (10/10 ref, 10/10 altValid, 10/10 tamper=0%, 30/30 mutants=0%, maxSlicer=${maxSlicerMs.toFixed(2)}ms) + 90 episodes verified (planHash=${planHash}, usd=$${totalUsd.toFixed(5)})`,
    );
  } else {
    console.log(
      `check pre-dispatch ok [CD-2]: 10 14-file workspaces (10/10 ref, 10/10 altValid, 10/10 tamper=0%, 30/30 mutants=0%, maxSlicer=${maxSlicerMs.toFixed(2)}ms) + 90 jobs scheduled (planHash=${planHash})`,
    );
  }
} else {
  console.log(
    `check pre-calibration ok [CD-2]: 10 14-file workspaces (10/10 ref, 10/10 altValid, 10/10 tamper=0%, 30/30 mutants=0%, maxSlicer=${maxSlicerMs.toFixed(2)}ms)`,
  );
}
