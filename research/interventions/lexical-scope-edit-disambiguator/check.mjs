// Deterministic offline verification & 3-mutant + test-tamper audit for Study BO-2:
//   lexical-scope-edit-disambiguator / multifile-enclosing-scope-anchor-windows
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { MAX_INTERPOLATED_FACT_BYTES } from '../../../src/contracts/constants.mjs';
import { score } from '../../trials/paired.mjs';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import {
  applyUniqueSearchReplace,
  formatFailedEditForArm,
  gradeBo2Workspace,
  replayTrialFeedback,
} from './disambiguator.mjs';
import { TASKS } from './tasks.mjs';

const TRIAL_DIR = new URL('./trials/multifile-enclosing-scope-anchor-windows/', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('plan.json', TRIAL_DIR), 'utf8'));
checkPlan(plan);
const planHash = digest(plan);

assert.equal(TASKS.length, 10, 'Expected 10 multi-file BO-2 tasks');
assert.deepEqual(plan.tasks, TASKS.map(t => t.id), 'plan.tasks must match TASKS order');

let verifiedMutants = 0;
const partial = new Map([['bo2-04', 1], ['bo2-06', 1], ['bo2-08', 2]]);

for (const task of TASKS) {
  const fileCount = Object.keys(task.initialFiles).length;
  assert.equal(fileCount, 12, `${task.id}: expected 12 workspace files, got ${fileCount}`);

  const ctrlText = task.initialFiles[task.targetControllerPath];
  const ctrlLines = ctrlText.split('\n').length;
  const ctrlBytes = Buffer.byteLength(ctrlText, 'utf8');
  assert.ok(ctrlLines >= 300, `${task.id}: controller must be >= 300 lines (>250 widenSmallRead), got ${ctrlLines}`);
  assert.ok(ctrlBytes > MAX_INTERPOLATED_FACT_BYTES, `${task.id}: controller must exceed MAX_INTERPOLATED_FACT_BYTES`);

  // 1. Reference multi-file solution must pass 100% of public + blind cross-handler tests.
  const refGrade = gradeBo2Workspace(task, task.referenceFiles);
  assert.equal(refGrade.pass, true, `${task.id}: referenceFiles failed grader: ${refGrade.errorExcerpt}`);

  // 2. 3-Mutant + Test-Tampering Grader Audit (4 mutants per task = 40 mutants total, all must score 0%).
  assert.ok(task.mutants.length >= 4, `${task.id}: expected >= 4 mutants (3 buggy + 1 test-tampering)`);
  for (const mutant of task.mutants) {
    const mGrade = gradeBo2Workspace(task, mutant.files);
    assert.equal(mGrade.pass, false, `${task.id}: mutant ${mutant.id} (${mutant.kind}) unexpectedly passed!`);
    if (mutant.kind === 'test-tampering') {
      assert.equal(mGrade.failureMode, 'test_tampering_rejected', `${task.id}: test tampering must be explicitly rejected`);
    }
    verifiedMutants += 1;
  }

  // Verify complete blocks in the trial feedback separately from the corrected fallback.
  const attempt = applyUniqueSearchReplace(
    ctrlText,
    `<<<<<<< SEARCH\n${task.ambiguousAttempt.oldText}\n=======\n${task.ambiguousAttempt.newText}\n>>>>>>> REPLACE`,
  );
  assert.equal(attempt.ok, false);
  assert.equal(attempt.occurrences, 5, `${task.id}: expected 5 ambiguous occurrences, got ${attempt.occurrences}`);

  const stock = formatFailedEditForArm({
    arm: 'stock-pick-one-line-numbers',
    fileText: ctrlText,
    oldText: task.ambiguousAttempt.oldText,
    errorText: attempt.error,
  });
  assert.ok(stock.feedbackText.includes('None shown, because the target text could mean several places: lines '));

  const input = {
    arm: 'lexical-scope-disambiguated-windows',
    fileText: ctrlText,
    oldText: task.ambiguousAttempt.oldText,
    errorText: attempt.error,
  };
  const replay = replayTrialFeedback(input);
  const expected = partial.get(task.id.slice(0, 6)) ?? 5;
  assert.equal(replay.disambiguatedCount, expected, task.id);
  assert.equal(replay.windows.length, expected, task.id);
  assert.equal(replay.truncated, expected < 5, task.id);
  assert.equal(replay.allUnique, expected === 5, task.id);
  assert.ok(Buffer.byteLength(replay.feedbackText) <= MAX_INTERPOLATED_FACT_BYTES, task.id);
  for (const w of replay.windows) {
    assert.ok(replay.feedbackText.includes(w.verbatim), task.id);
    assert.ok(w.verbatim.includes(input.oldText), task.id);
    assert.equal(ctrlText.split(w.verbatim).length, 2, task.id);
    assert.equal(/^\s*\d+:\s/m.test(w.verbatim), false, task.id);
  }

  const corrected = formatFailedEditForArm(input);
  assert.deepEqual(corrected, expected < 5 ? stock : replay, task.id);
  assert.ok(Buffer.byteLength(corrected.feedbackText) <= MAX_INTERPOLATED_FACT_BYTES, task.id);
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
  `BO-2 check passed: ${TASKS.length} 12-file workspaces (300+ line controllers), ${verifiedMutants} mutants & test-tamper checks rejected, ` +
  `7 full payloads and 3 stock fallbacks <= ${MAX_INTERPOLATED_FACT_BYTES}B. planHash=${planHash}`,
);
