import { readFileSync } from 'node:fs';
import { CHESS_SCHEDULER_SOURCE, runAsyncVerifierInVm } from './chess-scheduler.mjs';
import { TASKS_A } from './tasks-a.mjs';
import { TASKS_B } from './tasks-b.mjs';

export const ROUTES = {
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
};

export const TASKS = [...TASKS_A, ...TASKS_B];

export const VERIFIER_FN_BY_ARM = {
  'fifo-async-unit-gate': { fnName: 'verifyService', includeChess: false },
  'static-await-hazard-gate': { fnName: 'verifyHazards', includeChess: false },
  'chess-deferred-schedule-gate': { fnName: 'verifyChessSchedules', includeChess: true },
};

export function buildCall1BuildPrompt(task) {
  return [
    `Implement \`${task.fnName}\` in JavaScript satisfying every requirement below.`,
    'Keep internal reasoning concise and emit the complete self-contained factory function.',
    `Return ONLY a single fenced \`\`\`js ... \`\`\` code block containing \`${task.fnName}\` (no prose before or after).`,
    '',
    '### Specification',
    task.spec,
  ].join('\n');
}

export function buildCall2VerifierPrompt(task, arm, candidateCode) {
  if (arm === 'fifo-async-unit-gate') {
    return [
      `Review \`${task.fnName}\` below against the specification and write a self-contained async unit test suite \`async function verifyService(createService)\` using \`assert\` that throws an Error if any requirement fails.`,
      'Note: `setTimeout` is NOT defined in the sandbox; always resolve any Promises your mocks create.',
      'Keep internal reasoning concise. Return ONLY a single fenced ```js ... ``` code block defining `async function verifyService(createService)`.',
      '',
      '### Specification',
      task.spec,
      '',
      '### Candidate Implementation',
      '```js',
      candidateCode.trim(),
      '```',
    ].join('\n');
  }

  if (arm === 'static-await-hazard-gate') {
    return [
      `Audit every \`await\` suspension point in \`${task.fnName}\` below against the specification for async concurrency hazards: check-then-act (TOCTOU) races, out-of-order completion, mid-await arrivals/invalidations, and transient rejection cleanup.`,
      'Write a self-contained async concurrency test function `async function verifyHazards(createService)` (using standard JS Promises / `Promise.all` and `assert` — `setTimeout` is NOT defined in the sandbox; always resolve any manual Promises your mocks create!) that throws an Error if any concurrency hazard or specification bug exists.',
      'Keep internal reasoning concise. Return ONLY a single fenced ```js ... ``` code block defining `async function verifyHazards(createService)`.',
      '',
      '### Specification',
      task.spec,
      '',
      '### Candidate Implementation',
      '```js',
      candidateCode.trim(),
      '```',
    ].join('\n');
  }

  if (arm === 'chess-deferred-schedule-gate') {
    return [
      `Systematically test \`${task.fnName}\` below for async interleaving bugs using the supplied Microsoft CHESS-style controlled deferred-promise scheduler \`createChessScheduler()\`.`,
      'Write `async function verifyChessSchedules(createService, createChessScheduler)` using `assert` and `sched.wrap(label, handler)` on injected `io` methods to drive 4 canonical adversarial schedules:',
      '1. **LIFO reverse-resolution (`await sched.flushLIFO()`)**: start two overlapping operations and resolve the later-initiated `io` call BEFORE the earlier-initiated `io` call to expose stale-overwrite races.',
      '2. **Mid-`await` concurrent arrival / invalidation / cancellation**: start an operation, call `await sched.drainMicrotasks()`, mutate/enqueue/cancel/invalidate while `io` is suspended in flight, then step or flush `sched`.',
      '3. **In-flight transient rejection (`await sched.rejectIndex(i, new Error("transient"))`)**: reject a pending `io` call while concurrent waiters or subsequent retries depend on clean lock/cache/balance recovery.',
      '4. **Concurrent quota / balance / deduplication boundary**: launch `Promise.all` callers simultaneously across a shared capacity, balance, single-flight, or quorum boundary.',
      'Important: `sched.wrap(...)` queues pending promises until you advance `sched` (`stepIndex`, `rejectIndex`, `flushFIFO`, `flushLIFO`) — always advance `sched` BEFORE `await`ing a service promise that waits on `sched.wrap`, and only assert behaviors required by the specification!',
      'Keep internal reasoning concise. Return ONLY a single fenced ```js ... ``` code block defining `async function verifyChessSchedules(createService, createChessScheduler)` (do NOT redefine `createChessScheduler`; it is passed as the second parameter).',
      '',
      '### Provided `createChessScheduler()` Helper',
      '```js',
      CHESS_SCHEDULER_SOURCE,
      '```',
      '',
      '### Specification',
      task.spec,
      '',
      '### Candidate Implementation',
      '```js',
      candidateCode.trim(),
      '```',
    ].join('\n');
  }

  throw new Error(`Unknown arm ${arm}`);
}

export function buildCall3RepairPrompt(task, arm, candidateCode, verifierCode, errorText) {
  const { fnName: vFn } = VERIFIER_FN_BY_ARM[arm];
  return [
    `The concurrency verification test \`${vFn}\` below failed against \`${task.fnName}\`.`,
    'Fix all concurrency and functional bugs in the implementation so that every requirement of the specification holds (if a test assertion directly contradicts an explicit rule of the specification, follow the specification).',
    `Keep internal reasoning concise. Return ONLY a single fenced \`\`\`js ... \`\`\` code block containing the complete repaired \`${task.fnName}\` (no prose before or after).`,
    '',
    '### Specification',
    task.spec,
    '',
    '### Failing Verifier & Error',
    '```js',
    verifierCode.trim(),
    '```',
    '```text',
    String(errorText).slice(0, 1400),
    '```',
    '',
    '### Candidate Implementation',
    '```js',
    candidateCode.trim(),
    '```',
  ].join('\n');
}

export async function gradeAsyncService(task, serviceCode) {
  const res = await runAsyncVerifierInVm({
    serviceCode,
    serviceFnName: task.fnName,
    verifierCode: task.oracleVerifier,
    verifierFnName: 'hiddenOracleVerify',
    includeChessScheduler: true,
    timeoutMs: 1500,
  });
  return {
    pass: res.ok,
    phase: res.phase,
    detail: res.ok ? 'ok' : String(res.error ?? 'failed').split('\n')[0].slice(0, 100),
  };
}

export function readTrialJson(name, trialId = 'chess-schedules') {
  return JSON.parse(
    readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8')
  );
}
