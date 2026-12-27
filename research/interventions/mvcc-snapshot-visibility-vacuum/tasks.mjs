// Task registry & single-realm node:vm grader for Study AV-2 (mvcc-snapshot-visibility-vacuum).
import vm from 'node:vm';
import { SCAN_HELPERS } from './mvcc-shared.mjs';
import { TASKS_MVCC_PART1 } from './tasks-part1.mjs';
import { TASKS_MVCC_PART2 } from './tasks-part2.mjs';

export const TASKS = [...TASKS_MVCC_PART1, ...TASKS_MVCC_PART2];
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

export function gradeMvccSubmission(task, { text, cutoff }) {
  if (cutoff) {
    return {
      mark: 'C',
      failureKind: 'cutoff',
      snapshotVisOk: false,
      writeConflictOk: false,
      halloweenOk: false,
      vacuumHorizonOk: false,
    };
  }
  const code = extractClassJs(text);
  if (!code) {
    return {
      mark: 'I',
      failureKind: 'missing_js',
      snapshotVisOk: false,
      writeConflictOk: false,
      halloweenOk: false,
      vacuumHorizonOk: false,
    };
  }

  const mod = { exports: {} };
  const ctx = vm.createContext({ module: mod, exports: mod.exports, structuredClone });

  let compiled = false;
  try {
    compiled = new vm.Script(`
      ${SCAN_HELPERS}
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
      snapshotVisOk: false,
      writeConflictOk: false,
      halloweenOk: false,
      vacuumHorizonOk: false,
    };
  }
  if (!compiled) {
    return {
      mark: 'I',
      failureKind: 'missing_class',
      snapshotVisOk: false,
      writeConflictOk: false,
      halloweenOk: false,
      vacuumHorizonOk: false,
    };
  }

  const runGate = (probeSrc) => {
    try {
      return Boolean(new vm.Script(`(${probeSrc})(globalThis.__Cand)`).runInContext(ctx, { timeout: 1500 }));
    } catch {
      return false;
    }
  };

  const snapshotVisOk = runGate(task.probeSources.snapshotVis);
  const writeConflictOk = runGate(task.probeSources.writeConflict);
  const halloweenOk = runGate(task.probeSources.halloween);
  const vacuumHorizonOk = runGate(task.probeSources.vacuumHorizon);

  if (snapshotVisOk && writeConflictOk && halloweenOk && vacuumHorizonOk) {
    return {
      mark: 'P',
      failureKind: null,
      snapshotVisOk,
      writeConflictOk,
      halloweenOk,
      vacuumHorizonOk,
    };
  }

  let failureKind = 'snapshot_visibility_leak';
  if (snapshotVisOk) {
    if (!writeConflictOk) failureKind = 'write_conflict_error';
    else if (!halloweenOk) failureKind = 'halloween_self_update_bug';
    else failureKind = 'premature_or_incomplete_vacuum';
  }

  return {
    mark: 'F',
    failureKind,
    snapshotVisOk,
    writeConflictOk,
    halloweenOk,
    vacuumHorizonOk,
  };
}
