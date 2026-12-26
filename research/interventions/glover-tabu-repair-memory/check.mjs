// Deterministic offline verification for glover-tabu-repair-memory:
// 1. Validates plan.json against the trial registry contract.
// 2. Verifies all 10 coupled-constraint repair tasks:
//    - oracleCode passes 100% of publicProbes (6/6) and 100/100 seeded hidden vectors (1,060 oracle checks).
//    - c0Code passes Smoke_1, Smoke_2, Probe_B1, Probe_B2, Probe_C and FAILS Probe_A (fail-fast stops at Probe_A),
//      plus fails >= 8/100 hidden vectors.
//    - oscillatingPatch1 PASSES Smoke_1, Smoke_2, and Probe_A, and FAILS Probe_B1 (proving every task contains a
//      genuine coupled Probe_A <-> Probe_B1 local-fix trap!).
// 3. Verifies buildGloverTabuLedger ($0-LLM syndrome matrix + compact diff), single-realm IIFE isolation,
//    require('assert') shim, and prompt builders.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkPlan } from '../../trials/registry.mjs';
import { TASKS } from './tasks.mjs';
import {
  buildGloverTabuLedger,
  evalIsolatedFn,
  evalSingleProbe,
  extractFencedJs,
  gradeCoupledRepair,
  runFailFastSuite,
} from './grader.mjs';
import {
  buildControlledCodeOnlyTurn2Request,
  buildTurn1RepairPrompt,
  buildTurn2RepairRequest,
} from './prompts.mjs';

const plan = JSON.parse(
  readFileSync(new URL('./trials/coupled-constraint-anti-oscillation/plan.json', import.meta.url), 'utf8')
);
checkPlan(plan);
assert.deepEqual(plan.tasks, TASKS.map(t => t.id));
assert.deepEqual(plan.primary, ['memoryless-charnov-failfast', 'glover-tabu-syndrome-reset']);
assert.equal(plan.budgetUsd, 0.16);

const planTurn2 = JSON.parse(
  readFileSync(new URL('./trials/code-only-turn2-oscillation/plan.json', import.meta.url), 'utf8')
);
checkPlan(planTurn2);
assert.deepEqual(planTurn2.tasks, TASKS.map(t => t.id));
assert.equal(planTurn2.budgetUsd, 0.09);

for (const task of TASKS) {
  assert.equal(task.publicProbes.length, 6, `Expected 6 public probes on ${task.id}`);
  assert.notEqual(task.c0Code, task.oracleCode, `c0Code equals oracleCode on ${task.id}`);
  assert.notEqual(task.oscillatingPatch1, task.oracleCode, `oscillatingPatch1 equals oracleCode on ${task.id}`);
  assert.notEqual(task.oscillatingPatch1, task.c0Code, `oscillatingPatch1 equals c0Code on ${task.id}`);

  // 1. Oracle passes 6/6 public + 100/100 hidden
  const oracleGrade = gradeCoupledRepair(task, task.oracleCode);
  assert.equal(
    oracleGrade.pass,
    true,
    `Oracle failed on ${task.id}: pub=${oracleGrade.publicFails} hid=${oracleGrade.hiddenFails}`
  );

  // 2. C0 fails ONLY Probe_A among the 6 public probes (so fail-fast stops at Probe_A!) and fails >= 8 hidden cases
  for (const probe of task.publicProbes) {
    const r = evalSingleProbe(task, task.c0Code, probe);
    if (probe.id === 'Probe_A') {
      assert.equal(r.ok, false, `Expected C0 to FAIL Probe_A on ${task.id}`);
    } else {
      assert.equal(r.ok, true, `Expected C0 to PASS ${probe.id} on ${task.id}, got ${JSON.stringify(r.actual)}`);
    }
  }
  const ff0 = runFailFastSuite(task, task.c0Code);
  assert.equal(ff0.allPass, false);
  assert.equal(ff0.failure.probeId, 'Probe_A');
  const c0Grade = gradeCoupledRepair(task, task.c0Code);
  assert.ok(c0Grade.hiddenFails >= 8, `Expected C0 to fail >= 8/100 hidden vectors on ${task.id}, failed ${c0Grade.hiddenFails}`);

  // 3. oscillatingPatch1 passes Smoke_1, Smoke_2, Probe_A, and fails Probe_B1 on fail-fast runner!
  const ff1 = runFailFastSuite(task, task.oscillatingPatch1);
  assert.equal(ff1.allPass, false, `Expected oscillatingPatch1 to fail public suite on ${task.id}`);
  assert.equal(
    ff1.failure.probeId,
    'Probe_B1',
    `Expected oscillatingPatch1 to pass Smoke_1, Smoke_2, Probe_A and stop at Probe_B1 on ${task.id}, stopped at ${ff1.failure.probeId}`
  );

  // 4. Verify $0-LLM Glover Tabu Syndrome Ledger records Attempt 0 [Probe_A: FAIL | Probe_B1: PASS]
  //    and Attempt 1 [Probe_A: PASS | Probe_B1: FAIL]
  const ledger = buildGloverTabuLedger(task, task.oscillatingPatch1, ff0, ff1);
  assert.match(ledger, /Attempt 0 \(initial module\): \[Probe_A: FAIL .* \| Probe_B1: PASS\]/);
  assert.match(ledger, /Attempt 1 \(current module\): \[Probe_A: PASS \| Probe_B1: FAIL/);

  // 5. Verify Turn-1 prompt identity and Turn-2 arm separation
  const p1 = buildTurn1RepairPrompt(task, ff0);
  assert.ok(p1.includes(task.spec.trim()) && p1.includes('Probe_A'));
  const reqFull = buildTurn2RepairRequest({
    arm: 'full-history-failfast',
    task,
    turn1Prompt: p1,
    call1RawText: '```js\n' + task.oscillatingPatch1 + '\n```',
    patch1Code: task.oscillatingPatch1,
    ff0,
    ff1,
  });
  assert.equal(reqFull.messages.length, 3);

  const reqMem = buildTurn2RepairRequest({
    arm: 'memoryless-charnov-failfast',
    task,
    turn1Prompt: p1,
    call1RawText: '',
    patch1Code: task.oscillatingPatch1,
    ff0,
    ff1,
  });
  assert.ok(!reqMem.prompt.includes('Probe_A'), 'Memoryless reset must not retain Probe_A when fail-fast stops at Probe_B1');

  const reqTabu = buildTurn2RepairRequest({
    arm: 'glover-tabu-syndrome-reset',
    task,
    turn1Prompt: p1,
    call1RawText: '',
    patch1Code: task.oscillatingPatch1,
    ff0,
    ff1,
  });
  assert.ok(reqTabu.prompt.includes('Probe_A') && reqTabu.prompt.includes('Probe_B1') && reqTabu.prompt.includes('TABU'));

  const cFull = buildControlledCodeOnlyTurn2Request('full-history-failfast', task);
  assert.equal(cFull.messages.length, 3);
  const cMem = buildControlledCodeOnlyTurn2Request('memoryless-charnov-failfast', task);
  assert.ok(!cMem.prompt.includes('Probe_A'));
  const cTabu = buildControlledCodeOnlyTurn2Request('glover-tabu-syndrome-reset', task);
  assert.ok(cTabu.prompt.includes('Probe_A') && cTabu.prompt.includes('Probe_B1') && cTabu.prompt.includes('TABU'));
}

// 6. Verify require('assert') shim and single-realm deepEqual inside evalIsolatedFn
const shimOut = evalIsolatedFn(
  `const assert = require('assert'); function f(x) { assert.deepStrictEqual({ a: [1, 2] }, JSON.parse('{"a":[1,2]}')); return x + 1; }`,
  'f',
  41
);
assert.equal(shimOut, 42);
assert.equal(extractFencedJs('```js\nexport function f(x) { return x; }\n```').trim(), 'function f(x) { return x; }');

console.log(`Verified all ${TASKS.length} coupled-constraint repair tasks (1,060 oracle proofs, 10 C0 Probe_A fail-fast triggers, 10 Probe_A<->Probe_B1 oscillation decoys, Glover Tabu ledger, and plan schema).`);
