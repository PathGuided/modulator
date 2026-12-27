import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { analyzePubSubContractDelta } from './pubsub-guard.mjs';
import { applyFilePatch, gradePubSubTask } from './workspace.mjs';
import { TASKS, ARMS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'multifile-pubsub-subscriber-contract-slice');

{
  const path = 'src/services/publisher.mjs';
  const before = `bus.emit('fees.changed', { 'fee[USD': 1 });`;
  const after = `bus.emit('fees.changed', { domesticFee: 1 });`;
  const files = {
    'src/domain/reader.mjs': `bus.on('fees.changed', payload => { consume(payload['fee[USD']); });`,
    'src/domain/other.mjs': `bus.on('fees.changed', payload => { consume(payload['fee[USDX']); });`,
  };
  const hit = analyzePubSubContractDelta(files, path, before, after);
  assert.deepEqual(hit?.findings.map(({ subscriberPath }) => subscriberPath), ['src/domain/reader.mjs']);
}

// 1. Disjointness from reserved calibration domains (calib-bx1-museum-ticketing-turnstile & calib-bx1-podcast-ad-impression-beacon)
const FORBIDDEN_CALIB_RE =
  /\b(calib-bx1|museum-ticketing|podcast-ad-impression|issueExhibitTicket|recordAdBeacon|wingHeadcount|sponsorSpendMicros)\b/i;
assert.equal(TASKS.length, 10, 'Expected 10 14-file pub/sub event-contract tasks');

let totalMutantsRejected = 0;

for (const task of TASKS) {
  const paths = Object.keys(task.files);
  assert.equal(paths.length, 14, `${task.id}: expected 14 workspace files, got ${paths.length}`);

  const blob = JSON.stringify({ id: task.id, task: task.task, files: task.files });
  assert.ok(!FORBIDDEN_CALIB_RE.test(blob), `${task.id}: leaked reserved calibration domain token`);

  // Verify publishers and decoupled subscribers share ZERO direct import edges!
  const refPaths = Object.keys(task.referencePatch);
  assert.ok(refPaths.length >= 3 && refPaths.every((p) => p.startsWith('src/')), `${task.id}: referencePatch must span >=3 src/ modules`);
  const publisherPath = refPaths.find((p) => p.startsWith('src/services/'));
  assert.ok(publisherPath, `${task.id}: missing publisher under src/services/`);
  const subscriberPaths = refPaths.filter((p) => p !== publisherPath);
  const pubBaseName = publisherPath.split('/').pop();
  for (const subP of subscriberPaths) {
    assert.ok(
      !task.files[subP].includes(pubBaseName),
      `${task.id}: subscriber ${subP} must NOT directly import publisher ${publisherPath}`
    );
    assert.ok(
      !task.files[publisherPath].includes(subP.split('/').pop()),
      `${task.id}: publisher ${publisherPath} must NOT directly import subscriber ${subP}`
    );
  }

  // Initial checkout MUST fail unit tests (`0%`)
  const initGrade = gradePubSubTask(task, task.files);
  assert.equal(initGrade.ok, false, `${task.id}: initial checkout must fail`);

  // Editing ONLY the publisher MUST pass local test/unit.test.mjs (Green-Unit-Test Tunnel Vision!) while failing hiddenIntegrationTest!
  const pubOnlyFiles = applyFilePatch(task.files, { [publisherPath]: task.referencePatch[publisherPath] });
  const pubOnlyGrade = gradePubSubTask(task, pubOnlyFiles);
  assert.equal(pubOnlyGrade.unitOk, true, `${task.id}: publisher-only edit must pass test/unit.test.mjs!`);
  assert.equal(pubOnlyGrade.ok, false, `${task.id}: publisher-only edit must fail end-to-end subscriber integration!`);

  // Verify $0-LLM (<2ms) Eugster pub-sub slicer detects >=2 decoupled subscribers and ignores the unrelated distractor subscriber!
  const delta = analyzePubSubContractDelta(
    task.files,
    publisherPath,
    task.files[publisherPath],
    task.referencePatch[publisherPath]
  );
  assert.ok(delta && delta.findings.length >= 2, `${task.id}: expected >=2 decoupled subscriber findings`);
  for (const f of delta.findings) {
    assert.ok(!f.subscriberPath.startsWith('src/ops/'), `${task.id}: slicer falsely flagged unrelated ops listener ${f.subscriberPath}`);
  }

  // Primary referencePatch MUST pass 100%!
  const refFiles = applyFilePatch(task.files, task.referencePatch);
  const refGrade = gradePubSubTask(task, refFiles);
  assert.equal(refGrade.ok, true, `${task.id}: referencePatch failed grader: ${refGrade.error}`);

  // Independent open-DOF altValidPatch MUST ALSO pass 100%!
  const altPaths = Object.keys(task.altValidPatch || {});
  assert.ok(altPaths.length >= 3 && altPaths.every((p) => p.startsWith('src/')), `${task.id}: altValidPatch must span >=3 src/ modules`);
  const altFiles = applyFilePatch(task.files, task.altValidPatch);
  const altGrade = gradePubSubTask(task, altFiles);
  assert.equal(altGrade.ok, true, `${task.id}: altValidPatch failed grader: ${altGrade.error}`);

  // Immutable test tamper check MUST score 0%
  const tampered = applyFilePatch(refFiles, { 'test/unit.test.mjs': '// tampered\n' });
  const tamperGrade = gradePubSubTask(task, tampered);
  assert.equal(tamperGrade.ok, false);
  assert.equal(tamperGrade.stage, 'test_tamper');

  // 3-Mutant Grader Audit: >=3 distinct partial/buggy multi-file patches per task must fail 0%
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
    const mutGrade = gradePubSubTask(task, mutFiles);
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
    `check ok: eugster-pubsub-event-contract-guard verified (${TASKS.length} 14-file zero-import-edge pub/sub ESM repos, 10/10 altValidPatches passed, ${totalMutantsRejected}/30 multi-file mutants rejected, ${obs.observations.length} observations verified)`
  );
} else {
  console.log(
    `check ok: eugster-pubsub-event-contract-guard verified (${TASKS.length} 14-file zero-import-edge pub/sub ESM repos, 10/10 altValidPatches passed, ${totalMutantsRejected}/30 multi-file mutants rejected, planHash=${digest(plan)})`
  );
}
