import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gradeWorkspace, initGitRepo, materializeRepo } from './evaluator.mjs';
import { buildDiffAndInventoryMirror, buildWorkbenchManifest } from './interventions.mjs';
import { ALL_TASKS } from './tasks.mjs';

async function main() {
  assert.equal(ALL_TASKS.length, 20, `expected 20 tasks, got ${ALL_TASKS.length}`);
  const ids = new Set(ALL_TASKS.map((t) => t.id));
  assert.equal(ids.size, 20, 'duplicate task ids');

  for (const task of ALL_TASKS) {
    const root = mkdtempSync(join(tmpdir(), `opus-check-${task.id}-`));
    try {
      materializeRepo(task, root);
      await initGitRepo(root);
      const res = await gradeWorkspace(task, root);
      assert.equal(res.workspaceTestsOk, true, `Baseline tests FAILED for ${task.id}: ${res.detail}`);
      assert.equal(res.oracleOk, false, `Baseline unexpectedly PASSED oracle for ${task.id}`);
      const mirror = buildDiffAndInventoryMirror(root);
      assert.equal(typeof mirror, 'string');
      console.log(`  OK baseline ${task.id.padEnd(32)} (${task.family}) — baseline tests pass, hidden oracle fails as expected`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }

  const emptyManifest = buildWorkbenchManifest('/nonexistent-workbench-dir');
  assert.equal(emptyManifest.files.length, 0);
  console.log(`\nAll ${ALL_TASKS.length}/20 tasks verified offline!`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
