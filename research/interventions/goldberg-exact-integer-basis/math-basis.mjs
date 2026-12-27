// Reference exact BigInt rational basis, Hamilton largest-remainder apportionment,
// naive IEEE-754 float reference stub (for check.mjs sensitivity proof), and VM grader
// for goldberg-exact-integer-basis.
import assert from 'node:assert/strict';
import vm from 'node:vm';

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function gcd(a, b) {
  a = a < 0n ? -a : a;
  b = b < 0n ? -b : b;
  while (b > 0n) {
    const t = a % b;
    a = b;
    b = t;
  }
  return a;
}

export function makeRat(n, d = 1n) {
  if (d === 0n) throw new Error('Zero denominator');
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  if (n === 0n) return { n: 0n, d: 1n };
  const g = gcd(n, d);
  return { n: n / g, d: d / g };
}

export const ZERO = { n: 0n, d: 1n };
export const ONE = { n: 1n, d: 1n };
export const HUNDRED = { n: 100n, d: 1n };

export const ratAdd = (a, b) => makeRat(a.n * b.d + b.n * a.d, a.d * b.d);
export const ratSub = (a, b) => makeRat(a.n * b.d - b.n * a.d, a.d * b.d);
export const ratMul = (a, b) => makeRat(a.n * b.n, a.d * b.d);
export const ratDiv = (a, b) => makeRat(a.n * b.d, a.d * b.n);
export const ratCmp = (a, b) => {
  const lhs = a.n * b.d;
  const rhs = b.n * a.d;
  return lhs < rhs ? -1 : lhs > rhs ? 1 : 0;
};
export const ratMax = (a, b) => (ratCmp(a, b) >= 0 ? a : b);
export const ratMin = (a, b) => (ratCmp(a, b) <= 0 ? a : b);

export function parseToRat(v) {
  const s = String(v).trim();
  const neg = s.startsWith('-');
  const clean = neg || s.startsWith('+') ? s.slice(1) : s;
  const [mant, expPart] = clean.split(/[eE]/);
  const exp = expPart ? parseInt(expPart, 10) : 0;
  const [w, f = ''] = mant.split('.');
  const digits = (w || '0') + f;
  const decPlaces = f.length - exp;
  if (decPlaces >= 0) {
    const scale = 10n ** BigInt(decPlaces);
    const num = BigInt(digits);
    return makeRat(neg ? -num : num, scale);
  }
  const mult = 10n ** BigInt(-decPlaces);
  return makeRat((neg ? -BigInt(digits) : BigInt(digits)) * mult, 1n);
}

export function roundRatToCents(r, mode) {
  const num = r.n * 100n;
  const den = r.d;
  const neg = num < 0n;
  const mag = neg ? -num : num;
  let q = mag / den;
  const rem = mag % den;
  const twoRem = 2n * rem;
  if (mode === 'half-even') {
    if (twoRem > den || (twoRem === den && (q & 1n) === 1n)) q += 1n;
  } else if (mode === 'half-up') {
    if (twoRem >= den) q += 1n;
  } else {
    throw new Error(`Unknown rounding mode: ${mode}`);
  }
  return neg ? -q : q;
}

export function centsToRat(cents) {
  return makeRat(cents, 100n);
}

export function fmtCents(cents) {
  const neg = cents < 0n;
  const mag = neg ? -cents : cents;
  return `${neg && mag > 0n ? '-' : ''}${(mag / 100n).toString()}.${(mag % 100n).toString().padStart(2, '0')}`;
}

export function hamiltonSplitCents(poolCents, items) {
  const neg = poolCents < 0n;
  const magPool = neg ? -poolCents : poolCents;
  let sumW = ZERO;
  for (const it of items) sumW = ratAdd(sumW, it.weight);
  if (sumW.n === 0n) return items.map((it) => ({ id: it.id, cents: 0n }));

  let baseSum = 0n;
  const rows = items.map((it) => {
    const q = ratDiv(ratMul({ n: magPool, d: 1n }, it.weight), sumW);
    const base = q.n / q.d;
    const rem = { n: q.n % q.d, d: q.d };
    baseSum += base;
    return { id: it.id, base, rem, bonus: 0n };
  });

  const leftover = Number(magPool - baseSum);
  rows
    .slice()
    .sort((a, b) => {
      const lhs = a.rem.n * b.rem.d;
      const rhs = b.rem.n * a.rem.d;
      if (lhs !== rhs) return lhs > rhs ? -1 : 1;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    })
    .slice(0, leftover)
    .forEach((r) => {
      r.bonus = 1n;
    });

  return rows.map((r) => ({
    id: r.id,
    cents: neg ? -(r.base + r.bonus) : r.base + r.bonus,
  }));
}

export function normalizeSolveCode(raw) {
  let code = String(raw ?? '');
  code = code.replace(/^\s*export\s+default\s+/gm, '');
  code = code.replace(/^\s*export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm, '');
  code = code.replace(/^\s*export\s*\{[^}]*\}\s*;?\s*$/gm, '');
  return code;
}

export function extractSolveJs(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  const blocks = [...raw.matchAll(/```(?:js|javascript|mjs)?\s*\n([\s\S]*?)```/gi)].map((m) => m[1].trim());
  for (let i = blocks.length - 1; i >= 0; i--) {
    if (/\bfunction\s+solve\b/.test(blocks[i])) return normalizeSolveCode(blocks[i]);
  }
  for (let i = blocks.length - 1; i >= 0; i--) {
    if (/\bfunction\b|=>/.test(blocks[i])) return normalizeSolveCode(blocks[i]);
  }
  if (blocks.length) return normalizeSolveCode(blocks[blocks.length - 1]);
  if (/\bfunction\s+solve\b/.test(raw)) return normalizeSolveCode(raw);
  return null;
}

export function gradeGoldbergReply(task, { text, cutoff }) {
  if (cutoff) {
    return {
      mark: 'C',
      failureKind: 'cutoff',
      vectorsPassed: 0,
      usesBigInt: false,
    };
  }
  const code = extractSolveJs(text);
  if (!code) {
    return {
      mark: 'I',
      failureKind: 'missing_js',
      vectorsPassed: 0,
      usesBigInt: false,
    };
  }

  const usesBigInt = /\bBigInt\b|\d+n\b/.test(code);
  const mod = { exports: {} };
  const ctx = vm.createContext({
    module: mod,
    exports: mod.exports,
    structuredClone,
  });

  let solveFn;
  try {
    solveFn = new vm.Script(
      `(function() {\n${code}\n;return typeof solve === 'function' ? solve : (module.exports?.solve || module.exports);\n})()`,
    ).runInContext(ctx, { timeout: 450 });
  } catch {
    return {
      mark: 'I',
      failureKind: 'compile_error',
      vectorsPassed: 0,
      usesBigInt,
    };
  }

  if (typeof solveFn !== 'function') {
    return {
      mark: 'I',
      failureKind: 'missing_solve',
      vectorsPassed: 0,
      usesBigInt,
    };
  }

  const vectors = task.buildVectors();
  let vectorsPassed = 0;
  for (let i = 0; i < vectors.length; i++) {
    ctx.__solveFn = solveFn;
    ctx.__input = structuredClone(vectors[i]);
    let got;
    try {
      const out = new vm.Script('__solveFn(__input)').runInContext(ctx, { timeout: 350 });
      got = JSON.parse(JSON.stringify(out));
    } catch (e) {
      const msg = String(e?.message || e);
      return {
        mark: 'F',
        failureKind: msg.includes('BigInt') ? 'bigint_type_mix_or_serialize' : 'runtime_throw',
        vectorsPassed,
        usesBigInt,
      };
    }
    const exp = task.oracle(structuredClone(vectors[i]));
    try {
      assert.deepStrictEqual(got, exp);
      vectorsPassed += 1;
    } catch {
      return {
        mark: 'F',
        failureKind: 'numerical_drift',
        vectorsPassed,
        usesBigInt,
      };
    }
  }

  return {
    mark: 'P',
    failureKind: null,
    vectorsPassed,
    usesBigInt,
  };
}
