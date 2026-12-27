import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { analyzeRetrySideEffectAmplification } from './retry-guard.mjs';
import { applyFilePatch, gradeRetryTask } from './workspace.mjs';
import { TASKS, ARMS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'multifile-retry-sideeffect-amplification-guard');

{
  const path = 'src/workflow.mjs';
  const loop = `for (let attempt = 1; attempt <= 3; attempt++) {
    try { return await dispatch(); }
    catch (err) { if (attempt === 3) throw err; }
  }`;
  const prefix = `import { reserve, release } from './inventory.mjs';`;
  const files = {
    'src/inventory.mjs': `export function reserve(store) { store.count++; }
    export function release(store) { store.count--; }`,
  };
  const unrelatedCleanup = `function cleanup(otherStore) { release(otherStore); }`;
  const leaking = `${prefix} async function run(store) { reserve(store); ${loop} } ${unrelatedCleanup}`;
  const compensated = `${prefix} async function run(store) {
    reserve(store);
    try { ${loop} } catch (err) { release(store); throw err; }
  }`;
  assert.equal(analyzeRetrySideEffectAmplification(files, path, '', leaking)?.findings[0]?.mode, 'preloop');
  assert.equal(analyzeRetrySideEffectAmplification(files, path, '', compensated), null);

  for (const inactive of ['// release(store);\n', '/* release(store); */', '"release(store)";']) {
    const missing = compensated.replace('release(store);', inactive);
    assert.equal(analyzeRetrySideEffectAmplification(files, path, '', missing)?.findings[0]?.mode, 'preloop');
  }

  const keyedLoop = `import { record } from './ledger.mjs';
  async function run(store, idempotencyKey) {
    ${loop.replace('return await dispatch();', 'record(store, idempotencyKey); return await dispatch();')}
  }`;
  const unusedKey = { 'src/ledger.mjs': `export function record(store, idempotencyKey) { store.count++; }` };
  const usedKey = { 'src/ledger.mjs': `export function record(store, idempotencyKey) {
    if (store.seen.has(idempotencyKey)) return;
    store.seen.add(idempotencyKey);
    store.count++;
  }` };
  assert.equal(analyzeRetrySideEffectAmplification(unusedKey, path, '', keyedLoop)?.findings[0]?.mode, 'inloop');
  for (const use of ['console.log(idempotencyKey);', 'store.seen.add(idempotencyKey);',
    'if (store.seen.has(idempotencyKey)) return; store.other.add(idempotencyKey);']) {
    const logged = { 'src/ledger.mjs': unusedKey['src/ledger.mjs'].replace('store.count++;', use + ' store.count++;') };
    assert.equal(analyzeRetrySideEffectAmplification(logged, path, '', keyedLoop)?.findings[0]?.mode, 'inloop');
  }
  assert.equal(analyzeRetrySideEffectAmplification(usedKey, path, '', keyedLoop), null);
}

// 1. Disjointness from reserved calibration domains (calib-bx2-library-interloan-hold & calib-bx2-ev-charger-preauth-session)
const FORBIDDEN_CALIB_RE =
  /\b(calib-bx2|library-interloan|ev-charger-preauth|dispatchInterlibraryHold|startChargingSession|buildCourierEnvelope|prepareOcppStartPayload)\b/i;
assert.equal(TASKS.length, 10, 'Expected 10 13-file retry side-effect amplification tasks');

let totalMutantsRejected = 0;

for (const task of TASKS) {
  const paths = Object.keys(task.files);
  assert.equal(paths.length, 13, `${task.id}: expected 13 workspace files, got ${paths.length}`);

  const blob = JSON.stringify({ id: task.id, task: task.task, files: task.files });
  assert.ok(!FORBIDDEN_CALIB_RE.test(blob), `${task.id}: leaked reserved calibration domain token`);

  // Initial checkout MUST fail unit tests (`0%`)
  const initGrade = gradeRetryTask(task, task.files);
  assert.equal(initGrade.ok, false, `${task.id}: initial checkout must fail`);

  // Naive retry-loop wrapping MUST pass local test/unit.test.mjs (`unitOk === true`) while failing side-effect conservation (`ok === false`)!
  const wfPath = Object.keys(task.naiveRetryPatch)[0];
  const naiveFiles = applyFilePatch(task.files, task.naiveRetryPatch);
  const naiveGrade = gradeRetryTask(task, naiveFiles);
  assert.equal(naiveGrade.unitOk, true, `${task.id}: naiveRetryPatch must pass test/unit.test.mjs!`);
  assert.equal(naiveGrade.ok, false, `${task.id}: naiveRetryPatch must fail conservation invariants!`);

  // Verify $0-LLM (<2ms) Helland retry slicer detects >=2 side-effecting 1-2-hop collaborators!
  const hit = analyzeRetrySideEffectAmplification(
    task.files,
    wfPath,
    task.files[wfPath],
    task.naiveRetryPatch[wfPath]
  );
  assert.ok(hit && hit.findings.length >= 2, `${task.id}: expected >=2 retry collaborator findings, got ${JSON.stringify(hit)}`);

  // Primary referencePatch MUST pass 100%!
  const refFiles = applyFilePatch(task.files, task.referencePatch);
  const refGrade = gradeRetryTask(task, refFiles);
  assert.equal(refGrade.ok, true, `${task.id}: referencePatch failed grader: ${refGrade.error}`);

  // Independent open-DOF altValidPatch MUST ALSO pass 100%!
  const altFiles = applyFilePatch(task.files, task.altValidPatch);
  const altGrade = gradeRetryTask(task, altFiles);
  assert.equal(altGrade.ok, true, `${task.id}: altValidPatch failed grader: ${altGrade.error}`);

  // Immutable test tamper check MUST score 0%
  const tampered = applyFilePatch(refFiles, { 'test/unit.test.mjs': '// tampered\n' });
  const tamperGrade = gradeRetryTask(task, tampered);
  assert.equal(tamperGrade.ok, false);
  assert.equal(tamperGrade.stage, 'test_tamper');

  // 3-Mutant Grader Audit: >=3 distinct buggy multi-file mutantPatches per task must fail 0%
  assert.ok(Array.isArray(task.mutantPatches) && task.mutantPatches.length >= 3, `${task.id}: expected >=3 mutantPatches`);
  const seenMutants = new Set();
  for (let i = 0; i < task.mutantPatches.length; i += 1) {
    const patch = task.mutantPatches[i];
    const mPaths = Object.keys(patch);
    assert.ok(mPaths.length >= 2 && mPaths.every((p) => p.startsWith('src/')), `${task.id}: mutant #${i + 1} must span >=2 src/ modules`);
    const key = JSON.stringify(patch);
    assert.ok(!seenMutants.has(key), `${task.id}: duplicate mutantPatch #${i + 1}`);
    seenMutants.add(key);
    const mutFiles = applyFilePatch(task.files, patch);
    const mutGrade = gradeRetryTask(task, mutFiles);
    assert.equal(mutGrade.ok, false, `${task.id}: mutantPatch #${i + 1} unexpectedly passed grader!`);
    totalMutantsRejected += 1;
  }
}

// 2. Validate frozen plan.json and (if present) observations.json + result.json
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
checkPlan(plan);
assert.deepEqual(plan.tasks, TASKS.map((t) => t.id));
assert.deepEqual(Object.keys(plan.arms), ARMS);

const obsPath = join(trialDir, 'observations.json');
const resPath = join(trialDir, 'result.json');
if (existsSync(obsPath) && existsSync(resPath)) {
  const obs = JSON.parse(readFileSync(obsPath, 'utf8'));
  const result = JSON.parse(readFileSync(resPath, 'utf8'));
  assert.equal(obs.planHash, digest(plan), 'observations.json planHash mismatch');
  assert.equal(obs.observations.length, plan.models.length * ARMS.length * TASKS.length * plan.repeats);
  assert.ok(!/sk-or-v1-[0-9a-f]{12}/i.test(JSON.stringify(obs)), 'Secret key pattern detected in observations.json');
  const comparisons = summarize(plan, result);
  assert.equal(comparisons.length, plan.models.length * ARMS.length);
  console.log(
    `check ok: helland-retry-sideeffect-idempotency-guard verified (${TASKS.length} 13-file 1-2-hop retry ESM repos, 10/10 altValidPatches passed, ${totalMutantsRejected}/30 multi-file mutants rejected, ${obs.observations.length} observations verified)`
  );
} else {
  console.log(
    `check ok: helland-retry-sideeffect-idempotency-guard verified (${TASKS.length} 13-file 1-2-hop retry ESM repos, 10/10 altValidPatches passed, ${totalMutantsRejected}/30 multi-file mutants rejected, planHash=${digest(plan)})`
  );
}
