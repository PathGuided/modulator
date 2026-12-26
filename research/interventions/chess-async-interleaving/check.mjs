import assert from 'node:assert/strict';
import { createHostChessScheduler, runAsyncVerifierInVm } from './chess-scheduler.mjs';
import {
  TASKS,
  buildCall1BuildPrompt,
  buildCall2VerifierPrompt,
  buildCall3RepairPrompt,
  gradeAsyncService,
} from './tasks.mjs';

// 1. Unit-test CHESS deferred-promise scheduler primitives (`flushLIFO`, `stepIndex`, `rejectIndex`).
{
  const sched = createHostChessScheduler();
  const order = [];
  const fn = sched.wrap('rpc', x => {
    order.push(x);
    return x * 10;
  });
  const p1 = fn(1);
  const p2 = fn(2);
  assert.equal(sched.pendingCount(), 2);
  await sched.flushLIFO();
  assert.deepEqual(await Promise.all([p1, p2]), [10, 20]);
  assert.deepEqual(order, [2, 1], 'Expected LIFO reverse completion order');

  // Verify leaked unhandled promise rejections inside candidate VM services are trapped cleanly:
  const leakRes = await runAsyncVerifierInVm({
    serviceCode: 'function createLeaky(io) { return { async fire() { io.boom(); return true; } }; }',
    serviceFnName: 'createLeaky',
    verifierCode: 'async function verify(createLeaky, createChessScheduler) { const s = createChessScheduler(); const svc = createLeaky({ boom: s.wrap("b", () => 1) }); await svc.fire(); await s.rejectIndex(0, new Error("leaked_bg_err")); }',
    verifierFnName: 'verify',
    includeChessScheduler: true,
  });
  assert.equal(leakRes.ok, false);
  assert.match(leakRes.error, /UnhandledPromiseRejection.*leaked_bg_err/);
}

// 2. Verify all 10 prospective async concurrency tasks:
//    - disjoint from calibration domains (Print Spooler & FX Quote/Broker)
//    - oracleServiceCode passes BOTH fifoSmokeVerifier AND exhaustive CHESS oracleVerifier
//    - naiveRaceCode passes fifoSmokeVerifier while FAILING exhaustive CHESS oracleVerifier!
assert.equal(TASKS.length, 10, 'Expected 10 prospective async tasks');
const seen = new Set();

for (const task of TASKS) {
  assert.ok(!seen.has(task.id), `Duplicate task id ${task.id}`);
  seen.add(task.id);
  assert.ok(!/print|spool|fx|currency/i.test(task.id + task.fnName), `Calibration leak on ${task.id}`);

  const started = performance.now();

  const oracleSmoke = await runAsyncVerifierInVm({
    serviceCode: task.oracleServiceCode,
    serviceFnName: task.fnName,
    verifierCode: task.fifoSmokeVerifier,
    verifierFnName: 'smokeVerify',
    includeChessScheduler: false,
  });
  assert.equal(oracleSmoke.ok, true, `${task.id}: oracleServiceCode failed smokeVerify: ${oracleSmoke.error}`);

  const oracleChess = await gradeAsyncService(task, task.oracleServiceCode);
  assert.equal(oracleChess.pass, true, `${task.id}: oracleServiceCode failed CHESS oracleVerifier: ${oracleChess.detail}`);

  const naiveSmoke = await runAsyncVerifierInVm({
    serviceCode: task.naiveRaceCode,
    serviceFnName: task.fnName,
    verifierCode: task.fifoSmokeVerifier,
    verifierFnName: 'smokeVerify',
    includeChessScheduler: false,
  });
  assert.equal(naiveSmoke.ok, true, `${task.id}: naiveRaceCode failed FIFO smokeVerify: ${naiveSmoke.error}`);

  const naiveChess = await gradeAsyncService(task, task.naiveRaceCode);
  assert.equal(naiveChess.pass, false, `${task.id}: naiveRaceCode unexpectedly passed CHESS oracleVerifier!`);

  const elapsedMs = performance.now() - started;

  const p1 = buildCall1BuildPrompt(task);
  assert.ok(p1.includes(task.fnName));
  for (const arm of ['fifo-async-unit-gate', 'static-await-hazard-gate', 'chess-deferred-schedule-gate']) {
    const p2 = buildCall2VerifierPrompt(task, arm, task.naiveRaceCode);
    const p3 = buildCall3RepairPrompt(task, arm, task.naiveRaceCode, task.fifoSmokeVerifier, 'Error: boom');
    assert.ok(p2.includes(task.fnName) && p3.includes(task.fnName));
  }

  console.log(`[check] ${task.id.padEnd(32)} oracle=PASS naiveFifo=PASS naiveChess=FAIL (${elapsedMs.toFixed(1)}ms) | caught: ${naiveChess.detail}`);
}

console.log('chess-async-interleaving check passed (10/10 async services & CHESS schedule oracles verified).');
