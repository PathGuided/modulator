import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

export const STUDY_DIR = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_TRIAL_ID = 'monotonic-weighted-sharding-and-capacity-caps';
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

export const ADVICE_ADDENDUM = `## Consistent Sharding & Bounded Load Implementation Note
Before writing code, check these distributed sharding hazards:
- Guarantee strict consistent-hashing monotonicity so adding, removing, or scaling a node never moves keys between two other surviving nodes and moves only the minimal expected fraction of traffic.
- Ensure traffic shares match node weights accurately across asymmetric weight ratios (such as 5:3:1 or 6:2:1) using a well-mixed deterministic 32-bit hash function without bias toward heavy nodes.
- Enforce distinct failure-domain (zone/rack/region/chassis) selection on replica chains and enforce strict per-node capacity ceilings during bounded-load batch routing with deterministic spillover.`;

export const HRW_BOUNDED_SPILLOVER_ADDENDUM = `## Exponential-Race Weighted Rendezvous (HRW) & Ranked Bounded-Load Spillover (Thaler & Ravishankar 1998; Schindelhauer & Schomaker 2005; Mirrokni et al. 2018)
Implement your router around **Logarithmic Exponential-Race Weighted Rendezvous Hashing** while respecting every exact method name and return shape declared in the task specification:

1. **Avalanche 32-Bit Uniform \`(0, 1)\` Hash Pair \`uniform01(key, nodeId)\`:**
   - Combine \`key\` and \`nodeId\` with an unambiguous length/separator delimiter (e.g. \`String(key).length + ":" + key + "|" + nodeId\`), mix via FNV-1a + MurmurHash3 32-bit avalanche finalizer:
     \`\`\`js
     let h = 0x811c9dc5;
     for (let i = 0; i < s.length; i++) {
       h ^= s.charCodeAt(i);
       h = Math.imul(h, 0x01000193);
     }
     h ^= h >>> 16;
     h = Math.imul(h, 0x85ebca6b);
     h ^= h >>> 13;
     h = Math.imul(h, 0xc2b2ae35);
     h = (h ^ (h >>> 16)) >>> 0;
     const u = (h + 0.5) / 4294967296; // strictly in (0, 1), never 0 or 1!
     \`\`\`

2. **Exact Weighted Rendezvous Score \`score = -weight / Math.log(u)\` (NEVER \`weight * u\`!):**
   - Because \`u in (0, 1)\` has \`Math.log(u) < 0\`, \`-Math.log(u)\` is \`Exponential(1)\` and \`score = -weight / Math.log(u)\` has \`1 / score ~ Exponential(rate = weight)\`.
   - By the competing-exponential minimum theorem, node \`i\` achieves the maximum \`score\` with **exact mathematical probability \`weight_i / sum(weights)\`** (whereas linear \`weight * u\` severely over-allocates heavy nodes, giving \`68.8%\` instead of \`55.6%\` on \`5:3:1\`!), AND because each node's score depends ONLY on \`(key, nodeId, weight_i)\`, adding/removing a node or increasing \`weight_i\` satisfies **100% strict monotonicity** (\`0\` keys ever move between untouched surviving nodes!).

3. **Full Per-Key Preference Ranking for Failure-Domain Diversity & Bounded-Load Spillover:**
   - Rank active eligible nodes for \`key\` by \`score\` descending (deterministic tie-break: \`nodeId\` lexicographically ascending).
   - **Distinct-Domain Top-\`R\` Replicas:** Walk the ranked list once, tracking \`seenDomains = new Set()\`, and pick the first node in each unseen failure domain up to \`R\`.
   - **Mirrokni Bounded-Load Batch Assignment:** Precompute each active node's integer ceiling \`cap_i = Math.ceil((1 + slackEps) * batchLength * (weight_i / totalWeight))\`, initialize \`load_i = 0\`, and for each request key in input order pick the **first** node in that key's descending \`score\` ranking satisfying \`load_i < cap_i\` (strict \`<\`, never \`<=\`, then increment \`load_i++\`)!`;

export function readTrialJson(name, trialId = DEFAULT_TRIAL_ID) {
  const file = join(STUDY_DIR, 'trials', trialId, `${name}.json`);
  return JSON.parse(readFileSync(file, 'utf8'));
}

export function buildHrwPrompt(task, arm) {
  const base = `${task.spec}\n\nOutput ONLY a single fenced \`\`\`js ... \`\`\` plain JavaScript code block defining \`class ${task.className}\`.`;
  if (arm === 'direct') return base;
  if (arm === 'consistent-sharding-advice') {
    return `${task.spec}\n\n${ADVICE_ADDENDUM}\n\nOutput ONLY a single fenced \`\`\`js ... \`\`\` plain JavaScript code block defining \`class ${task.className}\`.`;
  }
  if (arm === 'hrw-exponential-bounded-spillover') {
    return `${task.spec}\n\n${HRW_BOUNDED_SPILLOVER_ADDENDUM}\n\nOutput ONLY a single fenced \`\`\`js ... \`\`\` plain JavaScript code block defining \`class ${task.className}\`.`;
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

const GATE_HELPERS = `
function __deepEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!__deepEqual(a[i], b[i])) return false;
    return true;
  }
  const ka = Object.keys(a).sort();
  const kb = Object.keys(b).sort();
  if (ka.length !== kb.length) return false;
  for (let i = 0; i < ka.length; i++) {
    if (ka[i] !== kb[i] || !__deepEqual(a[ka[i]], b[kb[i]])) return false;
  }
  return true;
}

// Each eligible node in a batch fixture has a distinct domain. Its replica
// API exposes the full preference order without assuming a particular hash.
function __expectedBatch(keys, caps, primary, rank) {
  const orders = new Map();
  const ids = Object.keys(caps).sort();
  const loads = {};
  const assigned = [];
  for (const key of keys) {
    if (!orders.has(key)) {
      const order = rank(key, ids.length);
      if (!Array.isArray(order) || !__deepEqual([...order].sort(), ids) || order[0] !== primary(key)) {
        throw new Error('Invalid eligible preference order');
      }
      orders.set(key, [...order]);
    }
    const id = orders.get(key).find(node => (loads[node] ?? 0) < caps[node]);
    if (id === undefined) throw new Error('No eligible destination with capacity');
    assigned.push(id);
    loads[id] = (loads[id] ?? 0) + 1;
  }
  return { assigned, loads };
}
`;

export function gradeHrwSubmission(task, rawCode, cutoff = false) {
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
      { timeout: 1000 },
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
  vm.runInContext(GATE_HELPERS, ctx, { timeout: 200 });

  const gates = [
    {
      name: 'gate1_monotonicity_and_minimal_disruption',
      code: task.gate1Script,
      kind: 'non_monotonic_churn_or_modulo_stampede',
    },
    {
      name: 'gate2_exact_weight_proportionality',
      code: task.gate2Script,
      kind: 'linear_hash_or_low_vnode_weight_skew',
    },
    {
      name: 'gate3_failure_domain_diversity_and_edge_cases',
      code: task.gate3Script,
      kind: 'zone_collision_or_edge_contract_hazard',
    },
    {
      name: 'gate4_bounded_load_hot_key_spillover',
      code: task.gate4Script,
      kind: 'unbounded_overload_or_cap_violation',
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
