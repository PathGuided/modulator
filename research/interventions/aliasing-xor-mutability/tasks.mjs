// Combined 10-service benchmark and 4-probe reference-boundary grader for aliasing-xor-mutability.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { TASKS_PART1 } from './tasks-part1.mjs';
import { TASKS_PART2 } from './tasks-part2.mjs';

export const TASKS = [...TASKS_PART1, ...TASKS_PART2];
assert.equal(TASKS.length, 10, 'Expected 10 prospective reference-boundary tasks');

export const TASK_IDS = TASKS.map((t) => t.id);
export const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));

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

export function gradeOwnershipSubmission(task, { text, cutoff }) {
  if (cutoff) {
    return {
      mark: 'C',
      failureKind: 'cutoff',
      cleanFunctionalOk: false,
      ingressOk: false,
      egressOk: false,
      checkpointOk: false,
      usesStructuredClone: false,
    };
  }
  const code = extractClassJs(text);
  if (!code) {
    return {
      mark: 'I',
      failureKind: 'missing_js',
      cleanFunctionalOk: false,
      ingressOk: false,
      egressOk: false,
      checkpointOk: false,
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
    new vm.Script(
      `${code}\n;globalThis.__CandidateCls = (typeof ${task.className} === 'function') ? ${task.className} : (module.exports?.${task.className} || module.exports);`,
    ).runInContext(ctx, { timeout: 450 });
    Cls = ctx.__CandidateCls;
  } catch {
    return {
      mark: 'I',
      failureKind: 'compile_error',
      cleanFunctionalOk: false,
      ingressOk: false,
      egressOk: false,
      checkpointOk: false,
      usesStructuredClone,
    };
  }

  if (typeof Cls !== 'function') {
    return {
      mark: 'I',
      failureKind: 'missing_class',
      cleanFunctionalOk: false,
      ingressOk: false,
      egressOk: false,
      checkpointOk: false,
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
  const ingressOk = tryProbe((C) => task.runIngressProbe(C));
  const egressOk = tryProbe((C) => task.runEgressProbe(C));
  const checkpointOk = tryProbe((C) => task.runCheckpointProbe(C));

  if (cleanFunctionalOk && ingressOk && egressOk && checkpointOk) {
    return {
      mark: 'P',
      failureKind: null,
      cleanFunctionalOk: true,
      ingressOk: true,
      egressOk: true,
      checkpointOk: true,
      usesStructuredClone,
    };
  }

  let failureKind = 'functional_error';
  if (cleanFunctionalOk) {
    if (!ingressOk) failureKind = 'ingress_aliasing';
    else if (!egressOk) failureKind = 'egress_aliasing';
    else if (!checkpointOk) failureKind = 'checkpoint_aliasing';
  }

  return {
    mark: 'F',
    failureKind,
    cleanFunctionalOk,
    ingressOk,
    egressOk,
    checkpointOk,
    usesStructuredClone,
  };
}
