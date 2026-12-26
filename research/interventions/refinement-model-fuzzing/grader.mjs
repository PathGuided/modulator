// Arm-blind runtime finish-gate executor and independent grader for refinement-model-fuzzing.
import vm from 'node:vm';

export const GATE_TIMEOUT_MS = 500;
export const ORACLE_TIMEOUT_MS = 1500;
export const COMPLEXITY_TIMEOUT_MS = 160;

export function extractFencedJs(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  const blocks = [...raw.matchAll(/```(?:js|javascript|mjs)?\s*\n([\s\S]*?)```/gi)].map(m => m[1].trim());
  for (let i = blocks.length - 1; i >= 0; i--) {
    if (/\bclass\b|\bfunction\b/.test(blocks[i])) return blocks[i];
  }
  if (blocks.length) return blocks[blocks.length - 1];
  if (/\bclass\s+[A-Za-z0-9_$]+/.test(raw)) return raw;
  return null;
}

export function runFinishGate(code, className) {
  const ctx = vm.createContext({});
  try {
    vm.runInContext(
      `${code}\n;globalThis.__Impl = (typeof ${className} !== 'undefined') ? ${className} : null; globalThis.__runTests = (typeof runTests === 'function') ? runTests : null;`,
      ctx,
      { timeout: GATE_TIMEOUT_MS }
    );
    if (typeof ctx.__Impl !== 'function') {
      return { compiled: false, gateOk: false, error: `Missing class ${className}` };
    }
    if (typeof ctx.__runTests !== 'function') {
      return { compiled: true, gateOk: false, error: 'Missing function runTests(Impl)' };
    }
    vm.runInContext('__runTests(__Impl);', ctx, { timeout: GATE_TIMEOUT_MS });
    return { compiled: true, gateOk: true, error: null };
  } catch (err) {
    return {
      compiled: typeof ctx.__Impl === 'function',
      gateOk: false,
      error: String(err?.stack || err?.message || err).slice(0, 1500),
    };
  }
}

export function gradeSubmission(task, code, { recordedTraces = false } = {}) {
  const ctx = vm.createContext({});
  try {
    vm.runInContext(`${code}\n;globalThis.__Impl = ${task.className};`, ctx, { timeout: GATE_TIMEOUT_MS });
  } catch (err) {
    return {
      functionalOk: false,
      complexityOk: false,
      benchMs: null,
      failureStage: 'compile',
      reason: String(err?.message || err).slice(0, 220),
    };
  }
  if (typeof ctx.__Impl !== 'function') {
    return {
      functionalOk: false,
      complexityOk: false,
      benchMs: null,
      failureStage: 'compile',
      reason: `Class ${task.className} not defined`,
    };
  }

  const traces = task.genHiddenTraces({ recordedTraces });
  const expected = traces.map(tr => {
    const oracle = task.makeOracle(...tr.initArgs.map(a => structuredClone(a)));
    return tr.ops.map(([method, args]) => oracle[method](...args));
  });

  ctx.__tracesJson = JSON.stringify(traces);
  ctx.__expectedJson = JSON.stringify(expected, (_k, v) => (v === undefined ? '__UNDEF__' : v));
  try {
    vm.runInContext(
      `
      const __traces = JSON.parse(__tracesJson);
      const __expected = JSON.parse(__expectedJson, (_k, v) => (v === '__UNDEF__' ? undefined : v));
      for (let t = 0; t < __traces.length; t++) {
        const tr = __traces[t];
        const ds = new __Impl(...tr.initArgs);
        for (let s = 0; s < tr.ops.length; s++) {
          const [method, args] = tr.ops[s];
          if (typeof ds[method] !== 'function') {
            throw new Error('Missing method ' + method);
          }
          const got = ds[method](...args);
          const exp = __expected[t][s];
          if (!Object.is(got, exp)) {
            throw new Error('Trace ' + t + ' step ' + s + ' ' + method + '(' + JSON.stringify(args) + '): expected ' + String(exp) + ', got ' + String(got));
          }
        }
      }
      `,
      ctx,
      { timeout: ORACLE_TIMEOUT_MS }
    );
  } catch (err) {
    return {
      functionalOk: false,
      complexityOk: false,
      benchMs: null,
      failureStage: 'functional',
      reason: String(err?.message || err).slice(0, 220),
    };
  }

  const benchCtx = vm.createContext({});
  try {
    vm.runInContext(`${code}\n;globalThis.__Impl = ${task.className};`, benchCtx, { timeout: GATE_TIMEOUT_MS });
  } catch (err) {
    return {
      functionalOk: true,
      complexityOk: false,
      benchMs: null,
      failureStage: 'complexity',
      reason: String(err?.message || err).slice(0, 220),
    };
  }
  let bestMs = Infinity;
  for (let pass = 0; pass < 2; pass++) {
    const started = performance.now();
    try {
      vm.runInContext(`(${task.benchScript})(__Impl);`, benchCtx, { timeout: COMPLEXITY_TIMEOUT_MS });
    } catch (err) {
      return {
        functionalOk: true,
        complexityOk: false,
        benchMs: Number((performance.now() - started).toFixed(2)),
        failureStage: 'complexity',
        reason: String(err?.message || err).slice(0, 220),
      };
    }
    const elapsed = performance.now() - started;
    if (elapsed < bestMs) bestMs = elapsed;
    if (bestMs < 20) break;
  }
  const benchMs = Number(bestMs.toFixed(2));
  return {
    functionalOk: true,
    complexityOk: benchMs <= COMPLEXITY_TIMEOUT_MS,
    benchMs,
    failureStage: benchMs <= COMPLEXITY_TIMEOUT_MS ? null : 'complexity',
    reason: null,
  };
}
