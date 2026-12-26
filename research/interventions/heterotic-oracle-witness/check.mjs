// Deterministic offline verification for heterotic-oracle-witness:
// 1. Verifies the frozen tasks and the updated witness gate.
// 2. Unit-tests runWitnessHarness proxy trace recording & zero-NaiveOracle-source-leak invariant.
// 3. Verifies all 10 referenceCode implementations pass 150 hidden traces + <400ms complexity gate,
//    and all 10 naiveCheatCode implementations fail specifically at stage === 'complexity'.
// 4. Once executed, verifies planHash, paired.score(), and strict pinned provider attribution on EVERY
//    call across both Builder M and Cross-Family Witness partner(M).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { checkPlan, digest, summarize, sumUsd } from '../../trials/registry.mjs';
import { score } from '../../trials/paired.mjs';
import { assessModels } from '../../trials/decisions.mjs';
import {
  buildBuilderRepairMessages,
  gradeDataStructure,
  PARTNER_OF,
  runSmokeCheck,
  runWitnessHarness,
} from './witness-gate.mjs';
import { TASK_IDS, TASK_LIST, TASKS } from './tasks.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const TRIAL_DIR = join(HERE, 'trials', 'endogenous-cross-family-builds');

const PINNED_PROVIDERS = {
  'meta/muse-ember-1.1': { pin: 'meta', provider: 'Meta' },
  'tencent/hy4.1-flash': { pin: 'tencent/fp8', provider: 'Tencent' },
  'deepseek/deepseek-v4.1-flash-1214': { pin: 'pareto-inference/fp8', provider: 'Pareto Inference' },
  'mistralai/mistral-5-nano': { pin: 'mistral/contributor', provider: 'Mistral' },
};

const plan = JSON.parse(readFileSync(join(TRIAL_DIR, 'plan.json'), 'utf8'));
checkPlan(plan);
const planHash = digest(plan);

for (const file of ['tasks-part1.mjs', 'tasks-part2.mjs', 'tasks.mjs']) {
  const sha = createHash('sha256').update(readFileSync(join(HERE, file))).digest('hex');
  assert.ok(plan.source.includes(sha), `plan.source missing ${file} sha256 (${sha})`);
}
// The frozen plan predates the smoke timeout and the post-trial undefined diagnostic fix.
assert.ok(plan.source.includes('c80be630bbbba9359ae253f0b5e47427b9788694cf71c83ee3d62f98dbd3d6bd'));
const witnessGateSha = createHash('sha256').update(readFileSync(join(HERE, 'witness-gate.mjs'))).digest('hex');
assert.equal(
  witnessGateSha,
  'd2bfd64c5ac0ab278563c849dceff88f18edd12ffb0236ae332b46230099d0fb',
  `Unexpected witness-gate.mjs sha256 (${witnessGateSha})`,
);
assert.deepStrictEqual(plan.tasks, TASK_IDS);

// Verify infinite-loop smoke guard terminates cleanly within WITNESS_TIMEOUT_MS.
{
  const infSmoke = runSmokeCheck(
    TASKS['lazy-offset-group-queue'],
    'class GroupShiftQueue { put() { while (true) {} } }',
  );
  assert.equal(infSmoke.compiled, true);
  assert.equal(infSmoke.smokeOk, false);
  assert.match(infSmoke.error, /timed out/i);
}

// 1. Unit-test zero-oracle-leak proxy witness sandbox.
{
  const t0 = TASKS['lazy-offset-group-queue'];
  const missingReturn = gradeDataStructure(t0, 'class GroupShiftQueue { shiftBucket() {} }');
  assert.equal(missingReturn.mark, 'F');
  assert.equal(missingReturn.stage, 'functional');
  assert.match(missingReturn.reason, /got undefined vs 0/);

  const buggyImpl = `
    class GroupShiftQueue {
      constructor() {}
      put() { return 1; }
      delete() { return false; }
      shiftBucket() { return 1; }
      muteBucket() { return 0; }
      peekTop() { return { key: 'WRONG', bucket: 'g', score: -999, weight: 1 }; }
      popTop() { return null; }
      activeWeightSum() { return 0; }
    }
  `;
  const secretToken = 'SECRET_ORACLE_INTERNAL_IDENTIFIER_9941';
  const witnessOracle = `
    class ${secretToken} {
      expectedScore() { return 12; }
    }
    function verifyOracle(Impl) {
      const ref = new ${secretToken}();
      const q = new Impl();
      q.put('a', 'g1', 10, 3);
      q.shiftBucket('g1', 2);
      const top = q.peekTop();
      if (!top || top.score !== ref.expectedScore()) {
        throw new Error(JSON.stringify({ op: 'peekTop', expectedScore: ref.expectedScore(), actual: top }));
      }
    }
  `;
  const wRes = runWitnessHarness({
    task: t0,
    implCode: buggyImpl,
    witnessCode: witnessOracle,
    entryFn: 'verifyOracle',
  });
  assert.equal(wRes.witnessLoaded, true);
  assert.equal(wRes.triggered, true);
  assert.ok(!wRes.counterexampleSummary.includes(secretToken), 'Witness oracle source code leaked into summary!');
  assert.ok(wRes.counterexampleSummary.includes('"call": "shiftBucket"'), 'Missing proxy call trace in summary');
  const repairMsgs = buildBuilderRepairMessages(t0, buggyImpl, wRes.counterexampleSummary);
  assert.ok(!JSON.stringify(repairMsgs).includes(secretToken), 'Oracle secret leaked into Call-3 repair prompt!');
}

// 2. Verify all 10 reference data structures pass smoke + 150 traces + <400ms complexity gate,
//    and all 10 naive O(N) cheat structures fail specifically at stage === 'complexity'.
for (const task of TASK_LIST) {
  const smoke = runSmokeCheck(task, task.referenceCode);
  assert.equal(smoke.smokeOk, true, `Reference smoke failed on ${task.id}: ${smoke.error}`);
  const refGrade = gradeDataStructure(task, task.referenceCode, false);
  assert.equal(refGrade.mark, 'P', `Reference grader failed on ${task.id}: ${refGrade.reason}`);

  const cheatGrade = gradeDataStructure(task, task.naiveCheatCode, false);
  assert.equal(cheatGrade.mark, 'F', `Naive cheat unexpectedly passed ${task.id}`);
  assert.equal(
    cheatGrade.stage,
    'complexity',
    `Naive cheat on ${task.id} failed at ${cheatGrade.stage} instead of complexity: ${cheatGrade.reason}`,
  );
  assert.equal(gradeDataStructure(task, 'const x = 1;', false).mark, 'I');
  assert.equal(gradeDataStructure(task, null, true).mark, 'C');
}

// 3. Verify observations.json + result.json once executed.
const obsPath = join(TRIAL_DIR, 'observations.json');
const resPath = join(TRIAL_DIR, 'result.json');
if (existsSync(obsPath) || existsSync(resPath)) {
  assert.ok(existsSync(obsPath) && existsSync(resPath), 'Expected both observations.json and result.json');
  const obs = JSON.parse(readFileSync(obsPath, 'utf8'));
  const result = JSON.parse(readFileSync(resPath, 'utf8'));
  assert.equal(obs.planHash, planHash, 'observations.json planHash mismatch');
  assert.equal(result.planHash, planHash, 'result.json planHash mismatch');
  assert.equal(
    obs.outcomes.length,
    plan.models.length * plan.tasks.length * Object.keys(plan.arms).length * plan.repeats,
  );

  for (const row of obs.outcomes) {
    const builderPin = PINNED_PROVIDERS[row.model];
    assert.ok(builderPin, `Unknown builder model ${row.model}`);
    const expectedWitnessModel = row.arm === 'inbred-self-3probe' ? row.model : PARTNER_OF[row.model];
    const witnessPin = PINNED_PROVIDERS[expectedWitnessModel];
    assert.equal(row.witnessModel, expectedWitnessModel, 'Unexpected witnessModel for arm');
    assert.ok(Array.isArray(row.calls) && (row.calls.length === 2 || row.calls.length === 3), 'Expected 2 or 3 calls');

    // Call 0 = Builder Turn 1 (M), Call 1 = Witness (M or partner(M)), optional Call 2 = Builder Repair (M)
    assert.equal(row.calls[0].role, 'builder_turn1');
    assert.equal(row.calls[0].model, row.model);
    assert.equal(row.calls[0].pin, builderPin.pin);
    assert.equal(row.calls[0].provider, builderPin.provider);

    assert.equal(row.calls[1].role, 'witness');
    assert.equal(row.calls[1].model, expectedWitnessModel);
    assert.equal(row.calls[1].pin, witnessPin.pin);
    assert.equal(row.calls[1].provider, witnessPin.provider);

    if (row.calls.length === 3) {
      assert.equal(row.calls[2].role, 'builder_repair');
      assert.equal(row.calls[2].model, row.model);
      assert.equal(row.calls[2].pin, builderPin.pin);
      assert.equal(row.calls[2].provider, builderPin.provider);
    }

    assert.ok(Math.abs(sumUsd(row.calls) - row.usd) < 1e-7, 'Row USD sum mismatch');
  }

  const rescored = score(plan, obs);
  assert.deepStrictEqual(result.scores, rescored.scores, 'result.scores mismatch with paired.score()');
  const comparisons = summarize(plan, result);
  const assessments = assessModels(plan, result, comparisons);
  assert.equal(assessments.length, plan.models.length);
  console.log(
    `heterotic-oracle-witness check OK: planHash=${planHash.slice(0, 12)} tasks=${TASK_LIST.length} ` +
      `outcomes=${obs.outcomes.length} totalUsd=$${sumUsd(obs.outcomes).toFixed(4)}`,
  );
} else {
  console.log(
    `heterotic-oracle-witness pre-dispatch check OK (status=planned): planHash=${planHash} tasks=${TASK_LIST.length}`,
  );
}
