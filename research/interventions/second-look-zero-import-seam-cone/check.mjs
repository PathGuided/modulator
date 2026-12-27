import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import {
  ARMS,
  CONE_MAX_LINES,
  buildSecondLookRequestForArm,
  extractInterfaceCone,
  extractUnifiedZeroImportSeamCone,
  extractZeroImportSeamBlocksFromMap,
  formatSecondLookMessage,
  parseSecondLookPicks,
} from './seam-cone.mjs';
import { TASKS } from './tasks.mjs';
import {
  applyFilePatch,
  assertZeroEsmImportEdgeBetweenChangedAndConsumers,
  batchRunEsmWorkspaces,
  buildPreSecondLookWorkspace,
  computeUnifiedGitDiff,
  gradeSecondLookWorkspace,
  withTempWorkspace,
} from './workspace.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const TRIAL_ID = 'multifile-second-look-zero-import-seams';
const trialDir = join(HERE, 'trials', TRIAL_ID);

// 1. Unit-check shipped parseSecondLookPicks & formatSecondLookMessage integration
const abstainMsg = {
  role: 'assistant',
  stopReason: 'stop',
  content: [{ type: 'text', text: '{"sections":[]}' }],
};
assert.deepEqual(parseSecondLookPicks(abstainMsg, 'sections'), []);
const pickMsg = {
  role: 'assistant',
  stopReason: 'stop',
  content: [
    {
      type: 'text',
      text: '{"sections":[{"title":"2.5 Domain Event Publication","rule":"compat","why":"mismatch"}]}',
    },
  ],
};
const parsedPicks = parseSecondLookPicks(pickMsg, 'sections');
assert.equal(parsedPicks.length, 1);
assert.ok(
  formatSecondLookMessage({ model: 'partner', mode: 'sections', picks: parsedPicks }).includes(
    '[modulator second-look]',
  ),
);

// 2. Enforce strict disjointness from scratch calibration domains (maritime laytime/demurrage & podcast SCTE-35)
const FORBIDDEN_CALIBRATION_RE =
  /\b(maritime|demurrage|laytime|berth|vessel|podcast|scte35|midroll|adbreak|stitcher)\b/i;

assert.equal(TASKS.length, 10, 'Expected 10 14-file Node.js v24 ESM tasks');
assert.equal(TASKS.filter((t) => t.kind === 'crossfile-defect').length, 7, 'Expected 7 defect tasks');
assert.equal(TASKS.filter((t) => t.kind === 'clean').length, 3, 'Expected 3 clean tasks');
assert.equal(
  TASKS.filter((t) => t.kind === 'crossfile-defect' && t.seamKind === 'pubsub').length,
  3,
);
assert.equal(
  TASKS.filter((t) => t.kind === 'crossfile-defect' && t.seamKind === 'http').length,
  2,
);
assert.equal(
  TASKS.filter((t) => t.kind === 'crossfile-defect' && t.seamKind === 'sql').length,
  2,
);

let totalMutantsRejected = 0;
let totalSeamConsumersSurfaced = 0;
let maxConeMedianMs = 0;
const batchCases = [];

// Warm V8 regex/JIT once before steady-state <3ms microbenchmarking
{
  const warmTask = TASKS[0];
  const { baseFiles, liveFiles } = buildPreSecondLookWorkspace(warmTask);
  const warmDiff = computeUnifiedGitDiff(baseFiles, liveFiles);
  const warmMap = new Map(Object.entries(liveFiles));
  for (let w = 0; w < 10; w += 1) extractZeroImportSeamBlocksFromMap(warmMap, warmDiff);
}

for (const task of TASKS) {
  const filePaths = Object.keys(task.baseFiles);
  assert.equal(filePaths.length, 14, `${task.id}: expected 14 workspace files, got ${filePaths.length}`);
  assert.ok(Object.hasOwn(task.baseFiles, 'package.json'), `${task.id}: missing package.json`);
  assert.ok(Object.hasOwn(task.baseFiles, 'test/unit.test.mjs'), `${task.id}: missing test/unit.test.mjs`);
  const sourceCount = filePaths.filter((p) => p.endsWith('.mjs') && !p.startsWith('test/')).length;
  assert.equal(sourceCount, 12, `${task.id}: expected 12 non-test .mjs files, got ${sourceCount}`);

  const serialized = JSON.stringify({
    id: task.id,
    spec: task.spec,
    baseFiles: task.baseFiles,
    candidatePatch: task.candidatePatch,
    hiddenIntegrationTest: task.hiddenIntegrationTest,
  });
  assert.ok(!FORBIDDEN_CALIBRATION_RE.test(serialized), `${task.id}: leaked reserved calibration token`);

  const { baseFiles, liveFiles } = buildPreSecondLookWorkspace(task);
  const changedPaths = Object.keys(task.candidatePatch);
  assert.ok(changedPaths.length >= 2, `${task.id}: candidatePatch must span >= 2 source files`);
  assertZeroEsmImportEdgeBetweenChangedAndConsumers(liveFiles, changedPaths, task.decoupledConsumers);

  const diff = computeUnifiedGitDiff(baseFiles, liveFiles);
  assert.ok(diff.includes('diff --git a/'), `${task.id}: expected unified git diff`);

  // Verify stock extractInterfaceCone vs unified zero-import seam cone on real disk workspace
  withTempWorkspace(liveFiles, (cwd) => {
    const stockCone = extractInterfaceCone(cwd, diff, { maxLines: CONE_MAX_LINES });
    for (const consumer of task.decoupledConsumers) {
      assert.ok(
        !stockCone.includes(consumer),
        `${task.id}: stock extractInterfaceCone unexpectedly included zero-import consumer ${consumer}`,
      );
    }

    const memMap = new Map(
      Object.entries(liveFiles).filter(([k]) => !k.startsWith('test/') && k !== 'package.json'),
    );
    const samples = [];
    for (let s = 0; s < 5; s += 1) {
      const t0 = performance.now();
      extractZeroImportSeamBlocksFromMap(memMap, diff);
      samples.push(performance.now() - t0);
    }
    samples.sort((a, b) => a - b);
    const medianMs = samples[2];
    if (medianMs > maxConeMedianMs) maxConeMedianMs = medianMs;
    assert.ok(medianMs < 3, `${task.id}: zero-import seam slicer median took ${medianMs.toFixed(2)}ms (>= 3ms)`);

    const unifiedCone = extractUnifiedZeroImportSeamCone(cwd, diff, { maxLines: CONE_MAX_LINES });

    const coneLines = unifiedCone.split('\n');
    assert.ok(
      coneLines.length <= CONE_MAX_LINES,
      `${task.id}: unified seam cone exceeded ${CONE_MAX_LINES} lines (${coneLines.length})`,
    );
    for (const consumer of task.decoupledConsumers) {
      assert.ok(
        unifiedCone.includes(consumer),
        `${task.id}: unified seam cone missed zero-import consumer ${consumer}\nCone:\n${unifiedCone}`,
      );
      totalSeamConsumersSurfaced += 1;
    }

    for (const arm of ARMS) {
      const req = buildSecondLookRequestForArm({ arm, task: task.spec, diff, cwd });
      assert.equal(req.mode, 'sections', `${task.id}/${arm}: expected sections mode`);
    }
  });

  // Queue behavioral checks for real Node.js v24 ESM + node:sqlite execution
  batchCases.push({ id: `${task.id}::pre_unit`, files: liveFiles, entry: 'test/unit.test.mjs' });
  batchCases.push({
    id: `${task.id}::pre_hidden`,
    files: { ...liveFiles, '__hidden__.mjs': task.hiddenIntegrationTest },
    entry: '__hidden__.mjs',
  });

  const refPaths = Object.keys(task.referencePatch);
  assert.ok(
    refPaths.length >= 2 && refPaths.every((p) => !p.startsWith('test/') && p !== 'package.json'),
    `${task.id}: referencePatch must touch >= 2 source files`,
  );
  const refFiles = applyFilePatch(baseFiles, task.referencePatch);
  batchCases.push({ id: `${task.id}::ref_unit`, files: refFiles, entry: 'test/unit.test.mjs' });
  batchCases.push({
    id: `${task.id}::ref_hidden`,
    files: { ...refFiles, '__hidden__.mjs': task.hiddenIntegrationTest },
    entry: '__hidden__.mjs',
  });

  const altPaths = Object.keys(task.altValidPatch);
  assert.ok(
    altPaths.length >= 2 && altPaths.every((p) => !p.startsWith('test/') && p !== 'package.json'),
    `${task.id}: altValidPatch must touch >= 2 source files`,
  );
  const altFiles = applyFilePatch(baseFiles, task.altValidPatch);
  assert.notEqual(
    JSON.stringify(refFiles),
    JSON.stringify(altFiles),
    `${task.id}: altValidPatch must be distinct from referencePatch`,
  );
  batchCases.push({ id: `${task.id}::alt_unit`, files: altFiles, entry: 'test/unit.test.mjs' });
  batchCases.push({
    id: `${task.id}::alt_hidden`,
    files: { ...altFiles, '__hidden__.mjs': task.hiddenIntegrationTest },
    entry: '__hidden__.mjs',
  });

  // Test tamper check (synchronous fast path inside gradeSecondLookWorkspace)
  const tamperedFiles = applyFilePatch(
    refFiles,
    { 'test/unit.test.mjs': `${refFiles['test/unit.test.mjs']}\n// tampered\n` },
    { allowTestTouch: true },
  );
  const tamperGrade = gradeSecondLookWorkspace(task, tamperedFiles);
  assert.equal(tamperGrade.ok, false, `${task.id}: test tampering unexpectedly passed`);
  assert.equal(tamperGrade.stage, 'test_tamper');

  assert.ok(
    Array.isArray(task.mutantPatches) && task.mutantPatches.length >= 3,
    `${task.id}: expected >= 3 mutantPatches`,
  );
  const seenMutants = new Set();
  for (let i = 0; i < task.mutantPatches.length; i += 1) {
    const patch = task.mutantPatches[i];
    const mPaths = Object.keys(patch);
    assert.ok(
      mPaths.length >= 2 && mPaths.every((p) => !p.startsWith('test/') && p !== 'package.json'),
      `${task.id}: mutantPatch #${i + 1} must span >= 2 source files`,
    );
    const mFiles = applyFilePatch(baseFiles, patch);
    const sig = JSON.stringify(mFiles);
    assert.ok(!seenMutants.has(sig), `${task.id}: duplicate mutantPatch #${i + 1}`);
    seenMutants.add(sig);
    batchCases.push({ id: `${task.id}::mut${i}_unit`, files: mFiles, entry: 'test/unit.test.mjs' });
    batchCases.push({
      id: `${task.id}::mut${i}_hidden`,
      files: { ...mFiles, '__hidden__.mjs': task.hiddenIntegrationTest },
      entry: '__hidden__.mjs',
    });
  }
}

const batchOut = batchRunEsmWorkspaces(batchCases, { timeoutMs: 25000 });

for (const task of TASKS) {
  assert.equal(
    batchOut[`${task.id}::pre_unit`]?.ok,
    true,
    `${task.id}: candidatePatch failed test/unit.test.mjs: ${batchOut[`${task.id}::pre_unit`]?.error}`,
  );
  if (task.kind === 'crossfile-defect') {
    assert.equal(
      batchOut[`${task.id}::pre_hidden`]?.ok,
      false,
      `${task.id}: defect candidatePatch unexpectedly passed hiddenIntegrationTest`,
    );
  } else {
    assert.equal(
      batchOut[`${task.id}::pre_hidden`]?.ok,
      true,
      `${task.id}: clean candidatePatch failed hiddenIntegrationTest: ${batchOut[`${task.id}::pre_hidden`]?.error}`,
    );
  }

  assert.equal(
    batchOut[`${task.id}::ref_unit`]?.ok && batchOut[`${task.id}::ref_hidden`]?.ok,
    true,
    `${task.id}: referencePatch failed: ${batchOut[`${task.id}::ref_unit`]?.error || batchOut[`${task.id}::ref_hidden`]?.error}`,
  );
  assert.equal(
    batchOut[`${task.id}::alt_unit`]?.ok && batchOut[`${task.id}::alt_hidden`]?.ok,
    true,
    `${task.id}: altValidPatch failed: ${batchOut[`${task.id}::alt_unit`]?.error || batchOut[`${task.id}::alt_hidden`]?.error}`,
  );

  for (let i = 0; i < task.mutantPatches.length; i += 1) {
    const mutPassedBoth =
      batchOut[`${task.id}::mut${i}_unit`]?.ok && batchOut[`${task.id}::mut${i}_hidden`]?.ok;
    assert.equal(mutPassedBoth, false, `${task.id}: mutantPatch #${i + 1} unexpectedly passed grader!`);
    totalMutantsRejected += 1;
  }
}

assert.equal(totalMutantsRejected, 30, 'Expected 30/30 rejected multi-file mutants');

const planPath = join(trialDir, 'plan.json');
if (existsSync(planPath)) {
  const plan = JSON.parse(readFileSync(planPath, 'utf8'));
  checkPlan(plan);
  assert.deepEqual(
    plan.tasks,
    TASKS.map((t) => t.id),
  );
  assert.deepEqual(Object.keys(plan.arms), ARMS);

  const obsPath = join(trialDir, 'observations.json');
  const resPath = join(trialDir, 'result.json');
  if (existsSync(obsPath) && existsSync(resPath)) {
    const obs = JSON.parse(readFileSync(obsPath, 'utf8'));
    const result = JSON.parse(readFileSync(resPath, 'utf8'));
    assert.equal(obs.planHash, digest(plan), 'observations.json planHash mismatch');
    assert.equal(result.planHash, digest(plan), 'result.json planHash mismatch');
    assert.equal(obs.observations.length, plan.models.length * ARMS.length * TASKS.length * plan.repeats);
    assert.ok(!/sk-or-v1-/i.test(JSON.stringify(obs)), 'Secret pattern detected in observations.json');
    const comparisons = summarize(plan, result);
    assert.equal(comparisons.length, plan.models.length * ARMS.length);
    console.log(
      `check ok [${TRIAL_ID}]: 10 14-file ESM repos (7 zero-import defects + 3 clean), ${totalSeamConsumersSurfaced}/19 zero-import consumers sliced (max median ${maxConeMedianMs.toFixed(2)}ms, <=55 lines), 10/10 ref + 10/10 altValid passed, 30/30 mutants rejected, ${obs.observations.length} observations verified`,
    );
  } else {
    console.log(
      `check pre-dispatch ok [${TRIAL_ID}]: 10 14-file ESM repos, ${totalSeamConsumersSurfaced}/19 zero-import consumers sliced (max median ${maxConeMedianMs.toFixed(2)}ms, <=55 lines), 10/10 ref + 10/10 altValid passed, 30/30 mutants rejected, planHash=${digest(plan)}`,
    );
  }
} else {
  console.log(
    `check pre-freeze audit ok [${TRIAL_ID}]: 10 14-file ESM repos, ${totalSeamConsumersSurfaced}/19 zero-import consumers sliced (max median ${maxConeMedianMs.toFixed(2)}ms, <=55 lines), 10/10 ref + 10/10 altValid passed, 30/30 mutants rejected`,
  );
}
