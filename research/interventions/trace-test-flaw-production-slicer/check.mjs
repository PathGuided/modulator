// Offline verifier for Study 1 (trace-test-flaw-production-slicer):
// - Verifies 14-file workspace counts & calibration-domain disjointness
// - Verifies $0-LLM (<2ms) Myers 1-2 hop barrel/collaborator call-chain slicer resolution across all 10 tasks
// - Runs single-child-process Node v24 ESM behavioral & mutation-kill audit:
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
import { applyPatch, gradeBatchTestFlawWorkspaces } from './evaluator.mjs';
import { CALIBRATION_DOMAINS, TASKS, TASK_IDS, TRIAL_ID, readTrialJson } from './tasks.mjs';
import { buildMyersTraceTestFlawPrompt, isOnlyTestFindings } from './test-flaw-slicer.mjs';

assert.equal(TASKS.length, 10, 'Expected 10 prospective workspaces');
assert.equal(TASKS.filter((t) => t.kind === 'masked_prod_defect').length, 7, 'Expected 7 masked 2-hop prod defect tasks');
assert.equal(TASKS.filter((t) => t.kind === 'clean_src_test_flaw').length, 3, 'Expected 3 clean-src test-only flaw tasks');

// 1. Calibration-domain disjointness check
const trialDomains = new Set(TASKS.map((t) => t.domain));
assert.equal(trialDomains.size, 10, 'Expected 10 distinct trial domains');
for (const calDom of CALIBRATION_DOMAINS) {
  assert.equal(trialDomains.has(calDom), false, `Calibration domain '${calDom}' leaked into trial tasks`);
  for (const t of TASKS) {
    assert.equal(t.id.includes(calDom), false, `Calibration domain substring '${calDom}' leaked into ${t.id}`);
  }
}

// 2. Myers $0-LLM forward test-to-prod call-chain slicer verification
const slicerSamplesMs = [];
for (const task of TASKS) {
  assert.equal(Object.keys(task.files).length, 14, `${task.id}: expected 14 files`);
  assert.equal(isOnlyTestFindings(task.r0), true, `${task.id}: expected R0 to trigger only_test_findings`);

  let bestTaskMs = Infinity;
  let sliced = null;
  for (let pass = 0; pass < 3; pass++) {
    sliced = buildMyersTraceTestFlawPrompt(task.files, task.specification, task.r0);
    if (sliced.elapsedMs < bestTaskMs) bestTaskMs = sliced.elapsedMs;
  }
  slicerSamplesMs.push(bestTaskMs);
  assert.ok(sliced.slices.length >= 2, `${task.id}: expected >= 2 hops resolved across barrels`);
  assert.equal(sliced.slices[0].hop, 1);
  assert.ok(sliced.slices.some((s) => s.hop === 2), `${task.id}: expected 2-hop leaf collaborator slice`);
  if (task.defectLeafPath) {
    assert.ok(
      sliced.slices.some((s) => s.path === task.defectLeafPath),
      `${task.id}: expected 2-hop defect leaf '${task.defectLeafPath}' in resolved call-chain slice`,
    );
  }
  assert.ok(sliced.matchedClauses.length >= 1, `${task.id}: expected matched <specification> clauses`);
}
const maxSlicerMs = Math.max(...slicerSamplesMs);

// 3. Full 70-case behavioral + mutation-kill grader audit (10 init + 10 ref + 10 alt + 10 tamper + 30 mutants)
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

const auditGrades = gradeBatchTestFlawWorkspaces(auditBatch);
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
export const FROZEN_PLAN_HASH = '394517baa14dededf8e78ab3de0afa77f4e01668876137e229e2a9baf640e052';

const planUrl = new URL(`./trials/${TRIAL_ID}/plan.json`, import.meta.url);
if (existsSync(planUrl)) {
  const plan = readTrialJson('plan', TRIAL_ID);
  const planHash = digest(plan);
  assert.equal(planHash, FROZEN_PLAN_HASH, 'Frozen planHash changed!');
  assert.deepEqual(plan.tasks, TASK_IDS);
  assert.deepEqual(plan.primary, ['shipped-prose-trace-test-flaw', 'myers-test-to-prod-callchain-slice']);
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
      `check ok [CD-1]: 10 14-file workspaces (10/10 ref, 10/10 altValid, 10/10 tamper=0%, 30/30 mutants=0%, maxSlicer=${maxSlicerMs.toFixed(2)}ms) + 90 episodes verified (planHash=${planHash}, usd=$${totalUsd.toFixed(5)})`,
    );
  } else {
    console.log(
      `check pre-dispatch ok [CD-1]: 10 14-file workspaces (10/10 ref, 10/10 altValid, 10/10 tamper=0%, 30/30 mutants=0%, maxSlicer=${maxSlicerMs.toFixed(2)}ms) + 90 jobs scheduled (planHash=${planHash})`,
    );
  }
} else {
  console.log(
    `check pre-calibration ok [CD-1]: 10 14-file workspaces (10/10 ref, 10/10 altValid, 10/10 tamper=0%, 30/30 mutants=0%, maxSlicer=${maxSlicerMs.toFixed(2)}ms)`,
  );
}
