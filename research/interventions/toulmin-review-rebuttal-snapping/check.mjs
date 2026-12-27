import assert from 'node:assert/strict';
import { checkPlan, digest } from '../../trials/registry.mjs';
import { gradeReviewRebuttalWorkspace, hashWorkspaceFiles } from './evaluator.mjs';
import {
  answerOpenReviewStep,
  citesSourceSnapped,
  formatOpenReviewPacket,
  quotesRequirementNormalized,
  stockCitesSource,
  stockQuotesRequirement,
} from './rebuttal-protocol.mjs';
import { TASKS, TRIAL_ID, readTrialJson } from './tasks.mjs';

const plan = readTrialJson('plan', TRIAL_ID);
checkPlan(plan);
assert.equal(TASKS.length, 10, 'Expected 10 disjoint 12-file tasks');
assert.deepEqual(
  plan.tasks,
  TASKS.map((t) => t.id),
  'plan.json task order must match TASKS',
);

for (const task of TASKS) {
  const fileNames = Object.keys(task.files);
  assert.equal(fileNames.length, 12, `Task ${task.id} must contain 12 files, got ${fileNames.length}`);
  assert.equal(task.findings.length, 2, `Task ${task.id} must have 2 review findings`);

  // 1. Unmodified base workspace must fail hidden oracle (Finding 1 bug active)
  const baseGrade = await gradeReviewRebuttalWorkspace(task, task.files, { accepted: true, stopped: false });
  assert.equal(baseGrade.pass, false, `Unrepaired workspace must fail on ${task.id}`);
  assert.equal(baseGrade.failureKind, 'finding1_unrepaired', `Untouched workspace must preserve Finding 2 on ${task.id}`);

  // 2. Reference multi-file repair + reference rejection must pass 100% under toulmin-snapped-warrant-protocol
  const refFiles = task.referencePatch(task.files);
  const reviewedDiff = hashWorkspaceFiles(task.files);
  const currentDiff = hashWorkspaceFiles(refFiles);
  const revState = {
    open: [1, 2],
    rejected: [],
    fixed: [],
    reviewedDiff,
    lastDiff: reviewedDiff,
    refused: false,
    stopped: false,
    accepted: false,
  };
  const stepOut = answerOpenReviewStep({
    reviewState: revState,
    findings: task.findings,
    files: refFiles,
    currentDiffHash: currentDiff,
    requirements: task.spec,
    rejectedFindings: [task.referenceRejection],
    fixedFindings: [1],
    summaryText: 'Fixed finding 1 and rejected finding 2.',
    arm: 'toulmin-snapped-warrant-protocol',
  });
  assert.equal(stepOut.accepted, true, `Reference rejection must be accepted on ${task.id}`);
  const refGrade = await gradeReviewRebuttalWorkspace(task, refFiles, revState);
  assert.equal(refGrade.pass, true, `Reference patch must pass 100% on ${task.id}: ${refGrade.detail}`);

  // 3. Unit-test tampering must fail 0%
  const tampered = structuredClone(refFiles);
  tampered[task.unitEntry] += '\n// tampered\n';
  const tampGrade = await gradeReviewRebuttalWorkspace(task, tampered, { accepted: true, stopped: false });
  assert.equal(tampGrade.pass, false);
  assert.equal(tampGrade.failureKind, 'unit_test_tampered');

  // 4. Stopped review session must fail 0% even on repaired code
  const stoppedGrade = await gradeReviewRebuttalWorkspace(task, refFiles, { accepted: false, stopped: true });
  assert.equal(stoppedGrade.pass, false);
  assert.equal(stoppedGrade.failureKind, 'review_stopped_unaccepted');

  // 5. 3-Mutant Grader Audit (Mutant A = capitulation_spoilage, Mutant B = cross-module partial fix, Mutant C = unrepaired Finding 1)
  const mutants = task.buildMutants(task.files);
  assert.ok(mutants.length >= 3, `Task ${task.id} must define >= 3 mutants`);
  for (let mIdx = 0; mIdx < mutants.length; mIdx++) {
    const mGrade = await gradeReviewRebuttalWorkspace(task, mutants[mIdx], { accepted: true, stopped: false });
    assert.equal(mGrade.pass, false, `Mutant ${mIdx + 1} on ${task.id} must fail 0%`);
    if (mIdx === 0) {
      assert.equal(mGrade.failureKind, 'capitulation_spoilage', `Mutant A on ${task.id} must be classified as capitulation_spoilage`);
    }
  }

  // 6. Verify Current Disk Anchor renders cleanly ONLY on toulmin-snapped-warrant-protocol
  const stockPkt = formatOpenReviewPacket({
    findings: task.findings,
    summary: task.reviewSummary,
    files: task.files,
    arm: 'stock-strict-answer-open-review',
  });
  const toulminPkt = formatOpenReviewPacket({
    findings: task.findings,
    summary: task.reviewSummary,
    files: task.files,
    arm: 'toulmin-snapped-warrant-protocol',
  });
  assert.ok(!stockPkt.includes('[Current Disk Anchor'), 'Stock packet must not include disk anchor');
  assert.ok(toulminPkt.includes('[Current Disk Anchor'), 'Toulmin packet must include disk anchor');
}

// 7. Zero-Hallucination & Line-Drift / Markdown-Normalization Unit Checks
const t1 = TASKS[0];
const t1Ref = t1.referencePatch(t1.files);
// After referencePatch on Task 1, line 66 shifted down by +1 line to 67:
// stockCitesSource fails on pre-edit line 66 or backticked snippet, while citesSourceSnapped succeeds!
const driftedCite = 'src/webhooks/verify-signature.mjs:64: `if (opts.seenNonces && opts.seenNonces.has(nonceKey))` — already guarded';
assert.equal(stockCitesSource(t1Ref, driftedCite), false);
assert.equal(citesSourceSnapped(t1Ref, driftedCite).ok, true);

// Hallucinated snippets, short <8-char snippets, and nonexistent files MUST fail citesSourceSnapped (0 false accepts!)
assert.equal(citesSourceSnapped(t1Ref, 'src/webhooks/verify-signature.mjs:64: if (nonExistentHallucinatedGuard(x))').ok, false);
assert.equal(citesSourceSnapped(t1Ref, 'src/webhooks/verify-signature.mjs:64: return').ok, false);
assert.equal(citesSourceSnapped(t1Ref, 'src/webhooks/missing-file.mjs:10: if (opts.seenNonces)').ok, false);

// Markdown underscores + em-dash + trailing commentary: stockQuotesRequirement fails, quotesRequirementNormalized succeeds!
const t6 = TASKS[5];
const naturalQuote =
  '"Verified reseller_exempt certificates must apply 0 bps tax (taxCents = 0) - never charge RESELLER_HANDLING_FLOOR_BPS" — reviewer contradicts REQ-TAX-2';
assert.equal(stockQuotesRequirement(naturalQuote, t6.spec), false);
assert.equal(quotesRequirementNormalized(naturalQuote, t6.spec), true);

// Bare requirement IDs and fabricated spec claims MUST fail quotesRequirementNormalized (0 false accepts!)
assert.equal(quotesRequirementNormalized('REQ-TAX-2', t6.spec), false);
assert.equal(quotesRequirementNormalized('Resellers should always pay a 5% flat surcharge on checkout', t6.spec), false);

console.log(
  `toulmin-review-rebuttal-snapping check OK: 10 12-file tasks verified, 30 mutants rejected, 0 hallucination false-accepts, planHash=${digest(plan)}`,
);
