import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import {
  buildWorkspaceProgramGraph,
  captureChangedLinesFromGit,
  intersectWithTrajectory,
  runShadowAffectedTests,
} from '../../../src/adapters/pi/background-facts.mjs';
import { ARMS, TASKS } from './tasks.mjs';
import { applyPatchToDir, gradeTaskDir, gradeTaskInMemory, materializeGitWorkspace } from './workspace.mjs';
import { rmSync } from 'node:fs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'multifile-shadow-trajectory-facts');

assert.equal(TASKS.length, 8, 'Expected 8 multi-file Bet 1 tasks');
assert.deepEqual(ARMS, ['stock-build', 'cold-static-dump', 'background-trajectory-facts']);

for (const task of TASKS) {
  // 1. Initial checkout must fail grader
  assert.equal(gradeTaskInMemory(task, {}).ok, false, `${task.id}: base checkout must fail`);

  // 2. Reference patch must pass 100%
  const refGrade = gradeTaskInMemory(task, task.referencePatch);
  assert.equal(refGrade.ok, true, `${task.id}: referencePatch failed: ${refGrade.error}`);

  // 3. For non-control tasks, naivePatch passes unit test while failing downstream/boundary grader,
  //    AND our Bet 1 background facts engine detects an unread caller, unrun test, shadow failure, or uncovered line!
  if (task.category !== 'clean_control') {
    const naiveGrade = gradeTaskInMemory(task, task.naivePatch);
    assert.equal(naiveGrade.unitOk, true, `${task.id}: naivePatch must pass primary unit test (${naiveGrade.error})`);
    assert.equal(naiveGrade.ok, false, `${task.id}: naivePatch must fail full grader`);

    const dir = materializeGitWorkspace(task.files);
    try {
      applyPatchToDir(dir, task.naivePatch);
      const edited = Object.keys(task.naivePatch);
      const g = buildWorkspaceProgramGraph(dir);
      const traj = intersectWithTrajectory(g, {
        editedFiles: edited,
        readDirectory: new Map(),
        verifiedTestFiles: new Set([task.unitTestFile]),
      });
      const changedLines = captureChangedLinesFromGit(dir);
      const shadow = await runShadowAffectedTests({
        cwd: dir,
        affectedTests: traj.affectedTests,
        changedLinesByFile: changedLines,
      });
      const detected =
        traj.unreadCallers.length > 0 ||
        traj.unrunAffectedTests.length > 0 ||
        shadow.status === 'failed' ||
        shadow.unexecutedDiffLines.length > 0;
      assert.ok(detected, `${task.id}: Bet 1 engine failed to detect signal on naivePatch`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // 4. Mutant audit: >= 2 distinct mutants per task must fail 0%
  assert.ok(task.mutants.length >= 2, `${task.id}: expected >=2 mutants`);
  for (let i = 0; i < task.mutants.length; i += 1) {
    const mg = gradeTaskInMemory(task, task.mutants[i]);
    assert.equal(mg.ok, false, `${task.id}: mutant #${i + 1} unexpectedly passed`);
  }
}

// Validate all frozen plan.json and result.json files under trials/
for (const sub of ['multifile-shadow-trajectory-facts', 'workhorse-trio-refined-shadow-facts']) {
  const dir = join(here, 'trials', sub);
  const planPath = join(dir, 'plan.json');
  if (existsSync(planPath)) {
    const plan = JSON.parse(readFileSync(planPath, 'utf8'));
    checkPlan(plan);
    const resPath = join(dir, 'result.json');
    if (existsSync(resPath)) {
      const res = JSON.parse(readFileSync(resPath, 'utf8'));
      assert.equal(res.planHash, digest(plan));
      summarize(plan, res);
    }
  }
}

console.log(`check.mjs OK: ${TASKS.length} tasks verified, all reference patches pass, all mutants fail.`);
