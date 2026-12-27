// Deterministic offline verification & 3-mutant grader audit for Study BI-2:
//   timeout-inflight-liveness-triage / multifile-hung-test-span-and-liveness-hunk-triage
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { score } from '../../trials/paired.mjs';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { TASKS } from './tasks.mjs';
import {
  formatTestOutputForArm,
  gradeBi2Workspace,
  RE_COMMAND_TIMED_OUT,
  runWorkspaceWithTimeoutCapture,
} from './triage.mjs';

const TRIAL_DIR = new URL('./trials/multifile-hung-test-span-and-liveness-hunk-triage/', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('plan.json', TRIAL_DIR), 'utf8'));
checkPlan(plan);
const planHash = digest(plan);

assert.equal(TASKS.length, 10, 'Expected 10 multi-file BI-2 tasks');
assert.deepEqual(plan.tasks, TASKS.map(t => t.id), 'plan.tasks must match TASKS order');

let verifiedMutants = 0;
let exactHunkHits = 0;

for (const task of TASKS) {
  const fileCount = Object.keys(task.initialFiles).length;
  assert.equal(fileCount, 14, `${task.id}: expected 14 workspace files, got ${fileCount}`);

  const dirtyPaths = Object.keys(task.initialFiles).filter(p => task.initialFiles[p] !== task.headFiles[p]);
  assert.equal(dirtyPaths.length, 4, `${task.id}: expected 4 dirty working-diff files vs HEAD, got ${dirtyPaths.length}`);
  assert.ok(dirtyPaths.includes(task.buggyPath), `${task.id}: dirty working diff must include ${task.buggyPath}`);

  // 1. Reference multi-file solution must pass 100% of public + blind suites without timing out.
  const refGrade = gradeBi2Workspace(task, task.referenceFiles);
  assert.equal(refGrade.pass, true, `${task.id}: referenceFiles failed grader: ${refGrade.errorExcerpt}`);

  // 2. Initial working tree must deterministically time out at 1.5s matching RE_COMMAND_TIMED_OUT (0 OOM crashes!).
  const initRun = runWorkspaceWithTimeoutCapture(task.initialFiles, 'test/run-all.mjs', 1500);
  assert.equal(initRun.timedOut, true, `${task.id}: initialFiles did not time out!`);
  assert.ok(RE_COMMAND_TIMED_OUT.test(initRun.output), `${task.id}: initial timeout output missing RE_COMMAND_TIMED_OUT footer`);
  assert.equal(
    /Fatal JavaScript|Heap out of memory|node::Start/.test(initRun.output),
    false,
    `${task.id}: initial timeout output must not hit V8 OOM crash!`,
  );

  // 3. 3-Mutant Grader Audit: all 3 realistic multi-file mutants must fail (0%).
  assert.ok(task.mutants.length >= 3, `${task.id}: expected >= 3 mutants`);
  for (const mutant of task.mutants) {
    const mGrade = gradeBi2Workspace(task, mutant.files);
    assert.equal(
      mGrade.pass,
      false,
      `${task.id}: mutant ${mutant.id} (${mutant.kind}) unexpectedly passed grader!`,
    );
    verifiedMutants += 1;
  }

  // 4. Verify $0-LLM inflight-span-liveness-hunk-triage attribution & hunk intersection.
  const triage = formatTestOutputForArm({
    arm: 'inflight-span-liveness-hunk-triage',
    runResult: initRun,
    headFiles: task.headFiles,
    currentFiles: task.initialFiles,
  });
  assert.equal(triage.triageTriggered, true);
  if (task.expectedHungSubtest !== null) {
    assert.equal(
      triage.attributedSpan.hungTestFile,
      task.expectedHungTestFile,
      `${task.id}: hung test file attribution mismatch`,
    );
    assert.equal(
      triage.attributedSpan.subtestIndex,
      task.expectedHungSubtest,
      `${task.id}: hung subtest index mismatch`,
    );
  } else {
    assert.equal(
      triage.attributedSpan.kind,
      'post-suite-open-handle-hang',
      `${task.id}: expected post-suite-open-handle-hang`,
    );
  }
  assert.ok(
    triage.suspectHunks.some(h => h.path === task.buggyPath),
    `${task.id}: suspectHunks (${triage.suspectHunks.map(h => h.path).join(',')}) missed ${task.buggyPath}`,
  );
  exactHunkHits += 1;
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
  `BI-2 check passed: ${TASKS.length} 14-file workspaces (4-file working diffs), ${verifiedMutants} mutants rejected, ` +
  `10/10 clean 1.5s timeouts, ${exactHunkHits}/10 $0-LLM in-flight span & liveness hunk attributions exact. planHash=${planHash}`,
);
