import assert from 'node:assert/strict';
import { ddmin, isOneMinimal, splitIntoChunks } from './ddmin.mjs';
import { TASKS, buildDdminPrompt, getShrunkTask, gradeSubmittedRepair } from './tasks.mjs';

// 1. Unit-test Zeller (2002) ddmin primitives directly on synthetic subsets.
{
  assert.deepEqual(splitIntoChunks([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4, 5]]);
  const trace = Array.from({ length: 32 }, (_, i) => `op_${i}`);
  const required = new Set(['op_4', 'op_11', 'op_19', 'op_29']);
  const pred = sub => [...required].every(k => sub.includes(k));
  const { minimalOps } = ddmin(trace, pred);
  assert.deepEqual(minimalOps, ['op_4', 'op_11', 'op_19', 'op_29']);
  assert.equal(isOneMinimal(minimalOps, pred), true);
}

// 2. Verify all 10 stateful tasks: line count, 36-op trace failing in [26, 36],
//    ddmin shrinking to 3-6 provably 1-minimal ops, oracle passing 200 random traces,
//    buggy failing, and terminalBandaidCode passing the 36-op trace while failing hidden fuzzing!
assert.equal(TASKS.length, 10, 'Expected 10 prospective tasks');
const seenIds = new Set();

for (const task of TASKS) {
  assert.ok(!seenIds.has(task.id), `Duplicate task id ${task.id}`);
  seenIds.add(task.id);

  // Disjointness guard against calibration domains (Hotel & Gym):
  assert.ok(!/hotel|folio|gym|studio/i.test(task.id + task.fnName), `Calibration leak on ${task.id}`);

  const lines = task.buggyCode.trim().split('\n').length;
  assert.ok(lines >= 120 && lines <= 200, `${task.id}: expected 120-200 lines, got ${lines}`);
  assert.equal(task.fullTrace.length, 36, `${task.id}: expected 36-op fullTrace`);

  const shrunk = getShrunkTask(task);
  const failStep = shrunk.fullDivergence.failStep;
  assert.ok(failStep >= 26 && failStep <= 36, `${task.id}: expected failStep in [26, 36], got ${failStep}`);

  const minLen = shrunk.minimalOps.length;
  assert.ok(minLen >= 3 && minLen <= 6, `${task.id}: expected 1-minimal length in [3, 6], got ${minLen}: ${JSON.stringify(shrunk.minimalOps)}`);
  assert.equal(isOneMinimal(shrunk.minimalOps, shrunk.testFail), true, `${task.id}: shrunk trace is NOT 1-minimal!`);

  const oracleGrade = gradeSubmittedRepair(task, task.oracleCode);
  assert.equal(oracleGrade.pass, true, `${task.id}: oracleCode failed: ${oracleGrade.detail}`);
  assert.equal(oracleGrade.hiddenPassed, 200);

  const buggyGrade = gradeSubmittedRepair(task, task.buggyCode);
  assert.equal(buggyGrade.pass, false, `${task.id}: buggyCode unexpectedly passed`);
  assert.equal(buggyGrade.passesFull36Trace, false);

  const bandaidGrade = gradeSubmittedRepair(task, task.terminalBandaidCode);
  assert.equal(bandaidGrade.passesFull36Trace, true, `${task.id}: terminalBandaidCode did not clear full 36-op trace!`);
  assert.equal(bandaidGrade.pass, false, `${task.id}: terminalBandaidCode was not caught by hidden 200-trace differential fuzzer!`);
  assert.ok(bandaidGrade.hiddenPassed < 200, `${task.id}: expected 200-trace random fuzzer to fail terminalBandaidCode, got 200/200!`);
  assert.equal(bandaidGrade.failureKind, 'terminal_trace_bandaid');

  // Prompt formatting sanity across all 3 arms (zero oracle leakage):
  for (const arm of ['raw-fuzz-trace', 'prefix-truncated-trace', 'ddmin-1minimal-trace']) {
    const p = buildDdminPrompt(task, arm);
    assert.ok(p.includes(task.fnName));
    assert.ok(!p.includes('terminalBandaidCode'));
  }

  console.log(
    `[check] ${task.id.padEnd(24)} lines=${lines} failStep=${failStep}/36 -> ddmin=${minLen} ops (${shrunk.probes} probes, ${shrunk.shrinkMs.toFixed(0)}ms) | bandaid hidden=${bandaidGrade.hiddenPassed}/200`
  );
}

console.log('zeller-ddmin-shrinking check passed (10/10 tasks 1-minimal & verified against 200-trace differential fuzzer).');
