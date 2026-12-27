// Deterministic offline verification for petri-place-invariants:
// 1. Validates plan.json against the trial registry contract.
// 2. Executes all 10 reference workflow oracles across 80 seeded 24-step traces each (800 traces total),
//    asserting every trace satisfies all non-negative place bounds and closed linear/weighted P-invariants.
// 3. Verifies fault classification (negative_place, p_invariant_violation, runtime_throw, transition_mismatch)
//    via synthetic partial-grab siphon, negative-place, and throw decoys, plus prompt distinctness.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkPlan } from '../../trials/registry.mjs';
import { TASKS } from './tasks.mjs';
import {
  evalWorkflowFn,
  extractFencedJs,
  gradeWorkflowSubmission,
  makeMulberry32,
} from './grader.mjs';
import { buildWorkflowPrompt } from './prompts.mjs';

const plan = JSON.parse(
  readFileSync(new URL('./trials/multi-token-workflow-conservation/plan.json', import.meta.url), 'utf8')
);
checkPlan(plan);
assert.deepEqual(plan.tasks, TASKS.map(t => t.id));
assert.deepEqual(plan.primary, ['workflow-consistency-advice', 'petri-incidence-firing']);
assert.equal(plan.budgetUsd, 0.16);

for (const task of TASKS) {
  // 1. Reference oracle passes 80/80 traces and satisfies closed linear P-invariants on every trace
  const rng = makeMulberry32(task.hiddenSeed);
  for (let i = 0; i < 80; i++) {
    const inp = task.genTrace(rng, i);
    const out = evalWorkflowFn(task.oracleCode, task.fnName, inp);
    assert.ok(Array.isArray(out.responses) && out.state, `Malformed oracle output on ${task.id}`);
    assert.equal(
      task.checkPInvariants(out.state, out.state, inp),
      true,
      `Oracle violated closed linear P-invariant on ${task.id} trace ${i}`
    );
  }

  const oracleGrade = gradeWorkflowSubmission(task, task.oracleCode);
  assert.equal(oracleGrade.pass, true, `Oracle failed self-grading on ${task.id}`);
  assert.equal(oracleGrade.primaryFault, 'pass');

  // 2. Prompt invariance: identical domain spec across all 3 arms, no Petri leakage in direct/advice
  const pDirect = buildWorkflowPrompt(task, 'direct');
  const pAdvice = buildWorkflowPrompt(task, 'workflow-consistency-advice');
  const pPetri = buildWorkflowPrompt(task, 'petri-incidence-firing');
  assert.ok(!pDirect.includes('Petri') && !pAdvice.includes('Petri'));
  assert.ok(pPetri.includes('Petri Net') && pPetri.includes('P-Invariant'));
  assert.equal(new Set([pDirect, pAdvice, pPetri]).size, 3);
}

// 3. Verify fault classifier distinguishes p_invariant_violation, negative_place, runtime_throw, and transition_mismatch
const t0 = TASKS[0];
const leakDecoy = t0.oracleCode.replace(
  `units.available[cmd.sku] += (totalU - cmd.damagedUnits);`,
  `units.available[cmd.sku] += Math.max(0, totalU - cmd.damagedUnits - 1);`
);
assert.equal(gradeWorkflowSubmission(t0, leakDecoy).primaryFault, 'p_invariant_violation');

const negDecoy = t0.oracleCode.replace(
  `return { responses, state: { cases, units, totes, casesReceived } };`,
  `totes.idle = -1; return { responses, state: { cases, units, totes, casesReceived } };`
);
assert.equal(gradeWorkflowSubmission(t0, negDecoy).primaryFault, 'negative_place');

const throwDecoy = `function ${t0.fnName}() { const x = 1; x = 2; return x; }`;
assert.equal(gradeWorkflowSubmission(t0, throwDecoy).primaryFault, 'runtime_throw');

const mismatchDecoy = t0.oracleCode.replace(
  `responses.push({ ok: true });`,
  `responses.push({ ok: true, extraFlag: 1 });`
);
assert.equal(gradeWorkflowSubmission(t0, mismatchDecoy).primaryFault, 'transition_mismatch');
assert.equal(extractFencedJs('```javascript\nexport default function f() {}\n```').trim(), 'function f() {}');

console.log(`Verified all ${TASKS.length} multi-place Petri workflow tasks (800 multi-step traces, closed linear P-invariants, fault classifier, and plan schema).`);
