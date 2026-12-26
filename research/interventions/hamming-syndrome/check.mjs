import assert from 'node:assert/strict';
import {
  SERVICES,
  hammingPools,
  decodeFaultyIndex,
  individualTesting,
  hammingPooledTesting,
  loadModuleFactory,
  buildPrompt,
  extractJsCode,
  readTrialJson,
} from './services.mjs';

const plan = readTrialJson('plan');
assert.deepEqual(SERVICES.map(s => s.id), plan.tasks, 'SERVICES order must match plan.tasks');

// --- Hamming pool construction ---
// For N=8, we need 3 bit pools + 1 parity pool = 4 pools
{
  const pools = hammingPools(8);
  assert.equal(pools.length, 4, 'N=8 should need 4 pools (3 bit + 1 parity)');
  assert.deepEqual(pools[0], [1, 3, 5, 7]);           // bit 0
  assert.deepEqual(pools[1], [2, 3, 6, 7]);           // bit 1
  assert.deepEqual(pools[2], [4, 5, 6, 7]);           // bit 2
  assert.deepEqual(pools[3], [0, 1, 2, 3, 4, 5, 6, 7]); // parity (all)
}

// For N=4, we need 2 bit pools + 1 parity = 3 pools
{
  const pools = hammingPools(4);
  assert.equal(pools.length, 3, 'N=4 should need 3 pools (2 bit + 1 parity)');
  assert.deepEqual(pools[0], [1, 3]);
  assert.deepEqual(pools[1], [2, 3]);
  assert.deepEqual(pools[2], [0, 1, 2, 3]);
}

// --- Decode logic (with parity pool as last element) ---
// Format: [bit0, bit1, bit2, parity]
// Parity=true means all pass → no fault (-1)
// Parity=false means fault → decode from bit pools
{
  // Function 0 (000): all bit pools pass, parity fails → index 0
  assert.equal(decodeFaultyIndex([true, true, true, false], 8), 0);
  // Function 1 (001): bit0 fails, parity fails → index 1
  assert.equal(decodeFaultyIndex([false, true, true, false], 8), 1);
  // Function 2 (010): bit1 fails, parity fails → index 2
  assert.equal(decodeFaultyIndex([true, false, true, false], 8), 2);
  // Function 3 (011): bit0+bit1 fail, parity fails → index 3
  assert.equal(decodeFaultyIndex([false, false, true, false], 8), 3);
  // Function 4 (100): bit2 fails, parity fails → index 4
  assert.equal(decodeFaultyIndex([true, true, false, false], 8), 4);
  // Function 5 (101): bit0+bit2 fail, parity fails → index 5
  assert.equal(decodeFaultyIndex([false, true, false, false], 8), 5);
  // Function 6 (110): bit1+bit2 fail, parity fails → index 6
  assert.equal(decodeFaultyIndex([true, false, false, false], 8), 6);
  // Function 7 (111): all bit pools fail, parity fails → index 7
  assert.equal(decodeFaultyIndex([false, false, false, false], 8), 7);
  // All pass (parity=true) → no fault
  assert.equal(decodeFaultyIndex([true, true, true, true], 8), -1);
}

// --- End-to-end: create buggy modules and verify localization ---
const svc = SERVICES[0];
const oracleFactory = loadModuleFactory(svc.oracleCode, svc.sandboxExtra);
const oracleModule = oracleFactory();

// Test 1: Oracle passes individual testing
{
  const result = individualTesting(oracleModule, svc);
  assert.equal(result.allPass, true, 'Oracle should pass individual testing');
  assert.equal(result.testRuns, 8, 'Individual testing should use 8 runs for 8 functions');
}

// Test 2: Oracle passes Hamming pooled testing
{
  const result = hammingPooledTesting(oracleModule, svc);
  assert.equal(result.allPass, true, 'Oracle should pass Hamming pooled testing');
  assert.equal(result.testRuns, 4, 'Hamming pooled should use 4 pool runs when all pass (3 bit + 1 parity)');
}

// A single wrong answer must be localized and confirmed at every position.
for (const [index, name] of svc.functionNames.entries()) {
  const buggyModule = oracleFactory();
  buggyModule[name] = () => 'BUGGY';

  const individual = individualTesting(buggyModule, svc);
  assert.equal(individual.allPass, false, name);
  assert.deepEqual(individual.faultyIndices, [index], name);
  assert.equal(individual.testRuns, 8, name);

  const pooled = hammingPooledTesting(buggyModule, svc);
  assert.equal(pooled.allPass, false, name);
  assert.equal(pooled.decodedIndex, index, name);
  assert.equal(pooled.confirmedIndex, index, name);
  assert.equal(pooled.testRuns, 5, name);
}

// Prompt construction
{
  const prompt = buildPrompt(svc);
  assert.ok(prompt.includes(svc.spec), 'Prompt should include spec');
  const extracted = extractJsCode('```js\n' + svc.oracleCode + '\n```');
  assert.ok(extracted.includes('createModule'), 'extractJsCode should work');
}

console.log(`\nOK: Hamming pooling mechanism verified.`);
console.log(`  - Pool construction correct for N=4 and N=8`);
console.log(`  - Decode logic correct for all 8 indices`);
console.log(`  - End-to-end localization works for single faults in all 8 positions`);
console.log(`  - Efficiency: Hamming uses 5 logical runs vs 8 for individual testing (37.5% reduction)`);
