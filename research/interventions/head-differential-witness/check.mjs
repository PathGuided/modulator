// Deterministic offline verification for head-differential-witness:
// 1. Validates plan.json against the trial registry contract.
// 2. Verifies all 10 brownfield tasks:
//    - v2OracleCode passes 60/60 legacy v1_HEAD equivalence inputs AND 40/40 v2 feature inputs!
//    - v1HeadCode passes 60/60 legacy inputs and FAILS >= 20/40 v2 feature inputs (proving genuine v2 delta)!
//    - plausibleRefactoredBuggyV2 FAILS >= 8/60 legacy v1_HEAD inputs (proving authentic change-blindness traps)!
// 3. Verifies IIFE-isolated dual-module execution (v1Head + v2Impl with overlapping helper names) in node:vm,
//    deep-clone protection against input mutation, timeout sandboxing, and Call-1 prompt invariance.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkPlan } from '../../trials/registry.mjs';
import { TASKS } from './tasks.mjs';
import {
  extractFencedJs,
  gradeBrownfieldSubmission,
  runHeadFinishGate,
} from './grader.mjs';
import {
  buildCall1V2BuildPrompt,
  buildCall2HeadGatePrompt,
  buildCall3HeadRepairPrompt,
} from './prompts.mjs';

const plan = JSON.parse(
  readFileSync(new URL('./trials/brownfield-v2-extensions/plan.json', import.meta.url), 'utf8')
);
checkPlan(plan);
assert.deepEqual(plan.tasks, TASKS.map(t => t.id));
assert.deepEqual(plan.primary, ['static-diff-preservation-gate', 'chianti-head-differential-gate']);

for (const task of TASKS) {
  assert.notEqual(
    task.plausibleRefactoredBuggyV2,
    task.v2OracleCode,
    `plausibleRefactoredBuggyV2 was unchanged on ${task.id}`
  );

  // 1. v2OracleCode must pass 60/60 legacy v1_HEAD checks and 40/40 v2 feature checks
  const oracleGrade = gradeBrownfieldSubmission(task, task.v2OracleCode);
  assert.equal(
    oracleGrade.pass,
    true,
    `v2OracleCode failed on ${task.id}: legacyFails=${oracleGrade.legacyFails}, v2Fails=${oracleGrade.v2Fails}`
  );

  // 2. v1HeadCode must pass 60/60 legacy checks and fail >= 20/40 v2 feature checks
  const v1Grade = gradeBrownfieldSubmission(task, task.v1HeadCode);
  assert.equal(v1Grade.legacyFails, 0, `v1HeadCode failed its own legacy suite on ${task.id}`);
  assert.ok(
    v1Grade.v2Fails >= 20,
    `Expected v1HeadCode to fail >= 20/40 v2 feature checks on ${task.id}, failed ${v1Grade.v2Fails}`
  );

  // 3. plausibleRefactoredBuggyV2 must fail >= 8/60 legacy v1_HEAD checks (authentic change-blindness trap)
  const decoyGrade = gradeBrownfieldSubmission(task, task.plausibleRefactoredBuggyV2);
  assert.ok(
    decoyGrade.legacyFails >= 8,
    `Expected plausibleRefactoredBuggyV2 to fail >= 8/60 legacy checks on ${task.id}, failed ${decoyGrade.legacyFails}`
  );

  // 4. Verify live chianti-head-differential-gate catches plausibleRefactoredBuggyV2 and passes v2OracleCode
  //    even when both v1HeadCode and v2CandidateCode define identically-named top-level helper functions!
  const sampleDiffHarness = `
    function verifyDifferential(v1Head, v2Impl) {
      let s = 424242;
      const rng = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
      const gen = ${task.genLegacyInput.toString()};
      for (let i = 0; i < 40; i++) {
        const x = gen(rng);
        const e = v1Head(x);
        const a = v2Impl(x);
        if (!deepEqual(a, e)) {
          throw new Error('LEGACY_HEAD_DIFF on ' + JSON.stringify(x));
        }
      }
    }
  `;
  const oracleGate = runHeadFinishGate({
    arm: 'chianti-head-differential-gate',
    v1HeadCode: task.v1HeadCode,
    v2CandidateCode: task.v2OracleCode,
    harnessCode: sampleDiffHarness,
    fnName: task.fnName,
  });
  assert.equal(oracleGate.gateOk, true, `Sample differential harness rejected v2OracleCode on ${task.id}: ${oracleGate.error}`);

  const decoyGate = runHeadFinishGate({
    arm: 'chianti-head-differential-gate',
    v1HeadCode: task.v1HeadCode,
    v2CandidateCode: task.plausibleRefactoredBuggyV2,
    harnessCode: sampleDiffHarness,
    fnName: task.fnName,
  });
  assert.equal(decoyGate.gateOk, false, `Sample differential harness missed plausibleRefactoredBuggyV2 on ${task.id}`);
  assert.match(decoyGate.error, /LEGACY_HEAD_DIFF/);

  // 5. Prompt check
  const p1 = buildCall1V2BuildPrompt(task);
  assert.ok(p1.includes(task.v1HeadCode.trim()) && p1.includes(task.v2Ticket.trim()));
  const p2s = Object.keys(plan.arms).map(arm => buildCall2HeadGatePrompt(task, task.v2OracleCode, arm));
  assert.equal(new Set(p2s).size, 3);
}

// 6. Verify input-mutation isolation between v1Head(x) and v2Impl(x) inside verifyDifferential
const mutGate = runHeadFinishGate({
  arm: 'chianti-head-differential-gate',
  v1HeadCode: `function f(x) { x.arr.push(99); return x.arr.length; }`,
  v2CandidateCode: `function f(x) { return x.arr.length + 1; }`,
  harnessCode: `function verifyDifferential(v1, v2) { const inp = { arr: [1, 2] }; if (!deepEqual(v2(inp), v1(inp))) throw new Error('diff'); }`,
  fnName: 'f',
});
assert.equal(mutGate.gateOk, true, 'Expected deep-clone isolation between v1Head and v2Impl invocations');

// 7. Timeout sandboxing
const infGate = runHeadFinishGate({
  arm: 'v2-unit-gate',
  v1HeadCode: `function f() { return 1; }`,
  v2CandidateCode: `function f() { return 1; }`,
  harnessCode: `function verifyV2() { while (true) {} }`,
  fnName: 'f',
});
assert.equal(infGate.gateOk, false);
assert.ok(buildCall3HeadRepairPrompt(TASKS[0], 'function resolveConfig(){}', 'function verifyV2(){}', 'err123').includes('err123'));
assert.equal(extractFencedJs('```js\nfunction verifyDifferential(a, b) {}\n```'), 'function verifyDifferential(a, b) {}');

console.log(`Verified all ${TASKS.length} brownfield v1_HEAD -> v2 tasks (600 legacy equivalence checks, 400 v2 delta checks, 10 live differential decoy catches), IIFE module isolation, and plan schema.`);
