// Task registry & single-realm node:vm grader for Study AV-1 (hdr-subbucket-percentile-histogram).
import vm from 'node:vm';
import { HDR_PROBE_HELPERS } from './hdr-shared.mjs';
import { TASKS_PART1 } from './tasks-part1.mjs';
import { TASKS_PART2 } from './tasks-part2.mjs';

export const TASKS = [...TASKS_PART1, ...TASKS_PART2];
export const TASK_IDS = TASKS.map((t) => t.id);
export const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));

export function extractClassJs(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  const norm = (s) =>
    s
      .replace(/^\s*export\s+default\s+/gm, '')
      .replace(/^\s*export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm, '')
      .replace(/^\s*export\s*\{[^}]*\}\s*;?\s*$/gm, '');
  const blocks = [...raw.matchAll(/```(?:js|javascript|mjs)?\s*\n([\s\S]*?)```/gi)].map((m) => m[1].trim());
  for (let i = blocks.length - 1; i >= 0; i--) {
    if (/\bclass\b|\bfunction\b/.test(blocks[i])) return norm(blocks[i]);
  }
  if (blocks.length) return norm(blocks[blocks.length - 1]);
  if (/\bclass\s+[A-Za-z0-9_$]+\b/.test(raw)) return norm(raw);
  return null;
}

export function gradeHdrSubmission(task, { text, cutoff }) {
  if (cutoff) {
    return {
      mark: 'C',
      failureKind: 'cutoff',
      quantilesOk: false,
      coordOmissionOk: false,
      mergeSubtractMemOk: false,
      speedOk: false,
    };
  }
  const code = extractClassJs(text);
  if (!code) {
    return {
      mark: 'I',
      failureKind: 'missing_js',
      quantilesOk: false,
      coordOmissionOk: false,
      mergeSubtractMemOk: false,
      speedOk: false,
    };
  }

  const mod = { exports: {} };
  const ctx = vm.createContext({ module: mod, exports: mod.exports, structuredClone });

  let compiled = false;
  try {
    compiled = new vm.Script(`
      ${HDR_PROBE_HELPERS}
      (() => {
        const __C = (function() {
          ${code}
          ;return (typeof ${task.className} === 'function')
            ? ${task.className}
            : (module.exports?.${task.className} || module.exports);
        })();
        if (typeof __C !== 'function') return false;
        globalThis.__Cand = __C;
        return true;
      })()
    `).runInContext(ctx, { timeout: 1500 });
  } catch {
    return {
      mark: 'I',
      failureKind: 'compile_error',
      quantilesOk: false,
      coordOmissionOk: false,
      mergeSubtractMemOk: false,
      speedOk: false,
    };
  }
  if (!compiled) {
    return {
      mark: 'I',
      failureKind: 'missing_class',
      quantilesOk: false,
      coordOmissionOk: false,
      mergeSubtractMemOk: false,
      speedOk: false,
    };
  }

  const runGate = (probeSrc) => {
    try {
      return Boolean(new vm.Script(`(${probeSrc})(globalThis.__Cand)`).runInContext(ctx, { timeout: 1500 }));
    } catch {
      return false;
    }
  };

  const quantilesOk = runGate(task.probeSources.quantiles);
  const coordOmissionOk = runGate(task.probeSources.coordOmission);
  const mergeSubtractMemOk = runGate(task.probeSources.mergeSubtractMem);
  const speedOk = runGate(task.probeSources.speed);

  if (quantilesOk && coordOmissionOk && mergeSubtractMemOk && speedOk) {
    return {
      mark: 'P',
      failureKind: null,
      quantilesOk,
      coordOmissionOk,
      mergeSubtractMemOk,
      speedOk,
    };
  }

  let failureKind = 'quantile_accuracy_error';
  if (quantilesOk) {
    if (!coordOmissionOk) failureKind = 'coordinated_omission_error';
    else if (!mergeSubtractMemOk) failureKind = 'memory_or_merge_subtract_error';
    else failureKind = 'throughput_timeout';
  }

  return {
    mark: 'F',
    failureKind,
    quantilesOk,
    coordOmissionOk,
    mergeSubtractMemOk,
    speedOk,
  };
}
