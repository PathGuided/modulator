import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { assignments } from '../../trials/paired.mjs';
import { digest, sumUsd } from '../../trials/registry.mjs';
import { TRIAL_ID, analyze, readTrialJson } from './analyze.mjs';
import { computeWeiserUnreadDiffSeams, stepReviewerJsonActions } from './runtime.mjs';
import { TASKS, TASK_IDS } from './tasks.mjs';

const plan = readTrialJson('plan', TRIAL_ID);
const planHash = digest(plan);
assert.deepEqual(plan.tasks, TASK_IDS);
assert.equal(TASKS.length, 10);
assert.deepEqual(plan.primary, ['shipped-prose-trace-callers', 'weiser-unread-seam-cone-tracer']);

let mutantChecks = 0;
let seamChecks = 0;

for (const task of TASKS) {
  const headFiles = task.createHeadFiles();
  const prFiles = task.createPrFiles();
  const refFiles = task.createReferenceFiles();
  assert.equal(headFiles.size, 14, `${task.id}: expected 14 workspace files`);

  // 1. Clean reference workspace passes 100%
  assert.deepEqual(task.gradeRepository(refFiles), { ok: true, failureKind: null, detail: null });

  // 2. PR candidate matches task defect ground truth
  if (task.hasSeamDefect) {
    assert.equal(task.gradeRepository(prFiles).ok, false, `${task.id}: defective PR unexpectedly passed`);
  } else {
    assert.deepEqual(task.gradeRepository(prFiles), { ok: true, failureKind: null, detail: null });
  }

  // 3. Weiser 1-hop diff seam cone resolves aliased barrel callers + upstream producers and subtracts read files
  const unread0 = computeWeiserUnreadDiffSeams(headFiles, prFiles, new Set());
  assert.equal(unread0.unreadSeams.length, 3, `${task.id}: expected 3 outside-diff 1-hop seams`);
  assert.ok(unread0.allSeamFiles.has(task.seamWrapperPath));
  assert.ok(unread0.allSeamFiles.has(task.producerPath));
  assert.ok(unread0.allSeamFiles.has(task.siblingCallerPath));
  const unreadAfterAll = computeWeiserUnreadDiffSeams(headFiles, prFiles, unread0.allSeamFiles);
  assert.equal(unreadAfterAll.unreadSeams.length, 0);
  assert.equal(unreadAfterAll.formattedSlice, '');
  seamChecks += 1;

  // 4. 4-Mutant Grader Audit: all 4 partial/buggy mutants fail (0%)
  const mutants = task.createMutantFilesList();
  assert.ok(mutants.length >= 4, `${task.id}: expected >=4 mutants`);
  for (const [idx, mutFiles] of mutants.entries()) {
    const g = task.gradeRepository(mutFiles);
    assert.equal(g.ok, false, `${task.id}: mutant #${idx + 1} unexpectedly passed`);
    mutantChecks += 1;
  }
}

// Unit test: shipped-prose-trace-callers satisfices after reading ANY 1 outside-diff file (even a
// non-seam decoy), whereas weiser-unread-seam-cone-tracer holds premature `pass` if unread 1-hop seams remain!
{
  const sampleTask = TASKS[0];
  const head = sampleTask.createHeadFiles();
  const pr = sampleTask.createPrFiles();

  const proseState = {
    totalCalls: 0,
    readCalls: 0,
    probeCalls: 0,
    readFiles: new Set(),
    traceCallersFired: false,
    weiserSliceEmitted: false,
    verdictHolds: 0,
  };
  stepReviewerJsonActions({
    arm: 'shipped-prose-trace-callers',
    headFilesMap: head,
    filesMap: pr,
    reviewState: proseState,
    actionCalls: [{ action: 'git_diff' }, { action: 'read_file', path: 'src/services/audit-ledger.mjs' }],
  });
  const prosePass = stepReviewerJsonActions({
    arm: 'shipped-prose-trace-callers',
    headFilesMap: head,
    filesMap: pr,
    reviewState: proseState,
    actionCalls: [{ action: 'submit_verdict', verdict: 'pass', findings: [] }],
  });
  assert.equal(prosePass.submittedVerdict, 'pass', 'shipped-prose-trace-callers satisfices on any 1 outside-diff read');

  const weiserState = {
    totalCalls: 0,
    readCalls: 0,
    probeCalls: 0,
    readFiles: new Set(),
    traceCallersFired: false,
    weiserSliceEmitted: false,
    verdictHolds: 0,
  };
  stepReviewerJsonActions({
    arm: 'weiser-unread-seam-cone-tracer',
    headFilesMap: head,
    filesMap: pr,
    reviewState: weiserState,
    actionCalls: [{ action: 'git_diff' }, { action: 'read_file', path: 'src/services/audit-ledger.mjs' }],
  });
  const weiserHeld = stepReviewerJsonActions({
    arm: 'weiser-unread-seam-cone-tracer',
    headFilesMap: head,
    filesMap: pr,
    reviewState: weiserState,
    actionCalls: [{ action: 'submit_verdict', verdict: 'pass', findings: [] }],
  });
  assert.equal(weiserHeld.submittedVerdict, null, 'weiser-unread-seam-cone-tracer must hold pass when 1-hop seams remain unread');
  assert.equal(weiserState.verdictHolds, 1);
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
  // Three paired gains and three losses at 5/10 in every arm exceed the
  // promotion loss cap but meet neither retirement condition in the plan.
  const tied = result.byModel['deepseek/deepseek-v4.1-flash-1214'];
  assert.equal(tied.assessment.status, 'harmful');
  assert.equal(tied.decision, 'hold');
  console.log(
    `check ok: 10 14-file workspaces (${mutantChecks} mutants, ${seamChecks} Weiser seam cones) + 90 two-stage review->repair episodes verified (planHash=${planHash}, usd=$${totalUsd.toFixed(6)})`,
  );
} else {
  console.log(
    `check pre-dispatch ok: 10 14-file workspaces (${mutantChecks} mutants, ${seamChecks} Weiser seam cones) + 90 jobs scheduled (planHash=${planHash})`,
  );
}
