// Tasks 6-10 for lemire-monotonic-deque-window (strictly disjoint from Wind-Turbine Gust Turbulence & Cryogenic Cold-Storage Thermal Drift calibration domains).

export const TASKS_B = [
  // ---------------------------------------------------------------------------
  // Task 6: Delayed-Range Hazard-Blocked Hop DP (`bounded-hop-dp-min-cost-path`)
  // ---------------------------------------------------------------------------
  {
    id: 'bounded-hop-dp-min-cost-path',
    fnName: 'solveBoundedHopMinCost',
    spec: [
      'Implement `solveBoundedHopMinCost(nodeCosts, blockedFlags, minHop, maxHop)` in JavaScript to find the minimum-cost hop sequence from index `0` to index `n - 1` (`1 <= minHop <= maxHop`).',
      '- `nodeCosts`: non-empty array of positive integers (`n = nodeCosts.length`), `blockedFlags`: boolean array of length `n` (`blockedFlags[0] === false`).',
      '- Transition Rule: Starting at index `0` (initial cost `nodeCosts[0]`), from any unblocked index `j` you may hop forward to any unblocked index `i` (`!blockedFlags[i]`) satisfying `minHop <= i - j <= maxHop`, paying `+ nodeCosts[i]`.',
      '- If index `n - 1` is unreachable (or `blockedFlags[n - 1] === true`), return `{ minTotalCost: null, hopCount: 0, lastPredecessor: -1 }`.',
      '- Otherwise return `{ minTotalCost: number, hopCount: number, lastPredecessor: number }`, where `lastPredecessor` is the penultimate node index `j` immediately preceding `n - 1` (`-1` when `n === 1`). Tie-Breaking: if multiple optimal predecessors `j` in `[n - 1 - maxHop, n - 1 - minHop]` achieve the same minimum cumulative cost into `n - 1`, pick the **largest** predecessor index `j` (shortest final hop), and compute `hopCount` along the path where every intermediate node also breaks equal-cost predecessor ties by **largest** predecessor index `j`.',
    ].join('\n'),
    oracleCode: `function solveBoundedHopMinCost(nodeCosts, blockedFlags, minHop, maxHop) {
  const n = nodeCosts.length;
  if (n === 1) {
    return blockedFlags[0]
      ? { minTotalCost: null, hopCount: 0, lastPredecessor: -1 }
      : { minTotalCost: nodeCosts[0], hopCount: 0, lastPredecessor: -1 };
  }
  if (blockedFlags[0] || blockedFlags[n - 1]) {
    return { minTotalCost: null, hopCount: 0, lastPredecessor: -1 };
  }
  const dp = new Array(n).fill(Infinity);
  const hops = new Array(n).fill(0);
  const prev = new Array(n).fill(-1);
  dp[0] = nodeCosts[0];

  const q = []; // stores indices j with strictly increasing dp[j] (ties broken by newer/larger j via >= pop!)
  let h = 0;

  for (let i = 1; i < n; i++) {
    const enterIdx = i - minHop;
    if (enterIdx >= 0 && !blockedFlags[enterIdx] && dp[enterIdx] < Infinity) {
      while (q.length > h && dp[q[q.length - 1]] >= dp[enterIdx]) {
        q.pop();
      }
      q.push(enterIdx);
    }
    const minValid = i - maxHop;
    while (h < q.length && q[h] < minValid) {
      h = h + 1;
    }
    if (!blockedFlags[i] && h < q.length) {
      const bestJ = q[h];
      dp[i] = dp[bestJ] + nodeCosts[i];
      hops[i] = hops[bestJ] + 1;
      prev[i] = bestJ;
    }
  }
  if (dp[n - 1] === Infinity) return { minTotalCost: null, hopCount: 0, lastPredecessor: -1 };
  return { minTotalCost: dp[n - 1], hopCount: hops[n - 1], lastPredecessor: prev[n - 1] };
}`,
    naiveCode: `function solveBoundedHopMinCost(nodeCosts, blockedFlags, minHop, maxHop) {
  const n = nodeCosts.length;
  const dp = new Array(n).fill(Infinity), hops = new Array(n).fill(0), prev = new Array(n).fill(-1);
  dp[0] = nodeCosts[0];
  for (let i = 1; i < n; i++) {
    if (blockedFlags[i]) continue;
    for (let j = Math.max(0, i - maxHop); j <= i - minHop; j++) {
      if (!blockedFlags[j] && dp[j] + nodeCosts[i] <= dp[i]) {
        dp[i] = dp[j] + nodeCosts[i];
        hops[i] = hops[j] + 1;
        prev[i] = j;
      }
    }
  }
  return dp[n - 1] === Infinity
    ? { minTotalCost: null, hopCount: 0, lastPredecessor: -1 }
    : { minTotalCost: dp[n - 1], hopCount: hops[n - 1], lastPredecessor: prev[n - 1] };
}`,
    verifierSource: `((solveBoundedHopMinCost) => {
      // 1. Delayed minHop=2 skips immediate neighbor j=i-1 + equal-cost tie picks largest j!
      // costs = [10, 1, 5, 5, 20], blocked=[F,F,F,F,F], minHop=2, maxHop=4:
      // dp[0]=10; i=1: enter=-1 -> Inf; i=2: enter=0 -> dp[2]=15(j=0); i=3: enter=1(Inf) -> dp[3]=15(j=0);
      // i=4: enter=2(dp=15), q has [0(10), 2(15)] -> wait: maxHop=2 so at i=4, valid j in [2..2] -> only j=2!
      // Test tie at i=4 with maxHop=3, costs=[100, 1, 5, 5, 20] where 0->2(105) and 0->3(105), then i=5(minHop=2, maxHop=3) sees j=2(105) and j=3(105) -> MUST pick largest j=3!
      const r1 = solveBoundedHopMinCost([100, 1, 5, 5, 99, 20], [false, false, false, false, false, false], 2, 3);
      if (r1.minTotalCost !== 125 || r1.lastPredecessor !== 3 || r1.hopCount !== 2) {
        throw new Error('[DuplicateOrBoundary] Delayed hop / tie-break failed: ' + JSON.stringify(r1));
      }
      // 2. Unreachable due to blocked island:
      const r2 = solveBoundedHopMinCost([1, 1, 1, 1, 1], [false, true, true, true, false], 1, 3);
      if (r2.minTotalCost !== null) throw new Error('[DuplicateOrBoundary] Blocked unreachable failed');

      // 3. Scale: N=45,000, minHop=1, maxHop=15,000 with strictly increasing nodeCosts -> dp strictly increasing -> deque stays full at 15,000!
      const N = 45000;
      const costs = new Array(N).fill(10);
      const blk = new Array(N).fill(false);
      const r3 = solveBoundedHopMinCost(costs, blk, 1, 15000);
      // 0 -> 15000 -> 30000 -> 44999 = 3 hops, 4 nodes * 10 = 40, lastPredecessor = 30000?
      // Wait: at i=44999, valid predecessors j in [29999 .. 44998]:
      // dp[29999]: 0 -> 15000 (dp=20) -> 29999 (dp=30), AND dp[30000]: 0 -> 15000 (dp=20) -> 30000 (dp=30)!!
      // Both j=29999 and j=30000 have dp=30 (2 hops)! Largest j with dp=30 in [29999..44998] is j=30000!!
      if (r3.minTotalCost !== 40 || r3.hopCount !== 3 || r3.lastPredecessor !== 30000) {
        throw new Error('[ScaleValueMismatch] 45k DP failed: ' + JSON.stringify(r3));
      }
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 7: Circular Ring-Buffer Bounded-Span Maximum Subarray Sum (`circular-ring-bounded-subarray-sum`)
  // ---------------------------------------------------------------------------
  {
    id: 'circular-ring-bounded-subarray-sum',
    fnName: 'maxCircularBoundedSubarraySum',
    spec: [
      'Implement `maxCircularBoundedSubarraySum(ringValues, maxSpanW)` in JavaScript for a circular ring buffer of signed integers.',
      '- `ringValues`: non-empty circular array of signed integers (`n = ringValues.length`, values may be all negative, mixed, or positive), `1 <= maxSpanW <= n` integer.',
      '- Consider all **non-empty** contiguous circular slices of length `len` (`1 <= len <= maxSpanW`) starting at any index `start` (`0 <= start < n`) and wrapping modulo `n`: `sum(start, len) = sum_{k=0..len-1} ringValues[(start + k) % n]`.',
      '- Find the maximum `sum(start, len)`. Tie-Breaking: among slices achieving the maximum sum, prefer the **shortest `len`**, and then the **smallest `start` index** (`0 <= start < n`).',
      '- Return `{ maxSum: number, startIndex: number, spanLength: number }`.',
    ].join('\n'),
    oracleCode: `function maxCircularBoundedSubarraySum(ringValues, maxSpanW) {
  const n = ringValues.length;
  const m = n + maxSpanW;
  const P = new Array(m + 1);
  P[0] = 0;
  for (let i = 0; i < m; i++) {
    P[i + 1] = P[i] + ringValues[i % n];
  }

  // Increasing monotonic deque of prefix indices s in [r - maxSpanW .. r - 1].
  // Because ties prefer SHORTEST len (LARGEST s!), equal P[s] at a larger s strictly dominates an older equal P[s] -> pop while >= P[enter]!
  const q = [];
  let h = 0;
  let bestSum = -Infinity, bestStart = n, bestLen = Infinity;

  for (let r = 1; r <= m; r++) {
    const enter = r - 1;
    if (enter < n) {
      while (q.length > h && P[q[q.length - 1]] >= P[enter]) {
        q.pop();
      }
      q.push(enter);
    }
    while (h < q.length && r - q[h] > maxSpanW) {
      h = h + 1;
    }
    if (h < q.length) {
      const s = q[h];
      const candSum = P[r] - P[s];
      const candLen = r - s;
      if (
        candSum > bestSum ||
        (candSum === bestSum && (candLen < bestLen || (candLen === bestLen && s < bestStart)))
      ) {
        bestSum = candSum;
        bestStart = s;
        bestLen = candLen;
      }
    }
  }
  return { maxSum: bestSum, startIndex: bestStart, spanLength: bestLen };
}`,
    naiveCode: `function maxCircularBoundedSubarraySum(ringValues, maxSpanW) {
  const n = ringValues.length;
  let bestSum = -Infinity, bestStart = 0, bestLen = 1;
  for (let s = 0; s < n; s++) {
    let cur = 0;
    for (let l = 1; l <= maxSpanW; l++) {
      cur += ringValues[(s + l - 1) % n];
      if (cur > bestSum || (cur === bestSum && (l < bestLen || (l === bestLen && s < bestStart)))) {
        bestSum = cur; bestStart = s; bestLen = l;
      }
    }
  }
  return { maxSum: bestSum, startIndex: bestStart, spanLength: bestLen };
}`,
    verifierSource: `((maxCircularBoundedSubarraySum) => {
      // 1. Wrap-around slice [4, 0, 1]:
      const r1 = maxCircularBoundedSubarraySum([8, 9, -25, -10, 12], 3);
      if (r1.maxSum !== 29 || r1.startIndex !== 4 || r1.spanLength !== 3) {
        throw new Error('[DuplicateOrBoundary] Wrap-around failed: ' + JSON.stringify(r1));
      }
      // 2. All-negative array (must NOT return 0 for empty slice!):
      const r2 = maxCircularBoundedSubarraySum([-9, -4, -7, -4], 3);
      if (r2.maxSum !== -4 || r2.startIndex !== 1 || r2.spanLength !== 1) {
        throw new Error('[DuplicateOrBoundary] All-negative failed: ' + JSON.stringify(r2));
      }
      // 3. Zero-padding tie prefers shortest spanLength!
      const r3 = maxCircularBoundedSubarraySum([0, 10, 0], 3);
      if (r3.maxSum !== 10 || r3.spanLength !== 1 || r3.startIndex !== 1) {
        throw new Error('[DuplicateOrBoundary] Shortest-length tie failed: ' + JSON.stringify(r3));
      }

      // 4. Scale: N=45,000, W=15,000 all +2 except wrap seam -> P strictly increasing keeps deque at size 15,000!
      const N = 45000, W = 15000;
      const big = new Array(N).fill(2);
      big[N - 2] = 50;
      big[N - 1] = 50;
      big[0] = 50;
      const r4 = maxCircularBoundedSubarraySum(big, W);
      // Max sum of length 15,000 includes all three 50s + 14,997 twos = 150 + 29994 = 30144; earliest startIndex including [N-2, N-1, 0] is N - W + 1 = 30001!
      if (r4.maxSum !== 30144 || r4.spanLength !== W || r4.startIndex !== N - W + 1) {
        throw new Error('[ScaleValueMismatch] 45k circular failed: ' + JSON.stringify(r4));
      }
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 8: 2D Matrix Separable Sliding-Window Range Scanner (`matrix-2d-sliding-range-scanner`)
  // ---------------------------------------------------------------------------
  {
    id: 'matrix-2d-sliding-range-scanner',
    fnName: 'scan2dSlidingWindowRanges',
    spec: [
      'Implement `scan2dSlidingWindowRanges(matrix, winRows, winCols, maxRangeLimit)` in JavaScript for 2D wafer/surface Metrology flatness inspection.',
      '- `matrix`: `rows x cols` 2D array of numbers (`1 <= winRows <= rows`, `1 <= winCols <= cols`).',
      '- For every valid `winRows x winCols` sub-rectangle anchored at top-left `(r, c)` (`0 <= r <= rows - winRows`, `0 <= c <= cols - winCols`), define `range(r, c) = subMax(r, c) - subMin(r, c)`.',
      '- Compute:',
      '  * `passCount`: number of placements `(r, c)` satisfying `range(r, c) <= maxRangeLimit`.',
      '  * `minRange`: minimum `range(r, c)` across all placements.',
      '  * `maxRange`: maximum `range(r, c)` across all placements.',
      '  * `flattestRow`, `flattestCol`: top-left coordinates `(r, c)` achieving `minRange`, breaking ties by smallest `r` and then smallest `c`.',
      '- Return `{ passCount, minRange, maxRange, flattestRow, flattestCol }`.',
    ].join('\n'),
    oracleCode: `function scan2dSlidingWindowRanges(matrix, winRows, winCols, maxRangeLimit) {
  const R = matrix.length, C = matrix[0].length;
  const outC = C - winCols + 1;
  const outR = R - winRows + 1;

  const rowMax = Array.from({ length: R }, () => new Array(outC));
  const rowMin = Array.from({ length: R }, () => new Array(outC));

  for (let r = 0; r < R; r++) {
    const row = matrix[r];
    const qHi = [], qLo = [];
    let hHi = 0, hLo = 0;
    for (let c = 0; c < C; c++) {
      const v = row[c];
      const cut = c - winCols;
      while (hHi < qHi.length && qHi[hHi].idx <= cut) hHi = hHi + 1;
      while (hLo < qLo.length && qLo[hLo].idx <= cut) hLo = hLo + 1;
      while (qHi.length > hHi && qHi[qHi.length - 1].v <= v) qHi.pop();
      while (qLo.length > hLo && qLo[qLo.length - 1].v >= v) qLo.pop();
      qHi.push({ idx: c, v });
      qLo.push({ idx: c, v });
      if (c >= winCols - 1) {
        const oc = c - winCols + 1;
        rowMax[r][oc] = qHi[hHi].v;
        rowMin[r][oc] = qLo[hLo].v;
      }
    }
  }

  let passCount = 0, minRange = Infinity, maxRange = -Infinity;
  let flattestRow = 0, flattestCol = 0;
  const colMaxGrid = Array.from({ length: outR }, () => new Array(outC));
  const colMinGrid = Array.from({ length: outR }, () => new Array(outC));

  for (let oc = 0; oc < outC; oc++) {
    const qHi = [], qLo = [];
    let hHi = 0, hLo = 0;
    for (let r = 0; r < R; r++) {
      const vHi = rowMax[r][oc], vLo = rowMin[r][oc];
      const cut = r - winRows;
      while (hHi < qHi.length && qHi[hHi].idx <= cut) hHi = hHi + 1;
      while (hLo < qLo.length && qLo[hLo].idx <= cut) hLo = hLo + 1;
      while (qHi.length > hHi && qHi[qHi.length - 1].v <= vHi) qHi.pop();
      while (qLo.length > hLo && qLo[qLo.length - 1].v >= vLo) qLo.pop();
      qHi.push({ idx: r, v: vHi });
      qLo.push({ idx: r, v: vLo });
      if (r >= winRows - 1) {
        const orow = r - winRows + 1;
        colMaxGrid[orow][oc] = qHi[hHi].v;
        colMinGrid[orow][oc] = qLo[hLo].v;
      }
    }
  }

  for (let r = 0; r < outR; r++) {
    for (let c = 0; c < outC; c++) {
      const rng = colMaxGrid[r][c] - colMinGrid[r][c];
      if (rng <= maxRangeLimit) passCount = passCount + 1;
      if (rng > maxRange) maxRange = rng;
      if (rng < minRange) {
        minRange = rng;
        flattestRow = r;
        flattestCol = c;
      }
    }
  }
  return { passCount, minRange, maxRange, flattestRow, flattestCol };
}`,
    naiveCode: `function scan2dSlidingWindowRanges(matrix, winRows, winCols, maxRangeLimit) {
  const R = matrix.length, C = matrix[0].length;
  let passCount = 0, minRange = Infinity, maxRange = -Infinity, flattestRow = 0, flattestCol = 0;
  for (let r = 0; r <= R - winRows; r++) {
    for (let c = 0; c <= C - winCols; c++) {
      let hi = -Infinity, lo = Infinity;
      for (let i = 0; i < winRows; i++) {
        for (let j = 0; j < winCols; j++) {
          const v = matrix[r + i][c + j];
          if (v > hi) hi = v;
          if (v < lo) lo = v;
        }
      }
      const rng = hi - lo;
      if (rng <= maxRangeLimit) passCount++;
      if (rng > maxRange) maxRange = rng;
      if (rng < minRange) { minRange = rng; flattestRow = r; flattestCol = c; }
    }
  }
  return { passCount, minRange, maxRange, flattestRow, flattestCol };
}`,
    verifierSource: `((scan2dSlidingWindowRanges) => {
      const g1 = [
        [5, 7, 6, 15],
        [6, 5, 7, 14],
        [10, 6, 6, 7],
      ];
      const r1 = scan2dSlidingWindowRanges(g1, 2, 3, 5);
      if (r1.passCount !== 2 || r1.minRange !== 2 || r1.maxRange !== 10 || r1.flattestRow !== 0 || r1.flattestCol !== 0) {
        throw new Error('[DuplicateOrBoundary] Small 2D failed: ' + JSON.stringify(r1));
      }

      const R = 360, C = 360, WR = 125, WC = 125;
      const grid = Array.from({ length: R }, (_, r) => {
        const row = new Array(C);
        for (let c = 0; c < C; c++) row[c] = 20000 - r * 3 - c * 2;
        return row;
      });
      for (let r = 180; r < 180 + WR; r++) {
        for (let c = 195; c < 195 + WC; c++) grid[r][c] = 42;
      }
      const r2 = scan2dSlidingWindowRanges(grid, WR, WC, 0);
      if (r2.minRange !== 0 || r2.passCount !== 1 || r2.flattestRow !== 180 || r2.flattestCol !== 195) {
        throw new Error('[ScaleValueMismatch] 360x360 failed: ' + JSON.stringify(r2));
      }
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 9: Two-Pointer Product-Cost Bounded Longest Subarray (`product-budget-longest-calm-subarray`)
  // ---------------------------------------------------------------------------
  {
    id: 'product-budget-longest-calm-subarray',
    fnName: 'findLongestProductBoundedSubarray',
    spec: [
      'Implement `findLongestProductBoundedSubarray(measurements, productBudget)` in JavaScript for manufacturing line stability auditing (`productBudget >= 0` number).',
      '- `measurements`: array of numbers.',
      '- For any non-empty contiguous subarray `measurements[start .. end]` (`0 <= start <= end < measurements.length`, `len = end - start + 1`), define its instability product as `len * (max_{start <= k <= end} measurements[k] - min_{start <= k <= end} measurements[k])`.',
      '- Find the maximum `len` whose instability product is `<= productBudget`, breaking ties in favor of the **smallest `start` index** (return `{ maxLength: 0, startIndex: -1, endIndex: -1 }` if `measurements` is empty).',
      '- Return `{ maxLength: number, startIndex: number, endIndex: number }`.',
    ].join('\n'),
    oracleCode: `function findLongestProductBoundedSubarray(measurements, productBudget) {
  const n = measurements.length;
  if (n === 0) return { maxLength: 0, startIndex: -1, endIndex: -1 };
  const maxQ = [], minQ = [];
  let maxH = 0, minH = 0, left = 0;
  let bestLen = 0, bestStart = -1, bestEnd = -1;

  for (let right = 0; right < n; right++) {
    const v = measurements[right];
    while (maxQ.length > maxH && maxQ[maxQ.length - 1].v <= v) maxQ.pop();
    while (minQ.length > minH && minQ[minQ.length - 1].v >= v) minQ.pop();
    maxQ.push({ idx: right, v });
    minQ.push({ idx: right, v });

    while (left <= right) {
      const span = right - left + 1;
      const diff = maxQ[maxH].v - minQ[minH].v;
      if (span * diff <= productBudget) break;
      left = left + 1;
      while (maxH < maxQ.length && maxQ[maxH].idx < left) maxH = maxH + 1;
      while (minH < minQ.length && minQ[minH].idx < left) minH = minH + 1;
    }

    const len = right - left + 1;
    if (len > bestLen) {
      bestLen = len;
      bestStart = left;
      bestEnd = right;
    }
  }
  return { maxLength: bestLen, startIndex: bestStart, endIndex: bestEnd };
}`,
    naiveCode: `function findLongestProductBoundedSubarray(measurements, productBudget) {
  const n = measurements.length;
  if (!n) return { maxLength: 0, startIndex: -1, endIndex: -1 };
  let bestLen = 0, bestStart = -1;
  for (let s = 0; s < n; s++) {
    let hi = -Infinity, lo = Infinity;
    for (let e = s; e < n; e++) {
      const v = measurements[e];
      if (v > hi) hi = v;
      if (v < lo) lo = v;
      const len = e - s + 1;
      if (len * (hi - lo) > productBudget) break;
      if (len > bestLen) { bestLen = len; bestStart = s; }
    }
  }
  return { maxLength: bestLen, startIndex: bestStart, endIndex: bestStart + bestLen - 1 };
}`,
    verifierSource: `((findLongestProductBoundedSubarray) => {
      if (findLongestProductBoundedSubarray([], 10).maxLength !== 0) {
        throw new Error('[DuplicateOrBoundary] Empty failed');
      }
      // Duplicate peaks + budget=0 (only constant plateaus pass!):
      const r1 = findLongestProductBoundedSubarray([4, 4, 5, 5, 5, 4, 4], 0);
      if (r1.maxLength !== 3 || r1.startIndex !== 2 || r1.endIndex !== 4) {
        throw new Error('[DuplicateOrBoundary] Plateau budget=0 failed: ' + JSON.stringify(r1));
      }
      // [8, 8, 6, 8, 7], budget=8: len=4 -> 4*(8-6)=8 <= 8 at start=0..3!
      const r2 = findLongestProductBoundedSubarray([8, 8, 6, 8, 7], 8);
      if (r2.maxLength !== 4 || r2.startIndex !== 0 || r2.endIndex !== 3) {
        throw new Error('[DuplicateOrBoundary] Duplicate peak eviction failed: ' + JSON.stringify(r2));
      }

      // Scale: N=45,000 descending ramp, budget = 15000 * 14999 -> keeps maxQ at size 15,000 across 30,000 steps!
      const N = 45000, W = 15000;
      const desc = new Array(N);
      for (let i = 0; i < N; i++) desc[i] = 100000 - i;
      const r3 = findLongestProductBoundedSubarray(desc, W * (W - 1));
      if (r3.maxLength !== W || r3.startIndex !== 0 || r3.endIndex !== W - 1) {
        throw new Error('[ScaleValueMismatch] 45k product failed: ' + JSON.stringify(r3));
      }
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 10: Strictly-Preceding Window Donchian Breakout & Stop Engine (`equity-prior-window-breakout-engine`)
  // ---------------------------------------------------------------------------
  {
    id: 'equity-prior-window-breakout-engine',
    fnName: 'evaluatePriorWindowBreakouts',
    spec: [
      'Implement `evaluatePriorWindowBreakouts(bars, lookbackBars)` in JavaScript for streaming OHLC Donchian channel breakout and trailing-stop evaluation (`lookbackBars >= 1` integer).',
      '- `bars`: array of `{ high: number, low: number, close: number }` (`high >= close >= low`).',
      '- Strictly-Preceding Window Rule: Index `0` has no prior bars (`priorChannelWidth[0] = 0`, neither breakout nor stop). For each index `i >= 1`, the reference channel is computed strictly over the **preceding** bars `j` in `[Math.max(0, i - lookbackBars) .. i - 1]` (EXCLUDING bar `i` itself!):',
      '  * `priorHigh = max_{j} bars[j].high`, `priorLow = min_{j} bars[j].low`, `priorChannelWidth[i] = priorHigh - priorLow`.',
      '  * Bar `i` triggers an upward breakout iff `bars[i].close > priorHigh` (strictly greater).',
      '  * Bar `i` triggers a downward stop iff `bars[i].close < priorLow` (strictly less).',
      '- Return `{ priorChannelWidth: number[], upwardBreakouts: number, downwardStops: number }`.',
    ].join('\n'),
    oracleCode: `function evaluatePriorWindowBreakouts(bars, lookbackBars) {
  const n = bars.length;
  const priorChannelWidth = new Array(n);
  if (n === 0) return { priorChannelWidth: [], upwardBreakouts: 0, downwardStops: 0 };
  priorChannelWidth[0] = 0;

  const hiQ = [], loQ = [];
  let hiH = 0, loH = 0;
  let upwardBreakouts = 0, downwardStops = 0;

  for (let i = 1; i < n; i++) {
    // Push i - 1 into the strictly-preceding window:
    const prev = bars[i - 1];
    while (hiQ.length > hiH && hiQ[hiQ.length - 1].v <= prev.high) hiQ.pop();
    while (loQ.length > loH && loQ[loQ.length - 1].v >= prev.low) loQ.pop();
    hiQ.push({ idx: i - 1, v: prev.high });
    loQ.push({ idx: i - 1, v: prev.low });

    const minValid = i - lookbackBars;
    while (hiH < hiQ.length && hiQ[hiH].idx < minValid) hiH = hiH + 1;
    while (loH < loQ.length && loQ[loH].idx < minValid) loH = loH + 1;

    const pHi = hiQ[hiH].v, pLo = loQ[loH].v;
    priorChannelWidth[i] = pHi - pLo;
    if (bars[i].close > pHi) upwardBreakouts = upwardBreakouts + 1;
    else if (bars[i].close < pLo) downwardStops = downwardStops + 1;
  }
  return { priorChannelWidth, upwardBreakouts, downwardStops };
}`,
    naiveCode: `function evaluatePriorWindowBreakouts(bars, lookbackBars) {
  const priorChannelWidth = bars.map(() => 0);
  let upwardBreakouts = 0, downwardStops = 0;
  for (let i = 1; i < bars.length; i++) {
    let pHi = -Infinity, pLo = Infinity;
    for (let j = Math.max(0, i - lookbackBars); j < i; j++) {
      if (bars[j].high > pHi) pHi = bars[j].high;
      if (bars[j].low < pLo) pLo = bars[j].low;
    }
    priorChannelWidth[i] = pHi - pLo;
    if (bars[i].close > pHi) upwardBreakouts++;
    if (bars[i].close < pLo) downwardStops++;
  }
  return { priorChannelWidth, upwardBreakouts, downwardStops };
}`,
    verifierSource: `((evaluatePriorWindowBreakouts) => {
      // Bar i must NOT include itself in priorHigh/priorLow!
      const b1 = [
        { high: 100, low: 90, close: 95 },
        { high: 120, low: 95, close: 110 }, // prior=[0]: pHi=100, pLo=90 -> close=110 > 100 => breakout! width=10
        { high: 120, low: 95, close: 120 }, // prior=[0,1] (L=2): pHi=120, pLo=90 -> close=120 NOT > 120! width=30
        { high: 115, low: 80, close: 85 },  // prior=[1,2]: pHi=120, pLo=95 -> close=85 < 95 => stop! width=25
      ];
      const r1 = evaluatePriorWindowBreakouts(b1, 2);
      if (
        JSON.stringify(r1.priorChannelWidth) !== JSON.stringify([0, 10, 30, 25]) ||
        r1.upwardBreakouts !== 1 ||
        r1.downwardStops !== 1
      ) {
        throw new Error('[DuplicateOrBoundary] Prior-window exclusion failed: ' + JSON.stringify(r1));
      }

      // Scale: N=45,000 monotonically falling bars -> hiQ holds all 15,000 bars at every step, downwardStops = 44,999!
      const N = 45000, L = 15000;
      const big = new Array(N);
      for (let i = 0; i < N; i++) {
        const base = 200000 - i * 4;
        big[i] = { high: base + 2, low: base, close: base + 1 };
      }
      // At bar i >= 1, priorLow = bars[i-1].low = 200000 - (i-1)*4 = base + 4 > bars[i].close = base + 1 -> stop on EVERY bar i >= 1!
      const r2 = evaluatePriorWindowBreakouts(big, L);
      if (r2.downwardStops !== N - 1 || r2.upwardBreakouts !== 0 || r2.priorChannelWidth[30000] !== (L - 1) * 4 + 2) {
        throw new Error('[ScaleValueMismatch] 45k breakout failed: ' + JSON.stringify({ u: r2.upwardBreakouts, d: r2.downwardStops, w: r2.priorChannelWidth[30000] }));
      }
      return true;
    })`,
  },
];
