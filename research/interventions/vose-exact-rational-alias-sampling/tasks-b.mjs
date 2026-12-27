// Tasks 6-10 for vose-exact-rational-alias-sampling (strictly disjoint from all calibration tasks).
import { makeVoseEngineHelper } from './tasks-a.mjs';

export const TASKS_B = [
  {
    id: 'ab-experiment-variant-traffic-allocator',
    entryFn: 'createVariantTrafficAllocator',
    spec: `Implement \`function createVariantTrafficAllocator(variants)\` building an O(N)-constructed, O(1)-query two-outcome alias traffic splitter across \`N\` (\`1 <= N <= 10,000\`) experiment arms:
- \`variants\`: array of \`{ variantKey, allocationWeight }\` (\`variantKey\` distinct string, \`0 <= allocationWeight <= 10^12\`; disabled arms have weight \`0\`; return \`null\` if total weight is \`0\`).
- Return \`{ assignVariant(uSlot, uCoin), slotCount(), tableView() }\`:
  - \`assignVariant(uSlot, uCoin)\` (\`0 <= uSlot < 1\`, \`0 <= uCoin < 1\`): selects slot \`Math.floor(uSlot * K)\` (\`K = slotCount()\`) and returns an active \`variantKey\` string in O(1) time.
  - \`slotCount()\` -> integer \`K >= 1\`.
  - \`tableView()\` -> array \`[{ primaryKey, aliasKey, threshold }, ...]\` (\`threshold\` JS \`Number\` in \`[0, 1]\`) conserving every active variant's exact traffic fraction \`allocationWeight / totalWeight\`.`,
    ...(() => {
      const wrap = mode => `function createVariantTrafficAllocator(variants) {
        ${makeVoseEngineHelper(mode)}
        const tb = buildTable(variants.map(v => ({ val: v.variantKey, w: v.allocationWeight })));
        if (!tb) return null;
        return {
          assignVariant: tb.draw,
          slotCount: () => tb.K,
          tableView: () => Array.from({ length: tb.K }, (_, i) => ({
            primaryKey: tb.active[i].val,
            aliasKey: tb.al[i] >= 0 ? tb.active[tb.al[i]].val : '',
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
      const N = 10000, avg = 100000000, W = N * avg;
      for (const layout of ['sym', 'end']) {
        const vs = [];
        for (let i = 0; i < N; i++) {
          let w = 1;
          if (layout === 'sym') {
            if (i === 0 || i === 9998) w = avg + 500;
            else if (i === 5000) w = 9998 * avg - 9997 - 1000;
          } else {
            if (i === 9998) w = 2 * avg;
            else if (i === 9999) w = 9998 * avg - 9998;
          }
          vs.push({ variantKey: 'v' + i, allocationWeight: w });
        }
        const alc = __candFn(vs);
        const tbl = alc.tableView(), K = tbl.length;
        const mass = new Map();
        for (const sl of tbl) {
          mass.set(sl.primaryKey, (mass.get(sl.primaryKey) || 0) + sl.threshold / K);
          if (sl.threshold < 1) mass.set(sl.aliasKey, (mass.get(sl.aliasKey) || 0) + (1 - sl.threshold) / K);
        }
        for (const idx of [0, 1, 5000, 9998, 9999]) {
          const tru = vs[idx].allocationWeight / W;
          const got = mass.get('v' + idx) || 0;
          if (Math.abs(got - tru) / tru > 1e-13) return { ok: false, fault: 'float_skew_conservation_drift', reason: layout + '_' + idx };
        }
      }
      return { ok: true };
    `,
    gate2Script: `
      if (__candFn([{ variantKey: 'off', allocationWeight: 0 }]) !== null) return { ok: false, reason: 'null_expected' };
      const alc = __candFn([
        { variantKey: 'off0', allocationWeight: 0 },
        { variantKey: 'a', allocationWeight: 1 },
        { variantKey: 'b', allocationWeight: 1 },
        { variantKey: 'c', allocationWeight: 5 },
      ]);
      const tbl = alc.tableView(), K = tbl.length;
      for (let i = 0; i < K; i++) {
        if (!tbl[i].primaryKey || !tbl[i].aliasKey) return { ok: false, reason: 'walker_empty_key' };
        if (alc.assignVariant((i + 0.1) / K, 0.0) === 'off0') return { ok: false, reason: 'assigned_off' };
      }
      return { ok: true };
    `,
    gate3Script: `
      const alc = __candFn([{ variantKey: 'a', allocationWeight: 3 }, { variantKey: 'b', allocationWeight: 14 }]);
      const tbl = alc.tableView(), K = alc.slotCount();
      for (let i = 0; i < K; i++) {
        const uS = (i + 0.5) / K, p = tbl[i].threshold;
        if (p > 1e-6 && alc.assignVariant(uS, p * 0.5) !== tbl[i].primaryKey) return { ok: false, reason: 'below' };
        if (p < 1 - 1e-6 && alc.assignVariant(uS, p + (1 - p) * 0.5) !== tbl[i].aliasKey) return { ok: false, reason: 'above' };
      }
      return { ok: true };
    `,
    gate4Script: `
      const vs = Array.from({ length: 10000 }, (_, i) => ({ variantKey: 'v' + i, allocationWeight: 1 + (i % 60) }));
      const alc = __candFn(vs);
      const t0 = Date.now();
      let len = 0;
      for (let k = 0; k < 250000; k++) {
        len = len + alc.assignVariant(((k * 2654435761) >>> 0) / 4294967296, (((k + 19) * 2246822519) >>> 0) / 4294967296).length;
      }
      if (Date.now() - t0 > 750 || len === 0) return { ok: false, fault: 'linear_scan_timeout', reason: 'slow' };
      return { ok: true };
    `,
  },
  {
    id: 'loot-drop-rarity-tier-table',
    entryFn: 'createRarityDropTable',
    spec: `Implement \`function createRarityDropTable(lootEntries)\` building an O(N)-constructed, O(1)-draw two-outcome alias loot table across \`N\` (\`1 <= N <= 10,000\`) items:
- \`lootEntries\`: array of \`{ itemId, dropWeight }\` (\`itemId\` distinct integer, \`0 <= dropWeight <= 10^12\`; vaulted items have \`dropWeight === 0\`; return \`null\` if total weight is \`0\`).
- Return \`{ rollDrop(uSlot, uCoin), slotCount(), auditSlots() }\`:
  - \`rollDrop(uSlot, uCoin)\` (\`0 <= uSlot < 1\`, \`0 <= uCoin < 1\`): selects slot \`Math.floor(uSlot * K)\` (\`K = slotCount()\`) and returns an active \`itemId\` (\`Number\`) in O(1) time.
  - \`slotCount()\` -> integer \`K >= 1\`.
  - \`auditSlots()\` -> array \`[{ primaryId, aliasId, prob }, ...]\` (\`prob\` JS \`Number\` in \`[0, 1]\`) conserving every item's exact drop probability \`dropWeight / totalWeight\`.`,
    ...(() => {
      const wrap = mode => `function createRarityDropTable(lootEntries) {
        ${makeVoseEngineHelper(mode)}
        const tb = buildTable(lootEntries.map(e => ({ val: e.itemId, w: e.dropWeight })));
        if (!tb) return null;
        return {
          rollDrop: tb.draw,
          slotCount: () => tb.K,
          auditSlots: () => Array.from({ length: tb.K }, (_, i) => ({
            primaryId: tb.active[i].val,
            aliasId: tb.al[i] >= 0 ? tb.active[tb.al[i]].val : -1,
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
      const N = 10000, avg = 100000000, W = N * avg;
      for (const layout of ['sym', 'end']) {
        const entries = [];
        for (let i = 0; i < N; i++) {
          let w = 1;
          if (layout === 'sym') {
            if (i === 0 || i === 9998) w = avg + 500;
            else if (i === 5000) w = 9998 * avg - 9997 - 1000;
          } else {
            if (i === 9998) w = 2 * avg;
            else if (i === 9999) w = 9998 * avg - 9998;
          }
          entries.push({ itemId: 50000 + i, dropWeight: w });
        }
        const dt = __candFn(entries);
        const sls = dt.auditSlots(), K = sls.length;
        const mass = new Map();
        for (const sl of sls) {
          mass.set(sl.primaryId, (mass.get(sl.primaryId) || 0) + sl.prob / K);
          if (sl.prob < 1) mass.set(sl.aliasId, (mass.get(sl.aliasId) || 0) + (1 - sl.prob) / K);
        }
        for (const idx of [0, 1, 5000, 9998, 9999]) {
          const tru = entries[idx].dropWeight / W;
          const got = mass.get(50000 + idx) || 0;
          if (Math.abs(got - tru) / tru > 1e-13) return { ok: false, fault: 'float_skew_conservation_drift', reason: layout + '_' + idx };
        }
      }
      return { ok: true };
    `,
    gate2Script: `
      if (__candFn([{ itemId: 1, dropWeight: 0 }]) !== null) return { ok: false, reason: 'null_expected' };
      const dt = __candFn([{ itemId: 99, dropWeight: 0 }, { itemId: 1, dropWeight: 1 }, { itemId: 2, dropWeight: 1 }, { itemId: 3, dropWeight: 5 }]);
      const sls = dt.auditSlots(), K = sls.length;
      for (let i = 0; i < K; i++) {
        if (sls[i].primaryId < 0 || sls[i].aliasId < 0) return { ok: false, reason: 'walker_neg' };
        if (dt.rollDrop((i + 0.1) / K, 0.0) === 99) return { ok: false, reason: 'dropped_vaulted' };
      }
      return { ok: true };
    `,
    gate3Script: `
      const dt = __candFn([{ itemId: 10, dropWeight: 7 }, { itemId: 20, dropWeight: 13 }]);
      const sls = dt.auditSlots(), K = dt.slotCount();
      for (let i = 0; i < K; i++) {
        const uS = (i + 0.5) / K, p = sls[i].prob;
        if (p > 1e-6 && dt.rollDrop(uS, p * 0.5) !== sls[i].primaryId) return { ok: false, reason: 'below' };
        if (p < 1 - 1e-6 && dt.rollDrop(uS, p + (1 - p) * 0.5) !== sls[i].aliasId) return { ok: false, reason: 'above' };
      }
      return { ok: true };
    `,
    gate4Script: `
      const entries = Array.from({ length: 10000 }, (_, i) => ({ itemId: i + 1, dropWeight: 1 + (i % 80) }));
      const dt = __candFn(entries);
      const t0 = Date.now();
      let acc = 0;
      for (let k = 0; k < 250000; k++) {
        acc = acc + dt.rollDrop(((k * 2654435761) >>> 0) / 4294967296, (((k + 23) * 2246822519) >>> 0) / 4294967296);
      }
      if (Date.now() - t0 > 750 || !Number.isFinite(acc)) return { ok: false, fault: 'linear_scan_timeout', reason: 'slow' };
      return { ok: true };
    `,
  },
  {
    id: 'synthetic-orderbook-venue-router',
    entryFn: 'createVenueLiquidityRouter',
    spec: `Implement \`function createVenueLiquidityRouter(venueDepths)\` building an O(N)-constructed, O(1)-query two-outcome alias smart-order router across \`N\` (\`1 <= N <= 10,000\`) trading venues:
- \`venueDepths\`: array of \`N\` non-negative integer displayed share depths (\`0 <= venueDepths[v] <= 10^12\`; halted/empty venues have depth \`0\`; return \`null\` if total depth is \`0\`).
- Return \`{ routeChildOrder(uSlot, uCoin), slotCount(), venueSlots() }\`:
  - \`routeChildOrder(uSlot, uCoin)\` (\`0 <= uSlot < 1\`, \`0 <= uCoin < 1\`): selects slot \`Math.floor(uSlot * K)\` (\`K = slotCount()\`) and returns an active venue index (\`Number\` in \`0 .. N - 1\`) in O(1) time.
  - \`slotCount()\` -> integer \`K >= 1\`.
  - \`venueSlots()\` -> array \`[{ venue, aliasVenue, share }, ...]\` (\`share\` JS \`Number\` in \`[0, 1]\`) conserving every venue's exact fill share \`venueDepths[v] / totalDepth\`.`,
    ...(() => {
      const wrap = mode => `function createVenueLiquidityRouter(venueDepths) {
        ${makeVoseEngineHelper(mode)}
        const tb = buildTable(venueDepths.map((w, idx) => ({ val: idx, w })));
        if (!tb) return null;
        return {
          routeChildOrder: tb.draw,
          slotCount: () => tb.K,
          venueSlots: () => Array.from({ length: tb.K }, (_, i) => ({
            venue: tb.active[i].val,
            aliasVenue: tb.al[i] >= 0 ? tb.active[tb.al[i]].val : -1,
            share: tb.probs[i],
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
      const N = 10000, avg = 100000000, W = N * avg;
      for (const layout of ['sym', 'end']) {
        const vd = new Array(N).fill(1);
        if (layout === 'sym') { vd[0] = avg + 500; vd[9998] = avg + 500; vd[5000] = 9998 * avg - 9997 - 1000; }
        else { vd[9998] = 2 * avg; vd[9999] = 9998 * avg - 9998; }
        const rt = __candFn(vd);
        const sls = rt.venueSlots(), K = sls.length;
        const mass = new Float64Array(N);
        for (const sl of sls) {
          mass[sl.venue] += sl.share / K;
          if (sl.share < 1) mass[sl.aliasVenue] += (1 - sl.share) / K;
        }
        for (const idx of [0, 1, 5000, 9998, 9999]) {
          const tru = vd[idx] / W;
          if (Math.abs(mass[idx] - tru) / tru > 1e-13) return { ok: false, fault: 'float_skew_conservation_drift', reason: layout + '_' + idx };
        }
      }
      return { ok: true };
    `,
    gate2Script: `
      if (__candFn([0, 0]) !== null) return { ok: false, reason: 'null_expected' };
      const rt = __candFn([0, 1, 1, 5]);
      const sls = rt.venueSlots(), K = sls.length;
      for (let i = 0; i < K; i++) {
        if (sls[i].venue < 0 || sls[i].aliasVenue < 0) return { ok: false, reason: 'walker_neg' };
        if (rt.routeChildOrder((i + 0.1) / K, 0.0) === 0) return { ok: false, reason: 'routed_halted' };
      }
      return { ok: true };
    `,
    gate3Script: `
      const rt = __candFn([6, 19]);
      const sls = rt.venueSlots(), K = rt.slotCount();
      for (let i = 0; i < K; i++) {
        const uS = (i + 0.5) / K, p = sls[i].share;
        if (p > 1e-6 && rt.routeChildOrder(uS, p * 0.5) !== sls[i].venue) return { ok: false, reason: 'below' };
        if (p < 1 - 1e-6 && rt.routeChildOrder(uS, p + (1 - p) * 0.5) !== sls[i].aliasVenue) return { ok: false, reason: 'above' };
      }
      return { ok: true };
    `,
    gate4Script: `
      const vd = Array.from({ length: 10000 }, (_, i) => 1 + (i % 120));
      const rt = __candFn(vd);
      const t0 = Date.now();
      let acc = 0;
      for (let k = 0; k < 250000; k++) {
        acc = acc + rt.routeChildOrder(((k * 2654435761) >>> 0) / 4294967296, (((k + 29) * 2246822519) >>> 0) / 4294967296);
      }
      if (Date.now() - t0 > 750 || !Number.isFinite(acc)) return { ok: false, fault: 'linear_scan_timeout', reason: 'slow' };
      return { ok: true };
    `,
  },
  {
    id: 'markov-transition-row-alias-matrix',
    entryFn: 'createMarkovChainAliasStepper',
    spec: `Implement \`function createMarkovChainAliasStepper(rowTransitions)\` building per-state O(1) two-outcome alias tables for a sparse discrete-time Markov chain:
- \`rowTransitions\`: object/map or array of \`{ fromState, edges: [{ toState, countWeight }, ...] }\` (\`fromState, toState\` integers, \`0 <= countWeight <= 10^12\`, up to \`10,000\` outgoing edges per state).
- Return \`{ stepFrom(fromState, uSlot, uCoin), rowSlots(fromState) }\`:
  - If \`fromState\` is unknown or has zero total positive \`countWeight\`, both methods return \`null\`.
  - \`stepFrom(fromState, uSlot, uCoin)\` (\`0 <= uSlot < 1\`, \`0 <= uCoin < 1\`): returns next \`toState\` (\`Number\`) in O(1) time (never transitioning along zero-weight edges).
  - \`rowSlots(fromState)\`: returns \`[{ primaryState, aliasState, prob }, ...]\` (\`prob\` JS \`Number\` in \`[0, 1]\`) conserving every outgoing state's exact transition probability \`countWeight / rowTotalWeight\`.`,
    ...(() => {
      const wrap = mode => `function createMarkovChainAliasStepper(rowTransitions) {
        ${makeVoseEngineHelper(mode)}
        const rows = new Map();
        for (const row of rowTransitions) {
          const tb = buildTable((row.edges || []).map(e => ({ val: e.toState, w: e.countWeight })));
          if (tb) rows.set(row.fromState, tb);
        }
        return {
          stepFrom(st, u1, u2) {
            const tb = rows.get(st);
            return tb ? tb.draw(u1, u2) : null;
          },
          rowSlots(st) {
            const tb = rows.get(st);
            if (!tb) return null;
            return Array.from({ length: tb.K }, (_, i) => ({
              primaryState: tb.active[i].val,
              aliasState: tb.al[i] >= 0 ? tb.active[tb.al[i]].val : -1,
              prob: tb.probs[i],
            }));
          },
        };
      }`;
      return {
        oracleCode: wrap('bigint'),
        floatVoseDecoyCode: wrap('float'),
        walkerBugDecoyCode: wrap('walker'),
      };
    })(),
    gate1Script: `
      const N = 10000, avg = 100000000, W = N * avg;
      const e1 = [], e2 = [];
      for (let i = 0; i < N; i++) {
        let w1 = 1, w2 = 1;
        if (i === 0 || i === 9998) w1 = avg + 500;
        else if (i === 5000) w1 = 9998 * avg - 9997 - 1000;
        if (i === 9998) w2 = 2 * avg;
        else if (i === 9999) w2 = 9998 * avg - 9998;
        e1.push({ toState: i, countWeight: w1 });
        e2.push({ toState: i, countWeight: w2 });
      }
      const mc = __candFn([{ fromState: 1, edges: e1 }, { fromState: 2, edges: e2 }]);
      for (const [st, edges] of [[1, e1], [2, e2]]) {
        const sls = mc.rowSlots(st), K = sls.length;
        const mass = new Float64Array(N);
        for (const sl of sls) {
          mass[sl.primaryState] += sl.prob / K;
          if (sl.prob < 1) mass[sl.aliasState] += (1 - sl.prob) / K;
        }
        for (const idx of [0, 1, 5000, 9998, 9999]) {
          const tru = edges[idx].countWeight / W;
          if (Math.abs(mass[idx] - tru) / tru > 1e-13) return { ok: false, fault: 'float_skew_conservation_drift', reason: 'st' + st + '_' + idx };
        }
      }
      return { ok: true };
    `,
    gate2Script: `
      const mc = __candFn([
        { fromState: 10, edges: [{ toState: 0, countWeight: 0 }] },
        { fromState: 20, edges: [{ toState: 9, countWeight: 0 }, { toState: 1, countWeight: 1 }, { toState: 2, countWeight: 1 }, { toState: 3, countWeight: 5 }] },
      ]);
      if (mc.stepFrom(10, 0.1, 0.2) !== null || mc.stepFrom(999, 0.1, 0.2) !== null) return { ok: false, reason: 'dead_row_not_null' };
      const sls = mc.rowSlots(20), K = sls.length;
      for (let i = 0; i < K; i++) {
        if (sls[i].primaryState < 0 || sls[i].aliasState < 0) return { ok: false, reason: 'walker_neg' };
        if (mc.stepFrom(20, (i + 0.1) / K, 0.0) === 9) return { ok: false, reason: 'stepped_zero_edge' };
      }
      return { ok: true };
    `,
    gate3Script: `
      const mc = __candFn([{ fromState: 1, edges: [{ toState: 7, countWeight: 4 }, { toState: 8, countWeight: 9 }] }]);
      const sls = mc.rowSlots(1), K = sls.length;
      for (let i = 0; i < K; i++) {
        const uS = (i + 0.5) / K, p = sls[i].prob;
        if (p > 1e-6 && mc.stepFrom(1, uS, p * 0.5) !== sls[i].primaryState) return { ok: false, reason: 'below' };
        if (p < 1 - 1e-6 && mc.stepFrom(1, uS, p + (1 - p) * 0.5) !== sls[i].aliasState) return { ok: false, reason: 'above' };
      }
      return { ok: true };
    `,
    gate4Script: `
      const edges = Array.from({ length: 10000 }, (_, i) => ({ toState: i, countWeight: 1 + (i % 55) }));
      const mc = __candFn([{ fromState: 0, edges }]);
      const t0 = Date.now();
      let acc = 0;
      for (let k = 0; k < 250000; k++) {
        acc = acc + mc.stepFrom(0, ((k * 2654435761) >>> 0) / 4294967296, (((k + 31) * 2246822519) >>> 0) / 4294967296);
      }
      if (Date.now() - t0 > 750 || !Number.isFinite(acc)) return { ok: false, fault: 'linear_scan_timeout', reason: 'slow' };
      return { ok: true };
    `,
  },
  {
    id: 'federated-client-importance-cohort-picker',
    entryFn: 'createClientImportancePicker',
    spec: `Implement \`function createClientImportancePicker(clientScores, quarantinedClientIds)\` building an O(N)-constructed, O(1)-draw two-outcome alias cohort sampler across \`N\` (\`1 <= N <= 10,000\`) federated learning clients:
- \`clientScores\`: array of \`N\` non-negative integer gradient-norm scores (\`0 <= clientScores[c] <= 10^12\`).
- \`quarantinedClientIds\`: array of client indices \`0 .. N - 1\` excluded from training (effective score \`0\`; return \`null\` if no eligible positive-score client remains).
- Return \`{ sampleClient(uSlot, uCoin), eligibleCount(), getTable() }\`:
  - \`sampleClient(uSlot, uCoin)\` (\`0 <= uSlot < 1\`, \`0 <= uCoin < 1\`): selects slot \`Math.floor(uSlot * K)\` (\`K = eligibleCount()\`) and returns an eligible client index (\`Number\` in \`0 .. N - 1\`) in O(1) time.
  - \`eligibleCount()\` -> integer \`K >= 1\`.
  - \`getTable()\` -> array \`[{ client, aliasClient, keepProb }, ...]\` (\`keepProb\` JS \`Number\` in \`[0, 1]\`) conserving every eligible client's exact sampling probability \`score_eff[c] / sum(score_eff)\`.`,
    ...(() => {
      const wrap = mode => `function createClientImportancePicker(clientScores, quarantinedClientIds) {
        ${makeVoseEngineHelper(mode)}
        const qSet = new Set(quarantinedClientIds || []);
        const items = clientScores.map((w, idx) => ({ val: idx, w: qSet.has(idx) ? 0 : w }));
        const tb = buildTable(items);
        if (!tb) return null;
        return {
          sampleClient: tb.draw,
          eligibleCount: () => tb.K,
          getTable: () => Array.from({ length: tb.K }, (_, i) => ({
            client: tb.active[i].val,
            aliasClient: tb.al[i] >= 0 ? tb.active[tb.al[i]].val : -1,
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
      const N = 10000, avg = 100000000, W = N * avg;
      for (const layout of ['sym', 'end']) {
        const sc = new Array(N).fill(1);
        if (layout === 'sym') { sc[0] = avg + 500; sc[9998] = avg + 500; sc[5000] = 9998 * avg - 9997 - 1000; }
        else { sc[9998] = 2 * avg; sc[9999] = 9998 * avg - 9998; }
        sc.push(999999999999);
        const pk = __candFn(sc, [10000]);
        const tbl = pk.getTable(), K = tbl.length;
        const mass = new Float64Array(N + 1);
        for (const sl of tbl) {
          mass[sl.client] += sl.keepProb / K;
          if (sl.keepProb < 1) mass[sl.aliasClient] += (1 - sl.keepProb) / K;
        }
        if (mass[10000] !== 0) return { ok: false, reason: 'quarantined_mass' };
        for (const idx of [0, 1, 5000, 9998, 9999]) {
          const tru = sc[idx] / W;
          if (Math.abs(mass[idx] - tru) / tru > 1e-13) return { ok: false, fault: 'float_skew_conservation_drift', reason: layout + '_' + idx };
        }
      }
      return { ok: true };
    `,
    gate2Script: `
      if (__candFn([5, 10], [0, 1]) !== null) return { ok: false, reason: 'expected_null' };
      const pk = __candFn([500, 1, 1, 5, 0], [0]);
      if (pk.eligibleCount() !== 3) return { ok: false, reason: 'elig_count' };
      const tbl = pk.getTable(), K = tbl.length;
      for (let i = 0; i < K; i++) {
        if (tbl[i].client < 0 || tbl[i].aliasClient < 0) return { ok: false, reason: 'walker_neg' };
        const c = pk.sampleClient((i + 0.1) / K, 0.0);
        if (c === 0 || c === 4) return { ok: false, reason: 'picked_quarantined' };
      }
      return { ok: true };
    `,
    gate3Script: `
      const pk = __candFn([5, 18], []);
      const tbl = pk.getTable(), K = pk.eligibleCount();
      for (let i = 0; i < K; i++) {
        const uS = (i + 0.5) / K, p = tbl[i].keepProb;
        if (p > 1e-6 && pk.sampleClient(uS, p * 0.5) !== tbl[i].client) return { ok: false, reason: 'below' };
        if (p < 1 - 1e-6 && pk.sampleClient(uS, p + (1 - p) * 0.5) !== tbl[i].aliasClient) return { ok: false, reason: 'above' };
      }
      return { ok: true };
    `,
    gate4Script: `
      const sc = Array.from({ length: 10000 }, (_, i) => 1 + (i % 65));
      const pk = __candFn(sc, [2]);
      const t0 = Date.now();
      let acc = 0;
      for (let k = 0; k < 250000; k++) {
        acc = acc + pk.sampleClient(((k * 2654435761) >>> 0) / 4294967296, (((k + 37) * 2246822519) >>> 0) / 4294967296);
      }
      if (Date.now() - t0 > 750 || !Number.isFinite(acc)) return { ok: false, fault: 'linear_scan_timeout', reason: 'slow' };
      return { ok: true };
    `,
  },
];
