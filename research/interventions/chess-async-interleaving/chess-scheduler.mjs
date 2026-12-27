// Zero-LLM Controlled Deferred-Promise Schedule Explorer (chess-scheduler.mjs).
// Inspired by Microsoft CHESS (Musuvathi & Qadeer, PLDI 2007) and Lamport (1978):
// replaces non-deterministic wall-clock sleeps with explicit deferred Promise queues
// (`stepIndex`, `rejectIndex`, `flushFIFO`, `flushLIFO`) inside node:vm (< 50ms, 0 timers).

import vm from 'node:vm';

const VM_ASSERT_SOURCE = `const assert = (() => {
  function fail(msg) {
    throw new Error(msg || 'Assertion failed');
  }
  function ok(val, msg) {
    if (!val) fail(msg || \`Expected truthy value, got \${JSON.stringify(val)}\`);
  }
  function isDeepEq(a, b) {
    if (Object.is(a, b)) return true;
    if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) return false;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    if (Array.isArray(a)) {
      if (a.length !== b.length) return false;
      for (let i = 0; i < a.length; i++) if (!isDeepEq(a[i], b[i])) return false;
      return true;
    }
    if (a instanceof Map && b instanceof Map) {
      if (a.size !== b.size) return false;
      for (const [k, v] of a.entries()) if (!b.has(k) || !isDeepEq(v, b.get(k))) return false;
      return true;
    }
    if (a instanceof Set && b instanceof Set) {
      if (a.size !== b.size) return false;
      for (const v of a.values()) if (!b.has(v)) return false;
      return true;
    }
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    for (const k of ka) {
      if (!Object.prototype.hasOwnProperty.call(b, k) || !isDeepEq(a[k], b[k])) return false;
    }
    return true;
  }
  function equal(a, b, msg) {
    if (a !== b && !Object.is(a, b)) {
      fail(msg || \`Expected \${JSON.stringify(a)} === \${JSON.stringify(b)}\`);
    }
  }
  function notEqual(a, b, msg) {
    if (a === b || Object.is(a, b)) {
      fail(msg || \`Expected value not to equal \${JSON.stringify(b)}\`);
    }
  }
  function deepEqual(a, b, msg) {
    if (!isDeepEq(a, b)) {
      fail(msg || \`Deep equality failed: actual=\${JSON.stringify(a)} expected=\${JSON.stringify(b)}\`);
    }
  }
  function notDeepEqual(a, b, msg) {
    if (isDeepEq(a, b)) {
      fail(msg || \`Expected values not to be deeply equal: \${JSON.stringify(a)}\`);
    }
  }
  function matchErr(err, matcher) {
    if (!matcher) return true;
    const text = String(err && (err.message || err));
    if (matcher instanceof RegExp) return matcher.test(text);
    if (typeof matcher === 'function') return err instanceof matcher || matcher(err) === true;
    if (typeof matcher === 'object' && matcher.message) {
      return matcher.message instanceof RegExp ? matcher.message.test(text) : text.includes(String(matcher.message));
    }
    return true;
  }
  function throws(fn, matcher, msg) {
    let caught = false;
    let errObj = null;
    try { fn(); } catch (e) { caught = true; errObj = e; }
    if (!caught) fail(msg || 'Expected function to throw');
    if (typeof matcher === 'string' && !msg) return;
    if (!matchErr(errObj, matcher)) fail(msg || \`Thrown error did not match: \${errObj}\`);
  }
  async function rejects(target, matcher, msg) {
    let caught = false;
    let errObj = null;
    try {
      const p = typeof target === 'function' ? target() : target;
      await p;
    } catch (e) {
      caught = true;
      errObj = e;
    }
    if (!caught) fail(msg || 'Expected promise to reject');
    if (typeof matcher === 'string' && !msg) return;
    if (!matchErr(errObj, matcher)) fail(msg || \`Rejection did not match: \${errObj}\`);
  }
  async function doesNotReject(target, msg) {
    try {
      const p = typeof target === 'function' ? target() : target;
      await p;
    } catch (e) {
      fail(msg || \`Expected promise not to reject, got \${e}\`);
    }
  }
  function match(str, re, msg) {
    if (!re.test(String(str))) fail(msg || \`Expected \${JSON.stringify(str)} to match \${re}\`);
  }
  const fn = (val, msg) => ok(val, msg);
  return Object.assign(fn, {
    ok, fail, equal, strictEqual: equal, notEqual, notStrictEqual: notEqual,
    deepEqual, deepStrictEqual: deepEqual, notDeepEqual, notDeepStrictEqual: notDeepEqual,
    throws, rejects, doesNotReject, match,
  });
})();`;

export const CHESS_SCHEDULER_SOURCE = `function createChessScheduler() {
  const pending = [];
  const history = [];

  async function drainMicrotasks(ticks = 6) {
    for (let i = 0; i < ticks; i++) {
      await Promise.resolve();
    }
  }

  function wrap(label, handler = (...args) => args[0]) {
    return (...args) => new Promise((resolve, reject) => {
      pending.push({ label, args, handler, resolve, reject });
    });
  }

  function pendingCount() {
    return pending.length;
  }

  function pendingLabels() {
    return pending.map(item => item.label);
  }

  async function stepIndex(index = 0, overrideValue = undefined) {
    if (index < 0 || index >= pending.length) {
      throw new Error(\`No pending async op at index \${index} (pending=\${pending.length})\`);
    }
    const [item] = pending.splice(index, 1);
    history.push({ action: 'resolve', label: item.label });
    try {
      const val = overrideValue !== undefined ? overrideValue : item.handler(...item.args);
      item.resolve(val);
    } catch (err) {
      item.reject(err);
    }
    await drainMicrotasks();
  }

  async function rejectIndex(index = 0, error = new Error('transient_io_failure')) {
    if (index < 0 || index >= pending.length) {
      throw new Error(\`No pending async op at index \${index} (pending=\${pending.length})\`);
    }
    const [item] = pending.splice(index, 1);
    history.push({ action: 'reject', label: item.label });
    const errObj = typeof error === 'string' ? new Error(error) : error;
    item.reject(errObj);
    await drainMicrotasks();
  }

  async function flushFIFO(maxSteps = 200) {
    let steps = 0;
    await drainMicrotasks();
    while (pending.length > 0) {
      if (++steps > maxSteps) throw new Error('CHESS flushFIFO exceeded maxSteps (possible infinite retry loop)');
      await stepIndex(0);
    }
  }

  async function flushLIFO(maxSteps = 200) {
    let steps = 0;
    await drainMicrotasks();
    while (pending.length > 0) {
      if (++steps > maxSteps) throw new Error('CHESS flushLIFO exceeded maxSteps (possible infinite retry loop)');
      await stepIndex(pending.length - 1);
    }
  }

  return { wrap, pendingCount, pendingLabels, stepIndex, rejectIndex, flushFIFO, flushLIFO, drainMicrotasks, history };
}`;

export function createHostChessScheduler() {
  const ctx = vm.createContext({ Promise, Error, Math, Object, Array });
  vm.runInContext(`${CHESS_SCHEDULER_SOURCE}\nthis.__sched = createChessScheduler;`, ctx);
  return ctx.__sched();
}

function stripExports(code) {
  return String(code).replace(/^export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm, '');
}

let vmExecutionQueue = Promise.resolve();

/**
 * Execute an async verifier function inside an isolated timer-free node:vm sandbox.
 * Serialized on the host so process-level `unhandledRejection` trapping is 100% isolated per run (<5ms/run).
 */
export function runAsyncVerifierInVm(opts) {
  const next = vmExecutionQueue.then(() => _runAsyncVerifierInVmImpl(opts));
  vmExecutionQueue = next.catch(() => {});
  return next;
}

async function _runAsyncVerifierInVmImpl({
  serviceCode,
  serviceFnName,
  verifierCode,
  verifierFnName,
  includeChessScheduler = false,
  timeoutMs = 1500,
}) {
  const cleanService = stripExports(serviceCode);
  const cleanVerifier = stripExports(verifierCode);

  const ctx = vm.createContext({});

  const bootScript = [
    VM_ASSERT_SOURCE,
    includeChessScheduler ? CHESS_SCHEDULER_SOURCE : '',
    cleanService,
    cleanVerifier,
    `if (typeof ${serviceFnName} !== 'function') throw new Error('Missing service factory ${serviceFnName}');`,
    `if (typeof ${verifierFnName} !== 'function') throw new Error('Missing verifier function ${verifierFnName}');`,
    includeChessScheduler
      ? `this.__runPromise = (async () => { await ${verifierFnName}(${serviceFnName}, createChessScheduler); return 'PASS'; })();`
      : `this.__runPromise = (async () => { await ${verifierFnName}(${serviceFnName}); return 'PASS'; })();`,
  ].join('\n\n');

  try {
    vm.runInContext(bootScript, ctx, { timeout: 1000 });
  } catch (syncErr) {
    return { ok: false, phase: 'compile_or_sync', error: String(syncErr?.stack || syncErr?.message || syncErr) };
  }

  let timer = null;
  let unhandledErr = null;
  let rejectUnhandled = null;
  const onUnhandled = (reason) => {
    unhandledErr = new Error(`UnhandledPromiseRejection: ${String(reason?.message || reason)}`);
    if (rejectUnhandled) rejectUnhandled(unhandledErr);
  };
  process.on('unhandledRejection', onUnhandled);

  try {
    const outcome = await Promise.race([
      ctx.__runPromise,
      new Promise((_, reject) => {
        rejectUnhandled = reject;
      }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Async verifier deadlocked or timed out after ${timeoutMs}ms (unresolved Promise)`)), timeoutMs);
      }),
    ]);
    // Give one macrotask turn to capture any trailing unhandledRejection from background promises
    await new Promise(resolve => setImmediate(resolve));
    if (unhandledErr) throw unhandledErr;
    return { ok: outcome === 'PASS', phase: 'complete', error: null };
  } catch (asyncErr) {
    await new Promise(resolve => setImmediate(resolve));
    return { ok: false, phase: 'assertion_or_runtime', error: String(asyncErr?.stack || asyncErr?.message || asyncErr) };
  } finally {
    process.off('unhandledRejection', onUnhandled);
    if (timer) clearTimeout(timer);
  }
}
