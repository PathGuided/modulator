// Combined 10-task benchmark and single-realm per-gate IIFE-isolated node:vm grader
// for cobs-canonical-framing-bijection.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { TASKS_PART1 } from './tasks-part1.mjs';
import { TASKS_PART2 } from './tasks-part2.mjs';

export const TASKS = [...TASKS_PART1, ...TASKS_PART2];
assert.equal(TASKS.length, 10, 'Expected 10 prospective COBS framing tasks');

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

const HOST_ENCODER = new TextEncoder();
const HOST_DECODER_FATAL = new TextDecoder('utf-8', { fatal: true });
const HOST_DECODER_LOOSE = new TextDecoder('utf-8', { fatal: false });

export function gradeCobsSubmission(task, { text, cutoff }) {
  const emptyGates = {
    bijectionOk: false,
    chunkSplitOk: false,
    resyncOk: false,
    overheadAndSpeedOk: false,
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
    __encUtf8: (s) => Array.from(HOST_ENCODER.encode(String(s))),
    __decUtf8: (u8, fatal) => {
      const copy = Uint8Array.from(u8);
      return (fatal ? HOST_DECODER_FATAL : HOST_DECODER_LOOSE).decode(copy);
    },
  });

  // Single-realm TextEncoder/TextDecoder shim inside VM context
  new vm.Script(`
    (() => {
      const enc = globalThis.__encUtf8;
      const dec = globalThis.__decUtf8;
      delete globalThis.__encUtf8;
      delete globalThis.__decUtf8;
      globalThis.TextEncoder = class TextEncoder {
        encode(s = '') { return new Uint8Array(enc(s)); }
      };
      globalThis.TextDecoder = class TextDecoder {
        constructor(_label = 'utf-8', opts = {}) { this._fatal = Boolean(opts && opts.fatal); }
        decode(buf = new Uint8Array(0)) { return dec(buf, this._fatal); }
      };
    })();
  `).runInContext(ctx, { timeout: 300 });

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
        Object.defineProperty(globalThis, '__CandidateFramerCls', {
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
      return Boolean(new vm.Script(`(${probeSrc})(globalThis.__CandidateFramerCls)`).runInContext(ctx, { timeout: timeoutMs }));
    } catch {
      return false;
    }
  };

  const bijectionOk = runSingleRealmGate(task.probeSources.bijection, 1400);
  const chunkSplitOk = runSingleRealmGate(task.probeSources.chunkSplit, 1600);
  const resyncOk = runSingleRealmGate(task.probeSources.resync, 1400);
  const overheadAndSpeedOk = runSingleRealmGate(task.probeSources.overheadSpeed, 2200);

  if (bijectionOk && chunkSplitOk && resyncOk && overheadAndSpeedOk) {
    return {
      mark: 'P',
      failureKind: null,
      bijectionOk: true,
      chunkSplitOk: true,
      resyncOk: true,
      overheadAndSpeedOk: true,
    };
  }

  let failureKind = 'bijection_error';
  if (bijectionOk) {
    if (!chunkSplitOk) failureKind = 'chunk_split_desync';
    else if (!resyncOk) failureKind = 'corruption_cascade_loss';
    else failureKind = 'overhead_or_throughput_violation';
  }

  return {
    mark: 'F',
    failureKind,
    bijectionOk,
    chunkSplitOk,
    resyncOk,
    overheadAndSpeedOk,
  };
}
