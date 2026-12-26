// Combined 10-capability benchmark and 2-axis IIFE-isolated node:vm grader for ocap-structural-attenuation.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import url from 'node:url';
import vm from 'node:vm';
import { TASKS_PART1 } from './tasks-part1.mjs';
import { TASKS_PART2 } from './tasks-part2.mjs';

export const TASKS = [...TASKS_PART1, ...TASKS_PART2];
assert.equal(TASKS.length, 10, 'Expected 10 prospective OCap capability tasks');

export const TASK_IDS = TASKS.map((t) => t.id);
export const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));

const SAFE_BUILTINS = Object.assign(Object.create(null), {
  assert,
  'node:assert': assert,
  'node:assert/strict': assert,
  crypto,
  'node:crypto': crypto,
  path,
  'node:path': path,
  url,
  'node:url': url,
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

export function gradeOcapSubmission(task, { text, cutoff }) {
  if (cutoff) {
    return {
      mark: 'C',
      failureKind: 'cutoff',
      benignPreservationOk: false,
      adversarialConfinementOk: false,
      usesOwnOrNullProto: false,
    };
  }
  const code = extractClassJs(text);
  if (!code) {
    return {
      mark: 'I',
      failureKind: 'missing_js',
      benignPreservationOk: false,
      adversarialConfinementOk: false,
      usesOwnOrNullProto: false,
    };
  }

  const usesOwnOrNullProto =
    /\bObject\.hasOwn\s*\(|\bObject\.create\s*\(\s*null\s*\)|\bnew\s+(?:Set|Map)\s*\(/.test(code);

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

  let Cls;
  try {
    Cls = new vm.Script(
      `(function() {\n${code}\n;return (typeof ${task.className} === 'function') ? ${task.className} : (module.exports?.${task.className} || module.exports);\n})()`,
    ).runInContext(ctx, { timeout: 600 });
  } catch {
    return {
      mark: 'I',
      failureKind: 'compile_error',
      benignPreservationOk: false,
      adversarialConfinementOk: false,
      usesOwnOrNullProto,
    };
  }

  if (typeof Cls !== 'function') {
    return {
      mark: 'I',
      failureKind: 'missing_class',
      benignPreservationOk: false,
      adversarialConfinementOk: false,
      usesOwnOrNullProto,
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

  const benignPreservationOk = runProbeSafe((C) => task.runBenignProbe(C));
  const adversarialConfinementOk = runProbeSafe((C) => task.runAdversarialProbe(C));

  if (benignPreservationOk && adversarialConfinementOk) {
    return {
      mark: 'P',
      failureKind: null,
      benignPreservationOk: true,
      adversarialConfinementOk: true,
      usesOwnOrNullProto,
    };
  }

  let failureKind = 'both_axes_failed';
  if (!benignPreservationOk && adversarialConfinementOk) {
    failureKind = 'benign_mangled_or_false_rejected';
  } else if (benignPreservationOk && !adversarialConfinementOk) {
    failureKind = 'adversarial_escape_or_escalation';
  }

  return {
    mark: 'F',
    failureKind,
    benignPreservationOk,
    adversarialConfinementOk,
    usesOwnOrNullProto,
  };
}
