// Combined 10-controller benchmark and 4-probe IIFE-isolated node:vm grader for antiwindup-backpressure-control.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { TASKS_PART1 } from './tasks-part1.mjs';
import { TASKS_PART2 } from './tasks-part2.mjs';

export const TASKS = [...TASKS_PART1, ...TASKS_PART2];
assert.equal(TASKS.length, 10, 'Expected 10 prospective closed-loop control tasks');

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

export function gradeControlSubmission(task, { text, cutoff }) {
  if (cutoff) {
    return {
      mark: 'C',
      failureKind: 'cutoff',
      steadyTrackingOk: false,
      antiWindupOk: false,
      schmittHysteresisOk: false,
      deadlineSheddingOk: false,
    };
  }
  const code = extractClassJs(text);
  if (!code) {
    return {
      mark: 'I',
      failureKind: 'missing_js',
      steadyTrackingOk: false,
      antiWindupOk: false,
      schmittHysteresisOk: false,
      deadlineSheddingOk: false,
    };
  }

  const mod = { exports: {} };
  const ctx = vm.createContext({
    module: mod,
    exports: mod.exports,
    require: safeRequire,
    structuredClone,
  });

  let Cls;
  try {
    Cls = new vm.Script(
      `(function() {\n${code}\n;return (typeof ${task.className} === 'function') ? ${task.className} : (module.exports?.${task.className} || module.exports);\n})()`,
    ).runInContext(ctx, { timeout: 600 });
  } catch {
    return {
      mark: 'I',
      failureKind: 'compile_error',
      steadyTrackingOk: false,
      antiWindupOk: false,
      schmittHysteresisOk: false,
      deadlineSheddingOk: false,
    };
  }

  if (typeof Cls !== 'function') {
    return {
      mark: 'I',
      failureKind: 'missing_class',
      steadyTrackingOk: false,
      antiWindupOk: false,
      schmittHysteresisOk: false,
      deadlineSheddingOk: false,
    };
  }

  const runProbeSafe = (fn) => {
    try {
      // Time the invocation without exposing the probe in the submission's globals.
      vm.runInNewContext('probe()', { probe: () => fn(Cls) }, { timeout: 600 });
      return true;
    } catch {
      return false;
    }
  };

  const steadyTrackingOk = runProbeSafe((C) => task.runSteadyProbe(C));
  const antiWindupOk = runProbeSafe((C) => task.runAntiWindupProbe(C));
  const schmittHysteresisOk = runProbeSafe((C) => task.runSchmittProbe(C));
  const deadlineSheddingOk = runProbeSafe((C) => task.runDeadlineProbe(C));

  if (steadyTrackingOk && antiWindupOk && schmittHysteresisOk && deadlineSheddingOk) {
    return {
      mark: 'P',
      failureKind: null,
      steadyTrackingOk: true,
      antiWindupOk: true,
      schmittHysteresisOk: true,
      deadlineSheddingOk: true,
    };
  }

  let failureKind = 'steady_tracking_error';
  if (steadyTrackingOk) {
    if (!antiWindupOk) failureKind = 'integrator_windup';
    else if (!schmittHysteresisOk) failureKind = 'threshold_chattering';
    else failureKind = 'stale_deadline_admission';
  }

  return {
    mark: 'F',
    failureKind,
    steadyTrackingOk,
    antiWindupOk,
    schmittHysteresisOk,
    deadlineSheddingOk,
  };
}
