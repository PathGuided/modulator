// Deterministic node:vm execution and grading harness for executed-metamorphic-fuzz.
import vm from 'node:vm';
import { isDeepStrictEqual } from 'node:util';

export function makeMulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function extractFencedJs(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  const blocks = [...raw.matchAll(/```(?:js|javascript|mjs)[ \t]*\r?\n([\s\S]*?)```/gi)].map(m => m[1].trim());
  for (let i = blocks.length - 1; i >= 0; i--) {
    if (/\bfunction\b|=>/.test(blocks[i])) return blocks[i];
  }
  return blocks.length > 0 ? blocks[blocks.length - 1] : null;
}

export function evalSolver(code, fnName, input, timeoutMs = 800) {
  const ctx = vm.createContext({ Math, Object, Array, Map, Set, Number, String, Boolean, JSON, Error, Int32Array, Float64Array, Uint8Array });
  const serialized = JSON.stringify(input);
  const script = new vm.Script(
    `${code}\n` +
    `if (typeof ${fnName} !== 'function') throw new Error('Missing function ${fnName}');\n` +
    `const __res = ${fnName}(JSON.parse(${JSON.stringify(serialized)}));\n` +
    `JSON.stringify(__res === undefined ? null : __res);`
  );
  return JSON.parse(script.runInContext(ctx, { timeout: timeoutMs }));
}

export function runDecoupledFinishGate(solveCode, testCode, fnName = 'solve', timeoutMs = 800) {
  const ctx = vm.createContext({ Math, Object, Array, Map, Set, Number, String, Boolean, JSON, Error, Int32Array, Float64Array, Uint8Array });
  try {
    const script = new vm.Script(
      `${solveCode}\n` +
      `if (typeof ${fnName} !== 'function') throw new Error('Missing function ${fnName}');\n` +
      `${testCode}\n` +
      `if (typeof runTests !== 'function') throw new Error('Missing function runTests');\n` +
      `runTests(${fnName});`
    );
    script.runInContext(ctx, { timeout: timeoutMs });
    return { gateOk: true, error: null };
  } catch (err) {
    return {
      gateOk: false,
      error: String(err?.message ?? err).slice(0, 750),
    };
  }
}

export function gradeSolverSubmission(task, solveCode, timeoutMs = 800) {
  for (const ex of task.examples) {
    try {
      const got = evalSolver(solveCode, task.fnName, ex.input, timeoutMs);
      if (!isDeepStrictEqual(got, ex.expected)) {
        return { pass: false, exampleOk: false, hiddenFails: 120, reason: 'example_mismatch' };
      }
    } catch (err) {
      return {
        pass: false,
        exampleOk: false,
        hiddenFails: 120,
        reason: 'runtime_error: ' + String(err?.message ?? err).slice(0, 140),
      };
    }
  }

  const rng = makeMulberry32(task.hiddenSeed);
  let hiddenFails = 0;
  for (let i = 0; i < 120; i++) {
    const inst = task.genRandom(rng, i < 50);
    const exp = evalSolver(task.referenceCode, task.fnName, inst, timeoutMs);
    try {
      const got = evalSolver(solveCode, task.fnName, inst, timeoutMs);
      if (!isDeepStrictEqual(got, exp)) hiddenFails++;
    } catch {
      hiddenFails++;
    }
  }
  return {
    pass: hiddenFails === 0,
    exampleOk: true,
    hiddenFails,
    reason: hiddenFails === 0 ? null : `hidden_mismatch_${hiddenFails}_of_120`,
  };
}
