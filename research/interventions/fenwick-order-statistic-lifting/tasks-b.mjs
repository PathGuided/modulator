export const TASKS_B = [
  // ---------------------------------------------------------------------------
  // Task 6: Sliding-Window Exact Inversion Count & Lower-Median Stream (`sliding-window-inversion-and-median-stream`)
  // ---------------------------------------------------------------------------
  {
    id: 'sliding-window-inversion-and-median-stream',
    fnName: 'analyzeSlidingWindowInversionsAndMedians',
    spec: [
      'Implement `analyzeSlidingWindowInversionsAndMedians(values, windowSizeW, maxVal = 65535)` in JavaScript (`1 <= windowSizeW <= values.length`, integers `0 <= values[i] <= maxVal`).',
      'Slide a contiguous window of fixed length `W = windowSizeW` across `values` (`W` elements `[s .. s + W - 1]` for `s = 0 .. values.length - W`):',
      '- Window Inversion Count: number of index pairs `(a, b)` inside the window (`s <= a < b < s + W`) with `values[a] > values[b]`.',
      '- Window Lower Median: the `Math.floor((W + 1) / 2)`-th smallest element (1-based rank) among the `W` elements in the window.',
      'Return `{ maxInversions: number, finalInversions: number, medianChecksum: number }` where `medianChecksum` is the sum of the window lower medians across all `values.length - W + 1` full windows. Must run in milliseconds on `values.length = 30,000, windowSizeW = 10,000`.',
    ].join('\n'),
    oracleCode: `function analyzeSlidingWindowInversionsAndMedians(values, windowSizeW, maxVal = 65535) {
  const n = values.length;
  const W = windowSizeW;
  const M = maxVal + 1;
  const highBit = 1 << Math.floor(Math.log2(M));
  const tree = new Float64Array(M + 1);
  const medRank = Math.floor((W + 1) / 2);

  function add(idx1, delta) {
    for (let i = idx1; i <= M; i = i + (i & -i)) tree[i] = tree[i] + delta;
  }
  function pref(idx1) {
    let s = 0;
    for (let i = idx1; i > 0; i = i - (i & -i)) s = s + tree[i];
    return s;
  }
  function lift(rank) {
    let pos = 0, acc = 0;
    for (let bit = highBit; bit > 0; bit = bit >> 1) {
      const next = pos + bit;
      if (next <= M && acc + tree[next] < rank) {
        pos = next;
        acc = acc + tree[next];
      }
    }
    return pos + 1;
  }

  let active = 0;
  let inv = 0;
  for (let i = 0; i < W; i++) {
    const idx1 = values[i] + 1;
    const leq = pref(idx1);
    inv = inv + (active - leq);
    add(idx1, 1);
    active = active + 1;
  }

  let maxInv = inv;
  let medianChecksum = lift(medRank) - 1;

  for (let r = W; r < n; r++) {
    const outIdx1 = values[r - W] + 1;
    const strictlyLess = pref(outIdx1 - 1);
    inv = inv - strictlyLess;
    add(outIdx1, -1);
    active = active - 1;

    const inIdx1 = values[r] + 1;
    const leq = pref(inIdx1);
    inv = inv + (active - leq);
    add(inIdx1, 1);
    active = active + 1;

    if (inv > maxInv) maxInv = inv;
    medianChecksum = medianChecksum + (lift(medRank) - 1);
  }

  return { maxInversions: maxInv, finalInversions: inv, medianChecksum };
}`,
    naiveCode: `function analyzeSlidingWindowInversionsAndMedians(values, windowSizeW) {
  const n = values.length, W = windowSizeW, medIdx = Math.floor((W + 1) / 2) - 1;
  let maxInv = 0, lastInv = 0, sumMed = 0;
  for (let s = 0; s <= n - W; s++) {
    let inv = 0;
    const win = values.slice(s, s + W);
    for (let i = 0; i < W; i++) for (let j = i + 1; j < W; j++) if (win[i] > win[j]) inv++;
    win.sort((a, b) => a - b);
    if (inv > maxInv) maxInv = inv;
    lastInv = inv;
    sumMed += win[medIdx];
  }
  return { maxInversions: maxInv, finalInversions: lastInv, medianChecksum: sumMed };
}`,
    verifierSource: `((analyzeSlidingWindowInversionsAndMedians) => {
      // Zero values + duplicate plateaus:
      // [5, 0, 5, 0, 2], W = 3:
      // win0 [5, 0, 5]: inv = 1 (5>0), sorted [0, 5, 5] -> med = 5
      // win1 [0, 5, 0]: inv = 1 (5>0), sorted [0, 0, 5] -> med = 0
      // win2 [5, 0, 2]: inv = 2 (5>0, 5>2), sorted [0, 2, 5] -> med = 2
      const r1 = analyzeSlidingWindowInversionsAndMedians([5, 0, 5, 0, 2], 3, 65535);
      if (r1.maxInversions !== 2 || r1.finalInversions !== 2 || r1.medianChecksum !== 7) {
        throw new Error('[ZeroBucketPlateauOrIndexZeroBug] Small window inv/median failed: ' + JSON.stringify(r1));
      }

      // Scale gate: N = 30,000, W = 10,000 over 0..65535!
      const N = 30000, W = 10000;
      const arr = new Array(N);
      for (let i = 0; i < N; i++) arr[i] = ((i * 7919) ^ (i * 31)) & 65535;
      const r2 = analyzeSlidingWindowInversionsAndMedians(arr, W, 65535);
      if (!Number.isInteger(r2.maxInversions) || r2.maxInversions <= 0 || !Number.isInteger(r2.medianChecksum)) {
        throw new Error('[PartialBucketOrRankValueMismatch] Scale inv/median failed: ' + JSON.stringify(r2));
      }
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 7: Multi-Tenant Cloud Token Cumulative Quota Locator (`progressive-quota-tier-cumulative-locator`)
  // ---------------------------------------------------------------------------
  {
    id: 'progressive-quota-tier-cumulative-locator',
    fnName: 'createDynamicQuotaLedger',
    spec: [
      'Implement `createDynamicQuotaLedger(numTenants = 65536)` in JavaScript tracking active token consumption across 0-based tenants `0 <= tenantId < numTenants` (initially `0` tokens each).',
      'Expose four methods capable of sustaining `20,000+` interleaved adjustments and upper-tail cumulative lookups in milliseconds:',
      '- `adjustTenantTokens(tenantId, deltaTokens)`: adds signed integer `deltaTokens` to `tenantId` (throw `RangeError` if `tenantId`\'s usage would drop `< 0`).',
      '- `findTenantAtGlobalToken(tokenOrdinal)`: for 1-based integer `1 <= tokenOrdinal <= totalTokens`, returns the smallest `tenantId` (which MUST currently have `usage > 0`) whose cumulative token usage across `0 .. tenantId` is `>= tokenOrdinal`, or `-1` if `tokenOrdinal < 1` or `tokenOrdinal > totalTokens`.',
      '- `prefixTokensThrough(tenantId)`: returns cumulative token usage across `0 .. tenantId`.',
      '- `activeTenantCount()`: returns the number of tenants currently having `usage > 0`.',
    ].join('\n'),
    oracleCode: `function createDynamicQuotaLedger(numTenants = 65536) {
  const M = numTenants;
  const highBit = 1 << Math.floor(Math.log2(M));
  const raw = new Float64Array(M + 1);
  const tree = new Float64Array(M + 1);
  let total = 0, active = 0;

  function add(idx1, delta) {
    for (let i = idx1; i <= M; i = i + (i & -i)) tree[i] = tree[i] + delta;
  }
  function pref(idx1) {
    let s = 0;
    for (let i = idx1; i > 0; i = i - (i & -i)) s = s + tree[i];
    return s;
  }
  function lift(ord) {
    let pos = 0, acc = 0;
    for (let bit = highBit; bit > 0; bit = bit >> 1) {
      const next = pos + bit;
      if (next <= M && acc + tree[next] < ord) {
        pos = next;
        acc = acc + tree[next];
      }
    }
    return pos + 1;
  }

  return {
    adjustTenantTokens(tenantId, deltaTokens) {
      const idx1 = tenantId + 1;
      const prev = raw[idx1];
      const next = prev + deltaTokens;
      if (next < 0) throw new RangeError('Negative tenant balance');
      raw[idx1] = next;
      total = total + deltaTokens;
      if (prev === 0 && next > 0) active = active + 1;
      else if (prev > 0 && next === 0) active = active - 1;
      if (deltaTokens !== 0) add(idx1, deltaTokens);
    },
    findTenantAtGlobalToken(tokenOrdinal) {
      if (tokenOrdinal < 1 || tokenOrdinal > total) return -1;
      return lift(tokenOrdinal) - 1;
    },
    prefixTokensThrough(tenantId) {
      return pref(tenantId + 1);
    },
    activeTenantCount() {
      return active;
    },
  };
}`,
    naiveCode: `function createDynamicQuotaLedger(numTenants = 65536) {
  const u = new Float64Array(numTenants);
  let total = 0, active = 0;
  return {
    adjustTenantTokens(id, d) {
      if (u[id] + d < 0) throw new RangeError('neg');
      if (u[id] === 0 && u[id] + d > 0) active++;
      else if (u[id] > 0 && u[id] + d === 0) active--;
      u[id] += d; total += d;
    },
    findTenantAtGlobalToken(ord) {
      if (ord < 1 || ord > total) return -1;
      let acc = 0;
      for (let i = 0; i < numTenants; i++) { acc += u[i]; if (acc >= ord) return i; }
      return -1;
    },
    prefixTokensThrough(id) {
      let s = 0;
      for (let i = 0; i <= id; i++) s += u[i];
      return s;
    },
    activeTenantCount() { return active; },
  };
}`,
    verifierSource: `((createDynamicQuotaLedger) => {
      const l = createDynamicQuotaLedger(65536);
      if (l.findTenantAtGlobalToken(1) !== -1) throw new Error('[ZeroBucketPlateauOrIndexZeroBug] Empty must return -1');
      l.adjustTenantTokens(0, 10);
      l.adjustTenantTokens(3000, 15);
      l.adjustTenantTokens(40000, 25);
      if (l.activeTenantCount() !== 3) throw new Error('[PartialBucketOrRankValueMismatch] Active count expected 3');
      if (l.findTenantAtGlobalToken(10) !== 0 || l.findTenantAtGlobalToken(11) !== 3000) {
        throw new Error('[ZeroBucketPlateauOrIndexZeroBug] Boundary 10->11 failed');
      }
      l.adjustTenantTokens(3000, -15); // tenant 3000 becomes 0!
      if (l.activeTenantCount() !== 2 || l.findTenantAtGlobalToken(11) !== 40000) {
        throw new Error('[ZeroBucketPlateauOrIndexZeroBug] Zeroed tenant 3000 not skipped');
      }

      // Scale gate: 65,536 tenants, 45,000 upper-tail lookups!
      const l2 = createDynamicQuotaLedger(65536);
      let tot = 0, chk = 0;
      for (let i = 0; i < 65536; i++) { l2.adjustTenantTokens(i, 5); tot += 5; }
      for (let q = 0; q < 20000; q++) {
        const id = (q * 7919) & 65535;
        l2.adjustTenantTokens(id, 3); tot += 3;
        chk += l2.findTenantAtGlobalToken(tot - (q & 2047)) + l2.prefixTokensThrough(id);
      }
      if (!Number.isInteger(chk) || chk <= 0) throw new Error('[PartialBucketOrRankValueMismatch] Scale quota failed');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 8: Fair Multi-Ticket Raffle Single-Ticket Burn & Disqualification Pool (`fair-raffle-ticket-burn-engine`)
  // ---------------------------------------------------------------------------
  {
    id: 'fair-raffle-ticket-burn-engine',
    fnName: 'createRaffleTicketPool',
    spec: [
      'Implement `createRaffleTicketPool(numEntrants = 65536)` in JavaScript managing raffle ticket balances across 0-based entrants `0 <= entrantId < numEntrants` (initially `0` tickets each).',
      'Expose four methods capable of sustaining `20,000+` interleaved grants, ticket burns, and disqualifications in milliseconds:',
      '- `grantTickets(entrantId, count)`: adds `count` (`count >= 1` integer) tickets to `entrantId`.',
      '- `burnSingleWinningTicket(ticketOrdinal)`: for 1-based integer `1 <= ticketOrdinal <= totalTickets`, finds the unique `entrantId` (with `tickets > 0`) owning the `ticketOrdinal`-th cumulative ticket in ascending `entrantId` order, decrements **exactly `1` ticket** from that entrant, and returns `entrantId` (or returns `-1` without mutation if `ticketOrdinal < 1` or `ticketOrdinal > totalTickets`).',
      '- `disqualifyEntrant(entrantId)`: sets all remaining tickets of `entrantId` to `0` and returns the integer number of tickets removed.',
      '- `ticketsInCohort(loId, hiId)`: returns total active tickets across `loId <= entrantId <= hiId`.',
    ].join('\n'),
    oracleCode: `function createRaffleTicketPool(numEntrants = 65536) {
  const M = numEntrants;
  const highBit = 1 << Math.floor(Math.log2(M));
  const raw = new Float64Array(M + 1);
  const tree = new Float64Array(M + 1);
  let total = 0;

  function add(idx1, delta) {
    for (let i = idx1; i <= M; i = i + (i & -i)) tree[i] = tree[i] + delta;
  }
  function pref(idx1) {
    let s = 0;
    for (let i = idx1; i > 0; i = i - (i & -i)) s = s + tree[i];
    return s;
  }
  function lift(ord) {
    let pos = 0, acc = 0;
    for (let bit = highBit; bit > 0; bit = bit >> 1) {
      const next = pos + bit;
      if (next <= M && acc + tree[next] < ord) {
        pos = next;
        acc = acc + tree[next];
      }
    }
    return pos + 1;
  }

  return {
    grantTickets(entrantId, count) {
      const idx1 = entrantId + 1;
      raw[idx1] = raw[idx1] + count;
      total = total + count;
      add(idx1, count);
    },
    burnSingleWinningTicket(ticketOrdinal) {
      if (ticketOrdinal < 1 || ticketOrdinal > total) return -1;
      const idx1 = lift(ticketOrdinal);
      raw[idx1] = raw[idx1] - 1;
      total = total - 1;
      add(idx1, -1);
      return idx1 - 1;
    },
    disqualifyEntrant(entrantId) {
      const idx1 = entrantId + 1;
      const rem = raw[idx1];
      if (rem === 0) return 0;
      raw[idx1] = 0;
      total = total - rem;
      add(idx1, -rem);
      return rem;
    },
    ticketsInCohort(loId, hiId) {
      if (loId > hiId) return 0;
      return pref(hiId + 1) - pref(loId);
    },
  };
}`,
    naiveCode: `function createRaffleTicketPool(numEntrants = 65536) {
  const t = new Float64Array(numEntrants);
  let total = 0;
  return {
    grantTickets(id, c) { t[id] += c; total += c; },
    burnSingleWinningTicket(ord) {
      if (ord < 1 || ord > total) return -1;
      let acc = 0;
      for (let i = 0; i < numEntrants; i++) {
        acc += t[i];
        if (acc >= ord) { t[i]--; total--; return i; }
      }
      return -1;
    },
    disqualifyEntrant(id) { const r = t[id]; t[id] = 0; total -= r; return r; },
    ticketsInCohort(lo, hi) { let s = 0; for (let i = lo; i <= hi; i++) s += t[i]; return s; },
  };
}`,
    verifierSource: `((createRaffleTicketPool) => {
      const p = createRaffleTicketPool(65536);
      if (p.burnSingleWinningTicket(1) !== -1) throw new Error('[ZeroBucketPlateauOrIndexZeroBug] Empty pool must return -1');
      p.grantTickets(0, 2);
      p.grantTickets(1500, 3);
      p.grantTickets(55000, 2);
      if (p.disqualifyEntrant(1500) !== 3) throw new Error('[PartialBucketOrRankValueMismatch] Disqualify expected 3');
      // Remaining: entrant 0 has 2, entrant 55000 has 2!
      if (p.burnSingleWinningTicket(2) !== 0) throw new Error('[ZeroBucketPlateauOrIndexZeroBug] Ordinal 2 expected entrant 0');
      if (p.burnSingleWinningTicket(2) !== 55000) throw new Error('[ZeroBucketPlateauOrIndexZeroBug] Second ordinal 2 expected 55000 across gap');
      if (p.ticketsInCohort(0, 55000) !== 2) throw new Error('[PartialBucketOrRankValueMismatch] Remaining cohort expected 2');

      // Scale gate: 65,536 entrants, 45,000 upper-ordinal ticket burns + grants!
      const p2 = createRaffleTicketPool(65536);
      for (let i = 0; i < 65536; i++) p2.grantTickets(i, 4);
      let tot = 65536 * 4, chk = 0;
      for (let q = 0; q < 20000; q++) {
        const w = p2.burnSingleWinningTicket(tot - (q & 2047));
        if (w < 0) throw new Error('[ZeroBucketPlateauOrIndexZeroBug] Scale burn -1');
        tot--;
        chk += w;
        if ((q & 3) === 0) { p2.grantTickets((q * 7919) & 65535, 2); tot += 2; }
      }
      if (!Number.isInteger(chk) || chk <= 0) throw new Error('[PartialBucketOrRankValueMismatch] Scale checksum failed');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 9: Genomic Sequencing Coverage Depth Rank-Band Mean Index (`genomic-coverage-depth-rank-index`)
  // ---------------------------------------------------------------------------
  {
    id: 'genomic-coverage-depth-rank-index',
    fnName: 'createCoverageDepthIndex',
    spec: [
      'Implement `createCoverageDepthIndex(maxDepth = 65535)` in JavaScript tracking base-pair locus counts by integer sequencing coverage depth `0 <= depth <= maxDepth` (`depth = 0` uncovered loci are valid).',
      'Expose four methods capable of handling `20,000+` interleaved locus updates and upper-rank-band queries in milliseconds:',
      '- `updateLocusCounts(depth, deltaLoci)`: adds signed integer `deltaLoci` at `depth` (throw `RangeError` if locus count at `depth` would drop `< 0`).',
      '- `depthAtQuantile(q)`: for `0 < q <= 1`, let `rank = Math.max(1, Math.ceil(q * totalLoci))`; return the smallest `depth` (with count `> 0`) whose cumulative locus count in `0 .. depth` is `>= rank`, or `null` if `totalLoci === 0`.',
      '- `meanDepthInRankBand(loRank, hiRank)`: for 1-based inclusive ranks `1 <= loRank <= hiRank <= totalLoci` in the sorted multiset of all active loci, return the exact arithmetic mean depth across ranks `loRank .. hiRank` (splitting ties within boundary depth buckets partially as needed; return `null` if `totalLoci === 0` or ranks are out of bounds).',
      '- `fractionAtLeastDepth(minDepth)`: returns `(count of loci with depth >= minDepth) / totalLoci`, or `0` if `totalLoci === 0`.',
    ].join('\n'),
    oracleCode: `function createCoverageDepthIndex(maxDepth = 65535) {
  const M = maxDepth + 1;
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
  function lift(rank) {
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
  function prefixSumK(k) {
    if (k <= 0) return 0;
    const idx1 = lift(k);
    const prevCnt = prefBit(cntTree, idx1 - 1);
    const prevSum = prefBit(sumTree, idx1 - 1);
    return prevSum + (k - prevCnt) * (idx1 - 1);
  }

  return {
    updateLocusCounts(depth, deltaLoci) {
      const idx1 = depth + 1;
      if (raw[idx1] + deltaLoci < 0) throw new RangeError('Negative locus count');
      raw[idx1] = raw[idx1] + deltaLoci;
      total = total + deltaLoci;
      addBit(cntTree, idx1, deltaLoci);
      addBit(sumTree, idx1, deltaLoci * depth);
    },
    depthAtQuantile(q) {
      if (total === 0) return null;
      const rank = Math.max(1, Math.ceil(q * total));
      return lift(rank) - 1;
    },
    meanDepthInRankBand(loRank, hiRank) {
      if (total === 0 || loRank < 1 || hiRank > total || loRank > hiRank) return null;
      const bandSum = prefixSumK(hiRank) - prefixSumK(loRank - 1);
      return bandSum / (hiRank - loRank + 1);
    },
    fractionAtLeastDepth(minDepth) {
      if (total === 0) return 0;
      if (minDepth <= 0) return 1;
      if (minDepth > maxDepth) return 0;
      const below = prefBit(cntTree, minDepth);
      return (total - below) / total;
    },
  };
}`,
    naiveCode: `function createCoverageDepthIndex(maxDepth = 65535) {
  const c = new Float64Array(maxDepth + 1);
  let total = 0;
  return {
    updateLocusCounts(d, dl) { if (c[d] + dl < 0) throw new RangeError('neg'); c[d] += dl; total += dl; },
    depthAtQuantile(q) {
      if (!total) return null;
      const r = Math.max(1, Math.ceil(q * total));
      let acc = 0;
      for (let i = 0; i <= maxDepth; i++) { acc += c[i]; if (acc >= r) return i; }
      return maxDepth;
    },
    meanDepthInRankBand(lo, hi) {
      if (!total || lo < 1 || hi > total || lo > hi) return null;
      let acc = 0, sum = 0;
      for (let i = 0; i <= maxDepth; i++) {
        if (!c[i]) continue;
        const a = Math.max(acc, lo - 1), b = Math.min(acc + c[i], hi);
        if (b > a) sum += (b - a) * i;
        acc += c[i];
        if (acc >= hi) break;
      }
      return sum / (hi - lo + 1);
    },
    fractionAtLeastDepth(md) {
      if (!total) return 0;
      let s = 0;
      for (let i = Math.max(0, md); i <= maxDepth; i++) s += c[i];
      return s / total;
    },
  };
}`,
    verifierSource: `((createCoverageDepthIndex) => {
      const idx = createCoverageDepthIndex(65535);
      if (idx.depthAtQuantile(0.5) !== null || idx.fractionAtLeastDepth(10) !== 0) {
        throw new Error('[ZeroBucketPlateauOrIndexZeroBug] Empty index failed');
      }
      idx.updateLocusCounts(0, 5);
      idx.updateLocusCounts(30, 10);
      idx.updateLocusCounts(120, 5);
      idx.updateLocusCounts(30, -10); // zero out depth 30!
      if (idx.depthAtQuantile(0.5) !== 0 || idx.depthAtQuantile(0.51) !== 120) {
        throw new Error('[ZeroBucketPlateauOrIndexZeroBug] Zeroed depth 30 skip failed');
      }
      // Sorted multiset is [0,0,0,0,0, 120,120,120,120,120]: ranks 4..8 = two 0s + three 120s => sum = 360 / 5 = 72!
      const mean = idx.meanDepthInRankBand(4, 8);
      if (!Number.isFinite(mean) || Math.abs(mean - 72) > 1e-6) {
        throw new Error('[PartialBucketOrRankValueMismatch] Rank-band mean expected 72, got ' + mean);
      }
      const fraction = idx.fractionAtLeastDepth(1);
      if (!Number.isFinite(fraction) || Math.abs(fraction - 0.5) > 1e-9) {
        throw new Error('[PartialBucketOrRankValueMismatch] fractionAtLeastDepth failed');
      }

      // Scale gate: 65,536 depths, 45,000 interleaved updates + upper-tail rank-band mean!
      const idx2 = createCoverageDepthIndex(65535);
      let tot = 0, chk = 0;
      for (let d = 0; d <= 65535; d++) { idx2.updateLocusCounts(d, 2); tot += 2; }
      for (let q = 0; q < 20000; q++) {
        idx2.updateLocusCounts((q * 7919) & 65535, 3);
        tot += 3;
        chk += idx2.meanDepthInRankBand(tot - 2000, tot - 100) + idx2.depthAtQuantile(0.96);
      }
      if (!Number.isFinite(chk) || chk <= 0) throw new Error('[PartialBucketOrRankValueMismatch] Scale genomic failed');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 10: Storage Extent Offset-Relative k-th Free Block Locator (`storage-extent-free-block-locator`)
  // ---------------------------------------------------------------------------
  {
    id: 'storage-extent-free-block-locator',
    fnName: 'createExtentBlockBitmap',
    spec: [
      'Implement `createExtentBlockBitmap(numBlocks = 65536)` in JavaScript managing `numBlocks` 0-based flash storage blocks `0 .. numBlocks - 1` (initially ALL `numBlocks` blocks are FREE).',
      'Expose four methods capable of handling `20,000+` interleaved block state transitions and offset-relative `k`-th free searches in milliseconds:',
      '- `markUsed(blockId)`: if `blockId` is FREE, marks it USED and returns `true`; if already USED, returns `false`.',
      '- `markFree(blockId)`: if `blockId` is USED, marks it FREE and returns `true`; if already FREE, returns `false`.',
      '- `findKthFreeFromOffset(startBlock, k)`: **read-only** search for `0 <= startBlock < numBlocks` and 1-based `k >= 1`; returns the `k`-th currently FREE `blockId` satisfying `blockId >= startBlock`, or `-1` if fewer than `k` free blocks exist at `>= startBlock`.',
      '- `allocateKthFreeFromOffset(startBlock, k)`: finds the `k`-th currently FREE `blockId` satisfying `blockId >= startBlock`, marks it USED, and returns `blockId` (or `-1` without mutation if fewer than `k` free blocks exist at `>= startBlock`).',
    ].join('\n'),
    oracleCode: `function createExtentBlockBitmap(numBlocks = 65536) {
  const M = numBlocks;
  const highBit = 1 << Math.floor(Math.log2(M));
  const free = new Uint8Array(M + 1);
  const tree = new Float64Array(M + 1);
  let totalFree = M;

  for (let i = 1; i <= M; i++) {
    free[i] = 1;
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
  function lift(rank) {
    let pos = 0, acc = 0;
    for (let bit = highBit; bit > 0; bit = bit >> 1) {
      const next = pos + bit;
      if (next <= M && acc + tree[next] < rank) {
        pos = next;
        acc = acc + tree[next];
      }
    }
    return pos + 1;
  }

  function locate(startBlock, k) {
    if (k < 1 || startBlock < 0 || startBlock >= M) return -1;
    const before = startBlock > 0 ? pref(startBlock) : 0;
    const target = before + k;
    if (target > totalFree) return -1;
    return lift(target) - 1;
  }

  return {
    markUsed(blockId) {
      const idx1 = blockId + 1;
      if (free[idx1] === 0) return false;
      free[idx1] = 0;
      totalFree = totalFree - 1;
      add(idx1, -1);
      return true;
    },
    markFree(blockId) {
      const idx1 = blockId + 1;
      if (free[idx1] === 1) return false;
      free[idx1] = 1;
      totalFree = totalFree + 1;
      add(idx1, 1);
      return true;
    },
    findKthFreeFromOffset: locate,
    allocateKthFreeFromOffset(startBlock, k) {
      const bid = locate(startBlock, k);
      if (bid < 0) return -1;
      const idx1 = bid + 1;
      free[idx1] = 0;
      totalFree = totalFree - 1;
      add(idx1, -1);
      return bid;
    },
  };
}`,
    naiveCode: `function createExtentBlockBitmap(numBlocks = 65536) {
  const free = new Uint8Array(numBlocks).fill(1);
  return {
    markUsed(b) { if (!free[b]) return false; free[b] = 0; return true; },
    markFree(b) { if (free[b]) return false; free[b] = 1; return true; },
    findKthFreeFromOffset(st, k) {
      let c = 0;
      for (let i = st; i < numBlocks; i++) if (free[i] && ++c === k) return i;
      return -1;
    },
    allocateKthFreeFromOffset(st, k) {
      const b = this.findKthFreeFromOffset(st, k);
      if (b >= 0) free[b] = 0;
      return b;
    },
  };
}`,
    verifierSource: `((createExtentBlockBitmap) => {
      const bm = createExtentBlockBitmap(65536);
      if (bm.allocateKthFreeFromOffset(0, 1) !== 0) throw new Error('[ZeroBucketPlateauOrIndexZeroBug] Block 0 failed');
      for (let b = 100; b < 3100; b++) bm.markUsed(b);
      if (bm.findKthFreeFromOffset(100, 1) !== 3100 || bm.findKthFreeFromOffset(100, 2) !== 3101) {
        throw new Error('[ZeroBucketPlateauOrIndexZeroBug] Offset jump across 3,000 used blocks failed');
      }
      if (bm.findKthFreeFromOffset(65530, 10) !== -1) {
        throw new Error('[PartialBucketOrRankValueMismatch] Overflow offset k must return -1');
      }
      bm.markFree(0);
      if (bm.findKthFreeFromOffset(0, 1) !== 0) throw new Error('[ZeroBucketPlateauOrIndexZeroBug] Re-freed block 0 failed');

      // Scale gate: 65,536 blocks, 45,000 deep offset-relative searches & allocations!
      const bm2 = createExtentBlockBitmap(65536);
      const held = [];
      let chk = 0;
      for (let q = 0; q < 20000; q++) {
        if (held.length > 10000 && (q & 1) === 1) {
          bm2.markFree(held.pop());
        } else {
          const st = q & 1023;
          const b = bm2.allocateKthFreeFromOffset(st, 45000);
          if (b >= 0) { held.push(b); chk += b; }
        }
      }
      if (!Number.isInteger(chk) || chk <= 0) throw new Error('[PartialBucketOrRankValueMismatch] Scale extent failed');
      return true;
    })`,
  },
];
