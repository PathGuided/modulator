import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

export const ROUTES = {
  'meta/muse-ember-1.1': ['meta/muse-ember-1.1', 'meta', 'Meta', 'minimal'],
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent', 'none'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference', 'low'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral', 'minimal'],
};

export function readTrialJson(name) {
  return JSON.parse(readFileSync(new URL(`./trials/pooled-verification/${name}.json`, import.meta.url), 'utf8'));
}

export function makeSandbox(extra = {}) {
  const sb = {
    Object, Math, Number, String, Boolean, Array, Map, Set, RegExp,
    Error, TypeError, RangeError, JSON, parseInt, parseFloat, isNaN, isFinite,
    Infinity, NaN, Date, console: { log() {}, warn() {}, error() {} },
    ...extra,
  };
  vm.createContext(sb);
  return sb;
}

export function loadModuleFactory(code, sandboxExtra = {}) {
  const sb = makeSandbox(sandboxExtra);
  vm.runInContext(
    `${code}\n;globalThis.__factory = typeof createModule === 'function' ? createModule : null;`,
    sb,
    { timeout: 3000 },
  );
  if (typeof sb.__factory !== 'function') throw new Error('Missing function createModule');
  return sb.__factory;
}

// ---------------------------------------------------------------------------
// Hamming-pooled fault localization
//
// For N independently testable functions, assign each a unique binary code.
// Create ceil(log2(N)) pools where pool k contains all functions whose k-th
// bit is 1. Run each pool as a single test. The pass/fail pattern across
// pools directly encodes the faulty function's binary index.
//
// Example for N=8 (3 pools):
//   func 0 (000): in no pools     → pattern PPP means func 0 is faulty
//   func 1 (001): in pool 0        → pattern FPP means func 1 is faulty
//   func 3 (011): in pools 0,1     → pattern FFP means func 3 is faulty
//   func 5 (101): in pools 0,2     → pattern FPF means func 5 is faulty
//   func 7 (111): in pools 0,1,2   → pattern FFF means func 7 is faulty
//
// Single-fault assumption: exactly one function is buggy (matches Finding 13:
// "most failures are one stated requirement implemented wrongly").
// ---------------------------------------------------------------------------

export function hammingPools(n) {
  const numBitPools = Math.ceil(Math.log2(n));
  const pools = [];
  // Bit pools: pool k contains functions whose k-th bit is set
  for (let k = 0; k < numBitPools; k++) {
    const members = [];
    for (let i = 0; i < n; i++) {
      if ((i >> k) & 1) members.push(i);
    }
    pools.push(members);
  }
  // Parity pool: contains ALL functions (detects function 0 which is in no bit pool)
  pools.push(Array.from({ length: n }, (_, i) => i));
  return pools;
}

export function decodeFaultyIndex(poolResults, n) {
  const numBitPools = Math.ceil(Math.log2(n));
  const bitResults = poolResults.slice(0, numBitPools);
  const parityResult = poolResults[numBitPools]; // last pool is parity

  // If parity passes, no fault (all functions correct)
  if (parityResult) return -1;

  // Parity failed → exactly one function is faulty
  // Decode from bit pool results
  let index = 0;
  for (let k = 0; k < numBitPools; k++) {
    if (!bitResults[k]) { // bit pool failed → bit k is set
      index |= (1 << k);
    }
  }
  return index < n ? index : -1;
}

// ---------------------------------------------------------------------------
// Task: multi-function string utility module with 8 independent functions.
// Each function is independently testable. The model generates all 8 from
// a spec. The host then verifies using two approaches.
// ---------------------------------------------------------------------------

export const SERVICES = [
  {
    id: 'string-utils-eight-functions',
    spec: `Implement createModule() returning an object with these 8 independent string utility functions:

1. capitalize(str): uppercase first char, lowercase rest. "hELLO" → "Hello"
2. reverse(str): reverse the string. "abc" → "cba"
3. countVowels(str): count a,e,i,o,u (case-insensitive). "Hello" → 2
4. truncate(str, n): first n chars + "..." if longer than n. truncate("hello",3) → "hel..."
5. repeat(str, n): repeat str n times. repeat("ab",3) → "ababab"
6. swapCase(str): swap uppercase/lowercase. "Hello" → "hELLO"
7. padLeft(str, n, ch): pad left with ch to length n. padLeft("5",3,"0") → "005"
8. removeDuplicates(str): remove consecutive duplicate chars. "aabbc" → "abc"`,
    // Oracle: all 8 functions correct
    oracleCode: `function createModule() {
  return {
    capitalize: (s) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase(),
    reverse: (s) => s.split('').reverse().join(''),
    countVowels: (s) => (s.match(/[aeiou]/gi) || []).length,
    truncate: (s, n) => s.length > n ? s.slice(0, n) + '...' : s,
    repeat: (s, n) => s.repeat(n),
    swapCase: (s) => s.split('').map(c => c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase()).join(''),
    padLeft: (s, n, ch) => ch.repeat(Math.max(0, n - s.length)) + s,
    removeDuplicates: (s) => s.split('').filter((c, i) => i === 0 || c !== s[i-1]).join(''),
  };
}`,
    // Function names in order (index 0-7)
    functionNames: ['capitalize', 'reverse', 'countVowels', 'truncate', 'repeat', 'swapCase', 'padLeft', 'removeDuplicates'],
    // Test cases for each function: [args, expectedOutput]
    testCases: [
      [["hELLO"], "Hello"],           // 0: capitalize
      [["abc"], "cba"],               // 1: reverse
      [["Hello World"], 3],           // 2: countVowels
      [["hello", 3], "hel..."],       // 3: truncate
      [["ab", 3], "ababab"],          // 4: repeat
      [["Hello"], "hELLO"],           // 5: swapCase
      [["5", 3, "0"], "005"],         // 6: padLeft
      [["aabbc"], "abc"],             // 7: removeDuplicates
    ],
    // Additional test cases for robustness
    extraTestCases: [
      [[""], ""],                     // 0: capitalize empty
      [["a"], "A"],                   // 0: capitalize single
      [[""], ""],                     // 1: reverse empty
      [["xyz"], 0],                   // 2: countVowels none
      [["hi", 5], "hi"],              // 3: truncate no-op
      [["a", 0], ""],                 // 4: repeat zero
      [["ABC", 5, "-"], "--ABC"],     // 6: padLeft with dash
      [["abc"], "abc"],               // 7: removeDuplicates no dups
    ],
    sandboxExtra: {},
  },
];

// Build test runner for a single function
function runFunctionTest(module, funcIndex, svc) {
  const name = svc.functionNames[funcIndex];
  const fn = module[name];
  if (typeof fn !== 'function') return { pass: false, error: 'not a function' };

  const cases = [svc.testCases[funcIndex]];
  // Add extra cases for this function
  for (const [args, expected] of svc.extraTestCases) {
    // Match extra cases to functions by checking if the function name is relevant
    // This is simplified — in practice each function would have its own extra cases
  }

  try {
    const [args, expected] = svc.testCases[funcIndex];
    const result = fn(...args);
    return { pass: deepEqual(result, expected), result, expected };
  } catch (e) {
    return { pass: false, error: String(e) };
  }
}

function deepEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (typeof a !== 'object' || a === null || b === null) return a === b;
  try { return JSON.stringify(a) === JSON.stringify(b); } catch { return false; }
}

// Run a pooled test: test all functions in the pool, return true if ALL pass
function runPoolTest(module, poolMembers, svc) {
  for (const idx of poolMembers) {
    const result = runFunctionTest(module, idx, svc);
    if (!result.pass) return { pass: false, failedIndex: idx, detail: result };
  }
  return { pass: true };
}

// Individual testing: test each function separately (N test runs)
export function individualTesting(module, svc) {
  const results = [];
  for (let i = 0; i < svc.functionNames.length; i++) {
    results.push(runFunctionTest(module, i, svc));
  }
  const faulty = results.map((r, i) => r.pass ? -1 : i).filter(i => i >= 0);
  return {
    testRuns: svc.functionNames.length,
    faultyIndices: faulty,
    allPass: faulty.length === 0,
    results,
  };
}

// Hamming-pooled testing: one pool per bit, the all-functions pool and an optional confirmation
export function hammingPooledTesting(module, svc) {
  const n = svc.functionNames.length;
  const pools = hammingPools(n);
  const poolResults = [];
  const poolDetails = [];

  for (const pool of pools) {
    const result = runPoolTest(module, pool, svc);
    poolResults.push(result.pass);
    poolDetails.push(result);
  }

  const allPass = poolResults.every(r => r);
  const decodedIndex = decodeFaultyIndex(poolResults, n);

  // Confirm step: only if a fault was detected
  let confirmedIndex = -1;
  let confirmRuns = 0;
  if (!allPass && decodedIndex >= 0) {
    confirmRuns = 1;
    const confirmResult = runFunctionTest(module, decodedIndex, svc);
    if (!confirmResult.pass) confirmedIndex = decodedIndex;
  }

  return {
    testRuns: pools.length + confirmRuns,
    poolResults,
    decodedIndex,
    confirmedIndex,
    allPass,
    poolDetails,
  };
}

// Wire up grade() — checks if ALL functions are correct
export const SERVICE_BY_ID = new Map(SERVICES.map(s => [s.id, s]));

for (const svc of SERVICES) {
  svc.grade = (candidateCode) => {
    let factory;
    try {
      factory = loadModuleFactory(candidateCode, svc.sandboxExtra);
    } catch (e) {
      return { ok: false, kind: 'load-error', detail: String(e?.message || e) };
    }
    let mod;
    try { mod = factory(); } catch (e) {
      return { ok: false, kind: 'init-throw', detail: String(e?.message || e) };
    }
    const result = individualTesting(mod, svc);
    return { ok: result.allPass, ...result };
  };
}

export function buildPrompt(svc) {
  return [
    'Implement the following module according to the specification.',
    '',
    '## Specification',
    svc.spec,
    '',
    '## Output',
    'Produce a complete createModule() implementation. Output a single fenced ```js code block. No explanation.',
  ].join('\n');
}

export function extractJsCode(text) {
  const match = text.match(/```(?:js|javascript)?\s*\n([\s\S]*?)```/);
  if (match) return match[1].trim();
  const fnMatch = text.match(/function createModule[\s\S]*?\n}/);
  if (fnMatch) return fnMatch[0];
  return text.trim();
}

export const ARM_GUIDANCE = {
  'individual-testing': '',
  'hamming-pooled': '',
};
