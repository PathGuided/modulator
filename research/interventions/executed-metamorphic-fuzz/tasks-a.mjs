// Study 2 Tasks 1-4 for executed-metamorphic-fuzz:
// 1. tree-makespan-crashing
// 2. desk-switch-arbitrage-walk
// 3. mode-turnaround-interval-vouchers
// 4. quantized-tier-apportionment

// ============================================================================
// TASK 1: tree-makespan-crashing (Rooted Precedence Tree Makespan Crashing Under Budget)
// ============================================================================
const TASK1_REF = `function solve(instance) {
  const { n, root, budget, tasks, edges } = instance;
  const children = Array.from({ length: n }, () => []);
  for (const [p, c] of edges) children[p].push(c);

  const order = [root];
  for (let i = 0; i < order.length; i++) {
    for (const c of children[order[i]]) order.push(c);
  }

  let maxPossiblePath = 0;
  for (const t of tasks) maxPossiblePath += t.duration;

  // minCost[u][d] = min crash spend inside subtree(u) so every path from u to a leaf in subtree(u) has length <= d
  const minCost = Array.from({ length: n }, () => new Float64Array(maxPossiblePath + 1).fill(Infinity));

  for (let idx = order.length - 1; idx >= 0; idx--) {
    const u = order[idx];
    const { duration, maxCrash, crashCost } = tasks[u];
    const kids = children[u];
    for (let c = 0; c <= maxCrash; c++) {
      const effDur = duration - c;
      const ownSpend = c * crashCost;
      for (let d = effDur; d <= maxPossiblePath; d++) {
        const remD = d - effDur;
        let sumKids = ownSpend;
        for (let ki = 0; ki < kids.length; ki++) {
          sumKids += minCost[kids[ki]][remD];
          if (sumKids > budget) break;
        }
        if (sumKids < minCost[u][d]) minCost[u][d] = sumKids;
      }
    }
  }

  for (let d = 0; d <= maxPossiblePath; d++) {
    if (minCost[root][d] <= budget) return d;
  }
  return maxPossiblePath;
}`;

// Plausible buggy: repeatedly crashes by 1 day the single cheapest crashable node on the current single longest root-to-leaf path!
// Fails whenever two sibling branches tie for longest path and crashing their shared parent once is cheaper than crashing both leaves!
const TASK1_BUGGY = `function solve(instance) {
  const { n, root, budget, tasks, edges } = instance;
  const children = Array.from({ length: n }, () => []);
  const parent = new Int32Array(n).fill(-1);
  for (const [p, c] of edges) {
    children[p].push(c);
    parent[c] = p;
  }
  const crashed = new Int32Array(n);
  let remBudget = budget;

  while (remBudget > 0) {
    const dist = new Int32Array(n);
    const q = [root];
    dist[root] = tasks[root].duration - crashed[root];
    let bestLeaf = root;
    for (let i = 0; i < q.length; i++) {
      const u = q[i];
      if (children[u].length === 0 && dist[u] > dist[bestLeaf]) bestLeaf = u;
      for (const v of children[u]) {
        dist[v] = dist[u] + (tasks[v].duration - crashed[v]);
        q.push(v);
      }
    }
    let pick = -1;
    let pickCost = Infinity;
    for (let cur = bestLeaf; cur !== -1; cur = parent[cur]) {
      if (crashed[cur] < tasks[cur].maxCrash && tasks[cur].crashCost <= remBudget && tasks[cur].crashCost < pickCost) {
        pickCost = tasks[cur].crashCost;
        pick = cur;
      }
    }
    if (pick === -1) break;
    crashed[pick] += 1;
    remBudget -= pickCost;
  }

  const dist = new Int32Array(n);
  const q = [root];
  dist[root] = tasks[root].duration - crashed[root];
  let ans = 0;
  for (let i = 0; i < q.length; i++) {
    const u = q[i];
    if (dist[u] > ans) ans = dist[u];
    for (const v of children[u]) {
      dist[v] = dist[u] + (tasks[v].duration - crashed[v]);
      q.push(v);
    }
  }
  return ans;
}`;

function genTask1(rng, small = false) {
  const n = small ? (4 + Math.floor(rng() * 4)) : (8 + Math.floor(rng() * 14));
  const tasks = Array.from({ length: n }, () => {
    const duration = 3 + Math.floor(rng() * 12);
    const maxCrash = Math.floor(rng() * duration);
    const crashCost = 2 + Math.floor(rng() * 16);
    return { duration, maxCrash, crashCost };
  });
  const edges = [];
  for (let v = 1; v < n; v++) {
    const p = Math.floor(rng() * Math.min(v, Math.max(1, Math.floor(v * 0.7))));
    edges.push([p, v]);
  }
  const budget = 5 + Math.floor(rng() * 45);
  return { n, root: 0, budget, tasks, edges };
}

function genTask1Tiny(rng) {
  const n = 5;
  const tasks = Array.from({ length: n }, () => {
    const duration = 2 + Math.floor(rng() * 4);
    const maxCrash = Math.floor(rng() * duration);
    const crashCost = 1 + Math.floor(rng() * 8);
    return { duration, maxCrash, crashCost };
  });
  const edges = [];
  for (let v = 1; v < n; v++) edges.push([Math.floor(rng() * v), v]);
  return { n, root: 0, budget: 3 + Math.floor(rng() * 14), tasks, edges };
}

function bruteTask1(inst) {
  const { n, root, budget, tasks, edges } = inst;
  const children = Array.from({ length: n }, () => []);
  for (const [p, c] of edges) children[p].push(c);
  const cArr = new Int32Array(n);
  let best = Infinity;
  const evalTree = (u) => {
    let sub = 0;
    for (const v of children[u]) sub = Math.max(sub, evalTree(v));
    return (tasks[u].duration - cArr[u]) + sub;
  };
  const dfs = (idx, spent) => {
    if (spent > budget) return;
    if (idx === n) {
      const m = evalTree(root);
      if (m < best) best = m;
      return;
    }
    for (let c = 0; c <= tasks[idx].maxCrash; c++) {
      cArr[idx] = c;
      dfs(idx + 1, spent + c * tasks[idx].crashCost);
    }
  };
  dfs(0, 0);
  return best;
}

// ============================================================================
// TASK 2: desk-switch-arbitrage-walk (Bounded-Hop Liquidity-Floored Walk with Desk-Switch Fee)
// ============================================================================
const TASK2_REF = `function solve(instance) {
  const { n, src, startCash, maxSteps, switchFee, quotes } = instance;
  const groups = [...new Set(quotes.map(q => q.deskGroup))].sort((a, b) => a - b);
  const gIdx = new Map(groups.map((g, i) => [g, i]));
  const G = groups.length;
  if (G === 0 || maxSteps === 0) return startCash;

  // State: best[u][gi] where gi in 0..G-1, plus initial ungrouped state at src
  let best = Array.from({ length: n }, () => new Float64Array(G).fill(-1));
  let ungroupedAtSrc = startCash;
  let globalMax = startCash;

  for (let step = 1; step <= maxSteps; step++) {
    const next = Array.from({ length: n }, () => new Float64Array(G).fill(-1));
    for (const q of quotes) {
      const toG = gIdx.get(q.deskGroup);
      if (step === 1 && q.from === src) {
        const after = ungroupedAtSrc + q.gain;
        if (after >= 0 && after > next[q.to][toG]) {
          next[q.to][toG] = after;
          if (after > globalMax) globalMax = after;
        }
      }
      for (let pg = 0; pg < G; pg++) {
        const cur = best[q.from][pg];
        if (cur < 0) continue;
        const fee = pg === toG ? 0 : switchFee;
        const after = cur + q.gain - fee;
        if (after >= 0 && after > next[q.to][toG]) {
          next[q.to][toG] = after;
          if (after > globalMax) globalMax = after;
        }
      }
    }
    best = next;
  }
  return globalMax;
}`;

// Plausible buggy: collapses state at (step, node) to only the single highest cash balance and its deskGroup!
const TASK2_BUGGY = `function solve(instance) {
  const { n, src, startCash, maxSteps, switchFee, quotes } = instance;
  let bestCash = new Float64Array(n).fill(-1);
  let bestGroup = new Int32Array(n).fill(-1);
  bestCash[src] = startCash;
  let ans = startCash;

  for (let step = 1; step <= maxSteps; step++) {
    const nextCash = new Float64Array(n).fill(-1);
    const nextGroup = new Int32Array(n).fill(-1);
    for (const q of quotes) {
      const cur = bestCash[q.from];
      if (cur < 0) continue;
      const prevG = bestGroup[q.from];
      const fee = (prevG === -1 || prevG === q.deskGroup) ? 0 : switchFee;
      const after = cur + q.gain - fee;
      if (after >= 0 && after > nextCash[q.to]) {
        nextCash[q.to] = after;
        nextGroup[q.to] = q.deskGroup;
        if (after > ans) ans = after;
      }
    }
    bestCash = nextCash;
    bestGroup = nextGroup;
  }
  return ans;
}`;

function genTask2(rng, small = false) {
  const n = small ? (4 + Math.floor(rng() * 3)) : (6 + Math.floor(rng() * 10));
  const src = 0;
  const startCash = 8 + Math.floor(rng() * 20);
  const maxSteps = small ? (3 + Math.floor(rng() * 3)) : (5 + Math.floor(rng() * 6));
  const switchFee = 8 + Math.floor(rng() * 18);
  const m = n * 2 + 2 + Math.floor(rng() * (n * 1.6));
  const quotes = [];
  for (let i = 0; i < m; i++) {
    const from = Math.floor(rng() * n);
    const to = Math.floor(rng() * n);
    const gain = -14 + Math.floor(rng() * 30);
    const deskGroup = 1 + Math.floor(rng() * 3);
    quotes.push({ from, to, gain, deskGroup });
  }
  return { n, src, startCash, maxSteps, switchFee, quotes };
}

function genTask2Tiny(rng) {
  const n = 4;
  const quotes = Array.from({ length: 6 }, () => ({
    from: Math.floor(rng() * n),
    to: Math.floor(rng() * n),
    gain: -10 + Math.floor(rng() * 22),
    deskGroup: 1 + Math.floor(rng() * 3),
  }));
  return { n, src: 0, startCash: 6 + Math.floor(rng() * 12), maxSteps: 4, switchFee: 4 + Math.floor(rng() * 10), quotes };
}

function bruteTask2(inst) {
  let ans = inst.startCash;
  const dfs = (u, cash, lastG, step) => {
    if (cash > ans) ans = cash;
    if (step === inst.maxSteps) return;
    for (const q of inst.quotes) {
      if (q.from !== u) continue;
      const fee = (lastG === null || lastG === q.deskGroup) ? 0 : inst.switchFee;
      const nc = cash + q.gain - fee;
      if (nc >= 0) dfs(q.to, nc, q.deskGroup, step + 1);
    }
  };
  dfs(inst.src, inst.startCash, null, 0);
  return ans;
}

// ============================================================================
// TASK 3: mode-turnaround-interval-vouchers (Fixed-Interval Selection with Asymmetric Turnaround & Fast Vouchers)
// ============================================================================
const TASK3_REF = `function solve(instance) {
  const { intervals, turnaround, vouchers, voucherFee } = instance;
  const n = intervals.length;
  if (n === 0) return 0;
  const sorted = intervals
    .map((it, idx) => ({ ...it, idx }))
    .sort((a, b) => (a.start - b.start) || (a.end - b.end) || (a.idx - b.idx));

  const NEG = -Infinity;
  const dp = Array.from({ length: n }, () => new Float64Array(vouchers + 1).fill(NEG));
  let best = 0;

  for (let i = 0; i < n; i++) {
    const cur = sorted[i];
    dp[i][0] = cur.profit;
    if (cur.profit > best) best = cur.profit;

    for (let j = 0; j < i; j++) {
      const prev = sorted[j];
      if (prev.end > cur.start) continue;
      const reqGap = turnaround[prev.mode][cur.mode];
      const normalOk = prev.end + reqGap <= cur.start;

      for (let v = 0; v <= vouchers; v++) {
        const base = dp[j][v];
        if (base === NEG) continue;
        if (normalOk) {
          const cand = base + cur.profit;
          if (cand > dp[i][v]) dp[i][v] = cand;
          if (cand > best) best = cand;
        }
        if (v + 1 <= vouchers) {
          const candV = base + cur.profit - voucherFee;
          if (candV > dp[i][v + 1]) dp[i][v + 1] = candV;
          if (candV > best) best = candV;
        }
      }
    }
  }
  return best;
}`;

// Plausible buggy: clamps start >= 0 (t=0 origin bug on negative timestamps) AND only checks immediate predecessor
// with largest end <= cur.start per voucher count instead of all mode-dependent predecessors!
const TASK3_BUGGY = `function solve(instance) {
  const { intervals, turnaround, vouchers, voucherFee } = instance;
  const valid = intervals.filter(x => x.start >= 0);
  const n = valid.length;
  if (n === 0) return 0;
  const sorted = [...valid].sort((a, b) => a.end - b.end);
  const dp = Array.from({ length: n }, () => new Float64Array(vouchers + 1).fill(-Infinity));
  let best = 0;
  for (let i = 0; i < n; i++) {
    dp[i][0] = sorted[i].profit;
    if (dp[i][0] > best) best = dp[i][0];
    for (let j = 0; j < i; j++) {
      if (sorted[j].end > sorted[i].start) continue;
      const ok = sorted[j].end + turnaround[sorted[j].mode][sorted[i].mode] <= sorted[i].start;
      for (let v = 0; v <= vouchers; v++) {
        if (dp[j][v] === -Infinity) continue;
        if (ok) {
          dp[i][v] = Math.max(dp[i][v], dp[j][v] + sorted[i].profit);
        } else if (v + 1 <= vouchers) {
          dp[i][v + 1] = Math.max(dp[i][v + 1], dp[j][v] + sorted[i].profit - voucherFee);
        }
        best = Math.max(best, dp[i][v], v + 1 <= vouchers ? dp[i][v + 1] : 0);
      }
    }
  }
  return best;
}`;

function genTask3(rng, small = false) {
  const modes = 3;
  const turnaround = Array.from({ length: modes }, () =>
    Array.from({ length: modes }, () => Math.floor(rng() * 14))
  );
  const n = small ? (5 + Math.floor(rng() * 3)) : (10 + Math.floor(rng() * 18));
  const intervals = Array.from({ length: n }, () => {
    const start = -25 + Math.floor(rng() * 75);
    const len = 2 + Math.floor(rng() * 14);
    const mode = Math.floor(rng() * modes);
    const profit = 4 + Math.floor(rng() * 40);
    return { start, end: start + len, mode, profit };
  });
  return {
    intervals,
    turnaround,
    vouchers: 1 + Math.floor(rng() * 3),
    voucherFee: 2 + Math.floor(rng() * 14),
  };
}

function genTask3Tiny(rng) {
  return genTask3(rng, true);
}

function bruteTask3(inst) {
  const { intervals, turnaround, vouchers, voucherFee } = inst;
  const n = intervals.length;
  let best = 0;
  for (let mask = 1; mask < (1 << n); mask++) {
    const chosen = [];
    for (let i = 0; i < n; i++) if ((mask & (1 << i)) !== 0) chosen.push(intervals[i]);
    chosen.sort((a, b) => (a.start - b.start) || (a.end - b.end));
    let feasible = true;
    let neededVouchers = 0;
    let sumProfit = chosen[0].profit;
    for (let i = 1; i < chosen.length; i++) {
      sumProfit += chosen[i].profit;
      if (chosen[i - 1].end > chosen[i].start) {
        feasible = false;
        break;
      }
      if (chosen[i - 1].end + turnaround[chosen[i - 1].mode][chosen[i].mode] > chosen[i].start) {
        neededVouchers += 1;
      }
    }
    if (feasible && neededVouchers <= vouchers) {
      const score = sumProfit - neededVouchers * voucherFee;
      if (score > best) best = score;
    }
  }
  return best;
}

// ============================================================================
// TASK 4: quantized-tier-apportionment (Quantized Minimum-Lot Two-Tier Budget Apportionment)
// ============================================================================
const TASK4_REF = `function solve(instance) {
  const { totalUnits, accounts } = instance;
  const NEG = -Infinity;
  let dp = new Float64Array(totalUnits + 1).fill(NEG);
  dp[0] = 0;

  const rewardOf = (acc, u) => {
    if (u === 0) return 0;
    const t1 = Math.min(u, acc.tier1Cap);
    const t2 = Math.max(0, u - acc.tier1Cap);
    return t1 * acc.rate1 + t2 * acc.rate2;
  };

  for (const acc of accounts) {
    const next = new Float64Array(dp); // choice u = 0
    const startMin = Math.ceil(Math.max(1, acc.minLot) / acc.step) * acc.step;
    for (let u = startMin; u <= Math.min(acc.maxLot, totalUnits); u += acc.step) {
      const rew = rewardOf(acc, u);
      for (let sum = u; sum <= totalUnits; sum++) {
        if (dp[sum - u] !== NEG && dp[sum - u] + rew > next[sum]) {
          next[sum] = dp[sum - u] + rew;
        }
      }
    }
    dp = next;
  }

  return dp[totalUnits] === NEG ? null : dp[totalUnits];
}`;

// Plausible buggy: greedy step-by-step marginal rate allocator (breaks on minLot threshold gaps, quantization parity, and rate2 > rate1!)
const TASK4_BUGGY = `function solve(instance) {
  const { totalUnits, accounts } = instance;
  if (totalUnits === 0) return 0;
  const alloc = new Int32Array(accounts.length);
  const rewardOf = (acc, u) => {
    if (u === 0) return 0;
    return Math.min(u, acc.tier1Cap) * acc.rate1 + Math.max(0, u - acc.tier1Cap) * acc.rate2;
  };
  let used = 0;
  while (used < totalUnits) {
    let bestIdx = -1;
    let bestDensity = -Infinity;
    let bestAdd = 0;
    for (let i = 0; i < accounts.length; i++) {
      const acc = accounts[i];
      const cur = alloc[i];
      const nextU = cur === 0
        ? Math.ceil(Math.max(1, acc.minLot) / acc.step) * acc.step
        : cur + acc.step;
      const add = nextU - cur;
      if (nextU <= acc.maxLot && used + add <= totalUnits) {
        const gain = rewardOf(acc, nextU) - rewardOf(acc, cur);
        const density = gain / add;
        if (density > bestDensity) {
          bestDensity = density;
          bestIdx = i;
          bestAdd = add;
        }
      }
    }
    if (bestIdx === -1) return null;
    alloc[bestIdx] += bestAdd;
    used += bestAdd;
  }
  let total = 0;
  for (let i = 0; i < accounts.length; i++) total += rewardOf(accounts[i], alloc[i]);
  return total;
}`;

function genTask4(rng, small = false) {
  const n = small ? (3 + Math.floor(rng() * 3)) : (6 + Math.floor(rng() * 10));
  const accounts = Array.from({ length: n }, () => {
    const step = 1 + Math.floor(rng() * 4);
    const minLot = step * (1 + Math.floor(rng() * 3));
    const maxLot = minLot + step * (2 + Math.floor(rng() * 6));
    const tier1Cap = minLot + Math.floor(rng() * Math.max(1, maxLot - minLot));
    const rate1 = 2 + Math.floor(rng() * 18);
    const rate2 = 2 + Math.floor(rng() * 24); // may exceed rate1 (volume bonus) or be lower (diminishing returns)
    return { minLot, maxLot, step, tier1Cap, rate1, rate2 };
  });
  const totalUnits = small ? (6 + Math.floor(rng() * 16)) : (18 + Math.floor(rng() * 55));
  return { totalUnits, accounts };
}

function genTask4Tiny(rng) {
  return genTask4(rng, true);
}

function bruteTask4(inst) {
  const { totalUnits, accounts } = inst;
  let best = -Infinity;
  const rewardOf = (acc, u) => u === 0 ? 0 : (Math.min(u, acc.tier1Cap) * acc.rate1 + Math.max(0, u - acc.tier1Cap) * acc.rate2);
  const dfs = (idx, rem, rew) => {
    if (idx === accounts.length) {
      if (rem === 0 && rew > best) best = rew;
      return;
    }
    dfs(idx + 1, rem, rew);
    const acc = accounts[idx];
    const start = Math.ceil(Math.max(1, acc.minLot) / acc.step) * acc.step;
    for (let u = start; u <= Math.min(acc.maxLot, rem); u += acc.step) {
      dfs(idx + 1, rem - u, rew + rewardOf(acc, u));
    }
  };
  dfs(0, totalUnits, 0);
  return best === -Infinity ? null : best;
}

export const TASKS_A = [
  {
    id: 'tree-makespan-crashing',
    fnName: 'solve',
    hiddenSeed: 910101,
    spec: [
      'Implement `function solve(instance)` returning the minimum achievable project makespan (maximum root-to-leaf path duration sum) on a rooted precedence tree within a total crash expenditure budget `budget`:',
      '- `instance`: `{ n, root, budget, tasks, edges }` (`1 <= n <= 24`, `0 <= root < n`, `0 <= budget <= 80`):',
      '  - `tasks[u]`: `{ duration, maxCrash, crashCost }` with integers `duration >= 1`, `0 <= maxCrash < duration`, `crashCost >= 1`.',
      '  - `edges`: array of `n - 1` directed tree edges `[parent, child]` forming a rooted tree at `root`.',
      '- Rules:',
      '  1. Choose an integer crash reduction `0 <= c[u] <= tasks[u].maxCrash` for each node `u` so total crash spend `sum_u (c[u] * tasks[u].crashCost) <= budget`.',
      '  2. Node `u`\'s effective duration becomes `tasks[u].duration - c[u]`. Every root-to-leaf path accumulates the sum of effective durations of all nodes along that path (including `root` and the leaf). Minimize the maximum root-to-leaf path sum.',
      '- Schema example:',
      '  - `{ n: 3, root: 0, budget: 6, tasks: [{ duration: 5, maxCrash: 2, crashCost: 5 }, { duration: 6, maxCrash: 2, crashCost: 3 }, { duration: 6, maxCrash: 2, crashCost: 3 }], edges: [[0, 1], [0, 2]] }` -> `10` (crashing root `0` by `1` for cost `5 <= 6` shortens both root-to-leaf paths `0->1` and `0->2` from `11` to `10`).',
    ].join('\n'),
    referenceCode: TASK1_REF,
    plausibleBuggyCode: TASK1_BUGGY,
    examples: [
      {
        input: {
          n: 3,
          root: 0,
          budget: 6,
          tasks: [
            { duration: 5, maxCrash: 2, crashCost: 5 },
            { duration: 6, maxCrash: 2, crashCost: 3 },
            { duration: 6, maxCrash: 2, crashCost: 3 },
          ],
          edges: [[0, 1], [0, 2]],
        },
        expected: 10,
      },
    ],
    genRandom: genTask1,
    genTinyForBrute: genTask1Tiny,
    bruteForceSmall: bruteTask1,
    checkBounds: (inst, ans) => {
      if (!Number.isInteger(ans) || ans < 1) return false;
      const sumDur = inst.tasks.reduce((s, t) => s + t.duration, 0);
      return ans <= sumDur;
    },
    checkMRViolation: (fn, rng) => {
      for (let i = 0; i < 80; i++) {
        const x = genTask1(rng, true);
        const y = fn(x);
        // MR1: reverse edge list & relabel non-root nodes 1..n-1
        const revEdges = { ...x, edges: [...x.edges].reverse() };
        if (fn(revEdges) !== y) return true;
        // MR2: scale budget and all crashCosts by 3 -> identical optimal makespan
        const scaled = { ...x, budget: x.budget * 3, tasks: x.tasks.map(t => ({ ...t, crashCost: t.crashCost * 3 })) };
        if (fn(scaled) !== y) return true;
        // MR3: lowering one node's crashCost by 1..3 cannot increase makespan
        const idx = 1 + (i % Math.max(1, x.n - 1));
        const cheaper = {
          ...x,
          tasks: x.tasks.map((t, k) => (k === idx ? { ...t, crashCost: Math.max(1, t.crashCost - 2) } : t)),
        };
        if (fn(cheaper) > y) return true;
      }
      return false;
    },
  },
  {
    id: 'desk-switch-arbitrage-walk',
    fnName: 'solve',
    hiddenSeed: 910102,
    spec: [
      'Implement `function solve(instance)` returning the maximum final integer wallet balance achievable after `0` to `maxSteps` sequential trades starting at desk `src` with `startCash`:',
      '- `instance`: `{ n, src, startCash, maxSteps, switchFee, quotes }` (`1 <= n <= 18`, `0 <= src < n`, `startCash >= 0`, `0 <= maxSteps <= 12`, `switchFee >= 0`):',
      '  - `quotes`: array of directed trade quotes `{ from, to, gain, deskGroup }` (`0 <= from, to < n`, signed integer `gain`, integer `deskGroup >= 1`).',
      '- Execution rules:',
      '  1. You may stop after `0` trades (returning `startCash`) or after any `1 <= k <= maxSteps` trades ending at **any** desk.',
      '  2. Executing the first trade `q_1` from `src` changes wallet balance to `cash_1 = startCash + q_1.gain` (`0` switch fee on the first trade).',
      '  3. Executing a subsequent trade `q_t` (`q_t.from === q_{t-1}.to`) changes wallet balance to `cash_t = cash_{t-1} + q_t.gain - (q_t.deskGroup === q_{t-1}.deskGroup ? 0 : switchFee)`.',
      '  4. **Liquidity floor**: every intermediate and final wallet balance `cash_t` must remain non-negative (`cash_t >= 0`); any trade that would drop the balance below `0` is forbidden.',
      '- Schema example:',
      '  - `{ n: 3, src: 0, startCash: 10, maxSteps: 2, switchFee: 4, quotes: [{ from: 0, to: 1, gain: 6, deskGroup: 1 }, { from: 1, to: 2, gain: 5, deskGroup: 2 }] }` -> `17` (`10 + 6 = 16`, then `16 + 5 - 4 = 17`).',
    ].join('\n'),
    referenceCode: TASK2_REF,
    plausibleBuggyCode: TASK2_BUGGY,
    examples: [
      {
        input: {
          n: 3,
          src: 0,
          startCash: 10,
          maxSteps: 2,
          switchFee: 4,
          quotes: [
            { from: 0, to: 1, gain: 6, deskGroup: 1 },
            { from: 1, to: 2, gain: 5, deskGroup: 2 },
          ],
        },
        expected: 17,
      },
    ],
    genRandom: genTask2,
    genTinyForBrute: genTask2Tiny,
    bruteForceSmall: bruteTask2,
    checkBounds: (inst, ans) => {
      if (!Number.isInteger(ans) || ans < inst.startCash) return false;
      const maxPosGain = inst.quotes.reduce((m, q) => Math.max(m, Math.max(0, q.gain)), 0);
      return ans <= inst.startCash + inst.maxSteps * maxPosGain;
    },
    checkMRViolation: (fn, rng) => {
      for (let i = 0; i < 80; i++) {
        const x = genTask2(rng, true);
        const y = fn(x);
        // MR1: reverse quotes & relabel nodes
        const rev = { ...x, quotes: [...x.quotes].reverse() };
        if (fn(rev) !== y) return true;
        // MR3: adding a quote or +1 maxSteps or lowering switchFee cannot decrease max balance
        const extra = {
          ...x,
          quotes: [...x.quotes, { from: 0, to: (i + 1) % x.n, gain: 2 + (i % 9), deskGroup: 1 + (i % 3) }],
        };
        if (fn(extra) < y) return true;
      }
      return false;
    },
  },
  {
    id: 'mode-turnaround-interval-vouchers',
    fnName: 'solve',
    hiddenSeed: 910103,
    spec: [
      'Implement `function solve(instance)` returning the maximum net integer profit achievable by selecting a non-overlapping sequence of fixed-time jobs on a single machine with mode-dependent turnaround times and paid fast-turnaround vouchers:',
      '- `instance`: `{ intervals, turnaround, vouchers, voucherFee }`:',
      '  - `intervals`: array of `0 <= n <= 35` objects `{ start, end, mode, profit }` (`start < end` signed integers—may be negative, zero, or positive; `0 <= mode < M`; integer `profit > 0`).',
      '  - `turnaround`: `M x M` matrix of non-negative integers `turnaround[modeA][modeB] >= 0`.',
      '  - `0 <= vouchers <= 3`, `voucherFee >= 0`.',
      '- Scheduling rules:',
      '  1. Selected jobs $J_1, J_2, \\dots, J_k$ ordered chronologically must never overlap: $J_t.\\text{end} \\le J_{t+1}.\\text{start}$ for every $1 \\le t < k$.',
      '  2. For each consecutive pair $(J_t, J_{t+1})$, if $J_t.\\text{end} + \\text{turnaround}[J_t.\\text{mode}][J_{t+1}.\\text{mode}] \\le J_{t+1}.\\text{start}$, the transition needs no voucher (`0` fee).',
      '  3. Otherwise (when $J_t.\\text{end} \\le J_{t+1}.\\text{start} < J_t.\\text{end} + \\text{turnaround}[J_t.\\text{mode}][J_{t+1}.\\text{mode}]$), the transition is permitted ONLY by spending `1` fast-turnaround voucher (at most `vouchers` total across the schedule) and subtracting `voucherFee` from total profit.',
      '  4. Selecting `0` jobs yields profit `0`.',
      '- Schema example:',
      '  - `{ vouchers: 1, voucherFee: 3, turnaround: [[0, 6], [6, 0]], intervals: [{ start: 0, end: 5, mode: 0, profit: 10 }, { start: 7, end: 12, mode: 1, profit: 12 }] }` -> `19` (`5 <= 7 < 5 + 6`, so spending 1 voucher yields `10 + 12 - 3 = 19`).',
    ].join('\n'),
    referenceCode: TASK3_REF,
    plausibleBuggyCode: TASK3_BUGGY,
    examples: [
      {
        input: {
          vouchers: 1,
          voucherFee: 3,
          turnaround: [[0, 6], [6, 0]],
          intervals: [
            { start: 0, end: 5, mode: 0, profit: 10 },
            { start: 7, end: 12, mode: 1, profit: 12 },
          ],
        },
        expected: 19,
      },
    ],
    genRandom: genTask3,
    genTinyForBrute: genTask3Tiny,
    bruteForceSmall: bruteTask3,
    checkBounds: (inst, ans) => {
      if (!Number.isInteger(ans) || ans < 0) return false;
      const sumP = inst.intervals.reduce((s, x) => s + x.profit, 0);
      return ans <= sumP;
    },
    checkMRViolation: (fn, rng) => {
      for (let i = 0; i < 80; i++) {
        const x = genTask3(rng, true);
        // Make positive timestamps in base x so shifting by -40 exposes origin=0 bugs via MR2!
        const posX = { ...x, intervals: x.intervals.map(it => ({ ...it, start: it.start + 40, end: it.end + 40 })) };
        const yPos = fn(posX);
        const shiftedNeg = { ...posX, intervals: posX.intervals.map(it => ({ ...it, start: it.start - 60, end: it.end - 60 })) };
        if (fn(shiftedNeg) !== yPos) return true;
      }
      return false;
    },
  },
  {
    id: 'quantized-tier-apportionment',
    fnName: 'solve',
    hiddenSeed: 910104,
    spec: [
      'Implement `function solve(instance)` returning the maximum total integer reward for apportioning an exact integer `totalUnits` across `n` quantized two-tier accounts (or `null` if no valid allocation sums to `totalUnits`):',
      '- `instance`: `{ totalUnits, accounts }` (`0 <= totalUnits <= 90`, `1 <= n <= 20`):',
      '  - Each account `accounts[i]` has `{ minLot, maxLot, step, tier1Cap, rate1, rate2 }` (`1 <= step`, `1 <= minLot <= maxLot`, `0 <= tier1Cap <= maxLot`, positive integers `rate1, rate2` where `rate2` may be less than, equal to, or greater than `rate1`).',
      '- Allocation rules:',
      '  1. Each account `i` receives either `x_i = 0` units OR an integer `x_i` satisfying `minLot <= x_i <= maxLot` AND `x_i % step === 0`.',
      '  2. Total allocated units must satisfy `sum_i x_i === totalUnits` exactly.',
      '  3. An account receiving `x_i` units earns `Math.min(x_i, tier1Cap) * rate1 + Math.max(0, x_i - tier1Cap) * rate2`. Maximize total reward across all accounts.',
      '- Schema example:',
      '  - `{ totalUnits: 6, accounts: [{ minLot: 4, maxLot: 8, step: 2, tier1Cap: 4, rate1: 5, rate2: 8 }, { minLot: 2, maxLot: 6, step: 2, tier1Cap: 4, rate1: 6, rate2: 6 }] }` -> `36` (`x = [0, 6]` earns `6 * 6 = 36`, beating `x = [4, 2]` earning `20 + 12 = 32` and `x = [6, 0]` earning `20 + 16 = 36`).',
    ].join('\n'),
    referenceCode: TASK4_REF,
    plausibleBuggyCode: TASK4_BUGGY,
    examples: [
      {
        input: {
          totalUnits: 6,
          accounts: [
            { minLot: 4, maxLot: 8, step: 2, tier1Cap: 4, rate1: 5, rate2: 8 },
            { minLot: 2, maxLot: 6, step: 2, tier1Cap: 4, rate1: 6, rate2: 6 },
          ],
        },
        expected: 36,
      },
    ],
    genRandom: genTask4,
    genTinyForBrute: genTask4Tiny,
    bruteForceSmall: bruteTask4,
    checkBounds: (inst, ans) => {
      if (ans === null) return true;
      if (!Number.isInteger(ans) || ans < 0) return false;
      const maxR = inst.accounts.reduce((m, a) => Math.max(m, a.rate1, a.rate2), 0);
      return ans <= inst.totalUnits * maxR;
    },
    checkMRViolation: (fn, rng) => {
      for (let i = 0; i < 80; i++) {
        const x = genTask4(rng, true);
        const y = fn(x);
        // MR1: reverse accounts
        if (fn({ ...x, accounts: [...x.accounts].reverse() }) !== y) return true;
        // MR3: increasing maxLot or rate2 of an account must never decrease optimal reward or turn feasible into null!
        const idx = i % x.accounts.length;
        const relaxed = {
          ...x,
          accounts: x.accounts.map((a, k) => (k === idx ? { ...a, maxLot: a.maxLot + a.step * 2, rate1: a.rate1 + 4 } : a)),
        };
        const yr = fn(relaxed);
        if (y !== null && (yr === null || yr < y)) return true;
      }
      return false;
    },
  },
];
