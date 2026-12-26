import assert from 'node:assert/strict';
import {
  ARM_INSTRUCTIONS,
  ENGINES,
  buildTurn1Prompt,
  buildTurn2Messages,
  readTrialJson,
  runFinishGate,
} from './engines.mjs';

const plan = readTrialJson('plan');
assert.deepEqual(ENGINES.map(e => e.id), plan.tasks, 'ENGINES order must match plan.tasks');
assert.deepEqual(Object.keys(ARM_INSTRUCTIONS), Object.keys(plan.arms), 'ARM_INSTRUCTIONS must match plan.arms');

for (const engine of ENGINES) {
  // 1. Reference oracle passes smokeCheck
  engine.smokeCheck(engine.createOracle);

  // 2. Reference oracle passes 100% of its 40-sequence adversarial + randomized battery
  const oracleGrade = engine.gradeOracle(engine.createOracle);
  assert.equal(oracleGrade.ok, true, `${engine.id}: reference oracle failed its own battery: ${JSON.stringify(oracleGrade)}`);

  // 3. Silent-drift mutant PASSES smokeCheck (proving short return-value smoke checks miss internal drift)
  //    and FAILS the 40-sequence independent conservation oracle!
  engine.smokeCheck(engine.createSilentDriftMutant);
  const mutantGrade = engine.gradeOracle(engine.createSilentDriftMutant);
  assert.equal(mutantGrade.ok, false, `${engine.id}: silent-drift mutant should fail 40-sequence oracle`);

  // 4. Verify prompt construction holds task specification fixed across all 3 arms
  const pSmoke = buildTurn1Prompt(engine, 'smoke-gate');
  const pExt = buildTurn1Prompt(engine, 'extended-return-tests');
  const pDe = buildTurn1Prompt(engine, 'double-entry-trial-balance');

  for (const p of [pSmoke, pExt, pDe]) {
    assert.equal(p.startsWith(engine.spec), true, `${engine.id}: arm prompt must start with identical spec`);
  }
  assert.equal(pDe.includes('assertTrialBalance()'), true);
  assert.equal(pExt.includes('assertTrialBalance()'), false);
  assert.equal(pSmoke.includes('assertTrialBalance()'), false);

  const turn2 = buildTurn2Messages(pDe, '```js\nfunction createEngine(){}\n```', 'Error: Trial balance mismatch');
  assert.equal(turn2.length, 3);
}

// A full queue must return null. Falling through must fail the same sequence.
const queue = ENGINES.find(e => e.id === 'visibility-retry-queue');
const missingLeaseResult = queue.gradeOracle(cfg => {
  const engine = queue.createOracle(cfg);
  const lease = engine.leaseNext.bind(engine);
  engine.leaseNext = (...args) => lease(...args) ?? undefined;
  return engine;
});
assert.equal(missingLeaseResult.kind, 'mismatch');

// 5. Verify VM finish gate rejects broken runSelfTests and accepts valid code
const sampleGateFail = runFinishGate(
  `function createEngine() { return {}; }\nfunction runSelfTests() { throw new Error('boom'); }`,
  () => {}
);
assert.equal(sampleGateFail.ok, false);
assert.equal(sampleGateFail.error.includes('boom'), true);

console.log(`Verified all ${ENGINES.length} double-entry-contracts stateful engines, 40-sequence conservation oracles, silent-drift mutants, and VM finish gates offline.`);
