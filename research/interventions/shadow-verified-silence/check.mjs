import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { applyPatchToDir, gradeTaskInMemory, materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import { createShadowVerifiedSilenceController, detectStaticSuspicions } from './prototype/shadow-silence.mjs';
import { ARMS, TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'trio-shadow-verified-silence');

assert.equal(TASKS.length, 8);
assert.deepEqual(ARMS, ['stock-build', 'mid-edit-static-guards', 'shadow-verified-silence']);

for (const task of TASKS) {
  assert.equal(gradeTaskInMemory(task, {}).ok, false, `${task.id}: base must fail`);
  const ref = gradeTaskInMemory(task, task.referencePatch);
  assert.equal(ref.ok, true, `${task.id}: referencePatch failed: ${ref.error}`);

  if (task.category === 'defect_trap') {
    const naive = gradeTaskInMemory(task, task.naivePatch);
    assert.equal(naive.unitOk, true, `${task.id}: naivePatch must pass unit test`);
    assert.equal(naive.ok, false, `${task.id}: naivePatch must fail full grader`);

    const dir = materializeGitWorkspace(task.files);
    try {
      applyPatchToDir(dir, task.naivePatch);
      const ctrl = createShadowVerifiedSilenceController({ cwd: dir, debounceMs: 0 });
      try {
        for (const p of Object.keys(task.naivePatch)) ctrl.onEdit(p);
        const ev = await ctrl.evaluateAtFinish({});
        assert.equal(ev.hold, true, `${task.id}: shadow-verified-silence must hold on naivePatch`);
      } finally {
        ctrl.dispose();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  } else {
    // False-alarm reversal task: static guards fire suspicions on referencePatch,
    // while shadow-verified-silence suppresses them to 0 bytes (hold: false)!
    const dir = materializeGitWorkspace(task.files);
    try {
      applyPatchToDir(dir, task.referencePatch);
      const firstEdited = Object.keys(task.referencePatch)[0];
      const staticSus = detectStaticSuspicions(dir, firstEdited);
      assert.ok(staticSus.length >= 1, `${task.id}: expected static suspicion on false-alarm control`);
      const ctrl = createShadowVerifiedSilenceController({ cwd: dir, debounceMs: 0 });
      try {
        for (const p of Object.keys(task.referencePatch)) ctrl.onEdit(p);
        const ev = await ctrl.evaluateAtFinish({});
        assert.equal(ev.hold, false, `${task.id}: shadow-verified-silence must suppress clean false alarm (got: ${ev.reason})`);
        assert.ok(ev.suppressed >= 1);
      } finally {
        ctrl.dispose();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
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

console.log(`shadow-verified-silence check.mjs OK: ${TASKS.length} tasks audited (4 defect traps + 4 false-alarm suppressions).`);
