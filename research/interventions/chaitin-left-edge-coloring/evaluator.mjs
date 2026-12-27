// Blind single-realm IIFE-isolated VM grader, mechanistic failure classifier,
// and 3-arm prompt builder for chaitin-left-edge-coloring.
import assert from 'node:assert/strict';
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

const SLOT_PACKING_ADVICE = `## Implementation Reminder
Ensure zero overlapping or conflicting items ever share the same slot, lane, or register, respect every pre-assigned pin and maintenance/blackout window, and minimize total lanes/slots used or total spill penalty.`;

const HASHIMOTO_CHAITIN_DISCIPLINE = `## Conflict-Graph & Interval Coloring Architecture (Hashimoto-Stevens 1971 & Chaitin-Briggs 1982/1994)
Match the allocation algorithm to the exact conflict-graph structure:
1. **Interval-Lane Minimization (Hashimoto-Stevens Left-Edge + Domain-Aware Chaitin Peeling):**
   - First canonicalize every item's effective occupancy into a half-open interval \`[s, e)\` (for inclusive integer grid endpoints \`[a, b]\`, use \`[a, b + 1)\`), where two intervals overlap strictly iff \`Math.max(s1, s2) < Math.min(e1, e2)\` (never sort by finish time \`e\`, which confuses 1-machine Activity Selection with multi-lane Interval Coloring).
   - When there are **no** pre-pinned lanes or lane-specific blackouts, sort strictly by \`s\` ascending (Left-Edge order) and assign each interval to the lowest lane having no overlapping occupant.
   - When pre-pinned items or per-lane blackout windows exist, build the interval overlap graph and find the minimum lane count \`K\` starting from \`K = max(1, maxPinnedLane + 1)\` upward: for candidate \`K\`, compute each unpinned item's allowed lane list \`allowed[i] ⊆ {0..K-1}\` (excluding lanes blocked by blackouts or pinned overlapping neighbors). Run **Chaitin \`Simplify\` peeling**: repeatedly push onto \`stack\` any active unpinned item \`i\` with \`activeUnpinnedDegree(i) < allowed[i].length\` (if stalled, push the most-constrained item), then pop \`stack\` LIFO assigning the lowest legal lane in \`allowed[i]\` absent from already-colored neighbors (incrementing \`K\` if any item has no legal lane left).
2. **K-Bounded Interference-Graph Allocation with Pre-Colored Pins & Spill Costs (Chaitin-Briggs \`Simplify -> OptimisticSpill -> Select\`):**
   - Build symmetric adjacency sets \`adj[v]\` (ignoring self-edges), lock pre-pinned vertices to their fixed color \`0..K-1\`, and place all unpinned vertices into \`active\`. Define \`activeDegree(v)\` as the count of \`v\`'s neighbors that are either currently in \`active\` or pre-pinned (or better: count distinct forbidden pinned colors + active unpinned neighbors, comparing \`activeUnpinnedNeighbors(v) < K - distinctPinnedNeighborColors(v)\`).
   - **\`Simplify\` / \`PotentialSpill\` loop:** While \`active.size > 0\`, find any \`v in active\` with \`activeUnpinnedNeighbors(v) < K - distinctPinnedNeighborColors(v)\`; if none exists, select \`v in active\` minimizing \`spillCost(v) / Math.max(1, activeUnpinnedNeighbors(v))\` (Chaitin cost-over-degree heuristic). Remove \`v\` from \`active\` and **still push \`v\` onto \`stack\`** (Briggs optimistic coloring).
   - **\`Select\` pop phase:** Pop \`v\` from \`stack\` LIFO, collect colors \`0..K-1\` used by \`v\`'s already-colored or pinned neighbors, assign the lowest free color \`0..K-1\` if one exists, and mark \`v\` spilled (\`-1\`) ONLY if all \`K\` colors are occupied among \`v\`'s neighbors.`;

export function buildChaitinPrompt(task, arm) {
  let guidance = '';
  if (arm === 'direct') {
    guidance = '';
  } else if (arm === 'slot-packing-efficiency-advice') {
    guidance = `\n${SLOT_PACKING_ADVICE}\n`;
  } else if (arm === 'hashimoto-chaitin-coloring') {
    guidance = `\n${HASHIMOTO_CHAITIN_DISCIPLINE}\n`;
  } else {
    throw new Error(`Unknown arm: ${arm}`);
  }

  return `${task.spec}
${guidance}
Output ONLY a single fenced \`\`\`js ... \`\`\` code block defining \`function ${task.fnName}\` with no import/require statements and no prose outside the fence.`;
}

// Reference solver 1: Interval-lane minimizer with optional group partitioning, pins, and lane blackouts
export function solveIntervalPackingReference({ items, blackouts = [] }) {
  if (items.length === 0) return { laneCount: 0, laneById: {} };
  const n = items.length;
  const overlap = (a, b) => Math.max(a.s, b.s) < Math.min(a.e, b.e);
  const adj = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (overlap(items[i], items[j])) {
        adj[i].push(j);
        adj[j].push(i);
      }
    }
  }

  // Compute clique lower bound via sweep-line + max pin
  let minK = 1;
  for (const it of items) {
    if (it.pin !== null && it.pin + 1 > minK) minK = it.pin + 1;
  }
  const events = [];
  for (const it of items) {
    events.push([it.s, 1]);
    events.push([it.e, -1]);
  }
  events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let cur = 0;
  for (const [, d] of events) {
    cur += d;
    if (cur > minK) minK = cur;
  }

  for (let K = minK; K <= n + minK + 2; K++) {
    const allowed = items.map((it, idx) => {
      if (it.pin !== null) return [it.pin];
      const pinnedNeighborColors = new Set();
      for (const nb of adj[idx]) {
        if (items[nb].pin !== null) pinnedNeighborColors.add(items[nb].pin);
      }
      const ok = [];
      for (let c = 0; c < K; c++) {
        if (pinnedNeighborColors.has(c)) continue;
        let blocked = false;
        for (const bl of blackouts) {
          if (bl.lane === c && Math.max(it.s, bl.s) < Math.min(it.e, bl.e)) {
            blocked = true;
            break;
          }
        }
        if (!blocked) ok.push(c);
      }
      return ok;
    });
    if (allowed.some((a) => a.length === 0)) continue;

    // First try fast Chaitin domain-aware peeling!
    const active = new Set();
    for (let i = 0; i < n; i++) if (items[i].pin === null) active.add(i);
    const stack = [];
    while (active.size > 0) {
      let pick = -1;
      for (const i of active) {
        let deg = 0;
        for (const nb of adj[i]) if (active.has(nb)) deg += 1;
        if (deg < allowed[i].length) {
          pick = i;
          break;
        }
      }
      if (pick === -1) {
        // Pick earliest start / smallest allowed list
        for (const i of active) {
          if (
            pick === -1 ||
            allowed[i].length < allowed[pick].length ||
            (allowed[i].length === allowed[pick].length && items[i].s < items[pick].s)
          ) {
            pick = i;
          }
        }
      }
      active.delete(pick);
      stack.push(pick);
    }

    const color = new Int32Array(n).fill(-1);
    for (let i = 0; i < n; i++) if (items[i].pin !== null) color[i] = items[i].pin;
    let chaitinOk = true;
    for (let s = stack.length - 1; s >= 0; s--) {
      const i = stack[s];
      let chosen = -1;
      for (const c of allowed[i]) {
        let clash = false;
        for (const nb of adj[i]) {
          if (color[nb] === c) {
            clash = true;
            break;
          }
        }
        if (!clash) {
          chosen = c;
          break;
        }
      }
      if (chosen === -1) {
        chaitinOk = false;
        break;
      }
      color[i] = chosen;
    }

    if (chaitinOk) {
      const laneById = {};
      let usedMax = 0;
      for (let i = 0; i < n; i++) {
        laneById[items[i].id] = color[i];
        if (color[i] + 1 > usedMax) usedMax = color[i] + 1;
      }
      return { laneCount: usedMax, laneById };
    }
  }
  throw new Error('Failed to color interval instance');
}

// Reference solver 2: Chaitin-Briggs K-slot interference-graph allocator with pre-colored pins & spill costs
export function solveChaitinInterferenceReference({ K, nodes, edges }) {
  const nodeMap = new Map();
  const adj = new Map();
  for (const nd of nodes) {
    nodeMap.set(nd.id, nd);
    adj.set(nd.id, new Set());
  }
  for (const [a, b] of edges) {
    if (a !== b && adj.has(a) && adj.has(b)) {
      adj.get(a).add(b);
      adj.get(b).add(a);
    }
  }

  const active = new Set();
  for (const nd of nodes) {
    if (nd.pin === null) active.add(nd.id);
  }

  const pinnedNeighborColorsCount = (id) => {
    const s = new Set();
    for (const nb of adj.get(id)) {
      const p = nodeMap.get(nb).pin;
      if (p !== null) s.add(p);
    }
    return s.size;
  };

  const activeUnpinnedDeg = (id) => {
    let d = 0;
    for (const nb of adj.get(id)) {
      if (active.has(nb)) d += 1;
    }
    return d;
  };

  const stack = [];
  while (active.size > 0) {
    let pick = null;
    for (const id of active) {
      const availK = K - pinnedNeighborColorsCount(id);
      if (activeUnpinnedDeg(id) < availK) {
        pick = id;
        break;
      }
    }
    if (pick === null) {
      let bestRatio = Infinity;
      for (const id of active) {
        const deg = activeUnpinnedDeg(id) + pinnedNeighborColorsCount(id);
        const ratio = nodeMap.get(id).cost / Math.max(1, deg);
        if (ratio < bestRatio) {
          bestRatio = ratio;
          pick = id;
        }
      }
    }
    active.delete(pick);
    stack.push(pick);
  }

  const slotOf = {};
  for (const nd of nodes) {
    if (nd.pin !== null) slotOf[nd.id] = nd.pin;
  }
  const spilled = [];
  let totalCost = 0;

  while (stack.length > 0) {
    const id = stack.pop();
    const used = new Set();
    for (const nb of adj.get(id)) {
      const c = slotOf[nb];
      if (c !== undefined && c >= 0) used.add(c);
    }
    let chosen = -1;
    for (let c = 0; c < K; c++) {
      if (!used.has(c)) {
        chosen = c;
        break;
      }
    }
    slotOf[id] = chosen;
    if (chosen === -1) {
      spilled.push(id);
      totalCost += nodeMap.get(id).cost;
    }
  }
  spilled.sort();
  return { slotOf, spilled, totalCost };
}

const CASE_CACHE = new Map();

export function getTaskCases(task) {
  if (CASE_CACHE.has(task.id)) return CASE_CACHE.get(task.id);
  const rng = mulberry32(0xa100 + task.seedOffset);
  const cases = task.buildCases(rng);
  CASE_CACHE.set(task.id, cases);
  return cases;
}

export function gradeChaitinSubmission(task, rawCode, cutoff = false) {
  if (cutoff) {
    return {
      mark: 'C',
      pass: false,
      failureKind: 'cutoff',
      casesPassed: 0,
      totalCases: 28,
      detail: 'length cutoff',
    };
  }
  if (!rawCode || !String(rawCode).trim()) {
    return {
      mark: 'I',
      pass: false,
      failureKind: 'missing_code',
      casesPassed: 0,
      totalCases: 28,
      detail: 'empty code block',
    };
  }

  const ctx = makeVmContext();
  let fn;
  try {
    fn = vm.runInContext(
      `(function(){\n${normalizeJs(rawCode)}\nreturn typeof ${task.fnName} === 'function' ? ${task.fnName} : (module.exports && typeof module.exports.${task.fnName} === 'function' ? module.exports.${task.fnName} : (typeof module.exports === 'function' ? module.exports : null));\n})()`,
      ctx,
      { timeout: 400 },
    );
  } catch (err) {
    return {
      mark: 'I',
      pass: false,
      failureKind: 'compile_error',
      casesPassed: 0,
      totalCases: 28,
      detail: String(err?.message || err).slice(0, 140),
    };
  }
  if (typeof fn !== 'function') {
    return {
      mark: 'I',
      pass: false,
      failureKind: 'missing_export',
      casesPassed: 0,
      totalCases: 28,
      detail: `missing function ${task.fnName}`,
    };
  }

  ctx.__fn = fn;
  const runCaseScript = new vm.Script(
    '(() => JSON.parse(JSON.stringify(__fn(structuredClone(__inp)))))()',
  );

  const cases = getTaskCases(task);
  let casesPassed = 0;

  for (let i = 0; i < cases.length; i++) {
    const tc = cases[i];
    ctx.__inp = tc.input;
    let got;
    try {
      got = runCaseScript.runInContext(ctx, { timeout: 400 });
    } catch (err) {
      return {
        mark: 'F',
        pass: false,
        failureKind: 'runtime_error_or_timeout',
        casesPassed,
        totalCases: cases.length,
        detail: `case${i}_throw: ${String(err?.message || err).slice(0, 90)}`,
      };
    }

    const check = task.verifyCase(tc.input, got);
    if (!check.ok) {
      return {
        mark: 'F',
        pass: false,
        failureKind: check.kind,
        casesPassed,
        totalCases: cases.length,
        detail: `case${i}_${check.kind}: ${check.detail}`,
      };
    }
    casesPassed += 1;
  }

  return {
    mark: 'P',
    pass: true,
    failureKind: null,
    casesPassed,
    totalCases: cases.length,
    detail: 'ok',
  };
}
