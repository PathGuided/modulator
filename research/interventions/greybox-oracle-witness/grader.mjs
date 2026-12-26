// Uniform arm-blind witness executor and two-gate (functional + <=160ms complexity) grader
// for greybox-oracle-witness.
import vm from 'node:vm';

export const WITNESS_TIMEOUT_MS = 700;
export const ORACLE_TIMEOUT_MS = 1800;
export const COMPLEXITY_TIMEOUT_MS = 160;

export function extractFencedJs(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  const stripExport = (s) => s.replace(/^\s*export\s+(?=(?:class|function|const|let|var)\b)/gm, '');
  const blocks = [...raw.matchAll(/```(?:js|javascript|mjs)?\s+([\s\S]*?)```/gi)].map((m) => m[1].trim());
  for (let i = blocks.length - 1; i >= 0; i--) {
    if (/\bclass\b|\bfunction\b/.test(blocks[i])) return stripExport(blocks[i]);
  }
  if (blocks.length) return stripExport(blocks[blocks.length - 1]);
  if (/\bclass\s+[A-Za-z0-9_$]+|\bfunction\s+(?:runWitness|verifyGreybox)\b/.test(raw)) {
    return stripExport(raw);
  }
  return null;
}

export function executeWitnessAgainstCandidate(task, witnessCode) {
  const ctx = vm.createContext({ structuredClone });
  try {
    vm.runInContext(
      `${task.candidateCode}\n;globalThis.__Candidate = ${task.className};`,
      ctx,
      { timeout: WITNESS_TIMEOUT_MS },
    );
  } catch (err) {
    throw new Error(`Internal candidate compile failure on ${task.id}: ${err}`);
  }
  try {
    vm.runInContext(
      `${witnessCode}\n;globalThis.__entry = (typeof runWitness === 'function') ? runWitness : ((typeof verifyGreybox === 'function') ? verifyGreybox : null);`,
      ctx,
      { timeout: WITNESS_TIMEOUT_MS },
    );
    if (typeof ctx.__entry !== 'function') {
      return { validWitness: false, triggered: false, error: 'Missing function runWitness(Impl)' };
    }
  } catch (err) {
    return {
      validWitness: false,
      triggered: false,
      error: 'Witness compile error: ' + String(err?.message || err).slice(0, 320),
    };
  }
  try {
    vm.runInContext('__entry(__Candidate);', ctx, { timeout: WITNESS_TIMEOUT_MS });
    return { validWitness: true, triggered: false, error: null };
  } catch (err) {
    return {
      validWitness: true,
      triggered: true,
      error: String(err?.message || err).slice(0, 1800),
    };
  }
}

export function canonicalizeValue(v) {
  if (v === undefined) return '__UNDEF__';
  if (typeof v === 'number') {
    if (Number.isNaN(v)) return '__NAN__';
    if (Object.is(v, -0)) return 0;
    if (v === Infinity) return '__POSINF__';
    if (v === -Infinity) return '__NEGINF__';
    return v;
  }
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(canonicalizeValue);
  const out = {};
  for (const k of Object.keys(v).sort()) {
    out[k] = canonicalizeValue(v[k]);
  }
  return out;
}

export function gradeCandidateOrRepair(task, code) {
  const ctx = vm.createContext({ structuredClone });
  try {
    vm.runInContext(`${code}\n;globalThis.__Impl = ${task.className};`, ctx, {
      timeout: WITNESS_TIMEOUT_MS,
    });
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
      reason: `Class ${task.className} missing`,
    };
  }

  const traces = task.genHiddenTraces();
  const expected = traces.map((tr) => {
    const oracle = task.makeOracle(...tr.initArgs.map((a) => structuredClone(a)));
    return tr.ops.map(([m, args]) => JSON.stringify(canonicalizeValue(oracle[m](...structuredClone(args)))));
  });

  ctx.__tracesJson = JSON.stringify(traces);
  ctx.__expectedJson = JSON.stringify(expected);
  ctx.__canon = canonicalizeValue;

  try {
    vm.runInContext(
      `
      const __traces = JSON.parse(__tracesJson);
      const __expected = JSON.parse(__expectedJson);
      for (let t = 0; t < __traces.length; t++) {
        const tr = __traces[t];
        const ds = new __Impl(...tr.initArgs);
        for (let s = 0; s < tr.ops.length; s++) {
          const [method, args] = tr.ops[s];
          if (typeof ds[method] !== 'function') throw new Error('Missing method ' + method);
          const gotRaw = ds[method](...args);
          const gotStr = JSON.stringify(__canon(gotRaw));
          const expStr = __expected[t][s];
          if (gotStr !== expStr) {
            throw new Error('Trace ' + t + ' step ' + s + ' ' + method + '(' + JSON.stringify(args) + '): expected ' + expStr + ', got ' + gotStr);
          }
        }
      }
      `,
      ctx,
      { timeout: ORACLE_TIMEOUT_MS },
    );
  } catch (err) {
    return {
      functionalOk: false,
      complexityOk: false,
      benchMs: null,
      failureStage: 'functional',
      reason: String(err?.message || err).slice(0, 240),
    };
  }

  const benchCtx = vm.createContext({ structuredClone });
  try {
    vm.runInContext(`${code}\n;globalThis.__Impl = ${task.className};`, benchCtx, {
      timeout: WITNESS_TIMEOUT_MS,
    });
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
      vm.runInContext(`(${task.benchScript})(__Impl);`, benchCtx, {
        timeout: COMPLEXITY_TIMEOUT_MS,
      });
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
    if (bestMs < 25) break;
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
