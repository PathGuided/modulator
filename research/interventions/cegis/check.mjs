import assert from 'node:assert/strict';
import {
  SERVICES,
  ARM_GUIDANCE,
  ddmin,
  buildTurn1Prompt,
  buildCEGISPrompt,
  buildGenericRepairPrompt,
  extractJsCode,
  readTrialJson,
} from './services.mjs';

const plan = readTrialJson('plan');
assert.deepEqual(SERVICES.map(s => s.id), plan.tasks, 'SERVICES order must match plan.tasks');
assert.deepEqual(Object.keys(ARM_GUIDANCE), Object.keys(plan.arms), 'ARM_GUIDANCE must match plan.arms');

// --- Delta-debugging verification ---
// Array minimization: [1,2,3,4,5] where test fails if sum > 5
{
  const testFn = (arr) => arr.reduce((a, b) => a + b, 0) > 5;
  const result = ddmin(testFn, [1, 2, 3, 4, 5], true);
  assert.ok(result, 'ddmin should find a minimal failing input');
  assert.ok(testFn(result), 'Minimized input should still fail');
  assert.ok(result.length < 5, 'Minimized input should be shorter');
}

// String minimization: test fails if string contains 'a' and length > 2
{
  const testFn = (s) => s.includes('a') && s.length > 2;
  const result = ddmin(testFn, 'aaabbb', false);
  assert.ok(result, 'ddmin should find minimal string');
  assert.ok(testFn(result), 'Minimized string should still fail');
  assert.ok(result.length < 6, 'Minimized string should be shorter');
}

// --- Service verification ---
for (const svc of SERVICES) {
  // Oracle passes all tests
  const oracleResult = await svc.findCounterexamples(svc.oracleCode);
  assert.equal(oracleResult.ok, true, `${svc.id}: oracle should pass: ${JSON.stringify(oracleResult)}`);
  assert.equal(oracleResult.counterexamples.length, 0, `${svc.id}: oracle has counterexamples`);

  // Build prompts
  const p1 = buildTurn1Prompt(svc);
  assert.ok(p1.includes(svc.spec), `${svc.id}: Turn 1 prompt missing spec`);

  // CEGIS prompt with mock counterexample
  const mockCE = svc.inputType === 'stateful'
    ? [{ ops: [['set', 'a', 1]], expected: 1, actual: 2 }]
    : [{ input: [[1, 2], 2], expected: 0, actual: -1, minimized: true, originalInput: [[1, 2, 3], 2] }];
  const pCegis = buildCEGISPrompt(svc, 'function createModule() {}', mockCE, 1);
  assert.ok(pCegis.includes('Counterexample') || pCegis.includes('counterexample'), `${svc.id}: CEGIS prompt missing counterexample section`);
  assert.ok(pCegis.includes('Expected'), `${svc.id}: CEGIS prompt missing expected value`);

  // Generic prompt
  const pGeneric = buildGenericRepairPrompt(svc, 'function createModule() {}', ['CHK-1', 'CHK-2'], 1);
  assert.ok(pGeneric.includes('CHK-1'), `${svc.id}: Generic prompt missing check IDs`);
  assert.ok(!pGeneric.includes('Expected:'), `${svc.id}: Generic prompt should not have expected values`);

  // extractJsCode
  const extracted = extractJsCode('```js\n' + svc.oracleCode + '\n```');
  assert.ok(extracted.includes('createModule'), `${svc.id}: extractJsCode failed`);
}

console.log(`OK: ${SERVICES.length} CEGIS services verified.`);
console.log('Delta-debugging minimization verified for arrays and strings.');
for (const svc of SERVICES) {
  console.log(`  ${svc.id}: ${svc.testCases.length} test cases, inputType=${svc.inputType}`);
}
