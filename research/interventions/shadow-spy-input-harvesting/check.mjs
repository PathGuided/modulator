import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { applyPatchToDir, gradeTaskInMemory, materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import { formatShadowSpyHoldMessage, runShadowSpyHarvestAndFuzz } from './prototype/spy-harvester.mjs';
import { ARMS, TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'trio-shadow-spy-harvest');

assert.equal(TASKS.length, 8);
assert.deepEqual(ARMS, ['stock-build', 'prose-invariant-checklist', 'shadow-spy-harvest-fuzz']);

for (const task of TASKS) {
  assert.equal(gradeTaskInMemory(task, {}).ok, false, `${task.id}: base must fail`);
  const ref = gradeTaskInMemory(task, task.referencePatch);
  assert.equal(ref.ok, true, `${task.id}: referencePatch failed: ${ref.error}`);

  // Verify referencePatch produces 0 false alarms under the shadow spy harvester!
  const refDir = materializeGitWorkspace(task.files);
  try {
    applyPatchToDir(refDir, task.referencePatch);
    const spyRef = await runShadowSpyHarvestAndFuzz({
      cwd: refDir,
      editedFiles: Object.keys(task.referencePatch),
      testFiles: [task.unitTestFile],
    });
    assert.equal(spyRef.violations.length, 0, `${task.id}: false alarm on referencePatch: ${JSON.stringify(spyRef.violations)}`);
    assert.ok(spyRef.harvestedTargets >= 1, `${task.id}: expected >=1 harvested export`);
  } finally {
    rmSync(refDir, { recursive: true, force: true });
  }

  // For invariant-bug tasks, verify naivePatch passes unit tests while failing hidden checks,
  // AND our $0-LLM Shadow Spy Harvester catches >=1 concrete reproduced violation!
  if (task.category !== 'clean_control') {
    const naive = gradeTaskInMemory(task, task.naivePatch);
    assert.equal(naive.unitOk, true, `${task.id}: naivePatch must pass unit test`);
    assert.equal(naive.ok, false, `${task.id}: naivePatch must fail hidden check`);

    const naiveDir = materializeGitWorkspace(task.files);
    try {
      applyPatchToDir(naiveDir, task.naivePatch);
      const spyNaive = await runShadowSpyHarvestAndFuzz({
        cwd: naiveDir,
        editedFiles: Object.keys(task.naivePatch),
        testFiles: [task.unitTestFile],
      });
      assert.ok(spyNaive.violations.length >= 1, `${task.id}: Shadow Spy failed to catch naivePatch invariant bug (${JSON.stringify(spyNaive)})`);
      assert.ok(formatShadowSpyHoldMessage(spyNaive));
    } finally {
      rmSync(naiveDir, { recursive: true, force: true });
    }
  }

  for (let i = 0; i < task.mutants.length; i += 1) {
    assert.equal(gradeTaskInMemory(task, task.mutants[i]).ok, false, `${task.id}: mutant #${i + 1} passed`);
  }
}

const planPath = join(trialDir, 'plan.json');
if (existsSync(planPath)) {
  const plan = JSON.parse(readFileSync(planPath, 'utf8'));
  checkPlan(plan);
  const resPath = join(trialDir, 'result.json');
  if (existsSync(resPath)) {
    const res = JSON.parse(readFileSync(resPath, 'utf8'));
    assert.equal(res.planHash, digest(plan));
    summarize(plan, res);
  }
}

console.log(`shadow-spy-input-harvesting check.mjs OK: 8 tasks audited (6/6 naive bugs caught by $0 spy, 8/8 clean reference patches 0 FP).`);
