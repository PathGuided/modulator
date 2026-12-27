import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import {
  assertZeroEsmEdgesBetweenApiAndClients,
  gradeHttpWorkspace,
  runWorkspaceTestSuites,
} from './evaluator.mjs';
import { scanUnadaptedHttpConsumers } from './http-route-guard.mjs';
import { TASKS } from './tasks.mjs';
import { TASKS_TRIAL2 } from './tasks-trial2.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));

const SUITES = [
  { id: 'multifile-http-route-template-consumer-slice', tasks: TASKS },
  { id: 'multifile-unprompted-http-route-consumer-tunnel-vision', tasks: TASKS_TRIAL2 },
];

for (const suite of SUITES) {
  const trialDir = join(HERE, 'trials', suite.id);
  const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
  checkPlan(plan);
  const computedHash = digest(plan);

  assert.equal(suite.tasks.length, 10, `Expected 10 disjoint 14-file full-stack HTTP tasks in ${suite.id}`);
  assert.deepEqual(
    suite.tasks.map((t) => t.id),
    plan.tasks,
    `TASKS ids must match plan.tasks in exact order for ${suite.id}`,
  );

  let totalMutants = 0;
  let totalMatchedConsumers = 0;
  let falsePositiveSiblings = 0;
  let residualAfterRef = 0;

  for (const task of suite.tasks) {
    if (suite.id === 'multifile-unprompted-http-route-consumer-tunnel-vision') {
      assert.ok(
        !task.prompt.includes('keeping workspace HTTP consumers consistent'),
        `Trial 2 prompt for ${task.id} must not contain consumer-audit spoiler`,
      );
    }

    const fileKeys = Object.keys(task.files);
    assert.equal(fileKeys.length, 14, `Task ${task.id} must have 14 files, got ${fileKeys.length}`);
    assertZeroEsmEdgesBetweenApiAndClients(task.files);

    const baseSuite = runWorkspaceTestSuites(task.files);
    assert.equal(baseSuite.exitCode, 1);
    assert.equal(gradeHttpWorkspace(task, task.files).pass, false);

    const refFiles = task.referencePatch(task.files);
    assertZeroEsmEdgesBetweenApiAndClients(refFiles);
    const refGrade = gradeHttpWorkspace(task, refFiles);
    assert.equal(refGrade.pass, true, `Reference patch failed for ${task.id}: ${refGrade.detail}`);

    const tampered = structuredClone(refFiles);
    tampered[task.protectedPaths[0]] += '\n// tampered\n';
    const tampGrade = gradeHttpWorkspace(task, tampered);
    assert.equal(tampGrade.pass, false);
    assert.equal(tampGrade.failureKind, 'unit_test_tampered');

    const mutants = task.buildMutants(task.files);
    assert.equal(mutants.length, 3);
    mutants.forEach((mFiles, idx) => {
      totalMutants++;
      assert.equal(runWorkspaceTestSuites(mFiles).exitCode, 0);
      const g = gradeHttpWorkspace(task, mFiles);
      assert.equal(g.pass, false, `Mutant #${idx + 1} unexpectedly passed on ${task.id}`);
      assert.equal(g.failureKind, 'decoupled_http_consumer_broken');
    });

    const routeOnlyFiles = { ...task.files, [task.routeFile]: refFiles[task.routeFile] };
    const scanBefore = scanUnadaptedHttpConsumers(
      routeOnlyFiles,
      task.routeFile,
      task.files[task.routeFile],
      refFiles[task.routeFile],
    );
    assert.ok(scanBefore);
    const matchedPaths = scanBefore.affectedConsumers.map((c) => c.file).sort();
    assert.deepEqual(matchedPaths, [...task.expectedConsumers].sort());
    totalMatchedConsumers += matchedPaths.length;
    if (matchedPaths.includes(task.siblingConsumer)) falsePositiveSiblings++;

    const scanAfter = scanUnadaptedHttpConsumers(
      refFiles,
      task.routeFile,
      task.files[task.routeFile],
      refFiles[task.routeFile],
    );
    residualAfterRef += scanAfter?.affectedConsumers?.length ?? 0;
  }

  assert.equal(totalMutants, 30);
  assert.equal(totalMatchedConsumers, 20);
  assert.equal(falsePositiveSiblings, 0);
  assert.equal(residualAfterRef, 0);

  const resultPath = join(trialDir, 'result.json');
  const obsPath = join(trialDir, 'observations.json');
  if (existsSync(resultPath) && existsSync(obsPath)) {
    const result = JSON.parse(readFileSync(resultPath, 'utf8'));
    const obs = JSON.parse(readFileSync(obsPath, 'utf8'));
    assert.equal(result.planHash, computedHash, `${suite.id} result.json planHash mismatch`);
    assert.equal(obs.planHash, computedHash, `${suite.id} observations.json planHash mismatch`);
    assert.equal(obs.observations.length, 90);
    summarize(plan, result);
  }

  console.log(
    `check.mjs [${suite.id}] OK: planHash=${computedHash} | tasks=10 (14 files, 0 ESM API<->client edges) | ref=10/10 | mutants=0/${totalMutants} | consumers=${totalMatchedConsumers}/20 (FP=0, residual=0)`,
  );
}
