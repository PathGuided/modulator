// Deterministic offline verification for executed-metamorphic-fuzz:
// 1. Validates plan.json against the trial registry contract.
// 2. Cross-verifies all 8 referenceCode solvers against independent small-N exhaustive brute-force
//    enumerators across 25 random instances per task (200 exact oracle proofs).
// 3. Verifies referenceCode passes all 120 hidden instances and satisfies MR1/MR2/MR3 (0 violations).
// 4. Verifies each task's plausibleBuggyCode PASSES the schema example, PASSES 100 random bounds checks
//    (proving random-bounds-fuzz is blind to suboptimal feasibility-preserving bugs!), VIOLATES at least
//    one domain Metamorphic Relation within 80 random pairs, and FAILS the 120-case hidden oracle!
// 5. Verifies decoupled node:vm finish-gate execution, error capture, timeout handling, and prompt invariance.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { checkPlan } from '../../trials/registry.mjs';
import { TASKS } from './tasks.mjs';
import {
  evalSolver,
  extractFencedJs,
  gradeSolverSubmission,
  makeMulberry32,
  runDecoupledFinishGate,
} from './grader.mjs';
import { buildCall1SolvePrompt, buildCall2TestPrompt, buildCall3RepairPrompt } from './prompts.mjs';

const plan = JSON.parse(
  readFileSync(new URL('./trials/oracle-free-engines/plan.json', import.meta.url), 'utf8')
);
checkPlan(plan);
assert.deepEqual(plan.tasks, TASKS.map(t => t.id));
assert.deepEqual(plan.primary, ['random-bounds-fuzz', 'metamorphic-relation-fuzz']);

for (const task of TASKS) {
  // 1. Exhaustive small-N brute-force cross-verification of referenceCode (25 instances per task)
  const bruteRng = makeMulberry32(task.hiddenSeed ^ 0x55aa55aa);
  for (let i = 0; i < 25; i++) {
    const tiny = task.genTinyForBrute(bruteRng);
    const refAns = evalSolver(task.referenceCode, task.fnName, tiny);
    const bruteAns = task.bruteForceSmall(tiny);
    assert.deepEqual(
      refAns,
      bruteAns,
      `Reference solver diverged from exhaustive brute-force on ${task.id} case ${i}: ref=${refAns} brute=${bruteAns}`
    );
  }

  // 2. Reference solver passes 100% of examples + 120 hidden instances
  const refGrade = gradeSolverSubmission(task, task.referenceCode);
  assert.equal(refGrade.pass, true, `Reference failed its own hidden grading on ${task.id}: ${refGrade.reason}`);

  // 3. Plausible suboptimal solver passes example + passes 100 random bounds checks + fails hidden oracle
  const bugGrade = gradeSolverSubmission(task, task.plausibleBuggyCode);
  assert.equal(bugGrade.exampleOk, true, `Plausible buggy solver must pass schema example on ${task.id}`);
  assert.equal(bugGrade.pass, false, `Plausible buggy solver must fail hidden oracle on ${task.id}`);
  assert.ok(
    bugGrade.hiddenFails >= 8,
    `Expected plausibleBuggyCode to fail >= 8/120 hidden cases on ${task.id}, failed ${bugGrade.hiddenFails}`
  );

  const boundsRng = makeMulberry32(task.hiddenSeed + 77);
  for (let i = 0; i < 100; i++) {
    const inst = task.genRandom(boundsRng, true);
    const refAns = evalSolver(task.referenceCode, task.fnName, inst);
    const bugAns = evalSolver(task.plausibleBuggyCode, task.fnName, inst);
    assert.equal(task.checkBounds(inst, refAns), true, `Ref bounds check failed on ${task.id}`);
    assert.equal(
      task.checkBounds(inst, bugAns),
      true,
      `Plausible buggy solver must STILL pass random-bounds-fuzz bounds check on ${task.id} (got ${bugAns})`
    );
  }

  // 4. Metamorphic Relations hold on referenceCode (false = 0 violations) and CATCH plausibleBuggyCode (true)!
  const refFn = inst => evalSolver(task.referenceCode, task.fnName, inst);
  const bugFn = inst => evalSolver(task.plausibleBuggyCode, task.fnName, inst);
  assert.equal(
    task.checkMRViolation(refFn, makeMulberry32(424242)),
    false,
    `Reference solver violated an MR on ${task.id}`
  );
  assert.equal(
    task.checkMRViolation(bugFn, makeMulberry32(424242)),
    true,
    `Metamorphic relation fuzzing MUST catch plausibleBuggyCode on ${task.id}`
  );

  // 5. Prompt invariance: Call 1 prompt is identical across arms; Call 2 prompts share identical spec + code
  const c1 = buildCall1SolvePrompt(task);
  assert.ok(c1.includes(task.spec));
  const c2Prompts = Object.keys(plan.arms).map(arm => buildCall2TestPrompt(task, arm, task.referenceCode));
  for (const p of c2Prompts) {
    assert.ok(p.includes(task.spec), `Missing spec in Call 2 prompt on ${task.id}`);
    assert.ok(p.includes(task.referenceCode.trim()), `Missing candidate code in Call 2 prompt on ${task.id}`);
  }
  assert.equal(new Set(c2Prompts).size, 3, 'Expected distinct Call-2 harness instructions across the 3 arms');
}

// 6. Decoupled finish-gate VM sandbox verification
const okGate = runDecoupledFinishGate(
  `function solve(x) { return x * 2; }`,
  `function runTests(solve) { if (solve(5) !== 10) throw new Error('bad'); }`,
  'solve'
);
assert.equal(okGate.gateOk, true);

const failGate = runDecoupledFinishGate(
  `function solve(x) { return x + 2; }`,
  `function runTests(solve) { if (solve(5) !== 10) throw new Error('MR2 scaling mismatch: got ' + solve(5)); }`,
  'solve'
);
assert.equal(failGate.gateOk, false);
assert.match(failGate.error, /MR2 scaling mismatch: got 7/);

const loopGate = runDecoupledFinishGate(
  `function solve(x) { return x; }`,
  `function runTests() { while (true) {} }`,
  'solve'
);
assert.equal(loopGate.gateOk, false);

const missingGate = runDecoupledFinishGate(`function solve(x) { return x; }`, `const noop = 1;`, 'solve');
assert.equal(missingGate.gateOk, false);
assert.match(missingGate.error, /Missing function runTests/);

assert.ok(buildCall3RepairPrompt(TASKS[0], 'function solve(){}', 'function runTests(){}', 'err').includes('err'));
assert.equal(extractFencedJs('```js\nfunction runTests(solve) {}\n```'), 'function runTests(solve) {}');
assert.equal(isDeepStrictEqual({ a: 1 }, { a: 1 }), true);

console.log(`Verified all ${TASKS.length} optimization engines (200 exhaustive brute-force proofs, bounds-blind suboptimal decoys caught by MRs), VM finish gate, and plan schema.`);
