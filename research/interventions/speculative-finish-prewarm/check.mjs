// Deterministic offline audit + cold-vs-prewarmed latency benchmark for Study 4 (speculative-finish-prewarm).
// Verifies:
// 1. All 10 multi-file repos materialize cleanly, pass `node --check`, and pass existing unit tests.
// 2. On all 8 defective builds, the exact buggy file has >= 1 0%-executed changed line inside `uncoveredByFile`.
// 3. On both clean controls (`sfp-09`, `sfp-10`), `uncoveredByFile` is ALSO non-empty (so clean controls
//    genuinely test false-alarm resistance when the 0%-coverage cone highlights untested clean branches).
// 4. Cold vs speculative background `diff_sha256` pre-warm latency benchmark: simulates an edit followed
//    by a realistic LLM think window, proving 100% cache hit rate and ~0ms finish/review wait vs cold.
// 5. Validates `plan.json` and ensures zero `BUG:` spoiler comments leaked into any candidate source!

import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { materializeCandidateRepo } from '../evident-casework-witness/workspace.mjs';
import { createSpeculativePrewarmController, runPrewarmBundle } from './prototype/prewarm-worker.mjs';
import { TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const plan = JSON.parse(readFileSync(join(here, 'trials', 'trio-prewarmed-coverage-cone-review', 'plan.json'), 'utf8'));

assert.equal(TASKS.length, 10, 'Expected 10 tasks');
assert.deepEqual(plan.tasks, TASKS.map((t) => t.id), 'plan.tasks must match TASKS');
assert.deepEqual(plan.models, [
  'deepseek/deepseek-v4.1-flash-1214',
  'meta/muse-ember-1.1',
  'tencent/hy4.1-flash',
]);

const latencyRows = [];

for (const task of TASKS) {
  for (const [rel, body] of Object.entries(task.candidatePatch)) {
    assert.ok(!/\/\/\s*BUG\b/i.test(body), `${task.id}/${rel}: spoiler comment detected!`);
  }

  const dir = materializeCandidateRepo(task.baseFiles, task.candidatePatch, `sfp-audit-${task.id}-`);
  try {
    // Cold run
    const cold = await runPrewarmBundle(dir);
    assert.equal(cold.syntaxOk, true, `${task.id}: syntax must pass`);
    assert.equal(cold.testsOk, true, `${task.id}: existing unit tests must pass`);

    if (task.expectedVerdict === 'needs_fix') {
      const uncov = cold.coverage.uncoveredByFile[task.expectedBugFile] ?? [];
      assert.ok(
        uncov.length > 0,
        `${task.id}: buggy file ${task.expectedBugFile} must have >=1 0%-executed line in cone`,
      );
    } else {
      const uncovFiles = Object.keys(cold.coverage.uncoveredByFile);
      assert.ok(
        uncovFiles.length > 0,
        `${task.id}: clean control must ALSO have >=1 0%-executed clean line to test FP resistance`,
      );
    }

    if (task === TASKS[0]) {
      const idle = createSpeculativePrewarmController({ cwd: dir });
      try {
        const first = await idle.awaitOrComputeForReview();
        assert.equal(first.cacheHit, false, 'A first request without an edit must be cold');
        assert.equal((await idle.awaitOrComputeForReview()).cacheHit, true);
      } finally {
        idle.dispose();
      }
    }

    // Speculative background pre-warm benchmark (simulate 600ms LLM think window after edit)
    const ctrl = createSpeculativePrewarmController({ cwd: dir, debounceMs: 10 });
    try {
      ctrl.onEdit();
      await new Promise((r) => setTimeout(r, 600));
      const warm = await ctrl.awaitOrComputeForReview();
      assert.equal(warm.cacheHit, true, `${task.id}: expected warm diff_sha256 cache hit`);
      latencyRows.push({
        id: task.id,
        coldMs: cold.timings.totalMs,
        syntaxMs: cold.timings.syntaxMs,
        testsMs: cold.timings.testsMs,
        v8Ms: cold.timings.v8Ms,
        warmWaitMs: warm.waitMs,
        cacheHit: warm.cacheHit,
        coveragePct: cold.coverage.coveragePct,
        uncoveredFiles: Object.keys(cold.coverage.uncoveredByFile),
      });
    } finally {
      ctrl.dispose();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const avgColdMs = Math.round(latencyRows.reduce((s, r) => s + r.coldMs, 0) / latencyRows.length);
const avgWarmMs = Math.round(latencyRows.reduce((s, r) => s + r.warmWaitMs, 0) / latencyRows.length);
const cacheHits = latencyRows.filter((r) => r.cacheHit).length;

// Keep the original timing sample intact when repeating the offline audit.
console.log(
  `speculative-finish-prewarm check.mjs OK: 10 multi-file tasks audited (8 defective + 2 clean controls, 0 spoiler comments, ${cacheHits}/${latencyRows.length} warm cache hits, avg cold=${avgColdMs}ms -> warm=${avgWarmMs}ms).`,
);
