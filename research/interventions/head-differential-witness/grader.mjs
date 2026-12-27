// Deterministic node:vm execution and dual-suite (legacy v1_HEAD + v2 feature delta) grading for head-differential-witness.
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

function structuralDeepEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!structuralDeepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const k of ka) {
    if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
    if (!structuralDeepEqual(a[k], b[k])) return false;
  }
  return true;
}

export function evalModuleFn(code, fnName, input, timeoutMs = 800) {
  const ctx = vm.createContext({
    deepEqual: structuralDeepEqual,
  });
  const serialized = JSON.stringify(input);
  const script = new vm.Script(
    `const __fn = (() => {\n${code}\n;if (typeof ${fnName} !== 'function') throw new Error('Missing function ${fnName}');\nreturn ${fnName};\n})();\n` +
    `const __out = __fn(JSON.parse(${JSON.stringify(serialized)}));\n` +
    `JSON.stringify(__out === undefined ? null : __out);`
  );
  return JSON.parse(script.runInContext(ctx, { timeout: timeoutMs }));
}

export function runHeadFinishGate({ arm, v1HeadCode, v2CandidateCode, harnessCode, fnName, timeoutMs = 800 }) {
  const ctx = vm.createContext({
    deepEqual: structuralDeepEqual,
  });
  const harnessFn = arm === 'v2-unit-gate'
    ? 'verifyV2'
    : (arm === 'static-diff-preservation-gate' ? 'verifyStatic' : 'verifyDifferential');

  try {
    const invocation = arm === 'chianti-head-differential-gate'
      ? `const __clone = x => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));\n` +
        `${harnessFn}(x => __v1(__clone(x)), x => __v2(__clone(x)));`
      : `const __clone = x => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));\n` +
        `${harnessFn}(x => __v2(__clone(x)));`;

    const script = new vm.Script(
      `const __v1 = (() => {\n${v1HeadCode}\nreturn ${fnName};\n})();\n` +
      `const __v2 = (() => {\n${v2CandidateCode}\n;if (typeof ${fnName} !== 'function') throw new Error('Missing function ${fnName}');\nreturn ${fnName};\n})();\n` +
      `(() => {\n${harnessCode}\n;if (typeof ${harnessFn} !== 'function') throw new Error('Missing function ${harnessFn}');\n` +
      `${invocation}\n})();`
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

export function gradeBrownfieldSubmission(task, candidateCode, timeoutMs = 800) {
  const rngLeg = makeMulberry32(task.hiddenSeed);
  let legacyFails = 0;
  for (let i = 0; i < 60; i++) {
    const legIn = task.genLegacyInput(rngLeg);
    const exp = evalModuleFn(task.v1HeadCode, task.fnName, legIn, timeoutMs);
    try {
      const got = evalModuleFn(candidateCode, task.fnName, legIn, timeoutMs);
      if (!isDeepStrictEqual(got, exp)) legacyFails++;
    } catch {
      legacyFails++;
    }
  }

  const rngV2 = makeMulberry32(task.hiddenSeed ^ 0x9e3779b9);
  let v2Fails = 0;
  for (let i = 0; i < 40; i++) {
    const v2In = task.genV2Input(rngV2);
    const exp = evalModuleFn(task.v2OracleCode, task.fnName, v2In, timeoutMs);
    try {
      const got = evalModuleFn(candidateCode, task.fnName, v2In, timeoutMs);
      if (!isDeepStrictEqual(got, exp)) v2Fails++;
    } catch {
      v2Fails++;
    }
  }

  return {
    pass: legacyFails === 0 && v2Fails === 0,
    legacyOk: legacyFails === 0,
    v2Ok: v2Fails === 0,
    legacyFails,
    v2Fails,
    totalFails: legacyFails + v2Fails,
  };
}
