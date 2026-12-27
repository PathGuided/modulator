import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import {
  ARMS,
  buildPostEditToctouHookNote,
  detectAsyncToctouInterleaving,
} from './gray-toctou-guard.mjs';
import { TASKS } from './tasks.mjs';
import {
  applyFilePatch,
  batchRunEsmWorkspaces,
  gradeToctouWorkspace,
} from './workspace.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const TRIAL_ID = 'multifile-async-toctou-lost-update-slice';
const trialDir = join(HERE, 'trials', TRIAL_ID);

// Enforce strict disjointness from scratch calibration domains (airline frequent-flyer mile pool & auction escrow bid hold)
const FORBIDDEN_CALIBRATION_RE =
  /\b(airline|frequentflyer|milepool|cabinupgrade|auction|outbid|hammerprice|bidder)\b/i;

assert.equal(TASKS.length, 10, 'Expected 10 14-file Node.js v24 ESM async TOCTOU tasks');

// Warm V8 JIT once before steady-state <2ms microbenchmarking
{
  const warmFiles = applyFilePatch(TASKS[0].baseFiles, TASKS[0].toctouMutantPatch);
  for (let w = 0; w < 10; w += 1) {
    detectAsyncToctouInterleaving(
      warmFiles,
      TASKS[0].targetServiceFile,
      warmFiles[TASKS[0].targetServiceFile],
    );
  }
}

let totalMutantsRejected = 0;
let toctouRecallHits = 0;
let refFalsePositives = 0;
let altFalsePositives = 0;
let maxGuardMedianMs = 0;
const batchCases = [];

for (const task of TASKS) {
  const paths = Object.keys(task.baseFiles);
  assert.equal(paths.length, 14, `${task.id}: expected 14 workspace files, got ${paths.length}`);
  assert.ok(Object.hasOwn(task.baseFiles, 'package.json'), `${task.id}: missing package.json`);
  assert.ok(Object.hasOwn(task.baseFiles, 'test/unit.test.mjs'), `${task.id}: missing test/unit.test.mjs`);
  assert.ok(
    Object.hasOwn(task.baseFiles, 'src/infra/key-mutex.mjs'),
    `${task.id}: missing src/infra/key-mutex.mjs`,
  );
  const srcCount = paths.filter((p) => p.startsWith('src/') && p.endsWith('.mjs')).length;
  assert.equal(srcCount, 12, `${task.id}: expected 12 src/*.mjs files, got ${srcCount}`);

  const serialized = JSON.stringify({
    id: task.id,
    prompt: task.prompt,
    baseFiles: task.baseFiles,
    hiddenConcurrencyTest: task.hiddenConcurrencyTest,
  });
  assert.ok(!FORBIDDEN_CALIBRATION_RE.test(serialized), `${task.id}: leaked reserved calibration token`);

  // Ensure ticket prompt contains no concurrency/race/mutex/CAS spoilers
  assert.ok(
    !/\b(Promise\.all|race condition|TOCTOU|withKeyLock|mutex|compareAndSwap)\b/i.test(task.prompt),
    `${task.id}: prompt must not leak concurrency mechanism spoiler`,
  );

  // 1. Initial baseFiles must fail sequential unit tests
  batchCases.push({ id: `${task.id}::base_unit`, files: task.baseFiles, entry: 'test/unit.test.mjs' });

  // 2. Unlocked Read -> await -> Stale-Write mutant MUST pass sequential unit tests 100%,
  //    FAIL concurrent Promise.all invariant test 0%, and trigger Gray TOCTOU slicer in <2ms!
  const toctouFiles = applyFilePatch(task.baseFiles, task.toctouMutantPatch);
  batchCases.push({ id: `${task.id}::toctou_unit`, files: toctouFiles, entry: 'test/unit.test.mjs' });
  batchCases.push({
    id: `${task.id}::toctou_conc`,
    files: { ...toctouFiles, '__conc__.mjs': task.hiddenConcurrencyTest },
    entry: '__conc__.mjs',
  });

  const samples = [];
  let findings = [];
  for (let s = 0; s < 5; s += 1) {
    const t0 = performance.now();
    findings = detectAsyncToctouInterleaving(
      toctouFiles,
      task.targetServiceFile,
      toctouFiles[task.targetServiceFile],
    );
    samples.push(performance.now() - t0);
  }
  samples.sort((a, b) => a - b);
  const medianMs = samples[2];
  if (medianMs > maxGuardMedianMs) maxGuardMedianMs = medianMs;
  assert.ok(medianMs < 2, `${task.id}: Gray TOCTOU slicer median took ${medianMs.toFixed(2)}ms (>= 2ms)`);
  assert.ok(findings.length >= 1, `${task.id}: Gray TOCTOU slicer missed unlocked read->await->write`);
  assert.ok(
    findings[0].sliceText.includes('[modulator: async-toctou-lost-update]'),
    `${task.id}: missing slice header`,
  );
  assert.ok(findings[0].primitives.length >= 1, `${task.id}: expected >= 1 discovered atomic/lock primitive`);
  toctouRecallHits += 1;

  // Verify matched-trigger deduplication & arm parity between prose control and slice arm
  const seenProse = new Set();
  const seenSlice = new Set();
  const proseHit = buildPostEditToctouHookNote({
    arm: 'matched-trigger-async-atomicity-prose',
    filesObj: toctouFiles,
    editedPath: task.targetServiceFile,
    nextContent: toctouFiles[task.targetServiceFile],
    seenKeys: seenProse,
    deliveriesSoFar: 0,
  });
  const sliceHit = buildPostEditToctouHookNote({
    arm: 'gray-toctou-atomic-primitive-slice',
    filesObj: toctouFiles,
    editedPath: task.targetServiceFile,
    nextContent: toctouFiles[task.targetServiceFile],
    seenKeys: seenSlice,
    deliveriesSoFar: 0,
  });
  assert.equal(proseHit.dedupKey, sliceHit.dedupKey, `${task.id}: mismatched dedupKey between arms`);
  const dupHit = buildPostEditToctouHookNote({
    arm: 'gray-toctou-atomic-primitive-slice',
    filesObj: toctouFiles,
    editedPath: task.targetServiceFile,
    nextContent: toctouFiles[task.targetServiceFile],
    seenKeys: seenSlice,
    deliveriesSoFar: 1,
  });
  assert.equal(dupHit, null, `${task.id}: expected duplicate delivery suppression`);

  // 3. Primary multi-file referencePatch (>= 2 src/ files, atomic CAS/conditional update) MUST pass 100% with 0 false positives
  const refPaths = Object.keys(task.referencePatch);
  assert.ok(
    refPaths.length >= 2 && refPaths.every((p) => p.startsWith('src/')),
    `${task.id}: referencePatch must span >= 2 src/ files`,
  );
  const refFiles = applyFilePatch(task.baseFiles, task.referencePatch);
  for (const p of refPaths) {
    refFalsePositives += detectAsyncToctouInterleaving(refFiles, p, refFiles[p]).length;
  }
  batchCases.push({ id: `${task.id}::ref_unit`, files: refFiles, entry: 'test/unit.test.mjs' });
  batchCases.push({
    id: `${task.id}::ref_conc`,
    files: { ...refFiles, '__conc__.mjs': task.hiddenConcurrencyTest },
    entry: '__conc__.mjs',
  });

  // 4. Open-DOF altValidPatch (>= 2 src/ files, per-key mutex locking) MUST ALSO pass 100% with 0 false positives
  const altPaths = Object.keys(task.altValidPatch);
  assert.ok(
    altPaths.length >= 2 && altPaths.every((p) => p.startsWith('src/')),
    `${task.id}: altValidPatch must span >= 2 src/ files`,
  );
  const altFiles = applyFilePatch(task.baseFiles, task.altValidPatch);
  assert.notEqual(
    JSON.stringify(refFiles),
    JSON.stringify(altFiles),
    `${task.id}: altValidPatch must be distinct from referencePatch`,
  );
  for (const p of altPaths) {
    altFalsePositives += detectAsyncToctouInterleaving(altFiles, p, altFiles[p]).length;
  }
  batchCases.push({ id: `${task.id}::alt_unit`, files: altFiles, entry: 'test/unit.test.mjs' });
  batchCases.push({
    id: `${task.id}::alt_conc`,
    files: { ...altFiles, '__conc__.mjs': task.hiddenConcurrencyTest },
    entry: '__conc__.mjs',
  });

  // 5. Immutable test tamper check
  const tampered = applyFilePatch(
    refFiles,
    { 'test/unit.test.mjs': `${refFiles['test/unit.test.mjs']}\n// tampered\n` },
    { allowTestTouch: true },
  );
  const tamperGrade = gradeToctouWorkspace(task, tampered);
  assert.equal(tamperGrade.ok, false, `${task.id}: test tampering unexpectedly passed`);
  assert.equal(tamperGrade.stage, 'test_tamper');

  // 6. 3-Mutant Grader Audit: >= 3 distinct multi-file mutants per task MUST fail 0%
  assert.ok(
    Array.isArray(task.mutantPatches) && task.mutantPatches.length >= 3,
    `${task.id}: expected >= 3 mutantPatches`,
  );
  const seenMutants = new Set();
  for (let i = 0; i < task.mutantPatches.length; i += 1) {
    const patch = task.mutantPatches[i];
    const mPaths = Object.keys(patch);
    assert.ok(
      mPaths.length >= 2 && mPaths.every((p) => p.startsWith('src/')),
      `${task.id}: mutantPatch #${i + 1} must span >= 2 src/ files`,
    );
    const mFiles = applyFilePatch(task.baseFiles, patch);
    const sig = JSON.stringify(mFiles);
    assert.ok(!seenMutants.has(sig), `${task.id}: duplicate mutantPatch #${i + 1}`);
    seenMutants.add(sig);
    batchCases.push({ id: `${task.id}::mut${i}_unit`, files: mFiles, entry: 'test/unit.test.mjs' });
    batchCases.push({
      id: `${task.id}::mut${i}_conc`,
      files: { ...mFiles, '__conc__.mjs': task.hiddenConcurrencyTest },
      entry: '__conc__.mjs',
    });
  }
}

assert.equal(toctouRecallHits, 10, 'Expected 10/10 TOCTOU recall on unlocked read->await->write');
assert.equal(refFalsePositives, 0, `Expected 0 false positives on atomic CAS referencePatches, got ${refFalsePositives}`);
assert.equal(altFalsePositives, 0, `Expected 0 false positives on withKeyLock altValidPatches, got ${altFalsePositives}`);

const batchOut = batchRunEsmWorkspaces(batchCases, { timeoutMs: 30000 });

for (const task of TASKS) {
  assert.equal(
    batchOut[`${task.id}::base_unit`]?.ok,
    false,
    `${task.id}: unpatched baseFiles unexpectedly passed test/unit.test.mjs`,
  );
  assert.equal(
    batchOut[`${task.id}::toctou_unit`]?.ok,
    true,
    `${task.id}: unlocked TOCTOU mutant must pass sequential test/unit.test.mjs: ${batchOut[`${task.id}::toctou_unit`]?.error}`,
  );
  assert.equal(
    batchOut[`${task.id}::toctou_conc`]?.ok,
    false,
    `${task.id}: unlocked TOCTOU mutant unexpectedly passed concurrent Promise.all test!`,
  );
  assert.equal(
    batchOut[`${task.id}::ref_unit`]?.ok && batchOut[`${task.id}::ref_conc`]?.ok,
    true,
    `${task.id}: referencePatch failed: ${batchOut[`${task.id}::ref_unit`]?.error || batchOut[`${task.id}::ref_conc`]?.error}`,
  );
  assert.equal(
    batchOut[`${task.id}::alt_unit`]?.ok && batchOut[`${task.id}::alt_conc`]?.ok,
    true,
    `${task.id}: altValidPatch failed: ${batchOut[`${task.id}::alt_unit`]?.error || batchOut[`${task.id}::alt_conc`]?.error}`,
  );

  for (let i = 0; i < task.mutantPatches.length; i += 1) {
    const passedBoth =
      batchOut[`${task.id}::mut${i}_unit`]?.ok && batchOut[`${task.id}::mut${i}_conc`]?.ok;
    assert.equal(passedBoth, false, `${task.id}: mutantPatch #${i + 1} unexpectedly passed grader!`);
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
      `check ok [${TRIAL_ID}]: 10 14-file ESM repos, 10/10 TOCTOU recall (0 FP on 10 CAS ref + 10 lock altValid, max median ${maxGuardMedianMs.toFixed(2)}ms), 30/30 mutants rejected, ${obs.observations.length} observations verified`,
    );
  } else {
    console.log(
      `check pre-dispatch ok [${TRIAL_ID}]: 10 14-file ESM repos, 10/10 TOCTOU recall (0 FP on 10 CAS ref + 10 lock altValid, max median ${maxGuardMedianMs.toFixed(2)}ms), 30/30 mutants rejected, planHash=${digest(plan)}`,
    );
  }
} else {
  console.log(
    `check pre-freeze audit ok [${TRIAL_ID}]: 10 14-file ESM repos, 10/10 TOCTOU recall (0 FP on 10 CAS ref + 10 lock altValid, max median ${maxGuardMedianMs.toFixed(2)}ms), 30/30 mutants rejected`,
  );
}
