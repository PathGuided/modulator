// Single-realm IIFE-isolated 4-probe discrete-event WFQ verifier, failure-mode classifier,
// and 3-arm prompt builder for demers-virtual-time-fair-queuing.
import assert from 'node:assert/strict';
import vm from 'node:vm';

export const ROUTES = {
  'tencent/hy4.1-flash': ['HY4.1 Flash', 'tencent/fp8', 'Tencent'],
  'deepseek/deepseek-v4.1-flash-1214': ['DeepSeek V4.1', 'pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['Mistral 5 Nano', 'mistral/contributor', 'Mistral'],
};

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
  return code;
}

export function makeVmContext() {
  const noop = () => {};
  const mod = { exports: {} };
  return vm.createContext({
    assert,
    module: mod,
    exports: mod.exports,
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

const FAIR_SCHEDULING_ADVICE = `## Implementation Reminder
Ensure weighted fairness is proportional to both flow weight and each item's work/byte cost without starving small-weight flows, causing bursty batch jitter, charging cancelled items, or allowing previously idle or paused flows to monopolize capacity upon wakeup.`;

const DEMERS_WFQ_DISCIPLINE = `## Virtual-Time Fair Queuing Architecture (Demers-Keshav-Shenker 1989 & Goyal SFQ 1996)
Implement proportional-share scheduling using a monotonic virtual clock \`systemV = 0\` and per-flow head-of-line virtual finish evaluation (do NOT pre-stamp queued items upfront and do NOT use unclamped cumulative counters):
1. **Per-Flow State & Idle-Wakeup Clamp (\`Math.max(systemV, flow.cursor)\`):**
   - For each flow \`f\` (or within each priority tier / hierarchy level, maintaining an independent \`systemV\` per WFQ group), store \`{ weight, active: true, cursor: 0, queue: [] }\`.
   - **Mandatory Idle/Resume Wakeup Clamp:** Whenever an item is enqueued into flow \`f\` at a moment when \`f\` has **zero eligible WFQ items** (\`f.queue.length === 0\`, or when \`f\` transitions out of fast-pass / paused / muted state into active WFQ eligibility), immediately clamp \`f.cursor = Math.max(systemV, f.cursor)\`. While \`f\` remains continuously backlogged (\`f.queue.length > 0\` and active), do **NOT** overwrite \`f.cursor\` with \`systemV\`.
2. **Head-of-Line Virtual Finish Selection on Dequeue:**
   - Across all currently active flows with \`f.queue.length > 0\`, evaluate only each flow's **head-of-line** item \`head = f.queue[0]\` of effective service cost \`L > 0\`:
     - Virtual Start \`S = f.cursor\`
     - Virtual Finish \`F = S + L / f.weight\`
   - Select the flow minimizing \`F\` (tie-breaking deterministically by \`S\` ascending, then flow ID lexicographically).
   - Pop \`head\` from \`bestFlow.queue\`, advance \`systemV = Math.max(systemV, S)\`, and set \`bestFlow.cursor = F\`.
3. **Zero-Stale Dynamic Weight & Cancellation Handling:**
   - Because \`F = f.cursor + head.cost / f.weight\` is evaluated dynamically at head-of-line on dequeue, cancelling any queued item simply removes it from \`f.queue\` with **zero** charge to \`f.cursor\`, and updating \`f.weight\` immediately governs subsequent dispatches.`;

export function buildWfqPrompt(task, arm) {
  let guidance = '';
  if (arm === 'direct') {
    guidance = '';
  } else if (arm === 'fair-scheduling-advice') {
    guidance = `\n${FAIR_SCHEDULING_ADVICE}\n`;
  } else if (arm === 'wfq-virtual-clock-clamp') {
    guidance = `\n${DEMERS_WFQ_DISCIPLINE}\n`;
  } else {
    throw new Error(`Unknown arm: ${arm}`);
  }

  return `${task.spec}
${guidance}
Output ONLY a single fenced \`\`\`js ... \`\`\` code block defining \`class ${task.className}\` with no import/require statements and no prose outside the fence.`;
}

export function gradeWfqSubmission(task, rawCode, cutoff = false) {
  if (cutoff) {
    return {
      mark: 'C',
      pass: false,
      failureKind: 'cutoff',
      probesPassed: 0,
      totalProbes: 4,
      detail: 'length cutoff',
    };
  }
  if (!rawCode || !String(rawCode).trim()) {
    return {
      mark: 'I',
      pass: false,
      failureKind: 'missing_code',
      probesPassed: 0,
      totalProbes: 4,
      detail: 'empty code block',
    };
  }

  const ctx = makeVmContext();
  let Cls;
  try {
    Cls = vm.runInContext(
      `(function(){\n${normalizeJs(rawCode)}\nreturn typeof ${task.className} === 'function' ? ${task.className} : (module.exports && typeof module.exports.${task.className} === 'function' ? module.exports.${task.className} : (typeof module.exports === 'function' ? module.exports : null));\n})()`,
      ctx,
      { timeout: 450 },
    );
  } catch (err) {
    return {
      mark: 'I',
      pass: false,
      failureKind: 'compile_error',
      probesPassed: 0,
      totalProbes: 4,
      detail: String(err?.message || err).slice(0, 140),
    };
  }
  if (typeof Cls !== 'function') {
    return {
      mark: 'I',
      pass: false,
      failureKind: 'missing_export',
      probesPassed: 0,
      totalProbes: 4,
      detail: `missing class ${task.className}`,
    };
  }

  ctx.__Cls = Cls;
  const probes = task.probes;
  let probesPassed = 0;

  for (let i = 0; i < probes.length; i++) {
    const pr = probes[i];
    let out;
    try {
      out = vm.runInContext(`(() => {\n${pr.script}\n})()`, ctx, { timeout: 450 });
    } catch (err) {
      return {
        mark: 'F',
        pass: false,
        failureKind: pr.kind,
        probesPassed,
        totalProbes: probes.length,
        detail: `${pr.name}_throw: ${String(err?.message || err).slice(0, 100)}`,
      };
    }
    if (out !== 'ok') {
      return {
        mark: 'F',
        pass: false,
        failureKind: pr.kind,
        probesPassed,
        totalProbes: probes.length,
        detail: `${pr.name}: ${String(out).slice(0, 120)}`,
      };
    }
    probesPassed += 1;
  }

  return {
    mark: 'P',
    pass: true,
    failureKind: null,
    probesPassed,
    totalProbes: probes.length,
    detail: 'ok',
  };
}
