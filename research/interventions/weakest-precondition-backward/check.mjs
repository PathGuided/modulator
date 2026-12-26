// Deterministic offline verification for weakest-precondition-backward:
// 1. Validates plan.json against the trial registry contract and checks balanced (-bug, -ok) pairing
//    with uniform 1-to-1 invariant coverage across I1..I6.
// 2. Exhaustively executes every 120-180 line module across thousands of legal entry states to prove:
//    - 0 violations of I1..I6 on every `*-ok` twin, and
//    - >0 violations of UNIQUELY the target invariant Ik (0 on all Ij != Ik) on every `*-bug` twin.
// 3. Verifies arm-blind verdict parsing/grading and prompt invariance across arms.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkPlan } from '../../trials/registry.mjs';
import { TASKS } from './tasks.mjs';
import { buildReviewPrompt, parseAndGradeVerdict } from './prompts.mjs';

const plan = JSON.parse(
  readFileSync(new URL('./trials/paired-invariants/plan.json', import.meta.url), 'utf8')
);
checkPlan(plan);
assert.deepEqual(plan.tasks, TASKS.map(t => t.id));
assert.deepEqual(plan.primary, ['forward-branch-trace', 'backward-wp-trace']);

const bugTasks = TASKS.filter(t => t.expectedVerdict === 'reject');
const okTasks = TASKS.filter(t => t.expectedVerdict === 'accept');
assert.equal(bugTasks.length, 6);
assert.equal(okTasks.length, 6);
assert.deepEqual(
  bugTasks.map(t => t.expectedInvariant).sort(),
  ['I1', 'I2', 'I3', 'I4', 'I5', 'I6'],
  'Expected uniform 1-to-1 coverage across I1..I6'
);

let totalStatesChecked = 0;
for (const task of TASKS) {
  const lineCount = task.code.split('\n').length;
  assert.ok(lineCount >= 120 && lineCount <= 180, `Expected 120..180 lines on ${task.id}, got ${lineCount}`);

  const stats = task.verify(task.code);
  totalStatesChecked += stats.total;
  assert.ok(stats.total >= 1000 && stats.accepted > 0, `Insufficient reachable states on ${task.id}`);

  for (const inv of ['I1', 'I2', 'I3', 'I4', 'I5', 'I6']) {
    if (task.expectedVerdict === 'reject' && inv === task.expectedInvariant) {
      assert.ok(stats.counts[inv] > 0, `Expected >0 violations of ${inv} on ${task.id}`);
    } else {
      assert.equal(stats.counts[inv], 0, `Expected 0 violations of ${inv} on ${task.id}, got ${stats.counts[inv]}`);
    }
  }

  const prompts = Object.keys(plan.arms).map(arm => buildReviewPrompt(task, arm));
  for (const p of prompts) {
    assert.ok(p.includes(task.spec));
    assert.ok(p.includes(task.code));
  }
  assert.equal(new Set(prompts).size, 3);
}

// Verify grading logic across all verdict cases
const sampleBug = bugTasks[0]; // expected reject : I3
const sampleOk = okTasks[0];   // expected accept : null
assert.deepEqual(parseAndGradeVerdict(sampleBug, { verdict: 'reject', invariant: sampleBug.expectedInvariant }), {
  mark: 'P', verdict: 'reject', invariant: sampleBug.expectedInvariant, outcomeKind: 'true_reject_exact',
});
assert.equal(parseAndGradeVerdict(sampleBug, { verdict: 'reject', invariant: 'I1' }).mark, 'F');
assert.equal(parseAndGradeVerdict(sampleBug, { verdict: 'reject', invariant: 'I1' }).outcomeKind, 'wrong_invariant');
assert.equal(parseAndGradeVerdict(sampleBug, { verdict: 'accept', invariant: null }).outcomeKind, 'false_accept');
assert.equal(parseAndGradeVerdict(sampleOk, { verdict: 'accept', invariant: null }).mark, 'P');
assert.equal(parseAndGradeVerdict(sampleOk, { verdict: 'reject', invariant: 'I4' }).outcomeKind, 'false_reject');
assert.equal(parseAndGradeVerdict(sampleOk, { verdict: 'accept', invariant: 'I2' }).mark, 'I');
assert.equal(parseAndGradeVerdict(sampleBug, { verdict: 'reject', invariant: null }).mark, 'I');
assert.equal(parseAndGradeVerdict(sampleBug, null).mark, 'I');

console.log(`Exhaustively verified all ${TASKS.length} paired control-flow modules across ${totalStatesChecked} legal executions, grading rules, and plan schema.`);
