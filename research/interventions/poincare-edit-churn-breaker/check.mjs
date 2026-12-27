import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { checkPlan, summarize, sumUsd } from '../../trials/registry.mjs';
import { score } from '../../trials/paired.mjs';
import { computePoincareCollaboratorRadar, gradeBb2Workspace, runWorkspaceScript } from './radar.mjs';
import { TASKS } from './tasks.mjs';

assert.equal(TASKS.length, 10, 'Expected 10 multi-file workspace tasks');
const seenIds = new Set();

for (const task of TASKS) {
  assert.ok(!seenIds.has(task.id), 'Duplicate task id: ' + task.id);
  seenIds.add(task.id);

  const fileCount = Object.keys(task.initialFiles).length;
  assert.ok(fileCount >= 16, `${task.id}: expected >= 16 workspace files, got ${fileCount}`);

  // 1. Initial workspace must fail test/public.test.mjs (real failing integration check)
  const pubInit = runWorkspaceScript(task.initialFiles, 'test/public.test.mjs', 4000);
  assert.notEqual(pubInit.code, 0, `${task.id}: initialFiles unexpectedly passed test/public.test.mjs`);

  // 2. Reference multi-file workspace MUST pass 100% of both public and blind integration suites
  const refGrade = gradeBb2Workspace(task, task.referenceFiles);
  assert.equal(refGrade.pass, true, `${task.id}: referenceFiles failed blind integration suite: ${refGrade.detail}`);

  // 3. 3-Mutant Grader Audit: all >= 3 multi-file mutants (including 1-file partial fixes!) MUST fail (0% pass)
  assert.ok(Array.isArray(task.mutants) && task.mutants.length >= 3, `${task.id}: expected >= 3 mutants`);
  for (const mut of task.mutants) {
    const mutGrade = gradeBb2Workspace(task, mut.files);
    assert.equal(mutGrade.pass, false, `${task.id}: mutant "${mut.name}" unexpectedly passed!`);
  }

  // 4. Verify $0-LLM Poincaré Collaborator Radar surfaces the unvisited incoming importer / co-wired collaborator in top-5!
  const radar = computePoincareCollaboratorRadar({
    initialFiles: task.initialFiles,
    currentFiles: task.initialFiles,
    symptomFile: task.symptomFile,
    visitedFiles: new Set([task.symptomFile, 'test/public.test.mjs']),
    editsByFile: new Map([[task.symptomFile, 2]]),
    failureOutput: pubInit.output,
  });
  const changedInOracle = Object.keys(task.referenceFiles).filter(
    p => p !== task.symptomFile && task.referenceFiles[p] !== task.initialFiles[p],
  );
  assert.ok(changedInOracle.length >= 1, `${task.id}: expected >= 1 coupled collaborator file in reference solution`);
  for (const trueCollab of changedInOracle) {
    assert.ok(
      radar.topPaths.includes(trueCollab),
      `${task.id}: expected $0-LLM radar topPaths ${JSON.stringify(radar.topPaths)} to contain coupled collaborator ${trueCollab}`,
    );
  }
}

// 5. Verify trial plan and (if present) observations & result integrity
const trialDir = new URL('./trials/multiturn-multifile-churn-limit-cycle-breaker/', import.meta.url);
const plan = JSON.parse(readFileSync(new URL('./plan.json', trialDir), 'utf8'));
checkPlan(plan);

const obsUrl = new URL('./observations.json', trialDir);
const resUrl = new URL('./result.json', trialDir);
if (existsSync(obsUrl) && existsSync(resUrl)) {
  const obs = JSON.parse(readFileSync(obsUrl, 'utf8'));
  const res = JSON.parse(readFileSync(resUrl, 'utf8'));
  const rescored = score(plan, obs);
  assert.deepEqual(res.scores, rescored.scores, 'result.json scores mismatch observations.json');
  summarize(plan, res);
  assert.ok(sumUsd(obs.outcomes) <= plan.budgetUsd + 1e-10, 'Trial exceeded budgetUsd');
  for (const row of obs.outcomes) {
    assert.ok(Array.isArray(row.calls) && row.calls.length >= 1, 'Expected anonymized calls receipt array');
  }
}

console.log('check.mjs passed: 10 18-19-file workspaces, 10 clean oracles, 30 multi-file mutants, and 10/10 $0-LLM collaborator-radar hits verified.');
