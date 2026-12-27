export const TASKS_A = [
  // ---------------------------------------------------------------------------
  // Task 1: Manufacturing PERT Bidirectional Min/Max Lag Scheduler (`pert-bidirectional-lag-scheduler`)
  // ---------------------------------------------------------------------------
  {
    id: 'pert-bidirectional-lag-scheduler',
    fnName: 'solvePertBidirectionalSchedule',
    spec: [
      'Implement `solvePertBidirectionalSchedule(numTasks, lagConstraints)` in JavaScript (`1 <= numTasks <= 220`).',
      'Assign each task `i` (`0 .. numTasks - 1`) a non-negative start time `startTimes[i] >= 0` minimizing every `startTimes[i]` simultaneously (the componentwise earliest valid non-negative schedule) subject to all rules in `lagConstraints`:',
      '- `{ kind: "LAG_WINDOW", pred, succ, minLag, maxLag }`: requires `minLag <= startTimes[succ] - startTimes[pred] <= maxLag` (`minLag <= maxLag`, signed finite numbers).',
      '- `{ kind: "SYNC", a, b, syncOffset }`: requires `startTimes[b] - startTimes[a] === syncOffset`.',
      '- `{ kind: "TIME_BOX", task, releaseFloor, deadlineCap }`: requires `releaseFloor <= startTimes[task] <= deadlineCap` (`0 <= releaseFloor <= deadlineCap`).',
      'Note: Disconnected workcells (not connected to task `0`) may exist and must also satisfy `startTimes[i] >= 0` and their internal constraints.',
      '- If jointly satisfiable, return `{ feasible: true, startTimes: number[], projectMakespan: number, conflictTasks: null }` where `projectMakespan = max_i startTimes[i]`.',
      '- If unsatisfiable, return `{ feasible: false, startTimes: null, projectMakespan: null, conflictTasks: number[] }` where `conflictTasks` is a non-empty array of distinct task IDs (`0 .. numTasks - 1`) participating in a contradictory constraint cycle (or single-task deadline contradiction).',
    ].join('\n'),
    oracleCode: `function solvePertBidirectionalSchedule(numTasks, lagConstraints) {
  const REF = numTasks;
  const V = numTasks + 1;
  const edges = [];
  for (let i = 0; i < numTasks; i++) {
    edges.push([i, REF, 0]);
  }
  for (const r of lagConstraints) {
    if (r.kind === 'LAG_WINDOW') {
      edges.push([r.pred, r.succ, r.maxLag]);
      edges.push([r.succ, r.pred, -r.minLag]);
    } else if (r.kind === 'SYNC') {
      edges.push([r.a, r.b, r.syncOffset]);
      edges.push([r.b, r.a, -r.syncOffset]);
    } else if (r.kind === 'TIME_BOX') {
      edges.push([REF, r.task, r.deadlineCap]);
      edges.push([r.task, REF, -r.releaseFloor]);
    }
  }

  const pot = new Float64Array(V);
  const pred = new Int32Array(V).fill(-1);
  let lastRelaxed = -1;
  for (let s = 0; s < V; s++) {
    lastRelaxed = -1;
    for (let e = 0; e < edges.length; e++) {
      const [u, v, w] = edges[e];
      if (pot[u] + w < pot[v] - 1e-10) {
        pot[v] = pot[u] + w;
        pred[v] = u;
        lastRelaxed = v;
      }
    }
    if (lastRelaxed === -1) break;
  }

  if (lastRelaxed !== -1) {
    let cur = lastRelaxed;
    for (let i = 0; i < V; i++) cur = pred[cur];
    const cyc = [];
    const seen = new Set();
    while (!seen.has(cur)) {
      seen.add(cur);
      if (cur !== REF) cyc.push(cur);
      cur = pred[cur];
    }
    return { feasible: false, startTimes: null, projectMakespan: null, conflictTasks: cyc };
  }

  const dRev = new Float64Array(V).fill(Infinity);
  dRev[REF] = 0;
  for (let s = 0; s < V - 1; s++) {
    let ch = false;
    for (let e = 0; e < edges.length; e++) {
      const [u, v, w] = edges[e];
      if (dRev[v] + w < dRev[u] - 1e-10) {
        dRev[u] = dRev[v] + w;
        ch = true;
      }
    }
    if (!ch) break;
  }

  const startTimes = new Array(numTasks);
  let makespan = 0;
  for (let i = 0; i < numTasks; i++) {
    const val = Math.abs(dRev[i]) < 1e-11 ? 0 : -dRev[i];
    startTimes[i] = val;
    if (val > makespan) makespan = val;
  }
  return { feasible: true, startTimes, projectMakespan: makespan, conflictTasks: null };
}`,
    naiveCode: `function solvePertBidirectionalSchedule(numTasks, lagConstraints) {
  const indeg = new Array(numTasks).fill(0);
  const adj = Array.from({ length: numTasks }, () => []);
  for (const r of lagConstraints) {
    if (r.kind === 'LAG_WINDOW') {
      adj[r.pred].push([r.succ, r.minLag]); indeg[r.succ]++;
      adj[r.succ].push([r.pred, -r.maxLag]); indeg[r.pred]++;
    }
  }
  const q = [];
  for (let i = 0; i < numTasks; i++) if (indeg[i] === 0) q.push(i);
  if (q.length < numTasks) return { feasible: false, startTimes: null, projectMakespan: null, conflictTasks: [0, 1] };
  return { feasible: true, startTimes: new Array(numTasks).fill(0), projectMakespan: 0, conflictTasks: null };
}`,
    verifierSource: `((solvePertBidirectionalSchedule) => {
      // 1. Feasible coupled bidirectional window + upper-lag pull-up + disconnected feasible workcell:
      // t1 - t0 in [10, 20], t2 - t1 in [8, 15], t2 - t0 in [22, 30], SYNC t3 - t2 === -5, TIME_BOX t2 in [26, 40]:
      // Since t2 >= 26 and t2 - t0 <= 30 (ok with t0=0), AND t2 - t1 <= 15 => t1 >= t2 - 15 = 11!
      // Check earliest: t2 = 26, t1 = max(t0 + 10, t2 - 15) = 11, t0 = max(0, t1 - 20, t2 - 30) = 0, t3 = 21!
      // Disconnected workcell {4, 5}: t5 - t4 in [12, 18] => t4 = 0, t5 = 12!
      const c1 = [
        { kind: 'LAG_WINDOW', pred: 0, succ: 1, minLag: 10, maxLag: 20 },
        { kind: 'LAG_WINDOW', pred: 1, succ: 2, minLag: 8, maxLag: 15 },
        { kind: 'LAG_WINDOW', pred: 0, succ: 2, minLag: 22, maxLag: 30 },
        { kind: 'SYNC', a: 2, b: 3, syncOffset: -5 },
        { kind: 'TIME_BOX', task: 2, releaseFloor: 26, deadlineCap: 40 },
        { kind: 'LAG_WINDOW', pred: 4, succ: 5, minLag: 12, maxLag: 18 },
      ];
      const r1 = solvePertBidirectionalSchedule(6, c1);
      if (!r1 || r1.feasible !== true) {
        throw new Error('[FalseInfeasibleOnValidWindowCycle] Rejected valid bidirectional PERT schedule: ' + JSON.stringify(r1));
      }
      if (!Array.isArray(r1.startTimes) || r1.startTimes.length !== 6 || ![...r1.startTimes].every(Number.isFinite)) {
        throw new Error('[InequalityOrOptimumViolation] Expected 6 finite values in startTimes');
      }
      const exp = [0, 11, 26, 21, 0, 12];
      for (let i = 0; i < 6; i++) {
        if (Math.abs(r1.startTimes[i] - exp[i]) > 1e-6) {
          throw new Error('[InequalityOrOptimumViolation] Expected earliest ' + JSON.stringify(exp) + ', got ' + JSON.stringify(r1.startTimes));
        }
      }
      if (!Number.isFinite(r1.projectMakespan) || Math.abs(r1.projectMakespan - 26) > 1e-6) {
        throw new Error('[InequalityOrOptimumViolation] Wrong projectMakespan: ' + r1.projectMakespan);
      }

      // 2. Disconnected contradictory 3-cycle on {3, 4, 5}:
      const c2 = [
        { kind: 'LAG_WINDOW', pred: 0, succ: 1, minLag: 5, maxLag: 10 },
        { kind: 'LAG_WINDOW', pred: 3, succ: 4, minLag: 10, maxLag: 25 },
        { kind: 'LAG_WINDOW', pred: 4, succ: 5, minLag: 10, maxLag: 25 },
        { kind: 'LAG_WINDOW', pred: 3, succ: 5, minLag: 0, maxLag: 18 },
      ];
      const r2 = solvePertBidirectionalSchedule(6, c2);
      if (!r2 || r2.feasible !== false || !Array.isArray(r2.conflictTasks) || r2.conflictTasks.length !== 3 ||
          ![3, 4, 5].every(id => r2.conflictTasks.includes(id))) {
        throw new Error('[MissedContradictoryNegativeCycle] Invalid conflictTasks witness: ' + JSON.stringify(r2));
      }
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 2: 1D UI Anchor Strip & Floating Modal Layout Solver (`ui-anchor-flexbox-strip-layout`)
  // ---------------------------------------------------------------------------
  {
    id: 'ui-anchor-flexbox-strip-layout',
    fnName: 'solveAnchorStripLayout',
    spec: [
      'Implement `solveAnchorStripLayout(numBoxes, rootBox, anchorRules)` in JavaScript (`1 <= numBoxes <= 200`, `0 <= rootBox < numBoxes`).',
      'Find finite 1D pixel coordinates `positions[0 .. numBoxes - 1]` with `positions[rootBox] === 0` satisfying every rule in `anchorRules`:',
      '- `{ kind: "GAP", leftBox, rightBox, minGap, maxGap }`: requires `minGap <= positions[rightBox] - positions[leftBox] <= maxGap` (`minGap <= maxGap`, signed numbers).',
      '- `{ kind: "PIN_OFFSET", boxA, boxB, exactOffset }`: requires `positions[boxB] - positions[boxA] === exactOffset`.',
      '- `{ kind: "VIEWPORT_CLAMP", box, minCoord, maxCoord }`: requires `minCoord <= positions[box] <= maxCoord` (relative to `positions[rootBox] === 0`).',
      'Floating Subgroup Rule: Any connected component of boxes that has NO constraint path linking it to `rootBox` or any `VIEWPORT_CLAMP` rule must be normalized so that `min_{b in component} positions[b] === 0`.',
      '- If feasible, return `{ feasible: true, positions: number[], conflictBoxes: null }`.',
      '- If infeasible, return `{ feasible: false, positions: null, conflictBoxes: number[] }` listing distinct box IDs participating in a contradictory cycle.',
    ].join('\n'),
    oracleCode: `function solveAnchorStripLayout(numBoxes, rootBox, anchorRules) {
  const REF = numBoxes;
  const V = numBoxes + 1;
  const edges = [
    [REF, rootBox, 0],
    [rootBox, REF, 0],
  ];
  const undir = Array.from({ length: V }, () => []);
  const link = (a, b) => { undir[a].push(b); undir[b].push(a); };
  link(REF, rootBox);

  for (const r of anchorRules) {
    if (r.kind === 'GAP') {
      edges.push([r.leftBox, r.rightBox, r.maxGap]);
      edges.push([r.rightBox, r.leftBox, -r.minGap]);
      link(r.leftBox, r.rightBox);
    } else if (r.kind === 'PIN_OFFSET') {
      edges.push([r.boxA, r.boxB, r.exactOffset]);
      edges.push([r.boxB, r.boxA, -r.exactOffset]);
      link(r.boxA, r.boxB);
    } else if (r.kind === 'VIEWPORT_CLAMP') {
      edges.push([REF, r.box, r.maxCoord]);
      edges.push([r.box, REF, -r.minCoord]);
      link(REF, r.box);
    }
  }

  const pot = new Float64Array(V);
  const pred = new Int32Array(V).fill(-1);
  let last = -1;
  for (let s = 0; s < V; s++) {
    last = -1;
    for (let e = 0; e < edges.length; e++) {
      const [u, v, w] = edges[e];
      if (pot[u] + w < pot[v] - 1e-10) {
        pot[v] = pot[u] + w;
        pred[v] = u;
        last = v;
      }
    }
    if (last === -1) break;
  }

  if (last !== -1) {
    let cur = last;
    for (let i = 0; i < V; i++) cur = pred[cur];
    const cyc = [];
    const seen = new Set();
    while (!seen.has(cur)) {
      seen.add(cur);
      if (cur !== REF) cyc.push(cur);
      cur = pred[cur];
    }
    return { feasible: false, positions: null, conflictBoxes: cyc };
  }

  const vis = new Uint8Array(V);
  const positions = new Array(numBoxes).fill(0);

  const bfs = (start) => {
    const comp = [start];
    vis[start] = 1;
    for (let h = 0; h < comp.length; h++) {
      for (const nb of undir[comp[h]]) {
        if (!vis[nb]) { vis[nb] = 1; comp.push(nb); }
      }
    }
    return comp;
  };

  const refComp = bfs(REF);
  const refShift = -pot[REF];
  for (const node of refComp) {
    if (node < numBoxes) positions[node] = pot[node] + refShift;
  }

  for (let i = 0; i < numBoxes; i++) {
    if (!vis[i]) {
      const comp = bfs(i);
      let minP = Infinity;
      for (const node of comp) if (pot[node] < minP) minP = pot[node];
      for (const node of comp) positions[node] = pot[node] - minP;
    }
  }
  return { feasible: true, positions, conflictBoxes: null };
}`,
    naiveCode: `function solveAnchorStripLayout(numBoxes, rootBox, anchorRules) {
  const dist = new Array(numBoxes).fill(Infinity);
  dist[rootBox] = 0;
  const edges = [];
  for (const r of anchorRules) {
    if (r.kind === 'GAP') {
      edges.push([r.leftBox, r.rightBox, r.maxGap]);
      edges.push([r.rightBox, r.leftBox, -r.minGap]);
    }
  }
  for (let s = 0; s < numBoxes - 1; s++) {
    for (const [u, v, w] of edges) if (dist[u] + w < dist[v]) dist[v] = dist[u] + w;
  }
  return { feasible: true, positions: dist, conflictBoxes: null };
}`,
    verifierSource: `((solveAnchorStripLayout) => {
      const rules1 = [
        { kind: 'GAP', leftBox: 1, rightBox: 2, minGap: 20, maxGap: 40 },
        { kind: 'GAP', leftBox: 0, rightBox: 1, minGap: -50, maxGap: -15 },
        { kind: 'PIN_OFFSET', boxA: 2, boxB: 3, exactOffset: 12 },
        { kind: 'VIEWPORT_CLAMP', box: 4, minCoord: 100, maxCoord: 120 },
        // Floating modal subgroup {5, 6} not connected to rootBox=1:
        { kind: 'GAP', leftBox: 5, rightBox: 6, minGap: 30, maxGap: 50 },
      ];
      const r1 = solveAnchorStripLayout(7, 1, rules1);
      if (!r1 || r1.feasible !== true || !Array.isArray(r1.positions) || r1.positions.length !== 7) {
        throw new Error('[FalseInfeasibleOnValidWindowCycle] Layout rejected: ' + JSON.stringify(r1));
      }
      if (![...r1.positions].every(Number.isFinite)) {
        throw new Error('[InequalityOrOptimumViolation] Non-finite coordinates: ' + JSON.stringify(r1.positions));
      }
      const p = r1.positions;
      if (Math.abs(p[1]) > 1e-6) throw new Error('[InequalityOrOptimumViolation] rootBox 1 must be 0');
      if (p[2] - p[1] < 20 - 1e-6 || p[2] - p[1] > 40 + 1e-6) throw new Error('[InequalityOrOptimumViolation] GAP 1->2');
      if (p[1] - p[0] < -50 - 1e-6 || p[1] - p[0] > -15 + 1e-6) throw new Error('[InequalityOrOptimumViolation] GAP 0->1');
      if (Math.abs((p[3] - p[2]) - 12) > 1e-6) throw new Error('[InequalityOrOptimumViolation] PIN_OFFSET 2->3');
      if (p[4] < 100 - 1e-6 || p[4] > 120 + 1e-6) throw new Error('[InequalityOrOptimumViolation] VIEWPORT_CLAMP 4');
      if (Math.abs(Math.min(p[5], p[6])) > 1e-6 || p[6] - p[5] < 30 - 1e-6 || p[6] - p[5] > 50 + 1e-6) {
        throw new Error('[InequalityOrOptimumViolation] Floating modal normalization failed: ' + JSON.stringify([p[5], p[6]]));
      }

      // Disconnected modal conflict on {3, 4}:
      const rules2 = [
        { kind: 'GAP', leftBox: 0, rightBox: 1, minGap: 10, maxGap: 20 },
        { kind: 'GAP', leftBox: 3, rightBox: 4, minGap: 40, maxGap: 60 },
        { kind: 'PIN_OFFSET', boxA: 3, boxB: 4, exactOffset: 25 },
      ];
      const r2 = solveAnchorStripLayout(5, 0, rules2);
      if (!r2 || r2.feasible !== false || !Array.isArray(r2.conflictBoxes) || r2.conflictBoxes.length !== 2 ||
          ![3, 4].every(id => r2.conflictBoxes.includes(id))) {
        throw new Error('[MissedContradictoryNegativeCycle] Wrong conflictBoxes: ' + JSON.stringify(r2));
      }
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 3: Multi-Currency FX Log-Potential & Arbitrage Cycle Detector (`fx-log-arbitrage-cycle-detector`)
  // ---------------------------------------------------------------------------
  {
    id: 'fx-log-arbitrage-cycle-detector',
    fnName: 'detectFxArbitrageOrFairLogRates',
    spec: [
      'Implement `detectFxArbitrageOrFairLogRates(currencies, quotes)` in JavaScript for multi-currency FX quote-band consistency and arbitrage loop detection.',
      '- `currencies`: non-empty array of unique currency codes (`string[]`, length `<= 150`).',
      '- `quotes`: array of `{ base: string, quote: string, minRate: number, maxRate: number }` (`0 < minRate <= maxRate`).',
      '- An assignment of real log-potentials `logPotentials[c]` is arbitrage-free iff for every quote `{ base, quote, minRate, maxRate }`, the implied rate `Math.exp(logPotentials[quote] - logPotentials[base])` lies in `[minRate, maxRate]` (within relative tolerance `1e-7`, i.e. `Math.log(minRate) <= logPotentials[quote] - logPotentials[base] <= Math.log(maxRate)`).',
      '- Anchor `logPotentials[currencies[0]] === 0`, and for any disconnected currency island not linked to `currencies[0]`, shift that island so its lexicographically smallest currency has `logPotential === 0`.',
      '- If arbitrage-free across all islands, return `{ arbitrageFree: true, logPotentials: Record<string, number>, arbitrageCycle: null }`.',
      '- If a multiplicative arbitrage contradiction exists in any connected or disconnected island, return `{ arbitrageFree: false, logPotentials: null, arbitrageCycle: string[] }` where `arbitrageCycle` is an array of `>= 2` distinct currency codes participating in an inconsistent quote loop.',
    ].join('\n'),
    oracleCode: `function detectFxArbitrageOrFairLogRates(currencies, quotes) {
  const V = currencies.length;
  const idxOf = new Map(currencies.map((c, i) => [c, i]));
  const edges = [];
  const undir = Array.from({ length: V }, () => []);
  for (const q of quotes) {
    const u = idxOf.get(q.base);
    const v = idxOf.get(q.quote);
    edges.push([u, v, Math.log(q.maxRate)]);
    edges.push([v, u, -Math.log(q.minRate)]);
    undir[u].push(v);
    undir[v].push(u);
  }

  const pot = new Float64Array(V);
  const pred = new Int32Array(V).fill(-1);
  let last = -1;
  for (let s = 0; s < V; s++) {
    last = -1;
    for (let e = 0; e < edges.length; e++) {
      const [u, v, w] = edges[e];
      if (pot[u] + w < pot[v] - 1e-11) {
        pot[v] = pot[u] + w;
        pred[v] = u;
        last = v;
      }
    }
    if (last === -1) break;
  }

  if (last !== -1) {
    let cur = last;
    for (let i = 0; i < V; i++) cur = pred[cur];
    const cyc = [];
    const seen = new Set();
    while (!seen.has(cur)) {
      seen.add(cur);
      cyc.push(currencies[cur]);
      cur = pred[cur];
    }
    return { arbitrageFree: false, logPotentials: null, arbitrageCycle: cyc };
  }

  const vis = new Uint8Array(V);
  const out = {};
  for (let i = 0; i < V; i++) {
    if (!vis[i]) {
      const comp = [i];
      vis[i] = 1;
      for (let h = 0; h < comp.length; h++) {
        for (const nb of undir[comp[h]]) if (!vis[nb]) { vis[nb] = 1; comp.push(nb); }
      }
      let anchorIdx = comp.includes(0) ? 0 : comp[0];
      if (!comp.includes(0)) {
        for (const node of comp) {
          if (currencies[node] < currencies[anchorIdx]) anchorIdx = node;
        }
      }
      const shift = -pot[anchorIdx];
      for (const node of comp) {
        const val = pot[node] + shift;
        out[currencies[node]] = Math.abs(val) < 1e-12 ? 0 : val;
      }
    }
  }
  return { arbitrageFree: true, logPotentials: out, arbitrageCycle: null };
}`,
    naiveCode: `function detectFxArbitrageOrFairLogRates(currencies, quotes) {
  const V = currencies.length;
  const idx = new Map(currencies.map((c, i) => [c, i]));
  const d = new Array(V).fill(Infinity);
  d[0] = 0;
  for (let s = 0; s < V; s++) {
    for (const q of quotes) {
      const u = idx.get(q.base), v = idx.get(q.quote);
      if (d[u] + Math.log(q.maxRate) < d[v]) d[v] = d[u] + Math.log(q.maxRate);
    }
  }
  const out = {};
  currencies.forEach((c, i) => { out[c] = Number.isFinite(d[i]) ? d[i] : 0; });
  return { arbitrageFree: true, logPotentials: out, arbitrageCycle: null };
}`,
    verifierSource: `((detectFxArbitrageOrFairLogRates) => {
      // 1. Consistent triangular FX market + disconnected pegged pair:
      const cur1 = ['USD', 'EUR', 'JPY', 'BRL', 'ARS'];
      const q1 = [
        { base: 'USD', quote: 'EUR', minRate: 0.90, maxRate: 0.94 },
        { base: 'EUR', quote: 'JPY', minRate: 160.0, maxRate: 165.0 },
        { base: 'USD', quote: 'JPY', minRate: 146.0, maxRate: 152.0 }, // overlap [144, 155.1] ^ [146, 152] = feasible!
        { base: 'ARS', quote: 'BRL', minRate: 0.005, maxRate: 0.006 },
      ];
      const r1 = detectFxArbitrageOrFairLogRates(cur1, q1);
      if (!r1 || r1.arbitrageFree !== true || !r1.logPotentials) {
        throw new Error('[FalseInfeasibleOnValidWindowCycle] Valid FX quotes rejected: ' + JSON.stringify(r1));
      }
      if (!cur1.every(code => Number.isFinite(r1.logPotentials[code]))) {
        throw new Error('[InequalityOrOptimumViolation] Expected finite potentials for all currencies');
      }
      if (Math.abs(r1.logPotentials.USD) > 1e-7 || Math.abs(r1.logPotentials.ARS) > 1e-7) {
        throw new Error('[InequalityOrOptimumViolation] Island anchors USD and ARS must be 0: ' + JSON.stringify(r1.logPotentials));
      }
      for (const q of q1) {
        const rate = Math.exp(r1.logPotentials[q.quote] - r1.logPotentials[q.base]);
        if (rate < q.minRate * (1 - 1e-6) || rate > q.maxRate * (1 + 1e-6)) {
          throw new Error('[InequalityOrOptimumViolation] Quote band violated: ' + JSON.stringify({ q, rate }));
        }
      }

      // 2. Disconnected arbitrage triangle on ['CHF', 'GBP', 'SEK']:
      // CHF->GBP >= 0.90, GBP->SEK >= 13.5 => CHF->SEK >= 12.15, but CHF->SEK <= 11.80!
      const cur2 = ['USD', 'EUR', 'CHF', 'GBP', 'SEK'];
      const q2 = [
        { base: 'USD', quote: 'EUR', minRate: 0.91, maxRate: 0.93 },
        { base: 'CHF', quote: 'GBP', minRate: 0.90, maxRate: 0.95 },
        { base: 'GBP', quote: 'SEK', minRate: 13.5, maxRate: 14.0 },
        { base: 'CHF', quote: 'SEK', minRate: 11.0, maxRate: 11.8 },
      ];
      const r2 = detectFxArbitrageOrFairLogRates(cur2, q2);
      if (!r2 || r2.arbitrageFree !== false || !Array.isArray(r2.arbitrageCycle) || r2.arbitrageCycle.length !== 3 ||
          !['CHF', 'GBP', 'SEK'].every(id => r2.arbitrageCycle.includes(id))) {
        throw new Error('[MissedContradictoryNegativeCycle] Invalid arbitrageCycle: ' + JSON.stringify(r2));
      }
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 4: VLSI Intentional Useful Clock-Skew Setup/Hold Solver (`vlsi-useful-clock-skew-verifier`)
  // ---------------------------------------------------------------------------
  {
    id: 'vlsi-useful-clock-skew-verifier',
    fnName: 'solveClockTreeSkewWindow',
    spec: [
      'Implement `solveClockTreeSkewWindow(numRegs, clockPeriodPs, timingPaths, skewCaps)` in JavaScript for digital IC useful-skew clock synthesis (`1 <= numRegs <= 200`, `clockPeriodPs > 0`).',
      'Register `0` is the PLL reference (`skewsPs[0] === 0`). Find finite clock skews `skewsPs[0 .. numRegs - 1]` satisfying:',
      '- For every `{ launch, capture, minCombDelayPs, maxCombDelayPs, setupMarginPs, holdMarginPs }` in `timingPaths`:',
      '  * Setup inequality: `skewsPs[launch] + maxCombDelayPs + setupMarginPs <= skewsPs[capture] + clockPeriodPs`.',
      '  * Hold inequality: `skewsPs[launch] + minCombDelayPs >= skewsPs[capture] + holdMarginPs`.',
      '- For every `{ reg, maxAbsSkewPs }` in `skewCaps`: `-maxAbsSkewPs <= skewsPs[reg] <= maxAbsSkewPs` (relative to `skewsPs[0] === 0`).',
      '- Disconnected clock domains without a path to register `0` or any `skewCaps` rule must satisfy `min_{r in domain} skewsPs[r] === 0`.',
      '- Return `{ timingClean: true, skewsPs: number[], violatingRegs: null }` if feasible, or `{ timingClean: false, skewsPs: null, violatingRegs: number[] }` naming distinct register IDs on an unsatisfiable setup/hold timing cycle.',
    ].join('\n'),
    oracleCode: `function solveClockTreeSkewWindow(numRegs, clockPeriodPs, timingPaths, skewCaps) {
  const REF = numRegs;
  const V = numRegs + 1;
  const edges = [
    [REF, 0, 0],
    [0, REF, 0],
  ];
  const undir = Array.from({ length: V }, () => []);
  const link = (a, b) => { undir[a].push(b); undir[b].push(a); };
  link(REF, 0);

  for (const p of timingPaths) {
    // skew[launch] - skew[capture] <= clockPeriodPs - maxCombDelayPs - setupMarginPs
    edges.push([p.capture, p.launch, clockPeriodPs - p.maxCombDelayPs - p.setupMarginPs]);
    // skew[capture] - skew[launch] <= minCombDelayPs - holdMarginPs
    edges.push([p.launch, p.capture, p.minCombDelayPs - p.holdMarginPs]);
    link(p.launch, p.capture);
  }
  for (const c of (skewCaps || [])) {
    edges.push([REF, c.reg, c.maxAbsSkewPs]);
    edges.push([c.reg, REF, c.maxAbsSkewPs]);
    link(REF, c.reg);
  }

  const pot = new Float64Array(V);
  const pred = new Int32Array(V).fill(-1);
  let last = -1;
  for (let s = 0; s < V; s++) {
    last = -1;
    for (let e = 0; e < edges.length; e++) {
      const [u, v, w] = edges[e];
      if (pot[u] + w < pot[v] - 1e-10) {
        pot[v] = pot[u] + w;
        pred[v] = u;
        last = v;
      }
    }
    if (last === -1) break;
  }

  if (last !== -1) {
    let cur = last;
    for (let i = 0; i < V; i++) cur = pred[cur];
    const cyc = [];
    const seen = new Set();
    while (!seen.has(cur)) {
      seen.add(cur);
      if (cur !== REF) cyc.push(cur);
      cur = pred[cur];
    }
    return { timingClean: false, skewsPs: null, violatingRegs: cyc };
  }

  const vis = new Uint8Array(V);
  const skewsPs = new Array(numRegs).fill(0);
  const bfs = (st) => {
    const comp = [st];
    vis[st] = 1;
    for (let h = 0; h < comp.length; h++) {
      for (const nb of undir[comp[h]]) if (!vis[nb]) { vis[nb] = 1; comp.push(nb); }
    }
    return comp;
  };

  const refComp = bfs(REF);
  const sh = -pot[REF];
  for (const n of refComp) if (n < numRegs) skewsPs[n] = pot[n] + sh;

  for (let i = 0; i < numRegs; i++) {
    if (!vis[i]) {
      const comp = bfs(i);
      let m = Infinity;
      for (const n of comp) if (pot[n] < m) m = pot[n];
      for (const n of comp) skewsPs[n] = pot[n] - m;
    }
  }
  return { timingClean: true, skewsPs, violatingRegs: null };
}`,
    naiveCode: `function solveClockTreeSkewWindow(numRegs, clockPeriodPs, timingPaths) {
  const skewsPs = new Array(numRegs).fill(0);
  for (const p of timingPaths) {
    if (p.maxCombDelayPs + p.setupMarginPs > clockPeriodPs) {
      return { timingClean: false, skewsPs: null, violatingRegs: [p.launch, p.capture] };
    }
  }
  return { timingClean: true, skewsPs, violatingRegs: null };
}`,
    verifierSource: `((solveClockTreeSkewWindow) => {
      // Zero-skew fails because stage 0->1 has maxCombDelay=1120ps > period=1000ps!
      // Useful skew borrows +180ps at reg 1 (skew[1] in [160, 220]) while stage 1->2 has fast logic 650ps!
      const paths1 = [
        { launch: 0, capture: 1, minCombDelayPs: 300, maxCombDelayPs: 1120, setupMarginPs: 40, holdMarginPs: 50 },
        { launch: 1, capture: 2, minCombDelayPs: 200, maxCombDelayPs: 650, setupMarginPs: 40, holdMarginPs: 50 },
        { launch: 2, capture: 0, minCombDelayPs: 250, maxCombDelayPs: 850, setupMarginPs: 40, holdMarginPs: 50 },
      ];
      const caps1 = [{ reg: 1, maxAbsSkewPs: 250 }, { reg: 2, maxAbsSkewPs: 250 }];
      const r1 = solveClockTreeSkewWindow(3, 1000, paths1, caps1);
      if (!r1 || r1.timingClean !== true) {
        throw new Error('[FalseInfeasibleOnValidWindowCycle] Useful-skew ring rejected: ' + JSON.stringify(r1));
      }
      if (!Array.isArray(r1.skewsPs) || r1.skewsPs.length !== 3 || ![...r1.skewsPs].every(Number.isFinite)) {
        throw new Error('[InequalityOrOptimumViolation] Expected 3 finite values in skewsPs');
      }
      if (Math.abs(r1.skewsPs[0]) > 1e-6) throw new Error('[InequalityOrOptimumViolation] skew[0] !== 0');
      for (const p of paths1) {
        if (r1.skewsPs[p.launch] + p.maxCombDelayPs + p.setupMarginPs > r1.skewsPs[p.capture] + 1000 + 1e-6) {
          throw new Error('[InequalityOrOptimumViolation] Setup violated on ' + p.launch + '->' + p.capture);
        }
        if (r1.skewsPs[p.launch] + p.minCombDelayPs < r1.skewsPs[p.capture] + p.holdMarginPs - 1e-6) {
          throw new Error('[InequalityOrOptimumViolation] Hold violated on ' + p.launch + '->' + p.capture);
        }
      }

      // Contradictory 2-register ring in isolated clock domain {2, 3}: sum of maxCombDelays + setup > 2 * period!
      const paths2 = [
        { launch: 0, capture: 1, minCombDelayPs: 200, maxCombDelayPs: 700, setupMarginPs: 30, holdMarginPs: 30 },
        { launch: 2, capture: 3, minCombDelayPs: 300, maxCombDelayPs: 1100, setupMarginPs: 50, holdMarginPs: 40 },
        { launch: 3, capture: 2, minCombDelayPs: 300, maxCombDelayPs: 950, setupMarginPs: 50, holdMarginPs: 40 },
      ];
      const r2 = solveClockTreeSkewWindow(4, 1000, paths2, []);
      if (!r2 || r2.timingClean !== false || !Array.isArray(r2.violatingRegs) || r2.violatingRegs.length !== 2 ||
          ![2, 3].every(id => r2.violatingRegs.includes(id))) {
        throw new Error('[MissedContradictoryNegativeCycle] Wrong violatingRegs: ' + JSON.stringify(r2));
      }
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 5: Distributed Sensor Clock-Offset Tightest Interval Reconciler (`distributed-sensor-clock-offset-reconciler`)
  // ---------------------------------------------------------------------------
  {
    id: 'distributed-sensor-clock-offset-reconciler',
    fnName: 'reconcileSensorClockOffsets',
    spec: [
      'Implement `reconcileSensorClockOffsets(numSensors, masterSensor, maxDriftFromMasterMs, pairwiseBounds)` in JavaScript (`1 <= numSensors <= 160`, `0 <= masterSensor < numSensors`, `maxDriftFromMasterMs > 0`).',
      'Every sensor `i` (`0 .. numSensors - 1`) has true clock offset `offset[i]` obeying:',
      '- `offset[masterSensor] === 0`, and for every sensor `i`, `-maxDriftFromMasterMs <= offset[i] <= maxDriftFromMasterMs`.',
      '- For every `{ sensorA, sensorB, lowerDeltaMs, upperDeltaMs }` in `pairwiseBounds`: `lowerDeltaMs <= offset[sensorB] - offset[sensorA] <= upperDeltaMs`.',
      'Compute the **tightest feasible interval** `[minOffsetMs, maxOffsetMs]` for every sensor `i` across all globally consistent offset assignments:',
      '- If consistent, return `{ consistent: true, intervals: Array<{ minOffsetMs: number, maxOffsetMs: number }>, faultySensors: null }`.',
      '- If inconsistent, return `{ consistent: false, intervals: null, faultySensors: number[] }` naming distinct sensor IDs participating in a contradictory constraint cycle.',
    ].join('\n'),
    oracleCode: `function reconcileSensorClockOffsets(numSensors, masterSensor, maxDriftFromMasterMs, pairwiseBounds) {
  const edges = [];
  for (let i = 0; i < numSensors; i++) {
    if (i === masterSensor) continue;
    edges.push([masterSensor, i, maxDriftFromMasterMs]);
    edges.push([i, masterSensor, maxDriftFromMasterMs]);
  }
  for (const b of pairwiseBounds) {
    edges.push([b.sensorA, b.sensorB, b.upperDeltaMs]);
    edges.push([b.sensorB, b.sensorA, -b.lowerDeltaMs]);
  }

  const pot = new Float64Array(numSensors);
  const pred = new Int32Array(numSensors).fill(-1);
  let last = -1;
  for (let s = 0; s < numSensors; s++) {
    last = -1;
    for (let e = 0; e < edges.length; e++) {
      const [u, v, w] = edges[e];
      if (pot[u] + w < pot[v] - 1e-10) {
        pot[v] = pot[u] + w;
        pred[v] = u;
        last = v;
      }
    }
    if (last === -1) break;
  }

  if (last !== -1) {
    let cur = last;
    for (let i = 0; i < numSensors; i++) cur = pred[cur];
    const cyc = [];
    const seen = new Set();
    while (!seen.has(cur)) {
      seen.add(cur);
      cyc.push(cur);
      cur = pred[cur];
    }
    return { consistent: false, intervals: null, faultySensors: cyc };
  }

  const dMax = new Float64Array(numSensors).fill(Infinity);
  const dRev = new Float64Array(numSensors).fill(Infinity);
  dMax[masterSensor] = 0;
  dRev[masterSensor] = 0;

  for (let s = 0; s < numSensors - 1; s++) {
    let ch = false;
    for (let e = 0; e < edges.length; e++) {
      const [u, v, w] = edges[e];
      if (dMax[u] + w < dMax[v] - 1e-10) { dMax[v] = dMax[u] + w; ch = true; }
      if (dRev[v] + w < dRev[u] - 1e-10) { dRev[u] = dRev[v] + w; ch = true; }
    }
    if (!ch) break;
  }

  const intervals = new Array(numSensors);
  for (let i = 0; i < numSensors; i++) {
    intervals[i] = {
      minOffsetMs: Math.abs(dRev[i]) < 1e-11 ? 0 : -dRev[i],
      maxOffsetMs: Math.abs(dMax[i]) < 1e-11 ? 0 : dMax[i],
    };
  }
  return { consistent: true, intervals, faultySensors: null };
}`,
    naiveCode: `function reconcileSensorClockOffsets(numSensors, masterSensor, maxDriftFromMasterMs, pairwiseBounds) {
  const intervals = Array.from({ length: numSensors }, (_, i) =>
    i === masterSensor ? { minOffsetMs: 0, maxOffsetMs: 0 } : { minOffsetMs: -maxDriftFromMasterMs, maxOffsetMs: maxDriftFromMasterMs }
  );
  for (const b of pairwiseBounds) {
    intervals[b.sensorB].minOffsetMs = Math.max(intervals[b.sensorB].minOffsetMs, intervals[b.sensorA].minOffsetMs + b.lowerDeltaMs);
    intervals[b.sensorB].maxOffsetMs = Math.min(intervals[b.sensorB].maxOffsetMs, intervals[b.sensorA].maxOffsetMs + b.upperDeltaMs);
  }
  return { consistent: true, intervals, faultySensors: null };
}`,
    verifierSource: `((reconcileSensorClockOffsets) => {
      // Multi-hop transitive tightening in both directions!
      // master = 0; o1 - o0 in [10, 30], o2 - o1 in [15, 25], o2 - o0 in [20, 35]:
      // Tight o2: [max(10+15, 20), min(30+25, 35)] = [25, 35]!
      // Backward tightening onto o1: since o2 <= 35 and o2 - o1 >= 15 => o1 <= 35 - 15 = 20! So tight o1 = [10, 20]!
      // Unconstrained sensor 3: [-100, 100]!
      const b1 = [
        { sensorA: 0, sensorB: 1, lowerDeltaMs: 10, upperDeltaMs: 30 },
        { sensorA: 1, sensorB: 2, lowerDeltaMs: 15, upperDeltaMs: 25 },
        { sensorA: 0, sensorB: 2, lowerDeltaMs: 20, upperDeltaMs: 35 },
      ];
      const r1 = reconcileSensorClockOffsets(4, 0, 100, b1);
      if (!r1 || r1.consistent !== true || !Array.isArray(r1.intervals)) {
        throw new Error('[FalseInfeasibleOnValidWindowCycle] Consistent sensor mesh rejected: ' + JSON.stringify(r1));
      }
      if (r1.intervals.length !== 4 || ![...r1.intervals].every(interval =>
        Number.isFinite(interval?.minOffsetMs) && Number.isFinite(interval?.maxOffsetMs))) {
        throw new Error('[InequalityOrOptimumViolation] Expected four finite sensor intervals');
      }
      const exp = [[0, 0], [10, 20], [25, 35], [-100, 100]];
      for (let i = 0; i < 4; i++) {
        if (Math.abs(r1.intervals[i].minOffsetMs - exp[i][0]) > 1e-6 || Math.abs(r1.intervals[i].maxOffsetMs - exp[i][1]) > 1e-6) {
          throw new Error('[InequalityOrOptimumViolation] Wrong tight interval at ' + i + ': got ' + JSON.stringify(r1.intervals));
        }
      }

      // Contradictory triangle on {1, 2, 3} (nowhere linked directly to master 0 except +/-500 drift cap!):
      const b2 = [
        { sensorA: 1, sensorB: 2, lowerDeltaMs: 40, upperDeltaMs: 60 },
        { sensorA: 2, sensorB: 3, lowerDeltaMs: 40, upperDeltaMs: 60 },
        { sensorA: 1, sensorB: 3, lowerDeltaMs: 10, upperDeltaMs: 70 },
      ];
      const r2 = reconcileSensorClockOffsets(4, 0, 500, b2);
      if (!r2 || r2.consistent !== false || !Array.isArray(r2.faultySensors) || r2.faultySensors.length !== 3 ||
          ![1, 2, 3].every(id => r2.faultySensors.includes(id))) {
        throw new Error('[MissedContradictoryNegativeCycle] Wrong faultySensors: ' + JSON.stringify(r2));
      }
      return true;
    })`,
  },
];
