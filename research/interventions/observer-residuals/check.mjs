import assert from 'node:assert/strict';
import {
  diffSnapshotFields,
  formatFirstResidual,
  formatFullTraceDump,
  formatTerminalFailure,
  observeTransitions,
} from './observer.mjs';
import {
  TASKS,
  buildRepairPrompt,
  gradeRepair,
  readTrialJson,
  verifyUnitTests,
} from './tasks.mjs';

// 1. Unit tests for observer.mjs (zero-residual run, runtime throw capture, first-divergence isolation)
{
  let counter = 0;
  const cleanObs = observeTransitions({
    createSystem: () => ({
      inc(n) { counter += n; },
      snapshot() { return { counter }; },
    }),
    operations: [{ op: 'inc', args: [3] }, { op: 'inc', args: [4] }],
    snapshot: s => s.snapshot(),
    invariants: [{
      id: 'INV-MONOTONIC',
      name: 'Non-decreasing counter',
      check(after, before) {
        if (!before) return { ok: true };
        return after.counter >= before.counter
          ? { ok: true }
          : { ok: false, expected: `>=${before.counter}`, actual: after.counter, residual: after.counter - before.counter, detail: 'decreased' };
      },
    }],
  });
  assert.equal(cleanObs.firstResidual, null);
  assert.equal(cleanObs.finalState.counter, 7);

  // Exception capture at step 2 of 3
  const throwObs = observeTransitions({
    createSystem: () => ({
      stepOk() {},
      stepBoom() { throw new Error('boom_at_2'); },
      snapshot() { return { ok: true }; },
    }),
    operations: [{ op: 'stepOk', args: [] }, { op: 'stepBoom', args: [] }, { op: 'stepOk', args: [] }],
    snapshot: s => s.snapshot(),
    invariants: [],
  });
  assert.equal(throwObs.firstResidual.step, 2);
  assert.equal(throwObs.firstResidual.omittedLaterSteps, 1);
  assert.match(throwObs.firstResidual.residual.detail, /boom_at_2/);
}

// 2. Verify all 8 tasks against plan, line bounds, unit tests, first-residual timing, and oracle/buggy grading
const plan = readTrialJson('plan');
assert.deepEqual(plan.tasks, TASKS.map(t => t.id));
assert.equal(TASKS.length, 8);

for (const task of TASKS) {
  assert.ok(
    task.buggyLineCount >= 70 && task.buggyLineCount <= 115,
    `${task.id}: expected 70-115 lines, got ${task.buggyLineCount}`
  );
  assert.equal(task.ops24.length, 24, `${task.id}: expected 24 integration steps`);

  // Both oracle and buggy pass the 2 provided happy-path unit tests!
  verifyUnitTests(task, task.oracleCode);
  verifyUnitTests(task, task.buggyCode);

  // Buggy triggers first non-zero innovation residual at an intermediate step t* in 6..14
  const fr = task.buggyRun.firstResidual;
  assert.notEqual(fr, null, `${task.id}: buggy implementation must trigger an observer residual`);
  assert.ok(
    fr.step >= 6 && fr.step <= 14,
    `${task.id}: expected first residual step in 6..14, got ${fr.step}`
  );

  // Terminal step-24 state must genuinely differ from expectedFinalState across >=2 fields
  const terminalDiffs = diffSnapshotFields(task.expectedFinalState, task.buggyRun.finalState);
  assert.ok(
    terminalDiffs.length >= 2,
    `${task.id}: expected >=2 corrupted terminal fields at step 24, got ${terminalDiffs.length}`
  );

  // Prompt ordering & token compact properties: full-trace-dump >> first-residual > terminal-error
  const pTerm = buildRepairPrompt(task.id, 'terminal-error');
  const pFull = buildRepairPrompt(task.id, 'full-trace-dump');
  const pRes = buildRepairPrompt(task.id, 'first-residual');
  assert.ok(pFull.length > pRes.length && pRes.length > pTerm.length);
  assert.ok(
    task.toolOutputs['first-residual'].length < task.toolOutputs['full-trace-dump'].length * 0.45,
    `${task.id}: first-residual output should be <45% of full-trace-dump size`
  );

  // Verify grader marks oracle as P, buggy as F, cutoff as C, garbage as I, and unit-test-breaking code as F
  assert.equal(gradeRepair(task.id, '```js\n' + task.oracleCode + '\n```', false).mark, 'P');
  assert.equal(gradeRepair(task.id, '```js\n' + task.buggyCode + '\n```', false).mark, 'F');
  assert.equal(gradeRepair(task.id, '```js\n' + task.oracleCode + '\n```', true).mark, 'C');
  assert.equal(gradeRepair(task.id, 'no code block here', false).mark, 'I');
  assert.equal(gradeRepair(task.id, '```js\nfunction wrongName() {}\n```', false).mark, 'I');
}

const escrow = TASKS.find(t => t.id === 'escrow-slash');
assert.equal(gradeRepair(escrow.id, escrow.oracleCode).mark, 'I');
const brokenFunding = escrow.oracleCode.replace('const total = amount', 'if (initialSupply === 500) return false; const total = amount');
assert.equal(gradeRepair(escrow.id, '```js\n' + brokenFunding + '\n```').failureKind, 'broke_unit_tests');

// Conservation and matching aggregates alone can hide invalid bounds.
for (const [id, changes] of [
  ['escrow-slash', { feeVault: -1, walletAvail: 1 }],
  ['shard-rebalance', { nodePinnedSum: 1, tenantPinnedSum: 1 }],
  ['shard-rebalance', { nodePinnedSum: -1, tenantPinnedSum: -1 }],
  ['wal-compactor', { checkpointLsn: -1 }],
]) {
  const task = TASKS.find(t => t.id === id);
  const state = { ...task.buggyRun.initialState, ...changes };
  const result = task.invariants.find(inv => inv.id === 'INV-2').check(state);
  assert.equal(result.ok, false, id);
  assert.notEqual(result.residual, 0, id);
}

console.log('observer-residuals check.mjs: all observer unit tests, 8 stateful task invariants, unit tests, and node:vm graders passed.');
