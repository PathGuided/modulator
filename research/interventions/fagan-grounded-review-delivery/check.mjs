// Deterministic offline verification & 3-mutant grader audit for Study BI-1:
//   fagan-grounded-review-delivery / multifile-fagan-correction-strip-and-source-grounding
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { score } from '../../trials/paired.mjs';
import { formatReviewForArm, gradeBi1Workspace } from './fagan-transform.mjs';
import { TASKS } from './tasks.mjs';

const TRIAL_DIR = new URL('./trials/multifile-fagan-correction-strip-and-source-grounding/', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('plan.json', TRIAL_DIR), 'utf8'));
checkPlan(plan);
const planHash = digest(plan);

assert.equal(TASKS.length, 10, 'Expected 10 multi-file BI-1 tasks');
assert.deepEqual(plan.tasks, TASKS.map(t => t.id), 'plan.tasks must match TASKS order');

let verifiedMutants = 0;
let groundedKeptTotal = 0;
let phantomDroppedTotal = 0;

for (const task of TASKS) {
  const fileCount = Object.keys(task.initialFiles).length;
  assert.ok(fileCount >= 12, `${task.id}: expected >= 12 workspace files, got ${fileCount}`);

  // 1. Reference multi-file solution must pass 100% of public + blind cross-file tests.
  const refGrade = gradeBi1Workspace(task, task.referenceFiles);
  assert.equal(
    refGrade.pass,
    true,
    `${task.id}: referenceFiles failed grader: ${refGrade.errorExcerpt}`,
  );

  // 2. 3-Mutant Grader Audit: all 3 realistic multi-file mutants must fail (0%).
  assert.ok(task.mutants.length >= 3, `${task.id}: expected >= 3 mutants`);
  for (const mutant of task.mutants) {
    const mGrade = gradeBi1Workspace(task, mutant.files);
    assert.equal(
      mGrade.pass,
      false,
      `${task.id}: mutant ${mutant.id} (${mutant.kind}) unexpectedly passed blind integration grader!`,
    );
    if (mutant.kind === 'reviewer-local-bandaid') {
      assert.equal(
        mGrade.publicPass,
        true,
        `${task.id}: local band-aid mutant ${mutant.id} must pass public smoke test (${mGrade.errorExcerpt})`,
      );
      assert.equal(
        mGrade.failureMode,
        'local_bandaid_only',
        `${task.id}: local band-aid mutant must classify as local_bandaid_only, got ${mGrade.failureMode}`,
      );
    }
    if (mutant.kind === 'phantom-finding-obeyed') {
      assert.equal(
        mGrade.failureMode,
        'phantom_finding_corruption',
        `${task.id}: phantom-obeyed mutant must classify as phantom_finding_corruption, got ${mGrade.failureMode}`,
      );
    }
    verifiedMutants += 1;
  }

  // 3. Verify $0-LLM Fagan pre-delivery transform accuracy across all 3 arms.
  const stockOut = formatReviewForArm({
    arm: 'stock-full-review-delivery',
    reviewResult: task.reviewResult,
    filesMap: task.initialFiles,
    taskSpec: task.spec,
  });
  assert.ok(stockOut.deliveredText.includes('Suggested correction:'), `${task.id}: stock arm must include Suggested correction`);
  assert.equal(stockOut.deliveredCount, 3);

  const faganOut = formatReviewForArm({
    arm: 'fagan-grounded-diagnosis-only',
    reviewResult: task.reviewResult,
    filesMap: task.initialFiles,
    taskSpec: task.spec,
  });
  assert.equal(faganOut.deliveredCount, 1, `${task.id}: expected 1 grounded finding kept, got ${faganOut.deliveredCount}`);
  assert.equal(faganOut.droppedCount, 2, `${task.id}: expected 2 phantom findings dropped, got ${faganOut.droppedCount}`);
  assert.equal(
    faganOut.deliveredText.includes('Suggested correction:'),
    false,
    `${task.id}: fagan arm must strip Suggested correction completely`,
  );
  assert.ok(
    faganOut.deliveredText.includes(task.upstreamProducerPath),
    `${task.id}: fagan 1-hop dependency header must surface upstream producer ${task.upstreamProducerPath}`,
  );
  groundedKeptTotal += faganOut.deliveredCount;
  phantomDroppedTotal += faganOut.droppedCount;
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
  `BI-1 check passed: ${TASKS.length} 12-file workspaces, ${verifiedMutants} mutants rejected (10/10 band-aids pass public & fail blind), ` +
  `$0-LLM Fagan gate kept ${groundedKeptTotal}/10 grounded & dropped ${phantomDroppedTotal}/20 phantom findings. planHash=${planHash}`,
);
