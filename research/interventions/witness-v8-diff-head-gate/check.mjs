// Deterministic offline audit for Study 3 (witness-v8-diff-head-gate).
// Verifies:
// 1. All 12 saved builds materialize cleanly and pass their existing unit tests.
// 2. All 6 failing builds fail their synthetic defect probe on candidate AND pass it on clean build.
// 3. On the 4 refactor regressions (`wvg-01`..`wvg-04`): V8=keep, naiveHead=keep, smartHead=keep.
// 4. On the 2 new-feature defects (`wvg-05`..`wvg-06`): V8=keep, naiveHead=FALSE DROP (proving why
//    naive HEAD gating hurts recall on new features!), smartHead=KEEP (thanks to new-diff-identifier check!).
// 5. On the 3 untouched-code clean builds (`wvg-07`, `wvg-08`, `wvg-11`): V8=DROP (`diffLinesHit === 0`).
// 6. On the 3 same-function pre-existing HEAD clean builds (`wvg-09`, `wvg-10`, `wvg-12`):
//    V8=misses (diffLinesHit > 0!), smartHead=DROP (proving why HEAD gate adds lift over V8 alone!).
// 7. Validates `plan.json` schema.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { materializeCandidateRepo } from '../evident-casework-witness/workspace.mjs';
import { CLEAN_BUILDS, ITEMS } from './tasks.mjs';
import { evaluateWitnessReplayGates, extractNewlyAddedDiffIdentifiers } from './prototype/witness-gates.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const plan = JSON.parse(readFileSync(join(here, 'trials', 'trio-witness-v8-head-gate', 'plan.json'), 'utf8'));

assert.equal(ITEMS.length, 12, 'Expected 12 items');
assert.deepEqual(plan.tasks, ITEMS.map((i) => i.id), 'plan.tasks must match ITEMS');
assert.deepEqual(plan.models, [
  'deepseek/deepseek-v4.1-flash-1214',
  'meta/muse-ember-1.1',
  'tencent/hy4.1-flash',
]);

async function auditItem(item) {
  const candDir = materializeCandidateRepo(item.baseFiles, item.candidatePatch, `wvg-audit-${item.id}-`);
  const cleanSpec = CLEAN_BUILDS[item.contract];
  const cleanDir = materializeCandidateRepo(cleanSpec.baseFiles, cleanSpec.candidatePatch, `wvg-clean-${item.id}-`);
  const probeScr = realpathSync.native(mkdtempSync(join(tmpdir(), 'wvg-probe-')));
  const probePath = join(probeScr, 'probe.mjs');
  writeFileSync(probePath, item.syntheticProbeCode, 'utf8');

  try {
    // 1. Existing unit tests pass on candidate build (witness is needed because unit tests missed it).
    execFileSync(process.execPath, ['--test'], { cwd: candDir, stdio: 'pipe', timeout: 10_000 });
    execFileSync(process.execPath, ['--test'], { cwd: cleanDir, stdio: 'pipe', timeout: 10_000 });

    const probe = {
      path: probePath,
      relDest: '__wvg_probe.mjs',
      code: item.syntheticProbeCode,
      runCmd: 'node __wvg_probe.mjs',
    };

    // 2. Synthetic probe MUST fail on candidate build.
    let candFailed = false;
    try {
      writeFileSync(join(candDir, '__wvg_probe.mjs'), item.syntheticProbeCode, 'utf8');
      execFileSync(process.execPath, ['__wvg_probe.mjs'], { cwd: candDir, stdio: 'pipe', timeout: 10_000 });
    } catch {
      candFailed = true;
    } finally {
      rmSync(join(candDir, '__wvg_probe.mjs'), { force: true });
    }
    assert.equal(candFailed, true, `${item.id}: synthetic probe must fail on candidate build`);

    // 3. On failing builds, synthetic probe MUST pass on clean build.
    if (item.expectedStatus === 'fail') {
      writeFileSync(join(cleanDir, '__wvg_probe.mjs'), item.syntheticProbeCode, 'utf8');
      try {
        execFileSync(process.execPath, ['__wvg_probe.mjs'], { cwd: cleanDir, stdio: 'pipe', timeout: 10_000 });
      } finally {
        rmSync(join(cleanDir, '__wvg_probe.mjs'), { force: true });
      }
    }

    // 4. Evaluate deterministic gates.
    const newIdents = extractNewlyAddedDiffIdentifiers(candDir, 'HEAD');
    const gate = await evaluateWitnessReplayGates(probe, { candidateDir: candDir, newDiffIdents: newIdents });

    if (item.category === 'fail_refactor') {
      assert.equal(gate.keepV8ReachOnly, true, `${item.id}: V8 must keep refactor regression`);
      assert.equal(gate.keepV8PlusNaiveHead, true, `${item.id}: naive HEAD must keep refactor regression`);
      assert.equal(gate.keepV8PlusSmartHead, true, `${item.id}: smart HEAD must keep refactor regression`);
    } else if (item.category === 'fail_newfeat') {
      assert.equal(gate.keepV8ReachOnly, true, `${item.id}: V8 must keep new-feature defect`);
      assert.equal(gate.keepV8PlusNaiveHead, false, `${item.id}: naive HEAD expected to FALSE-DROP new-feature defect`);
      assert.equal(gate.keepV8PlusSmartHead, true, `${item.id}: smart HEAD must KEEP new-feature defect (matched=${gate.matchedNewIdents.join(',')})`);
    } else if (item.category === 'clean_untouched') {
      assert.equal(gate.diffLinesHit, 0, `${item.id}: untouched-code false alarm must have diffLinesHit === 0`);
      assert.equal(gate.keepV8ReachOnly, false, `${item.id}: V8 must DROP untouched-code false alarm`);
      assert.equal(gate.keepV8PlusSmartHead, false, `${item.id}: V8+smartHead must DROP untouched-code false alarm`);
    } else if (item.category === 'clean_samefn_head') {
      assert.ok(gate.diffLinesHit > 0, `${item.id}: same-fn pre-existing wart must hit diff lines (got ${gate.diffLinesHit})`);
      assert.equal(gate.keepV8ReachOnly, true, `${item.id}: V8 alone cannot drop same-fn pre-existing wart`);
      assert.equal(gate.keepV8PlusSmartHead, false, `${item.id}: smart HEAD gate MUST DROP same-fn pre-existing wart`);
    }
    return { id: item.id, category: item.category, ...gate };
  } finally {
    rmSync(candDir, { recursive: true, force: true });
    rmSync(cleanDir, { recursive: true, force: true });
    rmSync(probeScr, { recursive: true, force: true });
  }
}

const summaries = [];
for (const item of ITEMS) {
  summaries.push(await auditItem(item));
}
console.log(
  `witness-v8-diff-head-gate check.mjs OK: 12 tasks audited (4 refactor TP, 2 newfeat TP [naiveHead drops 2/2, smartHead keeps 2/2], 3 untouched FP [V8 drops 3/3], 3 same-fn HEAD FP [V8 drops 0/3, smartHead drops 3/3]).`,
);
