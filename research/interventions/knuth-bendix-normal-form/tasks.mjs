// Combined 10-domain benchmark and 2-sided single-realm node:vm grader for knuth-bendix-normal-form.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { TASKS_PART1 } from './tasks-part1.mjs';
import { TASKS_PART2 } from './tasks-part2.mjs';

export const TASKS = [...TASKS_PART1, ...TASKS_PART2];
assert.equal(TASKS.length, 10, 'Expected 10 prospective Knuth-Bendix normal-form tasks');

export const TASK_IDS = TASKS.map((t) => t.id);
export const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));

const SAFE_BUILTINS = Object.assign(Object.create(null), {
  assert,
  'node:assert': assert,
  'node:assert/strict': assert,
});

function safeRequire(specifier) {
  if (Object.hasOwn(SAFE_BUILTINS, specifier)) return SAFE_BUILTINS[specifier];
  throw new Error(`Disallowed module in sandbox: ${specifier}`);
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

export function gradeKnuthBendixSubmission(task, { text, cutoff }) {
  if (cutoff) {
    return {
      mark: 'C',
      failureKind: 'cutoff',
      completenessOk: false,
      soundnessOk: false,
    };
  }
  const code = extractClassJs(text);
  if (!code) {
    return {
      mark: 'I',
      failureKind: 'missing_js',
      completenessOk: false,
      soundnessOk: false,
    };
  }

  const mod = { exports: {} };
  const ctx = vm.createContext({
    module: mod,
    exports: mod.exports,
    require: safeRequire,
    URL,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    Buffer,
    structuredClone,
  });

  let clsOk = false;
  try {
    clsOk = new vm.Script(
      `globalThis.__Cls = (function() {\n${code}\n;return (typeof ${task.className} === 'function') ? ${task.className} : (module.exports?.${task.className} || module.exports);\n})(); typeof globalThis.__Cls === 'function';`,
    ).runInContext(ctx, { timeout: 600 });
  } catch {
    return {
      mark: 'I',
      failureKind: 'compile_error',
      completenessOk: false,
      soundnessOk: false,
    };
  }

  if (!clsOk) {
    return {
      mark: 'I',
      failureKind: 'missing_class',
      completenessOk: false,
      soundnessOk: false,
    };
  }

  const payload = task.buildPayload();
  ctx.__payloadJson = JSON.stringify({ ctorArg: task.ctorArg ?? null, ...payload });

  let completenessOk = false;
  let soundnessOk = false;
  let dedupOk = false;

  // Evaluate completeness (collapsing equivalents) and soundness (separating near-miss non-equivalents) independently inside single-realm VM
  try {
    completenessOk = new vm.Script(`
      (function() {
        const P = JSON.parse(__payloadJson);
        const inst = P.ctorArg !== null ? new globalThis.__Cls(P.ctorArg) : new globalThis.__Cls();
        for (const [a, b] of P.equivPairs) {
          const ka = inst.canonicalKey(a);
          const kb = inst.canonicalKey(b);
          if (typeof ka !== 'string' || ka !== kb || inst.areEquivalent(a, b) !== true) return false;
          const pairDedup = inst.deduplicate([a, b]);
          if (!Array.isArray(pairDedup) || pairDedup.length !== 1 || JSON.stringify(pairDedup[0]) !== JSON.stringify(a)) return false;
        }
        return true;
      })()
    `).runInContext(ctx, { timeout: 400 });
  } catch {
    completenessOk = false;
  }

  try {
    const resJson = new vm.Script(`
      (function() {
        const P = JSON.parse(__payloadJson);
        const inst = P.ctorArg !== null ? new globalThis.__Cls(P.ctorArg) : new globalThis.__Cls();
        for (const [a, b] of P.distinctPairs) {
          const ka = inst.canonicalKey(a);
          const kb = inst.canonicalKey(b);
          if (typeof ka !== 'string' || typeof kb !== 'string' || ka === kb || inst.areEquivalent(a, b) !== false) {
            return JSON.stringify({ sound: false, dedup: false });
          }
        }
        const uniqueItems = P.expectedDedupIndices.map((i) => P.dedupList[i]);
        const dedupUnique = inst.deduplicate(uniqueItems);
        if (!Array.isArray(dedupUnique) || JSON.stringify(dedupUnique) !== JSON.stringify(uniqueItems)) {
          return JSON.stringify({ sound: false, dedup: false });
        }
        const fullDedup = inst.deduplicate(P.dedupList);
        const dedup = Array.isArray(fullDedup) && JSON.stringify(fullDedup) === JSON.stringify(uniqueItems);
        return JSON.stringify({ sound: true, dedup });
      })()
    `).runInContext(ctx, { timeout: 400 });
    const parsed = JSON.parse(resJson);
    soundnessOk = parsed.sound;
    dedupOk = parsed.dedup;
  } catch {
    soundnessOk = false;
    dedupOk = false;
  }

  if (completenessOk && soundnessOk && dedupOk) {
    return {
      mark: 'P',
      failureKind: null,
      completenessOk: true,
      soundnessOk: true,
    };
  }

  let failureKind = 'both_failed_or_runtime_throw';
  if (!completenessOk && soundnessOk) failureKind = 'incomplete_under_normalization';
  else if (completenessOk && !soundnessOk) failureKind = 'unsound_over_coarsening_or_dedup';

  return {
    mark: 'F',
    failureKind,
    completenessOk,
    soundnessOk,
  };
}
