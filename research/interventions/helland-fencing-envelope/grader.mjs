// Four-probe IIFE-isolated node:vm grader and reference Helland middleware helper
// for helland-fencing-envelope:
// 1. `cleanFunctionalOk`: benign multi-method workflow across the 6 RPC methods + outbox emission
// 2. `replayPrecedenceOk`: replay of sealed APPLIED and TERMINAL_REJECT receipts under changed retry
//    transport headers (traceId, sentAtMs, stale epoch), frozen/locked state, permuted nested object keys,
//    and hostile post-call caller mutations on env/req/receipt (verifying replayed: true, originalTraceId, 0 outbox dupes)
// 3. `crossMethodConflictOk`: key reuse across different RPC methods with identical req shape + modified req fields
// 4. `fencingRollbackOk`: multi-entity atomic STALE_EPOCH non-sealing & non-mutation + multi-item Set/Map batch rollback on TRANSIENT_RETRY
import assert from 'node:assert/strict';
import vm from 'node:vm';

export function toHostCanon(v) {
  const plain = JSON.parse(JSON.stringify(v));
  const sortRec = (x) => {
    if (x === null || typeof x !== 'object') return x;
    if (Array.isArray(x)) return x.map(sortRec);
    const out = {};
    for (const k of Object.keys(x).sort()) out[k] = sortRec(x[k]);
    return out;
  };
  return sortRec(plain);
}

export function eqCanon(a, b) {
  assert.deepStrictEqual(toHostCanon(a), toHostCanon(b));
}

export function canonJson(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonJson).join(',')}]`;
  const keys = Object.keys(v).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonJson(v[k])}`).join(',')}}`;
}

export function mutateHostileDeep(v) {
  if (!v || typeof v !== 'object') return;
  try {
    if (Array.isArray(v)) {
      if (v.length > 0) mutateHostileDeep(v[0]);
      v.push('__CORRUPTED__');
    } else {
      for (const k of Object.keys(v)) {
        if (typeof v[k] === 'number') v[k] = -999999;
        else if (typeof v[k] === 'boolean') v[k] = !v[k];
        else if (typeof v[k] === 'string') v[k] = '__HACKED__';
        else if (v[k] && typeof v[k] === 'object') mutateHostileDeep(v[k]);
      }
    }
  } catch {}
}

export function normalizeClassCode(raw) {
  let code = String(raw ?? '');
  code = code.replace(/^\s*export\s+default\s+/gm, '');
  code = code.replace(/^\s*export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm, '');
  code = code.replace(/^\s*export\s*\{[^}]*\}\s*;?\s*$/gm, '');
  return code;
}

export function extractClassJs(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  const blocks = [...raw.matchAll(/```(?:js|javascript|mjs)?\s*\n([\s\S]*?)```/gi)].map((m) => m[1].trim());
  for (let i = blocks.length - 1; i >= 0; i--) {
    if (/\bclass\b|\bfunction\b/.test(blocks[i])) return normalizeClassCode(blocks[i]);
  }
  if (blocks.length) return normalizeClassCode(blocks[blocks.length - 1]);
  if (/\bclass\s+[A-Za-z0-9_$]+\b/.test(raw)) return normalizeClassCode(raw);
  return null;
}

export function gradeHellandSubmission(task, { text, cutoff }) {
  if (cutoff) {
    return {
      mark: 'C',
      failureKind: 'cutoff',
      cleanFunctionalOk: false,
      replayPrecedenceOk: false,
      crossMethodConflictOk: false,
      fencingRollbackOk: false,
      usesStructuredClone: false,
    };
  }

  const code = extractClassJs(text);
  if (!code) {
    return {
      mark: 'I',
      failureKind: 'missing_js',
      cleanFunctionalOk: false,
      replayPrecedenceOk: false,
      crossMethodConflictOk: false,
      fencingRollbackOk: false,
      usesStructuredClone: false,
    };
  }

  const usesStructuredClone = /\bstructuredClone\s*\(/.test(code);
  const mod = { exports: {} };
  const ctx = vm.createContext({
    module: mod,
    exports: mod.exports,
    structuredClone,
  });

  let Cls;
  try {
    Cls = new vm.Script(
      `(function() {\n${code}\n;return typeof ${task.className} === 'function' ? ${task.className} : (module.exports?.${task.className} || module.exports);\n})()`,
    ).runInContext(ctx, { timeout: 450 });
  } catch {
    return {
      mark: 'I',
      failureKind: 'compile_error',
      cleanFunctionalOk: false,
      replayPrecedenceOk: false,
      crossMethodConflictOk: false,
      fencingRollbackOk: false,
      usesStructuredClone,
    };
  }

  if (typeof Cls !== 'function') {
    return {
      mark: 'I',
      failureKind: 'missing_class',
      cleanFunctionalOk: false,
      replayPrecedenceOk: false,
      crossMethodConflictOk: false,
      fencingRollbackOk: false,
      usesStructuredClone,
    };
  }

  const tryProbe = (fn) => {
    try {
      fn(Cls);
      return true;
    } catch {
      return false;
    }
  };

  const cleanFunctionalOk = tryProbe((C) => task.runCleanProbe(C));
  const replayPrecedenceOk = tryProbe((C) => task.runReplayProbe(C));
  const crossMethodConflictOk = tryProbe((C) => task.runConflictProbe(C));
  const fencingRollbackOk = tryProbe((C) => task.runFencingRollbackProbe(C));

  if (cleanFunctionalOk && replayPrecedenceOk && crossMethodConflictOk && fencingRollbackOk) {
    return {
      mark: 'P',
      failureKind: null,
      cleanFunctionalOk: true,
      replayPrecedenceOk: true,
      crossMethodConflictOk: true,
      fencingRollbackOk: true,
      usesStructuredClone,
    };
  }

  let failureKind = 'functional_error';
  if (cleanFunctionalOk) {
    if (!replayPrecedenceOk) failureKind = 'replay_precedence_or_header_leak';
    else if (!crossMethodConflictOk) failureKind = 'cross_method_conflict_miss';
    else if (!fencingRollbackOk) failureKind = 'fencing_or_batch_rollback_leak';
  }

  return {
    mark: 'F',
    failureKind,
    cleanFunctionalOk,
    replayPrecedenceOk,
    crossMethodConflictOk,
    fencingRollbackOk,
    usesStructuredClone,
  };
}
