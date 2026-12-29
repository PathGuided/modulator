import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gradeWorkspace, initGitRepo, materializeRepo } from './evaluator.mjs';
import { buildDiffAndInventoryMirror, buildWorkbenchManifest } from './interventions.mjs';
import { ALL_TASKS, readTrialJson } from './tasks.mjs';
import { ALL_TRIAL_IDS, analyzeTrial } from './analyze.mjs';
import { turnLimit } from './runner.mjs';

async function main() {
  assert.equal(ALL_TASKS.length, 29, `expected 29 tasks, got ${ALL_TASKS.length}`);
  const ids = new Set(ALL_TASKS.map((t) => t.id));
  assert.equal(ids.size, 29, 'duplicate task ids');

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

  const repo = mkdtempSync(join(tmpdir(), 'opus-check-symbols-'));
  try {
    materializeRepo({ files: { 'parser.mjs': '', 'lib.rs': '', 'parser.go': '', 'parser.py': '' } }, repo);
    await initGitRepo(repo);
    materializeRepo({ files: {
      'parser.mjs': 'export async function readInput() {}',
      'lib.rs': 'pub fn scan() {}',
      'parser.go': 'func (p Parser) Parse() {}',
      'parser.py': 'def tokenize(): pass',
    } }, repo);
    const mirror = buildDiffAndInventoryMirror(repo);
    for (const name of ['readInput', 'scan', 'Parse', 'tokenize']) {
      assert.ok(mirror.includes(name), `missing declaration: ${name}`);
    }
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }

  for (const id of ALL_TRIAL_IDS) {
    const plan = readTrialJson('plan', id);
    const limit = Number(plan.settings.match(/<=(\d+) multi-turn/)[1]);
    for (const arm of Object.keys(plan.arms)) assert.equal(turnLimit(arm), limit, arm);
    const result = analyzeTrial(id);
    assert.deepEqual(result, readTrialJson('result', id), id);
  }

  // Seven passing final trees in this replication reached the cap without finishing.
  const replication = readTrialJson('result', 'ember-compaction-workbench-replication');
  const treatment = replication.byModel['meta/muse-ember-1.1']['workbench-compaction-and-falsifier'];
  assert.equal(treatment.passes, 18);
  assert.equal(treatment.unfinishedCount, 9);
  assert.equal(treatment.finishedPasses, 11);
  assert.equal(treatment.episodesEditedAfterWorkbenchFailure, 10);

  // The capped patch run passed workspace tests but failed its hidden oracle.
  const polyglot = readTrialJson('result', 'polyglot-workbench-compaction');
  const bridge = polyglot.byModel['deepseek/deepseek-flash']['workbench-compaction-bridge'];
  assert.equal(bridge.workspaceTestsOkCount, 9);
  assert.equal(bridge.hiddenOracleFailedCount, 1);

  const hy = readTrialJson('result', 'hy41-flash-compaction-workbench').byModel['tencent/hy4.1-flash'];
  assert.equal(hy['stock-compacted'].passes, 3);
  assert.equal(hy['workbench-compaction-bridge'].passes, 5);
  assert.equal(hy['workbench-compaction-and-falsifier'].passes, 8);
  assert.equal(hy['stock-compacted'].hiddenOracleFailedCount, 5);
  assert.equal(hy['workbench-compaction-bridge'].hiddenOracleFailedCount, 5);
  assert.equal(hy['workbench-compaction-and-falsifier'].hiddenOracleFailedCount, 2);
  assert.equal(hy.decision, 'advance');

  const emptyManifest = buildWorkbenchManifest('/nonexistent-workbench-dir');
  assert.equal(emptyManifest.files.length, 0);
  console.log(`\nAll ${ALL_TASKS.length}/29 tasks and ${ALL_TRIAL_IDS.length} trials verified offline!`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
