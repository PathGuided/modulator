// Deterministic offline verification for refinement-model-fuzzing:
// 1. Validates plan.json against the trial registry contract.
// 2. Verifies all 8 tasks' O(log N) reference implementations pass 200 hidden traces AND run the
//    large-N complexity benchmark in <30ms.
// 3. Verifies all 8 tasks' functionally-correct O(N)-per-op naive cheats pass the 200 hidden traces
//    AND deterministically fail the complexity gate.
// 4. Verifies node:vm finish-gate execution, error capture, infinite-loop timeout, and arm prompt isolation.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkPlan } from '../../trials/registry.mjs';
import { TASKS } from './tasks.mjs';
import { extractFencedJs, gradeSubmission, runFinishGate } from './grader.mjs';
import { buildTurn1Prompt } from './prompts.mjs';

const plan = JSON.parse(
  readFileSync(new URL('./trials/stateful-structures/plan.json', import.meta.url), 'utf8')
);
checkPlan(plan);
assert.deepEqual(plan.tasks, TASKS.map(t => t.id));
assert.deepEqual(plan.primary, ['adversarial-hand-tests', 'naive-refinement-fuzz']);

for (const task of TASKS) {
  // 1. Reference O(log N) implementation must pass 200 hidden traces and finish benchmark in <30ms.
  const refGrade = gradeSubmission(task, task.referenceCode);
  assert.equal(refGrade.functionalOk, true, `Reference functional check failed on ${task.id}: ${refGrade.reason}`);
  assert.equal(refGrade.complexityOk, true, `Reference complexity check failed on ${task.id}: ${refGrade.reason}`);
  assert.ok(
    refGrade.benchMs !== null && refGrade.benchMs < 30,
    `Expected reference benchMs < 30ms on ${task.id}, got ${refGrade.benchMs}ms`
  );

  // 2. Naive O(N)-per-op cheat must pass functional oracle (0 functional bugs) and FAIL complexity gate.
  const cheatGrade = gradeSubmission(task, task.naiveCheatCode);
  assert.equal(cheatGrade.functionalOk, true, `Naive cheat functional check failed on ${task.id}: ${cheatGrade.reason}`);
  assert.equal(cheatGrade.complexityOk, false, `Naive cheat MUST fail complexity gate on ${task.id} (${cheatGrade.benchMs}ms)`);
  assert.equal(cheatGrade.failureStage, 'complexity');

  // 3. Prompt invariance: specification block is identical across all 3 arms.
  const prompts = Object.keys(plan.arms).map(arm => buildTurn1Prompt(task, arm));
  for (const p of prompts) {
    assert.ok(p.includes(task.spec), `Missing task spec in prompt for ${task.id}`);
    assert.ok(p.includes(`class ${task.className}`), `Missing class name in prompt for ${task.id}`);
  }
  assert.equal(new Set(prompts).size, 3, 'Expected distinct self-test instructions across the 3 arms');
}

// A one-sided order book can pass without implementing matching. Require
// a successful fill-or-kill trade and an observable nonzero notional.
const book = TASKS.find(t => t.id === 'limit-order-book');
assert.ok(book.genHiddenTraces().some(({ ops }) => {
  const oracle = book.makeOracle();
  let filled = false;
  for (const [method, args] of ops) {
    const result = oracle[method](...args);
    if (method === 'submit' && args[4] === 'FOK' && result > 0) filled = true;
    if (filled && method === 'executedNotional' && result > 0) return true;
  }
  return false;
}), 'Missing successful FOK followed by a notional check');

const tree = TASKS.find(t => t.id === 'subtree-capacity-tree');
assert.ok(tree.genHiddenTraces().some(({ ops }) =>
  ops.some(([method]) => method === 'subtreeMinHeadroom')
), 'Missing minimum headroom query');

// 4. Finish-gate VM sandboxing checks (pass, counterexample throw, infinite-loop timeout, missing runTests).
const passGate = runFinishGate(
  `class Demo { add(a, b) { return a + b; } }\nfunction runTests(Impl) { if (new Impl().add(2, 3) !== 5) throw new Error('bad'); }`,
  'Demo'
);
assert.equal(passGate.gateOk, true);

const failGate = runFinishGate(
  `class Demo { add(a, b) { return a - b; } }\nfunction runTests(Impl) { const g = new Impl().add(2, 3); if (g !== 5) throw new Error('trace0: expected 5 got ' + g); }`,
  'Demo'
);
assert.equal(failGate.gateOk, false);
assert.match(failGate.error, /trace0: expected 5 got -1/);

const loopGate = runFinishGate(
  `class Demo {}\nfunction runTests() { while (true) {} }`,
  'Demo'
);
assert.equal(loopGate.gateOk, false);

const missingTestsGate = runFinishGate(`class Demo {}`, 'Demo');
assert.equal(missingTestsGate.gateOk, false);
assert.match(missingTestsGate.error, /Missing function runTests/);

assert.equal(
  extractFencedJs('Here is code:\n```js\nclass Box {}\nfunction runTests(Impl) {}\n```\n'),
  'class Box {}\nfunction runTests(Impl) {}'
);

console.log(`Verified all ${TASKS.length} stateful data-structure tasks (<30ms reference, O(N) cheat rejected), VM finish gate, and plan schema.`);
