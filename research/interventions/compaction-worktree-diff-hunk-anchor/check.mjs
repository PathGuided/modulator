import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import {
  buildCompactedRecordForArm,
  changedFiles,
  changedFilesWithHunkAnchor,
  COMPACTION_DIFF_INSPECT_REMINDER,
} from './hunk-anchor.mjs';
import {
  applyFilePatch,
  buildPreCompactionSession,
  gradeCompactionTask,
  materializeDirtyGitWorkspace,
  runEsmWorkspaceScript,
} from './workspace.mjs';
import { TASKS, ARMS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'multifile-post-compaction-worktree-hunk-anchor');

// 1. Disjointness from reserved calibration domains (calib-bu1-podcast-scte35-cue & calib-bu1-maritime-laytime-reversible)
const FORBIDDEN_CALIB_RE = /\b(calib-bu1|podcast-scte35|maritime-laytime|scte-cue-envelope|laytime-minute-token|scheduleMidroll|settleReversibleCharter)\b/i;
assert.equal(TASKS.length, 10, 'Expected 10 14-file post-compaction Git ESM tasks');

let totalMutantsRejected = 0;

for (const task of TASKS) {
  const dirtyFiles = applyFilePatch(task.baseFiles, task.dirtyPatch);
  const allPaths = Object.keys(dirtyFiles);
  assert.equal(allPaths.length, 14, `${task.id}: expected 14 workspace files in dirty checkout, got ${allPaths.length}`);
  assert.equal(Object.keys(task.baseFiles).length, 13, `${task.id}: expected 13 tracked base files`);
  assert.equal(allPaths.filter((p) => p.startsWith('src/')).length, 12, `${task.id}: expected 12 src/ modules`);

  const blob = JSON.stringify({ id: task.id, task: task.task, baseFiles: task.baseFiles, dirtyPatch: task.dirtyPatch });
  assert.ok(!FORBIDDEN_CALIB_RE.test(blob), `${task.id}: leaked reserved calibration domain token`);

  // Verify real Git repository + real src/harness/compaction.mjs behavior across all 3 arms!
  const gitDir = materializeDirtyGitWorkspace(task.baseFiles, task.dirtyPatch);
  try {
    const statOnly = changedFiles(gitDir, 'HEAD');
    const hunkAnchor = changedFilesWithHunkAnchor(gitDir, 'HEAD', { maxChars: 2600 });
    assert.ok(statOnly.includes('(new)'), `${task.id}: expected (new) untracked file in changedFiles`);
    assert.ok(!statOnly.includes('@@ '), `${task.id}: stock changedFiles must not include diff hunks`);
    assert.ok(hunkAnchor.length <= 2600, `${task.id}: hunkAnchor exceeded 2600 chars (${hunkAnchor.length})`);
    assert.ok(hunkAnchor.includes('Worktree diff hunks (-U1):'), `${task.id}: missing diff hunks section`);
    assert.ok(hunkAnchor.includes('[untouched exports in '), `${task.id}: missing untouched exports warning`);
    assert.ok(hunkAnchor.includes('Untracked (new) module contracts:'), `${task.id}: missing untracked contracts section`);

    const preMsgs = buildPreCompactionSession(task);
    for (const arm of ARMS) {
      const rec = buildCompactedRecordForArm({ cwd: gitDir, preCompactionMessages: preMsgs, arm, window: 4000 });
      assert.ok(rec.recordText.includes('[harness] Older steps of this conversation were shortened'));
      assert.ok(rec.recordText.includes('Deterministic symbol & failed-attempt ledger'));
      if (arm === 'compaction-inspect-diff-prose-reminder') {
        assert.ok(rec.recordText.includes(COMPACTION_DIFF_INSPECT_REMINDER));
      }
      if (arm === 'chandy-lamport-worktree-hunk-anchor') {
        assert.ok(rec.recordText.includes('Untracked (new) module contracts:'));
      }
    }
  } finally {
    rmSync(gitDir, { recursive: true, force: true });
  }

  // Dirty mid-migration checkout passes basic smoke unit test while failing hiddenIntegrationTest!
  const unitRes = runEsmWorkspaceScript(dirtyFiles, 'test/unit.test.mjs');
  assert.equal(unitRes.code, 0, `${task.id}: dirty mid-migration state must pass smoke unit test: ${unitRes.output}`);
  const initGrade = gradeCompactionTask(task, dirtyFiles);
  assert.equal(initGrade.ok, false, `${task.id}: incomplete dirty mid-migration unexpectedly passed hiddenIntegrationTest`);

  // Primary referencePatch applied on top of dirtyFiles MUST span >=3 src/ files and pass 100%!
  const refPaths = Object.keys(task.referencePatch);
  assert.ok(refPaths.length >= 3 && refPaths.every((p) => p.startsWith('src/')), `${task.id}: referencePatch must span >=3 src/ files`);
  const refFiles = applyFilePatch(dirtyFiles, task.referencePatch);
  const refGrade = gradeCompactionTask(task, refFiles);
  assert.equal(refGrade.ok, true, `${task.id}: referencePatch failed grader: ${refGrade.error}`);

  // Alternative open-DOF valid completion (`altValidPatch` across >=3 src/ files) MUST ALSO pass 100%!
  const altPaths = Object.keys(task.altValidPatch || {});
  assert.ok(altPaths.length >= 3 && altPaths.every((p) => p.startsWith('src/')), `${task.id}: altValidPatch must span >=3 src/ files`);
  const altFiles = applyFilePatch(dirtyFiles, task.altValidPatch);
  const altGrade = gradeCompactionTask(task, altFiles);
  assert.equal(altGrade.ok, true, `${task.id}: altValidPatch failed grader: ${altGrade.error}`);

  // Immutable public test tamper check MUST score 0%
  const tampered = applyFilePatch(refFiles, { 'test/unit.test.mjs': '// tampered\n' });
  const tamperGrade = gradeCompactionTask(task, tampered);
  assert.equal(tamperGrade.ok, false);
  assert.equal(tamperGrade.stage, 'test_tamper');

  // 3-Mutant Grader Audit: >=3 distinct buggy/incomplete multi-file patches per task must fail 0%
  assert.ok(Array.isArray(task.mutantPatches) && task.mutantPatches.length >= 3, `${task.id}: expected >=3 mutantPatches`);
  const seenMutants = new Set();
  for (let i = 0; i < task.mutantPatches.length; i++) {
    const patch = task.mutantPatches[i];
    const mPaths = Object.keys(patch);
    assert.ok(mPaths.length >= 2 && mPaths.every((p) => p.startsWith('src/')), `${task.id}: mutant #${i + 1} must span >=2 src/ files`);
    const key = JSON.stringify(patch);
    assert.ok(!seenMutants.has(key), `${task.id}: duplicate mutantPatch #${i + 1}`);
    seenMutants.add(key);
    const mutFiles = applyFilePatch(dirtyFiles, patch);
    const mutGrade = gradeCompactionTask(task, mutFiles);
    assert.equal(mutGrade.ok, false, `${task.id}: mutantPatch #${i + 1} unexpectedly passed grader!`);
    totalMutantsRejected += 1;
  }
}

// 2. Validate frozen plan.json and (if present) observations.json + result.json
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
    `check ok: compaction-worktree-diff-hunk-anchor verified (${TASKS.length} 14-file Git ESM repos, 10/10 altValidPatches passed, ${totalMutantsRejected}/30 multi-file mutants rejected, ${obs.observations.length} observations verified)`
  );
} else {
  console.log(
    `check ok: compaction-worktree-diff-hunk-anchor verified (${TASKS.length} 14-file Git ESM repos, 10/10 altValidPatches passed, ${totalMutantsRejected}/30 multi-file mutants rejected, planHash=${digest(plan)})`
  );
}
