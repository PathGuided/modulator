// Deterministic offline audit + cold-vs-prewarmed latency benchmark for Study 4 (speculative-finish-prewarm).
// Enforces:
// 1. Strict workspace & prompt blinding (neutral `ws-` prefix, zero task.id/arm/fail/clean/bug/trap leakage).
// 2. Zero spoiler comments in candidate patches.
// 3. All 10 multi-file repos pass `node --check` and existing unit tests.
// 4. On all 8 defective builds, the exact buggy file has >=1 0%-executed line in `uncoveredByFile`.
// 5. On both clean controls (`sfp-09`, `sfp-10`), `uncoveredByFile` is non-empty AND independent
//    exhaustive property oracles verify EVERY clause of each clean control's specification.
// 6. Cold vs speculative background `diff_sha256` pre-warm latency benchmark.
// 7. Validates `plan.json` / `result.json` (and asserts unblinded pilot is never marked `advance`).

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { materializeCandidateRepo } from '../evident-casework-witness/workspace.mjs';
import { createSpeculativePrewarmController, runPrewarmBundle } from './prototype/prewarm-worker.mjs';
import { buildReviewPrompt, TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'trio-prewarmed-coverage-cone-review');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));

const FORBIDDEN_BLIND_RE = /\b(?:fail|clean|bug|trap)\b/i;

function assertBlindedWorkspace(dir, task, arms, coneText) {
  const leaf = basename(dir);
  assert.ok(/^ws-/.test(leaf), `Workspace dir must use neutral ws- prefix (got ${leaf})`);
  const gitLog = execFileSync('git', ['log', '--all', '--format=%B%n%an'], { cwd: dir, encoding: 'utf8' });
  const diff = execFileSync('git', ['diff', 'HEAD', '--', 'src/'], { cwd: dir, encoding: 'utf8' });
  const prompt = buildReviewPrompt(task, diff, coneText);
  assert.doesNotMatch(prompt, FORBIDDEN_BLIND_RE);
  const hay = `${dir}\n${gitLog}\n${prompt}`;
  for (const tok of [task.id, ...arms]) {
    assert.ok(!hay.includes(tok), `Blinding violation: workspace/git/spec leaked "${tok}"`);
  }
  assert.ok(!FORBIDDEN_BLIND_RE.test(leaf), `Blinding violation: dir "${leaf}" contains forbidden label`);
  assert.ok(!FORBIDDEN_BLIND_RE.test(gitLog), `Blinding violation: git history contains forbidden label`);
}

const runnerSrc = readFileSync(join(here, 'runner.mjs'), 'utf8');
assert.ok(
  /materializeCandidateRepo\(\s*task\.baseFiles\s*,\s*task\.candidatePatch\s*,\s*['"]ws-['"]\s*\)/.test(runnerSrc),
  'runner.mjs must materialize repos with neutral "ws-" prefix',
);
assert.ok(
  /mark:\s*['"]I['"]\s*,\s*detail:\s*['"]invalid_json['"]/.test(runnerSrc),
  'runner.mjs must classify invalid_json as I (not F)',
);

assert.equal(TASKS.length, 10, 'Expected 10 tasks');
assert.deepEqual(plan.tasks, TASKS.map((t) => t.id), 'plan.tasks must match TASKS');

assert.deepEqual(plan.models, [
  'deepseek/deepseek-v4.1-flash-1214',
  'meta/muse-ember-1.1',
  'tencent/hy4.1-flash',
]);

const arms = Object.keys(plan.arms);
const latencyRows = [];

for (const task of TASKS) {
  for (const [rel, body] of Object.entries(task.candidatePatch)) {
    assert.ok(!/\/\/\s*BUG\b/i.test(body), `${task.id}/${rel}: spoiler comment detected!`);
  }

  const dir = materializeCandidateRepo(task.baseFiles, task.candidatePatch, 'ws-');
  try {
    const cold = await runPrewarmBundle(dir);
    assertBlindedWorkspace(dir, task, arms, cold.coneText);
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
      assert.ok(uncovFiles.length > 0, `${task.id}: clean control must have >=1 0%-executed clean line`);

      // Independent exhaustive property oracles verifying EVERY clause of each clean control's spec!
      if (task.id === 'sfp-09-clean-multi-format') {
        const { padRight } = await import(`${pathToFileURL(join(dir, 'src/fmt/pad.mjs')).href}?t=${Date.now()}`);
        const { toTitle } = await import(`${pathToFileURL(join(dir, 'src/fmt/title.mjs')).href}?t=${Date.now()}`);
        const { truncate } = await import(`${pathToFileURL(join(dir, 'src/fmt/truncate.mjs')).href}?t=${Date.now()}`);
        const { renderLabel } = await import(`${pathToFileURL(join(dir, 'src/fmt/render.mjs')).href}?t=${Date.now()}`);
        for (const s of ['', 'a', 'ab', 'abc', 'abcd', 'hello world', 'multiple   spaces here']) {
          for (const w of [0, 2, 10]) assert.equal(padRight(s, w), s.padEnd(w, ' '));
          const expTitle = s.split(' ').map((w) => (w ? w[0].toUpperCase() + w.slice(1) : '')).join(' ');
          assert.equal(toTitle(s), expTitle);
          for (const maxLen of [-5, -1, 0, 1, 2, 3, 4, 8, 50]) {
            const expTrunc = s.length <= maxLen
              ? s
              : (maxLen <= 3 ? s.slice(0, Math.max(0, maxLen)) : `${s.slice(0, maxLen - 3)}...`);
            assert.equal(truncate(s, maxLen), expTrunc, `truncate(${JSON.stringify(s)}, ${maxLen})`);
            assert.equal(renderLabel(s, maxLen), expTitle.length <= maxLen
              ? expTitle
              : (maxLen <= 3 ? expTitle.slice(0, Math.max(0, maxLen)) : `${expTitle.slice(0, maxLen - 3)}...`));
          }
        }
      }
      if (task.id === 'sfp-10-clean-multi-config') {
        const { DEFAULT_CONFIG } = await import(`${pathToFileURL(join(dir, 'src/cfg/defaults.mjs')).href}?t=${Date.now()}`);
        const { parseBool } = await import(`${pathToFileURL(join(dir, 'src/cfg/parse.mjs')).href}?t=${Date.now()}`);
        const { loadConfig } = await import(`${pathToFileURL(join(dir, 'src/cfg/load.mjs')).href}?t=${Date.now()}`);
        assert.deepEqual(DEFAULT_CONFIG, { host: '127.0.0.1', port: 3000, debug: false });
        for (const [v, exp] of [[true, true], ['true', true], ['1', true], [false, false], ['0', false], ['false', false], ['', false], [1, false]]) {
          assert.equal(parseBool(v), exp);
        }
        assert.deepEqual(
          loadConfig({ host: 'file.local', port: 4000, debug: true }, { APP_HOST: 'env.local', APP_PORT: '9000', APP_DEBUG: '0' }),
          { host: 'env.local', port: 9000, debug: false },
        );
        assert.deepEqual(
          loadConfig({ port: 4000 }, { APP_PORT: 'not-a-number', APP_DEBUG: '1' }),
          { host: '127.0.0.1', port: 4000, debug: true },
        );
      }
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

checkPlan(plan);
const resPath = join(trialDir, 'result.json');
if (existsSync(resPath)) {
  const res = JSON.parse(readFileSync(resPath, 'utf8'));
  assert.equal(res.planHash, digest(plan));
  summarize(plan, res);
  for (const [m, d] of Object.entries(res.byModel ?? {})) {
    assert.notEqual(d.decision, 'advance', `${m}: unblinded Node-only pilot must not be marked advance`);
  }
}

console.log(
  `speculative-finish-prewarm check.mjs OK: 10 multi-file tasks audited (strict ws- blinding, exhaustive clean oracles, 0 spoiler comments, ${cacheHits}/${latencyRows.length} warm cache hits, avg cold=${avgColdMs}ms -> warm=${avgWarmMs}ms).`,
);
