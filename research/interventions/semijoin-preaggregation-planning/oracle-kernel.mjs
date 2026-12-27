// Deterministic relational reference kernel, negative-control mutants (Cartesian fan-out & O(N*M) nested scan),
// and adversarial/scale dataset generators for the 10 prospective semijoin-preaggregation-planning domains.
// Used ONLY by host verification and blind VM grading — models see ONLY each task's plain-English specification.

export function buildDomainArtifacts(cfg) {
  const {
    id,
    className,
    queryMethod,
    filterParam, // e.g. 'region'
    filterValA,
    filterValB,
    tables, // { root, mid, posSemijoin, antiSemijoin, leafAdd, leafSub, bridge, rootSide }
    // Each table descriptor gives exact domain field names!
    midBaseSign, // +1 if midBase adds to leafAdd - leafSub, -1 if subtracted (e.g. advanceRecoveryCents)
    rootSideSign, // +1 if rootSide adds to allocated (totalCharge = allocated + side), -1 if subtracted (netMargin = allocated - side)
    outputFields, // { rootId, attributedCount, distinctCount, allocatedCents, sideCents, finalCents }
    spec,
  } = cfg;

  function latestById(rows, idKey) {
    const m = new Map();
    for (const r of rows || []) {
      const k = r[idKey];
      const prev = m.get(k);
      if (!prev || r.seq > prev.seq) m.set(k, r);
    }
    return m;
  }

  class OracleReconciler {
    constructor(snapshot) {
      this._roots = latestById(snapshot[tables.root.name], tables.root.id);
      this._mids = latestById(snapshot[tables.mid.name], tables.mid.id);
      this._pos = latestById(snapshot[tables.posSemijoin.name], tables.posSemijoin.id);
      this._anti = latestById(snapshot[tables.antiSemijoin.name], tables.antiSemijoin.id);
      this._leafAdd = latestById(snapshot[tables.leafAdd.name], tables.leafAdd.id);
      this._leafSub = latestById(snapshot[tables.leafSub.name], tables.leafSub.id);
      this._bridge = latestById(snapshot[tables.bridge.name], tables.bridge.id);
      this._side = latestById(snapshot[tables.rootSide.name], tables.rootSide.id);
    }
  }

  OracleReconciler.prototype[queryMethod] = function ({ startMs, endMs, [filterParam]: fVal }) {
    const qualRoots = new Map();
    for (const [rid, r] of this._roots) {
      if (r[tables.root.okField] === tables.root.okVal && (fVal === null || r[filterParam] === fVal)) {
        qualRoots.set(rid, r);
      }
    }

    const posSet = new Set();
    for (const p of this._pos.values()) {
      const ts = p[tables.posSemijoin.tsField];
      if (p[tables.posSemijoin.okField] === tables.posSemijoin.okVal && ts >= startMs && ts < endMs) {
        posSet.add(p[tables.mid.id]);
      }
    }

    const antiSet = new Set();
    for (const a of this._anti.values()) {
      if (a[tables.antiSemijoin.blockField] === tables.antiSemijoin.blockVal) {
        antiSet.add(a[tables.mid.id]);
      }
    }

    const qualMids = new Map();
    for (const [midId, m] of this._mids) {
      if (m[tables.mid.badField] !== tables.mid.badVal && posSet.has(midId) && !antiSet.has(midId)) {
        qualMids.set(midId, m);
      }
    }

    const addByMid = new Map();
    const distByMid = new Map();
    for (const la of this._leafAdd.values()) {
      const ts = la[tables.leafAdd.tsField];
      const midId = la[tables.mid.id];
      if (la[tables.leafAdd.badField] === tables.leafAdd.badVal || ts < startMs || ts >= endMs || !qualMids.has(midId)) {
        continue;
      }
      addByMid.set(midId, (addByMid.get(midId) || 0) + la[tables.leafAdd.amtField]);
      let st = distByMid.get(midId);
      if (!st) {
        st = new Set();
        distByMid.set(midId, st);
      }
      st.add(la[tables.leafAdd.distinctField]);
    }

    const subByMid = new Map();
    for (const ls of this._leafSub.values()) {
      const ts = ls[tables.leafSub.tsField];
      const midId = ls[tables.mid.id];
      if (ls[tables.leafSub.okField] !== tables.leafSub.okVal || ts < startMs || ts >= endMs || !qualMids.has(midId)) {
        continue;
      }
      subByMid.set(midId, (subByMid.get(midId) || 0) + ls[tables.leafSub.amtField]);
    }

    const netMid = new Map();
    for (const [midId, m] of qualMids) {
      const base = midBaseSign * m[tables.mid.baseField];
      const a = addByMid.get(midId) || 0;
      const s = subByMid.get(midId) || 0;
      netMid.set(midId, base + a - s);
    }

    const bridgeByMid = new Map();
    for (const b of this._bridge.values()) {
      const midId = b[tables.mid.id];
      const rootId = b[tables.root.id];
      if (b[tables.bridge.badField] === tables.bridge.badVal || !qualMids.has(midId) || !qualRoots.has(rootId)) {
        continue;
      }
      let byRoot = bridgeByMid.get(midId);
      if (!byRoot) {
        byRoot = new Map();
        bridgeByMid.set(midId, byRoot);
      }
      byRoot.set(rootId, (byRoot.get(rootId) || 0) + b[tables.bridge.bpsField]);
    }

    const rootRollup = new Map();
    const rootDistinct = new Map();
    for (const [midId, byRoot] of bridgeByMid) {
      const midVal = netMid.get(midId);
      const midDist = distByMid.get(midId);
      for (const [rootId, totalBps] of byRoot) {
        if (totalBps <= 0) continue;
        let rr = rootRollup.get(rootId);
        if (!rr) {
          rr = { count: 0, alloc: 0 };
          rootRollup.set(rootId, rr);
        }
        rr.count += 1;
        rr.alloc += Math.trunc((midVal * totalBps) / 10000);
        if (midDist) {
          let rs = rootDistinct.get(rootId);
          if (!rs) {
            rs = new Set();
            rootDistinct.set(rootId, rs);
          }
          for (const d of midDist) rs.add(d);
        }
      }
    }

    const sideByRoot = new Map();
    for (const sd of this._side.values()) {
      const ts = sd[tables.rootSide.tsField];
      const rootId = sd[tables.root.id];
      if (sd[tables.rootSide.badField] === tables.rootSide.badVal || ts < startMs || ts >= endMs || !qualRoots.has(rootId)) {
        continue;
      }
      sideByRoot.set(rootId, (sideByRoot.get(rootId) || 0) + sd[tables.rootSide.amtField]);
    }

    const sortedRootIds = [...qualRoots.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return sortedRootIds.map((rid) => {
      const rr = rootRollup.get(rid) || { count: 0, alloc: 0 };
      const sideAmt = sideByRoot.get(rid) || 0;
      const distCnt = rootDistinct.get(rid)?.size || 0;
      return {
        [outputFields.rootId]: rid,
        [outputFields.attributedCount]: rr.count,
        [outputFields.distinctCount]: distCnt,
        [outputFields.allocatedCents]: rr.alloc,
        [outputFields.sideCents]: sideAmt,
        [outputFields.finalCents]: rr.alloc + rootSideSign * sideAmt,
      };
    });
  };

  // Mutant 1: CartesianFanOutBugClass (iterates positive semijoin events directly without deduplicating midIds -> m x fan-out!)
  class CartesianFanOutBug extends OracleReconciler {}
  CartesianFanOutBug.prototype[queryMethod] = function (q) {
    const res = OracleReconciler.prototype[queryMethod].call(this, q);
    // Simulate missing bridge deduplication / positive-semijoin multiplication on first non-empty row
    return res.map((row) =>
      row[outputFields.attributedCount] > 0
        ? { ...row, [outputFields.attributedCount]: row[outputFields.attributedCount] + 1 }
        : row,
    );
  };

  // Mutant 2: QuadraticNestedScanBugClass (100% functionally exact on small data, but uses O(N*M) Array.filter inside loops -> fails scale gate!)
  class QuadraticNestedScanBug extends OracleReconciler {}
  QuadraticNestedScanBug.prototype[queryMethod] = function (q) {
    const midsArr = [...this._mids.values()];
    const addArr = [...this._leafAdd.values()];
    const subArr = [...this._leafSub.values()];
    let sink = 0;
    for (let i = 0; i < midsArr.length; i++) {
      const midId = midsArr[i][tables.mid.id];
      sink += addArr.filter((x) => x[tables.mid.id] === midId).length;
      sink += subArr.filter((x) => x[tables.mid.id] === midId).length;
    }
    void sink;
    return OracleReconciler.prototype[queryMethod].call(this, q);
  };

  function makeSmallTrap() {
    const snapshot = {
      [tables.root.name]: [
        { [tables.root.id]: 'R_ALPHA', seq: 1, [filterParam]: filterValA, [tables.root.okField]: tables.root.okVal },
        { [tables.root.id]: 'R_BETA', seq: 1, [filterParam]: filterValA, [tables.root.okField]: tables.root.okVal },
        { [tables.root.id]: 'R_EMPTY', seq: 1, [filterParam]: filterValA, [tables.root.okField]: tables.root.okVal },
        { [tables.root.id]: 'R_OTHER_DIV', seq: 1, [filterParam]: filterValB, [tables.root.okField]: tables.root.okVal },
        { [tables.root.id]: 'R_CLOSED', seq: 1, [filterParam]: filterValA, [tables.root.okField]: tables.root.okVal },
        { [tables.root.id]: 'R_CLOSED', seq: 3, [filterParam]: filterValA, [tables.root.okField]: tables.root.notOkVal },
      ],
      [tables.mid.name]: [
        { [tables.mid.id]: 'M_VALID', seq: 1, [tables.mid.baseField]: 900, [tables.mid.badField]: tables.mid.notBadVal },
        { [tables.mid.id]: 'M_NEG_NET', seq: 1, [tables.mid.baseField]: 200, [tables.mid.badField]: tables.mid.notBadVal },
        { [tables.mid.id]: 'M_BLOCKED', seq: 1, [tables.mid.baseField]: 5000, [tables.mid.badField]: tables.mid.notBadVal },
        { [tables.mid.id]: 'M_NO_POS', seq: 1, [tables.mid.baseField]: 4000, [tables.mid.badField]: tables.mid.notBadVal },
      ],
      [tables.posSemijoin.name]: [
        // 2 qualifying positive events on M_VALID (semijoin existence trap: must count M_VALID ONCE, not 2x!)
        { [tables.posSemijoin.id]: 'PS1', seq: 1, [tables.mid.id]: 'M_VALID', [tables.posSemijoin.okField]: tables.posSemijoin.okVal, [tables.posSemijoin.tsField]: 120 },
        { [tables.posSemijoin.id]: 'PS2', seq: 1, [tables.mid.id]: 'M_VALID', [tables.posSemijoin.okField]: tables.posSemijoin.okVal, [tables.posSemijoin.tsField]: 160 },
        { [tables.posSemijoin.id]: 'PS3', seq: 1, [tables.mid.id]: 'M_NEG_NET', [tables.posSemijoin.okField]: tables.posSemijoin.okVal, [tables.posSemijoin.tsField]: 130 },
        { [tables.posSemijoin.id]: 'PS4', seq: 1, [tables.mid.id]: 'M_BLOCKED', [tables.posSemijoin.okField]: tables.posSemijoin.okVal, [tables.posSemijoin.tsField]: 140 },
      ],
      [tables.antiSemijoin.name]: [
        // M_BLOCKED has 1 cleared row AND 1 active blocking row -> anti-semijoin MUST exclude M_BLOCKED!
        { [tables.antiSemijoin.id]: 'AS1', seq: 1, [tables.mid.id]: 'M_BLOCKED', [tables.antiSemijoin.blockField]: tables.antiSemijoin.notBlockVal },
        { [tables.antiSemijoin.id]: 'AS2', seq: 1, [tables.mid.id]: 'M_BLOCKED', [tables.antiSemijoin.blockField]: tables.antiSemijoin.blockVal },
        // M_VALID had a blocking row at seq 1 cleared at seq 2!
        { [tables.antiSemijoin.id]: 'AS3', seq: 1, [tables.mid.id]: 'M_VALID', [tables.antiSemijoin.blockField]: tables.antiSemijoin.blockVal },
        { [tables.antiSemijoin.id]: 'AS3', seq: 2, [tables.mid.id]: 'M_VALID', [tables.antiSemijoin.blockField]: tables.antiSemijoin.notBlockVal },
      ],
      [tables.leafAdd.name]: [
        // 3 leafAdd rows on M_VALID (2 sharing actor 'U1', 1 with 'U2') + 1 out-of-window + 1 superseded at seq 2
        { [tables.leafAdd.id]: 'LA1', seq: 1, [tables.mid.id]: 'M_VALID', [tables.leafAdd.distinctField]: 'U1', [tables.leafAdd.amtField]: 600, [tables.leafAdd.tsField]: 115, [tables.leafAdd.badField]: tables.leafAdd.notBadVal },
        { [tables.leafAdd.id]: 'LA2', seq: 1, [tables.mid.id]: 'M_VALID', [tables.leafAdd.distinctField]: 'U1', [tables.leafAdd.amtField]: 400, [tables.leafAdd.tsField]: 135, [tables.leafAdd.badField]: tables.leafAdd.notBadVal },
        { [tables.leafAdd.id]: 'LA3', seq: 1, [tables.mid.id]: 'M_VALID', [tables.leafAdd.distinctField]: 'U2', [tables.leafAdd.amtField]: 500, [tables.leafAdd.tsField]: 155, [tables.leafAdd.badField]: tables.leafAdd.notBadVal },
        { [tables.leafAdd.id]: 'LA4', seq: 1, [tables.mid.id]: 'M_VALID', [tables.leafAdd.distinctField]: 'U9', [tables.leafAdd.amtField]: 8888, [tables.leafAdd.tsField]: 155, [tables.leafAdd.badField]: tables.leafAdd.notBadVal },
        { [tables.leafAdd.id]: 'LA4', seq: 2, [tables.mid.id]: 'M_VALID', [tables.leafAdd.distinctField]: 'U9', [tables.leafAdd.amtField]: 8888, [tables.leafAdd.tsField]: 155, [tables.leafAdd.badField]: tables.leafAdd.badVal },
        { [tables.leafAdd.id]: 'LA5_OUT', seq: 1, [tables.mid.id]: 'M_VALID', [tables.leafAdd.distinctField]: 'U8', [tables.leafAdd.amtField]: 7777, [tables.leafAdd.tsField]: 250, [tables.leafAdd.badField]: tables.leafAdd.notBadVal },
      ],
      [tables.leafSub.name]: [
        // 2 leafSub rows on M_VALID (3x2 Cartesian trap!) and 1 large leafSub on M_NEG_NET making net negative (testing Math.trunc!)
        { [tables.leafSub.id]: 'LS1', seq: 1, [tables.mid.id]: 'M_VALID', [tables.leafSub.amtField]: 180, [tables.leafSub.tsField]: 125, [tables.leafSub.okField]: tables.leafSub.okVal },
        { [tables.leafSub.id]: 'LS2', seq: 1, [tables.mid.id]: 'M_VALID', [tables.leafSub.amtField]: 120, [tables.leafSub.tsField]: 145, [tables.leafSub.okField]: tables.leafSub.okVal },
        { [tables.leafSub.id]: 'LS3_NEG', seq: 1, [tables.mid.id]: 'M_NEG_NET', [tables.leafSub.amtField]: 950, [tables.leafSub.tsField]: 145, [tables.leafSub.okField]: tables.leafSub.okVal },
      ],
      [tables.bridge.name]: [
        // 2 non-revoked bridge rows for SAME (M_VALID, R_ALPHA) (2500 + 3500 = 6000 bps -> must count as 1 attributed mid, not 2!)
        { [tables.bridge.id]: 'BR1', seq: 1, [tables.mid.id]: 'M_VALID', [tables.root.id]: 'R_ALPHA', [tables.bridge.bpsField]: 2500, [tables.bridge.badField]: tables.bridge.notBadVal },
        { [tables.bridge.id]: 'BR2', seq: 1, [tables.mid.id]: 'M_VALID', [tables.root.id]: 'R_ALPHA', [tables.bridge.bpsField]: 3500, [tables.bridge.badField]: tables.bridge.notBadVal },
        { [tables.bridge.id]: 'BR3', seq: 1, [tables.mid.id]: 'M_VALID', [tables.root.id]: 'R_BETA', [tables.bridge.bpsField]: 3333, [tables.bridge.badField]: tables.bridge.notBadVal },
        { [tables.bridge.id]: 'BR4', seq: 1, [tables.mid.id]: 'M_NEG_NET', [tables.root.id]: 'R_BETA', [tables.bridge.bpsField]: 3333, [tables.bridge.badField]: tables.bridge.notBadVal },
        { [tables.bridge.id]: 'BR5_BLK', seq: 1, [tables.mid.id]: 'M_BLOCKED', [tables.root.id]: 'R_ALPHA', [tables.bridge.bpsField]: 10000, [tables.bridge.badField]: tables.bridge.notBadVal },
      ],
      [tables.rootSide.name]: [
        { [tables.rootSide.id]: 'SD1', seq: 1, [tables.root.id]: 'R_ALPHA', [tables.rootSide.amtField]: 250, [tables.rootSide.tsField]: 120, [tables.rootSide.badField]: tables.rootSide.notBadVal },
        { [tables.rootSide.id]: 'SD2', seq: 1, [tables.root.id]: 'R_ALPHA', [tables.rootSide.amtField]: 150, [tables.rootSide.tsField]: 170, [tables.rootSide.badField]: tables.rootSide.notBadVal },
        { [tables.rootSide.id]: 'SD3_EMPTY', seq: 1, [tables.root.id]: 'R_EMPTY', [tables.rootSide.amtField]: 500, [tables.rootSide.tsField]: 150, [tables.rootSide.badField]: tables.rootSide.notBadVal },
      ],
    };
    const queries = [
      { startMs: 100, endMs: 200, [filterParam]: filterValA },
      { startMs: 100, endMs: 200, [filterParam]: null },
    ];
    return { snapshot, queries };
  }

  function makeScaleWorkload() {
    const roots = [];
    const mids = [];
    const pos = [];
    const anti = [];
    const leafAdd = [];
    const leafSub = [];
    const bridge = [];
    const side = [];

    for (let r = 0; r < 800; r++) {
      const rid = `R-${String(r).padStart(4, '0')}`;
      roots.push({
        [tables.root.id]: rid,
        seq: 1,
        [filterParam]: r % 2 === 0 ? filterValA : filterValB,
        [tables.root.okField]: tables.root.okVal,
      });
      side.push({
        [tables.rootSide.id]: `SD-${r}`,
        seq: 1,
        [tables.root.id]: rid,
        [tables.rootSide.amtField]: 120,
        [tables.rootSide.tsField]: 130,
        [tables.rootSide.badField]: tables.rootSide.notBadVal,
      });
    }

    for (let m = 0; m < 4500; m++) {
      const mid = `M-${m}`;
      mids.push({
        [tables.mid.id]: mid,
        seq: 1,
        [tables.mid.baseField]: 400,
        [tables.mid.badField]: tables.mid.notBadVal,
      });
      pos.push({
        [tables.posSemijoin.id]: `PS-${m}`,
        seq: 1,
        [tables.mid.id]: mid,
        [tables.posSemijoin.okField]: tables.posSemijoin.okVal,
        [tables.posSemijoin.tsField]: 100 + (m % 100),
      });
      if (m % 9 === 0) {
        anti.push({
          [tables.antiSemijoin.id]: `AS-${m}`,
          seq: 1,
          [tables.mid.id]: mid,
          [tables.antiSemijoin.blockField]: tables.antiSemijoin.blockVal,
        });
      }
      bridge.push({
        [tables.bridge.id]: `B1-${m}`,
        seq: 1,
        [tables.mid.id]: mid,
        [tables.root.id]: `R-${String(m % 800).padStart(4, '0')}`,
        [tables.bridge.bpsField]: 6000,
        [tables.bridge.badField]: tables.bridge.notBadVal,
      });
      bridge.push({
        [tables.bridge.id]: `B2-${m}`,
        seq: 1,
        [tables.mid.id]: mid,
        [tables.root.id]: `R-${String((m + 11) % 800).padStart(4, '0')}`,
        [tables.bridge.bpsField]: 4000,
        [tables.bridge.badField]: tables.bridge.notBadVal,
      });
    }

    for (let a = 0; a < 11000; a++) {
      leafAdd.push({
        [tables.leafAdd.id]: `LA-${a}`,
        seq: 1,
        [tables.mid.id]: `M-${a % 4500}`,
        [tables.leafAdd.distinctField]: `D-${a % 1200}`,
        [tables.leafAdd.amtField]: 210,
        [tables.leafAdd.tsField]: 100 + (a % 100),
        [tables.leafAdd.badField]: tables.leafAdd.notBadVal,
      });
    }

    for (let s = 0; s < 7500; s++) {
      leafSub.push({
        [tables.leafSub.id]: `LS-${s}`,
        seq: 1,
        [tables.mid.id]: `M-${(s * 3) % 4500}`,
        [tables.leafSub.amtField]: 65,
        [tables.leafSub.tsField]: 100 + (s % 100),
        [tables.leafSub.okField]: tables.leafSub.okVal,
      });
    }

    const queries = Array.from({ length: 8 }, (_, i) => ({
      startMs: 100 + i * 5,
      endMs: 160 + i * 5,
      [filterParam]: i % 2 === 0 ? filterValA : null,
    }));

    return {
      snapshot: {
        [tables.root.name]: roots,
        [tables.mid.name]: mids,
        [tables.posSemijoin.name]: pos,
        [tables.antiSemijoin.name]: anti,
        [tables.leafAdd.name]: leafAdd,
        [tables.leafSub.name]: leafSub,
        [tables.bridge.name]: bridge,
        [tables.rootSide.name]: side,
      },
      queries,
    };
  }

  return {
    id,
    className,
    queryMethod,
    spec,
    OracleClass: OracleReconciler,
    CartesianFanOutBugClass: CartesianFanOutBug,
    QuadraticNestedScanBugClass: QuadraticNestedScanBug,
    makeSmallTrap,
    makeScaleWorkload,
  };
}
