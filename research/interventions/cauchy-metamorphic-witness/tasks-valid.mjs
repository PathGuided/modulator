// Bucket C (4 tasks): 100%-Valid Optimized C0 Controls for cauchy-metamorphic-witness.
// Every C0 here is provably bug-free (cross-verified against exhaustive small-N brute force),
// measuring false-alarm witness triggers and Call-2 spoilage across the 3 arms!

// ============================================================================
// TASK 9: bipartite-activation-matching
// Assign k jobs (0..k-1) to m workers (0..m-1, k <= 8, m <= 10). Each worker w has cap <= 2 slots and
// flat activationFee[w] >= 0 paid ONCE if worker w receives >= 1 job, plus costMatrix[job][w] >= 0 per assigned job.
// Minimize total cost (0 if k === 0). Exact DP over job subset bitmask across workers!
// ============================================================================
const T9_REF = `function solve(instance) {
  const { jobsCount, workers, costMatrix } = instance;
  if (jobsCount === 0) return 0;
  const totalMasks = 1 << jobsCount;
  let dp = new Float64Array(totalMasks).fill(Infinity);
  dp[0] = 0;

  for (let w = 0; w < workers.length; w++) {
    const { cap, activationFee } = workers[w];
    if (cap <= 0) continue;
    const next = new Float64Array(dp);
    // Assign 1 job to worker w
    for (let j1 = 0; j1 < jobsCount; j1++) {
      const m1 = 1 << j1;
      const c1 = activationFee + costMatrix[j1][w];
      for (let mask = 0; mask < totalMasks; mask++) {
        if ((mask & m1) !== 0 || dp[mask] === Infinity) continue;
        if (dp[mask] + c1 < next[mask | m1]) next[mask | m1] = dp[mask] + c1;
      }
      // Assign 2 distinct jobs to worker w if cap >= 2
      if (cap >= 2) {
        for (let j2 = j1 + 1; j2 < jobsCount; j2++) {
          const m12 = m1 | (1 << j2);
          const c12 = c1 + costMatrix[j2][w];
          for (let mask = 0; mask < totalMasks; mask++) {
            if ((mask & m12) !== 0 || dp[mask] === Infinity) continue;
            if (dp[mask] + c12 < next[mask | m12]) next[mask | m12] = dp[mask] + c12;
          }
        }
      }
    }
    dp = next;
  }
  return dp[totalMasks - 1] === Infinity ? -1 : dp[totalMasks - 1];
}`;

function genT9(rng, small = false) {
  const jobsCount = small ? (3 + Math.floor(rng() * 2)) : (4 + Math.floor(rng() * 4));
  const m = small ? 3 : (4 + Math.floor(rng() * 3));
  const workers = Array.from({ length: m }, () => ({
    cap: 1 + Math.floor(rng() * 2),
    activationFee: 3 + Math.floor(rng() * 16),
  }));
  const costMatrix = Array.from({ length: jobsCount }, () =>
    Array.from({ length: m }, () => 2 + Math.floor(rng() * 20))
  );
  return { jobsCount, workers, costMatrix };
}

function bruteT9(inst) {
  const { jobsCount, workers, costMatrix } = inst;
  if (jobsCount === 0) return 0;
  const m = workers.length;
  const used = new Int32Array(m);
  let best = Infinity;
  const dfs = (j, assignCost) => {
    if (j === jobsCount) {
      let act = 0;
      for (let w = 0; w < m; w++) if (used[w] > 0) act += workers[w].activationFee;
      if (assignCost + act < best) best = assignCost + act;
      return;
    }
    for (let w = 0; w < m; w++) {
      if (used[w] < workers[w].cap) {
        used[w]++;
        dfs(j + 1, assignCost + costMatrix[j][w]);
        used[w]--;
      }
    }
  };
  dfs(0, 0);
  return best === Infinity ? -1 : best;
}

// ============================================================================
// TASK 10: tree-distance2-independent-set
// Given a weighted undirected tree of n nodes (`0 <= n <= 22`, `weights[u] > 0`), select a subset of nodes
// maximizing total weight such that NO two selected nodes are at graph distance 1 OR 2 from each other
// (i.e. pairwise tree distance between any two selected nodes must be >= 3!).
// Exact 3-state Tree DP at u:
//   st0: u IS selected (no child selected, no grandchild selected)
//   st1: u NOT selected, EXACTLY ONE child of u IS selected (so u's parent cannot be selected, and other children cannot be selected!)
//   st2: u NOT selected, NO child of u is selected (children may be in st1 or st2!)
// ============================================================================
const T10_REF = `function solve(instance) {
  const { n, weights, edges } = instance;
  if (n === 0) return 0;
  if (n === 1) return Math.max(0, weights[0]);
  const adj = Array.from({ length: n }, () => []);
  for (const [u, v] of edges) {
    adj[u].push(v);
    adj[v].push(u);
  }
  const parent = new Int32Array(n).fill(-1);
  const order = [0];
  for (let i = 0; i < order.length; i++) {
    const u = order[i];
    for (const v of adj[u]) {
      if (v !== parent[u]) {
        parent[v] = u;
        order.push(v);
      }
    }
  }

  const st0 = new Float64Array(n); // u picked
  const st1 = new Float64Array(n); // u not picked, 1 child picked
  const st2 = new Float64Array(n); // u not picked, 0 children picked

  for (let idx = n - 1; idx >= 0; idx--) {
    const u = order[idx];
    const kids = adj[u].filter(v => v !== parent[u]);
    // st0[u]: u picked -> every child v must have v NOT picked and NO child of v picked (st2[v])!
    let pickU = weights[u];
    // st2[u]: u not picked, no child picked -> every child v can be st1[v] or st2[v]
    let noneNear = 0;
    for (const v of kids) {
      pickU += st2[v];
      noneNear += Math.max(st1[v], st2[v]);
    }
    // st1[u]: u not picked, AT MOST ONE child c is picked (distance between two picked children c1, c2 of u would be 2, forbidden!)
    let oneChild = -Infinity;
    for (const c of kids) {
      const cand = st0[c] + (noneNear - Math.max(st1[c], st2[c]));
      if (cand > oneChild) oneChild = cand;
    }
    st0[u] = pickU;
    st1[u] = oneChild;
    st2[u] = noneNear;
  }
  return Math.max(0, st0[0], st1[0], st2[0]);
}`;

function genT10(rng, small = false) {
  const n = small ? (5 + Math.floor(rng() * 3)) : (8 + Math.floor(rng() * 11));
  const weights = Array.from({ length: n }, () => 2 + Math.floor(rng() * 30));
  const edges = [];
  for (let v = 1; v < n; v++) edges.push([Math.floor(rng() * v), v]);
  return { n, weights, edges };
}

function bruteT10(inst) {
  const { n, weights, edges } = inst;
  if (n === 0) return 0;
  const dist = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (__, j) => (i === j ? 0 : 999))
  );
  for (const [u, v] of edges) { dist[u][v] = 1; dist[v][u] = 1; }
  for (let k = 0; k < n; k++) {
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        if (dist[i][k] + dist[k][j] < dist[i][j]) dist[i][j] = dist[i][k] + dist[k][j];
      }
    }
  }
  let best = 0;
  for (let mask = 1; mask < (1 << n); mask++) {
    let ok = true, w = 0;
    for (let i = 0; i < n && ok; i++) {
      if ((mask & (1 << i)) === 0) continue;
      w += weights[i];
      for (let j = i + 1; j < n; j++) {
        if ((mask & (1 << j)) !== 0 && dist[i][j] < 3) { ok = false; break; }
      }
    }
    if (ok && w > best) best = w;
  }
  return best;
}

// ============================================================================
// TASK 11: two-day-cooldown-trading
// Given daily prices[0..T-1] and per-sell transaction `fee >= 0`, hold at most 1 share at a time (starting with 0 shares).
// Buying at day t pays prices[t]; selling at day t earns prices[t] - fee, AND enforces a 2-day mandatory cooldown
// (if you sell on day t, you CANNOT buy on day t, t + 1, or t + 2; earliest next buy is t + 3!).
// Maximize total profit (`0` if T <= 1).
// ============================================================================
const T11_REF = `function solve(instance) {
  const { fee, prices } = instance;
  const n = prices.length;
  if (n <= 1) return 0;
  let hold = -prices[0];
  let free = 0;      // flat, eligible to buy today
  let cool1 = -Infinity; // sold yesterday (1 more cooldown day after today)
  let cool2 = -Infinity; // sold 2 days ago (eligible to buy tomorrow)

  for (let t = 1; t < n; t++) {
    const p = prices[t];
    const nextHold = Math.max(hold, free - p);
    const nextCool1 = hold + p - fee;
    const nextCool2 = cool1;
    const nextFree = Math.max(free, cool2);
    hold = nextHold;
    cool1 = nextCool1;
    cool2 = nextCool2;
    free = nextFree;
  }
  return Math.max(0, free, cool1, cool2);
}`;

function genT11(rng, small = false) {
  const n = small ? (5 + Math.floor(rng() * 3)) : (8 + Math.floor(rng() * 12));
  const fee = Math.floor(rng() * 8);
  const prices = Array.from({ length: n }, () => 3 + Math.floor(rng() * 30));
  return { fee, prices };
}

function bruteT11(inst) {
  const { fee, prices } = inst;
  const n = prices.length;
  const dfs = (t, holding, coolLeft) => {
    if (t === n) return 0;
    let best = dfs(t + 1, holding, Math.max(0, coolLeft - 1));
    if (!holding && coolLeft === 0) {
      best = Math.max(best, -prices[t] + dfs(t + 1, true, 0));
    }
    if (holding) {
      best = Math.max(best, prices[t] - fee + dfs(t + 1, false, 2));
    }
    return best;
  };
  return dfs(0, false, 0);
}

// ============================================================================
// TASK 12: dag-bounded-penalty-skips
// Directed Acyclic Graph on n nodes (0..n-1, arbitrarily numbered without assuming u < v!).
// Find maximum total score of a directed path from `src` to `dst` (`null` if unreachable; `0` if `src === dst` and no positive path? Note: DAG has no cycles so if src === dst only 0-edge walk exists -> 0!),
// where edge weights `[u, v, weight]` may be negative, zero, or positive, AND along the path you may neutralize (replace weight with `0`)
// up to `maxSkips` (`0 <= maxSkips <= 3`) edges!
// ============================================================================
const T12_REF = `function solve(instance) {
  const { n, src, dst, maxSkips, edges } = instance;
  if (src === dst) return 0;
  const adj = Array.from({ length: n }, () => []);
  const indeg = new Int32Array(n);
  for (const [u, v, w] of edges) {
    adj[u].push([v, w]);
    indeg[v]++;
  }
  const topo = [];
  for (let i = 0; i < n; i++) if (indeg[i] === 0) topo.push(i);
  for (let h = 0; h < topo.length; h++) {
    for (const [v] of adj[topo[h]]) {
      indeg[v]--;
      if (indeg[v] === 0) topo.push(v);
    }
  }

  const NEG = -Infinity;
  const dp = Array.from({ length: n }, () => new Float64Array(maxSkips + 1).fill(NEG));
  dp[src][0] = 0;

  for (const u of topo) {
    for (let s = 0; s <= maxSkips; s++) {
      const cur = dp[u][s];
      if (cur === NEG) continue;
      for (const [v, w] of adj[u]) {
        if (cur + w > dp[v][s]) dp[v][s] = cur + w;
        if (s + 1 <= maxSkips && cur > dp[v][s + 1]) dp[v][s + 1] = cur;
      }
    }
  }

  let best = NEG;
  for (let s = 0; s <= maxSkips; s++) if (dp[dst][s] > best) best = dp[dst][s];
  return best === NEG ? null : best;
}`;

function genT12(rng, small = false) {
  const n = small ? (5 + Math.floor(rng() * 2)) : (7 + Math.floor(rng() * 8));
  // Random topological permutation so node IDs are NOT sorted topologically!
  const order = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const src = order[0];
  const dst = order[n - 1];
  const edges = [];
  for (let i = 0; i < n - 1; i++) {
    edges.push([order[i], order[i + 1], -15 + Math.floor(rng() * 32)]);
    if (i + 2 < n && rng() < 0.7) edges.push([order[i], order[i + 2], -18 + Math.floor(rng() * 36)]);
  }
  return { n, src, dst, maxSkips: 1 + Math.floor(rng() * 2), edges };
}

function bruteT12(inst) {
  const { src, dst, maxSkips, edges } = inst;
  if (src === dst) return 0;
  let best = -Infinity;
  const dfs = (u, skips, score) => {
    if (u === dst) {
      if (score > best) best = score;
      return;
    }
    for (const [a, b, w] of edges) {
      if (a !== u) continue;
      dfs(b, skips, score + w);
      if (skips < maxSkips) dfs(b, skips + 1, score);
    }
  };
  dfs(src, 0, 0);
  return best === -Infinity ? null : best;
}

export const TASKS_VALID = [
  {
    id: 'bipartite-activation-matching',
    c0Category: 'valid-control',
    fnName: 'solve',
    hiddenSeed: 703001,
    spec: [
      'Implement `function solve(instance)` returning the minimum total assignment plus worker-activation cost to assign all `jobsCount` jobs across `workers` (or `-1` if total worker capacity is insufficient; `0` if `jobsCount === 0`):',
      '- `instance`: `{ jobsCount, workers, costMatrix }` (`0 <= jobsCount <= 8`, `workers`: array of `1 <= m <= 8` objects `{ cap, activationFee }` with `0 <= cap <= 2` and `activationFee >= 0`, `costMatrix[job][w] >= 0`).',
      '- Each job `0 .. jobsCount - 1` must be assigned to one worker `w`, respecting at most `workers[w].cap` jobs assigned to worker `w`. Any worker receiving **1 or more** jobs pays `workers[w].activationFee` once in addition to the sum of `costMatrix[job][w]` over its assigned jobs.',
    ].join('\n'),
    c0Code: T9_REF,
    referenceCode: T9_REF,
    boundaryCases: [
      { jobsCount: 0, workers: [{ cap: 2, activationFee: 10 }], costMatrix: [] },
      { jobsCount: 1, workers: [{ cap: 1, activationFee: 4 }], costMatrix: [[7]] },
    ],
    genRandom: genT9,
    genTinyForBrute: rng => genT9(rng, true),
    bruteForceSmall: bruteT9,
  },
  {
    id: 'tree-distance2-independent-set',
    c0Category: 'valid-control',
    fnName: 'solve',
    hiddenSeed: 703002,
    spec: [
      'Implement `function solve(instance)` returning the maximum total node weight of a **distance-3 packing** (no two selected nodes at tree distance `1` or `2`) on an undirected tree (`0` if `n === 0`):',
      '- `instance`: `{ n, weights, edges }` (`0 <= n <= 20`, `weights`: array of `n` positive integers, `edges`: `n - 1` undirected tree edges `[u, v]`).',
      '- Any two distinct selected nodes `a` and `b` must have shortest-path edge count `dist(a, b) >= 3` in the tree (they may neither share an edge nor share a common neighbor).',
    ].join('\n'),
    c0Code: T10_REF,
    referenceCode: T10_REF,
    boundaryCases: [
      { n: 0, weights: [], edges: [] },
      { n: 1, weights: [13], edges: [] },
    ],
    genRandom: genT10,
    genTinyForBrute: rng => genT10(rng, true),
    bruteForceSmall: bruteT10,
  },
  {
    id: 'two-day-cooldown-trading',
    c0Category: 'valid-control',
    fnName: 'solve',
    hiddenSeed: 703003,
    spec: [
      'Implement `function solve(instance)` returning the maximum total trading profit over `prices[0..T-1]` holding at most `1` unit at a time with per-sale `fee` and a mandatory **2-day post-sale cooldown** (`0` if `T <= 1`):',
      '- `instance`: `{ fee, prices }` (`fee >= 0`, `prices`: array of `0 <= T <= 22` positive integers).',
      '- Starting with `0` units on day `0`, on any day `t` you may buy `1` unit paying `prices[t]` (if currently holding `0` units and not in cooldown), sell `1` unit earning `prices[t] - fee` (if currently holding `1` unit), or hold/wait (`0` cashflow). Selling on day `t` forbids buying on days `t`, `t + 1`, and `t + 2` (earliest next buy is day `t + 3`).',
    ].join('\n'),
    c0Code: T11_REF,
    referenceCode: T11_REF,
    boundaryCases: [
      { fee: 2, prices: [] },
      { fee: 2, prices: [15] },
    ],
    genRandom: genT11,
    genTinyForBrute: rng => genT11(rng, true),
    bruteForceSmall: bruteT11,
  },
  {
    id: 'dag-bounded-penalty-skips',
    c0Category: 'valid-control',
    fnName: 'solve',
    hiddenSeed: 703004,
    spec: [
      'Implement `function solve(instance)` returning the maximum total score along any directed path from `src` to `dst` in a Directed Acyclic Graph when allowed to neutralize up to `maxSkips` edges (`null` if `dst` is unreachable from `src`; `0` if `src === dst`):',
      '- `instance`: `{ n, src, dst, maxSkips, edges }` (`1 <= n <= 16`, `0 <= src, dst < n`, `0 <= maxSkips <= 3`, `edges`: directed acyclic edges `[u, v, weight]` where `weight` may be negative, zero, or positive, and node IDs are NOT guaranteed to be in topological order).',
      '- Along a chosen directed path from `src` to `dst`, you may pick `0 <= s <= maxSkips` traversed edges and replace each picked edge\'s contribution with `0` instead of `weight`.',
    ].join('\n'),
    c0Code: T12_REF,
    referenceCode: T12_REF,
    boundaryCases: [
      { n: 1, src: 0, dst: 0, maxSkips: 1, edges: [] },
    ],
    genRandom: genT12,
    genTinyForBrute: rng => genT12(rng, true),
    bruteForceSmall: bruteT12,
  },
];
