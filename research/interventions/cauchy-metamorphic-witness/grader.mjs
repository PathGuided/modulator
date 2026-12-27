// Deterministic node:vm witness execution and hidden grading for cauchy-metamorphic-witness.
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
  const ctx = vm.createContext({});
  const serialized = JSON.stringify(input);
  const script = new vm.Script(
    `${code}\n` +
    `if (typeof ${fnName} !== 'function') throw new Error('Missing function ${fnName}');\n` +
    `const __res = ${fnName}(JSON.parse(${JSON.stringify(serialized)}));\n` +
    `JSON.stringify(__res === undefined ? null : __res);`
  );
  return JSON.parse(script.runInContext(ctx, { timeout: timeoutMs }));
}

export function runWitnessGate(candidateCode, witnessCode, fnName = 'solve', timeoutMs = 800) {
  const ctx = vm.createContext({});
  try {
    const script = new vm.Script(
      `${candidateCode}\n` +
      `if (typeof ${fnName} !== 'function') throw new Error('Missing function ${fnName}');\n` +
      `${witnessCode}\n` +
      `if (typeof runWitness !== 'function') throw new Error('Missing function runWitness');\n` +
      `runWitness(${fnName});`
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

export function gradeCandidate(task, candidateCode, timeoutMs = 800) {
  // 1. Degenerate boundary anchors (N in {0, 1})
  let boundaryFails = 0;
  for (const b of task.boundaryCases) {
    const exp = evalSolver(task.referenceCode, task.fnName, b, timeoutMs);
    try {
      const got = evalSolver(candidateCode, task.fnName, b, timeoutMs);
      if (!isDeepStrictEqual(got, exp)) boundaryFails++;
    } catch {
      boundaryFails++;
    }
  }

  // 2. 100 seeded multi-step hidden instances
  const rng = makeMulberry32(task.hiddenSeed);
  let multiStepFails = 0;
  for (let i = 0; i < 100; i++) {
    const inst = task.genRandom(rng, i < 40);
    const exp = evalSolver(task.referenceCode, task.fnName, inst, timeoutMs);
    try {
      const got = evalSolver(candidateCode, task.fnName, inst, timeoutMs);
      if (!isDeepStrictEqual(got, exp)) multiStepFails++;
    } catch {
      multiStepFails++;
    }
  }

  const totalFails = boundaryFails + multiStepFails;
  return {
    pass: totalFails === 0,
    boundaryFails,
    multiStepFails,
    totalFails,
  };
}
