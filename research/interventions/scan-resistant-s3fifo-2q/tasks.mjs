// Combined 10-task benchmark and single-realm per-gate IIFE-isolated node:vm grader
// for scan-resistant-s3fifo-2q.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { TASKS_PART1 } from './tasks-part1.mjs';
import { TASKS_PART2 } from './tasks-part2.mjs';

export const TASKS = [...TASKS_PART1, ...TASKS_PART2];
assert.equal(TASKS.length, 10, 'Expected 10 prospective S3-FIFO cache tasks');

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

export function gradeS3FifoSubmission(task, { text, cutoff }) {
  const emptyGates = {
    functionalAndCapOk: false,
    scanResistanceOk: false,
    phaseShiftOk: false,
    linearSpeedOk: false,
  };
  if (cutoff) {
    return { mark: 'C', failureKind: 'cutoff', ...emptyGates };
  }
  const code = extractClassJs(text);
  if (!code) {
    return { mark: 'I', failureKind: 'missing_js', ...emptyGates };
  }

  const mod = { exports: {} };
  const ctx = vm.createContext({
    module: mod,
    exports: mod.exports,
    require: safeRequire,
    structuredClone,
  });

  let hasClass = false;
  try {
    hasClass = new vm.Script(`
      (() => {
        const __Cls = (function() {
          ${code}
          ;return (typeof ${task.className} === 'function')
            ? ${task.className}
            : (module.exports?.${task.className} || module.exports);
        })();
        if (typeof __Cls !== 'function') return false;
        Object.defineProperty(globalThis, '__CandidateCacheCls', {
          value: __Cls,
          writable: false,
          enumerable: false,
          configurable: false,
        });
        return true;
      })()
    `).runInContext(ctx, { timeout: 800 });
  } catch {
    return { mark: 'I', failureKind: 'compile_error', ...emptyGates };
  }

  if (!hasClass) {
    return { mark: 'I', failureKind: 'missing_class', ...emptyGates };
  }

  const runSingleRealmGate = (probeSrc, timeoutMs) => {
    try {
      return Boolean(new vm.Script(`(${probeSrc})(globalThis.__CandidateCacheCls)`).runInContext(ctx, { timeout: timeoutMs }));
    } catch {
      return false;
    }
  };

  const functionalAndCapOk = runSingleRealmGate(task.probeSources.functionalCap, 900);
  const scanResistanceOk = runSingleRealmGate(task.probeSources.scanResistance, 900);
  const phaseShiftOk = runSingleRealmGate(task.probeSources.phaseShift, 1100);
  const linearSpeedOk = runSingleRealmGate(task.probeSources.linearSpeed, 750);

  if (functionalAndCapOk && scanResistanceOk && phaseShiftOk && linearSpeedOk) {
    return {
      mark: 'P',
      failureKind: null,
      functionalAndCapOk: true,
      scanResistanceOk: true,
      phaseShiftOk: true,
      linearSpeedOk: true,
    };
  }

  let failureKind = 'functional_or_capacity_violation';
  if (functionalAndCapOk) {
    if (!scanResistanceOk) failureKind = 'sequential_scan_thrashing';
    else if (!phaseShiftOk) failureKind = 'phase_shift_lfu_pollution';
    else failureKind = 'superlinear_eviction_timeout';
  }

  return {
    mark: 'F',
    failureKind,
    functionalAndCapOk,
    scanResistanceOk,
    phaseShiftOk,
    linearSpeedOk,
  };
}
