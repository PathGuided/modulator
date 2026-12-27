import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import {
  computeUnifiedGitDiff,
  extractInterfaceCone,
  buildSecondLookRequestForArm,
  parseSecondLookReplyForArm,
} from './cone.mjs';
import {
  applyFilePatch,
  buildPreSecondLookWorkspace,
  gradeSecondLookWorkspace,
  runWorkspaceTestSuite,
} from './workspace.mjs';
import { TASKS, ARMS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'multifile-toolless-second-look-caller-slice-and-abstention');

// 1. Unit-test abstention & pick parsing against real src/harness/second-look.mjs
const cleanAbstainMsg = {
  role: 'assistant',
  stopReason: 'stop',
  content: [{ type: 'text', text: '{"sections":[]}' }],
};
assert.equal(parseSecondLookReplyForArm(cleanAbstainMsg, 'sections', 'stock-diff-only-second-look').status, 'failed');
assert.deepEqual(parseSecondLookReplyForArm(cleanAbstainMsg, 'sections', 'diff-only-with-abstention'), {
  status: 'abstained',
  picks: [],
});
assert.deepEqual(parseSecondLookReplyForArm(cleanAbstainMsg, 'sections', 'interface-cone-abstaining-second-look'), {
  status: 'abstained',
  picks: [],
});

// 2. Verify disjointness from reserved calibration domains, 11-file scale, pre-second-look unit-test pass, interface cone extraction, and 3-Mutant Grader Audit (30/30!)
const FORBIDDEN_CALIBRATION_RE = /\b(maritime|demurrage|laytime|vessel|podcast|scte35|midroll|stitcher)\b/i;
assert.equal(TASKS.length, 10, 'Expected 10 multi-file second-look tasks');
assert.equal(TASKS.filter((t) => t.kind === 'crossfile-defect').length, 8);
assert.equal(TASKS.filter((t) => t.kind === 'clean').length, 2);

let totalMutantsVerified = 0;

for (const task of TASKS) {
  const paths = Object.keys(task.baseFiles);
  assert.equal(paths.length, 11, `${task.id}: expected 11 workspace files, got ${paths.length}`);
  const srcCount = paths.filter((p) => p.startsWith('src/')).length;
  assert.equal(srcCount, 9, `${task.id}: expected 9 src/ modules, got ${srcCount}`);

  const serialized = JSON.stringify({ id: task.id, spec: task.spec, baseFiles: task.baseFiles, hidden: task.hiddenIntegrationTest });
  assert.ok(!FORBIDDEN_CALIBRATION_RE.test(serialized), `${task.id}: leaked reserved calibration domain token`);

  const pubTestPath = paths.find((p) => p.startsWith('test/'));
  const { baseFiles, liveFiles } = buildPreSecondLookWorkspace(task);
  const diff = computeUnifiedGitDiff(baseFiles, liveFiles, 3);
  assert.ok(diff.length > 50, `${task.id}: expected non-empty unified git diff`);

  // Every candidate pre-second-look diff MUST already pass local unit tests (simulating post-self-test `finish()` trigger!)
  const unitRes = runWorkspaceTestSuite(liveFiles, baseFiles[pubTestPath], 1500);
  assert.equal(unitRes.exitCode, 0, `${task.id}: candidatePatch must pass local test/unit.test.js, got: ${unitRes.firstFailure}`);

  // Interface cone MUST extract untouched caller/dependency lines bounded to <= 55 lines
  const cone = extractInterfaceCone(baseFiles, liveFiles, { maxLines: 55 });
  assert.ok(cone.includes('// Untouched workspace caller/consumer:'), `${task.id}: expected untouched caller in <interface_cone>`);
  assert.ok(cone.split('\n').length <= 55, `${task.id}: interface cone exceeded 55 lines`);

  for (const arm of ARMS) {
    const req = buildSecondLookRequestForArm({ task: task.spec, diff, arm, interfaceCone: cone });
    assert.equal(req.mode, 'sections', `${task.id}/${arm}: expected sections mode`);
  }

  // Pre-second-look integration status: `crossfile-defect` tasks MUST fail integration before second-look; `clean` tasks MUST pass!
  const preGrade = gradeSecondLookWorkspace(task, liveFiles);
  if (task.kind === 'crossfile-defect') {
    assert.equal(preGrade.pass, false, `${task.id}: crossfile-defect candidatePatch unexpectedly passed hiddenIntegrationTest`);
  } else {
    assert.equal(preGrade.pass, true, `${task.id}: clean candidatePatch failed hiddenIntegrationTest: ${preGrade.detail}`);
  }

  // Clean multi-file referencePatch MUST span >=2 src/ files and pass 100%
  const refPaths = Object.keys(task.referencePatch);
  assert.ok(refPaths.length >= 2 && refPaths.every((p) => p.startsWith('src/')), `${task.id}: referencePatch must span >=2 src/ modules`);
  const refFiles = applyFilePatch(baseFiles, task.referencePatch);
  const refGrade = gradeSecondLookWorkspace(task, refFiles);
  assert.equal(refGrade.pass, true, `${task.id}: referencePatch failed grader: ${refGrade.detail}`);

  // 3-Mutant Grader Audit: >=3 distinct buggy multi-file patches per task must fail 0%
  assert.ok(Array.isArray(task.mutantPatches) && task.mutantPatches.length >= 3, `${task.id}: expected >=3 mutantPatches`);
  const seenMutants = new Set();
  for (let i = 0; i < task.mutantPatches.length; i++) {
    const mKey = JSON.stringify(task.mutantPatches[i]);
    assert.ok(!seenMutants.has(mKey), `${task.id}: duplicate mutantPatch #${i + 1}`);
    seenMutants.add(mKey);
    const mutFiles = applyFilePatch(baseFiles, task.mutantPatches[i]);
    const mutGrade = gradeSecondLookWorkspace(task, mutFiles);
    assert.equal(mutGrade.pass, false, `${task.id}: mutantPatch #${i + 1} unexpectedly passed grader!`);
    totalMutantsVerified += 1;
  }
}

// 3. Validate frozen plan.json and (if completed) observations.json + result.json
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
    `check ok: second-look interface cone verified, 10 11-file workspaces (8 cross-file defect + 2 clean), ${totalMutantsVerified}/30 mutants rejected, ${obs.observations.length} observations & result.json verified`
  );
} else {
  console.log(
    `check ok: second-look interface cone verified, 10 11-file workspaces (8 cross-file defect + 2 clean), ${totalMutantsVerified}/30 mutants rejected, planHash=${digest(plan)}`
  );
}
