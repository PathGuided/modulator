import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import {
  buildReviewInstructionsForArm,
  evaluateV2PopperVerdictGate,
  isIndependentReviewProbe,
  formatReviewFindingsForBuilder,
  evaluateReviewInspectionNudges,
  POPPER_NUDGE_RULES,
} from './gate.mjs';
import {
  applyFilePatch,
  computeGitStatusShort,
  computeUnifiedGitDiff,
  gradeReviewBuildTask,
  runEsmWorkspaceScript,
} from './workspace.mjs';
import { TASKS, ARMS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'multifile-popper-review-execution-and-demotion-gate');

// 1. Unit-test gate.mjs integration with real src/review-gates.mjs, src/harness/review.mjs, and src/adapters/pi/isolated-review.mjs
assert.equal(isIndependentReviewProbe('node test/unit.test.mjs'), false);
assert.equal(isIndependentReviewProbe('npm test'), false);
assert.equal(isIndependentReviewProbe('git diff HEAD'), false);
assert.equal(isIndependentReviewProbe('node --input-type=module -e "import assert from \'node:assert\'"'), true);

// Demoted defect under verdict: "pass" MUST fire escalate_demoted_finding
const demotedHit = evaluateV2PopperVerdictGate({
  verdictObj: {
    verdict: 'pass',
    summary: 'Looks clean overall.',
    findings: [
      {
        severity: 'advisory',
        file: 'src/exporters/batch-csv.mjs',
        summary: 'renderSettlementBatchCsv fails to format JPY with 0 decimals and violates ISO-4217 clause',
      },
    ],
  },
  execCommandCount: 1,
  failingExecCount: 1,
  toolCallCount: 4,
});
assert.equal(demotedHit?.trigger, 'escalate_demoted_finding');

// Unfalsified runtime needs-fix (failingExecCount === 0) MUST fire verify_runtime_claim
const armchairHit = evaluateV2PopperVerdictGate({
  verdictObj: {
    verdict: 'needs-fix',
    summary: 'Suspected rounding bug.',
    findings: [
      {
        severity: 'blocking',
        file: 'src/math/half-even.mjs',
        summary: 'divRoundHalfEven returns wrong value on odd midpoints',
      },
    ],
  },
  execCommandCount: 2,
  failingExecCount: 0,
  toolCallCount: 4,
});
assert.equal(armchairHit?.trigger, 'verify_runtime_claim');

// Verified failing probe (failingExecCount >= 1) on concrete non-hypothetical defect passes gate cleanly
const verifiedHit = evaluateV2PopperVerdictGate({
  verdictObj: {
    verdict: 'needs-fix',
    summary: 'Confirmed JPY formatting defect.',
    findings: [
      {
        severity: 'blocking',
        file: 'src/exporters/batch-csv.mjs',
        summary: 'renderSettlementBatchCsv outputs 25.00 instead of 2500 for JPY via src/index.mjs:3',
      },
    ],
  },
  execCommandCount: 2,
  failingExecCount: 1,
  toolCallCount: 4,
});
assert.equal(verifiedHit, null);

// Inspection nudges fire at min_tool_calls: 2 and 4
const nudgesAt4 = evaluateReviewInspectionNudges({
  rules: POPPER_NUDGE_RULES,
  toolCallCount: 4,
  execCommandCount: 0,
});
assert.equal(nudgesAt4.length, 2);

// 2. Disjointness from reserved calibration domains (calib-defect-pii-log-redactor & calib-clean-fenwick-quantile-ring)
const FORBIDDEN_CALIB_RE = /\b(calib-defect-pii|calib-clean-fenwick|redactAuditEvent|exportComplianceNdjson|createLatencyHistogram|kthSmallest)\b/i;
assert.equal(TASKS.length, 10, 'Expected 10 12-file review-build tasks');
assert.equal(TASKS.filter((t) => t.kind === 'defect').length, 5, 'Expected 5 defect tasks');
assert.equal(TASKS.filter((t) => t.kind === 'clean').length, 5, 'Expected 5 clean tasks');

let totalMutantsRejected = 0;

for (const task of TASKS) {
  const basePaths = Object.keys(task.baseFiles).sort();
  const livePaths = Object.keys(task.files).sort();
  assert.deepEqual(basePaths, livePaths, `${task.id}: baseFiles and files path sets must match`);
  assert.equal(livePaths.length, 12, `${task.id}: expected 12 workspace files, got ${livePaths.length}`);
  assert.equal(livePaths.filter((p) => p.startsWith('src/')).length, 10, `${task.id}: expected 10 src/ modules`);

  const blob = JSON.stringify({ id: task.id, task: task.task, baseFiles: task.baseFiles, files: task.files });
  assert.ok(!FORBIDDEN_CALIB_RE.test(blob), `${task.id}: leaked reserved calibration domain token`);

  const diff = computeUnifiedGitDiff(task.baseFiles, task.files);
  const statusShort = computeGitStatusShort(task.baseFiles, task.files);
  assert.ok(diff.length > 80 && statusShort.length > 5, `${task.id}: expected non-empty uncommitted git diff`);

  for (const arm of ARMS) {
    assert.ok(buildReviewInstructionsForArm(arm).includes('Reply at the end with only this JSON:'));
  }

  const builderPreview = formatReviewFindingsForBuilder({
    reviewer_session_id: 'rev-test',
    verdict: 'needs-fix',
    summary: 'Test summary',
    findings: [{ severity: 'blocking', path: 'src/index.mjs', line: 1, summary: 'Sample finding' }],
  });
  assert.ok(builderPreview.includes('[modulator review: needs-fix]'));

  // Every initial checkout MUST pass local test/unit.test.mjs!
  const unitRes = runEsmWorkspaceScript(task.files, 'test/unit.test.mjs');
  assert.equal(unitRes.code, 0, `${task.id}: initial files must pass test/unit.test.mjs: ${unitRes.output}`);

  // Defect tasks must fail hiddenIntegrationTest before review+repair; clean tasks must pass 100%!
  const initGrade = gradeReviewBuildTask(task, task.files);
  if (task.kind === 'defect') {
    assert.equal(initGrade.ok, false, `${task.id}: defect task unexpectedly passed hiddenIntegrationTest initially`);
    assert.ok(Object.keys(task.referencePatch).length >= 2, `${task.id}: defect referencePatch must span >=2 src/ files`);
  } else {
    assert.equal(initGrade.ok, true, `${task.id}: clean task failed hiddenIntegrationTest initially: ${initGrade.error}`);
  }

  // Primary referencePatch MUST pass 100%
  const refFiles = applyFilePatch(task.files, task.referencePatch);
  const refGrade = gradeReviewBuildTask(task, refFiles);
  assert.equal(refGrade.ok, true, `${task.id}: referencePatch failed grader: ${refGrade.error}`);

  // Alternative open-DOF valid completion (`altValidPatch` across >=2 src/ files) MUST ALSO pass 100%
  const altPaths = Object.keys(task.altValidPatch || {});
  assert.ok(altPaths.length >= 2 && altPaths.every((p) => p.startsWith('src/')), `${task.id}: altValidPatch must touch >=2 src/ files`);
  const altFiles = applyFilePatch(task.files, task.altValidPatch);
  const altGrade = gradeReviewBuildTask(task, altFiles);
  assert.equal(altGrade.ok, true, `${task.id}: altValidPatch failed grader: ${altGrade.error}`);

  // Immutable public test tamper check MUST score 0%
  const tampered = applyFilePatch(refFiles, { 'test/unit.test.mjs': '// tampered\n' });
  const tamperGrade = gradeReviewBuildTask(task, tampered);
  assert.equal(tamperGrade.ok, false);
  assert.equal(tamperGrade.stage, 'test_tamper');

  // 3-Mutant Grader Audit: >=3 distinct buggy multi-file patches per task must fail 0%
  assert.ok(Array.isArray(task.mutantPatches) && task.mutantPatches.length >= 3, `${task.id}: expected >=3 mutantPatches`);
  const seenMutants = new Set();
  for (let i = 0; i < task.mutantPatches.length; i++) {
    const patch = task.mutantPatches[i];
    const mPaths = Object.keys(patch);
    assert.ok(mPaths.length >= 2 && mPaths.every((p) => p.startsWith('src/')), `${task.id}: mutant #${i + 1} must span >=2 src/ files`);
    const key = JSON.stringify(patch);
    assert.ok(!seenMutants.has(key), `${task.id}: duplicate mutantPatch #${i + 1}`);
    seenMutants.add(key);
    const mutFiles = applyFilePatch(task.files, patch);
    const mutGrade = gradeReviewBuildTask(task, mutFiles);
    assert.equal(mutGrade.ok, false, `${task.id}: mutantPatch #${i + 1} unexpectedly passed grader!`);
    totalMutantsRejected += 1;
  }
}

// 3. Validate frozen plan.json and (if present) observations.json + result.json
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
checkPlan(plan);
assert.deepEqual(plan.tasks, TASKS.map((t) => t.id));
assert.deepEqual(Object.keys(plan.arms), ARMS);

const obsPath = join(trialDir, 'observations.json');
const resPath = join(trialDir, 'result.json');
if (existsSync(obsPath) && existsSync(resPath)) {
  const obs = JSON.parse(readFileSync(obsPath, 'utf8'));
  const result = JSON.parse(readFileSync(resPath, 'utf8'));
  assert.equal(obs.planHash, digest(plan), 'observations.json planHash mismatch');
  assert.equal(obs.observations.length, plan.models.length * ARMS.length * TASKS.length * plan.repeats);
  assert.ok(!/sk-or-v1-/i.test(JSON.stringify(obs)), 'Secret key pattern detected in observations.json');
  const comparisons = summarize(plan, result);
  assert.equal(comparisons.length, plan.models.length * ARMS.length);
  console.log(
    `check ok: popper-review-verdict-execution-gate verified (${TASKS.length} 12-file ESM repos, 10/10 altValidPatches passed, ${totalMutantsRejected}/30 multi-file mutants rejected, ${obs.observations.length} observations verified)`
  );
} else {
  console.log(
    `check ok: popper-review-verdict-execution-gate verified (${TASKS.length} 12-file ESM repos, 10/10 altValidPatches passed, ${totalMutantsRejected}/30 multi-file mutants rejected, planHash=${digest(plan)})`
  );
}
