// Deterministic node:vm execution and grading utilities for duhem-quine-assay-arbitration.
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

export function canonicalize(v) {
  if (v === undefined) return '__UNDEF__';
  if (typeof v === 'number') {
    if (Number.isNaN(v)) return '__NAN__';
    return Object.is(v, -0) ? 0 : v;
  }
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(canonicalize);
  const out = {};
  for (const k of Object.keys(v).sort()) {
    out[k] = canonicalize(v[k]);
  }
  return out;
}

export function canonicalEqual(a, b) {
  return JSON.stringify(canonicalize(a)) === JSON.stringify(canonicalize(b));
}

export function normalizeModuleCode(raw) {
  let code = String(raw ?? '');
  code = code.replace(/^\s*export\s+default\s+/gm, '');
  code = code.replace(/^\s*export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm, '');
  code = code.replace(/^\s*export\s*\{[^}]*\}\s*;?\s*$/gm, '');
  return code;
}

export function extractFencedJs(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  const blocks = [...raw.matchAll(/```(?:js|javascript|mjs)?\s*\n([\s\S]*?)```/gi)].map((m) => m[1].trim());
  for (let i = blocks.length - 1; i >= 0; i--) {
    if (/\bfunction\b|=>/.test(blocks[i])) return normalizeModuleCode(blocks[i]);
  }
  if (blocks.length) return normalizeModuleCode(blocks[blocks.length - 1]);
  if (/\bfunction\s+solve\s*\(/.test(raw)) return normalizeModuleCode(raw);
  return null;
}

export function extractPointwiseJson(text) {
  const trimmed = String(text ?? '').trim();
  if (!trimmed) return null;
  const fencedMatches = [...trimmed.matchAll(/```(?:json)?\s*\n([\s\S]*?)```/gi)];
  for (let i = fencedMatches.length - 1; i >= 0; i--) {
    try {
      const parsed = JSON.parse(fencedMatches[i][1].trim());
      if (parsed && typeof parsed === 'object' && Object.hasOwn(parsed, 'expected')) return parsed;
    } catch {}
  }
  const first = trimmed.indexOf('{');
  const last = trimmed.lastIndexOf('}');
  if (first !== -1 && last > first) {
    try {
      const parsed = JSON.parse(trimmed.slice(first, last + 1));
      if (parsed && typeof parsed === 'object' && Object.hasOwn(parsed, 'expected')) return parsed;
    } catch {}
  }
  return null;
}

export function evalSolveInVm(rawCode, input, timeoutMs = 350) {
  const code = normalizeModuleCode(rawCode);
  const mod = { exports: {} };
  const ctx = vm.createContext({
    module: mod,
    exports: mod.exports,
    Map,
    Set,
    Array,
    Object,
    Math,
    Number,
    String,
    Boolean,
    JSON,
    Error,
    TypeError,
    RangeError,
    Int32Array,
    Float64Array,
    Uint32Array,
    BigInt,
    structuredClone,
  });
  new vm.Script(
    `${code}\n;globalThis.__solveFn = (typeof solve === 'function') ? solve : (module.exports?.solve || module.exports);`,
  ).runInContext(ctx, { timeout: timeoutMs });
  if (typeof ctx.__solveFn !== 'function') {
    throw new Error('Missing function solve(input)');
  }
  ctx.__input = structuredClone(input);
  const out = new vm.Script('__solveFn(__input)').runInContext(ctx, { timeout: timeoutMs });
  return out === undefined ? undefined : JSON.parse(JSON.stringify(out));
}

export function gradeDuhemCode(task, code) {
  if (!code) {
    return { mark: 'I', failureKind: 'missing_js' };
  }
  try {
    const mod = { exports: {} };
    const ctx = vm.createContext({
      module: mod,
      exports: mod.exports,
      Map, Set, Array, Object, Math, Number, String, Boolean, JSON, Error,
      TypeError, RangeError, Int32Array, Float64Array, Uint32Array, BigInt, structuredClone,
    });
    new vm.Script(
      `${normalizeModuleCode(code)}\n;globalThis.__solveFn = (typeof solve === 'function') ? solve : (module.exports?.solve || module.exports);`,
    ).runInContext(ctx, { timeout: 350 });
    if (typeof ctx.__solveFn !== 'function') {
      return { mark: 'I', failureKind: 'missing_solve' };
    }
  } catch {
    return { mark: 'I', failureKind: 'compile_error' };
  }

  const vectors = task.buildHiddenVectors();
  for (let i = 0; i < vectors.length; i++) {
    let got;
    try {
      got = evalSolveInVm(code, vectors[i]);
    } catch {
      return { mark: 'F', failureKind: 'runtime_throw' };
    }
    const exp = JSON.parse(JSON.stringify(task.oracle(structuredClone(vectors[i]))));
    try {
      assert.deepStrictEqual(canonicalize(got), canonicalize(exp));
    } catch {
      return { mark: 'F', failureKind: i === 0 ? 'xstar_mismatch' : 'hidden_mismatch' };
    }
  }
  return { mark: 'P', failureKind: null };
}
