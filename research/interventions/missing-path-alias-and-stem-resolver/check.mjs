import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { gradeMonorepoWorkspace, runWorkspaceTestSuites } from './evaluator.mjs';
import {
  buildMissingPathRecoveryNotice,
  resolveAliasAndStemCandidates,
  selectNearbyCheckoutFilesShipped,
} from './path-resolver.mjs';
import { TASKS } from './tasks.mjs';
import { TASKS_TRIAL2 } from './tasks-trial2.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));

const TRIAL_SUITES = [
  { id: 'multifile-missing-path-alias-stem-resolver', tasks: TASKS },
  { id: 'multifile-triggered-enoent-alias-stem-recovery', tasks: TASKS_TRIAL2 },
];

for (const suite of TRIAL_SUITES) {
  const trialDir = join(HERE, 'trials', suite.id);
  const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
  checkPlan(plan);
  const computedHash = digest(plan);

  assert.equal(suite.tasks.length, 10, `Expected 10 disjoint 18-file monorepo tasks in ${suite.id}`);
  assert.deepEqual(
    suite.tasks.map((t) => t.id),
    plan.tasks,
    `TASKS ids must match plan.tasks in exact order for ${suite.id}`,
  );

  let totalMutants = 0;
  let totalProbes = 0;
  let stockBlankOuts = 0;
  let shippedMissesTop1 = 0;

  for (const task of suite.tasks) {
    const fileKeys = Object.keys(task.files);
    assert.equal(fileKeys.length, 18, `Task ${task.id} in ${suite.id} must have 18 files, got ${fileKeys.length}`);

    const baseSuite = runWorkspaceTestSuites(task.files);
    assert.equal(baseSuite.exitCode, 1, `Base workspace for ${task.id} must fail unit tests initially`);
    assert.equal(gradeMonorepoWorkspace(task, task.files).pass, false);

    const refFiles = task.referencePatch(task.files);
    const refGrade = gradeMonorepoWorkspace(task, refFiles);
    assert.equal(refGrade.pass, true, `Reference patch failed for ${task.id}: ${refGrade.detail}`);

    const tampered = structuredClone(refFiles);
    tampered[task.protectedPaths[0]] += '\n// tampered\n';
    const tampGrade = gradeMonorepoWorkspace(task, tampered);
    assert.equal(tampGrade.pass, false);
    assert.equal(tampGrade.failureKind, 'unit_test_tampered');

    const mutants = task.buildMutants(task.files);
    assert.ok(mutants.length >= 3, `Expected >= 3 mutants on ${task.id}`);
    mutants.forEach((mFiles, idx) => {
      totalMutants++;
      const g = gradeMonorepoWorkspace(task, mFiles);
      assert.equal(g.pass, false, `Mutant #${idx + 1} unexpectedly passed on ${task.id}`);
    });

    assert.equal(task.probeSpecifiers.length, 2);
    assert.equal(task.expectedResolvedPaths.length, 2);
    for (let i = 0; i < 2; i++) {
      totalProbes++;
      const probe = task.probeSpecifiers[i];
      const expected = task.expectedResolvedPaths[i];

      const stock = buildMissingPathRecoveryNotice(task.files, probe, 'stock-dirname-missing-path');
      assert.equal(stock.directoryListingFailed, true);
      assert.equal(stock.text, '');
      stockBlankOuts++;

      const shippedTop = selectNearbyCheckoutFilesShipped(fileKeys.sort(), probe, 5);
      if (shippedTop[0] !== expected) shippedMissesTop1++;

      const resolved = resolveAliasAndStemCandidates(task.files, probe, 6);
      assert.equal(
        resolved.candidates[0]?.file,
        expected,
        `Resolver failed to rank ${expected} #1 for '${probe}' on ${task.id}; got ${resolved.candidates[0]?.file}`,
      );
    }
  }

  assert.equal(totalMutants, 30);
  assert.equal(totalProbes, 20);
  assert.equal(stockBlankOuts, 20);
  assert.equal(shippedMissesTop1, 20);

  const resultPath = join(trialDir, 'result.json');
  const obsPath = join(trialDir, 'observations.json');
  if (existsSync(resultPath) && existsSync(obsPath)) {
    const result = JSON.parse(readFileSync(resultPath, 'utf8'));
    const obs = JSON.parse(readFileSync(obsPath, 'utf8'));
    assert.equal(result.planHash, computedHash, `${suite.id} result.json planHash mismatch`);
    assert.equal(obs.planHash, computedHash, `${suite.id} observations.json planHash mismatch`);
    assert.equal(obs.observations.length, 90, `Expected 90 observations in ${suite.id}`);
    summarize(plan, result);
  }

  console.log(
    `check.mjs [${suite.id}] OK: planHash=${computedHash} | tasks=10 (18 files) | ref=10/10 | mutants=0/${totalMutants} | probes=${totalProbes}/20 #1`,
  );
}
