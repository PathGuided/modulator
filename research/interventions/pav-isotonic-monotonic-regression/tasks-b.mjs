export const TASKS_B = [
  // ---------------------------------------------------------------------------
  // Task 6: Global L2-Optimal Unimodal ("Umbrella") Peak Regression (`unimodal-umbrella-peak-curve-fitter`)
  // ---------------------------------------------------------------------------
  {
    id: 'unimodal-umbrella-peak-curve-fitter',
    fnName: 'fitOptimalUnimodalCurve',
    spec: [
      'Implement `fitOptimalUnimodalCurve(values, weights)` in JavaScript (`values`, `weights`: equal-length arrays of `1 <= N <= 35,000` numbers with `weights[i] > 0`).',
      'Find `fitted[0 .. N - 1]` and an index `0 <= peakIndex < N` such that `fitted[0] <= fitted[1] <= ... <= fitted[peakIndex]` AND `fitted[peakIndex] >= fitted[peakIndex + 1] >= ... >= fitted[N - 1]`, **globally minimizing** `totalSse = sum_{i = 0 .. N - 1} weights[i] * (fitted[i] - values[i])^2` across all `0 <= peakIndex < N`.',
      '- Set `peakValue = max_i fitted[i]` and report `peakIndex` as the **smallest** index `i` achieving `fitted[i] >= peakValue - 1e-11`.',
      '- Return `{ peakIndex: number, peakValue: number, totalSse: number, fitted: number[] }`.',
      'Must execute in O(N) linear time across 35,000 observations (running PAVA separately for all N candidate peaks in O(N^2) will time out).',
    ].join('\n'),
    oracleCode: `function fitOptimalUnimodalCurve(values, weights) {
  const N = values.length;
  function blkSse(b) {
    const v = b.swy2 - (b.swy * b.swy) / b.sw;
    return v > 0 ? v : 0;
  }

  const prefSse = new Float64Array(N);
  {
    const st = [];
    let sse = 0;
    for (let i = 0; i < N; i++) {
      const w = weights[i], y = values[i];
      st.push({ sw: w, swy: w * y, swy2: w * y * y });
      while (st.length >= 2) {
        const b = st[st.length - 1], a = st[st.length - 2];
        if (a.swy / a.sw >= b.swy / b.sw) {
          sse = sse - blkSse(a) - blkSse(b);
          st.pop();
          a.sw += b.sw; a.swy += b.swy; a.swy2 += b.swy2;
          sse = sse + blkSse(a);
        } else break;
      }
      prefSse[i] = sse > 0 ? sse : 0;
    }
  }

  const suffSse = new Float64Array(N + 1);
  {
    const st = [];
    let sse = 0;
    for (let i = N - 1; i >= 0; i--) {
      const w = weights[i], y = values[i];
      st.push({ sw: w, swy: w * y, swy2: w * y * y });
      while (st.length >= 2) {
        const b = st[st.length - 1], a = st[st.length - 2];
        if (a.swy / a.sw >= b.swy / b.sw) {
          sse = sse - blkSse(a) - blkSse(b);
          st.pop();
          a.sw += b.sw; a.swy += b.swy; a.swy2 += b.swy2;
          sse = sse + blkSse(a);
        } else break;
      }
      suffSse[i] = sse > 0 ? sse : 0;
    }
  }

  let bestSplit = 0;
  let bestCost = Infinity;
  for (let p = 0; p < N; p++) {
    const cost = prefSse[p] + suffSse[p + 1];
    if (cost < bestCost - 1e-11) {
      bestCost = cost;
      bestSplit = p;
    }
  }

  const fitted = new Array(N);
  {
    const st = [];
    for (let i = 0; i <= bestSplit; i++) {
      const w = weights[i], y = values[i];
      st.push({ s: i, e: i, sw: w, swy: w * y });
      while (st.length >= 2 && st[st.length - 2].swy / st[st.length - 2].sw >= st[st.length - 1].swy / st[st.length - 1].sw) {
        const b = st.pop(), a = st[st.length - 1];
        a.e = b.e; a.sw += b.sw; a.swy += b.swy;
      }
    }
    for (const b of st) {
      const m = b.swy / b.sw;
      for (let i = b.s; i <= b.e; i++) fitted[i] = m;
    }
  }
  if (bestSplit + 1 < N) {
    const st = [];
    for (let i = N - 1; i >= bestSplit + 1; i--) {
      const w = weights[i], y = values[i];
      st.push({ s: i, e: i, sw: w, swy: w * y });
      while (st.length >= 2 && st[st.length - 2].swy / st[st.length - 2].sw >= st[st.length - 1].swy / st[st.length - 1].sw) {
        const b = st.pop(), a = st[st.length - 1];
        a.s = b.s; a.sw += b.sw; a.swy += b.swy;
      }
    }
    for (const b of st) {
      const m = b.swy / b.sw;
      for (let i = b.s; i <= b.e; i++) fitted[i] = m;
    }
  }

  let peakValue = -Infinity;
  let totalSse = 0;
  for (let i = 0; i < N; i++) {
    if (fitted[i] > peakValue) peakValue = fitted[i];
    const d = fitted[i] - values[i];
    totalSse += weights[i] * d * d;
  }
  let peakIndex = 0;
  for (let i = 0; i < N; i++) {
    if (fitted[i] >= peakValue - 1e-11) { peakIndex = i; break; }
  }

  return { peakIndex, peakValue, totalSse, fitted };
}`,
    naiveCode: `function fitOptimalUnimodalCurve(values, weights) {
  const N = values.length;
  let best = null, bestSse = Infinity;
  for (let p = 0; p < N; p++) {
    const st1 = [], st2 = [];
    for (let i = 0; i <= p; i++) {
      st1.push({ c: 1, sw: weights[i], swy: weights[i] * values[i] });
      while (st1.length >= 2 && st1[st1.length - 2].swy / st1[st1.length - 2].sw >= st1[st1.length - 1].swy / st1[st1.length - 1].sw) {
        const b = st1.pop(); st1[st1.length - 1].c += b.c; st1[st1.length - 1].sw += b.sw; st1[st1.length - 1].swy += b.swy;
      }
    }
    for (let i = N - 1; i > p; i--) {
      st2.push({ c: 1, sw: weights[i], swy: weights[i] * values[i] });
      while (st2.length >= 2 && st2[st2.length - 2].swy / st2[st2.length - 2].sw >= st2[st2.length - 1].swy / st2[st2.length - 1].sw) {
        const b = st2.pop(); st2[st2.length - 1].c += b.c; st2[st2.length - 1].sw += b.sw; st2[st2.length - 1].swy += b.swy;
      }
    }
    const f = [];
    for (const b of st1) for (let k = 0; k < b.c; k++) f.push(b.swy / b.sw);
    for (let idx = st2.length - 1; idx >= 0; idx--) for (let k = 0; k < st2[idx].c; k++) f.push(st2[idx].swy / st2[idx].sw);
    let sse = 0;
    for (let i = 0; i < N; i++) sse += weights[i] * (f[i] - values[i]) ** 2;
    if (sse < bestSse) { bestSse = sse; best = f; }
  }
  const pv = Math.max(...best);
  return { peakIndex: best.indexOf(pv), peakValue: pv, totalSse: bestSse, fitted: best };
}`,
    verifierSource: `((fitOptimalUnimodalCurve, near) => {
      // Noisy spike at index 1 (val=15, w=1) vs true heavy peak at index 4 (val=12, w=10)!
      // values  = [2, 15, 5, 8, 12, 7, 3]
      // weights = [1,  1, 3, 2, 10, 2, 1]
      // If greedy argmax picks index 1 as peak, index 4 (weight 10, val=12) gets crushed downward!
      // Optimal unimodal pools [15, 5] at weights [1, 3] -> (15+15)/4 = 7.5 <= 8 <= 12 >= 7 >= 3!
      // Check SSE of [2, 7.5, 7.5, 8, 12, 7, 3]: 1*(7.5-15)^2 + 3*(7.5-5)^2 = 56.25 + 18.75 = 75.0!
      // Peak is at index 4 (peakValue = 12)!
      const r1 = fitOptimalUnimodalCurve([2, 15, 5, 8, 12, 7, 3], [1, 1, 3, 2, 10, 2, 1]);
      const exp = [2, 7.5, 7.5, 8, 12, 7, 3];
      if (r1.peakIndex !== 4 || !near(r1.peakValue, 12) || !near(r1.totalSse, 75)) {
        throw new Error('[MyopicClampingOrL2Suboptimal] Umbrella failed on false-spike trap: ' + JSON.stringify(r1));
      }
      for (let i = 0; i < 7; i++) {
        if (!near(r1.fitted[i], exp[i])) throw new Error('[MyopicClampingOrL2Suboptimal] Umbrella fitted wrong');
      }

      // Scale: N = 35,000 tent with noisy inversions!
      const N = 35000;
      const v = new Array(N), w = new Array(N);
      for (let i = 0; i < N; i++) {
        const dist = Math.abs(i - 17500);
        v[i] = 20000 - dist + ((i & 1) ? 4 : -4);
        w[i] = 1;
      }
      const r2 = fitOptimalUnimodalCurve(v, w);
      if (r2.fitted.length !== N || !Number.isInteger(r2.peakIndex) || r2.peakIndex < 17490 || r2.peakIndex > 17510) {
        throw new Error('[MyopicClampingOrL2Suboptimal] Scale umbrella peak failed: ' + r2.peakIndex);
      }
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 7: Distributional Quantile Grid Non-Crossing & Minimum-Spread Projector (`empirical-quantile-noncrossing-projector`)
  // ---------------------------------------------------------------------------
  {
    id: 'empirical-quantile-noncrossing-projector',
    fnName: 'projectNonCrossingQuantileGrid',
    spec: [
      'Implement `projectNonCrossingQuantileGrid(tauLevels, rows)` in JavaScript repairing crossing distributional quantile forecasts (`tauLevels`: strictly increasing array of `K` quantile probabilities `0 < tau_0 < tau_1 < ... < tau_{K-1} < 1`, `rows`: array of `R` forecast objects `{ estimates: number[], weights: number[], minSlope: number }` with `estimates.length === K`, `weights[j] > 0`, `minSlope >= 0`, `R * K <= 48,000`).',
      'For each row independently, find repaired quantiles `qHat[0 .. K - 1]` satisfying `qHat[j] - qHat[j - 1] >= minSlope * (tauLevels[j] - tauLevels[j - 1])` for all `1 <= j < K` while minimizing `rowSse = sum_{j = 0 .. K - 1} weights[j] * (qHat[j] - estimates[j])^2`.',
      'Return `{ repairedRows: number[][], totalProjectionSse: number, alteredRowCount: number }` where `totalProjectionSse` sums `rowSse` over all `R` rows and `alteredRowCount` counts rows with `rowSse > 1e-12`.',
    ].join('\n'),
    oracleCode: `function projectNonCrossingQuantileGrid(tauLevels, rows) {
  const K = tauLevels.length;
  const repairedRows = new Array(rows.length);
  let totalProjectionSse = 0;
  let alteredRowCount = 0;

  for (let r = 0; r < rows.length; r++) {
    const { estimates, weights, minSlope } = rows[r];
    const blocks = [];
    for (let j = 0; j < K; j++) {
      const off = minSlope * (tauLevels[j] - tauLevels[0]);
      const w = weights[j];
      const z = estimates[j] - off;
      blocks.push({ start: j, end: j, sumW: w, sumWy: w * z });
      while (blocks.length >= 2) {
        const b = blocks[blocks.length - 1], a = blocks[blocks.length - 2];
        if (a.sumWy / a.sumW >= b.sumWy / b.sumW) {
          blocks.pop();
          a.end = b.end; a.sumW += b.sumW; a.sumWy += b.sumWy;
        } else break;
      }
    }

    const qHat = new Array(K);
    let rowSse = 0;
    for (const b of blocks) {
      const zHat = b.sumWy / b.sumW;
      for (let j = b.start; j <= b.end; j++) {
        const val = zHat + minSlope * (tauLevels[j] - tauLevels[0]);
        qHat[j] = val;
        const d = val - estimates[j];
        rowSse += weights[j] * d * d;
      }
    }
    repairedRows[r] = qHat;
    totalProjectionSse += rowSse;
    if (rowSse > 1e-12) alteredRowCount++;
  }

  return { repairedRows, totalProjectionSse, alteredRowCount };
}`,
    naiveCode: `function projectNonCrossingQuantileGrid(tauLevels, rows) {
  const K = tauLevels.length;
  let total = 0, alt = 0;
  const repairedRows = rows.map(row => {
    const out = row.estimates.slice();
    let rs = 0;
    for (let j = 1; j < K; j++) {
      const req = out[j - 1] + row.minSlope * (tauLevels[j] - tauLevels[j - 1]);
      if (out[j] < req) out[j] = req;
    }
    for (let j = 0; j < K; j++) rs += row.weights[j] * (out[j] - row.estimates[j]) ** 2;
    total += rs; if (rs > 1e-12) alt++;
    return out;
  });
  return { repairedRows, totalProjectionSse: total, alteredRowCount: alt };
}`,
    verifierSource: `((projectNonCrossingQuantileGrid, near) => {
      // tau = [0.1, 0.5, 0.9], minSlope = 10 => gaps [0, 4, 8]
      // estimates = [20, 18, 16], weights = [1, 2, 1]:
      // z = [20, 14, 8] -> weighted mean = (20 + 28 + 8)/4 = 56/4 = 14!
      // qHat = [14, 18, 22], rowSse = (14-20)^2 + 2*(18-18)^2 + (22-16)^2 = 36 + 0 + 36 = 72!
      const res1 = projectNonCrossingQuantileGrid(
        [0.1, 0.5, 0.9],
        [
          { estimates: [20, 18, 16], weights: [1, 2, 1], minSlope: 10 },
          { estimates: [1, 10, 20], weights: [1, 1, 1], minSlope: 10 },
        ]
      );
      if (res1.alteredRowCount !== 1 || !near(res1.totalProjectionSse, 72)) {
        throw new Error('[MyopicClampingOrL2Suboptimal] Quantile projection SSE expected 72, got ' + JSON.stringify(res1));
      }

      const expectedRows = [[14, 18, 22], [1, 10, 20]];
      if (!Array.isArray(res1.repairedRows) || res1.repairedRows.length !== expectedRows.length ||
          !expectedRows.every((expected, i) => {
            const row = res1.repairedRows[i];
            return Array.isArray(row) && row.length === expected.length &&
              expected.every((value, j) => near(row[j], value));
          })) {
        throw new Error('[MyopicClampingOrL2Suboptimal] Wrong repaired quantiles');
      }

      // Scale: 12 rows x 4,000 quantile grid = 48,000 cells!
      const taus = Array.from({ length: 4000 }, (_, i) => (i + 1) / 4001);
      const bigRows = Array.from({ length: 12 }, () => ({
        estimates: Array.from({ length: 4000 }, (_, j) => 4000 - j),
        weights: new Array(4000).fill(1),
        minSlope: 2,
      }));
      const res2 = projectNonCrossingQuantileGrid(taus, bigRows);
      if (res2.alteredRowCount !== 12) throw new Error('[MyopicClampingOrL2Suboptimal] Scale quantile grid failed');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 8: Battery SOC -> OCV Strict-Slope Lookup & Inverse Estimator (`battery-ocv-soc-monotonic-lookup-table`)
  // ---------------------------------------------------------------------------
  {
    id: 'battery-ocv-soc-monotonic-lookup-table',
    fnName: 'calibrateBatterySocOcvCurve',
    spec: [
      'Implement `calibrateBatterySocOcvCurve(cellReadings, minMvPerPct)` in JavaScript for lithium-ion open-circuit voltage lookup table generation (`cellReadings`: non-empty array of up to `45,000` objects `{ socPct: number, ocvMv: number, cycleWeight: number }` with `0 <= socPct <= 100` and `cycleWeight > 0`, unsorted and potentially containing duplicate `socPct` readings across test cells; `minMvPerPct > 0` strictly positive slope floor).',
      'Over the unique sorted state-of-charge levels `s_0 < s_1 < ... < s_{M-1}`, fit strictly increasing voltages `ocv(s_k)` satisfying `ocv(s_k) - ocv(s_{k - 1}) >= minMvPerPct * (s_k - s_{k - 1})` for all `1 <= k < M` while minimizing `sum_{r} r.cycleWeight * (ocv(r.socPct) - r.ocvMv)^2` across **all original `cellReadings`**.',
      'Return `{ table: Array<{ socPct: number, ocvMv: number }>, totalWeightedSqError: number, estimateSocFromOcv(measuredMv): number }` where `estimateSocFromOcv(mv)` clamps to `s_0` for `mv <= ocv(s_0)`, clamps to `s_{M-1}` for `mv >= ocv(s_{M-1})`, and inverts the strictly increasing piecewise-linear curve `(s_k, ocv(s_k))` via binary search for interior voltages (supporting 30,000+ calls).',
    ].join('\n'),
    oracleCode: `function calibrateBatterySocOcvCurve(cellReadings, minMvPerPct) {
  const sorted = cellReadings.slice().sort((a, b) => a.socPct - b.socPct);
  const levels = [];
  for (let i = 0; i < sorted.length; i++) {
    const r = sorted[i];
    const wy = r.cycleWeight * r.ocvMv;
    const wy2 = wy * r.ocvMv;
    if (levels.length && levels[levels.length - 1].s === r.socPct) {
      const top = levels[levels.length - 1];
      top.sumW += r.cycleWeight;
      top.sumWy += wy;
      top.sumWy2 += wy2;
    } else {
      levels.push({ s: r.socPct, sumW: r.cycleWeight, sumWy: wy, sumWy2: wy2 });
    }
  }

  const M = levels.length;
  const s0 = levels[0].s;
  const blocks = [];
  for (let k = 0; k < M; k++) {
    const lv = levels[k];
    const off = minMvPerPct * (lv.s - s0);
    blocks.push({ start: k, end: k, sumW: lv.sumW, sumWy: lv.sumWy - lv.sumW * off });
    while (blocks.length >= 2) {
      const b = blocks[blocks.length - 1], a = blocks[blocks.length - 2];
      if (a.sumWy / a.sumW >= b.sumWy / b.sumW) {
        blocks.pop();
        a.end = b.end; a.sumW += b.sumW; a.sumWy += b.sumWy;
      } else break;
    }
  }

  const socArr = new Float64Array(M);
  const ocvArr = new Float64Array(M);
  const table = new Array(M);
  let totalWeightedSqError = 0;

  for (const b of blocks) {
    const zHat = b.sumWy / b.sumW;
    for (let k = b.start; k <= b.end; k++) {
      const lv = levels[k];
      const v = zHat + minMvPerPct * (lv.s - s0);
      socArr[k] = lv.s;
      ocvArr[k] = v;
      table[k] = { socPct: lv.s, ocvMv: v };
      totalWeightedSqError += lv.sumWy2 - 2 * v * lv.sumWy + v * v * lv.sumW;
    }
  }

  function estimateSocFromOcv(mv) {
    if (mv <= ocvArr[0]) return socArr[0];
    if (mv >= ocvArr[M - 1]) return socArr[M - 1];
    let lo = 0, hi = M - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1;
      if (ocvArr[mid] <= mv) lo = mid;
      else hi = mid;
    }
    const frac = (mv - ocvArr[lo]) / (ocvArr[hi] - ocvArr[lo]);
    return socArr[lo] + frac * (socArr[hi] - socArr[lo]);
  }

  return { table, totalWeightedSqError, estimateSocFromOcv };
}`,
    naiveCode: `function calibrateBatterySocOcvCurve(cellReadings, minMvPerPct) {
  const s = cellReadings.slice().sort((a, b) => a.socPct - b.socPct);
  const table = [];
  let sse = 0;
  for (let i = 0; i < s.length; i++) {
    let v = s[i].ocvMv;
    if (i > 0) v = Math.max(v, table[i - 1].ocvMv + minMvPerPct * (s[i].socPct - s[i - 1].socPct));
    table.push({ socPct: s[i].socPct, ocvMv: v });
    sse += s[i].cycleWeight * (v - s[i].ocvMv) ** 2;
  }
  return { table, totalWeightedSqError: sse, estimateSocFromOcv: () => 0 };
}`,
    verifierSource: `((calibrateBatterySocOcvCurve, near) => {
      // soc = [10, 30, 50], minMvPerPct = 2 => offsets [0, 40, 80]
      // s=10: (3390, w=1) + (3410, w=1) => (w=2, mean=3400, withinSse = 100+100 = 200)
      // s=30: (3410, w=2) => z = 3370
      // s=50: (3420, w=2) => z = 3340
      // Pool all 3 z = [3400, 3370, 3340] => zHat = 3370 => ocv = [3370, 3410, 3450]!
      // Raw SSE: at s=10: (3370-3390)^2 + (3370-3410)^2 = 400 + 1600 = 2000; at s=30: 0; at s=50: 2*(3450-3420)^2 = 1800 => 3800!
      const readings = [
        { socPct: 30, ocvMv: 3410, cycleWeight: 2 },
        { socPct: 10, ocvMv: 3390, cycleWeight: 1 },
        { socPct: 50, ocvMv: 3420, cycleWeight: 2 },
        { socPct: 10, ocvMv: 3410, cycleWeight: 1 },
      ];
      const r1 = calibrateBatterySocOcvCurve(readings, 2);
      const exp = [3370, 3410, 3450];
      if (!r1 || r1.table.length !== 3) throw new Error('[TiedCovariateOrPythagoreanSseBug] Expected 3 unique SOC levels');
      for (let i = 0; i < 3; i++) {
        if (!near(r1.table[i].ocvMv, exp[i])) throw new Error('[MyopicClampingOrL2Suboptimal] Battery OCV wrong');
      }
      if (!near(r1.totalWeightedSqError, 3800, 1e-4)) {
        throw new Error('[TiedCovariateOrPythagoreanSseBug] Expected SSE 3800, got ' + r1.totalWeightedSqError);
      }
      if (!near(r1.estimateSocFromOcv(3390), 20) || r1.estimateSocFromOcv(3000) !== 10 || r1.estimateSocFromOcv(4200) !== 50) {
        throw new Error('[MonotonicityOrInterpolationViolation] Inverse SOC lookup failed');
      }

      const N = 45000;
      const big = new Array(N);
      for (let i = 0; i < N; i++) big[i] = { socPct: (i / N) * 100, ocvMv: 4000 - i * 0.01, cycleWeight: 1 };
      const r2 = calibrateBatterySocOcvCurve(big, 1.5);
      let s = 0;
      for (let q = 0; q < 30000; q++) s += r2.estimateSocFromOcv(3900 + (q % 200));
      if (!Number.isFinite(s) || s <= 0) throw new Error('[MonotonicityOrInterpolationViolation] Scale inverse SOC failed');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 9: Credit-Score Non-Increasing Delinquency Band Merger (`credit-score-delinquency-band-bucketer`)
  // ---------------------------------------------------------------------------
  {
    id: 'credit-score-delinquency-band-bucketer',
    fnName: 'buildMonotonicCreditRiskBands',
    spec: [
      'Implement `buildMonotonicCreditRiskBands(borrowerBuckets, minFloorPd, maxCeilPd)` in JavaScript (`borrowerBuckets`: non-empty array of up to `45,000` objects `{ score: number, exposures: number, defaults: number }` with `exposures > 0` and `0 <= defaults <= exposures`, unsorted and potentially containing duplicate `score`s; `0 < minFloorPd < maxCeilPd < 1`).',
      '1. Higher credit scores imply **lower or equal** probability of default (`maxCeilPd >= pd(s_0) >= pd(s_1) >= ... >= pd(s_{M-1}) >= minFloorPd` over unique sorted scores `s_0 < s_1 < ... < s_{M-1}`).',
      '2. Fit `pd(s)` minimizing total exposure-weighted squared error `sum_{b} b.exposures * (pd(b.score) - (b.defaults / b.exposures))^2` evaluated across **all original `borrowerBuckets`** subject to (1) and `pd(s) === pd(s\')` when `s === s\'`.',
      '3. Coalesce maximal contiguous runs of unique scores whose `fittedPd` values differ by `<= 1e-11` into merged rating bands `{ minScore: number, maxScore: number, totalExposures: number, fittedPd: number }`.',
      'Return `{ bands: Array<...>, totalWeightedSqError: number }`.',
    ].join('\n'),
    oracleCode: `function buildMonotonicCreditRiskBands(borrowerBuckets, minFloorPd, maxCeilPd) {
  const sorted = borrowerBuckets.slice().sort((a, b) => a.score - b.score);
  const levels = [];
  for (let i = 0; i < sorted.length; i++) {
    const b = sorted[i];
    const r = b.defaults / b.exposures;
    const wy = b.defaults;
    const wy2 = b.exposures * r * r;
    if (levels.length && levels[levels.length - 1].s === b.score) {
      const top = levels[levels.length - 1];
      top.sumW += b.exposures;
      top.sumWy += wy;
      top.sumWy2 += wy2;
    } else {
      levels.push({ s: b.score, sumW: b.exposures, sumWy: wy, sumWy2: wy2 });
    }
  }

  const M = levels.length;
  // Non-increasing => negate sumWy, run non-decreasing PAVA, negate back & clamp!
  const blocks = [];
  for (let i = 0; i < M; i++) {
    blocks.push({ start: i, end: i, sumW: levels[i].sumW, sumWy: -levels[i].sumWy });
    while (blocks.length >= 2) {
      const b = blocks[blocks.length - 1], a = blocks[blocks.length - 2];
      if (a.sumWy / a.sumW >= b.sumWy / b.sumW) {
        blocks.pop();
        a.end = b.end; a.sumW += b.sumW; a.sumWy += b.sumWy;
      } else break;
    }
  }

  let totalWeightedSqError = 0;
  const bands = [];

  for (const b of blocks) {
    let pd = -b.sumWy / b.sumW;
    if (pd < minFloorPd) pd = minFloorPd;
    if (pd > maxCeilPd) pd = maxCeilPd;
    let bandExp = 0;
    for (let k = b.start; k <= b.end; k++) {
      const lv = levels[k];
      bandExp += lv.sumW;
      totalWeightedSqError += lv.sumWy2 - 2 * pd * lv.sumWy + pd * pd * lv.sumW;
    }
    const minScore = levels[b.start].s;
    const maxScore = levels[b.end].s;
    const prev = bands[bands.length - 1];
    if (prev && Math.abs(prev.fittedPd - pd) <= 1e-11) {
      prev.maxScore = maxScore;
      prev.totalExposures += bandExp;
    } else {
      bands.push({ minScore, maxScore, totalExposures: bandExp, fittedPd: pd });
    }
  }

  return { bands, totalWeightedSqError };
}`,
    naiveCode: `function buildMonotonicCreditRiskBands(borrowerBuckets, minFloorPd, maxCeilPd) {
  const s = borrowerBuckets.slice().sort((a, b) => a.score - b.score);
  let cur = maxCeilPd, sse = 0;
  const bands = s.map(b => {
    cur = Math.max(minFloorPd, Math.min(cur, b.defaults / b.exposures));
    sse += b.exposures * (cur - b.defaults / b.exposures) ** 2;
    return { minScore: b.score, maxScore: b.score, totalExposures: b.exposures, fittedPd: cur };
  });
  return { bands, totalWeightedSqError: sse };
}`,
    verifierSource: `((buildMonotonicCreditRiskBands, near) => {
      // score 500: (exp=10, def=9 => 0.90) -> clamped to maxCeilPd = 0.50!
      // score 600: (exp=10, def=1 => 0.10) + (exp=10, def=3 => 0.30) => (exp=20, def=4 => 0.20, withinSse = 10*0.01 + 10*0.01 = 0.20)
      // score 650: (exp=20, def=8 => 0.40) -> violates non-increasing (0.20 < 0.40) -> pools {600, 650}: (4+8)/40 = 0.30!
      // score 750: (exp=10, def=0 => 0.0) and score 800: (exp=10, def=0 => 0.0) -> both clamped to minFloorPd = 0.01 and coalesced into [750, 800]!
      const buckets = [
        { score: 650, exposures: 20, defaults: 8 },
        { score: 500, exposures: 10, defaults: 9 },
        { score: 600, exposures: 10, defaults: 1 },
        { score: 800, exposures: 10, defaults: 0 },
        { score: 750, exposures: 10, defaults: 0 },
        { score: 600, exposures: 10, defaults: 3 },
      ];
      const r1 = buildMonotonicCreditRiskBands(buckets, 0.01, 0.50);
      if (!r1 || !Array.isArray(r1.bands) || r1.bands.length !== 3) {
        throw new Error('[MonotonicityOrInterpolationViolation] Expected 3 coalesced bands, got ' + JSON.stringify(r1));
      }
      if (
        r1.bands[0].minScore !== 500 || !near(r1.bands[0].fittedPd, 0.50) ||
        r1.bands[1].minScore !== 600 || r1.bands[1].maxScore !== 650 || !near(r1.bands[1].fittedPd, 0.30) ||
        r1.bands[2].minScore !== 750 || r1.bands[2].maxScore !== 800 || !near(r1.bands[2].fittedPd, 0.01)
      ) {
        throw new Error('[MyopicClampingOrL2Suboptimal] Band parameters wrong: ' + JSON.stringify(r1.bands));
      }
      // Raw SSE: 500: 10*(0.5-0.9)^2 = 1.6; 600: 10*(0.3-0.1)^2 + 10*(0.3-0.3)^2 = 0.4; 650: 20*(0.3-0.4)^2 = 0.2; 750&800: 20*(0.01)^2 = 0.002 => 2.202!
      if (!near(r1.totalWeightedSqError, 2.202)) {
        throw new Error('[TiedCovariateOrPythagoreanSseBug] Expected raw SSE 2.202, got ' + r1.totalWeightedSqError);
      }

      const N = 45000;
      const big = new Array(N);
      for (let i = 0; i < N; i++) big[i] = { score: 300 + i * 0.01, exposures: 100, defaults: Math.min(99, 1 + Math.floor(i / 500)) };
      const r2 = buildMonotonicCreditRiskBands(big, 0.005, 0.80);
      if (r2.bands.length !== 1) throw new Error('[MyopicClampingOrL2Suboptimal] Increasing raw defaults must pool to 1 band');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 10: Progressive Marginal Tax Schedule Regularizer & Tax Integral (`progressive-tax-marginal-schedule-regularizer`)
  // ---------------------------------------------------------------------------
  {
    id: 'progressive-tax-marginal-schedule-regularizer',
    fnName: 'regularizeMarginalTaxSchedule',
    spec: [
      'Implement `regularizeMarginalTaxSchedule(bracketProposals, maxRateBps)` in JavaScript (`bracketProposals`: non-empty array of up to `45,000` objects `{ incomeThreshold: number, proposedBps: number, taxBaseWeight: number }` with `incomeThreshold >= 0` [guaranteed to include `0`], `taxBaseWeight > 0`, unsorted with potential duplicate `incomeThreshold`s; `0 < maxRateBps <= 10000` basis points where `10000 bps = 100%`).',
      '1. Over unique sorted thresholds `0 === t_0 < t_1 < ... < t_{M-1}`, fit non-decreasing marginal rates `0 <= rateBps(t_0) <= rateBps(t_1) <= ... <= rateBps(t_{M-1}) <= maxRateBps` minimizing `sum_{p} p.taxBaseWeight * (rateBps(p.incomeThreshold) - p.proposedBps)^2` across **all original `bracketProposals`**.',
      '2. Define total tax liability on `income >= 0` as the piecewise-constant integral applying `rateBps(t_k) / 10000` to the slice of income inside `[t_k, t_{k + 1})` (and `rateBps(t_{M - 1}) / 10000` to `income >= t_{M - 1}`).',
      'Return `{ brackets: Array<{ incomeThreshold: number, rateBps: number }>, totalWeightedSqError: number, computeTaxLiability(income): number }` (supporting 30,000+ `computeTaxLiability` queries in O(log M) time per query).',
    ].join('\n'),
    oracleCode: `function regularizeMarginalTaxSchedule(bracketProposals, maxRateBps) {
  const sorted = bracketProposals.slice().sort((a, b) => a.incomeThreshold - b.incomeThreshold);
  const levels = [];
  for (let i = 0; i < sorted.length; i++) {
    const p = sorted[i];
    const wy = p.taxBaseWeight * p.proposedBps;
    const wy2 = wy * p.proposedBps;
    if (levels.length && levels[levels.length - 1].t === p.incomeThreshold) {
      const top = levels[levels.length - 1];
      top.sumW += p.taxBaseWeight;
      top.sumWy += wy;
      top.sumWy2 += wy2;
    } else {
      levels.push({ t: p.incomeThreshold, sumW: p.taxBaseWeight, sumWy: wy, sumWy2: wy2 });
    }
  }

  const M = levels.length;
  const blocks = [];
  for (let i = 0; i < M; i++) {
    blocks.push({ start: i, end: i, sumW: levels[i].sumW, sumWy: levels[i].sumWy });
    while (blocks.length >= 2) {
      const b = blocks[blocks.length - 1], a = blocks[blocks.length - 2];
      if (a.sumWy / a.sumW >= b.sumWy / b.sumW) {
        blocks.pop();
        a.end = b.end; a.sumW += b.sumW; a.sumWy += b.sumWy;
      } else break;
    }
  }

  const ts = new Float64Array(M);
  const rs = new Float64Array(M);
  const cumTax = new Float64Array(M);
  const brackets = new Array(M);
  let totalWeightedSqError = 0;

  for (const b of blocks) {
    let r = b.sumWy / b.sumW;
    if (r < 0) r = 0;
    if (r > maxRateBps) r = maxRateBps;
    for (let k = b.start; k <= b.end; k++) {
      const lv = levels[k];
      ts[k] = lv.t;
      rs[k] = r;
      brackets[k] = { incomeThreshold: lv.t, rateBps: r };
      totalWeightedSqError += lv.sumWy2 - 2 * r * lv.sumWy + r * r * lv.sumW;
    }
  }

  for (let k = 1; k < M; k++) {
    cumTax[k] = cumTax[k - 1] + (ts[k] - ts[k - 1]) * (rs[k - 1] / 10000);
  }

  function computeTaxLiability(income) {
    if (income <= 0) return 0;
    let lo = 0, hi = M - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >>> 1;
      if (ts[mid] <= income) lo = mid;
      else hi = mid - 1;
    }
    return cumTax[lo] + (income - ts[lo]) * (rs[lo] / 10000);
  }

  return { brackets, totalWeightedSqError, computeTaxLiability };
}`,
    naiveCode: `function regularizeMarginalTaxSchedule(bracketProposals, maxRateBps) {
  const s = bracketProposals.slice().sort((a, b) => a.incomeThreshold - b.incomeThreshold);
  let hi = 0, sse = 0;
  const brackets = s.map(p => {
    hi = Math.min(maxRateBps, Math.max(hi, p.proposedBps));
    sse += p.taxBaseWeight * (hi - p.proposedBps) ** 2;
    return { incomeThreshold: p.incomeThreshold, rateBps: hi };
  });
  return { brackets, totalWeightedSqError: sse, computeTaxLiability: () => 0 };
}`,
    verifierSource: `((regularizeMarginalTaxSchedule, near) => {
      // t=0: (1000, w=1) + (2000, w=1) => (w=2, mean=1500, withinSse = 500000)
      // t=50000: (500, w=2) -> pools with t=0 => (3000+1000)/4 = 1000 bps (10%)!
      // t=100000: (6000, w=1) -> clamped to maxRateBps = 4000 bps (40%)!
      // Tax at 120000: 0..50000 @ 10% (5000) + 50000..100000 @ 10% (5000) + 100000..120000 @ 40% (8000) = 18000!
      const props = [
        { incomeThreshold: 50000, proposedBps: 500, taxBaseWeight: 2 },
        { incomeThreshold: 0, proposedBps: 1000, taxBaseWeight: 1 },
        { incomeThreshold: 100000, proposedBps: 6000, taxBaseWeight: 1 },
        { incomeThreshold: 0, proposedBps: 2000, taxBaseWeight: 1 },
      ];
      const r1 = regularizeMarginalTaxSchedule(props, 4000);
      const exp = [1000, 1000, 4000];
      if (!r1 || r1.brackets.length !== 3) throw new Error('[TiedCovariateOrPythagoreanSseBug] Expected 3 brackets');
      for (let i = 0; i < 3; i++) {
        if (!near(r1.brackets[i].rateBps, exp[i])) throw new Error('[MyopicClampingOrL2Suboptimal] Wrong rateBps');
      }
      // Raw SSE: t=0: 0 + 1000^2 = 1e6; t=50k: 2*500^2 = 5e5; t=100k: 2000^2 = 4e6 => 5.5e6!
      if (!near(r1.totalWeightedSqError, 5500000, 1e-2)) {
        throw new Error('[TiedCovariateOrPythagoreanSseBug] Expected SSE 5500000, got ' + r1.totalWeightedSqError);
      }
      if (!near(r1.computeTaxLiability(120000), 18000)) {
        throw new Error('[MonotonicityOrInterpolationViolation] Tax integral expected 18000, got ' + r1.computeTaxLiability(120000));
      }

      const N = 45000;
      const big = new Array(N);
      for (let i = 0; i < N; i++) big[i] = { incomeThreshold: i * 100, proposedBps: (N - i) * 0.08, taxBaseWeight: 1 };
      const r2 = regularizeMarginalTaxSchedule(big, 5000);
      let s = 0;
      for (let q = 0; q < 30000; q++) s += r2.computeTaxLiability(q * 150 + 50);
      if (!Number.isFinite(s) || s <= 0) throw new Error('[MonotonicityOrInterpolationViolation] Scale tax liability failed');
      return true;
    })`,
  },
];
