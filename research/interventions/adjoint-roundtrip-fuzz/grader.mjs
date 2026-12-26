// Cross-realm-safe value comparison, finish-gate executor, and arm-blind grader for adjoint-roundtrip-fuzz.
import vm from 'node:vm';

export const GATE_TIMEOUT_MS = 600;
export const VERIFY_TIMEOUT_MS = 1800;

export function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s;
  };
}

export function isPlainObject(x) {
  if (!x || typeof x !== 'object') return false;
  if (Array.isArray(x) || ArrayBuffer.isView(x)) return false;
  const proto = Object.getPrototypeOf(x);
  return proto === null || proto.constructor?.name === 'Object';
}

export function sameValue(a, b) {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (a.constructor?.name === 'Uint8Array' || b.constructor?.name === 'Uint8Array') {
    if (a.constructor?.name !== 'Uint8Array' || b.constructor?.name !== 'Uint8Array' || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!sameValue(a[i], b[i])) return false;
    return true;
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    for (const k of ka) {
      if (!Object.prototype.hasOwnProperty.call(b, k) || !sameValue(a[k], b[k])) return false;
    }
    return true;
  }
  return false;
}

export function extractFencedJs(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  const stripExport = s => s.replace(/^\s*export\s+(?=(?:class|function|const|let|var)\b)/gm, '');
  const blocks = [...raw.matchAll(/```(?:js|javascript|mjs)?\s+([\s\S]*?)```/gi)].map(m => m[1].trim());
  for (let i = blocks.length - 1; i >= 0; i--) {
    if (/\bfunction\b|\bclass\b|=>/.test(blocks[i])) return stripExport(blocks[i]);
  }
  if (blocks.length) return stripExport(blocks[blocks.length - 1]);
  if (/\bfunction\s+[A-Za-z0-9_$]+\s*\(/.test(raw)) return stripExport(raw);
  return null;
}

export function instantiateModule(code, exportsList) {
  const ctx = vm.createContext({ TextEncoder, TextDecoder });
  const bindings = exportsList
    .map(name => `${name}: (typeof ${name} !== 'undefined' ? ${name} : undefined)`)
    .join(', ');
  vm.runInContext(
    `${code}\n;globalThis.__mod = { ${bindings} }; globalThis.__runTests = (typeof runTests === 'function' ? runTests : null);`,
    ctx,
    { timeout: GATE_TIMEOUT_MS }
  );
  return { ctx, mod: ctx.__mod, hasRunTests: typeof ctx.__runTests === 'function' };
}

export function runFinishGate(code, exportsList) {
  try {
    const { ctx, mod, hasRunTests } = instantiateModule(code, exportsList);
    for (const name of exportsList) {
      if (typeof mod[name] !== 'function') {
        return { compiled: false, gateOk: false, error: `Missing required function ${name}` };
      }
    }
    if (!hasRunTests) {
      return { compiled: true, gateOk: false, error: 'Missing function runTests(mod)' };
    }
    vm.runInContext('__runTests(__mod);', ctx, { timeout: GATE_TIMEOUT_MS });
    return { compiled: true, gateOk: true, error: null };
  } catch (err) {
    return {
      compiled: false,
      gateOk: false,
      error: String(err?.stack || err?.message || err).slice(0, 1500),
    };
  }
}

export function gradeDualModule(task, code) {
  let mod, ctx;
  try {
    const inst = instantiateModule(code, task.exportsList);
    mod = inst.mod;
    ctx = inst.ctx;
    for (const name of task.exportsList) {
      if (typeof mod[name] !== 'function') {
        return { ok: false, failureStage: 'compile', reason: `Missing required function ${name}` };
      }
    }
  } catch (err) {
    return { ok: false, failureStage: 'compile', reason: String(err?.message || err).slice(0, 220) };
  }

  try {
    const VMUint8Array = vm.runInContext('Uint8Array', ctx);
    task.verify(mod, { VMUint8Array });
    return { ok: true, failureStage: null, reason: null };
  } catch (err) {
    return { ok: false, failureStage: 'laws', reason: String(err?.message || err).slice(0, 240) };
  }
}
