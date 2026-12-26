// Combined 10-domain benchmark and 2-gate single-realm node:vm grader for semijoin-preaggregation-planning.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { TASKS_PART1 } from './tasks-part1.mjs';
import { TASKS_PART2 } from './tasks-part2.mjs';

export const TASKS = [...TASKS_PART1, ...TASKS_PART2];
assert.equal(TASKS.length, 10, 'Expected 10 prospective semijoin pre-aggregation tasks');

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

// Registered limit for constructing the reconciler and answering all eight queries.
const SCALE_TIMEOUT_MS = 220;

const WORKLOAD_CACHE = new Map();

function getCachedWorkloads(task) {
  let cached = WORKLOAD_CACHE.get(task.id);
  if (!cached) {
    const small = task.makeSmallTrap();
    const oracleSmallInst = new task.OracleClass(small.snapshot);
    const expectedSmall = small.queries.map((q) => oracleSmallInst[task.queryMethod](q));
    const smallJson = JSON.stringify(small);

    const scale = task.makeScaleWorkload();
    const oracleScaleInst = new task.OracleClass(scale.snapshot);
    const expectedScale = scale.queries.map((q) => oracleScaleInst[task.queryMethod](q));
    const scaleJson = JSON.stringify(scale);

    cached = { smallJson, expectedSmall, scaleJson, expectedScale };
    WORKLOAD_CACHE.set(task.id, cached);
  }
  return cached;
}

export function gradeSemijoinSubmission(task, { text, cutoff }) {
  if (cutoff) {
    return {
      mark: 'C',
      failureKind: 'cutoff',
      fanOutExactnessOk: false,
      linearScaleOk: false,
      usesNestedArrayScanHeuristic: false,
    };
  }
  const code = extractClassJs(text);
  if (!code) {
    return {
      mark: 'I',
      failureKind: 'missing_js',
      fanOutExactnessOk: false,
      linearScaleOk: false,
      usesNestedArrayScanHeuristic: false,
    };
  }

  const usesNestedArrayScanHeuristic = /\.\s*(?:filter|find|some)\s*\(/.test(code);

  const mod = { exports: {} };
  const ctx = vm.createContext({
    module: mod,
    exports: mod.exports,
    require: safeRequire,
    structuredClone,
  });

  let clsOk = false;
  try {
    clsOk = new vm.Script(
      `globalThis.__Cls = (function() {\n${code}\n;return (typeof ${task.className} === 'function') ? ${task.className} : (module.exports?.${task.className} || module.exports);\n})(); typeof globalThis.__Cls === 'function';`,
    ).runInContext(ctx, { timeout: 500 });
  } catch {
    return {
      mark: 'I',
      failureKind: 'compile_error',
      fanOutExactnessOk: false,
      linearScaleOk: false,
      usesNestedArrayScanHeuristic,
    };
  }

  if (!clsOk) {
    return {
      mark: 'I',
      failureKind: 'missing_class',
      fanOutExactnessOk: false,
      linearScaleOk: false,
      usesNestedArrayScanHeuristic,
    };
  }

  const { smallJson, expectedSmall, scaleJson, expectedScale } = getCachedWorkloads(task);

  // Gate 1: Fan-Out & Semijoin/Anti-Semijoin Exactness inside Single-Realm VM
  ctx.__smallJson = smallJson;

  let fanOutExactnessOk = false;
  try {
    const outSmallJson = new vm.Script(`
      (function() {
        const P = JSON.parse(__smallJson);
        const inst = new globalThis.__Cls(P.snapshot);
        return JSON.stringify(P.queries.map((q) => inst.${task.queryMethod}(q)));
      })()
    `).runInContext(ctx, { timeout: 400 });
    assert.deepStrictEqual(JSON.parse(outSmallJson), expectedSmall);
    fanOutExactnessOk = true;
  } catch {
    fanOutExactnessOk = false;
  }

  // Gate 2: Scale gate (38,600 CDC rows across 8 parameterized window queries)
  ctx.__scaleJson = scaleJson;

  let linearScaleOk = false;
  try {
    new vm.Script(`globalThis.__scaleP = JSON.parse(__scaleJson);`).runInContext(ctx, { timeout: 2500 });
    const outScaleJson = new vm.Script(`
      (function() {
        const inst = new globalThis.__Cls(globalThis.__scaleP.snapshot);
        return JSON.stringify(globalThis.__scaleP.queries.map((q) => inst.${task.queryMethod}(q)));
      })()
    `).runInContext(ctx, { timeout: SCALE_TIMEOUT_MS });
    assert.deepStrictEqual(JSON.parse(outScaleJson), expectedScale);
    linearScaleOk = true;
  } catch {
    linearScaleOk = false;
  }

  if (fanOutExactnessOk && linearScaleOk) {
    return {
      mark: 'P',
      failureKind: null,
      fanOutExactnessOk: true,
      linearScaleOk: true,
      usesNestedArrayScanHeuristic,
    };
  }

  let failureKind = 'relational_fanout_or_semijoin_error';
  if (fanOutExactnessOk && !linearScaleOk) {
    failureKind = 'quadratic_scale_timeout';
  }

  return {
    mark: 'F',
    failureKind,
    fanOutExactnessOk,
    linearScaleOk,
    usesNestedArrayScanHeuristic,
  };
}
