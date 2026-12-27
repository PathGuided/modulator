// Single-realm IIFE-isolated multi-trace VM grader, mechanistic hazard classifier,
// and 3-arm prompt builder for tomasulo-store-to-load-forwarding.
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import vm from 'node:vm';

export const ROUTES = {
  'tencent/hy4.1-flash': ['HY4.1 Flash', 'tencent/fp8', 'Tencent'],
  'deepseek/deepseek-v4.1-flash-1214': ['DeepSeek V4.1', 'pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['Mistral 5 Nano', 'mistral/contributor', 'Mistral'],
};

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function normalizeJs(raw) {
  let code = String(raw ?? '');
  code = code.replace(
    /^\s*(?:const|let|var)\s+\w+\s*=\s*require\(['"](?:node:)?assert(?:\/strict)?['"]\)\s*;?\s*$/gm,
    '',
  );
  code = code.replace(
    /^\s*import\s+[^;\n]+from\s+['"](?:node:)?assert(?:\/strict)?['"]\s*;?\s*$/gm,
    '',
  );
  code = code.replace(/^\s*export\s+default\s+/gm, '');
  code = code.replace(
    /^\s*export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm,
    '',
  );
  code = code.replace(/^\s*export\s*\{[^}]*\}\s*;?\s*$/gm, '');
  code = code.replace(/^\s*module\.exports\s*=\s*[^;\n]+;?\s*$/gm, '');
  return code;
}

export function makeVmContext() {
  const noop = () => {};
  return vm.createContext({
    assert,
    console: { log: noop, warn: noop, error: noop },
    structuredClone,
    JSON,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    WeakMap,
    WeakSet,
    Int32Array,
    Float64Array,
    Uint8Array,
    BigInt,
    RegExp,
    Error,
    TypeError,
    RangeError,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    Infinity,
    NaN,
    undefined,
  });
}

const CACHE_COHERENCE_ADVICE = `## Implementation Reminder
Ensure uncommitted writes, updates, deletes, secondary/range queries, unique-key checks, live aggregates, and savepoint rollbacks always reflect consistent current session state with no stale base reads, double-counting, or partial rollback leaks.`;

const TOMASULO_FORWARDING_DISCIPLINE = `## Store-Buffer Forwarding & Precise Undo-Log Architecture (Tomasulo 1967)
Structure the class around a single coalesced write buffer with universal store-to-load shadowing and per-savepoint undo squashing:
1. **Immutable Backing Store + Coalesced \`storeBuffer\` (\`WAW\`):** Never call \`applyCommit\` or mutate the backing store outside \`commit()\`. Keep all uncommitted writes in \`this.storeBuffer = new Map()\` keyed by primary key \`pk -> { tag: 'PUT' | 'TOMBSTONE', record: Object | null }\` (cloning records on ingress and egress).
2. **Per-Savepoint Undo Stack (Precise Exception Squash):** Maintain \`this.savepoints = []\` (\`{ id, undoLen }\`) and \`this.undoLog = []\` (\`{ pk, prevEntry }\`). Before overwriting or inserting \`pk\` in \`storeBuffer\` while \`this.savepoints.length > 0\`, record \`this.undoLog.push({ pk, prevEntry: this.storeBuffer.get(pk) })\` (\`undefined\` if \`pk\` was absent). On \`rollbackTo(spId)\`, find \`spId\` in \`this.savepoints\` (throwing if absent), keep \`this.savepoints.length = idx + 1\`, and pop \`this.undoLog\` down to \`this.savepoints[idx].undoLen\`, restoring \`prevEntry === undefined ? this.storeBuffer.delete(pk) : this.storeBuffer.set(pk, prevEntry)\`. Clear both structures on \`abort()\` and \`commit()\`.
3. **Universal Store-to-Load Forwarding (\`RAW\` & Tombstone Shadowing):**
   - **Point reads (\`get\`):** If \`this.storeBuffer.has(pk)\`, return \`null\` on \`TOMBSTONE\` or a cloned \`record\` on \`PUT\`; query the backing store ONLY when \`!this.storeBuffer.has(pk)\`.
   - **Unique secondary-key validation:** Scan \`PUT\` entries in \`this.storeBuffer\` first for a conflicting active owner \`otherPk !== pk\`. Then call the backing store's unique lookup \`basePk\`, and **ignore \`basePk\` whenever \`this.storeBuffer.has(basePk)\`** (because \`basePk\`'s committed unique value has been superseded or tombstoned in \`this.storeBuffer\`).
   - **Secondary / range / top-K queries & bulk conditional updates:** Fetch candidate base records from the backing store, immediately **filter out every base record whose primary key is in \`this.storeBuffer\` (\`!this.storeBuffer.has(baseRec[pkField])\`)**, merge matching \`PUT\` records from \`this.storeBuffer\`, and apply sorting/pagination.
   - **Live \`O(1)\` aggregate reconciliation:** Start from the backing store's committed base totals, then iterate once over \`[pk, entry]\` in \`this.storeBuffer\`: look up \`oldBase = backingStore.get...(pk)\`; if \`oldBase\` belonged to the queried bucket/group, subtract \`oldBase\`'s committed contribution; if \`entry.tag === 'PUT'\` and \`entry.record\` belongs to the queried bucket/group, add \`entry.record\`'s uncommitted contribution.`;

export function buildTomasuloPrompt(task, arm) {
  let guidance = '';
  if (arm === 'direct') {
    guidance = '';
  } else if (arm === 'cache-coherence-advice') {
    guidance = `\n${CACHE_COHERENCE_ADVICE}\n`;
  } else if (arm === 'tomasulo-forwarding-view') {
    guidance = `\n${TOMASULO_FORWARDING_DISCIPLINE}\n`;
  } else {
    throw new Error(`Unknown arm: ${arm}`);
  }

  return `${task.spec}
${guidance}
Output ONLY a single fenced \`\`\`js ... \`\`\` code block defining \`class ${task.className}\` with no import/require statements and no prose outside the fence.`;
}

function classifyMethodFailure(task, methodName, reasonKind) {
  if (reasonKind === 'commit_mismatch') return 'commit_flush_mismatch';
  if (methodName === 'rollbackTo' || methodName === 'savepoint' || methodName === 'abort') {
    return 'savepoint_squash_hazard';
  }
  if (task.aggregateMethods.includes(methodName)) {
    return 'aggregate_delta_incoherence';
  }
  if (task.queryMethods.includes(methodName)) {
    return 'secondary_query_forwarding_hazard';
  }
  if (reasonKind === 'throw_mismatch' && task.uniqueMutationMethods.includes(methodName)) {
    return 'unique_constraint_ghost_hazard';
  }
  return 'mutation_forwarding_hazard';
}

const TRACE_CACHE = new Map();

export function getTaskTraces(task) {
  if (TRACE_CACHE.has(task.id)) return TRACE_CACHE.get(task.id);
  const rng = mulberry32(0x9000 + task.seedOffset);
  const traces = Array.from({ length: 80 }, (_, idx) => task.genTrace(rng, idx));
  TRACE_CACHE.set(task.id, traces);
  return traces;
}

export function gradeTomasuloSubmission(task, rawCode, cutoff = false) {
  if (cutoff) {
    return {
      mark: 'C',
      pass: false,
      failureKind: 'cutoff',
      tracesPassed: 0,
      totalTraces: 80,
      detail: 'length cutoff',
    };
  }
  if (!rawCode || !String(rawCode).trim()) {
    return {
      mark: 'I',
      pass: false,
      failureKind: 'missing_code',
      tracesPassed: 0,
      totalTraces: 80,
      detail: 'empty code block',
    };
  }

  const ctx = makeVmContext();
  let Impl;
  try {
    Impl = vm.runInContext(
      `(function(){\n${normalizeJs(rawCode)}\nreturn typeof ${task.className} === 'function' ? ${task.className} : null;\n})()`,
      ctx,
      { timeout: 400 },
    );
  } catch (err) {
    return {
      mark: 'I',
      pass: false,
      failureKind: 'compile_error',
      tracesPassed: 0,
      totalTraces: 80,
      detail: String(err?.message || err).slice(0, 140),
    };
  }
  if (typeof Impl !== 'function') {
    return {
      mark: 'I',
      pass: false,
      failureKind: 'missing_export',
      tracesPassed: 0,
      totalTraces: 80,
      detail: `missing class ${task.className}`,
    };
  }

  ctx.__Impl = Impl;
  const runTraceScript = new vm.Script(
    `(() => {
      const inst = new __Impl(__backing);
      const out = [];
      for (let i = 0; i < __ops.length; i++) {
        const [m, a] = __ops[i];
        try {
          const v = inst[m](...structuredClone(a));
          out.push([true, v === undefined ? undefined : JSON.parse(JSON.stringify(v))]);
        } catch {
          out.push([false, null]);
        }
      }
      return out;
    })()`,
  );

  const traces = getTaskTraces(task);
  let tracesPassed = 0;

  for (let t = 0; t < traces.length; t++) {
    const tr = traces[t];
    const refBacking = task.makeBacking(structuredClone(tr.init));
    const candBacking = task.makeBacking(structuredClone(tr.init));
    const ref = new task.OracleClass(refBacking);

    ctx.__backing = candBacking;
    ctx.__ops = tr.ops;

    let candOut;
    try {
      candOut = runTraceScript.runInContext(ctx, { timeout: 350 });
    } catch (err) {
      return {
        mark: 'F',
        pass: false,
        failureKind: 'timeout_or_runtime_crash',
        tracesPassed,
        totalTraces: traces.length,
        detail: `t${t}_crash: ${String(err?.message || err).slice(0, 100)}`,
      };
    }

    for (let s = 0; s < tr.ops.length; s++) {
      const [m, a] = tr.ops[s];
      let refOk = false;
      let refVal = null;
      try {
        const rv = ref[m](...structuredClone(a));
        refVal = rv === undefined ? undefined : JSON.parse(JSON.stringify(rv));
        refOk = true;
      } catch {
        refOk = false;
      }
      const [cOk, cVal] = candOut[s];
      if (refOk !== cOk) {
        return {
          mark: 'F',
          pass: false,
          failureKind: classifyMethodFailure(task, m, 'throw_mismatch'),
          tracesPassed,
          totalTraces: traces.length,
          detail: `t${t}_s${s}_${m}_throw_mismatch (expectedOk=${refOk})`,
        };
      }
      if (refOk && !isDeepStrictEqual(cVal, refVal)) {
        return {
          mark: 'F',
          pass: false,
          failureKind: classifyMethodFailure(task, m, 'value_mismatch'),
          tracesPassed,
          totalTraces: traces.length,
          detail: `t${t}_s${s}_${m}: got ${String(JSON.stringify(cVal)).slice(0, 70)} vs ${String(JSON.stringify(refVal)).slice(0, 70)}`,
        };
      }
    }

    if (!isDeepStrictEqual(candBacking._dump(), refBacking._dump())) {
      return {
        mark: 'F',
        pass: false,
        failureKind: 'commit_flush_mismatch',
        tracesPassed,
        totalTraces: traces.length,
        detail: `t${t}_backing_commit_mismatch`,
      };
    }
    tracesPassed += 1;
  }

  return {
    mark: 'P',
    pass: true,
    failureKind: null,
    tracesPassed,
    totalTraces: traces.length,
    detail: 'ok',
  };
}
