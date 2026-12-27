// Single-realm IIFE-isolated node:vm grader and P-invariant fault classifier for petri-place-invariants.
import vm from 'node:vm';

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

export function structuralDeepEqual(a, b) {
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

export function sanitizeCandidateJs(code) {
  return String(code)
    .replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '')
    .replace(/^\s*(?:const|let|var)\s+[^=]+=\s*require\(['"][^'"]+['"]\);?\s*$/gm, '')
    .replace(/\bexport\s+(?:default\s+)?/g, '');
}

export function extractFencedJs(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  const blocks = [...raw.matchAll(/```(?:js|javascript|mjs)[ \t]*\r?\n([\s\S]*?)```/gi)].map(m => m[1].trim());
  for (let i = blocks.length - 1; i >= 0; i--) {
    if (/\bfunction\b|\bclass\b|=>/.test(blocks[i])) return sanitizeCandidateJs(blocks[i]);
  }
  return blocks.length > 0 ? sanitizeCandidateJs(blocks[blocks.length - 1]) : null;
}

export function evalWorkflowFn(code, fnName, input, timeoutMs = 400) {
  const ctx = vm.createContext({
    deepEqual: structuralDeepEqual,
    require: (mod) => {
      if (mod === 'assert' || mod === 'node:assert' || mod === 'node:assert/strict') {
        const fn = (cond, msg) => { if (!cond) throw new Error(msg || 'Assertion failed'); };
        fn.strictEqual = (a, b, m) => { if (!Object.is(a, b)) throw new Error(m || `${a} !== ${b}`); };
        fn.deepStrictEqual = (a, b, m) => { if (!structuralDeepEqual(a, b)) throw new Error(m || 'deepStrictEqual failed'); };
        return fn;
      }
      throw new Error('Disallowed require: ' + mod);
    },
  });
  const serialized = JSON.stringify(input);
  const script = new vm.Script(
    `const __fn = (function() {\n${code}\n;if (typeof ${fnName} !== 'function') throw new Error('Missing function ${fnName}');\nreturn ${fnName};\n})();\n` +
    `const __out = __fn(JSON.parse(${JSON.stringify(serialized)}));\n` +
    `JSON.stringify(__out === undefined ? null : __out);`
  );
  return JSON.parse(script.runInContext(ctx, { timeout: timeoutMs }));
}

function hasNegativePlaceNumber(obj) {
  if (typeof obj === 'number') return !Number.isFinite(obj) || obj < 0;
  if (obj === null || typeof obj !== 'object') return false;
  if (Array.isArray(obj)) return obj.some(hasNegativePlaceNumber);
  return Object.values(obj).some(hasNegativePlaceNumber);
}

// Grades candidate across 80 seeded multi-step workflow traces and classifies the first primary failure mode:
// 'pass' | 'runtime_throw' | 'negative_place' | 'p_invariant_violation' | 'transition_mismatch'
export function gradeWorkflowSubmission(task, candidateCode, timeoutMs = 400) {
  const rng = makeMulberry32(task.hiddenSeed);
  let failCount = 0;
  let primaryFault = 'pass';

  for (let i = 0; i < 80; i++) {
    const inp = task.genTrace(rng, i);
    const exp = evalWorkflowFn(task.oracleCode, task.fnName, inp, timeoutMs);
    let got;
    try {
      got = evalWorkflowFn(candidateCode, task.fnName, inp, timeoutMs);
    } catch {
      failCount++;
      if (primaryFault === 'pass') primaryFault = 'runtime_throw';
      continue;
    }

    if (!structuralDeepEqual(got, exp)) {
      failCount++;
      if (primaryFault === 'pass') {
        const candState = got && typeof got === 'object' ? got.state : null;
        if (!candState || typeof candState !== 'object') {
          primaryFault = 'runtime_throw';
        } else if (hasNegativePlaceNumber(candState)) {
          primaryFault = 'negative_place';
        } else if (!task.checkPInvariants(candState, exp.state, inp)) {
          primaryFault = 'p_invariant_violation';
        } else {
          primaryFault = 'transition_mismatch';
        }
      }
    }
  }

  return {
    pass: failCount === 0,
    failCount,
    primaryFault,
  };
}
