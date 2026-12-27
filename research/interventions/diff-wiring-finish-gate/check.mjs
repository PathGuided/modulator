// Deterministic offline verification for diff-wiring-finish-gate (Study BA-2):
// 1. Verifies all 10 initial 13-file workspaces fail the integration grader (0%) before build.
// 2. Verifies all 10 clean multi-file reference patches pass BOTH test/unit.test.mjs AND the full
//    13-file integration grader (100%) with ZERO false-positive static diff-wiring findings (0/10)!
// 3. Verifies all 30 realistic multi-file mutant patches (10 unwired new modules, 10 untouched
//    sibling caller arity mismatches, 10 silent swallowing catch blocks) fail the 13-file integration
//    grader (0%) AND trigger exact deterministic findings in `analyzeWorkspaceDiffWiring` (30/30)!
// 4. Verifies plan.json (and observations.json + result.json once present) against registry.mjs.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { checkPlan, digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { assignments, score } from '../../trials/paired.mjs';
import { analyzeWorkspaceDiffWiring, cloneFilesMap, stepBuildActions } from './runtime.mjs';
import { gradeBuildWorkspace, TASK_IDS, TASKS } from './tasks.mjs';
import { analyze, TRIAL_ID } from './analyze.mjs';

const trialDir = new URL(`./trials/${TRIAL_ID}/`, import.meta.url);
const plan = JSON.parse(readFileSync(new URL('./plan.json', trialDir), 'utf8'));
checkPlan(plan);

const { planHash, jobs } = assignments(plan);
assert.equal(planHash, digest(plan));
assert.deepEqual(plan.tasks, TASK_IDS);
assert.equal(jobs.length, plan.models.length * plan.tasks.length * Object.keys(plan.arms).length * plan.repeats);

let verifiedMutants = 0;

for (const task of TASKS) {
  assert.equal(Object.keys(task.initialFiles).length, 13, `Expected 13 files in ${task.id}`);
  assert.equal(task.mutants.length, 3, `Expected 3 mutants in ${task.id}`);

  const initMap = cloneFilesMap(task.initialFiles);

  // 1. Initial workspace fails integration grader
  const gInit = gradeBuildWorkspace(task, { filesMap: initMap, finished: true, anyCutoff: false, staticFindings: [] });
  assert.equal(gInit.mark, 'F', `Expected initial workspace to fail on ${task.id}`);

  // 2. Clean multi-file reference patch passes unit suite, passes 13-file integration grader, AND has 0 false alarms!
  const refMap = cloneFilesMap(task.initialFiles);
  task.applyReferencePatch(refMap);
  const refFindings = analyzeWorkspaceDiffWiring(initMap, refMap, task.entrypoints);
  assert.deepEqual(refFindings, [], `Expected 0 static findings on clean reference patch for ${task.id}, got ${JSON.stringify(refFindings)}`);

  const unitStep = stepBuildActions({
    initialFilesMap: initMap,
    filesMap: refMap,
    entrypoints: task.entrypoints,
    actionCalls: [{ name: 'run_tests', attrs: {}, body: '' }, { name: 'finish', attrs: {}, body: '' }],
    arm: 'deterministic-diff-wiring-gate',
    finishHoldCount: 0,
    allowFinishHold: true,
  });
  assert.ok(unitStep.observations[0].includes('PASS:'), `Unit test failed on ${task.id}`);
  assert.equal(unitStep.finished, true, `Expected clean reference patch to pass finish gate immediately in 0 holds`);
  assert.equal(unitStep.finishHoldCount, 0);

  const gRef = gradeBuildWorkspace(task, { filesMap: refMap, finished: true, anyCutoff: false, staticFindings: refFindings });
  assert.equal(gRef.mark, 'P', `Reference patch failed on ${task.id}: ${gRef.failureKind}`);

  // 3. All 3 multi-file mutant patches fail integration grader AND are caught by analyzeWorkspaceDiffWiring!
  const expectedPrefixes = ['Unwired new module:', 'Cross-file arity mismatch:', 'Swallowed exception in diff:'];
  for (let mi = 0; mi < task.mutants.length; mi++) {
    const mutMap = cloneFilesMap(task.initialFiles);
    task.mutants[mi](mutMap);
    const mutFindings = analyzeWorkspaceDiffWiring(initMap, mutMap, task.entrypoints);
    assert.ok(
      mutFindings.some((f) => f.startsWith(expectedPrefixes[mi])),
      `Expected mutant #${mi + 1} on ${task.id} to trigger '${expectedPrefixes[mi]}', got ${JSON.stringify(mutFindings)}`,
    );
    const gMut = gradeBuildWorkspace(task, { filesMap: mutMap, finished: true, anyCutoff: false, staticFindings: mutFindings });
    assert.equal(gMut.mark, 'F', `Expected mutant #${mi + 1} to fail integration grader on ${task.id}`);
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
    `check ok: 10 13-file repositories (${verifiedMutants} mutants, 0/10 false alarms) + ${obs.outcomes.length} multi-turn episodes verified (planHash=${planHash}, usd=$${sumUsd(obs.outcomes).toFixed(6)})`,
  );
} else {
  console.log(
    `check ok (pre-dispatch): 10 13-file repositories (${verifiedMutants} mutants, 0/10 false alarms, ${jobs.length} jobs) verified (planHash=${planHash})`,
  );
}
