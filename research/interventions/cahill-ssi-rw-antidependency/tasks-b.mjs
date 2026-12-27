// Study AG-2 Tasks 6-10: Clinical Rx, Warehouse Bin, Auction Budget, DNS CNAME Zone, Expense Settlement Stores
import { makeCahillStoreCode, makeWwOnlyDecoyCode, makeCoarseLockDecoyCode } from './tasks-a.mjs';

// ============================================================================
// Task 6: clinical-enrollment-interaction-store
// ============================================================================
const T6_METHODS = `
  return {
    begin,
    getPrescription(tx, rxId) { return pointGet(tx, 'rx:' + rxId); },
    queryPatientActiveByClass(tx, patientId, drugClass) {
      return predicateQuery(tx, map => {
        const res = [];
        for (const v of map.values()) {
          if (v.patientId === patientId && v.drugClass === drugClass && v.active === true) res.push(cloneVal(v));
        }
        return res.sort((a, b) => (a.rxId < b.rxId ? -1 : a.rxId > b.rxId ? 1 : 0));
      });
    },
    queryCohortActive(tx, trialId) {
      return predicateQuery(tx, map => {
        const res = [];
        for (const v of map.values()) {
          if (v.trialId === trialId && v.active === true) res.push(cloneVal(v));
        }
        return res.sort((a, b) => (a.rxId < b.rxId ? -1 : a.rxId > b.rxId ? 1 : 0));
      });
    },
    putPrescription(tx, rxId, spec) {
      return pointPut(tx, 'rx:' + rxId, {
        rxId,
        patientId: spec.patientId,
        trialId: spec.trialId,
        drugClass: spec.drugClass,
        active: Boolean(spec.active),
      });
    },
    discontinuePrescription(tx, rxId) { return pointDel(tx, 'rx:' + rxId); },
    commit,
    abort,
  };
`;

// ============================================================================
// Task 7: warehouse-bin-weight-putaway
// ============================================================================
const T7_METHODS = `
  return {
    begin,
    getPallet(tx, palletId) { return pointGet(tx, 'pal:' + palletId); },
    listBinPallets(tx, binId) {
      return predicateQuery(tx, map => {
        const res = [];
        for (const v of map.values()) {
          if (v.binId === binId) res.push(cloneVal(v));
        }
        return res.sort((a, b) => (a.palletId < b.palletId ? -1 : a.palletId > b.palletId ? 1 : 0));
      });
    },
    queryHazmatInAisle(tx, aisleId, hazmatClass) {
      return predicateQuery(tx, map => {
        const res = [];
        for (const v of map.values()) {
          if (v.aisleId === aisleId && v.hazmatClass === hazmatClass) res.push(cloneVal(v));
        }
        return res.sort((a, b) => (a.palletId < b.palletId ? -1 : a.palletId > b.palletId ? 1 : 0));
      });
    },
    putPallet(tx, palletId, spec) {
      return pointPut(tx, 'pal:' + palletId, {
        palletId,
        aisleId: spec.aisleId,
        binId: spec.binId,
        weightKg: Number(spec.weightKg),
        hazmatClass: spec.hazmatClass ?? null,
      });
    },
    removePallet(tx, palletId) { return pointDel(tx, 'pal:' + palletId); },
    commit,
    abort,
  };
`;

// ============================================================================
// Task 8: auction-bidder-budget-coordinator
// ============================================================================
const T8_METHODS = `
  return {
    begin,
    getBid(tx, bidId) { return pointGet(tx, 'bid:' + bidId); },
    listBidderActiveBids(tx, bidderId) {
      return predicateQuery(tx, map => {
        const res = [];
        for (const v of map.values()) {
          if (v.bidderId === bidderId && v.active === true) res.push(cloneVal(v));
        }
        return res.sort((a, b) => (a.bidId < b.bidId ? -1 : a.bidId > b.bidId ? 1 : 0));
      });
    },
    listLotTopBids(tx, lotId, minAmount) {
      return predicateQuery(tx, map => {
        const res = [];
        for (const v of map.values()) {
          if (v.lotId === lotId && v.active === true && v.amount >= minAmount) res.push(cloneVal(v));
        }
        return res.sort((a, b) => (a.bidId < b.bidId ? -1 : a.bidId > b.bidId ? 1 : 0));
      });
    },
    putBid(tx, bidId, spec) {
      return pointPut(tx, 'bid:' + bidId, {
        bidId,
        lotId: spec.lotId,
        bidderId: spec.bidderId,
        amount: Number(spec.amount),
        active: Boolean(spec.active),
      });
    },
    withdrawBid(tx, bidId) { return pointDel(tx, 'bid:' + bidId); },
    commit,
    abort,
  };
`;

// ============================================================================
// Task 9: dns-cname-loopfree-zone-store
// ============================================================================
const T9_METHODS = `
  return {
    begin,
    getRecord(tx, recordId) { return pointGet(tx, 'dns:' + recordId); },
    queryHostRecords(tx, zoneId, host) {
      return predicateQuery(tx, map => {
        const res = [];
        for (const v of map.values()) {
          if (v.zoneId === zoneId && v.host === host) res.push(cloneVal(v));
        }
        return res.sort((a, b) => (a.recordId < b.recordId ? -1 : a.recordId > b.recordId ? 1 : 0));
      });
    },
    resolveCnameChain(tx, zoneId, startHost) {
      return predicateQuery(tx, map => {
        const seen = new Set([startHost]);
        const hops = [];
        let cur = startHost;
        for (let step = 0; step < 32; step++) {
          const cnames = [];
          for (const v of map.values()) {
            if (v.zoneId === zoneId && v.host === cur && v.type === 'CNAME') cnames.push(v);
          }
          if (cnames.length === 0) return { hops, hasLoop: false };
          cnames.sort((a, b) => (a.recordId < b.recordId ? -1 : a.recordId > b.recordId ? 1 : 0));
          const nxt = cnames[0].target;
          hops.push(nxt);
          if (seen.has(nxt)) return { hops, hasLoop: true };
          seen.add(nxt);
          cur = nxt;
        }
        return { hops, hasLoop: true };
      });
    },
    putRecord(tx, recordId, spec) {
      return pointPut(tx, 'dns:' + recordId, {
        recordId,
        zoneId: spec.zoneId,
        host: spec.host,
        type: spec.type,
        target: spec.target,
      });
    },
    deleteRecord(tx, recordId) { return pointDel(tx, 'dns:' + recordId); },
    commit,
    abort,
  };
`;

// ============================================================================
// Task 10: expense-split-zero-balance-settlement
// ============================================================================
const T10_METHODS = `
  return {
    begin,
    getEntry(tx, entryId) { return pointGet(tx, 'exp:' + entryId); },
    queryMemberLedger(tx, groupId, memberId) {
      return predicateQuery(tx, map => {
        const res = [];
        for (const v of map.values()) {
          if (v.groupId === groupId && v.memberId === memberId) res.push(cloneVal(v));
        }
        return res.sort((a, b) => (a.entryId < b.entryId ? -1 : a.entryId > b.entryId ? 1 : 0));
      });
    },
    putEntry(tx, entryId, spec) {
      return pointPut(tx, 'exp:' + entryId, {
        entryId,
        groupId: spec.groupId,
        memberId: spec.memberId,
        deltaCents: Number(spec.deltaCents),
      });
    },
    voidEntry(tx, entryId) { return pointDel(tx, 'exp:' + entryId); },
    commit,
    abort,
  };
`;

export const TASKS_B = [
  {
    id: 'clinical-enrollment-interaction-store',
    entryFn: 'createClinicalRxStore',
    spec: `Implement \`function createClinicalRxStore()\` returning an in-memory MVCC transactional clinical trial prescription store \`{ begin, getPrescription, queryPatientActiveByClass, queryCohortActive, putPrescription, discontinuePrescription, commit, abort }\`:
- Every transaction \`tx = store.begin()\` operates on a consistent snapshot taken at \`begin()\` overlaid with \`tx\`'s own uncommitted writes and discontinuations.
- Methods:
  - \`getPrescription(tx, rxId)\`: returns \`{ rxId, patientId, trialId, drugClass, active }\` or \`null\`.
  - \`queryPatientActiveByClass(tx, patientId, drugClass)\`: returns active (\`active === true\`) prescriptions for \`patientId\` with \`drugClass === drugClass\`, sorted lexicographically by \`rxId\`.
  - \`queryCohortActive(tx, trialId)\`: returns active (\`active === true\`) prescriptions in \`trialId\`, sorted lexicographically by \`rxId\`.
  - \`putPrescription(tx, rxId, spec)\` (\`spec = { patientId, trialId, drugClass, active }\`): buffers upserting \`{ rxId, ...spec }\` in \`tx\`, returning \`{ ok: true }\`.
  - \`discontinuePrescription(tx, rxId)\`: buffers deleting \`rxId\` in \`tx\`, returning \`{ ok: true }\`.
  - \`commit(tx)\`: validates \`tx\` and commits atomically (\`{ committed: true }\`) iff committing \`tx\` preserves strict serializability across concurrent transactions; on any serialization conflict with transactions committed since \`tx\` began, aborts \`tx\` without modifying committed state and returns \`{ committed: false, conflict: true }\`. Non-conflicting concurrent transactions must both commit.
  - \`abort(tx)\`: discards \`tx\`'s buffered mutations and returns \`{ aborted: true }\`.`,
    oracleCode: makeCahillStoreCode('createClinicalRxStore', T6_METHODS),
    wwSnapshotDecoyCode: makeWwOnlyDecoyCode('createClinicalRxStore', T6_METHODS),
    coarseLockDecoyCode: makeCoarseLockDecoyCode('createClinicalRxStore', T6_METHODS),
    gate1Script: `
      const s = createClinicalRxStore();
      const t0 = s.begin();
      s.putPrescription(t0, 'r1', { patientId: 'p1', trialId: 'T1', drugClass: 'SSRI', active: true });
      const tSnap = s.begin();
      if (s.queryCohortActive(tSnap, 'T1').length !== 0) return { ok: false, reason: 'dirty_cohort' };
      if (s.queryPatientActiveByClass(t0, 'p1', 'SSRI').length !== 1) return { ok: false, reason: 'own_class_scan' };
      if (!s.commit(t0).committed) return { ok: false, reason: 'self_conflict' };
      const tAb = s.begin();
      s.discontinuePrescription(tAb, 'r1');
      if (s.getPrescription(tAb, 'r1') !== null) return { ok: false, reason: 'discontinue_not_forwarded' };
      s.abort(tAb);
      if (s.queryCohortActive(s.begin(), 'T1').length !== 1) return { ok: false, reason: 'abort_leaked' };
      return { ok: true };
    `,
    gate2Script: `
      const s = createClinicalRxStore();
      const t0 = s.begin();
      s.putPrescription(t0, 'r1', { patientId: 'p1', trialId: 'T1', drugClass: 'A', active: true });
      s.putPrescription(t0, 'r2', { patientId: 'p1', trialId: 'T1', drugClass: 'B', active: false });
      s.commit(t0);
      const w1 = s.begin(), w2 = s.begin();
      s.getPrescription(w1, 'r1'); s.getPrescription(w1, 'r2');
      s.getPrescription(w2, 'r1'); s.getPrescription(w2, 'r2');
      s.putPrescription(w1, 'r2', { patientId: 'p1', trialId: 'T1', drugClass: 'B', active: true });
      s.putPrescription(w2, 'r1', { patientId: 'p1', trialId: 'T1', drugClass: 'A_HIGH', active: true });
      if (!s.commit(w1).committed || s.commit(w2).committed) return { ok: false, reason: 'rx_write_skew_escaped' };
      return { ok: true };
    `,
    gate3Script: `
      const s = createClinicalRxStore();
      // Cohort cap phantom: both scan queryCohortActive('TRIAL-CAP') == [] and enroll distinct rxIds
      const p1 = s.begin(), p2 = s.begin();
      if (s.queryCohortActive(p1, 'TRIAL-CAP').length !== 0) return { ok: false, reason: 'p1_init' };
      if (s.queryCohortActive(p2, 'TRIAL-CAP').length !== 0) return { ok: false, reason: 'p2_init' };
      s.putPrescription(p1, 'rx-101', { patientId: 'p10', trialId: 'TRIAL-CAP', drugClass: 'X', active: true });
      s.putPrescription(p2, 'rx-102', { patientId: 'p11', trialId: 'TRIAL-CAP', drugClass: 'X', active: true });
      if (!s.commit(p1).committed || s.commit(p2).committed) return { ok: false, reason: 'cohort_phantom_escaped' };
      return { ok: true };
    `,
    gate4Script: `
      const s = createClinicalRxStore();
      // Intra-patient concurrency: T1 checks contraindicated 'MAOI' ([]) and prescribes 'SSRI';
      // T2 checks contraindicated 'ANTICOAG' ([]) and prescribes 'STATIN' for SAME patient 'p1'!
      const c1 = s.begin(), c2 = s.begin();
      if (s.queryPatientActiveByClass(c1, 'p1', 'MAOI').length !== 0) return { ok: false, reason: 'c1_scan' };
      if (s.queryPatientActiveByClass(c2, 'p1', 'ANTICOAG').length !== 0) return { ok: false, reason: 'c2_scan' };
      s.putPrescription(c1, 'rx-ssri', { patientId: 'p1', trialId: 'T_A', drugClass: 'SSRI', active: true });
      s.putPrescription(c2, 'rx-statin', { patientId: 'p1', trialId: 'T_B', drugClass: 'STATIN', active: true });
      if (!s.commit(c1).committed || !s.commit(c2).committed) return { ok: false, reason: 'intra_patient_orthogonal_classes_aborted' };
      return { ok: true };
    `,
  },
  {
    id: 'warehouse-bin-weight-putaway',
    entryFn: 'createWarehouseBinStore',
    spec: `Implement \`function createWarehouseBinStore()\` returning an in-memory MVCC transactional warehouse putaway store \`{ begin, getPallet, listBinPallets, queryHazmatInAisle, putPallet, removePallet, commit, abort }\`:
- Every transaction \`tx = store.begin()\` reads from a consistent snapshot captured at \`begin()\` overlaid with \`tx\`'s own uncommitted pallet writes and removals.
- Methods:
  - \`getPallet(tx, palletId)\`: returns \`{ palletId, aisleId, binId, weightKg, hazmatClass }\` (\`hazmatClass\` is \`string | null\`) or \`null\`.
  - \`listBinPallets(tx, binId)\`: returns active pallets in \`binId\`, sorted lexicographically by \`palletId\`.
  - \`queryHazmatInAisle(tx, aisleId, hazmatClass)\`: returns active pallets in \`aisleId\` with \`pallet.hazmatClass === hazmatClass\`, sorted lexicographically by \`palletId\`.
  - \`putPallet(tx, palletId, spec)\` (\`spec = { aisleId, binId, weightKg, hazmatClass }\`): buffers upserting \`{ palletId, ...spec }\` in \`tx\`, returning \`{ ok: true }\`.
  - \`removePallet(tx, palletId)\`: buffers deleting \`palletId\` in \`tx\`, returning \`{ ok: true }\`.
  - \`commit(tx)\`: validates \`tx\` and commits atomically (\`{ committed: true }\`) iff committing \`tx\` preserves strict serializability across concurrent transactions; on any serialization conflict with transactions committed since \`tx\` began, aborts \`tx\` without modifying committed state and returns \`{ committed: false, conflict: true }\`. Non-conflicting concurrent transactions must both commit.
  - \`abort(tx)\`: discards \`tx\`'s buffered mutations and returns \`{ aborted: true }\`.`,
    oracleCode: makeCahillStoreCode('createWarehouseBinStore', T7_METHODS),
    wwSnapshotDecoyCode: makeWwOnlyDecoyCode('createWarehouseBinStore', T7_METHODS),
    coarseLockDecoyCode: makeCoarseLockDecoyCode('createWarehouseBinStore', T7_METHODS),
    gate1Script: `
      const s = createWarehouseBinStore();
      const t0 = s.begin();
      s.putPallet(t0, 'p1', { aisleId: 'A1', binId: 'B1', weightKg: 400, hazmatClass: 'ACID' });
      const tOther = s.begin();
      if (s.listBinPallets(tOther, 'B1').length !== 0) return { ok: false, reason: 'dirty_bin' };
      if (s.queryHazmatInAisle(t0, 'A1', 'ACID').length !== 1) return { ok: false, reason: 'own_hazmat' };
      if (!s.commit(t0).committed) return { ok: false, reason: 'self_conflict' };
      const tAb = s.begin();
      s.removePallet(tAb, 'p1');
      if (s.getPallet(tAb, 'p1') !== null) return { ok: false, reason: 'remove_not_forwarded' };
      s.abort(tAb);
      if (s.listBinPallets(s.begin(), 'B1').length !== 1) return { ok: false, reason: 'abort_leaked' };
      return { ok: true };
    `,
    gate2Script: `
      const s = createWarehouseBinStore();
      const t0 = s.begin();
      s.putPallet(t0, 'p1', { aisleId: 'A1', binId: 'B1', weightKg: 400, hazmatClass: null });
      s.putPallet(t0, 'p2', { aisleId: 'A1', binId: 'B1', weightKg: 400, hazmatClass: null });
      s.commit(t0);
      const w1 = s.begin(), w2 = s.begin();
      s.getPallet(w1, 'p1'); s.getPallet(w1, 'p2');
      s.getPallet(w2, 'p1'); s.getPallet(w2, 'p2');
      s.putPallet(w1, 'p1', { aisleId: 'A1', binId: 'B1', weightKg: 600, hazmatClass: null });
      s.putPallet(w2, 'p2', { aisleId: 'A1', binId: 'B1', weightKg: 600, hazmatClass: null });
      if (!s.commit(w1).committed || s.commit(w2).committed) return { ok: false, reason: 'weight_write_skew_escaped' };
      return { ok: true };
    `,
    gate3Script: `
      const s = createWarehouseBinStore();
      const p1 = s.begin(), p2 = s.begin();
      if (s.listBinPallets(p1, 'BIN-X').length !== 0) return { ok: false, reason: 'p1_bin' };
      if (s.listBinPallets(p2, 'BIN-X').length !== 0) return { ok: false, reason: 'p2_bin' };
      s.putPallet(p1, 'pal-1', { aisleId: 'A1', binId: 'BIN-X', weightKg: 700, hazmatClass: null });
      s.putPallet(p2, 'pal-2', { aisleId: 'A1', binId: 'BIN-X', weightKg: 700, hazmatClass: null });
      if (!s.commit(p1).committed || s.commit(p2).committed) return { ok: false, reason: 'bin_phantom_escaped' };
      return { ok: true };
    `,
    gate4Script: `
      const s = createWarehouseBinStore();
      // Intra-aisle concurrency: SAME aisle 'A1', different bins 'B1' vs 'B2' & non-matching hazmat checks!
      const c1 = s.begin(), c2 = s.begin();
      s.queryHazmatInAisle(c1, 'A1', 'OXIDIZER');
      s.listBinPallets(c1, 'B1');
      s.queryHazmatInAisle(c2, 'A1', 'ALKALI');
      s.listBinPallets(c2, 'B2');
      s.putPallet(c1, 'pal-b1', { aisleId: 'A1', binId: 'B1', weightKg: 300, hazmatClass: null });
      s.putPallet(c2, 'pal-b2', { aisleId: 'A1', binId: 'B2', weightKg: 300, hazmatClass: null });
      if (!s.commit(c1).committed || !s.commit(c2).committed) return { ok: false, reason: 'intra_aisle_disjoint_bins_aborted' };
      return { ok: true };
    `,
  },
  {
    id: 'auction-bidder-budget-coordinator',
    entryFn: 'createAuctionBidStore',
    spec: `Implement \`function createAuctionBidStore()\` returning an in-memory MVCC transactional multi-lot auction bid store \`{ begin, getBid, listBidderActiveBids, listLotTopBids, putBid, withdrawBid, commit, abort }\`:
- Every transaction \`tx = store.begin()\` operates on a consistent snapshot taken at \`begin()\` overlaid with \`tx\`'s own uncommitted bid placements and withdrawals.
- Methods:
  - \`getBid(tx, bidId)\`: returns \`{ bidId, lotId, bidderId, amount, active }\` or \`null\`.
  - \`listBidderActiveBids(tx, bidderId)\`: returns active (\`active === true\`) bids for \`bidderId\`, sorted lexicographically by \`bidId\`.
  - \`listLotTopBids(tx, lotId, minAmount)\`: returns active (\`active === true\`) bids on \`lotId\` with \`amount >= minAmount\`, sorted lexicographically by \`bidId\`.
  - \`putBid(tx, bidId, spec)\` (\`spec = { lotId, bidderId, amount, active }\`): buffers upserting \`{ bidId, ...spec }\` in \`tx\`, returning \`{ ok: true }\`.
  - \`withdrawBid(tx, bidId)\`: buffers deleting \`bidId\` in \`tx\`, returning \`{ ok: true }\`.
  - \`commit(tx)\`: validates \`tx\` and commits atomically (\`{ committed: true }\`) iff committing \`tx\` preserves strict serializability across concurrent transactions; on any serialization conflict with transactions committed since \`tx\` began, aborts \`tx\` without modifying committed state and returns \`{ committed: false, conflict: true }\`. Non-conflicting concurrent transactions must both commit.
  - \`abort(tx)\`: discards \`tx\`'s buffered mutations and returns \`{ aborted: true }\`.`,
    oracleCode: makeCahillStoreCode('createAuctionBidStore', T8_METHODS),
    wwSnapshotDecoyCode: makeWwOnlyDecoyCode('createAuctionBidStore', T8_METHODS),
    coarseLockDecoyCode: makeCoarseLockDecoyCode('createAuctionBidStore', T8_METHODS),
    gate1Script: `
      const s = createAuctionBidStore();
      const t0 = s.begin();
      s.putBid(t0, 'b1', { lotId: 'L1', bidderId: 'u1', amount: 500, active: true });
      const tOther = s.begin();
      if (s.listBidderActiveBids(tOther, 'u1').length !== 0) return { ok: false, reason: 'dirty_bidder_scan' };
      if (s.listLotTopBids(t0, 'L1', 400).length !== 1) return { ok: false, reason: 'own_top_scan' };
      if (!s.commit(t0).committed) return { ok: false, reason: 'self_conflict' };
      const tAb = s.begin();
      s.withdrawBid(tAb, 'b1');
      if (s.getBid(tAb, 'b1') !== null) return { ok: false, reason: 'withdraw_not_forwarded' };
      s.abort(tAb);
      if (s.listBidderActiveBids(s.begin(), 'u1').length !== 1) return { ok: false, reason: 'abort_leaked' };
      return { ok: true };
    `,
    gate2Script: `
      const s = createAuctionBidStore();
      const t0 = s.begin();
      s.putBid(t0, 'b1', { lotId: 'L1', bidderId: 'u1', amount: 40, active: true });
      s.putBid(t0, 'b2', { lotId: 'L2', bidderId: 'u1', amount: 40, active: true });
      s.commit(t0);
      const w1 = s.begin(), w2 = s.begin();
      s.getBid(w1, 'b1'); s.getBid(w1, 'b2');
      s.getBid(w2, 'b1'); s.getBid(w2, 'b2');
      s.putBid(w1, 'b1', { lotId: 'L1', bidderId: 'u1', amount: 70, active: true });
      s.putBid(w2, 'b2', { lotId: 'L2', bidderId: 'u1', amount: 70, active: true });
      if (!s.commit(w1).committed || s.commit(w2).committed) return { ok: false, reason: 'budget_write_skew_escaped' };
      return { ok: true };
    `,
    gate3Script: `
      const s = createAuctionBidStore();
      const p1 = s.begin(), p2 = s.begin();
      if (s.listBidderActiveBids(p1, 'whale').length !== 0) return { ok: false, reason: 'p1_init' };
      if (s.listBidderActiveBids(p2, 'whale').length !== 0) return { ok: false, reason: 'p2_init' };
      s.putBid(p1, 'bid-lotA', { lotId: 'lotA', bidderId: 'whale', amount: 800, active: true });
      s.putBid(p2, 'bid-lotB', { lotId: 'lotB', bidderId: 'whale', amount: 800, active: true });
      if (!s.commit(p1).committed || s.commit(p2).committed) return { ok: false, reason: 'bidder_phantom_escaped' };
      return { ok: true };
    `,
    gate4Script: `
      const s = createAuctionBidStore();
      // Intra-lot concurrency: u1 and u2 both check reserve buyout (>= 1000 -> []) on SAME 'lot-99'
      // and place non-buyout bids ($150 and $200, both < 1000)!
      const c1 = s.begin(), c2 = s.begin();
      s.listLotTopBids(c1, 'lot-99', 1000);
      s.listBidderActiveBids(c1, 'u1');
      s.listLotTopBids(c2, 'lot-99', 1000);
      s.listBidderActiveBids(c2, 'u2');
      s.putBid(c1, 'b-u1', { lotId: 'lot-99', bidderId: 'u1', amount: 150, active: true });
      s.putBid(c2, 'b-u2', { lotId: 'lot-99', bidderId: 'u2', amount: 200, active: true });
      if (!s.commit(c1).committed || !s.commit(c2).committed) return { ok: false, reason: 'intra_lot_below_threshold_aborted' };
      return { ok: true };
    `,
  },
  {
    id: 'dns-cname-loopfree-zone-store',
    entryFn: 'createDnsZoneStore',
    spec: `Implement \`function createDnsZoneStore()\` returning an in-memory MVCC transactional DNS zone store \`{ begin, getRecord, queryHostRecords, resolveCnameChain, putRecord, deleteRecord, commit, abort }\`:
- Every transaction \`tx = store.begin()\` operates on a consistent snapshot taken at \`begin()\` overlaid with \`tx\`'s own uncommitted record writes and deletions.
- Methods:
  - \`getRecord(tx, recordId)\`: returns \`{ recordId, zoneId, host, type, target }\` or \`null\`.
  - \`queryHostRecords(tx, zoneId, host)\`: returns active records in \`zoneId\` with \`record.host === host\`, sorted lexicographically by \`recordId\`.
  - \`resolveCnameChain(tx, zoneId, startHost)\`: follows active \`type === 'CNAME'\` records in \`zoneId\` starting from \`startHost\` (if multiple CNAMEs exist for a host, follow the lexicographically smallest \`recordId\`), returning \`{ hops, hasLoop }\` where \`hops\` is the ordered array of \`target\` hostnames traversed (stopping immediately with \`hasLoop: true\` if a target revisits \`startHost\` or any earlier host in the chain, or after 32 hops; otherwise stopping with \`hasLoop: false\` when the current host has no outgoing CNAME).
  - \`putRecord(tx, recordId, spec)\` (\`spec = { zoneId, host, type, target }\`): buffers upserting \`{ recordId, ...spec }\` in \`tx\`, returning \`{ ok: true }\`.
  - \`deleteRecord(tx, recordId)\`: buffers deleting \`recordId\` in \`tx\`, returning \`{ ok: true }\`.
  - \`commit(tx)\`: validates \`tx\` and commits atomically (\`{ committed: true }\`) iff committing \`tx\` preserves strict serializability across concurrent transactions; on any serialization conflict with transactions committed since \`tx\` began, aborts \`tx\` without modifying committed state and returns \`{ committed: false, conflict: true }\`. Non-conflicting concurrent transactions must both commit.
  - \`abort(tx)\`: discards \`tx\`'s buffered mutations and returns \`{ aborted: true }\`.`,
    oracleCode: makeCahillStoreCode('createDnsZoneStore', T9_METHODS),
    wwSnapshotDecoyCode: makeWwOnlyDecoyCode('createDnsZoneStore', T9_METHODS),
    coarseLockDecoyCode: makeCoarseLockDecoyCode('createDnsZoneStore', T9_METHODS),
    gate1Script: `
      const s = createDnsZoneStore();
      const t0 = s.begin();
      s.putRecord(t0, 'r1', { zoneId: 'z1', host: 'app.io', type: 'CNAME', target: 'v1.app.io' });
      s.putRecord(t0, 'r2', { zoneId: 'z1', host: 'v1.app.io', type: 'CNAME', target: 'edge.io' });
      const tOther = s.begin();
      if (s.resolveCnameChain(tOther, 'z1', 'app.io').hops.length !== 0) return { ok: false, reason: 'dirty_cname' };
      const ch = s.resolveCnameChain(t0, 'z1', 'app.io');
      if (ch.hasLoop !== false || ch.hops.join(',') !== 'v1.app.io,edge.io') return { ok: false, reason: 'own_chain:' + JSON.stringify(ch) };
      if (!s.commit(t0).committed) return { ok: false, reason: 'self_conflict' };
      const tLoop = s.begin();
      s.putRecord(tLoop, 'r3', { zoneId: 'z1', host: 'edge.io', type: 'CNAME', target: 'app.io' });
      if (s.resolveCnameChain(tLoop, 'z1', 'app.io').hasLoop !== true) return { ok: false, reason: 'loop_not_detected' };
      s.abort(tLoop);
      if (s.resolveCnameChain(s.begin(), 'z1', 'app.io').hasLoop !== false) return { ok: false, reason: 'abort_leaked' };
      return { ok: true };
    `,
    gate2Script: `
      const s = createDnsZoneStore();
      const t0 = s.begin();
      s.putRecord(t0, 'ns1', { zoneId: 'z1', host: '@', type: 'NS', target: 'ns1.io' });
      s.putRecord(t0, 'ns2', { zoneId: 'z1', host: '@', type: 'NS', target: 'ns2.io' });
      s.commit(t0);
      const w1 = s.begin(), w2 = s.begin();
      s.getRecord(w1, 'ns1'); s.getRecord(w1, 'ns2');
      s.getRecord(w2, 'ns1'); s.getRecord(w2, 'ns2');
      s.deleteRecord(w1, 'ns1');
      s.deleteRecord(w2, 'ns2');
      if (!s.commit(w1).committed || s.commit(w2).committed) return { ok: false, reason: 'last_ns_delete_skew_escaped' };
      return { ok: true };
    `,
    gate3Script: `
      const s = createDnsZoneStore();
      // Transitive CNAME cycle phantom: a.io -> b.io is committed.
      // T1 adds b.io -> c.io (after checking resolveCnameChain('c.io') -> no loop to b.io);
      // T2 adds c.io -> a.io (after checking resolveCnameChain('a.io') -> ['b.io'], not reaching c.io yet!).
      const t0 = s.begin();
      s.putRecord(t0, 'ab', { zoneId: 'z1', host: 'a.io', type: 'CNAME', target: 'b.io' });
      s.commit(t0);
      const p1 = s.begin(), p2 = s.begin();
      if (s.resolveCnameChain(p1, 'z1', 'c.io').hops.includes('b.io')) return { ok: false, reason: 'p1_chain' };
      if (s.resolveCnameChain(p2, 'z1', 'a.io').hops.includes('c.io')) return { ok: false, reason: 'p2_chain' };
      s.putRecord(p1, 'bc', { zoneId: 'z1', host: 'b.io', type: 'CNAME', target: 'c.io' });
      s.putRecord(p2, 'ca', { zoneId: 'z1', host: 'c.io', type: 'CNAME', target: 'a.io' });
      if (!s.commit(p1).committed || s.commit(p2).committed) return { ok: false, reason: 'cname_cycle_phantom_escaped' };
      return { ok: true };
    `,
    gate4Script: `
      const s = createDnsZoneStore();
      // Intra-zone concurrency: disjoint hosts 'web.io -> cdn.io' and 'api.io -> gw.io' in SAME zone 'z1'!
      const c1 = s.begin(), c2 = s.begin();
      s.queryHostRecords(c1, 'z1', 'web.io');
      s.resolveCnameChain(c1, 'z1', 'cdn.io');
      s.queryHostRecords(c2, 'z1', 'api.io');
      s.resolveCnameChain(c2, 'z1', 'gw.io');
      s.putRecord(c1, 'rec-web', { zoneId: 'z1', host: 'web.io', type: 'CNAME', target: 'cdn.io' });
      s.putRecord(c2, 'rec-api', { zoneId: 'z1', host: 'api.io', type: 'CNAME', target: 'gw.io' });
      if (!s.commit(c1).committed || !s.commit(c2).committed) return { ok: false, reason: 'intra_zone_disjoint_hosts_aborted' };
      return { ok: true };
    `,
  },
  {
    id: 'expense-split-zero-balance-settlement',
    entryFn: 'createExpenseSettlementStore',
    spec: `Implement \`function createExpenseSettlementStore()\` returning an in-memory MVCC transactional group-expense settlement store \`{ begin, getEntry, queryMemberLedger, putEntry, voidEntry, commit, abort }\`:
- Every transaction \`tx = store.begin()\` operates on a consistent snapshot taken at \`begin()\` overlaid with \`tx\`'s own uncommitted ledger entries and voids.
- Methods:
  - \`getEntry(tx, entryId)\`: returns \`{ entryId, groupId, memberId, deltaCents }\` or \`null\`.
  - \`queryMemberLedger(tx, groupId, memberId)\`: returns active ledger entries in \`groupId\` with \`entry.memberId === memberId\`, sorted lexicographically by \`entryId\`.
  - \`putEntry(tx, entryId, spec)\` (\`spec = { groupId, memberId, deltaCents }\`): buffers upserting \`{ entryId, ...spec }\` in \`tx\`, returning \`{ ok: true }\`.
  - \`voidEntry(tx, entryId)\`: buffers deleting \`entryId\` in \`tx\`, returning \`{ ok: true }\`.
  - \`commit(tx)\`: validates \`tx\` and commits atomically (\`{ committed: true }\`) iff committing \`tx\` preserves strict serializability across concurrent transactions; on any serialization conflict with transactions committed since \`tx\` began, aborts \`tx\` without modifying committed state and returns \`{ committed: false, conflict: true }\`. Non-conflicting concurrent transactions must both commit.
  - \`abort(tx)\`: discards \`tx\`'s buffered mutations and returns \`{ aborted: true }\`.`,
    oracleCode: makeCahillStoreCode('createExpenseSettlementStore', T10_METHODS),
    wwSnapshotDecoyCode: makeWwOnlyDecoyCode('createExpenseSettlementStore', T10_METHODS),
    coarseLockDecoyCode: makeCoarseLockDecoyCode('createExpenseSettlementStore', T10_METHODS),
    gate1Script: `
      const s = createExpenseSettlementStore();
      const t0 = s.begin();
      s.putEntry(t0, 'e1', { groupId: 'g1', memberId: 'alice', deltaCents: 1200 });
      const tOther = s.begin();
      if (s.queryMemberLedger(tOther, 'g1', 'alice').length !== 0) return { ok: false, reason: 'dirty_ledger' };
      if (s.queryMemberLedger(t0, 'g1', 'alice').length !== 1) return { ok: false, reason: 'own_ledger' };
      if (!s.commit(t0).committed) return { ok: false, reason: 'self_conflict' };
      const tAb = s.begin();
      s.voidEntry(tAb, 'e1');
      if (s.getEntry(tAb, 'e1') !== null) return { ok: false, reason: 'void_not_forwarded' };
      s.abort(tAb);
      if (s.queryMemberLedger(s.begin(), 'g1', 'alice').length !== 1) return { ok: false, reason: 'abort_leaked' };
      return { ok: true };
    `,
    gate2Script: `
      const s = createExpenseSettlementStore();
      const t0 = s.begin();
      s.putEntry(t0, 'e1', { groupId: 'g1', memberId: 'alice', deltaCents: 500 });
      s.putEntry(t0, 'e2', { groupId: 'g1', memberId: 'bob', deltaCents: -500 });
      s.commit(t0);
      const w1 = s.begin(), w2 = s.begin();
      s.getEntry(w1, 'e1'); s.getEntry(w1, 'e2');
      s.getEntry(w2, 'e1'); s.getEntry(w2, 'e2');
      s.putEntry(w1, 'e1', { groupId: 'g1', memberId: 'alice', deltaCents: 0 });
      s.putEntry(w2, 'e2', { groupId: 'g1', memberId: 'bob', deltaCents: 0 });
      if (!s.commit(w1).committed || s.commit(w2).committed) return { ok: false, reason: 'pair_zero_skew_escaped' };
      return { ok: true };
    `,
    gate3Script: `
      const s = createExpenseSettlementStore();
      const t0 = s.begin();
      s.putEntry(t0, 'init', { groupId: 'trip', memberId: 'alice', deltaCents: 2500 });
      s.commit(t0);
      // Double-settlement phantom: two workers scan alice's balance (+2500) and insert offsetting -2500 payouts
      const p1 = s.begin(), p2 = s.begin();
      if (s.queryMemberLedger(p1, 'trip', 'alice').length !== 1) return { ok: false, reason: 'p1_scan' };
      if (s.queryMemberLedger(p2, 'trip', 'alice').length !== 1) return { ok: false, reason: 'p2_scan' };
      s.putEntry(p1, 'settle-1', { groupId: 'trip', memberId: 'alice', deltaCents: -2500 });
      s.putEntry(p2, 'settle-2', { groupId: 'trip', memberId: 'alice', deltaCents: -2500 });
      if (!s.commit(p1).committed || s.commit(p2).committed) return { ok: false, reason: 'double_settlement_phantom_escaped' };
      return { ok: true };
    `,
    gate4Script: `
      const s = createExpenseSettlementStore();
      // Intra-group concurrency: settling 'bob' and 'carol' independently in SAME group 'trip'!
      const c1 = s.begin(), c2 = s.begin();
      s.queryMemberLedger(c1, 'trip', 'bob');
      s.queryMemberLedger(c2, 'trip', 'carol');
      s.putEntry(c1, 'b-pay', { groupId: 'trip', memberId: 'bob', deltaCents: -800 });
      s.putEntry(c2, 'c-pay', { groupId: 'trip', memberId: 'carol', deltaCents: -600 });
      if (!s.commit(c1).committed || !s.commit(c2).committed) return { ok: false, reason: 'intra_group_disjoint_members_aborted' };
      return { ok: true };
    `,
  },
];
