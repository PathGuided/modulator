// Orthogonal cross-family witness pairing, proxy-recorded zero-oracle-leak node:vm witness sandbox,
// two-gate (150-trace functional + asymptotic complexity) grader, and prompt builders for heterotic-oracle-witness.
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import vm from 'node:vm';

export const WITNESS_TIMEOUT_MS = 600;
export const BENCH_TIMEOUT_MS = 400;

export const PARTNER_OF = Object.freeze({
  'meta/muse-ember-1.1': 'deepseek/deepseek-v4.1-flash-1214',
  'deepseek/deepseek-v4.1-flash-1214': 'meta/muse-ember-1.1',
  'tencent/hy4.1-flash': 'mistralai/mistral-5-nano',
  'mistralai/mistral-5-nano': 'tencent/hy4.1-flash',
});

export const BUILDER_SYSTEM_PROMPT =
  'You are implementing or verifying a self-contained optimized JavaScript data structure in Node.js v24. Keep internal planning concise and output ONLY a single fenced ```js ... ``` code block with no prose outside the fence and no import/require statements.';

export function normalizeJsSubmission(raw) {
  let code = String(raw ?? '');
  code = code.replace(/^\s*export\s+default\s+/gm, '');
  code = code.replace(/^\s*export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm, '');
  code = code.replace(/^\s*export\s*\{[^}]*\}\s*;?\s*$/gm, '');
  code = code.replace(/^\s*module\.exports\s*=\s*[^;\n]+;?\s*$/gm, '');
  return code;
}

export function createDataVmContext() {
  const noop = () => {};
  return vm.createContext({
    assert,
    console: { log: noop, warn: noop, error: noop, info: noop, debug: noop },
    structuredClone,
    Int8Array,
    Uint8Array,
    Int16Array,
    Uint16Array,
    Int32Array,
    Uint32Array,
    Float64Array,
    BigInt64Array,
    ArrayBuffer,
    DataView,
    JSON,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    WeakMap,
    WeakSet,
    Date,
    RegExp,
    Symbol,
    BigInt,
    Error,
    TypeError,
    RangeError,
    SyntaxError,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    Infinity,
    NaN,
    undefined,
  });
}

export function loadClassInVm(rawCode, className, ctx = createDataVmContext(), timeoutMs = WITNESS_TIMEOUT_MS) {
  if (!rawCode || typeof rawCode !== 'string' || !rawCode.trim()) {
    return { ok: false, error: 'Missing JS code block', Impl: null, ctx };
  }
  const cleaned = normalizeJsSubmission(rawCode);
  try {
    const Impl = vm.runInContext(
      `(function() {\n${cleaned}\nreturn typeof ${className} === 'function' ? ${className} : null;\n})()`,
      ctx,
      { timeout: timeoutMs },
    );
    if (typeof Impl !== 'function') {
      return { ok: false, error: `Missing class/constructor ${className}`, Impl: null, ctx };
    }
    return { ok: true, error: null, Impl, ctx };
  } catch (err) {
    return { ok: false, error: String(err?.message || err).slice(0, 260), Impl: null, ctx };
  }
}

export function runSmokeCheck(task, rawCode) {
  const loaded = loadClassInVm(rawCode, task.className);
  if (!loaded.ok) return { compiled: false, smokeOk: false, error: loaded.error };
  const RealImpl = loaded.Impl;
  function CrossRealmImpl(...args) {
    const inst = new RealImpl(...args);
    return new Proxy(inst, {
      get(target, prop, receiver) {
        const val = Reflect.get(target, prop, receiver);
        if (typeof val !== 'function') return val;
        return (...mArgs) => {
          const out = val.apply(target, mArgs);
          return out === undefined ? undefined : JSON.parse(JSON.stringify(out));
        };
      },
    });
  }
  try {
    loaded.ctx.__runSmoke = task.runSmoke.bind(task);
    loaded.ctx.__CrossRealmImpl = CrossRealmImpl;
    vm.runInContext('__runSmoke(__CrossRealmImpl);', loaded.ctx, { timeout: WITNESS_TIMEOUT_MS });
    return { compiled: true, smokeOk: true, error: null };
  } catch (err) {
    return { compiled: true, smokeOk: false, error: String(err?.message || err).slice(0, 400) };
  }
}

function safeSerialize(val) {
  if (val === undefined) return undefined;
  try {
    return JSON.parse(JSON.stringify(val));
  } catch {
    return String(val);
  }
}

// Executes witness harness (runProbes or verifyOracle) in lexical isolation inside node:vm.
// Wraps Impl in a transparent Proxy that records the exact constructor initArgs and public method call sequence
// on the active instance, returning ONLY concrete counterexample trace data (NEVER witness/NaiveOracle source code!).
export function runWitnessHarness({ task, implCode, witnessCode, entryFn }) {
  const ctx = createDataVmContext();
  const loaded = loadClassInVm(implCode, task.className, ctx, WITNESS_TIMEOUT_MS);
  if (!loaded.ok) {
    return {
      implCompiled: false,
      witnessLoaded: false,
      triggered: true,
      counterexampleSummary: `Class ${task.className} failed to compile/load: ${loaded.error}`,
    };
  }
  if (!witnessCode || typeof witnessCode !== 'string' || !witnessCode.trim()) {
    return {
      implCompiled: true,
      witnessLoaded: false,
      triggered: false,
      counterexampleSummary: null,
    };
  }
  const cleanedW = normalizeJsSubmission(witnessCode);
  let witnessFn;
  try {
    witnessFn = vm.runInContext(
      `(function() {\n${cleanedW}\nreturn typeof ${entryFn} === 'function' ? ${entryFn} : null;\n})()`,
      ctx,
      { timeout: WITNESS_TIMEOUT_MS },
    );
  } catch {
    return {
      implCompiled: true,
      witnessLoaded: false,
      triggered: false,
      counterexampleSummary: null,
    };
  }
  if (typeof witnessFn !== 'function') {
    return {
      implCompiled: true,
      witnessLoaded: false,
      triggered: false,
      counterexampleSummary: null,
    };
  }

  let activeTrace = null;
  const RealImpl = loaded.Impl;
  function ProxiedImpl(...initArgs) {
    const trace = { initArgs: safeSerialize(initArgs), steps: [] };
    activeTrace = trace;
    const realInst = new RealImpl(...initArgs);
    return new Proxy(realInst, {
      get(target, prop, receiver) {
        const val = Reflect.get(target, prop, receiver);
        if (typeof val !== 'function') return val;
        return (...args) => {
          activeTrace = trace;
          const serArgs = safeSerialize(args);
          try {
            const out = val.apply(target, args);
            if (trace.steps.length < 40) {
              trace.steps.push({ call: String(prop), args: serArgs, actualReturn: safeSerialize(out) });
            }
            return out;
          } catch (callErr) {
            if (trace.steps.length < 40) {
              trace.steps.push({
                call: String(prop),
                args: serArgs,
                actualThrow: String(callErr?.message || callErr).slice(0, 140),
              });
            }
            throw callErr;
          }
        };
      },
    });
  }

  try {
    ctx.__ProxiedImpl = ProxiedImpl;
    ctx.__witnessFn = witnessFn;
    vm.runInContext('__witnessFn(__ProxiedImpl);', ctx, { timeout: WITNESS_TIMEOUT_MS });
    return {
      implCompiled: true,
      witnessLoaded: true,
      triggered: false,
      counterexampleSummary: null,
    };
  } catch (err) {
    // Strip stack frames; transmit ONLY plain assertion failure message + proxy-recorded call sequence!
    const firstLine = String(err?.message || err).split('\n').slice(0, 6).join('\n').slice(0, 600);
    const traceText = activeTrace
      ? JSON.stringify(activeTrace, null, 2).slice(0, 2200)
      : '(no constructor calls recorded)';
    const summary = `Assertion Failure:\n${firstLine}\n\nRecorded Public Call Trace on ${task.className}:\n${traceText}`;
    return {
      implCompiled: true,
      witnessLoaded: true,
      triggered: true,
      counterexampleSummary: summary,
    };
  }
}

export function gradeDataStructure(task, rawCode, cutoff = false) {
  if (cutoff) return { mark: 'C', pass: false, stage: 'cutoff', reason: 'length_cutoff' };
  const ctx = createDataVmContext();
  const loaded = loadClassInVm(rawCode, task.className, ctx, WITNESS_TIMEOUT_MS);
  if (!loaded.ok) return { mark: 'I', pass: false, stage: 'compile', reason: loaded.error };

  const RealImpl = loaded.Impl;
  ctx.__RealImpl = RealImpl;
  vm.runInContext(
    `function __execTrace(Impl, tr) {
      const inst = new Impl(...structuredClone(tr.initArgs));
      const out = [];
      for (let i = 0; i < tr.ops.length; i++) {
        const [m, a] = tr.ops[i];
        try {
          const v = inst[m](...structuredClone(a));
          out.push([true, v === undefined ? undefined : JSON.parse(JSON.stringify(v))]);
        } catch {
          out.push([false, null]);
        }
      }
      return out;
    }`,
    ctx,
    { timeout: WITNESS_TIMEOUT_MS },
  );
  const traceRunner = new vm.Script('__execTrace(__RealImpl, __tr)');
  const traces = task.genHiddenTraces();
  for (let tIdx = 0; tIdx < traces.length; tIdx++) {
    const tr = traces[tIdx];
    const ref = task.makeOracle(...structuredClone(tr.initArgs));
    let candOut;
    try {
      ctx.__tr = tr;
      candOut = traceRunner.runInContext(ctx, { timeout: 250 });
    } catch (e) {
      return {
        mark: 'F',
        pass: false,
        stage: 'functional',
        reason: `trace_throw_or_timeout_${tIdx}: ${String(e?.message || e).slice(0, 90)}`,
      };
    }
    for (let sIdx = 0; sIdx < tr.ops.length; sIdx++) {
      const [method, args] = tr.ops[sIdx];
      let refOk = false, refVal;
      try {
        refVal = ref[method](...structuredClone(args));
        refOk = true;
      } catch {}

      const [candOk, candValRaw] = candOut[sIdx];
      const candVal = candValRaw === undefined ? undefined : JSON.parse(JSON.stringify(candValRaw));

      if (refOk !== candOk) {
        return { mark: 'F', pass: false, stage: 'functional', reason: `throw_mismatch_t${tIdx}_s${sIdx}_${method}` };
      }
      if (refOk) {
        const expNorm = refVal === undefined ? undefined : JSON.parse(JSON.stringify(refVal));
        if (!isDeepStrictEqual(candVal, expNorm)) {
          return {
            mark: 'F',
            pass: false,
            stage: 'functional',
            reason: `val_mismatch_t${tIdx}_s${sIdx}_${method}: got ${(JSON.stringify(candVal) ?? 'undefined').slice(0, 80)} vs ${(JSON.stringify(expNorm) ?? 'undefined').slice(0, 80)}`,
          };
        }
      }
    }
  }

  // Gate 2: Asymptotic complexity benchmark (rejects O(N)-per-op naive cheats)
  try {
    ctx.__ImplForBench = RealImpl;
    vm.runInContext(task.benchScript, ctx, { timeout: BENCH_TIMEOUT_MS });
  } catch (err) {
    return {
      mark: 'F',
      pass: false,
      stage: 'complexity',
      reason: `complexity_timeout_or_err: ${String(err?.message || err).slice(0, 120)}`,
    };
  }

  return { mark: 'P', pass: true, stage: null, reason: 'ok' };
}

export function buildBuilderTurn1Messages(task) {
  return [
    { role: 'system', content: BUILDER_SYSTEM_PROMPT },
    {
      role: 'user',
      content: `Implement \`class ${task.className}\` in plain JavaScript (ES2022, no TypeScript) satisfying both the functional contract and the asymptotic complexity requirement below.

## Specification
${task.spec}

Output ONLY a single fenced \`\`\`js ... \`\`\` block defining \`class ${task.className}\` (production class ONLY; no test harness).`,
    },
  ];
}

export function buildWitnessMessages(task, implCode, arm) {
  if (arm === 'inbred-self-3probe' || arm === 'heterotic-cross-3probe') {
    return [
      { role: 'system', content: BUILDER_SYSTEM_PROMPT },
      {
        role: 'user',
        content: `Audit the candidate \`class ${task.className}\` implementation below against the specification and write \`function runProbes(Impl)\` executing **up to 3 targeted multi-step counterexample probes** targeting any subtle representation, lazy-deletion, tie-break, overwrite, or rollback defect you suspect.

## Specification
${task.spec}

## Candidate Implementation (\`Impl\`)
\`\`\`js
${String(implCode ?? '').slice(0, 14000)}
\`\`\`

## Probe Requirements
- Inside \`function runProbes(Impl)\`, instantiate \`new Impl(...)\` on up to 3 targeted multi-step scenarios and throw a descriptive \`Error\` (reporting \`expected\` vs \`actual\`) ONLY if \`Impl\` violates an explicit requirement of the specification.
- If \`Impl\` satisfies every clause of the specification on your probes, \`runProbes(Impl)\` must return normally without throwing.
- Keep \`runProbes(Impl)\` compact (\`<= 75\` lines of JS, no \`import\`/\`require\`, finishing in \`< 300ms\`).

Output ONLY a single fenced \`\`\`js ... \`\`\` block defining \`function runProbes(Impl)\`.`,
      },
    ];
  }

  if (arm === 'heterotic-oracle-fuzz') {
    return [
      { role: 'system', content: BUILDER_SYSTEM_PROMPT },
      {
        role: 'user',
        content: `Audit the candidate \`class ${task.className}\` implementation below against the specification by writing a standalone grey-box differential fuzzer \`function verifyOracle(Impl)\`.

## Specification
${task.spec}

## Candidate Implementation (\`Impl\`)
\`\`\`js
${String(implCode ?? '').slice(0, 14000)}
\`\`\`

## Grey-Box Reference-Oracle Differential Fuzzing Protocol
1. **Zero Hand-Computed Output Literals:** Do NOT hand-calculate multi-step expected outputs! Instead, write a simple **15–30 line unoptimized brute-force \`class NaiveOracle\`** directly from the Specification (using plain small arrays/Maps on small sizes \`<= 12\`; \`NaiveOracle\` only needs exact functional fidelity on small inputs, NOT asymptotic speed!).
2. **5 Branch-Targeted Sequences + 100 Seeded PRNG Sequences:**
   - Inspect \`Impl\`'s internal data structures (lazy heaps, tag pushdowns, overwrites, rollbacks, tie-breaks) and run **5 targeted small-domain multi-step sequences** comparing every method return value (and expected throw vs non-throw) of \`Impl\` against \`NaiveOracle\`!
   - Then run **100 deterministic seeded PRNG sequences** (\`let s = 0x243f6a88; const rnd = (n) => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) % n);\`, ~20 operations each on small domain sizes \`<= 12\`) comparing \`Impl\` step-by-step against \`NaiveOracle\`.
3. On the **first divergence**, immediately \`throw new Error(JSON.stringify({ step, op, args, expected, actual }))\`! If all 105 sequences match \`NaiveOracle\`, return normally. Keep \`verifyOracle(Impl)\` compact (\`<= 95\` lines of JS, no \`import\`/\`require\`, \`< 300ms\`).

Output ONLY a single fenced \`\`\`js ... \`\`\` block defining \`function verifyOracle(Impl)\`.`,
      },
    ];
  }

  throw new Error('Unknown witness arm: ' + arm);
}

export function buildBuilderRepairMessages(task, turn1Code, counterexampleSummary) {
  return [
    { role: 'system', content: BUILDER_SYSTEM_PROMPT },
    {
      role: 'user',
      content: `A post-build executable witness test found a counterexample trace on your \`class ${task.className}\` implementation. Diagnose the root defect against the specification (while preserving the asymptotic complexity requirement!) and output the complete repaired \`class ${task.className}\`.

## Specification
${task.spec}

## Your Previous Implementation
\`\`\`js
${String(turn1Code ?? '').slice(0, 14000)}
\`\`\`

## Counterexample Trace & Failure
\`\`\`
${String(counterexampleSummary ?? '').slice(0, 2800)}
\`\`\`

Output ONLY one complete fenced \`\`\`js ... \`\`\` block defining \`class ${task.className}\` (production class ONLY; no test functions).`,
    },
  ];
}
