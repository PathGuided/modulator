export const TASKS_A = [
  // ---------------------------------------------------------------------------
  // Task 1: Streaming RPC Microsecond Latency Quantile & Trimmed Mean (`rpc-latency-histogram-trimmed-quantiles`)
  // ---------------------------------------------------------------------------
  {
    id: 'rpc-latency-histogram-trimmed-quantiles',
    fnName: 'createLatencyWindowStats',
    spec: [
      'Implement `createLatencyWindowStats(maxMicros = 65535)` in JavaScript for dynamic RPC microsecond tail-latency analytics over integer buckets `0 <= micros <= maxMicros` (`maxMicros <= 65535`, `micros = 0` is valid).',
      'Expose four methods capable of handling `20,000+` interleaved updates and upper-tail `p95`/`p99` queries in milliseconds:',
      '- `addSample(micros, count = 1)`: records `count` (`count >= 1` integer) RPCs at integer latency `micros`.',
      '- `removeSample(micros, count = 1)`: removes `count` RPCs from `micros` (throw `RangeError` if `micros` currently holds fewer than `count` samples).',
      '- `percentile(p)`: for `0 < p <= 1`, let `rank = Math.max(1, Math.ceil(p * totalSamples))`. Return the smallest `micros` (which MUST have active count `> 0`) whose cumulative sample count in `0 .. micros` is `>= rank`, or `null` if `totalSamples === 0`.',
      '- `trimmedMeanMicros(trimRatio)`: for `0 <= trimRatio < 0.5`, let `k = Math.floor(totalSamples * trimRatio)`. Exclude exactly the `k` lowest-latency samples and the `k` highest-latency samples from the sorted multiset of active samples (splitting duplicate-latency buckets partially when the cut falls mid-bucket) and return the exact arithmetic mean of the remaining `totalSamples - 2 * k` samples (or `null` if `totalSamples === 0`).',
    ].join('\n'),
    oracleCode: `function createLatencyWindowStats(maxMicros = 65535) {
  const M = maxMicros + 1;
  const highBit = 1 << Math.floor(Math.log2(M));
  const raw = new Float64Array(M + 1);
  const cntTree = new Float64Array(M + 1);
  const sumTree = new Float64Array(M + 1);
  let total = 0;

  function addBit(tree, idx1, delta) {
    for (let i = idx1; i <= M; i = i + (i & -i)) tree[i] = tree[i] + delta;
  }
  function prefBit(tree, idx1) {
    let s = 0;
    for (let i = idx1; i > 0; i = i - (i & -i)) s = s + tree[i];
    return s;
  }
  function liftRank(rank) {
    let pos = 0, acc = 0;
    for (let bit = highBit; bit > 0; bit = bit >> 1) {
      const next = pos + bit;
      if (next <= M && acc + cntTree[next] < rank) {
        pos = next;
        acc = acc + cntTree[next];
      }
    }
    return pos + 1;
  }
  function prefixLowestK(k) {
    if (k <= 0) return 0;
    const idx1 = liftRank(k);
    const prevCnt = prefBit(cntTree, idx1 - 1);
    const prevSum = prefBit(sumTree, idx1 - 1);
    const val = idx1 - 1;
    return prevSum + (k - prevCnt) * val;
  }

  return {
    addSample(micros, count = 1) {
      const idx1 = micros + 1;
      raw[idx1] = raw[idx1] + count;
      total = total + count;
      addBit(cntTree, idx1, count);
      addBit(sumTree, idx1, count * micros);
    },
    removeSample(micros, count = 1) {
      const idx1 = micros + 1;
      if (raw[idx1] < count) throw new RangeError('Underflow at bucket ' + micros);
      raw[idx1] = raw[idx1] - count;
      total = total - count;
      addBit(cntTree, idx1, -count);
      addBit(sumTree, idx1, -count * micros);
    },
    percentile(p) {
      if (total === 0) return null;
      const rank = Math.max(1, Math.ceil(p * total));
      return liftRank(rank) - 1;
    },
    trimmedMeanMicros(trimRatio) {
      if (total === 0) return null;
      const k = Math.floor(total * trimRatio);
      const hi = total - k;
      const keptSum = prefixLowestK(hi) - prefixLowestK(k);
      return keptSum / (total - 2 * k);
    },
  };
}`,
    naiveCode: `function createLatencyWindowStats(maxMicros = 65535) {
  const counts = new Float64Array(maxMicros + 1);
  let total = 0;
  return {
    addSample(m, c = 1) { counts[m] += c; total += c; },
    removeSample(m, c = 1) { if (counts[m] < c) throw new RangeError('underflow'); counts[m] -= c; total -= c; },
    percentile(p) {
      if (!total) return null;
      const r = Math.max(1, Math.ceil(p * total));
      let acc = 0;
      for (let i = 0; i <= maxMicros; i++) { acc += counts[i]; if (acc >= r) return i; }
      return maxMicros;
    },
    trimmedMeanMicros(tr) {
      if (!total) return null;
      const k = Math.floor(total * tr), hi = total - k;
      let acc = 0, sum = 0;
      for (let i = 0; i <= maxMicros; i++) {
        if (!counts[i]) continue;
        const loIdx = Math.max(acc, k), hiIdx = Math.min(acc + counts[i], hi);
        if (hiIdx > loIdx) sum += (hiIdx - loIdx) * i;
        acc += counts[i];
        if (acc >= hi) break;
      }
      return sum / (total - 2 * k);
    },
  };
}`,
    verifierSource: `((createLatencyWindowStats) => {
      const s = createLatencyWindowStats(65535);
      if (s.percentile(0.5) !== null || s.trimmedMeanMicros(0.1) !== null) {
        throw new Error('[ZeroBucketPlateauOrIndexZeroBug] Empty stats must return null');
      }
      // Bucket 0 + 8,000-wide empty plateau + bucket zeroing:
      s.addSample(0, 4);
      s.addSample(8000, 3);
      s.addSample(50000, 5);
      if (s.percentile(0.33) !== 0) throw new Error('[ZeroBucketPlateauOrIndexZeroBug] Bucket 0 failed');
      if (s.percentile(0.34) !== 8000 || s.percentile(0.58) !== 8000) throw new Error('[ZeroBucketPlateauOrIndexZeroBug] Plateau 8000 failed');
      s.removeSample(8000, 3); // now total=9: four 0s, five 50000s!
      if (s.percentile(0.45) !== 50000) throw new Error('[ZeroBucketPlateauOrIndexZeroBug] Zeroed bucket 8000 not skipped: ' + s.percentile(0.45));
      // trimmedMeanMicros(1/3) on [0,0,0,0, 50000x5] (N=9 -> k=3 dropped each side -> [0, 50000, 50000] -> mean = 100000/3):
      const trimmed = s.trimmedMeanMicros(1 / 3);
      if (!Number.isFinite(trimmed) || Math.abs(trimmed - (100000 / 3)) > 1e-6) {
        throw new Error('[PartialBucketOrRankValueMismatch] Mid-bucket trimmedMean failed: ' + trimmed);
      }

      // Scale gate: M = 65,536, Q = 20,000 upper-tail p95 + trimmedMean(0.05) queries!
      const s2 = createLatencyWindowStats(65535);
      for (let i = 0; i <= 65535; i++) s2.addSample(i, 1);
      let chk = 0;
      for (let q = 0; q < 20000; q++) {
        s2.addSample((q * 7919) & 65535, 2);
        chk += s2.percentile(0.95) + s2.trimmedMeanMicros(0.05);
      }
      if (!Number.isFinite(chk) || chk <= 0) throw new Error('[PartialBucketOrRankValueMismatch] Bad scale checksum');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 2: Dynamic Weighted Roulette Wheel Without Replacement (`weighted-roulette-without-replacement`)
  // ---------------------------------------------------------------------------
  {
    id: 'weighted-roulette-without-replacement',
    fnName: 'createDynamicRouletteWheel',
    spec: [
      'Implement `createDynamicRouletteWheel(numItems = 65536)` in JavaScript managing `numItems` 0-based items `0 .. numItems - 1` with dynamic non-negative integer weights (initially `0` for all items).',
      'Expose four methods capable of handling `20,000+` interleaved weight updates and upper-tail draws in milliseconds:',
      '- `setWeight(itemId, weight)`: sets the exact current weight of `itemId` (`0 <= itemId < numItems`, `weight >= 0` integer, replacing any prior weight).',
      '- `spinAndRemove(unitU)`: for `0 <= unitU < 1`, if total weight across all items is `0`, return `-1`. Otherwise let `x = unitU * totalWeight` (`0 <= x < totalWeight`). Partition `[0, totalWeight)` consecutively in ascending `itemId` order so each positive-weight item `i` owns the half-open interval `[cumBefore(i), cumThrough(i))` (items with `weight === 0` own empty intervals and MUST NEVER be drawn). Select the unique positive-weight item `i` whose interval contains `x` (smallest `i` with `cumThrough(i) > x`), set `i`\'s weight to `0`, and return `i`.',
      '- `kthActiveItem(k)`: for 1-based integer `k >= 1`, return the `k`-th item ID among items currently having `weight > 0` (or `-1` if fewer than `k` items have `weight > 0`).',
      '- `rangeWeight(loId, hiId)`: returns total weight across `loId <= itemId <= hiId` (`0` if `loId > hiId`).',
    ].join('\n'),
    oracleCode: `function createDynamicRouletteWheel(numItems = 65536) {
  const M = numItems;
  const highBit = 1 << Math.floor(Math.log2(M));
  const rawW = new Float64Array(M + 1);
  const wTree = new Float64Array(M + 1);
  const actTree = new Float64Array(M + 1);
  let totalW = 0, totalAct = 0;

  function addBit(tree, idx1, delta) {
    for (let i = idx1; i <= M; i = i + (i & -i)) tree[i] = tree[i] + delta;
  }
  function prefBit(tree, idx1) {
    let s = 0;
    for (let i = idx1; i > 0; i = i - (i & -i)) s = s + tree[i];
    return s;
  }
  function liftUpper(x) {
    let pos = 0, acc = 0;
    for (let bit = highBit; bit > 0; bit = bit >> 1) {
      const next = pos + bit;
      if (next <= M && acc + wTree[next] <= x) {
        pos = next;
        acc = acc + wTree[next];
      }
    }
    return pos + 1;
  }
  function liftActiveRank(k) {
    let pos = 0, acc = 0;
    for (let bit = highBit; bit > 0; bit = bit >> 1) {
      const next = pos + bit;
      if (next <= M && acc + actTree[next] < k) {
        pos = next;
        acc = acc + actTree[next];
      }
    }
    return pos + 1;
  }

  function setW(itemId, weight) {
    const idx1 = itemId + 1;
    const prev = rawW[idx1];
    if (prev === weight) return;
    rawW[idx1] = weight;
    const dw = weight - prev;
    totalW = totalW + dw;
    addBit(wTree, idx1, dw);
    const wasAct = prev > 0 ? 1 : 0;
    const nowAct = weight > 0 ? 1 : 0;
    if (nowAct !== wasAct) {
      const da = nowAct - wasAct;
      totalAct = totalAct + da;
      addBit(actTree, idx1, da);
    }
  }

  return {
    setWeight: setW,
    spinAndRemove(unitU) {
      if (totalW <= 0) return -1;
      const x = unitU * totalW;
      let idx1 = liftUpper(x);
      if (idx1 > M) idx1 = liftActiveRank(totalAct);
      const itemId = idx1 - 1;
      setW(itemId, 0);
      return itemId;
    },
    kthActiveItem(k) {
      if (k < 1 || k > totalAct) return -1;
      return liftActiveRank(k) - 1;
    },
    rangeWeight(loId, hiId) {
      if (loId > hiId) return 0;
      return prefBit(wTree, hiId + 1) - prefBit(wTree, loId);
    },
  };
}`,
    naiveCode: `function createDynamicRouletteWheel(numItems = 65536) {
  const w = new Float64Array(numItems);
  let totalW = 0;
  return {
    setWeight(id, val) { totalW += val - w[id]; w[id] = val; },
    spinAndRemove(u) {
      if (!totalW) return -1;
      const x = u * totalW;
      let acc = 0;
      for (let i = 0; i < numItems; i++) {
        if (w[i] > 0) {
          acc += w[i];
          if (acc > x) { totalW -= w[i]; w[i] = 0; return i; }
        }
      }
      return -1;
    },
    kthActiveItem(k) {
      let c = 0;
      for (let i = 0; i < numItems; i++) if (w[i] > 0 && ++c === k) return i;
      return -1;
    },
    rangeWeight(lo, hi) {
      let s = 0;
      for (let i = lo; i <= hi; i++) s += w[i];
      return s;
    },
  };
}`,
    verifierSource: `((createDynamicRouletteWheel) => {
      const w = createDynamicRouletteWheel(65536);
      if (w.spinAndRemove(0) !== -1) throw new Error('[ZeroBucketPlateauOrIndexZeroBug] Empty wheel must return -1');
      // Zero-weight item 0 + exact half-open interval boundary u = 0.5 across 4,000-slot zero plateau:
      w.setWeight(0, 0);
      w.setWeight(2, 6);     // [0, 6)
      w.setWeight(3, 0);     // empty [6, 6)
      w.setWeight(4000, 6);  // [6, 12)
      if (w.kthActiveItem(1) !== 2 || w.kthActiveItem(2) !== 4000 || w.kthActiveItem(3) !== -1) {
        throw new Error('[PartialBucketOrRankValueMismatch] kthActiveItem failed');
      }
      // At u = 0.5 => x = 6.0: [0, 6) excludes 6.0, item 3 has weight 0, [6, 12) includes 6.0 => MUST return 4000!
      const p1 = w.spinAndRemove(0.5);
      if (p1 !== 4000) throw new Error('[ZeroBucketPlateauOrIndexZeroBug] Half-open u=0.5 boundary returned ' + p1);
      w.setWeight(0, 5);
      if (w.spinAndRemove(0.0) !== 0) throw new Error('[ZeroBucketPlateauOrIndexZeroBug] u=0 on item 0 failed');
      if (w.rangeWeight(0, 5000) !== 6) throw new Error('[PartialBucketOrRankValueMismatch] rangeWeight expected 6');

      // Scale gate: 65,536 items, 20,000 upper-tail spinAndRemove(0.96) + kthActiveItem + setWeight!
      const w2 = createDynamicRouletteWheel(65536);
      for (let i = 0; i < 65536; i++) w2.setWeight(i, (i & 7) + 1);
      let act = 65536, chk = 0;
      for (let q = 0; q < 20000; q++) {
        const drawn = w2.spinAndRemove(0.96);
        if (drawn < 0) throw new Error('[ZeroBucketPlateauOrIndexZeroBug] Unexpected -1 draw');
        act--;
        chk += drawn + w2.kthActiveItem(Math.max(1, act - 40));
        w2.setWeight(drawn, 3);
        act++;
      }
      if (!Number.isInteger(chk) || chk <= 0) throw new Error('[PartialBucketOrRankValueMismatch] Scale checksum failed');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 3: Limit Order Book Cumulative Liquidity & VWAP Sweeper (`limit-order-book-vwap-sweeper`)
  // ---------------------------------------------------------------------------
  {
    id: 'limit-order-book-vwap-sweeper',
    fnName: 'createAskOrderBook',
    spec: [
      'Implement `createAskOrderBook(maxTick = 65535)` in JavaScript for an electronic exchange ask-side price-tick book over integer price ticks `0 <= tick <= maxTick` (`tick = 0` is a valid par/spread tick).',
      'Expose four methods capable of executing `20,000+` interleaved resting-liquidity updates and large-order VWAP sweep quotes in milliseconds:',
      '- `addAskLiquidity(tick, lots)`: adds `lots` (`lots >= 1` integer) resting shares at `tick`.',
      '- `cancelAskLiquidity(tick, lots)`: cancels `lots` shares at `tick` (throw `RangeError` if `tick` currently has fewer than `lots` resting shares).',
      '- `bestAskTick()`: returns the smallest `tick` currently holding `> 0` resting shares, or `-1` if the book is empty.',
      '- `quoteMarketBuyVwap(targetLots)`: **read-only** sweep quote (does NOT mutate resting liquidity) for `targetLots >= 1` integer. Taking lowest-price ticks first up to `fillableLots = Math.min(targetLots, totalBookLots)`: if `fillableLots === 0`, return `{ fillableLots: 0, totalCostTicks: 0, vwap: null, clearingTick: null }`; otherwise return `{ fillableLots, totalCostTicks, vwap: totalCostTicks / fillableLots, clearingTick }` where `clearingTick` is the highest price tick from which at least `1` lot is taken (and MUST currently hold `> 0` lots).',
    ].join('\n'),
    oracleCode: `function createAskOrderBook(maxTick = 65535) {
  const M = maxTick + 1;
  const highBit = 1 << Math.floor(Math.log2(M));
  const raw = new Float64Array(M + 1);
  const lotsTree = new Float64Array(M + 1);
  const costTree = new Float64Array(M + 1);
  let totalLots = 0;

  function addBit(tree, idx1, delta) {
    for (let i = idx1; i <= M; i = i + (i & -i)) tree[i] = tree[i] + delta;
  }
  function prefBit(tree, idx1) {
    let s = 0;
    for (let i = idx1; i > 0; i = i - (i & -i)) s = s + tree[i];
    return s;
  }
  function liftLots(rank) {
    let pos = 0, acc = 0;
    for (let bit = highBit; bit > 0; bit = bit >> 1) {
      const next = pos + bit;
      if (next <= M && acc + lotsTree[next] < rank) {
        pos = next;
        acc = acc + lotsTree[next];
      }
    }
    return pos + 1;
  }

  return {
    addAskLiquidity(tick, lots) {
      const idx1 = tick + 1;
      raw[idx1] = raw[idx1] + lots;
      totalLots = totalLots + lots;
      addBit(lotsTree, idx1, lots);
      addBit(costTree, idx1, lots * tick);
    },
    cancelAskLiquidity(tick, lots) {
      const idx1 = tick + 1;
      if (raw[idx1] < lots) throw new RangeError('Insufficient liquidity at tick ' + tick);
      raw[idx1] = raw[idx1] - lots;
      totalLots = totalLots - lots;
      addBit(lotsTree, idx1, -lots);
      addBit(costTree, idx1, -lots * tick);
    },
    bestAskTick() {
      if (totalLots === 0) return -1;
      return liftLots(1) - 1;
    },
    quoteMarketBuyVwap(targetLots) {
      if (totalLots === 0) {
        return { fillableLots: 0, totalCostTicks: 0, vwap: null, clearingTick: null };
      }
      const fill = targetLots < totalLots ? targetLots : totalLots;
      const idx1 = liftLots(fill);
      const clearingTick = idx1 - 1;
      const prevLots = prefBit(lotsTree, idx1 - 1);
      const prevCost = prefBit(costTree, idx1 - 1);
      const totalCostTicks = prevCost + (fill - prevLots) * clearingTick;
      return {
        fillableLots: fill,
        totalCostTicks,
        vwap: totalCostTicks / fill,
        clearingTick,
      };
    },
  };
}`,
    naiveCode: `function createAskOrderBook(maxTick = 65535) {
  const book = new Float64Array(maxTick + 1);
  let total = 0;
  return {
    addAskLiquidity(t, l) { book[t] += l; total += l; },
    cancelAskLiquidity(t, l) { if (book[t] < l) throw new RangeError('underflow'); book[t] -= l; total -= l; },
    bestAskTick() { for (let i = 0; i <= maxTick; i++) if (book[i] > 0) return i; return -1; },
    quoteMarketBuyVwap(target) {
      if (!total) return { fillableLots: 0, totalCostTicks: 0, vwap: null, clearingTick: null };
      let rem = Math.min(target, total), cost = 0, last = 0, fill = rem;
      for (let i = 0; i <= maxTick && rem > 0; i++) {
        if (book[i] > 0) {
          const take = Math.min(rem, book[i]);
          cost += take * i; rem -= take; last = i;
        }
      }
      return { fillableLots: fill, totalCostTicks: cost, vwap: cost / fill, clearingTick: last };
    },
  };
}`,
    verifierSource: `((createAskOrderBook) => {
      const b = createAskOrderBook(65535);
      if (b.bestAskTick() !== -1 || b.quoteMarketBuyVwap(10).fillableLots !== 0) {
        throw new Error('[ZeroBucketPlateauOrIndexZeroBug] Empty order book failed');
      }
      b.addAskLiquidity(0, 10);
      b.addAskLiquidity(100, 20);
      b.addAskLiquidity(10000, 30);
      if (b.bestAskTick() !== 0) throw new Error('[ZeroBucketPlateauOrIndexZeroBug] Tick 0 bestAsk failed');
      b.cancelAskLiquidity(100, 20); // tick 100 is now 0!
      // Quote 25 lots: takes 10 @ tick 0 + 15 @ tick 10000 => cost = 150000, clearingTick = 10000!
      const q1 = b.quoteMarketBuyVwap(25);
      if (q1.fillableLots !== 25 || q1.totalCostTicks !== 150000 || q1.clearingTick !== 10000) {
        throw new Error('[PartialBucketOrRankValueMismatch] Partial sweep across cancelled tick failed: ' + JSON.stringify(q1));
      }
      // Quote > total (40 available):
      const q2 = b.quoteMarketBuyVwap(999);
      if (q2.fillableLots !== 40 || q2.totalCostTicks !== 300000 || q2.clearingTick !== 10000) {
        throw new Error('[PartialBucketOrRankValueMismatch] Oversized sweep failed: ' + JSON.stringify(q2));
      }

      // Scale gate: 65,536 price ticks, 20,000 interleaved updates + deep 95%-book VWAP sweeps!
      const b2 = createAskOrderBook(65535);
      for (let t = 0; t <= 65535; t++) b2.addAskLiquidity(t, 2);
      let tot = 65536 * 2, chk = 0;
      for (let q = 0; q < 20000; q++) {
        const tick = (q * 7919) & 65535;
        b2.addAskLiquidity(tick, 3);
        tot += 3;
        const res = b2.quoteMarketBuyVwap(Math.floor(tot * 0.95));
        chk += res.clearingTick + res.vwap;
      }
      if (!Number.isFinite(chk) || chk <= 0) throw new Error('[PartialBucketOrRankValueMismatch] Scale VWAP failed');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 4: Venue Contiguous 0-Based Seat k-th Available & Ordinal Index (`seat-reservation-kth-free-allocator`)
  // ---------------------------------------------------------------------------
  {
    id: 'seat-reservation-kth-free-allocator',
    fnName: 'createSeatReservationIndex',
    spec: [
      'Implement `createSeatReservationIndex(totalSeats = 65536)` in JavaScript managing `totalSeats` 0-based venue seats `0 .. totalSeats - 1` (initially ALL `totalSeats` seats are AVAILABLE).',
      'Expose four methods capable of sustaining `20,000+` interleaved seat claims, releases, and ordinal queries in milliseconds:',
      '- `claimKthAvailableSeat(k)`: for 1-based rank `k >= 1`, locates the `k`-th currently AVAILABLE seat in ascending `seatId` order, marks it RESERVED, and returns its `seatId` (or returns `-1` without mutation if `k < 1` or `k > availableCount`).',
      '- `claimExactSeat(seatId)`: if `seatId` is AVAILABLE, marks it RESERVED and returns `true`; if already RESERVED, returns `false`.',
      '- `releaseSeat(seatId)`: if `seatId` is RESERVED, marks it AVAILABLE and returns `true`; if already AVAILABLE, returns `false`.',
      '- `rankAmongAvailable(seatId)`: if `seatId` is currently AVAILABLE, returns its 1-based ordinal position (`1 .. availableCount`) among all currently AVAILABLE seats; if `seatId` is currently RESERVED, returns `-1`.',
    ].join('\n'),
    oracleCode: `function createSeatReservationIndex(totalSeats = 65536) {
  const M = totalSeats;
  const highBit = 1 << Math.floor(Math.log2(M));
  const freeFlag = new Uint8Array(M + 1);
  const tree = new Float64Array(M + 1);
  let avail = M;

  for (let i = 1; i <= M; i++) {
    freeFlag[i] = 1;
    tree[i] = tree[i] + 1;
    const p = i + (i & -i);
    if (p <= M) tree[p] = tree[p] + tree[i];
  }

  function add(idx1, delta) {
    for (let i = idx1; i <= M; i = i + (i & -i)) tree[i] = tree[i] + delta;
  }
  function pref(idx1) {
    let s = 0;
    for (let i = idx1; i > 0; i = i - (i & -i)) s = s + tree[i];
    return s;
  }
  function lift(k) {
    let pos = 0, acc = 0;
    for (let bit = highBit; bit > 0; bit = bit >> 1) {
      const next = pos + bit;
      if (next <= M && acc + tree[next] < k) {
        pos = next;
        acc = acc + tree[next];
      }
    }
    return pos + 1;
  }

  return {
    claimKthAvailableSeat(k) {
      if (k < 1 || k > avail) return -1;
      const idx1 = lift(k);
      freeFlag[idx1] = 0;
      avail = avail - 1;
      add(idx1, -1);
      return idx1 - 1;
    },
    claimExactSeat(seatId) {
      const idx1 = seatId + 1;
      if (freeFlag[idx1] === 0) return false;
      freeFlag[idx1] = 0;
      avail = avail - 1;
      add(idx1, -1);
      return true;
    },
    releaseSeat(seatId) {
      const idx1 = seatId + 1;
      if (freeFlag[idx1] === 1) return false;
      freeFlag[idx1] = 1;
      avail = avail + 1;
      add(idx1, 1);
      return true;
    },
    rankAmongAvailable(seatId) {
      const idx1 = seatId + 1;
      if (freeFlag[idx1] === 0) return -1;
      return pref(idx1);
    },
  };
}`,
    naiveCode: `function createSeatReservationIndex(totalSeats = 65536) {
  const free = new Uint8Array(totalSeats).fill(1);
  return {
    claimKthAvailableSeat(k) {
      let c = 0;
      for (let i = 0; i < totalSeats; i++) if (free[i] && ++c === k) { free[i] = 0; return i; }
      return -1;
    },
    claimExactSeat(id) { if (!free[id]) return false; free[id] = 0; return true; },
    releaseSeat(id) { if (free[id]) return false; free[id] = 1; return true; },
    rankAmongAvailable(id) {
      if (!free[id]) return -1;
      let c = 0;
      for (let i = 0; i <= id; i++) c += free[i];
      return c;
    },
  };
}`,
    verifierSource: `((createSeatReservationIndex) => {
      const idx = createSeatReservationIndex(65536);
      if (idx.rankAmongAvailable(0) !== 1) throw new Error('[ZeroBucketPlateauOrIndexZeroBug] Seat 0 initial rank must be 1');
      if (idx.claimKthAvailableSeat(1) !== 0) throw new Error('[ZeroBucketPlateauOrIndexZeroBug] Expected seat 0');
      if (idx.rankAmongAvailable(0) !== -1) throw new Error('[ZeroBucketPlateauOrIndexZeroBug] Reserved seat 0 must return -1');
      for (let s = 1; s <= 2500; s++) idx.claimExactSeat(s);
      if (idx.claimKthAvailableSeat(1) !== 2501) throw new Error('[ZeroBucketPlateauOrIndexZeroBug] Gap jump expected 2501');
      if (idx.rankAmongAvailable(2502) !== 1) throw new Error('[PartialBucketOrRankValueMismatch] Seat 2502 rank expected 1');
      idx.releaseSeat(0);
      if (idx.rankAmongAvailable(2502) !== 2 || idx.claimKthAvailableSeat(1) !== 0) {
        throw new Error('[ZeroBucketPlateauOrIndexZeroBug] Released seat 0 failed');
      }

      // Scale gate: 65,536 seats, 20,000 upper-rank claims & releases!
      const idx2 = createSeatReservationIndex(65536);
      let avail = 65536, chk = 0;
      const held = [];
      for (let q = 0; q < 20000; q++) {
        if (held.length > 8000 && (q & 1) === 1) {
          const s = held.pop();
          idx2.releaseSeat(s);
          avail++;
          chk += idx2.rankAmongAvailable(s);
        } else {
          const k = Math.max(1, avail - (q & 2047));
          const s = idx2.claimKthAvailableSeat(k);
          if (s < 0) throw new Error('[ZeroBucketPlateauOrIndexZeroBug] Unexpected -1 at scale');
          held.push(s);
          avail--;
          chk += s;
        }
      }
      if (!Number.isInteger(chk) || chk <= 0) throw new Error('[PartialBucketOrRankValueMismatch] Scale checksum failed');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 5: Coordinate-Compressed Signed-Score Live Esports Leaderboard (`compressed-score-live-leaderboard`)
  // ---------------------------------------------------------------------------
  {
    id: 'compressed-score-live-leaderboard',
    fnName: 'createLiveScoreLeaderboard',
    spec: [
      'Implement `createLiveScoreLeaderboard(candidateScores)` in JavaScript where `candidateScores` is a non-empty array of up to `65,536` signed integer score values (potentially spanning `-10^9` to `+10^9`, including `0` and duplicates).',
      'Expose four methods capable of sustaining `20,000+` interleaved score updates and rank queries in milliseconds:',
      '- `upsertPlayerScore(playerId, score)`: sets or updates `playerId` (`string`) to `score` (`score` is guaranteed to appear in `candidateScores`).',
      '- `removePlayer(playerId)`: removes `playerId` if active and returns `true` (or `false` if not active).',
      '- `countStrictlyHigher(score)`: returns the number of currently active players whose score is **strictly greater** than `score` (`score` is guaranteed to appear in `candidateScores`).',
      '- `scoreAtRankFromTop(rankFromTop)`: for 1-based `1 <= rankFromTop <= activePlayerCount`, returns the score at `rankFromTop` when active players are ordered from **highest score to lowest score** (`rankFromTop = 1` is the maximum active score, `rankFromTop = activePlayerCount` is the minimum active score; return `null` if out of range).',
    ].join('\n'),
    oracleCode: `function createLiveScoreLeaderboard(candidateScores) {
  const uniq = Array.from(new Set(candidateScores)).sort((a, b) => a - b);
  const M = uniq.length;
  const highBit = 1 << Math.floor(Math.log2(M));
  const rankMap = new Map();
  for (let i = 0; i < M; i++) rankMap.set(uniq[i], i + 1);

  const tree = new Float64Array(M + 1);
  const players = new Map();
  let total = 0;

  function add(idx1, delta) {
    for (let i = idx1; i <= M; i = i + (i & -i)) tree[i] = tree[i] + delta;
  }
  function pref(idx1) {
    let s = 0;
    for (let i = idx1; i > 0; i = i - (i & -i)) s = s + tree[i];
    return s;
  }
  function liftAsc(ascRank) {
    let pos = 0, acc = 0;
    for (let bit = highBit; bit > 0; bit = bit >> 1) {
      const next = pos + bit;
      if (next <= M && acc + tree[next] < ascRank) {
        pos = next;
        acc = acc + tree[next];
      }
    }
    return pos + 1;
  }

  return {
    upsertPlayerScore(playerId, score) {
      const newIdx1 = rankMap.get(score);
      const oldIdx1 = players.get(playerId);
      if (oldIdx1 !== undefined) {
        if (oldIdx1 === newIdx1) return;
        add(oldIdx1, -1);
      } else {
        total = total + 1;
      }
      players.set(playerId, newIdx1);
      add(newIdx1, 1);
    },
    removePlayer(playerId) {
      const oldIdx1 = players.get(playerId);
      if (oldIdx1 === undefined) return false;
      players.delete(playerId);
      add(oldIdx1, -1);
      total = total - 1;
      return true;
    },
    countStrictlyHigher(score) {
      const idx1 = rankMap.get(score);
      return total - pref(idx1);
    },
    scoreAtRankFromTop(rankFromTop) {
      if (rankFromTop < 1 || rankFromTop > total) return null;
      const ascRank = total - rankFromTop + 1;
      return uniq[liftAsc(ascRank) - 1];
    },
  };
}`,
    naiveCode: `function createLiveScoreLeaderboard() {
  const players = new Map();
  return {
    upsertPlayerScore(id, sc) { players.set(id, sc); },
    removePlayer(id) { return players.delete(id); },
    countStrictlyHigher(sc) {
      let c = 0;
      for (const v of players.values()) if (v > sc) c++;
      return c;
    },
    scoreAtRankFromTop(r) {
      if (r < 1 || r > players.size) return null;
      const arr = Array.from(players.values()).sort((a, b) => b - a);
      return arr[r - 1];
    },
  };
}`,
    verifierSource: `((createLiveScoreLeaderboard) => {
      const lb = createLiveScoreLeaderboard([-500000000, 0, -500000000, 42, 900000000]);
      if (lb.scoreAtRankFromTop(1) !== null) throw new Error('[ZeroBucketPlateauOrIndexZeroBug] Empty leaderboard must return null');
      lb.upsertPlayerScore('p1', -500000000);
      lb.upsertPlayerScore('p2', 900000000);
      lb.upsertPlayerScore('p3', 0);
      lb.upsertPlayerScore('p1', 42); // update p1 from -5e8 to 42!
      if (lb.scoreAtRankFromTop(1) !== 900000000 || lb.scoreAtRankFromTop(2) !== 42 || lb.scoreAtRankFromTop(3) !== 0) {
        throw new Error('[PartialBucketOrRankValueMismatch] Top-down order failed');
      }
      if (lb.countStrictlyHigher(0) !== 2 || lb.countStrictlyHigher(42) !== 1) {
        throw new Error('[PartialBucketOrRankValueMismatch] countStrictlyHigher failed');
      }
      lb.removePlayer('p2');
      if (lb.scoreAtRankFromTop(1) !== 42) throw new Error('[ZeroBucketPlateauOrIndexZeroBug] Remove top failed');

      // Scale gate: 65,536 sparse signed scores, 20,000 interleaved upserts + bottom-tail rank queries!
      const cands = new Array(65536);
      for (let i = 0; i < 65536; i++) cands[i] = (i - 32768) * 1543;
      const pids = new Array(25000);
      for (let i = 0; i < 25000; i++) pids[i] = 'u' + i;
      const lb2 = createLiveScoreLeaderboard(cands);
      for (let i = 0; i < 25000; i++) lb2.upsertPlayerScore(pids[i], cands[(i * 17) & 65535]);
      let chk = 0;
      for (let q = 0; q < 20000; q++) {
        const sc = cands[(q * 7919) & 65535];
        lb2.upsertPlayerScore(pids[q % 25000], sc);
        chk += lb2.scoreAtRankFromTop(24000) + lb2.countStrictlyHigher(sc);
      }
      if (!Number.isFinite(chk)) throw new Error('[PartialBucketOrRankValueMismatch] Scale leaderboard failed');
      return true;
    })`,
  },
];
