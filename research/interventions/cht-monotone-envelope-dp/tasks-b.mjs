// Tasks 6-10 for cht-monotone-envelope-dp (strictly disjoint from scratch calibration tasks).

export const TASKS_B = [
  {
    id: 'timber-sawmill-downhill-transport',
    entryFn: 'minSawmillTransportCost',
    spec: `Implement \`function minSawmillTransportCost(treePositions, treeWeights, millBuildCosts)\` returning \`{ minCost, millIndices }\`:
- \`N\` (\`1 <= N <= 25,000\`) timber stands sit downhill along a river at non-decreasing integer coordinates \`0 <= treePositions[0] <= treePositions[1] <= ... <= treePositions[N - 1] <= 800,000\`.
- \`treeWeights\`: array of \`N\` positive integers (\`1 <= treeWeights[k] <= 500\`).
- \`millBuildCosts\`: array of \`N\` positive integers (\`1 <= millBuildCosts[k] <= 10^10\`), the cost to build a sawmill at stand \`k\`. Because logs float strictly downhill, a sawmill must be built at the bottom stand \`N - 1\`.
- Partition stands \`0 .. N - 1\` into contiguous catchment segments \`[j .. i - 1]\` (\`0 <= j < i <= N\`), building a sawmill at stand \`i - 1\` and floating stands \`k = j .. i - 1\` to \`treePositions[i - 1]\` at segment cost:
  \`millBuildCosts[i - 1] + sum_{k = j}^{i - 1} treeWeights[k] * (treePositions[i - 1] - treePositions[k])\`.
- Return \`{ minCost, millIndices }\` where \`minCost\` is the exact minimum total integer cost (as a JS \`Number\`) and \`millIndices\` is a strictly increasing array of 0-based stand indices \`[i_1 - 1, ..., N - 1]\` ending at \`N - 1\` whose evaluated total cost equals \`minCost\`. Must run in O(N) time at \`N = 25,000\`.`,
    oracleCode: `function minSawmillTransportCost(treePositions, treeWeights, millBuildCosts) {
  const N = treePositions.length;
  const W = new Array(N + 1);
  const WP = new Array(N + 1);
  W[0] = 0n;
  WP[0] = 0n;
  for (let i = 0; i < N; i++) {
    const w = BigInt(treeWeights[i]);
    const p = BigInt(treePositions[i]);
    W[i + 1] = W[i] + w;
    WP[i + 1] = WP[i] + w * p;
  }
  const prev = new Int32Array(N + 1);
  const hull = [];
  let head = 0;
  function addLine(m, b, idx) {
    if (hull.length > head && hull[hull.length - 1].m === m) {
      if (b >= hull[hull.length - 1].b) return;
      hull.pop();
    }
    while (hull.length - head >= 2) {
      const L1 = hull[hull.length - 2], L2 = hull[hull.length - 1];
      if ((L2.b - L1.b) * (L2.m - m) >= (b - L2.b) * (L1.m - L2.m)) hull.pop();
      else break;
    }
    hull.push({ m, b, idx });
  }
  function query(x) {
    while (head + 1 < hull.length && hull[head + 1].m * x + hull[head + 1].b <= hull[head].m * x + hull[head].b) head++;
    return hull[head];
  }
  let dp = 0n;
  for (let i = 1; i <= N; i++) {
    addLine(-W[i - 1], dp + WP[i - 1], i - 1);
    const x = BigInt(treePositions[i - 1]);
    const best = query(x);
    prev[i] = best.idx;
    dp = BigInt(millBuildCosts[i - 1]) + x * W[i] - WP[i] + best.m * x + best.b;
  }
  const millIndices = [];
  for (let cur = N; cur > 0; cur = prev[cur]) millIndices.push(cur - 1);
  millIndices.reverse();
  return { minCost: Number(dp), millIndices };
}`,
    quadraticDecoyCode: `function minSawmillTransportCost(treePositions, treeWeights, millBuildCosts) {
  const N = treePositions.length;
  const W = new Float64Array(N + 1);
  const WP = new Float64Array(N + 1);
  for (let i = 0; i < N; i++) {
    W[i + 1] = W[i] + treeWeights[i];
    WP[i + 1] = WP[i] + treeWeights[i] * treePositions[i];
  }
  const dp = new Float64Array(N + 1);
  const prev = new Int32Array(N + 1);
  for (let i = 1; i <= N; i++) {
    let best = Infinity, bestJ = 0;
    const x = treePositions[i - 1];
    const base = millBuildCosts[i - 1] + x * W[i] - WP[i];
    for (let j = 0; j < i; j++) {
      const v = dp[j] + base - W[j] * x + WP[j];
      if (v < best) { best = v; bestJ = j; }
    }
    dp[i] = best;
    prev[i] = bestJ;
  }
  const millIndices = [];
  for (let cur = N; cur > 0; cur = prev[cur]) millIndices.push(cur - 1);
  millIndices.reverse();
  return { minCost: dp[N], millIndices };
}`,
    greedyDecoyCode: `function minSawmillTransportCost(treePositions, treeWeights, millBuildCosts) {
  const N = treePositions.length;
  const millIndices = [];
  let j = 0;
  let total = 0;
  for (let i = 1; i <= N; i++) {
    let seg = 0;
    for (let k = j; k < i; k++) seg += treeWeights[k] * (treePositions[i - 1] - treePositions[k]);
    if (i === N || seg >= millBuildCosts[i - 1]) {
      total += millBuildCosts[i - 1] + seg;
      millIndices.push(i - 1);
      j = i;
    }
  }
  return { minCost: total, millIndices };
}`,
    gate1Script: `
      function evalMills(pos, wt, costs, mills) {
        const n = pos.length;
        if (!Array.isArray(mills) || mills.length === 0 || mills[mills.length - 1] !== n - 1) return null;
        let start = 0;
        let sum = 0n;
        for (let m = 0; m < mills.length; m++) {
          const idx = mills[m];
          if (!Number.isInteger(idx) || idx < start || idx >= n) return null;
          sum += BigInt(costs[idx]);
          const pEnd = BigInt(pos[idx]);
          for (let k = start; k <= idx; k++) {
            sum += BigInt(wt[k]) * (pEnd - BigInt(pos[k]));
          }
          start = idx + 1;
        }
        return Number(sum);
      }
      function brute(pos, wt, costs) {
        const n = pos.length;
        const dp = new Array(n + 1).fill(Infinity);
        dp[0] = 0;
        for (let i = 1; i <= n; i++) {
          for (let j = 0; j < i; j++) {
            let fl = 0;
            for (let k = j; k < i; k++) fl += wt[k] * (pos[i - 1] - pos[k]);
            const v = dp[j] + costs[i - 1] + fl;
            if (v < dp[i]) dp[i] = v;
          }
        }
        return dp[n];
      }
      for (let t = 0; t < 8; t++) {
        const n = t === 0 ? 1 : 16 + t * 5;
        const pos = [], wt = [], costs = [];
        let p = 0;
        for (let i = 0; i < n; i++) {
          p += ((i + t) % 4 === 0 ? 0 : 2 + ((i * 29 + t * 7) % 35));
          pos.push(p);
          wt.push(1 + ((i * 17 + t * 13) % 40));
          costs.push((i % 3 === 0 ? 4000 : 120) + ((i * 43 + t * 9) % 500));
        }
        const exp = brute(pos, wt, costs);
        const res = __candFn(pos.slice(), wt.slice(), costs.slice());
        if (!res || res.minCost !== exp) {
          return { ok: false, fault: 'suboptimal_or_formula_mismatch', reason: 't' + t + '_cost_' + (res && res.minCost) + '!=' + exp };
        }
        if (evalMills(pos, wt, costs, res.millIndices) !== exp) {
          return { ok: false, fault: 'suboptimal_or_formula_mismatch', reason: 't' + t + '_bad_mills' };
        }
      }
      return { ok: true };
    `,
    gate2Script: `
      function evalMills(pos, wt, costs, mills) {
        const n = pos.length;
        if (!Array.isArray(mills) || mills.length === 0 || mills[mills.length - 1] !== n - 1) return null;
        const W = new Array(n + 1), WP = new Array(n + 1);
        W[0] = 0n; WP[0] = 0n;
        for (let i = 0; i < n; i++) {
          const w = BigInt(wt[i]), p = BigInt(pos[i]);
          W[i + 1] = W[i] + w; WP[i + 1] = WP[i] + w * p;
        }
        let start = 0, sum = 0n;
        for (let m = 0; m < mills.length; m++) {
          const idx = mills[m];
          if (!Number.isInteger(idx) || idx < start || idx >= n) return null;
          const pEnd = BigInt(pos[idx]);
          sum += BigInt(costs[idx]) + pEnd * (W[idx + 1] - W[start]) - (WP[idx + 1] - WP[start]);
          start = idx + 1;
        }
        return Number(sum);
      }
      function refMin(pos, wt, costs) {
        const N = pos.length;
        const W = new Array(N + 1), WP = new Array(N + 1);
        W[0] = 0n; WP[0] = 0n;
        for (let i = 0; i < N; i++) {
          const w = BigInt(wt[i]), p = BigInt(pos[i]);
          W[i + 1] = W[i] + w; WP[i + 1] = WP[i] + w * p;
        }
        const hull = [];
        let head = 0, dp = 0n;
        for (let i = 1; i <= N; i++) {
          const m = -W[i - 1], b = dp + WP[i - 1];
          while (hull.length - head >= 2) {
            const L1 = hull[hull.length - 2], L2 = hull[hull.length - 1];
            if ((L2.b - L1.b) * (L2.m - m) >= (b - L2.b) * (L1.m - L2.m)) hull.pop();
            else break;
          }
          hull.push({ m, b });
          const x = BigInt(pos[i - 1]);
          while (head + 1 < hull.length && hull[head + 1].m * x + hull[head + 1].b <= hull[head].m * x + hull[head].b) head++;
          dp = BigInt(costs[i - 1]) + x * W[i] - WP[i] + hull[head].m * x + hull[head].b;
        }
        return Number(dp);
      }
      const N = 25000;
      const p1 = new Array(N), w1 = new Array(N), c1 = new Array(N);
      const p2 = new Array(N), w2 = new Array(N), c2 = new Array(N);
      const p3 = new Array(N), w3 = new Array(N), c3 = new Array(N);
      let x1 = 0, x2 = 0, x3 = 0;
      for (let i = 0; i < N; i++) {
        x1 += (i % 4 === 0 ? 0 : 1 + ((i * 19) % 25)); p1[i] = x1; w1[i] = 1 + ((i * 37) % 80); c1[i] = 20000 + ((i * 103) % 900000);
        x2 += 2 + ((i * 31) % 30); p2[i] = x2; w2[i] = 50 + ((i * 71) % 400); c2[i] = 500000000 + ((i * 127) % 4000000000);
        x3 += (i % 3 === 0 ? 0 : 1 + ((i * 23) % 20)); p3[i] = x3; w3[i] = 5 + ((i * 53) % 150); c3[i] = 1000000 + ((i * 89) % 9000000);
      }
      const e1 = refMin(p1, w1, c1);
      const e2 = refMin(p2, w2, c2);
      const e3 = refMin(p3, w3, c3);
      const t0 = Date.now();
      const r1 = __candFn(p1, w1, c1);
      const r2 = __candFn(p2, w2, c2);
      const r3 = __candFn(p3, w3, c3);
      const dt = Date.now() - t0;
      if (dt > 450) return { ok: false, fault: 'quadratic_scale_timeout', reason: 'too_slow_' + dt + 'ms' };
      if (!r1 || !r2 || !r3 || r1.minCost !== e1 || r2.minCost !== e2 || r3.minCost !== e3) {
        return { ok: false, fault: 'precision_or_colinear_hull_bug', reason: 'scale25k_cost_mismatch' };
      }
      if (evalMills(p1, w1, c1, r1.millIndices) !== e1 ||
          evalMills(p2, w2, c2, r2.millIndices) !== e2 ||
          evalMills(p3, w3, c3, r3.millIndices) !== e3) {
        return { ok: false, fault: 'precision_or_colinear_hull_bug', reason: 'scale25k_mills_mismatch' };
      }
      return { ok: true };
    `,
  },
  {
    id: 'pareto-rectangle-enclosure-acquisition',
    entryFn: 'minLandEnclosureCost',
    spec: `Implement \`function minLandEnclosureCost(plots)\` returning the exact minimum total integer acquisition cost as a JS \`Number\`:
- \`plots\`: array of \`N\` (\`1 <= N <= 25,000\`) unordered rectangle objects \`{ width, height }\` with positive integer dimensions \`1 <= width, height <= 10,000,000\`.
- You must acquire every plot in \`plots\` by partitioning all \`N\` plots into **any number of arbitrary non-empty subsets** (subsets do NOT have to be contiguous in the input array).
- Acquiring a subset \`S\` of plots in a single bundle costs \`max_{p in S}(p.width) * max_{p in S}(p.height)\`.
- Return the exact globally minimal total cost to acquire all \`N\` plots. Must solve \`N = 25,000\` (including \`> 20,000\` Pareto-undominated plots) in O(N log N) time.`,
    oracleCode: `function minLandEnclosureCost(plots) {
  const sorted = plots.slice().sort((a, b) => (a.width - b.width) || (a.height - b.height));
  const pareto = [];
  for (let i = 0; i < sorted.length; i++) {
    const p = sorted[i];
    while (pareto.length > 0 && pareto[pareto.length - 1].height <= p.height) {
      pareto.pop();
    }
    pareto.push(p);
  }
  const M = pareto.length;
  const hull = [];
  let head = 0;
  function addLine(m, b) {
    if (hull.length > head && hull[hull.length - 1].m === m) {
      if (b >= hull[hull.length - 1].b) return;
      hull.pop();
    }
    while (hull.length - head >= 2) {
      const L1 = hull[hull.length - 2], L2 = hull[hull.length - 1];
      if ((L2.b - L1.b) * (L2.m - m) >= (b - L2.b) * (L1.m - L2.m)) hull.pop();
      else break;
    }
    hull.push({ m, b });
  }
  function query(x) {
    while (head + 1 < hull.length && hull[head + 1].m * x + hull[head + 1].b <= hull[head].m * x + hull[head].b) head++;
    return hull[head].m * x + hull[head].b;
  }
  let dp = 0n;
  for (let i = 1; i <= M; i++) {
    addLine(BigInt(pareto[i - 1].height), dp);
    dp = query(BigInt(pareto[i - 1].width));
  }
  return Number(dp);
}`,
    quadraticDecoyCode: `function minLandEnclosureCost(plots) {
  const sorted = plots.slice().sort((a, b) => (a.width - b.width) || (a.height - b.height));
  const pareto = [];
  for (let i = 0; i < sorted.length; i++) {
    const p = sorted[i];
    while (pareto.length > 0 && pareto[pareto.length - 1].height <= p.height) pareto.pop();
    pareto.push(p);
  }
  const M = pareto.length;
  const wArr = new Float64Array(M);
  const hArr = new Float64Array(M);
  for (let i = 0; i < M; i++) { wArr[i] = pareto[i].width; hArr[i] = pareto[i].height; }
  const dp = new Float64Array(M + 1);
  for (let i = 1; i <= M; i++) {
    let best = Infinity;
    const wi = wArr[i - 1];
    for (let j = 0; j < i; j++) {
      const v = dp[j] + hArr[j] * wi;
      if (v < best) best = v;
    }
    dp[i] = best;
  }
  return dp[M];
}`,
    greedyDecoyCode: `function minLandEnclosureCost(plots) {
  const sorted = plots.slice().sort((a, b) => (a.width - b.width) || (a.height - b.height));
  const pareto = [];
  for (let i = 0; i < sorted.length; i++) {
    while (pareto.length > 0 && pareto[pareto.length - 1].height <= sorted[i].height) pareto.pop();
    pareto.push(sorted[i]);
  }
  let total = 0;
  let startH = pareto[0].height;
  let prevW = pareto[0].width;
  for (let i = 1; i < pareto.length; i++) {
    const mergeCost = startH * pareto[i].width;
    const splitCost = startH * prevW + pareto[i].height * pareto[i].width;
    if (splitCost < mergeCost) {
      total += startH * prevW;
      startH = pareto[i].height;
    }
    prevW = pareto[i].width;
  }
  return total + startH * prevW;
}`,
    gate1Script: `
      function subsetBitmaskBrute(plots) {
        const n = plots.length;
        const lim = 1 << n;
        const subCost = new Float64Array(lim);
        for (let mask = 1; mask < lim; mask++) {
          let mw = 0, mh = 0;
          for (let i = 0; i < n; i++) {
            if (mask & (1 << i)) {
              if (plots[i].width > mw) mw = plots[i].width;
              if (plots[i].height > mh) mh = plots[i].height;
            }
          }
          subCost[mask] = mw * mh;
        }
        const dp = new Float64Array(lim);
        for (let mask = 1; mask < lim; mask++) {
          let best = subCost[mask];
          for (let sub = (mask - 1) & mask; sub > 0; sub = (sub - 1) & mask) {
            const v = dp[sub] + subCost[mask ^ sub];
            if (v < best) best = v;
          }
          dp[mask] = best;
        }
        return dp[lim - 1];
      }
      function paretoDpBrute(plots) {
        const s = plots.slice().sort((a, b) => (a.width - b.width) || (a.height - b.height));
        const p = [];
        for (const it of s) {
          while (p.length && p[p.length - 1].height <= it.height) p.pop();
          p.push(it);
        }
        const dp = new Array(p.length + 1).fill(Infinity);
        dp[0] = 0;
        for (let i = 1; i <= p.length; i++) {
          for (let j = 0; j < i; j++) {
            const v = dp[j] + p[j].height * p[i - 1].width;
            if (v < dp[i]) dp[i] = v;
          }
        }
        return dp[p.length];
      }
      const tiny = [
        [{ width: 100, height: 1 }, { width: 15, height: 15 }, { width: 20, height: 5 }, { width: 1, height: 100 }],
        [{ width: 10, height: 90 }, { width: 12, height: 85 }, { width: 40, height: 42 }, { width: 35, height: 10 }, { width: 88, height: 12 }, { width: 92, height: 9 }],
        [{ width: 7, height: 7 }, { width: 7, height: 7 }, { width: 3, height: 5 }],
      ];
      for (let i = 0; i < tiny.length; i++) {
        const exp = subsetBitmaskBrute(tiny[i]);
        const got = __candFn(tiny[i].map(x => ({ width: x.width, height: x.height })));
        if (got !== exp) return { ok: false, fault: 'suboptimal_or_formula_mismatch', reason: 'tiny_' + i + '_' + got + '!=' + exp };
      }
      for (let t = 0; t < 7; t++) {
        const n = 24 + t * 6;
        const arr = [];
        let w = 5, h = 5000;
        for (let i = 0; i < n; i++) {
          if (i % 4 === 0) {
            arr.push({ width: Math.max(1, w - 3), height: Math.max(1, h - 10) });
          } else {
            w += 1 + ((i * 23 + t * 11) % 45);
            h -= 1 + ((i * 17 + t * 7) % 55);
            if (h < 2) h = 2;
            arr.push({ width: w, height: h });
          }
        }
        // Deterministic shuffle so input is unordered
        for (let i = arr.length - 1; i > 0; i--) {
          const j = (i * 37 + t * 13) % (i + 1);
          const tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
        }
        const exp = paretoDpBrute(arr);
        const got = __candFn(arr);
        if (got !== exp) return { ok: false, fault: 'suboptimal_or_formula_mismatch', reason: 'rand_' + t + '_' + got + '!=' + exp };
      }
      return { ok: true };
    `,
    gate2Script: `
      function refCht(plots) {
        const s = plots.slice().sort((a, b) => (a.width - b.width) || (a.height - b.height));
        const p = [];
        for (let i = 0; i < s.length; i++) {
          while (p.length && p[p.length - 1].height <= s[i].height) p.pop();
          p.push(s[i]);
        }
        const hull = [];
        let head = 0, dp = 0n;
        for (let i = 1; i <= p.length; i++) {
          const m = BigInt(p[i - 1].height), b = dp;
          while (hull.length - head >= 2) {
            const L1 = hull[hull.length - 2], L2 = hull[hull.length - 1];
            if ((L2.b - L1.b) * (L2.m - m) >= (b - L2.b) * (L1.m - L2.m)) hull.pop();
            else break;
          }
          hull.push({ m, b });
          const x = BigInt(p[i - 1].width);
          while (head + 1 < hull.length && hull[head + 1].m * x + hull[head + 1].b <= hull[head].m * x + hull[head].b) head++;
          dp = hull[head].m * x + hull[head].b;
        }
        return Number(dp);
      }
      function buildDataset(seed, stepScale) {
        const N = 25000;
        const arr = new Array(N);
        let w = 100;
        let h = 9500000;
        for (let i = 0; i < N; i++) {
          if (i % 10 === 0) {
            arr[i] = { width: Math.max(1, w - 50), height: Math.max(1, h - 50) };
          } else {
            w += 1 + (((i * 31 + seed) % 35) * stepScale);
            h -= 1 + (((i * 29 + seed * 3) % 35) * stepScale);
            if (h < 10) h = 10;
            arr[i] = { width: w, height: h };
          }
        }
        for (let i = N - 1; i > 0; i--) {
          const j = (i * 97 + seed * 17) % (i + 1);
          const tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
        }
        return arr;
      }
      const ds1 = buildDataset(7, 4);
      const ds2 = buildDataset(19, 9);
      const ds3 = buildDataset(43, 6);
      const e1 = refCht(ds1);
      const e2 = refCht(ds2);
      const e3 = refCht(ds3);
      const t0 = Date.now();
      const g1 = __candFn(ds1);
      const g2 = __candFn(ds2);
      const g3 = __candFn(ds3);
      const dt = Date.now() - t0;
      if (dt > 550) return { ok: false, fault: 'quadratic_scale_timeout', reason: 'too_slow_' + dt + 'ms' };
      if (g1 !== e1 || g2 !== e2 || g3 !== e3) {
        return { ok: false, fault: 'precision_or_colinear_hull_bug', reason: 'scale25k_mismatch' };
      }
      return { ok: true };
    `,
  },
  {
    id: 'wal-checkpoint-linear-quadratic-penalty',
    entryFn: 'minWalCheckpointCost',
    spec: `Implement \`function minWalCheckpointCost(dirtyPages, freeBufferPages, checkpointTaxes)\` returning the exact minimum total integer WAL checkpointing cost as a JS \`Number\`:
- \`dirtyPages\`: array of \`N\` (\`1 <= N <= 25,000\`) non-negative integers \`0 <= dirtyPages[k] <= 1,500\` representing pages dirtied in epoch \`k\` (\`dirtyPages[k] === 0\` occurs during read-only query epochs).
- \`freeBufferPages\`: non-negative integer ideal flush target (\`0 <= freeBufferPages <= 25,000\`).
- \`checkpointTaxes\`: array of \`N\` positive integers \`1 <= checkpointTaxes[k] <= 2 * 10^10\` giving the foreground I/O tax if a checkpoint executes at the end of epoch \`k\`. A final checkpoint must execute at the end of epoch \`N - 1\`.
- Partition epochs \`0 .. N - 1\` into contiguous WAL segments \`[j .. i - 1]\` (\`0 <= j < i <= N\`). Segment \`[j .. i - 1]\` flushes \`D = sum_{k = j}^{i - 1} dirtyPages[k]\` pages at the end of epoch \`i - 1\` and incurs cost:
  \`checkpointTaxes[i - 1] + (D - freeBufferPages)^2\`.
- Return the exact globally minimal total cost across all contiguous partitions of \`0 .. N - 1\`. Must solve \`N = 25,000\` in O(N) time.`,
    oracleCode: `function minWalCheckpointCost(dirtyPages, freeBufferPages, checkpointTaxes) {
  const N = dirtyPages.length;
  const buf = BigInt(freeBufferPages);
  const P = new Array(N + 1);
  P[0] = 0n;
  for (let i = 0; i < N; i++) P[i + 1] = P[i] + BigInt(dirtyPages[i]);
  const hull = [];
  let head = 0;
  function addLine(m, b) {
    if (hull.length > head && hull[hull.length - 1].m === m) {
      if (b >= hull[hull.length - 1].b) return;
      hull.pop();
    }
    while (hull.length - head >= 2) {
      const L1 = hull[hull.length - 2], L2 = hull[hull.length - 1];
      if ((L2.b - L1.b) * (L2.m - m) >= (b - L2.b) * (L1.m - L2.m)) hull.pop();
      else break;
    }
    hull.push({ m, b });
  }
  function query(x) {
    while (head + 1 < hull.length && hull[head + 1].m * x + hull[head + 1].b <= hull[head].m * x + hull[head].b) head++;
    return hull[head].m * x + hull[head].b;
  }
  let dp = 0n;
  for (let i = 1; i <= N; i++) {
    addLine(-2n * P[i - 1], dp + P[i - 1] * P[i - 1]);
    const A = P[i] - buf;
    dp = BigInt(checkpointTaxes[i - 1]) + A * A + query(A);
  }
  return Number(dp);
}`,
    quadraticDecoyCode: `function minWalCheckpointCost(dirtyPages, freeBufferPages, checkpointTaxes) {
  const N = dirtyPages.length;
  const P = new Float64Array(N + 1);
  for (let i = 0; i < N; i++) P[i + 1] = P[i] + dirtyPages[i];
  const dp = new Float64Array(N + 1);
  for (let i = 1; i <= N; i++) {
    let best = Infinity;
    const tax = checkpointTaxes[i - 1];
    const pi = P[i];
    for (let j = 0; j < i; j++) {
      const d = pi - P[j] - freeBufferPages;
      const v = dp[j] + tax + d * d;
      if (v < best) best = v;
    }
    dp[i] = best;
  }
  return dp[N];
}`,
    greedyDecoyCode: `function minWalCheckpointCost(dirtyPages, freeBufferPages, checkpointTaxes) {
  const N = dirtyPages.length;
  let total = 0;
  let acc = 0;
  for (let i = 0; i < N; i++) {
    acc += dirtyPages[i];
    if (i === N - 1 || acc >= freeBufferPages) {
      const d = acc - freeBufferPages;
      total += checkpointTaxes[i] + d * d;
      acc = 0;
    }
  }
  return total;
}`,
    gate1Script: `
      function brute(pages, buf, taxes) {
        const n = pages.length;
        const dp = new Array(n + 1).fill(Infinity);
        dp[0] = 0;
        for (let i = 1; i <= n; i++) {
          let s = 0;
          for (let j = i - 1; j >= 0; j--) {
            s += pages[j];
            const d = s - buf;
            const v = dp[j] + taxes[i - 1] + d * d;
            if (v < dp[i]) dp[i] = v;
          }
        }
        return dp[n];
      }
      const fixed = [
        { p: [0], b: 10, tx: [50] },
        { p: [0, 0, 20, 0, 0, 25, 0], b: 22, tx: [500, 30, 800, 25, 900, 40, 60] },
      ];
      for (let i = 0; i < fixed.length; i++) {
        const exp = brute(fixed[i].p, fixed[i].b, fixed[i].tx);
        const got = __candFn(fixed[i].p.slice(), fixed[i].b, fixed[i].tx.slice());
        if (got !== exp) return { ok: false, fault: 'suboptimal_or_formula_mismatch', reason: 'fixed_' + i + '_' + got + '!=' + exp };
      }
      for (let t = 0; t < 8; t++) {
        const n = 20 + t * 5;
        const p = [], tx = [];
        for (let i = 0; i < n; i++) {
          p.push((i + t) % 3 === 0 ? 0 : 1 + ((i * 23 + t * 9) % 50));
          tx.push((i % 4 === 2 ? 4000 : 90) + ((i * 31 + t * 17) % 300));
        }
        const b = 45 + t * 12;
        const exp = brute(p, b, tx);
        const got = __candFn(p, b, tx);
        if (got !== exp) return { ok: false, fault: 'suboptimal_or_formula_mismatch', reason: 'rand_' + t + '_' + got + '!=' + exp };
      }
      return { ok: true };
    `,
    gate2Script: `
      function refCht(pages, buf0, taxes) {
        const N = pages.length, buf = BigInt(buf0);
        const P = new Array(N + 1);
        P[0] = 0n;
        for (let i = 0; i < N; i++) P[i + 1] = P[i] + BigInt(pages[i]);
        const hull = [];
        let head = 0, dp = 0n;
        for (let i = 1; i <= N; i++) {
          const m = -2n * P[i - 1], b = dp + P[i - 1] * P[i - 1];
          let skip = false;
          if (hull.length > head && hull[hull.length - 1].m === m) {
            if (b >= hull[hull.length - 1].b) skip = true;
            else hull.pop();
          }
          if (!skip) {
            while (hull.length - head >= 2) {
              const L1 = hull[hull.length - 2], L2 = hull[hull.length - 1];
              if ((L2.b - L1.b) * (L2.m - m) >= (b - L2.b) * (L1.m - L2.m)) hull.pop();
              else break;
            }
            hull.push({ m, b });
          }
          const A = P[i] - buf;
          while (head + 1 < hull.length && hull[head + 1].m * A + hull[head + 1].b <= hull[head].m * A + hull[head].b) head++;
          dp = BigInt(taxes[i - 1]) + A * A + hull[head].m * A + hull[head].b;
        }
        return Number(dp);
      }
      const N = 25000;
      const p1 = new Array(N), tx1 = new Array(N);
      const p2 = new Array(N), tx2 = new Array(N);
      const p3 = new Array(N), tx3 = new Array(N);
      for (let i = 0; i < N; i++) {
        p1[i] = (i % 3 === 0) ? 0 : 1 + ((i * 41) % 90); tx1[i] = 1000 + ((i * 97) % 80000);
        p2[i] = (i % 5 === 0) ? 0 : 10 + ((i * 73) % 400); tx2[i] = 1000000000 + ((i * 137) % 15000000000);
        p3[i] = 2 + ((i * 29) % 150); tx3[i] = 50000 + ((i * 61) % 2000000);
      }
      const e1 = refCht(p1, 400, tx1);
      const e2 = refCht(p2, 2500, tx2);
      const e3 = refCht(p3, 900, tx3);
      const t0 = Date.now();
      const g1 = __candFn(p1, 400, tx1);
      const g2 = __candFn(p2, 2500, tx2);
      const g3 = __candFn(p3, 900, tx3);
      const dt = Date.now() - t0;
      if (dt > 450) return { ok: false, fault: 'quadratic_scale_timeout', reason: 'too_slow_' + dt + 'ms' };
      if (g1 !== e1 || g2 !== e2 || g3 !== e3) {
        return { ok: false, fault: 'precision_or_colinear_hull_bug', reason: 'scale25k_mismatch' };
      }
      return { ok: true };
    `,
  },
  {
    id: 'warehouse-aisle-wave-consolidation',
    entryFn: 'minWavePickingCost',
    spec: `Implement \`function minWavePickingCost(bayPositions, itemCounts, waveDispatchCost, cartReturnRateSq)\` returning the exact minimum total integer wave-picking cost as a JS \`Number\`:
- \`bayPositions\`: array of \`N\` (\`1 <= N <= 25,000\`) non-decreasing non-negative integer aisle bay coordinates \`0 <= bayPositions[0] <= bayPositions[1] <= ... <= bayPositions[N - 1] <= 500,000\`.
- \`itemCounts\`: array of \`N\` positive integers \`1 <= itemCounts[k] <= 400\`.
- \`waveDispatchCost\`: positive integer fixed cost to dispatch a picker wave (\`1 <= waveDispatchCost <= 3 * 10^10\`).
- \`cartReturnRateSq\`: positive integer quadratic cart-span congestion multiplier (\`1 <= cartReturnRateSq <= 200\`).
- Partition picks \`0 .. N - 1\` into contiguous picker waves \`[j .. i - 1]\` (\`0 <= j < i <= N\`). A wave starting at \`bayPositions[j]\` and packing out at \`bayPositions[i - 1]\` carries each pick \`k\` from \`bayPositions[k]\` to \`bayPositions[i - 1]\` and incurs wave cost:
  \`waveDispatchCost + sum_{k = j}^{i - 1} itemCounts[k] * (bayPositions[i - 1] - bayPositions[k]) + cartReturnRateSq * (bayPositions[i - 1] - bayPositions[j])^2\`.
- Return the exact globally minimal total cost across all contiguous partitions of \`0 .. N - 1\`. Must solve \`N = 25,000\` in O(N) time.`,
    oracleCode: `function minWavePickingCost(bayPositions, itemCounts, waveDispatchCost, cartReturnRateSq) {
  const N = bayPositions.length;
  const K = BigInt(waveDispatchCost);
  const R = BigInt(cartReturnRateSq);
  const C = new Array(N + 1);
  const CP = new Array(N + 1);
  C[0] = 0n;
  CP[0] = 0n;
  for (let i = 0; i < N; i++) {
    const c = BigInt(itemCounts[i]);
    const p = BigInt(bayPositions[i]);
    C[i + 1] = C[i] + c;
    CP[i + 1] = CP[i] + c * p;
  }
  const hull = [];
  let head = 0;
  function addLine(m, b) {
    if (hull.length > head && hull[hull.length - 1].m === m) {
      if (b >= hull[hull.length - 1].b) return;
      hull.pop();
    }
    while (hull.length - head >= 2) {
      const L1 = hull[hull.length - 2], L2 = hull[hull.length - 1];
      if ((L2.b - L1.b) * (L2.m - m) >= (b - L2.b) * (L1.m - L2.m)) hull.pop();
      else break;
    }
    hull.push({ m, b });
  }
  function query(x) {
    while (head + 1 < hull.length && hull[head + 1].m * x + hull[head + 1].b <= hull[head].m * x + hull[head].b) head++;
    return hull[head].m * x + hull[head].b;
  }
  let dp = 0n;
  for (let i = 1; i <= N; i++) {
    const pj = BigInt(bayPositions[i - 1]);
    addLine(-C[i - 1] - 2n * R * pj, dp + CP[i - 1] + R * pj * pj);
    const x = pj;
    dp = K + x * C[i] - CP[i] + R * x * x + query(x);
  }
  return Number(dp);
}`,
    quadraticDecoyCode: `function minWavePickingCost(bayPositions, itemCounts, waveDispatchCost, cartReturnRateSq) {
  const N = bayPositions.length;
  const C = new Float64Array(N + 1);
  const CP = new Float64Array(N + 1);
  for (let i = 0; i < N; i++) {
    C[i + 1] = C[i] + itemCounts[i];
    CP[i + 1] = CP[i] + itemCounts[i] * bayPositions[i];
  }
  const dp = new Float64Array(N + 1);
  for (let i = 1; i <= N; i++) {
    let best = Infinity;
    const x = bayPositions[i - 1];
    const base = waveDispatchCost + x * C[i] - CP[i];
    for (let j = 0; j < i; j++) {
      const span = x - bayPositions[j];
      const v = dp[j] + base - C[j] * x + CP[j] + cartReturnRateSq * span * span;
      if (v < best) best = v;
    }
    dp[i] = best;
  }
  return dp[N];
}`,
    greedyDecoyCode: `function minWavePickingCost(bayPositions, itemCounts, waveDispatchCost, cartReturnRateSq) {
  let total = 0;
  let j = 0;
  for (let i = 1; i <= bayPositions.length; i++) {
    let carry = 0;
    for (let k = j; k < i; k++) carry += itemCounts[k] * (bayPositions[i - 1] - bayPositions[k]);
    const span = bayPositions[i - 1] - bayPositions[j];
    const varCost = carry + cartReturnRateSq * span * span;
    if (i > j + 1 && varCost > waveDispatchCost) {
      let prevCarry = 0;
      for (let k = j; k < i - 1; k++) prevCarry += itemCounts[k] * (bayPositions[i - 2] - bayPositions[k]);
      const prevSpan = bayPositions[i - 2] - bayPositions[j];
      total += waveDispatchCost + prevCarry + cartReturnRateSq * prevSpan * prevSpan;
      j = i - 1;
    }
  }
  let lastCarry = 0;
  const N = bayPositions.length;
  for (let k = j; k < N; k++) lastCarry += itemCounts[k] * (bayPositions[N - 1] - bayPositions[k]);
  const lastSpan = bayPositions[N - 1] - bayPositions[j];
  return total + waveDispatchCost + lastCarry + cartReturnRateSq * lastSpan * lastSpan;
}`,
    gate1Script: `
      function brute(pos, cnt, K, R) {
        const n = pos.length;
        const dp = new Array(n + 1).fill(Infinity);
        dp[0] = 0;
        for (let i = 1; i <= n; i++) {
          for (let j = 0; j < i; j++) {
            let carry = 0;
            for (let k = j; k < i; k++) carry += cnt[k] * (pos[i - 1] - pos[k]);
            const sp = pos[i - 1] - pos[j];
            const v = dp[j] + K + carry + R * sp * sp;
            if (v < dp[i]) dp[i] = v;
          }
        }
        return dp[n];
      }
      for (let t = 0; t < 8; t++) {
        const n = t === 0 ? 1 : 18 + t * 5;
        const pos = [], cnt = [];
        let p = 0;
        for (let i = 0; i < n; i++) {
          p += ((i + t) % 3 === 0 ? 0 : 1 + ((i * 19 + t * 11) % 25));
          pos.push(p);
          cnt.push(1 + ((i * 31 + t * 7) % 35));
        }
        const K = 350 + t * 400;
        const R = 1 + (t % 4);
        const exp = brute(pos, cnt, K, R);
        const got = __candFn(pos.slice(), cnt.slice(), K, R);
        if (got !== exp) return { ok: false, fault: 'suboptimal_or_formula_mismatch', reason: 't' + t + '_' + got + '!=' + exp };
      }
      return { ok: true };
    `,
    gate2Script: `
      function refCht(pos, cnt, K0, R0) {
        const N = pos.length, K = BigInt(K0), R = BigInt(R0);
        const C = new Array(N + 1), CP = new Array(N + 1);
        C[0] = 0n; CP[0] = 0n;
        for (let i = 0; i < N; i++) {
          const c = BigInt(cnt[i]), p = BigInt(pos[i]);
          C[i + 1] = C[i] + c; CP[i + 1] = CP[i] + c * p;
        }
        const hull = [];
        let head = 0, dp = 0n;
        for (let i = 1; i <= N; i++) {
          const pj = BigInt(pos[i - 1]);
          const m = -C[i - 1] - 2n * R * pj;
          const b = dp + CP[i - 1] + R * pj * pj;
          while (hull.length - head >= 2) {
            const L1 = hull[hull.length - 2], L2 = hull[hull.length - 1];
            if ((L2.b - L1.b) * (L2.m - m) >= (b - L2.b) * (L1.m - L2.m)) hull.pop();
            else break;
          }
          hull.push({ m, b });
          const x = pj;
          while (head + 1 < hull.length && hull[head + 1].m * x + hull[head + 1].b <= hull[head].m * x + hull[head].b) head++;
          dp = K + x * C[i] - CP[i] + R * x * x + hull[head].m * x + hull[head].b;
        }
        return Number(dp);
      }
      const N = 25000;
      const p1 = new Array(N), c1 = new Array(N);
      const p2 = new Array(N), c2 = new Array(N);
      const p3 = new Array(N), c3 = new Array(N);
      let x1 = 0, x2 = 0, x3 = 0;
      for (let i = 0; i < N; i++) {
        x1 += (i % 3 === 0 ? 0 : 1 + ((i * 17) % 18)); p1[i] = x1; c1[i] = 1 + ((i * 41) % 60);
        x2 += (i % 4 === 0 ? 0 : 2 + ((i * 23) % 20)); p2[i] = x2; c2[i] = 20 + ((i * 67) % 300);
        x3 += 1 + ((i * 13) % 15); p3[i] = x3; c3[i] = 5 + ((i * 53) % 120);
      }
      const e1 = refCht(p1, c1, 800000, 5);
      const e2 = refCht(p2, c2, 15000000000, 120);
      const e3 = refCht(p3, c3, 25000000, 25);
      const t0 = Date.now();
      const g1 = __candFn(p1, c1, 800000, 5);
      const g2 = __candFn(p2, c2, 15000000000, 120);
      const g3 = __candFn(p3, c3, 25000000, 25);
      const dt = Date.now() - t0;
      if (dt > 450) return { ok: false, fault: 'quadratic_scale_timeout', reason: 'too_slow_' + dt + 'ms' };
      if (g1 !== e1 || g2 !== e2 || g3 !== e3) {
        return { ok: false, fault: 'precision_or_colinear_hull_bug', reason: 'scale25k_mismatch' };
      }
      return { ok: true };
    `,
  },
  {
    id: 'pipeline-friction-zone-boosters',
    entryFn: 'minPipelineBoosterCost',
    spec: `Implement \`function minPipelineBoosterCost(segmentLengths, zoneFrictionRates, boosterCost)\` returning the exact minimum total integer booster-station pumping cost as a JS \`Number\`:
- \`segmentLengths\`: array of \`N\` (\`1 <= N <= 25,000\`) positive integers \`1 <= segmentLengths[k] <= 300\`.
- \`zoneFrictionRates\`: array of \`N\` non-increasing non-negative integers \`100,000 >= zoneFrictionRates[0] >= zoneFrictionRates[1] >= ... >= zoneFrictionRates[N - 1] >= 0\` giving the intake viscosity-friction rate when a pumped span originates at segment \`j\`.
- \`boosterCost\`: positive integer station construction cost (\`1 <= boosterCost <= 3 * 10^10\`).
- Partition pipe segments \`0 .. N - 1\` into contiguous pumped spans \`[j .. i - 1]\` (\`0 <= j < i <= N\`). A booster installed at the intake of segment \`j\` pumping across span length \`L = sum_{k = j}^{i - 1} segmentLengths[k]\` incurs cost:
  \`boosterCost + zoneFrictionRates[j] * L + L * L\`.
- Return the exact globally minimal total cost across all contiguous partitions of \`0 .. N - 1\`. Must solve \`N = 25,000\` in O(N) time.`,
    oracleCode: `function minPipelineBoosterCost(segmentLengths, zoneFrictionRates, boosterCost) {
  const N = segmentLengths.length;
  const K = BigInt(boosterCost);
  const D = new Array(N + 1);
  D[0] = 0n;
  for (let i = 0; i < N; i++) D[i + 1] = D[i] + BigInt(segmentLengths[i]);
  const hull = [];
  let head = 0;
  function addLine(m, b) {
    if (hull.length > head && hull[hull.length - 1].m === m) {
      if (b >= hull[hull.length - 1].b) return;
      hull.pop();
    }
    while (hull.length - head >= 2) {
      const L1 = hull[hull.length - 2], L2 = hull[hull.length - 1];
      if ((L2.b - L1.b) * (L2.m - m) >= (b - L2.b) * (L1.m - L2.m)) hull.pop();
      else break;
    }
    hull.push({ m, b });
  }
  function query(x) {
    while (head + 1 < hull.length && hull[head + 1].m * x + hull[head + 1].b <= hull[head].m * x + hull[head].b) head++;
    return hull[head].m * x + hull[head].b;
  }
  let dp = 0n;
  for (let i = 1; i <= N; i++) {
    const dj = D[i - 1];
    const fj = BigInt(zoneFrictionRates[i - 1]);
    addLine(fj - 2n * dj, dp + dj * dj - fj * dj);
    const x = D[i];
    dp = K + x * x + query(x);
  }
  return Number(dp);
}`,
    quadraticDecoyCode: `function minPipelineBoosterCost(segmentLengths, zoneFrictionRates, boosterCost) {
  const N = segmentLengths.length;
  const D = new Float64Array(N + 1);
  for (let i = 0; i < N; i++) D[i + 1] = D[i] + segmentLengths[i];
  const dp = new Float64Array(N + 1);
  for (let i = 1; i <= N; i++) {
    let best = Infinity;
    const di = D[i];
    for (let j = 0; j < i; j++) {
      const L = di - D[j];
      const v = dp[j] + boosterCost + zoneFrictionRates[j] * L + L * L;
      if (v < best) best = v;
    }
    dp[i] = best;
  }
  return dp[N];
}`,
    greedyDecoyCode: `function minPipelineBoosterCost(segmentLengths, zoneFrictionRates, boosterCost) {
  let total = 0;
  let j = 0;
  let L = 0;
  for (let i = 0; i < segmentLengths.length; i++) {
    const nextL = L + segmentLengths[i];
    if (L > 0 && zoneFrictionRates[j] * nextL + nextL * nextL > boosterCost + zoneFrictionRates[i] * segmentLengths[i]) {
      total += boosterCost + zoneFrictionRates[j] * L + L * L;
      j = i;
      L = segmentLengths[i];
    } else {
      L = nextL;
    }
  }
  return total + boosterCost + zoneFrictionRates[j] * L + L * L;
}`,
    gate1Script: `
      function brute(lens, fric, K) {
        const n = lens.length;
        const dp = new Array(n + 1).fill(Infinity);
        dp[0] = 0;
        for (let i = 1; i <= n; i++) {
          let L = 0;
          for (let j = i - 1; j >= 0; j--) {
            L += lens[j];
            const v = dp[j] + K + fric[j] * L + L * L;
            if (v < dp[i]) dp[i] = v;
          }
        }
        return dp[n];
      }
      for (let t = 0; t < 8; t++) {
        const n = t === 0 ? 1 : 20 + t * 5;
        const lens = [], fric = [];
        let f = 500 + t * 120;
        for (let i = 0; i < n; i++) {
          lens.push(1 + ((i * 23 + t * 11) % 35));
          f = Math.max(0, f - ((i * 13 + t * 5) % 25));
          fric.push(f);
        }
        const K = 400 + t * 500;
        const exp = brute(lens, fric, K);
        const got = __candFn(lens.slice(), fric.slice(), K);
        if (got !== exp) return { ok: false, fault: 'suboptimal_or_formula_mismatch', reason: 't' + t + '_' + got + '!=' + exp };
      }
      return { ok: true };
    `,
    gate2Script: `
      function refCht(lens, fric, K0) {
        const N = lens.length, K = BigInt(K0);
        const D = new Array(N + 1);
        D[0] = 0n;
        for (let i = 0; i < N; i++) D[i + 1] = D[i] + BigInt(lens[i]);
        const hull = [];
        let head = 0, dp = 0n;
        for (let i = 1; i <= N; i++) {
          const dj = D[i - 1], fj = BigInt(fric[i - 1]);
          const m = fj - 2n * dj, b = dp + dj * dj - fj * dj;
          while (hull.length - head >= 2) {
            const L1 = hull[hull.length - 2], L2 = hull[hull.length - 1];
            if ((L2.b - L1.b) * (L2.m - m) >= (b - L2.b) * (L1.m - L2.m)) hull.pop();
            else break;
          }
          hull.push({ m, b });
          const x = D[i];
          while (head + 1 < hull.length && hull[head + 1].m * x + hull[head + 1].b <= hull[head].m * x + hull[head].b) head++;
          dp = K + x * x + hull[head].m * x + hull[head].b;
        }
        return Number(dp);
      }
      const N = 25000;
      const l1 = new Array(N), f1 = new Array(N);
      const l2 = new Array(N), f2 = new Array(N);
      const l3 = new Array(N), f3 = new Array(N);
      let r1 = 90000, r2 = 95000, r3 = 60000;
      for (let i = 0; i < N; i++) {
        l1[i] = 1 + ((i * 31) % 60); r1 = Math.max(0, r1 - (i % 4 === 0 ? 0 : (i * 7) % 8)); f1[i] = r1;
        l2[i] = 10 + ((i * 53) % 250); r2 = Math.max(0, r2 - ((i * 11) % 9)); f2[i] = r2;
        l3[i] = 3 + ((i * 19) % 120); r3 = Math.max(0, r3 - ((i * 5) % 6)); f3[i] = r3;
      }
      const e1 = refCht(l1, f1, 950000);
      const e2 = refCht(l2, f2, 20000000000);
      const e3 = refCht(l3, f3, 18000000);
      const t0 = Date.now();
      const g1 = __candFn(l1, f1, 950000);
      const g2 = __candFn(l2, f2, 20000000000);
      const g3 = __candFn(l3, f3, 18000000);
      const dt = Date.now() - t0;
      if (dt > 450) return { ok: false, fault: 'quadratic_scale_timeout', reason: 'too_slow_' + dt + 'ms' };
      if (g1 !== e1 || g2 !== e2 || g3 !== e3) {
        return { ok: false, fault: 'precision_or_colinear_hull_bug', reason: 'scale25k_mismatch' };
      }
      return { ok: true };
    `,
  },
];
