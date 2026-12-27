// Tasks 1-5 for vose-exact-rational-alias-sampling (strictly disjoint from all calibration tasks).

export function makeVoseEngineHelper(mode) {
  if (mode === 'bigint') {
    return `
      function buildTable(items) {
        const active = [];
        let W = 0n;
        for (let i = 0; i < items.length; i++) {
          const w = BigInt(items[i].w);
          if (w > 0n) { active.push({ val: items[i].val, w }); W = W + w; }
        }
        if (active.length === 0) return null;
        const K = active.length, Kb = BigInt(K);
        const s = active.map(a => a.w * Kb);
        const th = new Array(K).fill(0n);
        const al = new Int32Array(K);
        const sm = [], lg = [];
        for (let i = 0; i < K; i++) (s[i] < W ? sm : lg).push(i);
        while (sm.length > 0 && lg.length > 0) {
          const l = sm.pop(), g = lg.pop();
          th[l] = s[l]; al[l] = g;
          s[g] = (s[g] + s[l]) - W;
          (s[g] < W ? sm : lg).push(g);
        }
        while (lg.length > 0) { const g = lg.pop(); th[g] = W; al[g] = g; }
        const Wf = Number(W);
        const probs = th.map(t => Number(t) / Wf);
        function draw(uSlot, uCoin) {
          let idx = Math.floor(uSlot * K);
          if (idx >= K) idx = K - 1;
          if (idx < 0) idx = 0;
          return active[uCoin < probs[idx] ? idx : al[idx]].val;
        }
        return { active, al, probs, K, draw };
      }
    `;
  }
  if (mode === 'float') {
    return `
      function buildTable(items) {
        const active = [];
        let W = 0;
        for (let i = 0; i < items.length; i++) {
          if (items[i].w > 0) { active.push({ val: items[i].val, w: items[i].w }); W = W + items[i].w; }
        }
        if (active.length === 0) return null;
        const K = active.length;
        const prob = active.map(a => (a.w / W) * K);
        const probs = new Float64Array(K);
        const al = new Int32Array(K);
        const sm = [], lg = [];
        for (let i = 0; i < K; i++) (prob[i] < 1 ? sm : lg).push(i);
        while (sm.length > 0 && lg.length > 0) {
          const l = sm.pop(), g = lg.pop();
          probs[l] = prob[l]; al[l] = g;
          prob[g] = (prob[g] + prob[l]) - 1;
          (prob[g] < 1 ? sm : lg).push(g);
        }
        while (lg.length > 0) { const g = lg.pop(); probs[g] = 1; al[g] = g; }
        while (sm.length > 0) { const l = sm.pop(); probs[l] = 1; al[l] = l; }
        function draw(uSlot, uCoin) {
          let idx = Math.floor(uSlot * K);
          if (idx >= K) idx = K - 1;
          return active[uCoin < probs[idx] ? idx : al[idx]].val;
        }
        return { active, al, probs, K, draw };
      }
    `;
  }
  // walker-no-small-drain decoy
  return `
    function buildTable(items) {
      const active = [];
      let W = 0;
      for (let i = 0; i < items.length; i++) {
        if (items[i].w > 0) { active.push({ val: items[i].val, w: items[i].w }); W = W + items[i].w; }
      }
      if (active.length === 0) return null;
      const K = active.length;
      const prob = active.map(a => (a.w * K) / W);
      const probs = new Float64Array(K);
      const al = new Int32Array(K).fill(-1);
      const sm = [], lg = [];
      for (let i = 0; i < K; i++) (prob[i] < 1 ? sm : lg).push(i);
      while (sm.length > 0 && lg.length > 0) {
        const l = sm.pop(), g = lg.pop();
        probs[l] = prob[l]; al[l] = g;
        prob[g] = (prob[g] + prob[l]) - 1;
        (prob[g] < 1 ? sm : lg).push(g);
      }
      while (lg.length > 0) { const g = lg.pop(); probs[g] = 1; al[g] = g; }
      function draw(uSlot, uCoin) {
        let idx = Math.floor(uSlot * K);
        if (idx >= K) idx = K - 1;
        const chosen = uCoin < probs[idx] ? idx : al[idx];
        return active[chosen].val;
      }
      return { active, al, probs, K, draw };
    }
  `;
}

// Sum each outcome's slot contributions with compensation so the grader's
// own rounding error on a dominant bucket stays below the 1e-13 tolerance.
export const MASS_CHECK = `
  function slotMass(slots, primary, alias, share) {
    const sums = new Map(), errors = new Map();
    function add(id, probability) {
      const total = sums.get(id) ?? 0;
      const delta = probability / slots.length - (errors.get(id) ?? 0);
      const next = total + delta;
      errors.set(id, (next - total) - delta);
      sums.set(id, next);
    }
    for (const slot of slots) {
      const p = slot[share];
      if (!Number.isFinite(p) || p < 0 || p > 1) return null;
      add(slot[primary], p);
      if (p < 1) add(slot[alias], 1 - p);
    }
    return sums;
  }
`;

export const TASKS_A = [
  {
    id: 'weighted-dns-srv-record-selector',
    entryFn: 'createDnsSrvAliasSelector',
    spec: `Implement \`function createDnsSrvAliasSelector(srvRecords)\` building an O(N)-constructed, O(1)-query two-outcome alias selector over \`N\` (\`1 <= N <= 10,000\`) DNS SRV target records:
- \`srvRecords\`: array of \`{ host, weight }\` (\`host\` distinct string, \`weight\` integer \`0 <= weight <= 10^12\`; if total weight is \`0\`, return \`null\`).
- Return \`{ resolveHost(uSlot, uCoin), slotCount(), inspectSlots() }\`:
  - \`resolveHost(uSlot, uCoin)\` (\`0 <= uSlot < 1\`, \`0 <= uCoin < 1\`): selects slot \`Math.floor(uSlot * K)\` (\`K = slotCount()\`) and returns the chosen \`host\` string in O(1) time (never returning any zero-weight host).
  - \`slotCount()\` -> integer \`K >= 1\`.
  - \`inspectSlots()\` -> array of \`K\` objects \`[{ primaryHost, aliasHost, primaryShare }, ...]\` (\`primaryShare\` JS \`Number\` in \`[0, 1]\`) conserving every host's exact selection probability \`weight / totalWeight\`.`,
    ...(() => {
      const wrap = mode => `function createDnsSrvAliasSelector(srvRecords) {
        ${makeVoseEngineHelper(mode)}
        const tb = buildTable(srvRecords.map(r => ({ val: r.host, w: r.weight })));
        if (!tb) return null;
        return {
          resolveHost: tb.draw,
          slotCount: () => tb.K,
          inspectSlots: () => Array.from({ length: tb.K }, (_, i) => ({
            primaryHost: tb.active[i].val,
            aliasHost: tb.al[i] >= 0 ? tb.active[tb.al[i]].val : '',
            primaryShare: tb.probs[i],
          })),
        };
      }`;
      return {
        oracleCode: wrap('bigint'),
        floatVoseDecoyCode: wrap('float'),
        walkerBugDecoyCode: wrap('walker'),
      };
    })(),
    gate1Script: `
      ${MASS_CHECK}
      const N = 10000, avg = 100000000, W = N * avg;
      for (const layout of ['sym', 'end']) {
        const recs = [];
        for (let i = 0; i < N; i++) {
          let w = 1;
          if (layout === 'sym') {
            if (i === 0 || i === 9998) w = avg + 500;
            else if (i === 5000) w = 9998 * avg - 9997 - 1000;
          } else {
            if (i === 9998) w = 2 * avg;
            else if (i === 9999) w = 9998 * avg - 9998;
          }
          recs.push({ host: 'h' + i, weight: w });
        }
        const sel = __candFn(recs);
        const slots = sel.inspectSlots();
        const mass = slotMass(slots, 'primaryHost', 'aliasHost', 'primaryShare');
        if (!mass) return { ok: false, reason: 'bad_share' };
        for (let idx = 0; idx < N; idx++) {
          const tru = recs[idx].weight / W;
          const got = mass.get('h' + idx) || 0;
          if (Math.abs(got - tru) / tru > 1e-13) return { ok: false, fault: 'float_skew_conservation_drift', reason: layout + '_idx_' + idx };
        }
      }
      return { ok: true };
    `,
    gate2Script: `
      if (__candFn([{ host: 'a', weight: 0 }, { host: 'b', weight: 0 }]) !== null) return { ok: false, reason: 'zero_not_null' };
      const sel = __candFn([
        { host: 'dead0', weight: 0 },
        { host: 's1', weight: 1 },
        { host: 's2', weight: 1 },
        { host: 's3', weight: 5 },
        { host: 'dead4', weight: 0 },
      ]);
      const slots = sel.inspectSlots();
      const K = slots.length;
      const mass = new Map();
      for (let i = 0; i < K; i++) {
        const sl = slots[i];
        if (!sl.primaryHost || !sl.aliasHost) return { ok: false, reason: 'missing_host_walker_drain' };
        mass.set(sl.primaryHost, (mass.get(sl.primaryHost) || 0) + sl.primaryShare / K);
        if (sl.primaryShare < 1) mass.set(sl.aliasHost, (mass.get(sl.aliasHost) || 0) + (1 - sl.primaryShare) / K);
        if (sel.resolveHost((i + 0.1) / K, 0.0).startsWith('dead')) return { ok: false, reason: 'drew_dead' };
      }
      if ((mass.get('dead0') || 0) !== 0 || Math.abs((mass.get('s3') || 0) - 5 / 7) > 1e-14) return { ok: false, reason: 'non_dyadic_7' };
      return { ok: true };
    `,
    gate3Script: `
      const sel = __candFn([{ host: 'x', weight: 2 }, { host: 'y', weight: 7 }, { host: 'z', weight: 11 }]);
      const slots = sel.inspectSlots();
      const K = sel.slotCount();
      if (typeof K !== 'number' || K !== slots.length) return { ok: false, reason: 'K_mismatch' };
      for (let i = 0; i < K; i++) {
        const uS = (i + 0.5) / K;
        const p = slots[i].primaryShare;
        if (!Number.isFinite(p) || p < 0 || p > 1) return { ok: false, reason: 'bad_share' };
        if (p > 1e-6 && sel.resolveHost(uS, p * 0.5) !== slots[i].primaryHost) return { ok: false, reason: 'below_thresh' };
        if (p < 1 - 1e-6 && sel.resolveHost(uS, p + (1 - p) * 0.5) !== slots[i].aliasHost) return { ok: false, reason: 'above_thresh' };
      }
      return { ok: true };
    `,
    gate4Script: `
      const recs = Array.from({ length: 10000 }, (_, i) => ({ host: 'n' + i, weight: 1 + (i % 50) }));
      const sel = __candFn(recs);
      const t0 = Date.now();
      let len = 0;
      for (let k = 0; k < 250000; k++) {
        len = len + sel.resolveHost(((k * 2654435761) >>> 0) / 4294967296, (((k + 9) * 2246822519) >>> 0) / 4294967296).length;
      }
      if (Date.now() - t0 > 750 || len === 0) return { ok: false, fault: 'linear_scan_timeout', reason: 'slow' };
      return { ok: true };
    `,
  },
  {
    id: 'monte-carlo-photon-scattering-table',
    entryFn: 'createPhaseScatteringSampler',
    spec: `Implement \`function createPhaseScatteringSampler(crossSections)\` building an O(N)-constructed, O(1)-draw two-outcome alias sampler over \`N\` (\`1 <= N <= 10,000\`) discrete scattering-angle bins:
- \`crossSections\`: array of \`N\` non-negative integer scattering weights (\`0 <= crossSections[i] <= 10^12\`; if all weights are \`0\`, return \`null\`).
- Return \`{ sampleBin(uSlot, uCoin), numSlots(), exportSlots() }\`:
  - \`sampleBin(uSlot, uCoin)\` (\`0 <= uSlot < 1\`, \`0 <= uCoin < 1\`): selects slot \`Math.floor(uSlot * K)\` (\`K = numSlots()\`) and returns a bin index (\`Number\` in \`0 .. N - 1\`) in O(1) time (never returning zero-weight forbidden bands).
  - \`numSlots()\` -> integer \`K >= 1\`.
  - \`exportSlots()\` -> array of \`K\` objects \`[{ bin, aliasBin, prob }, ...]\` (\`bin, aliasBin\` integer indices in \`0 .. N - 1\`; \`prob\` JS \`Number\` in \`[0, 1]\`) conserving every bin's exact probability \`crossSections[i] / totalCrossSection\`.`,
    ...(() => {
      const wrap = mode => `function createPhaseScatteringSampler(crossSections) {
        ${makeVoseEngineHelper(mode)}
        const tb = buildTable(crossSections.map((w, idx) => ({ val: idx, w })));
        if (!tb) return null;
        return {
          sampleBin: tb.draw,
          numSlots: () => tb.K,
          exportSlots: () => Array.from({ length: tb.K }, (_, i) => ({
            bin: tb.active[i].val,
            aliasBin: tb.al[i] >= 0 ? tb.active[tb.al[i]].val : -1,
            prob: tb.probs[i],
          })),
        };
      }`;
      return {
        oracleCode: wrap('bigint'),
        floatVoseDecoyCode: wrap('float'),
        walkerBugDecoyCode: wrap('walker'),
      };
    })(),
    gate1Script: `
      ${MASS_CHECK}
      const N = 10000, avg = 100000000, W = N * avg;
      for (const layout of ['sym', 'end']) {
        const cs = new Array(N).fill(1);
        if (layout === 'sym') { cs[0] = avg + 500; cs[9998] = avg + 500; cs[5000] = 9998 * avg - 9997 - 1000; }
        else { cs[9998] = 2 * avg; cs[9999] = 9998 * avg - 9998; }
        const smp = __candFn(cs);
        const slots = smp.exportSlots();
        const mass = slotMass(slots, 'bin', 'aliasBin', 'prob');
        if (!mass) return { ok: false, reason: 'bad_share' };
        for (let idx = 0; idx < N; idx++) {
          const tru = cs[idx] / W;
          if (Math.abs((mass.get(idx) ?? 0) - tru) / tru > 1e-13) return { ok: false, fault: 'float_skew_conservation_drift', reason: layout + '_' + idx };
        }
      }
      return { ok: true };
    `,
    gate2Script: `
      if (__candFn([0, 0]) !== null) return { ok: false, reason: 'expected_null' };
      const smp = __candFn([0, 1, 1, 5, 0]);
      const sls = smp.exportSlots();
      const K = sls.length;
      const mass = [0, 0, 0, 0, 0];
      for (let i = 0; i < K; i++) {
        if (sls[i].bin < 0 || sls[i].aliasBin < 0) return { ok: false, reason: 'walker_drain_neg_alias' };
        mass[sls[i].bin] += sls[i].prob / K;
        if (sls[i].prob < 1) mass[sls[i].aliasBin] += (1 - sls[i].prob) / K;
        const d = smp.sampleBin((i + 0.1) / K, 0.0);
        if (d === 0 || d === 4) return { ok: false, reason: 'drew_forbidden_band' };
      }
      if (mass[0] !== 0 || mass[4] !== 0 || !(Math.abs(mass[3] - 5 / 7) <= 1e-14)) return { ok: false, reason: 'mass_7_err' };
      return { ok: true };
    `,
    gate3Script: `
      const smp = __candFn([4, 9, 17]);
      const sls = smp.exportSlots(), K = smp.numSlots();
      for (let i = 0; i < K; i++) {
        const uS = (i + 0.5) / K, p = sls[i].prob;
        if (!Number.isFinite(p) || p < 0 || p > 1) return { ok: false, reason: 'bad_share' };
        if (p > 1e-6 && smp.sampleBin(uS, p * 0.5) !== sls[i].bin) return { ok: false, reason: 'primary_draw' };
        if (p < 1 - 1e-6 && smp.sampleBin(uS, p + (1 - p) * 0.5) !== sls[i].aliasBin) return { ok: false, reason: 'alias_draw' };
      }
      return { ok: true };
    `,
    gate4Script: `
      const cs = Array.from({ length: 10000 }, (_, i) => 1 + (i % 100));
      const smp = __candFn(cs);
      const t0 = Date.now();
      let s = 0;
      for (let k = 0; k < 250000; k++) {
        s = s + smp.sampleBin(((k * 2654435761) >>> 0) / 4294967296, (((k + 5) * 2246822519) >>> 0) / 4294967296);
      }
      if (Date.now() - t0 > 750 || !Number.isFinite(s)) return { ok: false, fault: 'linear_scan_timeout', reason: 'slow' };
      return { ok: true };
    `,
  },
  {
    id: 'kafka-partition-throughput-router',
    entryFn: 'createPartitionQuotaSampler',
    spec: `Implement \`function createPartitionQuotaSampler(partitionQuotas, pausedPartitions)\` building an O(N)-constructed, O(1)-query two-outcome alias router across \`N\` (\`1 <= N <= 10,000\`) broker partitions:
- \`partitionQuotas\`: array of \`N\` non-negative integer byte-rate quotas (\`0 <= partitionQuotas[p] <= 10^12\`).
- \`pausedPartitions\`: array of partition IDs (\`0 .. N - 1\`) currently paused (effective quota \`0\`; if all partitions have effective quota \`0\`, return \`null\`).
- Return \`{ routeOne(uSlot, uCoin), routeBatch(uniformPairs), getAliasTable() }\`:
  - \`routeOne(uSlot, uCoin)\` (\`0 <= uSlot < 1\`, \`0 <= uCoin < 1\`): selects slot \`Math.floor(uSlot * K)\` and returns an unpaused positive-quota partition ID (\`Number\` in \`0 .. N - 1\`) in O(1) time.
  - \`routeBatch(uniformPairs)\`: maps \`[[uSlot, uCoin], ...]\` to an array of partition IDs.
  - \`getAliasTable()\`: returns \`[{ primaryPartition, aliasPartition, threshold }, ...]\` (\`threshold\` JS \`Number\` in \`[0, 1]\`) conserving every partition's exact post-pause share \`q_eff[p] / sum(q_eff)\`.`,
    ...(() => {
      const wrap = mode => `function createPartitionQuotaSampler(partitionQuotas, pausedPartitions) {
        ${makeVoseEngineHelper(mode)}
        const paused = new Set(pausedPartitions || []);
        const items = partitionQuotas.map((q, idx) => ({ val: idx, w: paused.has(idx) ? 0 : q }));
        const tb = buildTable(items);
        if (!tb) return null;
        return {
          routeOne: tb.draw,
          routeBatch: (pairs) => pairs.map(pr => tb.draw(pr[0], pr[1])),
          getAliasTable: () => Array.from({ length: tb.K }, (_, i) => ({
            primaryPartition: tb.active[i].val,
            aliasPartition: tb.al[i] >= 0 ? tb.active[tb.al[i]].val : -1,
            threshold: tb.probs[i],
          })),
        };
      }`;
      return {
        oracleCode: wrap('bigint'),
        floatVoseDecoyCode: wrap('float'),
        walkerBugDecoyCode: wrap('walker'),
      };
    })(),
    gate1Script: `
      ${MASS_CHECK}
      // Reserve one of the 10,000 inputs for the excluded item.
      const N = 9999, avg = 100000000, W = N * avg;
      for (const layout of ['sym', 'end']) {
        const q = new Array(N).fill(1);
        if (layout === 'sym') { q[0] = avg + 500; q[N - 2] = avg + 500; q[5000] = (N - 2) * avg - (N - 3) - 1000; }
        else { q[N - 2] = 2 * avg; q[N - 1] = (N - 2) * avg - (N - 2); }
        q.push(999999999999);
        const rt = __candFn(q, [N]);
        const tbl = rt.getAliasTable();
        const mass = slotMass(tbl, 'primaryPartition', 'aliasPartition', 'threshold');
        if (!mass) return { ok: false, reason: 'bad_share' };
        if ((mass.get(N) ?? 0) !== 0) return { ok: false, reason: 'excluded_mass' };
        for (let idx = 0; idx < N; idx++) {
          const tru = q[idx] / W;
          if (Math.abs((mass.get(idx) ?? 0) - tru) / tru > 1e-13) return { ok: false, fault: 'float_skew_conservation_drift', reason: layout + '_' + idx };
        }
      }
      return { ok: true };
    `,
    gate2Script: `
      if (__candFn([10, 20], [0, 1]) !== null) return { ok: false, reason: 'all_paused_not_null' };
      const rt = __candFn([100, 1, 1, 5, 0], [0]);
      const tbl = rt.getAliasTable(), K = tbl.length;
      const mass = [0, 0, 0, 0, 0];
      for (let i = 0; i < K; i++) {
        if (tbl[i].primaryPartition < 0 || tbl[i].aliasPartition < 0) return { ok: false, reason: 'walker_neg' };
        mass[tbl[i].primaryPartition] += tbl[i].threshold / K;
        if (tbl[i].threshold < 1) mass[tbl[i].aliasPartition] += (1 - tbl[i].threshold) / K;
        const p = rt.routeOne((i + 0.2) / K, 0.0);
        if (p === 0 || p === 4) return { ok: false, reason: 'routed_paused_or_zero' };
      }
      if (mass[0] !== 0 || !(Math.abs(mass[3] - 5 / 7) <= 1e-14)) return { ok: false, reason: 'paused_mass_7' };
      return { ok: true };
    `,
    gate3Script: `
      const rt = __candFn([3, 8, 13], []);
      const slots = rt.getAliasTable();
      if (!slots.length) return { ok: false, reason: 'empty_table' };
      const pairs = [], expected = [];
      for (const [i, slot] of slots.entries()) {
        const u = (i + 0.5) / slots.length, p = slot.threshold;
        if (!Number.isFinite(p) || p < 0 || p > 1) return { ok: false, reason: 'bad_share' };
        if (p > 1e-6) {
          pairs.push([u, p / 2]);
          expected.push(slot.primaryPartition);
        }
        if (p < 1 - 1e-6) {
          pairs.push([u, (1 + p) / 2]);
          expected.push(slot.aliasPartition);
        }
      }
      const batch = rt.routeBatch(pairs);
      if (!Array.isArray(batch) || batch.length !== pairs.length) return { ok: false, reason: 'batch_length' };
      for (const [i, id] of expected.entries()) {
        if (!Number.isInteger(id) || id < 0 || id > 2 || batch[i] !== id || rt.routeOne(...pairs[i]) !== id) {
          return { ok: false, reason: 'partition_draw' };
        }
      }
      return { ok: true };
    `,
    gate4Script: `
      const q = Array.from({ length: 10000 }, (_, i) => 1 + (i % 40));
      const rt = __candFn(q, [5, 10]);
      const t0 = Date.now();
      let acc = 0;
      for (let k = 0; k < 250000; k++) {
        acc = acc + rt.routeOne(((k * 2654435761) >>> 0) / 4294967296, (((k + 3) * 2246822519) >>> 0) / 4294967296);
      }
      if (Date.now() - t0 > 750 || !Number.isFinite(acc)) return { ok: false, fault: 'linear_scan_timeout', reason: 'slow' };
      return { ok: true };
    `,
  },
  {
    id: 'genomic-kmer-mutation-hotspot-sampler',
    entryFn: 'createMutationSiteSampler',
    spec: `Implement \`function createMutationSiteSampler(siteRates)\` building an O(N)-constructed, O(1)-draw two-outcome alias sampler across \`N\` (\`1 <= N <= 10,000\`) genomic positions:
- \`siteRates\`: array of \`N\` non-negative integer relative mutation rates (\`0 <= siteRates[pos] <= 10^12\`; conserved invariant positions have rate \`0\`; return \`null\` if total rate is \`0\`).
- Return \`{ drawSite(uSlot, uCoin), activeSiteCount(), slotTable() }\`:
  - \`drawSite(uSlot, uCoin)\` (\`0 <= uSlot < 1\`, \`0 <= uCoin < 1\`): selects slot \`Math.floor(uSlot * K)\` (\`K = slotTable().length\`) and returns a mutable position index (\`Number\` in \`0 .. N - 1\`) in O(1) time.
  - \`activeSiteCount()\` -> count of positions with \`siteRates[pos] > 0\`.
  - \`slotTable()\` -> array \`[{ site, aliasSite, keepProb }, ...]\` (\`keepProb\` JS \`Number\` in \`[0, 1]\`) conserving every position's exact mutation probability \`siteRates[pos] / totalRate\`.`,
    ...(() => {
      const wrap = mode => `function createMutationSiteSampler(siteRates) {
        ${makeVoseEngineHelper(mode)}
        const tb = buildTable(siteRates.map((w, idx) => ({ val: idx, w })));
        if (!tb) return null;
        return {
          drawSite: tb.draw,
          activeSiteCount: () => tb.K,
          slotTable: () => Array.from({ length: tb.K }, (_, i) => ({
            site: tb.active[i].val,
            aliasSite: tb.al[i] >= 0 ? tb.active[tb.al[i]].val : -1,
            keepProb: tb.probs[i],
          })),
        };
      }`;
      return {
        oracleCode: wrap('bigint'),
        floatVoseDecoyCode: wrap('float'),
        walkerBugDecoyCode: wrap('walker'),
      };
    })(),
    gate1Script: `
      ${MASS_CHECK}
      const N = 10000, avg = 100000000, W = N * avg;
      for (const layout of ['sym', 'end']) {
        const r = new Array(N).fill(1);
        if (layout === 'sym') { r[0] = avg + 500; r[9998] = avg + 500; r[5000] = 9998 * avg - 9997 - 1000; }
        else { r[9998] = 2 * avg; r[9999] = 9998 * avg - 9998; }
        const smp = __candFn(r);
        const tbl = smp.slotTable();
        const mass = slotMass(tbl, 'site', 'aliasSite', 'keepProb');
        if (!mass) return { ok: false, reason: 'bad_share' };
        for (let idx = 0; idx < N; idx++) {
          const tru = r[idx] / W;
          if (Math.abs((mass.get(idx) ?? 0) - tru) / tru > 1e-13) return { ok: false, fault: 'float_skew_conservation_drift', reason: layout + '_' + idx };
        }
      }
      return { ok: true };
    `,
    gate2Script: `
      if (__candFn([0, 0, 0]) !== null) return { ok: false, reason: 'null_expected' };
      const smp = __candFn([0, 1, 1, 5, 0]);
      if (smp.activeSiteCount() !== 3) return { ok: false, reason: 'active_count' };
      const tbl = smp.slotTable(), K = tbl.length;
      const mass = [0, 0, 0, 0, 0];
      for (let i = 0; i < K; i++) {
        if (tbl[i].site < 0 || tbl[i].aliasSite < 0) return { ok: false, reason: 'walker_neg' };
        mass[tbl[i].site] += tbl[i].keepProb / K;
        if (tbl[i].keepProb < 1) mass[tbl[i].aliasSite] += (1 - tbl[i].keepProb) / K;
        const s = smp.drawSite((i + 0.1) / K, 0.0);
        if (s === 0 || s === 4) return { ok: false, reason: 'drew_invariant_site' };
      }
      if (mass[0] !== 0 || !(Math.abs(mass[3] - 5 / 7) <= 1e-14)) return { ok: false, reason: 'mass_7' };
      return { ok: true };
    `,
    gate3Script: `
      const smp = __candFn([5, 12, 19]);
      const tbl = smp.slotTable(), K = tbl.length;
      for (let i = 0; i < K; i++) {
        const uS = (i + 0.5) / K, p = tbl[i].keepProb;
        if (!Number.isFinite(p) || p < 0 || p > 1) return { ok: false, reason: 'bad_share' };
        if (p > 1e-6 && smp.drawSite(uS, p * 0.5) !== tbl[i].site) return { ok: false, reason: 'below' };
        if (p < 1 - 1e-6 && smp.drawSite(uS, p + (1 - p) * 0.5) !== tbl[i].aliasSite) return { ok: false, reason: 'above' };
      }
      return { ok: true };
    `,
    gate4Script: `
      const r = Array.from({ length: 10000 }, (_, i) => 1 + (i % 70));
      const smp = __candFn(r);
      const t0 = Date.now();
      let acc = 0;
      for (let k = 0; k < 250000; k++) {
        acc = acc + smp.drawSite(((k * 2654435761) >>> 0) / 4294967296, (((k + 11) * 2246822519) >>> 0) / 4294967296);
      }
      if (Date.now() - t0 > 750 || !Number.isFinite(acc)) return { ok: false, fault: 'linear_scan_timeout', reason: 'slow' };
      return { ok: true };
    `,
  },
  {
    id: 'stochastic-chemical-gillespie-channel-picker',
    entryFn: 'createReactionChannelSampler',
    spec: `Implement \`function createReactionChannelSampler(propensities)\` building an O(N)-constructed, O(1)-draw two-outcome alias picker over \`N\` (\`1 <= N <= 10,000\`) chemical reaction channels:
- \`propensities\`: array of \`N\` non-negative integer reaction propensities (\`0 <= propensities[c] <= 10^12\`; channels with \`0\` propensity have exhausted reactants and cannot fire; return \`null\` if total propensity is \`0\`).
- Return \`{ pickReaction(uSlot, uCoin), slotCount(), getSlots() }\`:
  - \`pickReaction(uSlot, uCoin)\` (\`0 <= uSlot < 1\`, \`0 <= uCoin < 1\`): selects slot \`Math.floor(uSlot * K)\` (\`K = slotCount()\`) and returns an active channel index (\`Number\` in \`0 .. N - 1\`) in O(1) time.
  - \`slotCount()\` -> integer \`K >= 1\`.
  - \`getSlots()\` -> array \`[{ channel, aliasChannel, prob }, ...]\` (\`prob\` JS \`Number\` in \`[0, 1]\`) conserving every channel's exact firing probability \`propensities[c] / totalPropensity\`.`,
    ...(() => {
      const wrap = mode => `function createReactionChannelSampler(propensities) {
        ${makeVoseEngineHelper(mode)}
        const tb = buildTable(propensities.map((w, idx) => ({ val: idx, w })));
        if (!tb) return null;
        return {
          pickReaction: tb.draw,
          slotCount: () => tb.K,
          getSlots: () => Array.from({ length: tb.K }, (_, i) => ({
            channel: tb.active[i].val,
            aliasChannel: tb.al[i] >= 0 ? tb.active[tb.al[i]].val : -1,
            prob: tb.probs[i],
          })),
        };
      }`;
      return {
        oracleCode: wrap('bigint'),
        floatVoseDecoyCode: wrap('float'),
        walkerBugDecoyCode: wrap('walker'),
      };
    })(),
    gate1Script: `
      ${MASS_CHECK}
      const N = 10000, avg = 100000000, W = N * avg;
      for (const layout of ['sym', 'end']) {
        const pr = new Array(N).fill(1);
        if (layout === 'sym') { pr[0] = avg + 500; pr[9998] = avg + 500; pr[5000] = 9998 * avg - 9997 - 1000; }
        else { pr[9998] = 2 * avg; pr[9999] = 9998 * avg - 9998; }
        const smp = __candFn(pr);
        const sls = smp.getSlots();
        const mass = slotMass(sls, 'channel', 'aliasChannel', 'prob');
        if (!mass) return { ok: false, reason: 'bad_share' };
        for (let idx = 0; idx < N; idx++) {
          const tru = pr[idx] / W;
          if (Math.abs((mass.get(idx) ?? 0) - tru) / tru > 1e-13) return { ok: false, fault: 'float_skew_conservation_drift', reason: layout + '_' + idx };
        }
      }
      return { ok: true };
    `,
    gate2Script: `
      if (__candFn([0]) !== null) return { ok: false, reason: 'expected_null' };
      const smp = __candFn([0, 1, 1, 5, 0]);
      const sls = smp.getSlots(), K = sls.length;
      const mass = [0, 0, 0, 0, 0];
      for (let i = 0; i < K; i++) {
        if (sls[i].channel < 0 || sls[i].aliasChannel < 0) return { ok: false, reason: 'walker_neg' };
        mass[sls[i].channel] += sls[i].prob / K;
        if (sls[i].prob < 1) mass[sls[i].aliasChannel] += (1 - sls[i].prob) / K;
        const c = smp.pickReaction((i + 0.3) / K, 0.0);
        if (c === 0 || c === 4) return { ok: false, reason: 'fired_zero_channel' };
      }
      if (mass[0] !== 0 || !(Math.abs(mass[3] - 5 / 7) <= 1e-14)) return { ok: false, reason: 'mass_7' };
      return { ok: true };
    `,
    gate3Script: `
      const smp = __candFn([2, 11, 23]);
      const sls = smp.getSlots(), K = smp.slotCount();
      for (let i = 0; i < K; i++) {
        const uS = (i + 0.5) / K, p = sls[i].prob;
        if (!Number.isFinite(p) || p < 0 || p > 1) return { ok: false, reason: 'bad_share' };
        if (p > 1e-6 && smp.pickReaction(uS, p * 0.5) !== sls[i].channel) return { ok: false, reason: 'below' };
        if (p < 1 - 1e-6 && smp.pickReaction(uS, p + (1 - p) * 0.5) !== sls[i].aliasChannel) return { ok: false, reason: 'above' };
      }
      return { ok: true };
    `,
    gate4Script: `
      const pr = Array.from({ length: 10000 }, (_, i) => 1 + (i % 90));
      const smp = __candFn(pr);
      const t0 = Date.now();
      let acc = 0;
      for (let k = 0; k < 250000; k++) {
        acc = acc + smp.pickReaction(((k * 2654435761) >>> 0) / 4294967296, (((k + 13) * 2246822519) >>> 0) / 4294967296);
      }
      if (Date.now() - t0 > 750 || !Number.isFinite(acc)) return { ok: false, fault: 'linear_scan_timeout', reason: 'slow' };
      return { ok: true };
    `,
  },
];
