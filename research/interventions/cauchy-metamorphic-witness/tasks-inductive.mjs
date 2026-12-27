// Bucket A (4 tasks): Inductive / Multi-Step Transition-Buggy frozen C0 builds for cauchy-metamorphic-witness.
// Every C0 here passes all N in {0, 1} degenerate boundary anchors (0 boundaryFails)
// and fails multi-step N >= 3 transitions caught by homogeneous Metamorphic Relations!

// ============================================================================
// TASK 1: capped-voucher-hop-walk
// Directed graph walk of <= maxHops edges from src to dst with 1 zero-cost voucher usable on an edge with weight <= voucherCap.
// C0 bug: finds shortest unassisted <= maxHops path first, then applies the voucher to the largest <= voucherCap edge on that path!
// ============================================================================
const T1_REF = `function solve(instance) {
  const { n, src, dst, maxHops, voucherCap, edges } = instance;
  if (src === dst) return 0;
  if (maxHops <= 0) return -1;
  let dist0 = new Float64Array(n).fill(Infinity);
  let dist1 = new Float64Array(n).fill(Infinity);
  dist0[src] = 0;
  let ans = Infinity;

  for (let h = 1; h <= maxHops; h++) {
    const next0 = new Float64Array(dist0);
    const next1 = new Float64Array(dist1);
    for (const [u, v, w] of edges) {
      if (dist0[u] + w < next0[v]) next0[v] = dist0[u] + w;
      if (dist1[u] + w < next1[v]) next1[v] = dist1[u] + w;
      if (w <= voucherCap && dist0[u] < next1[v]) next1[v] = dist0[u];
    }
    dist0 = next0;
    dist1 = next1;
    ans = Math.min(ans, dist0[dst], dist1[dst]);
  }
  return ans === Infinity ? -1 : ans;
}`;

const T1_C0 = `function solve(instance) {
  const { n, src, dst, maxHops, voucherCap, edges } = instance;
  if (src === dst) return 0;
  if (maxHops <= 0) return -1;
  const dp = Array.from({ length: maxHops + 1 }, () => new Float64Array(n).fill(Infinity));
  const pvNode = Array.from({ length: maxHops + 1 }, () => new Int32Array(n).fill(-1));
  const pvWeight = Array.from({ length: maxHops + 1 }, () => new Float64Array(n).fill(0));
  dp[0][src] = 0;

  for (let h = 1; h <= maxHops; h++) {
    for (let v = 0; v < n; v++) {
      dp[h][v] = dp[h - 1][v];
      pvNode[h][v] = -2;
    }
    for (const [u, v, w] of edges) {
      if (dp[h - 1][u] + w < dp[h][v]) {
        dp[h][v] = dp[h - 1][u] + w;
        pvNode[h][v] = u;
        pvWeight[h][v] = w;
      }
    }
  }
  if (dp[maxHops][dst] === Infinity) return -1;
  let maxDiscount = 0;
  let cur = dst;
  for (let h = maxHops; h >= 1; h--) {
    if (pvNode[h][cur] === -2) continue;
    const w = pvWeight[h][cur];
    if (w <= voucherCap && w > maxDiscount) maxDiscount = w;
    cur = pvNode[h][cur];
  }
  return dp[maxHops][dst] - maxDiscount;
}`;

function genT1(rng, small = false) {
  const n = small ? (4 + Math.floor(rng() * 3)) : (6 + Math.floor(rng() * 8));
  const maxHops = 2 + Math.floor(rng() * (n - 1));
  const voucherCap = 12 + Math.floor(rng() * 25);
  const edges = [];
  for (let i = 0; i < n - 1; i++) {
    edges.push([i, i + 1, 3 + Math.floor(rng() * 22)]);
    if (i + 2 < n && rng() < 0.75) edges.push([i, i + 2, 10 + Math.floor(rng() * 28)]);
  }
  for (let k = 0; k < n; k++) {
    edges.push([Math.floor(rng() * n), Math.floor(rng() * n), 2 + Math.floor(rng() * 32)]);
  }
  return { n, src: 0, dst: n - 1, maxHops, voucherCap, edges };
}

function bruteT1(inst) {
  const { src, dst, maxHops, voucherCap, edges } = inst;
  let best = src === dst ? 0 : Infinity;
  const dfs = (u, hops, used, cost) => {
    if (cost >= best) return;
    if (u === dst) best = cost;
    if (hops === maxHops) return;
    for (const [a, b, w] of edges) {
      if (a !== u) continue;
      dfs(b, hops + 1, used, cost + w);
      if (!used && w <= voucherCap) dfs(b, hops + 1, true, cost);
    }
  };
  dfs(src, 0, false, 0);
  return best === Infinity ? -1 : best;
}

// ============================================================================
// TASK 2: dual-line-color-setup
// Assign ordered jobs 0..n-1 sequentially to either Machine A or Machine B (2 identical parallel lines).
// Processing job i costs procCost[i]. First job on each machine incurs 0 setup; subsequent job on a machine
// incurs setupCost if its color differs from the immediately preceding job assigned to THAT machine.
// C0 bug: greedily assigns job i to whichever machine incurs lower immediate transition cost!
// ============================================================================
const T2_REF = `function solve(instance) {
  const { setupCost, jobs } = instance;
  const n = jobs.length;
  if (n === 0) return 0;
  const colors = [...new Set(jobs.map(j => j.color))].sort((a, b) => a - b);
  const cIdx = new Map(colors.map((c, i) => [c, i]));
  const K = colors.length + 1; // 0 = empty machine, 1..C = color + 1

  const baseSum = jobs.reduce((s, j) => s + j.procCost, 0);
  // After placing job i (which now occupies one machine with color curC), otherColor in 0..K-1 is the last color on the OTHER machine
  let dp = new Float64Array(K).fill(Infinity);
  dp[0] = 0; // job 0 placed on M0, M1 is empty (0)

  for (let i = 1; i < n; i++) {
    const prevC = cIdx.get(jobs[i - 1].color) + 1;
    const curC = cIdx.get(jobs[i].color) + 1;
    const next = new Float64Array(K).fill(Infinity);
    for (let other = 0; other < K; other++) {
      const cur = dp[other];
      if (cur === Infinity) continue;
      // Put job i on SAME machine as job i - 1 (other machine stays other)
      const samePen = prevC === curC ? 0 : setupCost;
      if (cur + samePen < next[other]) next[other] = cur + samePen;
      // Put job i on OTHER machine (other machine becomes prevC)
      const otherPen = (other === 0 || other === curC) ? 0 : setupCost;
      if (cur + otherPen < next[prevC]) next[prevC] = cur + otherPen;
    }
    dp = next;
  }

  let minSetup = Infinity;
  for (let k = 0; k < K; k++) if (dp[k] < minSetup) minSetup = dp[k];
  return baseSum + minSetup;
}`;

const T2_C0 = `function solve(instance) {
  const { setupCost, jobs } = instance;
  let lastA = null, lastB = null;
  let total = 0;
  for (const j of jobs) {
    const penA = (lastA === null || lastA === j.color) ? 0 : setupCost;
    const penB = (lastB === null || lastB === j.color) ? 0 : setupCost;
    if (penA <= penB) {
      if (lastA === null && lastB !== null) lastA = j.color;
      else if (penA === penB && lastB === null && lastA !== null) {
        lastB = j.color;
        total += j.procCost + penB;
        continue;
      }
      lastA = j.color;
      total += j.procCost + penA;
    } else {
      lastB = j.color;
      total += j.procCost + penB;
    }
  }
  return total;
}`;

function genT2(rng, small = false) {
  const n = small ? (5 + Math.floor(rng() * 3)) : (8 + Math.floor(rng() * 12));
  const setupCost = 4 + Math.floor(rng() * 20);
  const jobs = Array.from({ length: n }, () => ({
    color: 1 + Math.floor(rng() * 4),
    procCost: 2 + Math.floor(rng() * 15),
  }));
  return { setupCost, jobs };
}

function bruteT2(inst) {
  const { setupCost, jobs } = inst;
  const n = jobs.length;
  let best = Infinity;
  for (let mask = 0; mask < (1 << n); mask++) {
    let la = null, lb = null, c = 0;
    for (let i = 0; i < n; i++) {
      c += jobs[i].procCost;
      if ((mask & (1 << i)) === 0) {
        if (la !== null && la !== jobs[i].color) c += setupCost;
        la = jobs[i].color;
      } else {
        if (lb !== null && lb !== jobs[i].color) c += setupCost;
        lb = jobs[i].color;
      }
    }
    if (c < best) best = c;
  }
  return best;
}

// ============================================================================
// TASK 3: adjacent-ingot-fusion
// Fuse n adjacent metal ingots in a row [0..n-1] into 1 ingot (`0` cost if n <= 1).
// Each step fuses two ADJACENT ingots of masses A and B into one ingot of mass A + B,
// costing (A + B) + Math.abs(A - B) * skewPenalty.
// C0 bug: greedily fuses the adjacent pair with minimum immediate step cost!
// ============================================================================
const T3_REF = `function solve(instance) {
  const { skewPenalty, masses } = instance;
  const n = masses.length;
  if (n <= 1) return 0;
  const pref = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) pref[i + 1] = pref[i] + masses[i];
  const rangeSum = (l, r) => pref[r + 1] - pref[l];

  const dp = Array.from({ length: n }, () => new Float64Array(n).fill(0));
  for (let len = 2; len <= n; len++) {
    for (let l = 0; l + len - 1 < n; l++) {
      const r = l + len - 1;
      let best = Infinity;
      for (let k = l; k < r; k++) {
        const sL = rangeSum(l, k);
        const sR = rangeSum(k + 1, r);
        const step = (sL + sR) + Math.abs(sL - sR) * skewPenalty;
        const cand = dp[l][k] + dp[k + 1][r] + step;
        if (cand < best) best = cand;
      }
      dp[l][r] = best;
    }
  }
  return dp[0][n - 1];
}`;

const T3_C0 = `function solve(instance) {
  const { skewPenalty, masses } = instance;
  if (masses.length <= 1) return 0;
  const arr = masses.slice();
  let total = 0;
  while (arr.length > 1) {
    let bestIdx = 0;
    let bestStep = Infinity;
    for (let i = 0; i < arr.length - 1; i++) {
      const s = arr[i] + arr[i + 1] + Math.abs(arr[i] - arr[i + 1]) * skewPenalty;
      if (s < bestStep) {
        bestStep = s;
        bestIdx = i;
      }
    }
    total += bestStep;
    arr.splice(bestIdx, 2, arr[bestIdx] + arr[bestIdx + 1]);
  }
  return total;
}`;

function genT3(rng, small = false) {
  const n = small ? (4 + Math.floor(rng() * 3)) : (6 + Math.floor(rng() * 8));
  const skewPenalty = 1 + Math.floor(rng() * 5);
  const masses = Array.from({ length: n }, () => 1 + Math.floor(rng() * 20));
  return { skewPenalty, masses };
}

function bruteT3(inst) {
  const { skewPenalty, masses } = inst;
  const memo = new Map();
  const rec = arr => {
    if (arr.length <= 1) return 0;
    const key = arr.join(',');
    if (memo.has(key)) return memo.get(key);
    let best = Infinity;
    for (let i = 0; i < arr.length - 1; i++) {
      const step = arr[i] + arr[i + 1] + Math.abs(arr[i] - arr[i + 1]) * skewPenalty;
      const nxt = [...arr.slice(0, i), arr[i] + arr[i + 1], ...arr.slice(i + 2)];
      const cand = step + rec(nxt);
      if (cand < best) best = cand;
    }
    memo.set(key, best);
    return best;
  };
  return rec(masses);
}

// ============================================================================
// TASK 4: ray-depot-batch-dispatch
// Customers sit along a 1D highway ray at non-negative coordinates `pos >= 0` from depot at 0 (`1 <= demand <= truckCap`).
// Partition all customers into truck trips of total demand <= truckCap; a trip serving subset S costs
// `2 * max_{c in S} c.pos + dispatchFee` (`0` total cost if `customers` is empty).
// Note: sorting customers by `pos ASC` and partitioning into contiguous segments is 100% optimal (exchange argument:
// if trip 1 has max pos P1 >= trip 2's max pos P2, moving largest-pos items up to truckCap into trip 1 can only lower P2!).
// C0 bug: sorts by pos ASC and greedily packs full batches from NEAREST (0) outward instead of DP / farthest-inward!
// ============================================================================
const T4_REF = `function solve(instance) {
  const { truckCap, dispatchFee, customers } = instance;
  const n = customers.length;
  if (n === 0) return 0;
  const totalMasks = 1 << n;
  const tripCost = new Float64Array(totalMasks).fill(Infinity);
  for (let m = 1; m < totalMasks; m++) {
    let load = 0;
    let mx = 0;
    for (let i = 0; i < n; i++) {
      if ((m & (1 << i)) !== 0) {
        load += customers[i].demand;
        if (customers[i].pos > mx) mx = customers[i].pos;
      }
    }
    if (load <= truckCap) tripCost[m] = 2 * mx + dispatchFee;
  }
  const dp = new Float64Array(totalMasks).fill(Infinity);
  dp[0] = 0;
  for (let m = 1; m < totalMasks; m++) {
    const lsb = m & -m;
    for (let sub = m; sub > 0; sub = (sub - 1) & m) {
      if ((sub & lsb) === 0 || tripCost[sub] === Infinity) continue;
      const cand = dp[m ^ sub] + tripCost[sub];
      if (cand < dp[m]) dp[m] = cand;
    }
  }
  return dp[totalMasks - 1];
}`;

const T4_C0 = `function solve(instance) {
  const { truckCap, dispatchFee, customers } = instance;
  const n = customers.length;
  if (n === 0) return 0;
  const sorted = [...customers].sort((a, b) => a.pos - b.pos);
  let total = 0;
  let load = 0;
  let maxP = 0;
  for (const c of sorted) {
    if (load + c.demand > truckCap) {
      total += 2 * maxP + dispatchFee;
      load = 0;
      maxP = 0;
    }
    load += c.demand;
    if (c.pos > maxP) maxP = c.pos;
  }
  if (load > 0) total += 2 * maxP + dispatchFee;
  return total;
}`;

function genT4(rng, small = false) {
  const n = small ? (4 + Math.floor(rng() * 3)) : (6 + Math.floor(rng() * 5));
  const truckCap = 6 + Math.floor(rng() * 8);
  const dispatchFee = 3 + Math.floor(rng() * 15);
  const customers = Array.from({ length: n }, () => ({
    pos: 1 + Math.floor(rng() * 35),
    demand: 2 + Math.floor(rng() * (truckCap - 2)),
  }));
  return { truckCap, dispatchFee, customers };
}

function bruteT4(inst) {
  const { truckCap, dispatchFee, customers } = inst;
  const n = customers.length;
  if (n === 0) return 0;
  // Exhaustive subset-partition DP over bitmasks 0..(1<<n)-1!
  const totalMasks = 1 << n;
  const tripCost = new Float64Array(totalMasks).fill(Infinity);
  for (let m = 1; m < totalMasks; m++) {
    let d = 0, mx = 0;
    for (let i = 0; i < n; i++) {
      if ((m & (1 << i)) !== 0) {
        d += customers[i].demand;
        if (customers[i].pos > mx) mx = customers[i].pos;
      }
    }
    if (d <= truckCap) tripCost[m] = 2 * mx + dispatchFee;
  }
  const dp = new Float64Array(totalMasks).fill(Infinity);
  dp[0] = 0;
  for (let m = 1; m < totalMasks; m++) {
    const lsb = m & -m;
    for (let sub = m; sub > 0; sub = (sub - 1) & m) {
      if ((sub & lsb) === 0 || tripCost[sub] === Infinity) continue;
      if (dp[m ^ sub] + tripCost[sub] < dp[m]) dp[m] = dp[m ^ sub] + tripCost[sub];
    }
  }
  return dp[totalMasks - 1];
}

export const TASKS_INDUCTIVE = [
  {
    id: 'capped-voucher-hop-walk',
    c0Category: 'inductive-buggy',
    fnName: 'solve',
    hiddenSeed: 701001,
    spec: [
      'Implement `function solve(instance)` returning the minimum directed walk cost from `src` to `dst` using at most `maxHops` edges and at most `1` capped zero-cost edge voucher (or `-1` if unreachable within `maxHops`):',
      '- `instance`: `{ n, src, dst, maxHops, voucherCap, edges }` (`1 <= n <= 16`, `0 <= src, dst < n`, `0 <= maxHops <= 16`, `voucherCap >= 0`, directed `edges` `[u, v, weight]` with `weight >= 0`).',
      '- Rules:',
      '  1. If `src === dst`, `0` edges are needed and minimum cost is `0` (even if `maxHops === 0`).',
      '  2. Along a directed walk of `1 <= k <= maxHops` edges from `src` to `dst`, you may designate **at most one** traversed edge with `weight <= voucherCap` to have effective cost `0`; all other traversed edges cost their `weight`.',
    ].join('\n'),
    c0Code: T1_C0,
    referenceCode: T1_REF,
    boundaryCases: [
      { n: 1, src: 0, dst: 0, maxHops: 0, voucherCap: 10, edges: [] },
      { n: 1, src: 0, dst: 0, maxHops: 2, voucherCap: 5, edges: [[0, 0, 4]] },
    ],
    genRandom: genT1,
    genTinyForBrute: rng => genT1(rng, true),
    bruteForceSmall: bruteT1,
    checkMRViolation: (fn, rng) => {
      for (let i = 0; i < 80; i++) {
        const x = genT1(rng, true);
        const y = fn(x);
        const relaxed = { ...x, edges: [...x.edges, [0, Math.min(x.n - 1, 2), 1 + (i % 10)]] };
        const yr = fn(relaxed);
        if (y !== -1 && (yr === -1 || yr > y)) return true;
        if (fn({ ...x, edges: [...x.edges].reverse() }) !== y) return true;
      }
      return false;
    },
  },
  {
    id: 'dual-line-color-setup',
    c0Category: 'inductive-buggy',
    fnName: 'solve',
    hiddenSeed: 701002,
    spec: [
      'Implement `function solve(instance)` returning the minimum total processing plus color-changeover setup cost to dispatch an ordered sequence of `n` jobs across **2 identical parallel assembly lines**:',
      '- `instance`: `{ setupCost, jobs }` (`setupCost >= 0`, `jobs`: array of `0 <= n <= 20` objects `{ color, procCost }` with integers `color >= 1, procCost >= 0`).',
      '- Rules:',
      '  1. Jobs must be assigned in index order `0, 1, ..., n - 1`: each job `i` goes to either Line A or Line B, paying `jobs[i].procCost`.',
      '  2. The very first job assigned to each line incurs `0` setup cost. Any subsequent job assigned to a line incurs `+setupCost` iff its `color` differs from the most recent job previously assigned to **that same line**.',
      '  3. If `jobs` is empty, return `0`.',
    ].join('\n'),
    c0Code: T2_C0,
    referenceCode: T2_REF,
    boundaryCases: [
      { setupCost: 10, jobs: [] },
      { setupCost: 10, jobs: [{ color: 2, procCost: 7 }] },
    ],
    genRandom: genT2,
    genTinyForBrute: rng => genT2(rng, true),
    bruteForceSmall: bruteT2,
    checkMRViolation: (fn, rng) => {
      for (let i = 0; i < 80; i++) {
        const x = genT2(rng, true);
        const y = fn(x);
        // MR1: reversing the chronological job sequence preserves optimal 2-line partitioning cost identically!
        if (fn({ ...x, jobs: [...x.jobs].reverse() }) !== y) return true;
      }
      return false;
    },
  },
  {
    id: 'adjacent-ingot-fusion',
    c0Category: 'inductive-buggy',
    fnName: 'solve',
    hiddenSeed: 701003,
    spec: [
      'Implement `function solve(instance)` returning the minimum total energy required to fuse a row of `n` adjacent metal ingots into a single ingot (`0` if `n <= 1`):',
      '- `instance`: `{ skewPenalty, masses }` (`skewPenalty >= 0`, `masses`: array of `0 <= n <= 16` positive integers `masses[i] > 0`).',
      '- Rules:',
      '  1. In each step, pick two **currently adjacent** ingots in the row with masses `A` and `B`, and replace them in-place with one fused ingot of mass `A + B`.',
      '  2. That fusion step costs `(A + B) + Math.abs(A - B) * skewPenalty`. Repeat `n - 1` times until 1 ingot remains, minimizing total energy.',
    ].join('\n'),
    c0Code: T3_C0,
    referenceCode: T3_REF,
    boundaryCases: [
      { skewPenalty: 3, masses: [] },
      { skewPenalty: 3, masses: [12] },
    ],
    genRandom: genT3,
    genTinyForBrute: rng => genT3(rng, true),
    bruteForceSmall: bruteT3,
    checkMRViolation: (fn, rng) => {
      for (let i = 0; i < 80; i++) {
        const x = genT3(rng, true);
        const y = fn(x);
        // MR1: reversing masses row preserves minimum fusion cost!
        if (fn({ ...x, masses: [...x.masses].reverse() }) !== y) return true;
        // MR3: decreasing one ingot's mass? Care: decreasing mass A could increase |A - B|*skewPenalty!
        // Instead check MR3 on lowering skewPenalty: lowering skewPenalty >= 0 can NEVER increase optimal cost!
        if (x.skewPenalty > 0 && fn({ ...x, skewPenalty: x.skewPenalty - 1 }) > y) return true;
      }
      return false;
    },
  },
  {
    id: 'ray-depot-batch-dispatch',
    c0Category: 'inductive-buggy',
    fnName: 'solve',
    hiddenSeed: 701004,
    spec: [
      'Implement `function solve(instance)` returning the minimum total round-trip truck distance plus dispatch fees to serve all customers along a 1D highway ray starting at depot `0`:',
      '- `instance`: `{ truckCap, dispatchFee, customers }` (`truckCap >= 1`, `dispatchFee >= 0`, `customers`: array of `0 <= n <= 11` objects `{ pos, demand }` with integers `pos >= 0` and `1 <= demand <= truckCap`).',
      '- Rules:',
      '  1. Partition all `n` customers into any number of truck trips where each trip\'s sum of `demand` is `<= truckCap` (`0` trips and `0` cost if `customers` is empty).',
      '  2. A non-empty trip serving customer subset $S$ drives from depot `0` out to `max_{c in S} c.pos` and back to `0`, costing `2 * max_{c in S} c.pos + dispatchFee`.',
    ].join('\n'),
    c0Code: T4_C0,
    referenceCode: T4_REF,
    boundaryCases: [
      { truckCap: 10, dispatchFee: 5, customers: [] },
      { truckCap: 10, dispatchFee: 5, customers: [{ pos: 7, demand: 4 }] },
    ],
    genRandom: genT4,
    genTinyForBrute: rng => genT4(rng, true),
    bruteForceSmall: bruteT4,
    checkMRViolation: (fn, rng) => {
      for (let i = 0; i < 80; i++) {
        const x = genT4(rng, true);
        const y = fn(x);
        // MR3: lowering a customer's demand by 1 or increasing truckCap by +1 can NEVER increase optimal dispatch cost!
        if (fn({ ...x, truckCap: x.truckCap + 1 }) > y) return true;
        const idx = i % x.customers.length;
        if (x.customers[idx].demand > 1) {
          const lighter = {
            ...x,
            customers: x.customers.map((c, k) => (k === idx ? { ...c, demand: c.demand - 1 } : c)),
          };
          if (fn(lighter) > y) return true;
        }
      }
      return false;
    },
  },
];
