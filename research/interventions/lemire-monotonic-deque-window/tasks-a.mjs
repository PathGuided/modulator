// Tasks 1-5 for lemire-monotonic-deque-window (strictly disjoint from Wind-Turbine Gust Turbulence & Cryogenic Cold-Storage Thermal Drift calibration domains).

export const TASKS_A = [
  // ---------------------------------------------------------------------------
  // Task 1: Stateful HFT Rolling Spread & Drawdown Monitor (`hft-rolling-drawdown-spread-monitor`)
  // ---------------------------------------------------------------------------
  {
    id: 'hft-rolling-drawdown-spread-monitor',
    fnName: 'createHftSpreadDrawdownMonitor',
    spec: [
      'Implement `createHftSpreadDrawdownMonitor({ horizonMs })` in JavaScript for continuous limit-order-book mid-price telemetry (`horizonMs > 0` integer).',
      'All timestamps `ts` / `nowTs` passed to `onTick` and `advanceClock` are monotonically non-decreasing (`nextTs >= currentTs`). Multiple ticks may share identical `ts` or identical `midPrice`.',
      'Closed Window Rule: At current clock `T`, a tick `(tickTs, midPrice)` is active iff `tickTs >= T - horizonMs` (inclusive `[T - horizonMs, T]`).',
      'Expose three methods:',
      '- `onTick(ts, midPrice)`: advances clock to `ts`, records `(ts, midPrice)`, evicts ticks `< ts - horizonMs`, and returns `{ spread: number, drawdown: number }` where `spread = activeMax - activeMin` and `drawdown = activeMax - midPrice`. Also updates `worstDrawdown` across all `onTick` calls.',
      '- `advanceClock(nowTs)`: advances clock to `nowTs` without adding a tick, evicts ticks `< nowTs - horizonMs`, and returns `{ activeMax: number | null, activeMin: number | null, spread: number | null }` (`null` fields when zero ticks remain active).',
      '- `summary()`: returns `{ tickCount: number, worstDrawdown: number, idleEmptyCount: number }` (`idleEmptyCount` counts `advanceClock` calls that resulted in zero active ticks).',
    ].join('\n'),
    oracleCode: `function createHftSpreadDrawdownMonitor({ horizonMs }) {
  const maxQ = [], minQ = [];
  let maxH = 0, minH = 0;
  let tickCount = 0, worstDrawdown = 0, idleEmptyCount = 0;

  function evict(nowTs) {
    const cut = nowTs - horizonMs;
    while (maxH < maxQ.length && maxQ[maxH].ts < cut) maxH = maxH + 1;
    while (minH < minQ.length && minQ[minH].ts < cut) minH = minH + 1;
  }

  return {
    onTick(ts, midPrice) {
      tickCount = tickCount + 1;
      evict(ts);
      while (maxQ.length > maxH && maxQ[maxQ.length - 1].v <= midPrice) maxQ.pop();
      while (minQ.length > minH && minQ[minQ.length - 1].v >= midPrice) minQ.pop();
      maxQ.push({ ts, v: midPrice });
      minQ.push({ ts, v: midPrice });
      const hi = maxQ[maxH].v, lo = minQ[minH].v;
      const spread = hi - lo;
      const drawdown = hi - midPrice;
      if (drawdown > worstDrawdown) worstDrawdown = drawdown;
      return { spread, drawdown };
    },
    advanceClock(nowTs) {
      evict(nowTs);
      if (maxH >= maxQ.length) {
        idleEmptyCount = idleEmptyCount + 1;
        return { activeMax: null, activeMin: null, spread: null };
      }
      const hi = maxQ[maxH].v, lo = minQ[minH].v;
      return { activeMax: hi, activeMin: lo, spread: hi - lo };
    },
    summary() {
      return { tickCount, worstDrawdown, idleEmptyCount };
    },
  };
}`,
    naiveCode: `function createHftSpreadDrawdownMonitor({ horizonMs }) {
  const buf = [];
  let tickCount = 0, worstDrawdown = 0, idleEmptyCount = 0;
  return {
    onTick(ts, midPrice) {
      tickCount++;
      buf.push({ ts, v: midPrice });
      while (buf.length && buf[0].ts < ts - horizonMs) buf.shift();
      let hi = -Infinity, lo = Infinity;
      for (const x of buf) { if (x.v > hi) hi = x.v; if (x.v < lo) lo = x.v; }
      const dd = hi - midPrice;
      if (dd > worstDrawdown) worstDrawdown = dd;
      return { spread: hi - lo, drawdown: dd };
    },
    advanceClock(nowTs) {
      while (buf.length && buf[0].ts < nowTs - horizonMs) buf.shift();
      if (!buf.length) { idleEmptyCount++; return { activeMax: null, activeMin: null, spread: null }; }
      let hi = -Infinity, lo = Infinity;
      for (const x of buf) { if (x.v > hi) hi = x.v; if (x.v < lo) lo = x.v; }
      return { activeMax: hi, activeMin: lo, spread: hi - lo };
    },
    summary() { return { tickCount, worstDrawdown, idleEmptyCount }; },
  };
}`,
    verifierSource: `((createHftSpreadDrawdownMonitor) => {
      const m = createHftSpreadDrawdownMonitor({ horizonMs: 30 });
      m.onTick(10, 100);
      m.onTick(20, 100);
      m.onTick(30, 75);
      let a = m.advanceClock(45); // [15..45]: ts=10 out, ts=20(100) & ts=30(75) live -> spread=25
      if (a.activeMax !== 100 || a.activeMin !== 75 || a.spread !== 25) {
        throw new Error('[DuplicateOrBoundary] Duplicate peak evicted early: ' + JSON.stringify(a));
      }
      a = m.advanceClock(51); // [21..51]: only ts=30(75) live -> spread=0
      if (a.spread !== 0) throw new Error('[DuplicateOrBoundary] Expected 0 spread');
      a = m.advanceClock(70); // empty!
      if (a.activeMax !== null || a.spread !== null) throw new Error('[DuplicateOrBoundary] Expected null empty');
      const sum = m.summary();
      if (sum.tickCount !== 3 || sum.worstDrawdown !== 25 || sum.idleEmptyCount !== 1) {
        throw new Error('[DuplicateOrBoundary] Summary mismatch: ' + JSON.stringify(sum));
      }

      const m2 = createHftSpreadDrawdownMonitor({ horizonMs: 15000 });
      for (let i = 0; i < 45000; i++) {
        const r = m2.onTick(i, 200000 - i * 3);
        if (i === 30000 && r.spread !== 15000 * 3) {
          throw new Error('[ScaleValueMismatch] Spread at 30k: ' + r.spread);
        }
      }
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 2: Cloud Autoscaler Half-Open Window Envelope Filter (`cloud-autoscaler-envelope-filter`)
  // ---------------------------------------------------------------------------
  {
    id: 'cloud-autoscaler-envelope-filter',
    fnName: 'computeAutoscalerEnvelope',
    spec: [
      'Implement `computeAutoscalerEnvelope(snapshots, windowSec, highQueueTrigger, lowMemTrigger)` in JavaScript for continuous cluster autoscaling telemetry.',
      '- `snapshots`: array of `{ sec: number, queueDepth: number, freeMemMb: number }` sorted in non-decreasing `sec` order (`windowSec > 0` integer; duplicate timestamps and duplicate values occur).',
      '- Half-Open Window Convention: At index `i`, the active window contains all indices `j` (`0 <= j <= i`) satisfying `snapshots[j].sec > snapshots[i].sec - windowSec` (strictly greater than `sec_i - windowSec`, i.e. `(sec_i - windowSec, sec_i]`; a snapshot at exact `sec_i - windowSec` has ALREADY expired!).',
      '- For each `i`, compute `peakQueues[i] = max_{j in window(i)} queueDepth` and `minFreeMems[i] = min_{j in window(i)} freeMemMb`. Count `scaleOutEvents`: number of indices `i` where `peakQueues[i] >= highQueueTrigger || minFreeMems[i] <= lowMemTrigger`.',
      '- Return `{ peakQueues: number[], minFreeMems: number[], scaleOutEvents: number }`.',
    ].join('\n'),
    oracleCode: `function computeAutoscalerEnvelope(snapshots, windowSec, highQueueTrigger, lowMemTrigger) {
  const n = snapshots.length;
  const peakQueues = new Array(n);
  const minFreeMems = new Array(n);
  const qMax = [], mMin = [];
  let qH = 0, mH = 0, scaleOutEvents = 0;
  for (let i = 0; i < n; i++) {
    const s = snapshots[i].sec, qd = snapshots[i].queueDepth, fm = snapshots[i].freeMemMb;
    const floorExcl = s - windowSec;
    while (qH < qMax.length && qMax[qH].sec <= floorExcl) qH = qH + 1;
    while (mH < mMin.length && mMin[mH].sec <= floorExcl) mH = mH + 1;
    while (qMax.length > qH && qMax[qMax.length - 1].v <= qd) qMax.pop();
    while (mMin.length > mH && mMin[mMin.length - 1].v >= fm) mMin.pop();
    qMax.push({ sec: s, v: qd });
    mMin.push({ sec: s, v: fm });
    const pq = qMax[qH].v, mf = mMin[mH].v;
    peakQueues[i] = pq;
    minFreeMems[i] = mf;
    if (pq >= highQueueTrigger || mf <= lowMemTrigger) scaleOutEvents = scaleOutEvents + 1;
  }
  return { peakQueues, minFreeMems, scaleOutEvents };
}`,
    naiveCode: `function computeAutoscalerEnvelope(snapshots, windowSec, highQueueTrigger, lowMemTrigger) {
  const peakQueues = [], minFreeMems = [];
  let scaleOutEvents = 0;
  for (let i = 0; i < snapshots.length; i++) {
    let pq = -Infinity, mf = Infinity;
    for (let j = i; j >= 0 && snapshots[j].sec > snapshots[i].sec - windowSec; j--) {
      if (snapshots[j].queueDepth > pq) pq = snapshots[j].queueDepth;
      if (snapshots[j].freeMemMb < mf) mf = snapshots[j].freeMemMb;
    }
    peakQueues.push(pq); minFreeMems.push(mf);
    if (pq >= highQueueTrigger || mf <= lowMemTrigger) scaleOutEvents++;
  }
  return { peakQueues, minFreeMems, scaleOutEvents };
}`,
    verifierSource: `((computeAutoscalerEnvelope) => {
      const s = [
        { sec: 10, queueDepth: 90, freeMemMb: 100 },
        { sec: 15, queueDepth: 40, freeMemMb: 500 },
        { sec: 20, queueDepth: 30, freeMemMb: 600 },
        { sec: 20, queueDepth: 40, freeMemMb: 400 },
        { sec: 25, queueDepth: 20, freeMemMb: 700 },
      ];
      const r1 = computeAutoscalerEnvelope(s, 10, 80, 400);
      if (
        JSON.stringify(r1.peakQueues) !== JSON.stringify([90, 90, 40, 40, 40]) ||
        JSON.stringify(r1.minFreeMems) !== JSON.stringify([100, 100, 500, 400, 400]) ||
        r1.scaleOutEvents !== 4
      ) {
        throw new Error('[DuplicateOrBoundary] Half-open boundary failed: ' + JSON.stringify(r1));
      }

      const N = 45000, W = 15000;
      const big = new Array(N);
      for (let i = 0; i < N; i++) big[i] = { sec: i, queueDepth: N - i, freeMemMb: 1000 + i };
      const r2 = computeAutoscalerEnvelope(big, W, N + 1, 1500);
      if (r2.scaleOutEvents !== 15500 || r2.peakQueues[30000] !== N - (30000 - W + 1)) {
        throw new Error('[ScaleValueMismatch] Scale mismatch: ' + r2.scaleOutEvents);
      }
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 3: ECG Causal Morphological Opening & White Top-Hat Filter (`ecg-morphological-tophat-filter`)
  // ---------------------------------------------------------------------------
  {
    id: 'ecg-morphological-tophat-filter',
    fnName: 'applyMorphologicalTopHat',
    spec: [
      'Implement `applyMorphologicalTopHat(signal, radiusK)` in JavaScript for causal 1D ECG baseline-wander removal over continuous waveform recordings.',
      '- `signal`: array of numbers, `radiusK >= 0` integer.',
      '- Stage 1 (Causal Erosion): For each index `i` (`0 <= i < signal.length`), `eroded[i] = min_{Math.max(0, i - radiusK) <= j <= i} signal[j]`.',
      '- Stage 2 (Causal Dilation / Opening): For each index `i`, `opened[i] = max_{Math.max(0, i - radiusK) <= j <= i} eroded[j]`.',
      '- Stage 3 (Residual): `topHat[i] = signal[i] - opened[i]`.',
      '- Return `{ opened: number[], topHat: number[] }`.',
    ].join('\n'),
    oracleCode: `function applyMorphologicalTopHat(signal, radiusK) {
  const n = signal.length;
  const eroded = new Array(n);
  const minQ = [];
  let minH = 0;
  for (let i = 0; i < n; i++) {
    const v = signal[i];
    const lo = i - radiusK;
    while (minH < minQ.length && minQ[minH].idx < lo) minH = minH + 1;
    while (minQ.length > minH && minQ[minQ.length - 1].v >= v) minQ.pop();
    minQ.push({ idx: i, v });
    eroded[i] = minQ[minH].v;
  }
  const opened = new Array(n);
  const topHat = new Array(n);
  const maxQ = [];
  let maxH = 0;
  for (let i = 0; i < n; i++) {
    const e = eroded[i];
    const lo = i - radiusK;
    while (maxH < maxQ.length && maxQ[maxH].idx < lo) maxH = maxH + 1;
    while (maxQ.length > maxH && maxQ[maxQ.length - 1].v <= e) maxQ.pop();
    maxQ.push({ idx: i, v: e });
    const op = maxQ[maxH].v;
    opened[i] = op;
    topHat[i] = signal[i] - op;
  }
  return { opened, topHat };
}`,
    naiveCode: `function applyMorphologicalTopHat(signal, radiusK) {
  const n = signal.length;
  const eroded = new Array(n), opened = new Array(n), topHat = new Array(n);
  for (let i = 0; i < n; i++) {
    let lo = Infinity;
    for (let j = Math.max(0, i - radiusK); j <= i; j++) {
      if (signal[j] < lo) lo = signal[j];
    }
    eroded[i] = lo;
  }
  for (let i = 0; i < n; i++) {
    let hi = -Infinity;
    for (let j = Math.max(0, i - radiusK); j <= i; j++) {
      if (eroded[j] > hi) hi = eroded[j];
    }
    opened[i] = hi;
    topHat[i] = signal[i] - hi;
  }
  return { opened, topHat };
}`,
    verifierSource: `((applyMorphologicalTopHat) => {
      const sig = [5, 5, 12, 5, 4, 4, 9, 4];
      const r1 = applyMorphologicalTopHat(sig, 2);
      const expOp = [5, 5, 5, 5, 5, 5, 4, 4];
      const expTh = [0, 0, 7, 0, -1, -1, 5, 0];
      if (JSON.stringify(r1.opened) !== JSON.stringify(expOp) || JSON.stringify(r1.topHat) !== JSON.stringify(expTh)) {
        throw new Error('[DuplicateOrBoundary] Small topHat mismatch: ' + JSON.stringify(r1));
      }

      const N = 45000, K = 15000;
      const rampDown = new Array(N);
      for (let i = 0; i < N; i++) rampDown[i] = (N - i) * 2;
      const r3 = applyMorphologicalTopHat(rampDown, K);
      if (r3.opened[35000] !== (N - (35000 - K)) * 2) {
        throw new Error('[ScaleValueMismatch] RampDown failed');
      }
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 4: Stateful RPC SLA Tail-Latency & Idle-Drain Monitor (`sla-worst-latency-breach-tracker`)
  // ---------------------------------------------------------------------------
  {
    id: 'sla-worst-latency-breach-tracker',
    fnName: 'createSlaTailMonitor',
    spec: [
      'Implement `createSlaTailMonitor({ windowMs, slaCapMs })` in JavaScript for streaming RPC tail-latency SLA tracking (`windowMs > 0` integer, `slaCapMs >= 0` number).',
      'Timestamps `ts` / `nowTs` passed across `recordRpc` and `pollAt` are monotonically non-decreasing.',
      'Closed Window: At clock `T`, an RPC `(rpcTs, latencyMs)` is active iff `rpcTs >= T - windowMs` (`[T - windowMs, T]`).',
      'Expose three methods:',
      '- `recordRpc(ts, latencyMs)`: updates clock to `ts`, appends `(ts, latencyMs)`, evicts entries `< ts - windowMs`, computes `windowWorst = max_{active} latencyMs` and `windowBest = min_{active} latencyMs`, updates `longestBreachStreak` (maximum consecutive `recordRpc` calls with `windowWorst > slaCapMs`), and returns `{ windowWorst, jitter: windowWorst - windowBest, breaching: windowWorst > slaCapMs }`.',
      '- `pollAt(nowTs)`: updates clock to `nowTs` without adding an RPC, evicts entries `< nowTs - windowMs` (does NOT affect `longestBreachStreak`), and returns `{ windowWorst: number | null, jitter: number | null, breaching: boolean }` (`null`s and `breaching: false` when active window is empty).',
      '- `report()`: returns `{ totalRpcs: number, longestBreachStreak: number }`.',
    ].join('\n'),
    oracleCode: `function createSlaTailMonitor({ windowMs, slaCapMs }) {
  const maxQ = [], minQ = [];
  let maxH = 0, minH = 0;
  let totalRpcs = 0, streak = 0, longestBreachStreak = 0;

  function prune(t) {
    const cut = t - windowMs;
    while (maxH < maxQ.length && maxQ[maxH].ts < cut) maxH = maxH + 1;
    while (minH < minQ.length && minQ[minH].ts < cut) minH = minH + 1;
  }

  return {
    recordRpc(ts, latencyMs) {
      totalRpcs = totalRpcs + 1;
      prune(ts);
      while (maxQ.length > maxH && maxQ[maxQ.length - 1].v <= latencyMs) maxQ.pop();
      while (minQ.length > minH && minQ[minQ.length - 1].v >= latencyMs) minQ.pop();
      maxQ.push({ ts, v: latencyMs });
      minQ.push({ ts, v: latencyMs });
      const w = maxQ[maxH].v, b = minQ[minH].v;
      const breaching = w > slaCapMs;
      if (breaching) {
        streak = streak + 1;
        if (streak > longestBreachStreak) longestBreachStreak = streak;
      } else {
        streak = 0;
      }
      return { windowWorst: w, jitter: w - b, breaching };
    },
    pollAt(nowTs) {
      prune(nowTs);
      if (maxH >= maxQ.length) return { windowWorst: null, jitter: null, breaching: false };
      const w = maxQ[maxH].v, b = minQ[minH].v;
      return { windowWorst: w, jitter: w - b, breaching: w > slaCapMs };
    },
    report() {
      return { totalRpcs, longestBreachStreak };
    },
  };
}`,
    naiveCode: `function createSlaTailMonitor({ windowMs, slaCapMs }) {
  const items = [];
  let totalRpcs = 0, streak = 0, longestBreachStreak = 0;
  return {
    recordRpc(ts, latencyMs) {
      totalRpcs++;
      items.push({ ts, latencyMs });
      while (items.length && items[0].ts < ts - windowMs) items.shift();
      let w = -Infinity, b = Infinity;
      for (const x of items) { if (x.latencyMs > w) w = x.latencyMs; if (x.latencyMs < b) b = x.latencyMs; }
      streak = w > slaCapMs ? streak + 1 : 0;
      if (streak > longestBreachStreak) longestBreachStreak = streak;
      return { windowWorst: w, jitter: w - b, breaching: w > slaCapMs };
    },
    pollAt(nowTs) {
      while (items.length && items[0].ts < nowTs - windowMs) items.shift();
      if (!items.length) return { windowWorst: null, jitter: null, breaching: false };
      let w = -Infinity, b = Infinity;
      for (const x of items) { if (x.latencyMs > w) w = x.latencyMs; if (x.latencyMs < b) b = x.latencyMs; }
      return { windowWorst: w, jitter: w - b, breaching: w > slaCapMs };
    },
    report() { return { totalRpcs, longestBreachStreak }; },
  };
}`,
    verifierSource: `((createSlaTailMonitor) => {
      const m = createSlaTailMonitor({ windowMs: 25, slaCapMs: 100 });
      m.recordRpc(0, 120);
      m.recordRpc(10, 120);
      m.recordRpc(25, 80);
      if (m.pollAt(30).windowWorst !== 120) throw new Error('[DuplicateOrBoundary] Duplicate peak lost on pollAt');
      m.recordRpc(35, 90);
      m.recordRpc(36, 70);
      if (m.pollAt(70).windowWorst !== null) throw new Error('[DuplicateOrBoundary] Expected null after drain');
      if (m.report().longestBreachStreak !== 4) throw new Error('[DuplicateOrBoundary] Streak expected 4');

      const m2 = createSlaTailMonitor({ windowMs: 15000, slaCapMs: 30000 });
      for (let i = 0; i < 45000; i++) m2.recordRpc(i, 50000 - i);
      if (m2.report().longestBreachStreak !== 35000) {
        throw new Error('[ScaleValueMismatch] Streak mismatch: ' + m2.report().longestBreachStreak);
      }
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 5: Shortest Bounded-Span Subarray With Signed Sum >= Target (`shortest-subarray-sum-at-least-target`)
  // ---------------------------------------------------------------------------
  {
    id: 'shortest-subarray-sum-at-least-target',
    fnName: 'findShortestSubarrayAtLeast',
    spec: [
      'Implement `findShortestSubarrayAtLeast(deltas, maxLenW, targetSum)` in JavaScript over a stream of signed integers (positive, zero, and negative).',
      '- `deltas`: array of signed integers, `maxLenW >= 1` integer, `targetSum > 0` integer.',
      '- Find a contiguous non-empty subarray `deltas[start .. end]` (`0 <= start <= end < deltas.length`) of length `len = end - start + 1 <= maxLenW` whose sum is `>= targetSum`, minimizing `len`.',
      '- Tie-Breaking: If multiple subarrays achieve the same minimum `len`, choose the one with the **smallest `start` index**; if no valid subarray of length `<= maxLenW` reaches `targetSum`, return `{ minLength: -1, startIndex: -1, endIndex: -1 }`.',
      '- Return `{ minLength: number, startIndex: number, endIndex: number }`.',
    ].join('\n'),
    oracleCode: `function findShortestSubarrayAtLeast(deltas, maxLenW, targetSum) {
  const n = deltas.length;
  const P = new Array(n + 1);
  P[0] = 0;
  for (let i = 0; i < n; i++) P[i + 1] = P[i] + deltas[i];

  const q = [];
  let h = 0;
  let bestLen = Infinity, bestStart = -1, bestEnd = -1;

  for (let r = 0; r <= n; r++) {
    while (h < q.length && r - q[h] > maxLenW) h = h + 1;
    while (h < q.length && P[r] - P[q[h]] >= targetSum) {
      const sIdx = q[h];
      h = h + 1;
      const len = r - sIdx;
      if (len < bestLen || (len === bestLen && sIdx < bestStart)) {
        bestLen = len;
        bestStart = sIdx;
        bestEnd = r - 1;
      }
    }
    while (q.length > h && P[q[q.length - 1]] >= P[r]) {
      q.pop();
    }
    q.push(r);
  }
  if (bestLen === Infinity) return { minLength: -1, startIndex: -1, endIndex: -1 };
  return { minLength: bestLen, startIndex: bestStart, endIndex: bestEnd };
}`,
    naiveCode: `function findShortestSubarrayAtLeast(deltas, maxLenW, targetSum) {
  const n = deltas.length;
  let bestLen = Infinity, bestStart = -1, bestEnd = -1;
  for (let s = 0; s < n; s++) {
    let sum = 0;
    const lim = Math.min(n, s + maxLenW);
    for (let e = s; e < lim; e++) {
      sum += deltas[e];
      const len = e - s + 1;
      if (sum >= targetSum) {
        if (len < bestLen) { bestLen = len; bestStart = s; bestEnd = e; }
        break;
      }
    }
  }
  return bestLen === Infinity ? { minLength: -1, startIndex: -1, endIndex: -1 } : { minLength: bestLen, startIndex: bestStart, endIndex: bestEnd };
}`,
    verifierSource: `((findShortestSubarrayAtLeast) => {
      const a1 = [84, -37, 32, 40, 95];
      const r1 = findShortestSubarrayAtLeast(a1, 4, 167);
      if (r1.minLength !== 3 || r1.startIndex !== 2 || r1.endIndex !== 4) {
        throw new Error('[DuplicateOrBoundary] Negative-dip test failed: ' + JSON.stringify(r1));
      }
      const r2 = findShortestSubarrayAtLeast([5, 5, -10, 5, 5], 3, 10);
      if (r2.minLength !== 2 || r2.startIndex !== 0 || r2.endIndex !== 1) {
        throw new Error('[DuplicateOrBoundary] Tie-break failed: ' + JSON.stringify(r2));
      }
      if (findShortestSubarrayAtLeast(a1, 2, 167).minLength !== -1) {
        throw new Error('[DuplicateOrBoundary] maxLenW bound failed');
      }

      const N = 45000, W = 15000;
      const big = new Array(N).fill(2);
      big[44000] = 50000;
      const r4 = findShortestSubarrayAtLeast(big, W, 50002);
      if (r4.minLength !== 2 || r4.startIndex !== 43999 || r4.endIndex !== 44000) {
        throw new Error('[ScaleValueMismatch] 45k scale failed: ' + JSON.stringify(r4));
      }
      return true;
    })`,
  },
];
