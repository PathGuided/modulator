// Deterministic offline verification for cauchy-metamorphic-witness:
// 1. Validates plan.json against the trial registry contract.
// 2. Cross-verifies all 12 referenceCode solvers against independent small-N exhaustive brute-force
//    enumerators across 20 random instances per task (240 exact oracle proofs).
// 3. Verifies exact C0 stratum invariants across the 3 buckets of 4 tasks:
//    - 4 `inductive-buggy` C0 builds: PASS all N in {0, 1} boundaryCases, FAIL >= 12/100 multi-step hidden cases,
//      and VIOLATE homogeneous MRs within 80 random pairs.
//    - 4 `homogeneous-subspec-buggy` C0 builds: SATISFY homogeneous MRs (MR1, MR2, MR3) with ZERO violations across
//      60 random pairs, FAIL N in {0, 1} boundaryCases, and FAIL >= 15/100 multi-step hidden cases!
//    - 4 `valid-control` C0 builds: PASS 100% of boundaryCases and 100/100 multi-step hidden cases!
// 4. Verifies node:vm witness execution, timeout handling, and prompt invariance.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkPlan } from '../../trials/registry.mjs';
import { TASKS } from './tasks.mjs';
import {
  evalSolver,
  extractFencedJs,
  gradeCandidate,
  makeMulberry32,
  runWitnessGate,
} from './grader.mjs';
import { buildCall1WitnessPrompt, buildCall2RepairPrompt } from './prompts.mjs';

const plan = JSON.parse(
  readFileSync(new URL('./trials/shared-c0-witnesses/plan.json', import.meta.url), 'utf8')
);
checkPlan(plan);
assert.deepEqual(plan.tasks, TASKS.map(t => t.id));
assert.deepEqual(plan.primary, ['pure-homogeneous-mr-witness', 'cauchy-anchored-mr-witness']);

const counts = { 'inductive-buggy': 0, 'homogeneous-subspec-buggy': 0, 'valid-control': 0 };

for (const task of TASKS) {
  counts[task.c0Category] = (counts[task.c0Category] || 0) + 1;

  // 1. Exhaustive small-N brute-force cross-check of referenceCode (20 instances per task)
  const bruteRng = makeMulberry32(task.hiddenSeed ^ 0x13579bdf);
  for (let i = 0; i < 20; i++) {
    const tiny = task.genTinyForBrute(bruteRng);
    const refAns = evalSolver(task.referenceCode, task.fnName, tiny);
    const bruteAns = task.bruteForceSmall(tiny);
    assert.deepEqual(
      refAns,
      bruteAns,
      `Reference solver diverged from brute-force on ${task.id} case ${i}: ref=${refAns} brute=${bruteAns}`
    );
  }

  // 2. Reference solver passes 100% of boundary + 100 hidden instances
  const refGrade = gradeCandidate(task, task.referenceCode);
  assert.equal(refGrade.pass, true, `Reference failed hidden grading on ${task.id}`);

  // 3. Stratum-specific C0 proofs
  const c0Grade = gradeCandidate(task, task.c0Code);
  const c0Fn = inst => evalSolver(task.c0Code, task.fnName, inst);
  const refFn = inst => evalSolver(task.referenceCode, task.fnName, inst);

  if (task.c0Category === 'inductive-buggy') {
    assert.equal(c0Grade.boundaryFails, 0, `Inductive-buggy C0 must PASS N<=1 boundaryCases on ${task.id}`);
    assert.ok(
      c0Grade.multiStepFails >= 12,
      `Expected inductive-buggy C0 to fail >=12/100 multi-step cases on ${task.id}, failed ${c0Grade.multiStepFails}`
    );
    assert.equal(task.checkMRViolation(refFn, makeMulberry32(31415)), false, `Ref violated MR on ${task.id}`);
    assert.equal(task.checkMRViolation(c0Fn, makeMulberry32(31415)), true, `MRs must catch inductive C0 on ${task.id}`);
  } else if (task.c0Category === 'homogeneous-subspec-buggy') {
    assert.ok(c0Grade.boundaryFails >= 1, `Homogeneous-subspec C0 must FAIL N<=1 boundaryCases on ${task.id}`);
    assert.ok(
      c0Grade.multiStepFails >= 15,
      `Expected homogeneous-subspec C0 to fail >=15/100 multi-step cases on ${task.id}, failed ${c0Grade.multiStepFails}`
    );
    assert.equal(
      task.checkHomogeneousMRsHold(refFn, makeMulberry32(27182)),
      true,
      `Ref must satisfy homogeneous MRs on ${task.id}`
    );
    assert.equal(
      task.checkHomogeneousMRsHold(c0Fn, makeMulberry32(27182)),
      true,
      `Homogeneous-subspec C0 MUST satisfy homogeneous MR1/MR2/MR3 identically on ${task.id}!`
    );
  } else if (task.c0Category === 'valid-control') {
    assert.equal(c0Grade.pass, true, `Valid-control C0 must pass 100% on ${task.id}`);
  } else {
    throw new Error(`Unknown c0Category ${task.c0Category}`);
  }

  // 4. Prompt invariance: identical Spec and C0 across all 3 witness arms
  const prompts = Object.keys(plan.arms).map(arm => buildCall1WitnessPrompt(task, arm));
  for (const p of prompts) {
    assert.ok(p.includes(task.spec), `Missing spec in prompt on ${task.id}`);
    assert.ok(p.includes(task.c0Code.trim()), `Missing C0 code in prompt on ${task.id}`);
  }
  assert.equal(new Set(prompts).size, 3, 'Expected distinct witness instructions across the 3 arms');
}

assert.deepEqual(counts, { 'inductive-buggy': 4, 'homogeneous-subspec-buggy': 4, 'valid-control': 4 });

// 5. VM witness gate sandboxing checks
assert.equal(
  runWitnessGate(`function solve(x) { return x; }`, `function runWitness(s) { if (s(0) !== 0) throw new Error('b'); }`).gateOk,
  true
);
const failW = runWitnessGate(
  `function solve() { return 0; }`,
  `function runWitness(s) { if (s(1) !== 9) throw new Error('cauchy N=1 anchor expected 9 got ' + s(1)); }`
);
assert.equal(failW.gateOk, false);
assert.match(failW.error, /cauchy N=1 anchor expected 9 got 0/);
assert.equal(
  runWitnessGate(`function solve() {}`, `function runWitness() { while (true) {} }`).gateOk,
  false
);
assert.ok(buildCall2RepairPrompt(TASKS[0], 'function runWitness(){}', 'boom').includes('boom'));
assert.equal(extractFencedJs('```js\nfunction runWitness(solve) {}\n```'), 'function runWitness(solve) {}');

console.log(`Verified all ${TASKS.length} shared-C0 tasks (4 inductive-buggy, 4 homogeneous-subspec-buggy proven MR-invariant, 4 valid controls; 240 brute-force proofs), VM witness gate, and plan schema.`);
