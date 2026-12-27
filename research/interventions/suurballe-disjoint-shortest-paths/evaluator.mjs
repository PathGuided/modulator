import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

export const STUDY_DIR = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_TRIAL_ID = 'reduced-cost-survivable-disjoint-routing';
export const TRIAL_DIR = join(STUDY_DIR, 'trials', DEFAULT_TRIAL_ID);

export const ROUTES = {
  'tencent/hy4.1-flash': ['Tencent HY 4.1 Flash (No-Think)', 'tencent/fp8', 'Tencent'],
  'deepseek/deepseek-v4.1-flash-1214': [
    'DeepSeek V4.1 Flash (No-Think)',
    'pareto-inference/fp8',
    'Pareto Inference',
  ],
  'mistralai/mistral-5-nano': ['Mistral 5 Nano (Minimal)', 'mistral/contributor', 'Mistral'],
};

export const SYSTEM_PROMPT =
  'You are implementing a self-contained plain JavaScript (ES2024, NO TypeScript type annotations) module in Node.js v24. Keep any internal thinking brief (< 3,000 tokens) and output ONLY a single fenced ```js ... ``` code block defining the requested class, with no prose outside the fence and no external imports.';

export const ADVICE_ADDENDUM =
  'Greedily deleting the single shortest path can block or suboptimally bias the backup path, so compute both disjoint paths jointly through residual shortest-path augmentation rather than independent sequential greedy path removal.';

export const SUURBALLE_ADDENDUM = `## Suurballe Reduced-Cost Augmentation Invariant (Suurballe 1974; Suurballe & Tarjan 1984)
Reduce to two edge-disjoint directed S -> T paths over non-negative arcs (preserving task API and return fields):
- **Reduction:** Map bidirectional links to opposite directed arcs (orient direct S-T links once S -> T; cancel opposite arcs of one link if both activate). For internal node-disjointness or endpoint-set pairing, split constrained nodes v != S, T into v_in -> v_out (weight 0 or node cost) with incoming arcs to v_in, outgoing arcs from v_out, and supersource/supersink arcs.
- **Pass 1:** Run full binary-heap Dijkstra from S over all reachable nodes (no early stop at T) for potentials d[u] and shortest path P1.
- **Pass 2 & Cancellation:** Keep reachable non-P1 arcs with reduced cost w_red(u, v) = w(u, v) + d[u] - d[v] >= 0; replace each P1 arc (u -> v) with reverse arc (v -> u) of cost 0. Run binary-heap Dijkstra (S -> T) on w_red for P2, cancel P1 arcs used in reverse by P2, and extract two S -> T paths via BFS/DFS over active arcs.`;

export function readTrialJson(name, trialId = DEFAULT_TRIAL_ID) {
  const file = join(STUDY_DIR, 'trials', trialId, `${name}.json`);
  return JSON.parse(readFileSync(file, 'utf8'));
}

export function buildSuurballePrompt(task, arm) {
  const tail = `Output ONLY a single fenced \`\`\`js ... \`\`\` plain JavaScript code block defining \`class ${task.className}\`.`;
  if (arm === 'direct') return `${task.spec}\n\n${tail}`;
  if (arm === 'disjoint-backup-routing-advice') {
    return `${task.spec}\n\n${ADVICE_ADDENDUM}\n\n${tail}`;
  }
  if (arm === 'suurballe-reduced-cost-augmentation') {
    return `${task.spec}\n\n${SUURBALLE_ADDENDUM}\n\n${tail}`;
  }
  throw new Error(`Unknown arm: ${arm}`);
}

export function normalizeSubmissionJs(raw) {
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

function makeSandbox() {
  const noop = () => {};
  const mod = { exports: {} };
  return vm.createContext({
    assert,
    module: mod,
    exports: mod.exports,
    console: { log: noop, warn: noop, error: noop },
    structuredClone,
  });
}

const HELPERS_JS = `
function __verifyDirectedEdgeDisjoint(n, edges, uKey, vKey, wKey, src, dst, pA, pB, totalCost, expectedCost, forbiddenEdges) {
  if (!Array.isArray(pA) || !Array.isArray(pB)) return 'paths_not_arrays';
  if (totalCost !== expectedCost) return 'cost_' + totalCost + '_vs_' + expectedCost;
  const used = new Set(forbiddenEdges || []);
  const byPair = new Map();
  for (let idx = 0; idx < edges.length; idx++) {
    if (used.has(idx)) continue;
    const key = edges[idx][uKey] + ':' + edges[idx][vKey];
    if (!byPair.has(key)) byPair.set(key, []);
    byPair.get(key).push(idx);
  }
  let sum = 0;
  for (const path of [pA, pB]) {
    if (path.length < 2 || path[0] !== src || path[path.length - 1] !== dst) return 'bad_endpoints';
    const seenNodes = new Set([path[0]]);
    for (let i = 0; i < path.length - 1; i++) {
      const a = path[i], b = path[i + 1];
      if (!Number.isInteger(b) || b < 0 || b >= n || seenNodes.has(b)) return 'non_simple_or_bad_node';
      seenNodes.add(b);
      const cands = byPair.get(a + ':' + b) || [];
      let bestIdx = -1, bestW = Infinity;
      for (const idx of cands) {
        if (!used.has(idx) && edges[idx][wKey] < bestW) { bestW = edges[idx][wKey]; bestIdx = idx; }
      }
      if (bestIdx === -1) return 'missing_or_reused_edge_' + a + '_' + b;
      used.add(bestIdx);
      sum += bestW;
    }
  }
  if (sum !== expectedCost) return 'walk_sum_' + sum + '_vs_' + expectedCost;
  return 'ok';
}

function __verifyUndirectedEdgeDisjoint(n, edges, uKey, vKey, wKey, src, dst, pA, pB, totalCost, expectedCost) {
  if (!Array.isArray(pA) || !Array.isArray(pB)) return 'paths_not_arrays';
  if (totalCost !== expectedCost) return 'cost_' + totalCost + '_vs_' + expectedCost;
  const used = new Set();
  const byPair = new Map();
  for (let idx = 0; idx < edges.length; idx++) {
    const u = edges[idx][uKey], v = edges[idx][vKey];
    const key = (u < v ? u : v) + ':' + (u < v ? v : u);
    if (!byPair.has(key)) byPair.set(key, []);
    byPair.get(key).push(idx);
  }
  let sum = 0;
  for (const path of [pA, pB]) {
    if (path.length < 2 || path[0] !== src || path[path.length - 1] !== dst) return 'bad_endpoints';
    const seenNodes = new Set([path[0]]);
    for (let i = 0; i < path.length - 1; i++) {
      const a = path[i], b = path[i + 1];
      if (!Number.isInteger(b) || b < 0 || b >= n || seenNodes.has(b)) return 'non_simple_or_bad_node';
      seenNodes.add(b);
      const key = (a < b ? a : b) + ':' + (a < b ? b : a);
      const cands = byPair.get(key) || [];
      let bestIdx = -1, bestW = Infinity;
      for (const idx of cands) {
        if (!used.has(idx) && edges[idx][wKey] < bestW) { bestW = edges[idx][wKey]; bestIdx = idx; }
      }
      if (bestIdx === -1) return 'missing_or_reused_link_' + a + '_' + b;
      used.add(bestIdx);
      sum += bestW;
    }
  }
  if (sum !== expectedCost) return 'walk_sum_' + sum + '_vs_' + expectedCost;
  return 'ok';
}

function __verifyNodeDisjoint(n, edges, uKey, vKey, wKey, directed, nodeCosts, forbiddenNodes, srcSet, dstSet, pA, pB, totalCost, expectedCost) {
  if (!Array.isArray(pA) || !Array.isArray(pB)) return 'paths_not_arrays';
  if (totalCost !== expectedCost) return 'cost_' + totalCost + '_vs_' + expectedCost;
  const usedEdges = new Set();
  const usedInternal = new Set(forbiddenNodes || []);
  const byPair = new Map();
  for (let idx = 0; idx < edges.length; idx++) {
    const u = edges[idx][uKey], v = edges[idx][vKey];
    const key = directed ? (u + ':' + v) : ((u < v ? u : v) + ':' + (u < v ? v : u));
    if (!byPair.has(key)) byPair.set(key, []);
    byPair.get(key).push(idx);
  }
  let sum = 0;
  if (pA.length < 2 || pB.length < 2) return 'short_path';
  if (!srcSet.includes(pA[0]) || !srcSet.includes(pB[0])) return 'bad_src';
  if (srcSet.length === 2 && pA[0] === pB[0]) return 'duplicate_src_endpoint';
  if (!dstSet.includes(pA[pA.length - 1]) || !dstSet.includes(pB[pB.length - 1])) return 'bad_dst';
  if (dstSet.length === 2 && pA[pA.length - 1] === pB[pB.length - 1]) return 'duplicate_dst_endpoint';

  const endpointLocks = new Set();
  if (srcSet.length === 2) { endpointLocks.add(pA[0]); endpointLocks.add(pB[0]); }
  if (dstSet.length === 2) { endpointLocks.add(pA[pA.length - 1]); endpointLocks.add(pB[pB.length - 1]); }

  for (const path of [pA, pB]) {
    const localSeen = new Set([path[0]]);
    for (let i = 1; i < path.length - 1; i++) {
      const v = path[i];
      if (!Number.isInteger(v) || v < 0 || v >= n || usedInternal.has(v) || endpointLocks.has(v)) {
        return 'shared_or_forbidden_node_' + v;
      }
      usedInternal.add(v);
      if (nodeCosts) sum += nodeCosts[v];
    }
    for (let i = 0; i < path.length - 1; i++) {
      const a = path[i], b = path[i + 1];
      if (i > 0) localSeen.add(a);
      if (localSeen.has(b)) return 'cycle_in_path';
      const key = directed ? (a + ':' + b) : ((a < b ? a : b) + ':' + (a < b ? b : a));
      const cands = byPair.get(key) || [];
      let bestIdx = -1, bestW = Infinity;
      for (const idx of cands) {
        if (!usedEdges.has(idx) && edges[idx][wKey] < bestW) { bestW = edges[idx][wKey]; bestIdx = idx; }
      }
      if (bestIdx === -1) return 'missing_or_reused_edge_' + a + '_' + b;
      usedEdges.add(bestIdx);
      sum += bestW;
    }
  }
  if (sum !== expectedCost) return 'walk_sum_' + sum + '_vs_' + expectedCost;
  return 'ok';
}

function __verifyHybridLinkDisjoint(n, circuits, src, dst, pA, pB, totalCost, expectedCost) {
  if (!Array.isArray(pA) || !Array.isArray(pB)) return 'paths_not_arrays';
  if (totalCost !== expectedCost) return 'cost_' + totalCost + '_vs_' + expectedCost;
  const used = new Set();
  const byDir = new Map();
  for (let idx = 0; idx < circuits.length; idx++) {
    const c = circuits[idx];
    const k1 = c.u + ':' + c.v;
    if (!byDir.has(k1)) byDir.set(k1, []);
    byDir.get(k1).push(idx);
    if (c.mode === 'bi') {
      const k2 = c.v + ':' + c.u;
      if (!byDir.has(k2)) byDir.set(k2, []);
      byDir.get(k2).push(idx);
    }
  }
  let sum = 0;
  for (const path of [pA, pB]) {
    if (path.length < 2 || path[0] !== src || path[path.length - 1] !== dst) return 'bad_endpoints';
    const seen = new Set([path[0]]);
    for (let i = 0; i < path.length - 1; i++) {
      const a = path[i], b = path[i + 1];
      if (!Number.isInteger(b) || b < 0 || b >= n || seen.has(b)) return 'non_simple_or_bad_node';
      seen.add(b);
      const cands = byDir.get(a + ':' + b) || [];
      let bestIdx = -1, bestW = Infinity;
      for (const idx of cands) {
        if (!used.has(idx) && circuits[idx].jitterScore < bestW) { bestW = circuits[idx].jitterScore; bestIdx = idx; }
      }
      if (bestIdx === -1) return 'missing_or_reused_circuit_' + a + '_' + b;
      used.add(bestIdx);
      sum += bestW;
    }
  }
  if (sum !== expectedCost) return 'walk_sum_' + sum + '_vs_' + expectedCost;
  return 'ok';
}
`;

export function gradeSuurballeSubmission(task, rawCode, cutoff = false) {
  if (cutoff) {
    return {
      pass: false,
      mark: 'C',
      gatesPassed: 0,
      failureKind: 'length_cutoff',
      detail: 'max_tokens cutoff',
    };
  }
  if (!rawCode || !String(rawCode).trim()) {
    return {
      pass: false,
      mark: 'I',
      gatesPassed: 0,
      failureKind: 'empty_or_missing_fence',
      detail: 'empty code block',
    };
  }

  const ctx = makeSandbox();
  const cleaned = normalizeSubmissionJs(rawCode);
  let Cls;
  try {
    Cls = vm.runInContext(
      `(function(){\n${cleaned}\nreturn typeof ${task.className} === 'function' ? ${task.className} : (module.exports?.${task.className} || module.exports);\n})()`,
      ctx,
      { timeout: 1500 },
    );
  } catch (err) {
    return {
      pass: false,
      mark: 'I',
      gatesPassed: 0,
      failureKind: 'compile_or_syntax_error',
      detail: String(err?.message || err).slice(0, 140),
    };
  }

  if (typeof Cls !== 'function') {
    return {
      pass: false,
      mark: 'I',
      gatesPassed: 0,
      failureKind: 'missing_exported_class',
      detail: `Expected class ${task.className}`,
    };
  }

  ctx.__CandidateClass = Cls;
  vm.runInContext(HELPERS_JS, ctx, { timeout: 500 });

  const gates = [
    {
      name: 'gate1_benign_and_cut_soundness',
      code: task.gate1Script,
      kind: 'basic_disjointness_or_cut_soundness_error',
    },
    {
      name: 'gate2_suurballe_bridge_trap_rescue',
      code: task.gate2Script,
      kind: 'greedy_bridge_trap_false_unreachability',
    },
    {
      name: 'gate3_interlacing_residual_optimality',
      code: task.gate3Script,
      kind: 'suboptimal_greedy_pair_or_node_split_leak',
    },
    {
      name: 'gate4_high_scale_network_throughput',
      code: task.gate4Script,
      kind: 'high_scale_timeout_or_large_graph_drift',
    },
  ];

  let gatesPassed = 0;
  for (const g of gates) {
    try {
      const outcome = vm.runInContext(`(() => {\n${g.code}\n})()`, ctx, { timeout: 1500 });
      if (outcome !== 'ok') {
        return {
          pass: false,
          mark: 'F',
          gatesPassed,
          failureKind: g.kind,
          detail: `${g.name}: ${String(outcome).slice(0, 140)}`,
        };
      }
      gatesPassed++;
    } catch (err) {
      const msg = String(err?.message || err);
      const isTimeout = /timed out/i.test(msg);
      return {
        pass: false,
        mark: 'F',
        gatesPassed,
        failureKind: isTimeout ? 'infinite_loop_or_timeout' : g.kind,
        detail: `${g.name} threw: ${msg.slice(0, 140)}`,
      };
    }
  }

  return {
    pass: true,
    mark: 'P',
    gatesPassed: 4,
    failureKind: null,
    detail: 'ok',
  };
}
