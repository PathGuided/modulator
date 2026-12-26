import assert from 'node:assert/strict';
import {
  ENGINES,
  ENGINE_BY_ID,
  buildRepairPrompt,
  buildTurn1Prompt,
  buildVerifierPrompt,
  readTrialJson,
  runExternalVerifier,
  runSmokeGate,
} from './engines.mjs';

const plan = readTrialJson('plan');
assert.deepEqual(ENGINES.map(e => e.id), plan.tasks, 'ENGINES order must match plan.tasks');

for (const engine of ENGINES) {
  // 1. Reference oracle passes smokeCheck and all 40 sequences
  engine.smokeCheck(engine.createOracle);
  const oracleRes = engine.gradeOracle(engine.createOracle);
  assert.equal(oracleRes.ok, true, `${engine.id}: reference oracle failed: ${JSON.stringify(oracleRes)}`);

  // 2. Silent-drift mutant passes smokeCheck (including initial inspect shape) and fails 40-sequence oracle
  engine.smokeCheck(engine.createSilentDriftMutant);
  const mutantRes = engine.gradeOracle(engine.createSilentDriftMutant);
  assert.equal(mutantRes.ok, false, `${engine.id}: silent-drift mutant must fail 40-sequence oracle`);

  // 3. Prompt separation checks
  const t1 = buildTurn1Prompt(engine);
  assert.equal(t1.includes('runSelfTests'), false, 'Turn 1 must not co-synthesize test suites');
  const vRet = buildVerifierPrompt(engine, 'external-return-harness');
  const vTb = buildVerifierPrompt(engine, 'external-trial-balance');
  assert.equal(vRet.includes('do NOT call `inspect()`'), true);
  assert.equal(vTb.includes('checkTrialBalance(engine)'), true);
  const rep = buildRepairPrompt(engine, 'function createEngine(){}', 'Error: drift', 'function verifyEngine(){}');
  assert.equal(rep.includes('External verification harness'), true);
}

// Check rollback independently. Comparing the reference with itself hides shared mutations.
const fx = ENGINE_BY_ID.get('fx-cross-escrow').createOracle();
function expectNoFxChange(operation) {
  const before = fx.inspect();
  assert.throws(operation, /insufficient/);
  assert.deepEqual(fx.inspect(), before);
}
expectNoFxChange(() => fx.transfer('u0', 'u1', 'JPY', 491));
expectNoFxChange(() => fx.deposit('u0', 'EUR', -1));
expectNoFxChange(() => fx.openFxOrder('x1', 'u0', 'USD', 10, 'EUR', 10000, 0));
fx.deposit('u0', 'USD', 10);
fx.openFxOrder('x1', 'u0', 'USD', 10, 'EUR', 10000, 0);
expectNoFxChange(() => fx.fillFxSlice('x1', 'u1', 5, 10000));

// 4. Verify non-invasive external verifier execution & Ariane-5 broken-verifier immunity
const validEngineCode = `function createEngine() { let x = 0; return { inc() { x++; return x; }, inspect() { return { x }; } }; }`;
const brokenVerifierSyntax = `function verifyEngine(ce { SYNTAX ERROR`;
assert.deepEqual(runExternalVerifier(validEngineCode, brokenVerifierSyntax).ok, true, 'Broken verifier syntax must not fail healthy engine');

const catchingVerifier = `function verifyEngine(ce) { const e = ce(); if (e.inc() === 1) throw new Error('caught drift'); }`;
const caught = runExternalVerifier(validEngineCode, catchingVerifier);
assert.equal(caught.ok, false);
assert.equal(caught.kind, 'audit-failure');

const smokeOk = runSmokeGate(validEngineCode, ce => { assert.equal(ce().inc(), 1); });
assert.equal(smokeOk.ok, true);

console.log(`Verified all ${ENGINES.length} external-trial-balance-gate engines, 40-sequence oracles, silent-drift mutants, and non-invasive VM harness semantics offline.`);
