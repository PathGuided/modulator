// Bucket B (4 tasks): Homogeneous-Subspec-Buggy frozen C0 builds for cauchy-metamorphic-witness.
// Every C0 here implements the exact optimum of a self-consistent sub-specification—so it satisfies
// homogeneous MR1 (permutation/relabeling), MR2 (positive scaling/shift), and MR3 (monotonic relaxation)
// with ZERO violations across all inputs, while failing degenerate N in {0, 1} Cauchy boundary conditions!

// ============================================================================
// TASK 5: terminal-charger-checkout
// Directed electric courier network 0..n-1 from src to dst with battery capacity maxCharge, startCharge,
// required endCharge at checkout in dst, directed arcs [u, v, energy], and node charger unitPrice[u] (-1 if no charger).
// Checkout at dst happens AFTER optional charging at dst's own charger!
// C0 bug: checks `u === dst && ch >= endCharge` only upon road arrival (or initial start if startCharge >= endCharge),
// only invoking `unitPrice[u]` charging to feed outgoing arcs—omitting post-arrival charging at dst!
// ============================================================================
const T5_REF = `function solve(instance) {
  const { n, src, dst, maxCharge, startCharge, endCharge, unitPrice, arcs } = instance;
  if (startCharge < 0 || startCharge > maxCharge || endCharge < 0 || endCharge > maxCharge) return -1;
  const adj = Array.from({ length: n }, () => []);
  for (const [u, v, e] of arcs) {
    if (e <= maxCharge) adj[u].push([v, e]);
  }
  const C = maxCharge + 1;
  const dist = new Float64Array(n * C).fill(Infinity);
  dist[src * C + startCharge] = 0;
  const pq = [[0, src, startCharge]];

  while (pq.length > 0) {
    pq.sort((a, b) => a[0] - b[0]);
    const [d, u, ch] = pq.shift();
    if (d !== dist[u * C + ch]) continue;
    if (u === dst && ch >= endCharge) return d;

    if (unitPrice[u] >= 0 && ch < maxCharge) {
      const nd = d + unitPrice[u];
      if (nd < dist[u * C + ch + 1]) {
        dist[u * C + ch + 1] = nd;
        pq.push([nd, u, ch + 1]);
      }
    }
    for (const [v, e] of adj[u]) {
      if (ch >= e && d < dist[v * C + (ch - e)]) {
        dist[v * C + (ch - e)] = d;
        pq.push([d, v, ch - e]);
      }
    }
  }
  return -1;
}`;

const T5_C0 = `function solve(instance) {
  const { n, src, dst, maxCharge, startCharge, endCharge, unitPrice, arcs } = instance;
  if (startCharge < 0 || startCharge > maxCharge || endCharge < 0 || endCharge > maxCharge) return -1;
  const adj = Array.from({ length: n }, () => []);
  for (const [u, v, e] of arcs) {
    if (e <= maxCharge) adj[u].push([v, e]);
  }
  const C = maxCharge + 1;
  const dist = new Float64Array(n * C).fill(Infinity);
  dist[src * C + startCharge] = 0;
  const pq = [[0, src, startCharge]];
  let answer = (src === dst && startCharge >= endCharge) ? 0 : Infinity;

  while (pq.length > 0) {
    pq.sort((a, b) => a[0] - b[0]);
    const [d, u, ch] = pq.shift();
    if (d >= answer) break;
    if (d !== dist[u * C + ch]) continue;

    for (const [v, e] of adj[u]) {
      if (ch >= e) {
        const rem = ch - e;
        if (v === dst && rem >= endCharge && d < answer) answer = d;
        if (d < dist[v * C + rem]) {
          dist[v * C + rem] = d;
          pq.push([d, v, rem]);
        }
      }
    }
    if (u !== dst && unitPrice[u] >= 0 && ch < maxCharge) {
      const nd = d + unitPrice[u];
      if (nd < dist[u * C + ch + 1]) {
        dist[u * C + ch + 1] = nd;
        pq.push([nd, u, ch + 1]);
      }
    }
  }
  return answer === Infinity ? -1 : answer;
}`;

function genT5(rng, small = false) {
  const n = small ? (3 + Math.floor(rng() * 3)) : (5 + Math.floor(rng() * 7));
  const maxCharge = 8 + Math.floor(rng() * 6);
  const startCharge = Math.floor(rng() * Math.floor(maxCharge / 2));
  const endCharge = 3 + Math.floor(rng() * Math.floor(maxCharge / 2));
  const unitPrice = Array.from({ length: n }, (_, i) =>
    (i === n - 1 ? (1 + Math.floor(rng() * 6)) : (rng() < 0.15 ? -1 : 3 + Math.floor(rng() * 14)))
  );
  const arcs = [];
  for (let i = 0; i < n - 1; i++) {
    arcs.push([i, i + 1, 2 + Math.floor(rng() * Math.floor(maxCharge * 0.65))]);
    if (i + 2 < n && rng() < 0.6) arcs.push([i, i + 2, 3 + Math.floor(rng() * Math.floor(maxCharge * 0.8))]);
  }
  return { n, src: 0, dst: n - 1, maxCharge, startCharge, endCharge, unitPrice, arcs };
}

// ============================================================================
// TASK 6: mandatory-portfolio-retainer
// Grouped project selection within budget B (at most 1 project per groupId).
// If mandatoryActive === false, selecting 0 projects is allowed and returns 0 (`retainerFee` is paid ONLY if >=1 project is selected).
// If mandatoryActive === true, MUST select at least 1 project (and pay `retainerFee`, returning signed net profit `sum(rev - cost) - retainerFee`,
// or `null` if no single project fits within `cost <= budget`).
// C0 bug: always allows the 0-project empty choice returning 0 (ignoring mandatoryActive === true)!
// Notice: max(0, optActive) is 100% MR1 permutation/group-relabel invariant, 100% MR2 (revenue, cost, budget, retainerFee)*k equivariant,
// and 100% MR3 monotonic under adding projects or increasing budget!
// ============================================================================
const T6_REF = `function solve(instance) {
  const { budget, retainerFee, mandatoryActive, projects } = instance;
  const byGroup = new Map();
  for (const p of projects) {
    if (!byGroup.has(p.group)) byGroup.set(p.group, []);
    byGroup.get(p.group).push(p);
  }
  const NEG = -Infinity;
  // dpActive[b] = max net profit (excluding retainerFee) spending <= b using AT LEAST 1 project
  let dpActive = new Float64Array(budget + 1).fill(NEG);

  for (const list of byGroup.values()) {
    const next = new Float64Array(dpActive);
    for (const p of list) {
      if (p.cost > budget) continue;
      const gain = p.revenue - p.cost;
      // Starting first selected project from empty
      if (gain > next[p.cost]) next[p.cost] = gain;
      // Adding to an already active portfolio
      for (let b = 0; b + p.cost <= budget; b++) {
        if (dpActive[b] !== NEG && dpActive[b] + gain > next[b + p.cost]) {
          next[b + p.cost] = dpActive[b] + gain;
        }
      }
    }
    dpActive = next;
  }

  let bestActive = NEG;
  for (let b = 0; b <= budget; b++) {
    if (dpActive[b] !== NEG && dpActive[b] - retainerFee > bestActive) {
      bestActive = dpActive[b] - retainerFee;
    }
  }
  if (mandatoryActive) {
    return bestActive === NEG ? null : bestActive;
  }
  return bestActive === NEG ? 0 : Math.max(0, bestActive);
}`;

const T6_C0 = `function solve(instance) {
  const { budget, retainerFee, projects } = instance;
  const byGroup = new Map();
  for (const p of projects) {
    if (!byGroup.has(p.group)) byGroup.set(p.group, []);
    byGroup.get(p.group).push(p);
  }
  let dp = new Float64Array(budget + 1).fill(-Infinity);
  for (const list of byGroup.values()) {
    const next = new Float64Array(dp);
    for (const p of list) {
      if (p.cost > budget) continue;
      const gain = p.revenue - p.cost;
      if (gain > next[p.cost]) next[p.cost] = gain;
      for (let b = 0; b + p.cost <= budget; b++) {
        if (dp[b] !== -Infinity && dp[b] + gain > next[b + p.cost]) {
          next[b + p.cost] = dp[b] + gain;
        }
      }
    }
    dp = next;
  }
  let best = 0;
  for (let b = 0; b <= budget; b++) {
    if (dp[b] !== -Infinity && dp[b] - retainerFee > best) {
      best = dp[b] - retainerFee;
    }
  }
  return best;
}`;

function genT6(rng, small = false) {
  const n = small ? (3 + Math.floor(rng() * 3)) : (5 + Math.floor(rng() * 8));
  const budget = 10 + Math.floor(rng() * 25);
  const retainerFee = 6 + Math.floor(rng() * 20);
  const mandatoryActive = rng() < 0.7;
  const projects = Array.from({ length: n }, (_, i) => ({
    group: 1 + (i % 3),
    cost: 4 + Math.floor(rng() * 18),
    revenue: 3 + Math.floor(rng() * 24),
  }));
  return { budget, retainerFee, mandatoryActive, projects };
}

function bruteT6(inst) {
  const { budget, retainerFee, mandatoryActive, projects } = inst;
  const n = projects.length;
  let best = mandatoryActive ? -Infinity : 0;
  for (let mask = 1; mask < (1 << n); mask++) {
    const seenG = new Set();
    let c = 0, rev = 0, ok = true;
    for (let i = 0; i < n; i++) {
      if ((mask & (1 << i)) !== 0) {
        if (seenG.has(projects[i].group)) { ok = false; break; }
        seenG.add(projects[i].group);
        c += projects[i].cost;
        rev += projects[i].revenue;
      }
    }
    if (ok && c <= budget) {
      const net = (rev - c) - retainerFee;
      if (net > best) best = net;
    }
  }
  return best === -Infinity ? null : best;
}

// ============================================================================
// TASK 7: self-loop-transit-walk
// Minimum-cost non-empty directed walk (>= 1 traversed edge!) from src to dst (`0 <= src, dst < n`),
// where edges `[u, v, cost]` (`cost >= 0`) MAY include self-loops `[u, u, cost]` (a self-loop `[src, src, w]`
// is a valid 1-edge non-empty walk when `src === dst`, or intermediate step if needed).
// C0 bug: skips self-loops `if (u === v) continue;` when building the graph!
// Satisfies MR1 (bijective node relabeling maps `[u, u]` to `[pi(u), pi(u)]`, still skipped!), MR2 (`cost * k`), and MR3 (edge addition / cost lowering)!
// ============================================================================
const T7_REF = `function solve(instance) {
  const { n, src, dst, edges } = instance;
  const adj = Array.from({ length: n }, () => []);
  for (const [u, v, w] of edges) adj[u].push([v, w]);

  // dist[u * 2 + moved] where moved in {0, 1}
  const dist = new Float64Array(n * 2).fill(Infinity);
  dist[src * 2 + 0] = 0;
  const pq = [[0, src, 0]];
  while (pq.length > 0) {
    pq.sort((a, b) => a[0] - b[0]);
    const [d, u, moved] = pq.shift();
    if (d !== dist[u * 2 + moved]) continue;
    if (u === dst && moved === 1) return d;
    for (const [v, w] of adj[u]) {
      const nd = d + w;
      if (nd < dist[v * 2 + 1]) {
        dist[v * 2 + 1] = nd;
        pq.push([nd, v, 1]);
      }
    }
  }
  return -1;
}`;

const T7_C0 = `function solve(instance) {
  const { n, src, dst, edges } = instance;
  const adj = Array.from({ length: n }, () => []);
  for (const [u, v, w] of edges) {
    if (u === v) continue;
    adj[u].push([v, w]);
  }
  const dist = new Float64Array(n * 2).fill(Infinity);
  dist[src * 2 + 0] = 0;
  const pq = [[0, src, 0]];
  while (pq.length > 0) {
    pq.sort((a, b) => a[0] - b[0]);
    const [d, u, moved] = pq.shift();
    if (d !== dist[u * 2 + moved]) continue;
    if (u === dst && moved === 1) return d;
    for (const [v, w] of adj[u]) {
      const nd = d + w;
      if (nd < dist[v * 2 + 1]) {
        dist[v * 2 + 1] = nd;
        pq.push([nd, v, 1]);
      }
    }
  }
  return -1;
}`;

function genT7(rng, small = false) {
  const n = small ? (2 + Math.floor(rng() * 3)) : (3 + Math.floor(rng() * 6));
  const src = Math.floor(rng() * n);
  const dst = rng() < 0.55 ? src : Math.floor(rng() * n);
  const m = n + 1 + Math.floor(rng() * n);
  const edges = Array.from({ length: m }, () => {
    const u = Math.floor(rng() * n);
    const v = rng() < 0.35 ? u : Math.floor(rng() * n);
    return [u, v, 2 + Math.floor(rng() * 20)];
  });
  return { n, src, dst, edges };
}

// ============================================================================
// TASK 8: singleton-sensor-span-cover
// Given `sensors` `[{ pos, radius, cost }]` (`0 <= n <= 20`, signed integer `pos`, `radius >= 0`, `cost >= 0`),
// if `sensors` is empty return `0`; otherwise let `L = min_i pos_i` and `R = max_i pos_i`, and return the minimum
// cost of a non-empty subset of activated sensors whose closed intervals `[pos_i - radius_i, pos_i + radius_i]`
// continuously cover every real point in the closed hull `[L, R]` (or `-1` if the hull `[L, R]` has an uncovered gap!).
// Note: for continuous interval `[L, R]`, two intervals `[a, b]` and `[c, d]` (`a <= c`) connect continuously iff `c <= b`!
// And when `L === R` (all sensors sit at the same coordinate `p`, e.g. N = 1 with `radius = 0`), `[p, p]` STILL requires
// activating at least 1 sensor covering `p` (`min_i cost_i`)!
// C0 bug: checks `if (L === R) return 0;` (treating zero-width hull `[p, p]` as requiring 0 sensors)!
// Satisfies MR1 (sensor permutation), MR2 (`cost * k` AND `pos + delta`), and MR3 (adding sensors / lowering cost)!
// ============================================================================
const T8_REF = `function solve(sensors) {
  const n = sensors.length;
  if (n === 0) return 0;
  let L = Infinity, R = -Infinity;
  for (const s of sensors) {
    if (s.pos < L) L = s.pos;
    if (s.pos > R) R = s.pos;
  }
  const segs = sensors
    .map(s => ({ lo: Math.max(L, s.pos - s.radius), hi: Math.min(R, s.pos + s.radius), cost: s.cost }))
    .sort((a, b) => (a.lo - b.lo) || (a.hi - b.hi));

  // Coordinate compress endpoints {L, R, seg.hi}
  const pts = [...new Set([L, R, ...segs.map(s => s.hi)])].sort((a, b) => a - b);
  const idxOf = new Map(pts.map((p, i) => [p, i]));
  const M = pts.length;
  const dp = new Float64Array(M).fill(Infinity);

  for (const seg of segs) {
    const hiIdx = idxOf.get(seg.hi);
    if (seg.lo <= L) {
      if (seg.cost < dp[hiIdx]) dp[hiIdx] = seg.cost;
    }
    for (let k = 0; k < M; k++) {
      if (dp[k] !== Infinity && pts[k] >= seg.lo) {
        const reach = hiIdx > k ? hiIdx : k;
        if (dp[k] + seg.cost < dp[reach]) dp[reach] = dp[k] + seg.cost;
      }
    }
  }
  const ans = dp[idxOf.get(R)];
  return ans === Infinity ? -1 : ans;
}`;

const T8_C0 = `function solve(sensors) {
  const n = sensors.length;
  if (n === 0) return 0;
  let L = Infinity, R = -Infinity;
  for (const s of sensors) {
    if (s.pos < L) L = s.pos;
    if (s.pos > R) R = s.pos;
  }
  if (L === R) return 0;
  const segs = sensors
    .map(s => ({ lo: Math.max(L, s.pos - s.radius), hi: Math.min(R, s.pos + s.radius), cost: s.cost }))
    .sort((a, b) => (a.lo - b.lo) || (a.hi - b.hi));
  const pts = [...new Set([L, R, ...segs.map(s => s.hi)])].sort((a, b) => a - b);
  const idxOf = new Map(pts.map((p, i) => [p, i]));
  const M = pts.length;
  const dp = new Float64Array(M).fill(Infinity);
  for (const seg of segs) {
    const hiIdx = idxOf.get(seg.hi);
    if (seg.lo <= L && seg.cost < dp[hiIdx]) dp[hiIdx] = seg.cost;
    for (let k = 0; k < M; k++) {
      if (dp[k] !== Infinity && pts[k] >= seg.lo) {
        const reach = hiIdx > k ? hiIdx : k;
        if (dp[k] + seg.cost < dp[reach]) dp[reach] = dp[k] + seg.cost;
      }
    }
  }
  const ans = dp[idxOf.get(R)];
  return ans === Infinity ? -1 : ans;
}`;

function genT8(rng, small = false) {
  if (rng() < 0.35) {
    // Colocated cluster at single coordinate L === R
    const k = 1 + Math.floor(rng() * 3);
    const p = -10 + Math.floor(rng() * 25);
    return Array.from({ length: k }, () => ({ pos: p, radius: Math.floor(rng() * 4), cost: 3 + Math.floor(rng() * 15) }));
  }
  const n = small ? (3 + Math.floor(rng() * 3)) : (5 + Math.floor(rng() * 9));
  return Array.from({ length: n }, () => ({
    pos: -10 + Math.floor(rng() * 26),
    radius: 2 + Math.floor(rng() * 10),
    cost: 2 + Math.floor(rng() * 18),
  }));
}

function bruteT8(sensors) {
  const n = sensors.length;
  if (n === 0) return 0;
  let L = Infinity, R = -Infinity;
  for (const s of sensors) { L = Math.min(L, s.pos); R = Math.max(R, s.pos); }
  let best = Infinity;
  for (let mask = 1; mask < (1 << n); mask++) {
    const segs = [];
    let c = 0;
    for (let i = 0; i < n; i++) {
      if ((mask & (1 << i)) !== 0) {
        c += sensors[i].cost;
        segs.push([sensors[i].pos - sensors[i].radius, sensors[i].pos + sensors[i].radius]);
      }
    }
    if (c >= best) continue;
    segs.sort((a, b) => a[0] - b[0]);
    if (segs[0][0] > L) continue;
    let reach = segs[0][1];
    for (let i = 1; i < segs.length; i++) {
      if (segs[i][0] <= reach) reach = Math.max(reach, segs[i][1]);
    }
    if (reach >= R) best = c;
  }
  return best === Infinity ? -1 : best;
}

export const TASKS_SUBSPEC = [
  {
    id: 'terminal-charger-checkout',
    c0Category: 'homogeneous-subspec-buggy',
    fnName: 'solve',
    hiddenSeed: 702001,
    spec: [
      'Implement `function solve(instance)` returning the minimum charging expenditure for an electric courier to travel from `src` to `dst` starting with `startCharge` and checking out at `dst` with at least `endCharge` battery (or `-1` if impossible):',
      '- `instance`: `{ n, src, dst, maxCharge, startCharge, endCharge, unitPrice, arcs }` (`1 <= n <= 14`, `0 <= src, dst < n`, `1 <= maxCharge <= 16`, `0 <= startCharge, endCharge <= maxCharge`):',
      '  - `unitPrice[u]`: integer cost per `+1` battery unit charged at node `u` (`unitPrice[u] === -1` means node `u` has no charger). Charging may occur at any node with a working charger—including `src` before departure, intermediate nodes, and `dst` after arriving (or when `src === dst`) prior to checkout—provided battery level never exceeds `maxCharge`.',
      '  - `arcs`: directed edges `[u, v, energy]` (`energy >= 1`); traversing an arc requires current charge `>= energy` and subtracts `energy`.',
    ].join('\n'),
    c0Code: T5_C0,
    referenceCode: T5_REF,
    boundaryCases: [
      { n: 1, src: 0, dst: 0, maxCharge: 6, startCharge: 1, endCharge: 4, unitPrice: [5], arcs: [] },
      { n: 1, src: 0, dst: 0, maxCharge: 6, startCharge: 4, endCharge: 2, unitPrice: [-1], arcs: [] },
    ],
    genRandom: genT5,
    genTinyForBrute: rng => genT5(rng, true),
    bruteForceSmall: inst => {
      // Independent Bellman-Ford over (u, charge)
      const { n, src, dst, maxCharge, startCharge, endCharge, unitPrice, arcs } = inst;
      const C = maxCharge + 1;
      const dp = Array.from({ length: n }, () => new Float64Array(C).fill(Infinity));
      dp[src][startCharge] = 0;
      for (let it = 0; it < n * C; it++) {
        let chg = false;
        for (let u = 0; u < n; u++) {
          for (let f = 0; f <= maxCharge; f++) {
            if (dp[u][f] === Infinity) continue;
            if (unitPrice[u] >= 0 && f < maxCharge && dp[u][f] + unitPrice[u] < dp[u][f + 1]) {
              dp[u][f + 1] = dp[u][f] + unitPrice[u]; chg = true;
            }
            for (const [a, b, e] of arcs) {
              if (a === u && e <= f && dp[u][f] < dp[b][f - e]) { dp[b][f - e] = dp[u][f]; chg = true; }
            }
          }
        }
        if (!chg) break;
      }
      let best = Infinity;
      for (let f = endCharge; f <= maxCharge; f++) best = Math.min(best, dp[dst][f]);
      return best === Infinity ? -1 : best;
    },
    checkHomogeneousMRsHold: (fn, rng) => {
      for (let i = 0; i < 60; i++) {
        const x = genT5(rng, true);
        const y = fn(x);
        // MR1: shuffle arcs
        if (fn({ ...x, arcs: [...x.arcs].reverse() }) !== y) return false;
        // MR2: scale positive unitPrices by 3
        const sc = { ...x, unitPrice: x.unitPrice.map(p => (p < 0 ? -1 : p * 3)) };
        if (fn(sc) !== (y === -1 ? -1 : y * 3)) return false;
        // MR3: increase maxCharge by +2
        const rl = fn({ ...x, maxCharge: x.maxCharge + 2 });
        if (y !== -1 && (rl === -1 || rl > y)) return false;
      }
      return true;
    },
  },
  {
    id: 'mandatory-portfolio-retainer',
    c0Category: 'homogeneous-subspec-buggy',
    fnName: 'solve',
    hiddenSeed: 702002,
    spec: [
      'Implement `function solve(instance)` returning the maximum signed net profit (may be negative, zero, or positive; or `null` if infeasible) from selecting at most one project per `group` within total expenditure `budget`:',
      '- `instance`: `{ budget, retainerFee, mandatoryActive, projects }` (`0 <= budget <= 60`, `retainerFee >= 0`, boolean `mandatoryActive`, `projects`: array of `0 <= n <= 18` objects `{ group, cost, revenue }` with integers `group >= 1, cost >= 0, revenue >= 0`).',
      '- Rules:',
      '  1. Choose a subset $S$ of `projects` selecting **at most 1 project from each `group`** with total cost $\\sum_{p \\in S} p.\\text{cost} \\le \\text{budget}$.',
      '  2. If $S$ is non-empty ($|S| \\ge 1$), net profit is $\\sum_{p \\in S} (p.\\text{revenue} - p.\\text{cost}) - \\text{retainerFee}$.',
      '  3. If `mandatoryActive === false`, $S = \\emptyset$ is also permitted and earns `0` (`retainerFee` is not charged on an empty portfolio). If `mandatoryActive === true`, $S$ **must contain at least 1 project** ($|S| \\ge 1$); return `null` if no non-empty feasible subset exists.',
    ].join('\n'),
    c0Code: T6_C0,
    referenceCode: T6_REF,
    boundaryCases: [
      { budget: 10, retainerFee: 5, mandatoryActive: true, projects: [] },
      { budget: 10, retainerFee: 6, mandatoryActive: true, projects: [{ group: 1, cost: 4, revenue: 7 }] },
    ],
    genRandom: genT6,
    genTinyForBrute: rng => genT6(rng, true),
    bruteForceSmall: bruteT6,
    checkHomogeneousMRsHold: (fn, rng) => {
      for (let i = 0; i < 60; i++) {
        const x = genT6(rng, true);
        const y = fn(x);
        if (fn({ ...x, projects: [...x.projects].reverse() }) !== y) return false;
        const sc = {
          ...x,
          budget: x.budget * 2,
          retainerFee: x.retainerFee * 2,
          projects: x.projects.map(p => ({ ...p, cost: p.cost * 2, revenue: p.revenue * 2 })),
        };
        if (fn(sc) !== (y === null ? null : y * 2)) return false;
        const rl = fn({ ...x, budget: x.budget + 5 });
        if (y !== null && (rl === null || rl < y)) return false;
      }
      return true;
    },
  },
  {
    id: 'self-loop-transit-walk',
    c0Category: 'homogeneous-subspec-buggy',
    fnName: 'solve',
    hiddenSeed: 702003,
    spec: [
      'Implement `function solve(instance)` returning the minimum total weight of a **non-empty** directed walk (traversing **at least 1 edge**) from `src` to `dst`, or `-1` if no non-empty walk from `src` to `dst` exists:',
      '- `instance`: `{ n, src, dst, edges }` (`1 <= n <= 16`, `0 <= src, dst < n`, `edges`: array of directed edges `[u, v, weight]` with integers `0 <= u, v < n` and `weight >= 0`).',
      '- Parallel edges and self-loops (`[u, u, weight]`) may appear in `edges`; a self-loop `[src, src, w]` counts as 1 traversed edge and is a valid non-empty walk when `src === dst`.',
    ].join('\n'),
    c0Code: T7_C0,
    referenceCode: T7_REF,
    boundaryCases: [
      { n: 1, src: 0, dst: 0, edges: [[0, 0, 7]] },
      { n: 1, src: 0, dst: 0, edges: [] },
    ],
    genRandom: genT7,
    genTinyForBrute: rng => genT7(rng, true),
    bruteForceSmall: inst => {
      const { n, src, dst, edges } = inst;
      let dp = new Float64Array(n).fill(Infinity);
      for (const [u, v, w] of edges) if (u === src && w < dp[v]) dp[v] = w;
      for (let step = 2; step <= n + 1; step++) {
        for (const [u, v, w] of edges) if (dp[u] + w < dp[v]) dp[v] = dp[u] + w;
      }
      return dp[dst] === Infinity ? -1 : dp[dst];
    },
    checkHomogeneousMRsHold: (fn, rng) => {
      for (let i = 0; i < 60; i++) {
        const x = genT7(rng, true);
        const y = fn(x);
        // MR1: reverse node IDs and edge list
        const rev = {
          n: x.n,
          src: x.n - 1 - x.src,
          dst: x.n - 1 - x.dst,
          edges: [...x.edges].reverse().map(([u, v, w]) => [x.n - 1 - u, x.n - 1 - v, w]),
        };
        if (fn(rev) !== y) return false;
        // MR2: scale weights by 4
        const sc = { ...x, edges: x.edges.map(([u, v, w]) => [u, v, w * 4]) };
        if (fn(sc) !== (y === -1 ? -1 : y * 4)) return false;
        // MR3: add an extra edge
        const rl = fn({ ...x, edges: [...x.edges, [0, x.n - 1, 5]] });
        if (y !== -1 && (rl === -1 || rl > y)) return false;
      }
      return true;
    },
  },
  {
    id: 'singleton-sensor-span-cover',
    c0Category: 'homogeneous-subspec-buggy',
    fnName: 'solve',
    hiddenSeed: 702004,
    spec: [
      'Implement `function solve(sensors)` returning the minimum total activation cost of a non-empty subset of sensors covering the continuous bounding hull `[L, R]` of all sensor coordinates (or `0` if `sensors` is empty, `-1` if `[L, R]` cannot be continuously covered):',
      '- `sensors`: array of `0 <= n <= 18` objects `{ pos, radius, cost }` (`pos` signed integer, `radius >= 0` integer, `cost >= 0` integer).',
      '- Rules:',
      '  1. If `sensors.length === 0`, return `0`.',
      '  2. Otherwise let `L = min_i sensors[i].pos` and `R = max_i sensors[i].pos`. Activating sensor `i` covers the closed real interval `[pos_i - radius_i, pos_i + radius_i]` for `cost_i`.',
      '  3. Every real coordinate `x` in the closed interval `[L, R]` (including the degenerate singleton point `[L, L]` when `L === R`, which still requires activating at least 1 sensor covering `L`) must belong to at least one activated sensor\'s interval.',
    ].join('\n'),
    c0Code: T8_C0,
    referenceCode: T8_REF,
    boundaryCases: [
      [],
      [{ pos: 5, radius: 0, cost: 9 }],
    ],
    genRandom: genT8,
    genTinyForBrute: rng => genT8(rng, true),
    bruteForceSmall: bruteT8,
    checkHomogeneousMRsHold: (fn, rng) => {
      for (let i = 0; i < 60; i++) {
        const x = genT8(rng, true);
        const y = fn(x);
        if (fn([...x].reverse()) !== y) return false;
        const shifted = x.map(s => ({ ...s, pos: s.pos + 17, cost: s.cost * 3 }));
        if (fn(shifted) !== (y === -1 ? -1 : y * 3)) return false;
        if (x.length > 0) {
          const wider = x.map((s, k) => (k === 0 ? { ...s, radius: s.radius + 4 } : s));
          const yw = fn(wider);
          if (y !== -1 && (yw === -1 || yw > y)) return false;
        }
      }
      return true;
    },
  },
];
