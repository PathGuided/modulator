// Deterministic offline verification for fuzzy-anchor-edit-recovery (Study BA-1):
// 1. Verifies all 10 initial 9-file workspaces fail the integration grader (0%) before repair.
// 2. Verifies all 10 multi-file reference patches pass the integration grader (100%).
// 3. Verifies all 30 realistic multi-file mutant patches (3 per task: unfixed relocated module,
//    clobbered sibling exports via whole-file overwrite, and broken boundary/semantic fix) fail (0%)!
// 4. Verifies $0-LLM Ukkonen/Broder `findShingleAnchorWindow` resolves every Turn-0 drifted target
//    AND relocated sibling file path across all 10 repositories!
// 5. Verifies plan.json (and observations.json + result.json once present) against registry.mjs.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { checkPlan, digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assignments, score } from '../../trials/paired.mjs';
import { findShingleAnchorWindow, formatEditMismatchFeedback, parseActionCalls, stepWorkspaceActions } from './runtime.mjs';
import { cloneFilesMap } from './task-builder.mjs';
import { gradeRecoveredWorkspace, TASK_IDS, TASKS } from './tasks.mjs';
import { analyze, TRIAL_ID } from './analyze.mjs';

const trialDir = new URL(`./trials/${TRIAL_ID}/`, import.meta.url);
const plan = JSON.parse(readFileSync(new URL('./plan.json', trialDir), 'utf8'));
checkPlan(plan);

const { planHash, jobs } = assignments(plan);
assert.equal(planHash, digest(plan));
assert.deepEqual(plan.tasks, TASK_IDS);
assert.equal(jobs.length, plan.models.length * plan.tasks.length * Object.keys(plan.arms).length * plan.repeats);

let verifiedMutants = 0;
let verifiedShingleWindows = 0;

for (const task of TASKS) {
  assert.ok(Object.keys(task.initialFiles).length >= 9, `Expected >=9 files in ${task.id}`);
  assert.ok(Array.isArray(task.mutants) && task.mutants.length >= 3, `Expected >=3 mutants in ${task.id}`);

  // 1. Unmodified workspace fails integration grader
  const baseMap = cloneFilesMap(task.initialFiles);
  const gInit = gradeRecoveredWorkspace(task, { filesMap: baseMap, finished: true, anyCutoff: false });
  assert.equal(gInit.mark, 'F', `Expected initial workspace to fail on ${task.id}`);

  // 2. Turn-0 failed edit batch genuinely triggers 3 mismatches across all 3 arms AND shingle resolves all 3!
  for (const arm of ['bare-mismatch-error', 'prose-reread-recovery-reminder', 'shingle-anchor-excerpt-recovery']) {
    const t0Map = cloneFilesMap(task.initialFiles);
    const t0Calls = parseActionCalls(task.initialAssistantAttempt);
    assert.equal(t0Calls.length, 3, `Expected 3 Turn-0 edit attempts on ${task.id}`);
    const step = stepWorkspaceActions(t0Map, t0Calls, arm);
    assert.equal(step.editFailures, 3, `Expected all 3 Turn-0 drifted edits to fail on ${task.id} (${arm})`);
  }

  for (const tc of parseActionCalls(task.initialAssistantAttempt)) {
    const m = tc.body.match(/<<<TARGET\r?\n([\s\S]*?)\r?\n===/);
    assert.ok(m, `Valid <<<TARGET in ${task.id}`);
    const win = findShingleAnchorWindow(baseMap, tc.attrs.path, m[1]);
    assert.ok(win && baseMap.has(win.path) && win.score > 0.35, `Shingle failed to locate target in ${task.id}`);
    assert.ok(baseMap.get(win.path).includes(win.excerpt), `Excerpt must be character-exact substring of ${win.path}`);
    const fb = formatEditMismatchFeedback('shingle-anchor-excerpt-recovery', baseMap, tc.attrs.path, m[1], !baseMap.has(tc.attrs.path));
    assert.ok(fb.includes(win.path) && fb.includes(win.excerpt));
    verifiedShingleWindows++;
  }

  // 3. Reference multi-file patch passes 100% (both test/unit.test.mjs and full integration grader)
  const refMap = cloneFilesMap(task.initialFiles);
  task.applyReferencePatch(refMap);
  const unitRes = stepWorkspaceActions(refMap, [{ name: 'run_tests', attrs: {}, body: '' }], 'bare-mismatch-error');
  assert.ok(unitRes.observations[0].includes('PASS:'), `Unit test failed on reference patch for ${task.id}: ${unitRes.observations[0]}`);
  const gRef = gradeRecoveredWorkspace(task, { filesMap: refMap, finished: true, anyCutoff: false });
  assert.equal(gRef.mark, 'P', `Reference patch failed on ${task.id}: ${gRef.failureKind}`);

  // 4. All 3 multi-file mutant patches fail (0%)
  for (let mi = 0; mi < task.mutants.length; mi++) {
    const mutMap = cloneFilesMap(task.initialFiles);
    task.mutants[mi](mutMap);
    const gMut = gradeRecoveredWorkspace(task, { filesMap: mutMap, finished: true, anyCutoff: false });
    assert.equal(gMut.mark, 'F', `Expected mutant #${mi + 1} to fail on ${task.id}`);
    verifiedMutants++;
  }
}

const obsUrl = new URL('./observations.json', trialDir);
const resUrl = new URL('./result.json', trialDir);
if (existsSync(obsUrl) || existsSync(resUrl)) {
  assert.ok(existsSync(obsUrl) && existsSync(resUrl), 'Expected both observations.json and result.json');
  const obs = JSON.parse(readFileSync(obsUrl, 'utf8'));
  const res = JSON.parse(readFileSync(resUrl, 'utf8'));
  assert.equal(obs.planHash, planHash);
  assert.equal(res.planHash, planHash);
  const recomputed = analyze(obs);
  assert.deepStrictEqual(recomputed, res);
  assert.deepStrictEqual(res.scores, score(plan, obs).scores);
  summarize(plan, res);
  console.log(
    `check ok: 10 9-file repositories (${verifiedMutants} mutants, ${verifiedShingleWindows} shingle anchors) + ${obs.outcomes.length} multi-turn episodes verified (planHash=${planHash}, usd=$${sumUsd(obs.outcomes).toFixed(6)})`,
  );
} else {
  console.log(
    `check ok (pre-dispatch): 10 9-file repositories (${verifiedMutants} mutants, ${verifiedShingleWindows} shingle anchors, ${jobs.length} jobs) verified (planHash=${planHash})`,
  );
}
