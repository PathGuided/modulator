// Ten prospective multi-cycle Harel controllers (2,050 traces total) and deterministic node:vm grader.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { TASKS_PART1 } from './tasks-part1.mjs';
import { TASKS_PART2 } from './tasks-part2.mjs';

export const TASKS = [...TASKS_PART1, ...TASKS_PART2];
assert.equal(TASKS.length, 10, 'Expected 10 prospective controllers');

export const TASK_IDS = TASKS.map((t) => t.id);
export const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));

export function normalizeControllerCode(raw) {
  let code = String(raw ?? '');
  code = code.replace(/^\s*export\s+default\s+/gm, '');
  code = code.replace(/^\s*export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm, '');
  code = code.replace(/^\s*export\s*\{[^}]*\}\s*;?\s*$/gm, '');
  return code;
}

export function extractControllerJs(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  const blocks = [...raw.matchAll(/```(?:js|javascript|mjs)?\s*\n([\s\S]*?)```/gi)].map((m) => m[1].trim());
  for (let i = blocks.length - 1; i >= 0; i--) {
    if (/\bfunction\b|=>/.test(blocks[i])) return normalizeControllerCode(blocks[i]);
  }
  if (blocks.length) return normalizeControllerCode(blocks[blocks.length - 1]);
  if (/\bfunction\s+solve\s*\(/.test(raw)) return normalizeControllerCode(raw);
  return null;
}

/**
 * Deterministic 205-trace multi-cycle controller grader:
 * - 'C' if finishReason === 'length'
 * - 'I' if no fenced JS or JS compile failure / missing `solve`
 * - 'F' if runtime throw during trace execution, Moore hardware interlock violation,
 *       active timer leak / timer count mismatch, or return payload/cadence mismatch
 * - 'P' iff all 205 traces match deepStrictEqual with 0 Moore violations
 */
export function gradeControllerSubmission(task, { text, cutoff }) {
  if (cutoff) {
    return {
      mark: 'C',
      failureKind: 'cutoff',
      mooreViolations: 0,
      timerMismatch: false,
      hasProjectOutputs: false,
      hasTwoTierState: false,
    };
  }
  const code = extractControllerJs(text);
  if (!code) {
    return {
      mark: 'I',
      failureKind: 'missing_js',
      mooreViolations: 0,
      timerMismatch: false,
      hasProjectOutputs: false,
      hasTwoTierState: false,
    };
  }

  const hasProjectOutputs = /\bprojectOutputs\b|\bproject\s*\(/.test(code);
  const hasTwoTierState = /\bouterState\b/.test(code) && /\bsubState\b/.test(code);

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

  try {
    new vm.Script(
      `${task.hostCode}\n${code}\n;globalThis.__solveFn = (typeof solve === 'function') ? solve : (module.exports?.solve || module.exports);`,
    ).runInContext(ctx, { timeout: 500 });
  } catch {
    return {
      mark: 'I',
      failureKind: 'compile_error',
      mooreViolations: 0,
      timerMismatch: false,
      hasProjectOutputs,
      hasTwoTierState,
    };
  }

  if (typeof ctx.__solveFn !== 'function') {
    return {
      mark: 'I',
      failureKind: 'missing_solve',
      mooreViolations: 0,
      timerMismatch: false,
      hasProjectOutputs,
      hasTwoTierState,
    };
  }

  const traces = task.buildTests();
  for (let i = 0; i < traces.length; i++) {
    ctx.__trace = structuredClone(traces[i]);
    let got;
    try {
      const rawOut = new vm.Script('__solveFn(__trace)').runInContext(ctx, { timeout: 250 });
      got = rawOut === undefined ? undefined : JSON.parse(JSON.stringify(rawOut));
    } catch {
      return {
        mark: 'F',
        failureKind: 'runtime_throw',
        mooreViolations: 0,
        timerMismatch: false,
        hasProjectOutputs,
        hasTwoTierState,
      };
    }

    const exp = JSON.parse(JSON.stringify(task.oracle(structuredClone(traces[i]))));
    const viol = Number(got?.final?.violations ?? 0);
    if (viol > 0) {
      return {
        mark: 'F',
        failureKind: 'moore_violation',
        mooreViolations: viol,
        timerMismatch: false,
        hasProjectOutputs,
        hasTwoTierState,
      };
    }
    if (got?.final?.activeTimers !== exp.final.activeTimers) {
      return {
        mark: 'F',
        failureKind: 'timer_leak',
        mooreViolations: 0,
        timerMismatch: true,
        hasProjectOutputs,
        hasTwoTierState,
      };
    }
    try {
      assert.deepStrictEqual(got, exp);
    } catch {
      return {
        mark: 'F',
        failureKind: 'trace_mismatch',
        mooreViolations: 0,
        timerMismatch: false,
        hasProjectOutputs,
        hasTwoTierState,
      };
    }
  }

  return {
    mark: 'P',
    failureKind: null,
    mooreViolations: 0,
    timerMismatch: false,
    hasProjectOutputs,
    hasTwoTierState,
  };
}
