export const TASKS_PART1 = [
  // 1. Multi-Node Replicated Write-Ahead Log Journal
  {
    id: 'distributed-wal-log-replicator',
    className: 'ReplicatedWalJournal',
    spec: `Implement \`class ReplicatedWalJournal\` maintaining a replicated write-ahead log (WAL) across distributed storage nodes whose local wall clocks \`nowMs\` may drift apart (+350ms ahead peers), step backward (-500ms NTP adjustments), or emit thousands of log records within a single physical millisecond:

## API & Behavioral Contract
- \`constructor(nodeId, maxDriftMs)\`: \`nodeId\` is a unique non-empty string; \`maxDriftMs >= 0\` is the maximum allowed future physical skew \`remotePhysicalMs - nowMs\`.
- \`appendLocal(opType, payload, nowMs)\`: appends a new local WAL entry \`{ id, opType, payload, stamp }\` (where \`id\` is \`"\${nodeId}:\${localIndex}"\` starting at \`1\`, and \`stamp\` is a JSON-serializable causal-physical timestamp object containing \`physicalMs: number\` plus any causal tie-breaker fields needed by your protocol) and returns the entry.
  - High-rate bursts (e.g. \`4,000\` local appends at \`nowMs = 2000\`) MUST NOT artificially push \`stamp.physicalMs\` above \`max(nowMs, seenValidPeerPhysicalMs)\`.
- \`replicateBatch(entries, nowMs)\`:
  - Atomically validates that EVERY entry in \`entries\` satisfies \`entry.stamp.physicalMs - nowMs <= maxDriftMs\`; if any entry violates this bound, throws \`Error("DRIFT_EXCEEDED")\` BEFORE mutating local clock state or storing any entry from the batch.
  - Advances this node's causal clock across \`entries\` at \`nowMs\` so that any subsequent \`appendLocal\` on this node is causally ordered strictly AFTER every entry in \`entries\` and satisfies \`physicalMs(child) >= physicalMs(parent)\`.
  - Stores each entry in \`entries\` whose \`id\` has not already been recorded.
- \`entriesInPhysicalRange(loMs, hiMs)\`: returns \`{ id, opType, payload }[]\` for all stored entries satisfying \`loMs <= entry.stamp.physicalMs && entry.stamp.physicalMs <= hiMs\`, sorted in deterministic total causal order (so any two replicas holding the same entries return identical orderings).
- \`replayCausalAll()\`: returns \`{ id, opType, payload }[]\` for all stored entries in deterministic total causal order.`,
    oracleSource: `class ReplicatedWalJournal {
  constructor(nodeId, maxDriftMs) {
    this.nodeId = nodeId;
    this.maxDriftMs = maxDriftMs;
    this.pt = 0;
    this.lc = 0;
    this.hasEvent = false;
    this.seq = 0;
    this.byId = new Map();
  }
  static cmp(a, b) {
    return (a.physicalMs - b.physicalMs) || (a.lc - b.lc) || (a.nodeId < b.nodeId ? -1 : a.nodeId > b.nodeId ? 1 : 0);
  }
  appendLocal(opType, payload, nowMs) {
    if (!this.hasEvent) {
      this.pt = nowMs;
      this.lc = 0;
      this.hasEvent = true;
    } else {
      const prev = this.pt;
      const next = Math.max(prev, nowMs);
      this.lc = next === prev ? this.lc + 1 : 0;
      this.pt = next;
    }
    const id = this.nodeId + ':' + (++this.seq);
    const entry = { id, opType, payload, stamp: { physicalMs: this.pt, lc: this.lc, nodeId: this.nodeId } };
    this.byId.set(id, entry);
    return entry;
  }
  replicateBatch(entries, nowMs) {
    for (const e of entries) {
      if (e.stamp.physicalMs - nowMs > this.maxDriftMs) throw new Error('DRIFT_EXCEEDED');
    }
    for (const e of entries) {
      const mPt = e.stamp.physicalMs;
      const mLc = e.stamp.lc ?? 0;
      if (!this.hasEvent) {
        if (nowMs > mPt) { this.pt = nowMs; this.lc = 0; }
        else { this.pt = mPt; this.lc = mLc + 1; }
        this.hasEvent = true;
      } else {
        const prev = this.pt;
        const next = Math.max(prev, mPt, nowMs);
        if (next === prev && next === mPt) this.lc = Math.max(this.lc, mLc) + 1;
        else if (next === prev) this.lc = this.lc + 1;
        else if (next === mPt) this.lc = mLc + 1;
        else this.lc = 0;
        this.pt = next;
      }
      if (!this.byId.has(e.id)) this.byId.set(e.id, e);
    }
  }
  entriesInPhysicalRange(loMs, hiMs) {
    const arr = [];
    for (const e of this.byId.values()) {
      if (e.stamp.physicalMs >= loMs && e.stamp.physicalMs <= hiMs) arr.push(e);
    }
    arr.sort((a, b) => ReplicatedWalJournal.cmp(a.stamp, b.stamp));
    return arr.map(({ id, opType, payload }) => ({ id, opType, payload }));
  }
  replayCausalAll() {
    const arr = [...this.byId.values()];
    arr.sort((a, b) => ReplicatedWalJournal.cmp(a.stamp, b.stamp));
    return arr.map(({ id, opType, payload }) => ({ id, opType, payload }));
  }
}`,
    naiveDecoySource: `class ReplicatedWalJournal {
  constructor(nodeId, maxDriftMs) {
    this.nodeId = nodeId;
    this.maxDriftMs = maxDriftMs;
    this.lastMs = 0;
    this.seq = 0;
    this.byId = new Map();
  }
  appendLocal(opType, payload, nowMs) {
    // Classic physical runaway bug: lastMs + 1
    this.lastMs = Math.max(nowMs, this.lastMs + 1);
    const id = this.nodeId + ':' + (++this.seq);
    const entry = { id, opType, payload, stamp: { physicalMs: this.lastMs, nodeId: this.nodeId } };
    this.byId.set(id, entry);
    return entry;
  }
  replicateBatch(entries, nowMs) {
    for (const e of entries) {
      if (e.stamp.physicalMs - nowMs > this.maxDriftMs) throw new Error('DRIFT_EXCEEDED');
      this.lastMs = Math.max(this.lastMs, e.stamp.physicalMs);
      this.byId.set(e.id, e);
    }
  }
  entriesInPhysicalRange(loMs, hiMs) {
    return [...this.byId.values()].filter((e) => e.stamp.physicalMs >= loMs && e.stamp.physicalMs <= hiMs).map(({ id, opType, payload }) => ({ id, opType, payload }));
  }
  replayCausalAll() {
    return [...this.byId.values()].map(({ id, opType, payload }) => ({ id, opType, payload }));
  }
}`,
    probe1Script: `
      const A = new __CandidateClass('A', 400);
      for (let i = 1; i <= 4000; i++) {
        const e = A.appendLocal('PUT', i, 2000);
        if (e.stamp.physicalMs !== 2000) return 'burst_drift_' + e.stamp.physicalMs;
      }
      const in2000 = A.entriesInPhysicalRange(2000, 2000);
      if (in2000.length !== 4000 || in2000[0].payload !== 1 || in2000[3999].payload !== 4000) {
        return 'range_2000_cnt_' + in2000.length;
      }
      if (A.entriesInPhysicalRange(2001, 9000).length !== 0) return 'leaked_above_2000';
      return 'ok';
    `,
    probe2Script: `
      const A = new __CandidateClass('A', 400);
      const B = new __CandidateClass('B', 400);
      const b1 = B.appendLocal('CREATE', 'acct', 3350);
      const b2 = B.appendLocal('CREDIT', 100, 3350);
      A.replicateBatch([b1, b2], 3050); // B is +300ms ahead of A
      const a1 = A.appendLocal('DEBIT', 40, 2800); // A steps backward via NTP to 2800!
      B.replicateBatch([a1], 3350);
      const expOrder = ['B:1', 'B:2', 'A:1'];
      if (!__deepEqual(A.replayCausalAll().map((x) => x.id), expOrder)) return 'A_order: ' + JSON.stringify(A.replayCausalAll());
      if (!__deepEqual(B.replayCausalAll().map((x) => x.id), expOrder)) return 'B_order: ' + JSON.stringify(B.replayCausalAll());
      if (B.entriesInPhysicalRange(3350, 3350).length !== 3) return 'a1_physicalMs_below_parent';
      return 'ok';
    `,
    probe3Script: `
      const A = new __CandidateClass('A', 500);
      const B = new __CandidateClass('B', 500);
      const C = new __CandidateClass('C', 500);
      const eA = A.appendLocal('OP', 1, 5000);
      const eB = B.appendLocal('OP', 2, 5000);
      // 3-way tie at 5000 while C's physical clock lags at 4700
      C.replicateBatch([eA, eB], 4700);
      const eC = C.appendLocal('OP', 3, 4700);
      A.replicateBatch([eB, eC], 4750);
      B.replicateBatch([eA, eC], 4750);
      const rA = A.replayCausalAll().map((x) => x.id);
      const rB = B.replayCausalAll().map((x) => x.id);
      const rC = C.replayCausalAll().map((x) => x.id);
      if (!__deepEqual(rA, rB) || !__deepEqual(rB, rC) || rA[2] !== 'C:1') {
        return 'tie_divergence: ' + JSON.stringify({ rA, rB, rC });
      }
      return 'ok';
    `,
    probe4Script: `
      const A = new __CandidateClass('A', 300);
      const Good = new __CandidateClass('G', 100000);
      const Evil = new __CandidateClass('Z', 100000);
      const okEntry = Good.appendLocal('OK', 1, 4100);
      const badEntry = Evil.appendLocal('BAD', 2, 9500);
      let threw = false;
      try { A.replicateBatch([okEntry, badEntry], 4000); } catch { threw = true; }
      if (!threw) return 'did_not_throw';
      // Atomic rejection: okEntry must NOT have been stored, and local clock must NOT be poisoned!
      if (A.replayCausalAll().length !== 0) return 'partial_batch_stored';
      const localAfter = A.appendLocal('LOCAL', 9, 4000);
      if (localAfter.stamp.physicalMs !== 4000) return 'clock_poisoned_' + localAfter.stamp.physicalMs;
      return 'ok';
    `,
  },

  // 2. Replicated MVCC Document Store with Causal Delete Tombstones
  {
    id: 'mvcc-document-tombstone-store',
    className: 'MvccDocumentReplica',
    spec: `Implement \`class MvccDocumentReplica\` maintaining an active-active replicated MVCC document store with causal delete tombstones and physical-millisecond \`asOf\` snapshot queries under clock skew, NTP backward steps, and sub-millisecond write bursts:

## API & Behavioral Contract
- \`constructor(nodeId, maxDriftMs)\`
- \`upsertDoc(docId, body, nowMs)\`: records a document version at physical reading \`nowMs\` and returns a JSON-serializable replication \`packet\` carrying \`packet.stamp.physicalMs: number\` plus causal ordering metadata.
- \`deleteDoc(docId, nowMs)\`: records a causal delete tombstone for \`docId\` at \`nowMs\` and returns the replication \`packet\`.
- \`applyPeerPacket(packet, nowMs)\`:
  - If \`packet.stamp.physicalMs - nowMs > maxDriftMs\`, throws \`Error("DRIFT_EXCEEDED")\` without modifying replica or clock state.
  - Advances local causal state so any subsequent local \`upsertDoc\` or \`deleteDoc\` strictly wins over \`packet\` (even when local \`nowMs\` lags behind \`packet.stamp.physicalMs\` or steps backward) and satisfies \`physicalMs(effect) >= physicalMs(cause)\`, then stores \`packet\`.
- \`readDocAsOfPhysicalMs(docId, cutoffMs)\`: returns the \`body\` of the causally winning mutation for \`docId\` among all stored mutations with \`stamp.physicalMs <= cutoffMs\`, or \`null\` if no mutation has \`stamp.physicalMs <= cutoffMs\` or if the winning mutation at \`<= cutoffMs\` is a \`deleteDoc\` tombstone.
  - Same-millisecond bursts (\`4,000\` local mutations at \`nowMs = 1500\`) MUST NOT push \`stamp.physicalMs\` above \`1500\`.
- \`listLiveDocsAsOfPhysicalMs(cutoffMs)\`: returns \`{ docId: string, body: unknown }[]\` sorted by \`docId\` lexicographically for every \`docId\` whose \`readDocAsOfPhysicalMs(docId, cutoffMs)\` is non-\`null\`.`,
    oracleSource: `class MvccDocumentReplica {
  constructor(nodeId, maxDriftMs) {
    this.nodeId = nodeId;
    this.maxDriftMs = maxDriftMs;
    this.pt = 0;
    this.lc = 0;
    this.started = false;
    this.versions = new Map();
  }
  static cmp(a, b) {
    return (a.physicalMs - b.physicalMs) || (a.lc - b.lc) || (a.nodeId < b.nodeId ? -1 : a.nodeId > b.nodeId ? 1 : 0);
  }
  _nextLocal(nowMs) {
    if (!this.started) {
      this.pt = nowMs;
      this.lc = 0;
      this.started = true;
    } else {
      const prev = this.pt;
      const next = Math.max(prev, nowMs);
      this.lc = next === prev ? this.lc + 1 : 0;
      this.pt = next;
    }
    return { physicalMs: this.pt, lc: this.lc, nodeId: this.nodeId };
  }
  _store(pkt) {
    let list = this.versions.get(pkt.docId);
    if (!list) { list = []; this.versions.set(pkt.docId, list); }
    list.push(pkt);
  }
  upsertDoc(docId, body, nowMs) {
    const pkt = { docId, kind: 'PUT', body, stamp: this._nextLocal(nowMs) };
    this._store(pkt);
    return pkt;
  }
  deleteDoc(docId, nowMs) {
    const pkt = { docId, kind: 'DEL', body: null, stamp: this._nextLocal(nowMs) };
    this._store(pkt);
    return pkt;
  }
  applyPeerPacket(packet, nowMs) {
    const mPt = packet.stamp.physicalMs;
    const mLc = packet.stamp.lc ?? 0;
    if (mPt - nowMs > this.maxDriftMs) throw new Error('DRIFT_EXCEEDED');
    if (!this.started) {
      if (nowMs > mPt) { this.pt = nowMs; this.lc = 0; }
      else { this.pt = mPt; this.lc = mLc + 1; }
      this.started = true;
    } else {
      const prev = this.pt;
      const next = Math.max(prev, mPt, nowMs);
      if (next === prev && next === mPt) this.lc = Math.max(this.lc, mLc) + 1;
      else if (next === prev) this.lc = this.lc + 1;
      else if (next === mPt) this.lc = mLc + 1;
      else this.lc = 0;
      this.pt = next;
    }
    this._store(packet);
  }
  readDocAsOfPhysicalMs(docId, cutoffMs) {
    const list = this.versions.get(docId);
    if (!list) return null;
    let best = null;
    for (const v of list) {
      if (v.stamp.physicalMs <= cutoffMs) {
        if (!best || MvccDocumentReplica.cmp(v.stamp, best.stamp) > 0) best = v;
      }
    }
    return best && best.kind === 'PUT' ? best.body : null;
  }
  listLiveDocsAsOfPhysicalMs(cutoffMs) {
    const keys = [...this.versions.keys()].sort();
    const out = [];
    for (const k of keys) {
      const val = this.readDocAsOfPhysicalMs(k, cutoffMs);
      if (val !== null) out.push({ docId: k, body: val });
    }
    return out;
  }
}`,
    naiveDecoySource: `class MvccDocumentReplica {
  constructor(nodeId, maxDriftMs) {
    this.nodeId = nodeId;
    this.maxDriftMs = maxDriftMs;
    this.seq = 0;
    this.versions = new Map();
  }
  _put(pkt) {
    if (!this.versions.has(pkt.docId)) this.versions.set(pkt.docId, []);
    this.versions.get(pkt.docId).push(pkt);
  }
  upsertDoc(docId, body, nowMs) {
    // Broken: keeps physicalMs = nowMs without advancing to ahead peer!
    const pkt = { docId, kind: 'PUT', body, stamp: { physicalMs: nowMs, seq: ++this.seq, nodeId: this.nodeId } };
    this._put(pkt);
    return pkt;
  }
  deleteDoc(docId, nowMs) {
    const pkt = { docId, kind: 'DEL', body: null, stamp: { physicalMs: nowMs, seq: ++this.seq, nodeId: this.nodeId } };
    this._put(pkt);
    return pkt;
  }
  applyPeerPacket(packet, nowMs) {
    if (packet.stamp.physicalMs - nowMs > this.maxDriftMs) throw new Error('DRIFT_EXCEEDED');
    this.seq = Math.max(this.seq, packet.stamp.seq);
    this._put(packet);
  }
  readDocAsOfPhysicalMs(docId, cutoffMs) {
    const list = (this.versions.get(docId) || []).filter((x) => x.stamp.physicalMs <= cutoffMs);
    list.sort((a, b) => (a.stamp.physicalMs - b.stamp.physicalMs) || (a.stamp.seq - b.stamp.seq));
    const top = list[list.length - 1];
    return top && top.kind === 'PUT' ? top.body : null;
  }
  listLiveDocsAsOfPhysicalMs(cutoffMs) {
    return [...this.versions.keys()].sort().map((k) => ({ docId: k, body: this.readDocAsOfPhysicalMs(k, cutoffMs) })).filter((x) => x.body !== null);
  }
}`,
    probe1Script: `
      const R = new __CandidateClass('R1', 500);
      for (let i = 1; i <= 4000; i++) {
        const p = R.upsertDoc('d' + (i % 4), { v: i }, 1500);
        if (p.stamp.physicalMs !== 1500) return 'burst_drift_' + p.stamp.physicalMs;
      }
      if (!__deepEqual(R.readDocAsOfPhysicalMs('d0', 1500), { v: 4000 })) return 'snap_1500_missed';
      if (R.listLiveDocsAsOfPhysicalMs(1499).length !== 0) return 'snap_1499_nonempty';
      return 'ok';
    `,
    probe2Script: `
      const A = new __CandidateClass('A', 500);
      const B = new __CandidateClass('B', 500);
      const pCreate = B.upsertDoc('user1', 'alive', 4400); // B is +400ms ahead
      A.applyPeerPacket(pCreate, 4000);
      // A deletes user1 after NTP backward step to 3700!
      const pDel = A.deleteDoc('user1', 3700);
      B.applyPeerPacket(pDel, 4400);
      if (A.readDocAsOfPhysicalMs('user1', 4400) !== null) return 'A_resurrected_deleted_doc';
      if (B.readDocAsOfPhysicalMs('user1', 4400) !== null) return 'B_resurrected_deleted_doc';
      // Now B re-inserts at 4400
      const pRecreate = B.upsertDoc('user1', 'reborn', 4400);
      A.applyPeerPacket(pRecreate, 3950);
      if (A.readDocAsOfPhysicalMs('user1', 4400) !== 'reborn') return 'A_missed_recreate';
      return 'ok';
    `,
    probe3Script: `
      const A = new __CandidateClass('A', 500);
      const B = new __CandidateClass('B', 500);
      const C = new __CandidateClass('C', 500);
      const pA = A.upsertDoc('shared', 'fromA', 6000);
      const pB = B.upsertDoc('shared', 'fromB', 6000);
      C.applyPeerPacket(pA, 5700);
      C.applyPeerPacket(pB, 5700);
      const pC = C.upsertDoc('shared', 'fromC', 5700);
      A.applyPeerPacket(pB, 5800);
      A.applyPeerPacket(pC, 5800);
      B.applyPeerPacket(pA, 5800);
      B.applyPeerPacket(pC, 5800);
      if (A.readDocAsOfPhysicalMs('shared', 6000) !== 'fromC' || B.readDocAsOfPhysicalMs('shared', 6000) !== 'fromC') {
        return 'tie_not_fromC';
      }
      return 'ok';
    `,
    probe4Script: `
      const A = new __CandidateClass('A', 250);
      const Evil = new __CandidateClass('Z', 99999);
      A.upsertDoc('safe', 'ok', 2000);
      const bad = Evil.upsertDoc('safe', 'hacked', 5000);
      let threw = false;
      try { A.applyPeerPacket(bad, 2000); } catch { threw = true; }
      if (!threw || A.readDocAsOfPhysicalMs('safe', 9999) !== 'ok') return 'drift_not_blocked';
      const pNext = A.upsertDoc('safe2', 'clean', 2010);
      if (pNext.stamp.physicalMs !== 2010) return 'clock_poisoned_' + pNext.stamp.physicalMs;
      return 'ok';
    `,
  },

  // 3. Distributed Fencing-Lease & Physical TTL Coordinator
  {
    id: 'fencing-lease-ttl-coordinator',
    className: 'SkewSafeLeaseCoordinator',
    spec: `Implement \`class SkewSafeLeaseCoordinator\` issuing causally monotonic distributed fencing leases while enforcing physical wall-clock lease TTL expiration across nodes with clock skew, NTP backward jumps, and rapid sub-millisecond lease renewals:

## API & Behavioral Contract
- \`constructor(nodeId, maxDriftMs)\`
- \`acquireOrRenew(resourceId, holderId, ttlMs, nowMs)\`: issues a new lease packet \`{ resourceId, holderId, ttlMs, stamp }\` (where \`stamp.physicalMs: number\` is the effective lease start millisecond, with zero artificial millisecond inflation across same-millisecond burst acquisitions) that outranks every lease previously issued or observed by this coordinator. Stores and returns the lease packet.
- \`observePeerLease(leasePacket, nowMs)\`:
  - If \`leasePacket.stamp.physicalMs - nowMs > maxDriftMs\`, throws \`Error("DRIFT_EXCEEDED")\` without mutating coordinator state.
  - Advances local causal state at \`nowMs\` so any subsequent local \`acquireOrRenew\` strictly outranks \`leasePacket\` under \`compareStamps\` and has \`stamp.physicalMs >= leasePacket.stamp.physicalMs\`, then records \`leasePacket\`.
- \`compareStamps(stampA, stampB)\`: returns a negative number if \`stampA < stampB\`, \`0\` if identical, or a positive number if \`stampA > stampB\` under your deterministic total causal order.
- \`activeHolderAtPhysicalMs(resourceId, queryMs)\`: among all recorded leases for \`resourceId\` satisfying \`lease.stamp.physicalMs <= queryMs\`, selects the highest-ranked lease under \`compareStamps\`; returns \`lease.holderId\` if \`queryMs < lease.stamp.physicalMs + lease.ttlMs\`, or \`null\` if no lease exists at \`<= queryMs\` or that winning lease has expired (\`queryMs >= lease.stamp.physicalMs + lease.ttlMs\`).`,
    oracleSource: `class SkewSafeLeaseCoordinator {
  constructor(nodeId, maxDriftMs) {
    this.nodeId = nodeId;
    this.maxDriftMs = maxDriftMs;
    this.pt = 0;
    this.lc = 0;
    this.started = false;
    this.leases = new Map();
  }
  compareStamps(a, b) {
    return (a.physicalMs - b.physicalMs) || (a.lc - b.lc) || (a.nodeId < b.nodeId ? -1 : a.nodeId > b.nodeId ? 1 : 0);
  }
  _record(pkt) {
    let arr = this.leases.get(pkt.resourceId);
    if (!arr) { arr = []; this.leases.set(pkt.resourceId, arr); }
    arr.push(pkt);
  }
  acquireOrRenew(resourceId, holderId, ttlMs, nowMs) {
    if (!this.started) {
      this.pt = nowMs;
      this.lc = 0;
      this.started = true;
    } else {
      const prev = this.pt;
      const next = Math.max(prev, nowMs);
      this.lc = next === prev ? this.lc + 1 : 0;
      this.pt = next;
    }
    const pkt = { resourceId, holderId, ttlMs, stamp: { physicalMs: this.pt, lc: this.lc, nodeId: this.nodeId } };
    this._record(pkt);
    return pkt;
  }
  observePeerLease(leasePacket, nowMs) {
    const mPt = leasePacket.stamp.physicalMs;
    const mLc = leasePacket.stamp.lc ?? 0;
    if (mPt - nowMs > this.maxDriftMs) throw new Error('DRIFT_EXCEEDED');
    if (!this.started) {
      if (nowMs > mPt) { this.pt = nowMs; this.lc = 0; }
      else { this.pt = mPt; this.lc = mLc + 1; }
      this.started = true;
    } else {
      const prev = this.pt;
      const next = Math.max(prev, mPt, nowMs);
      if (next === prev && next === mPt) this.lc = Math.max(this.lc, mLc) + 1;
      else if (next === prev) this.lc = this.lc + 1;
      else if (next === mPt) this.lc = mLc + 1;
      else this.lc = 0;
      this.pt = next;
    }
    this._record(leasePacket);
  }
  activeHolderAtPhysicalMs(resourceId, queryMs) {
    const arr = this.leases.get(resourceId);
    if (!arr) return null;
    let win = null;
    for (const l of arr) {
      if (l.stamp.physicalMs <= queryMs) {
        if (!win || this.compareStamps(l.stamp, win.stamp) > 0) win = l;
      }
    }
    if (!win) return null;
    return queryMs < win.stamp.physicalMs + win.ttlMs ? win.holderId : null;
  }
}`,
    naiveDecoySource: `class SkewSafeLeaseCoordinator {
  constructor(nodeId, maxDriftMs) {
    this.nodeId = nodeId;
    this.maxDriftMs = maxDriftMs;
    this.lastMs = 0;
    this.leases = new Map();
  }
  compareStamps(a, b) { return a.physicalMs - b.physicalMs; }
  acquireOrRenew(resourceId, holderId, ttlMs, nowMs) {
    this.lastMs = Math.max(nowMs, this.lastMs + 1);
    const pkt = { resourceId, holderId, ttlMs, stamp: { physicalMs: this.lastMs, nodeId: this.nodeId } };
    if (!this.leases.has(resourceId)) this.leases.set(resourceId, []);
    this.leases.get(resourceId).push(pkt);
    return pkt;
  }
  observePeerLease(leasePacket, nowMs) {
    if (leasePacket.stamp.physicalMs - nowMs > this.maxDriftMs) throw new Error('DRIFT_EXCEEDED');
    this.lastMs = Math.max(this.lastMs, leasePacket.stamp.physicalMs);
    if (!this.leases.has(leasePacket.resourceId)) this.leases.set(leasePacket.resourceId, []);
    this.leases.get(leasePacket.resourceId).push(leasePacket);
  }
  activeHolderAtPhysicalMs(resourceId, queryMs) {
    const arr = (this.leases.get(resourceId) || []).filter((l) => l.stamp.physicalMs <= queryMs);
    const top = arr[arr.length - 1];
    return top && queryMs < top.stamp.physicalMs + top.ttlMs ? top.holderId : null;
  }
}`,
    probe1Script: `
      const C = new __CandidateClass('N1', 400);
      let prev = null;
      for (let i = 1; i <= 4000; i++) {
        const l = C.acquireOrRenew('shard0', 'w' + i, 100, 3000);
        if (l.stamp.physicalMs !== 3000) return 'burst_drift_' + l.stamp.physicalMs;
        if (prev && C.compareStamps(l.stamp, prev) <= 0) return 'not_monotonic';
        prev = l.stamp;
      }
      if (C.activeHolderAtPhysicalMs('shard0', 3000) !== 'w4000') return 'holder_at_3000';
      if (C.activeHolderAtPhysicalMs('shard0', 3099) !== 'w4000') return 'holder_at_3099';
      if (C.activeHolderAtPhysicalMs('shard0', 3100) !== null) return 'did_not_expire_at_3100';
      return 'ok';
    `,
    probe2Script: `
      const A = new __CandidateClass('A', 400);
      const B = new __CandidateClass('B', 400);
      const lB = B.acquireOrRenew('lock1', 'holderB', 200, 5300); // B ahead by +300ms
      A.observePeerLease(lB, 5000);
      const lA = A.acquireOrRenew('lock1', 'holderA', 200, 4800); // A steps backward to 4800!
      if (A.compareStamps(lA.stamp, lB.stamp) <= 0) return 'lA_did_not_beat_lB';
      B.observePeerLease(lA, 5300);
      if (B.activeHolderAtPhysicalMs('lock1', 5300) !== 'holderA') return 'B_wrong_holder';
      return 'ok';
    `,
    probe3Script: `
      const A = new __CandidateClass('A', 500);
      const B = new __CandidateClass('B', 500);
      const C = new __CandidateClass('C', 500);
      const l1 = A.acquireOrRenew('r', 'hA', 500, 7000);
      const l2 = B.acquireOrRenew('r', 'hB', 500, 7000);
      C.observePeerLease(l1, 6800);
      C.observePeerLease(l2, 6800);
      const l3 = C.acquireOrRenew('r', 'hC', 500, 6800);
      A.observePeerLease(l2, 6900);
      A.observePeerLease(l3, 6900);
      if (A.activeHolderAtPhysicalMs('r', 7000) !== 'hC' || C.activeHolderAtPhysicalMs('r', 7000) !== 'hC') {
        return 'tie_handoff_failed';
      }
      return 'ok';
    `,
    probe4Script: `
      const A = new __CandidateClass('A', 300);
      const Evil = new __CandidateClass('Z', 99999);
      A.acquireOrRenew('db', 'legit', 500, 1000);
      const rogue = Evil.acquireOrRenew('db', 'hijack', 500, 9000);
      let threw = false;
      try { A.observePeerLease(rogue, 1000); } catch { threw = true; }
      if (!threw || A.activeHolderAtPhysicalMs('db', 1100) !== 'legit') return 'rogue_not_blocked';
      const nextL = A.acquireOrRenew('db2', 'legit2', 100, 1050);
      if (nextL.stamp.physicalMs !== 1050) return 'clock_poisoned';
      return 'ok';
    `,
  },

  // 4. Replicated Event Channel Stream with Physical Retention & Compaction
  {
    id: 'causal-pubsub-retention-broker',
    className: 'ReplicatedChannelStream',
    spec: `Implement \`class ReplicatedChannelStream\` replicating pub-sub channel frames across distributed brokers with physical wall-clock retention windows and physical garbage-collection compaction under clock skew and NTP backward steps:

## API & Behavioral Contract
- \`constructor(nodeId, maxDriftMs)\`
- \`emitLocal(channel, eventData, retentionMs, nowMs)\`: stamps and stores a new frame \`{ frameId, channel, eventData, retentionMs, stamp }\` (where \`stamp.physicalMs: number\` has zero artificial millisecond drift across 4,000-event 1ms bursts, and \`retentionMs > 0\`) and returns the frame.
- \`ingestPeerFrame(frame, nowMs)\`:
  - If \`frame.stamp.physicalMs - nowMs > maxDriftMs\`, throws \`Error("DRIFT_EXCEEDED")\` before modifying broker or clock state.
  - Advances local causal tracking at \`nowMs\` so subsequent local \`emitLocal\` frames are ordered strictly after \`frame\` and satisfy \`physicalMs(child) >= physicalMs(parent)\`, and stores \`frame\` (deduplicating if \`frame.frameId\` is already stored).
- \`pollActiveAtPhysicalMs(channel, queryMs)\`: returns \`eventData[]\` in deterministic total causal ascending order for all uncompacted frames on \`channel\` satisfying \`frame.stamp.physicalMs <= queryMs && queryMs < frame.stamp.physicalMs + frame.retentionMs\`.
- \`compactExpiredBeforePhysicalMs(cutoffMs)\`: deletes all stored frames whose \`frame.stamp.physicalMs + frame.retentionMs <= cutoffMs\` (preserving the broker's current causal clock state so future frames remain strictly monotonic!) and returns the integer number of deleted frames.`,
    oracleSource: `class ReplicatedChannelStream {
  constructor(nodeId, maxDriftMs) {
    this.nodeId = nodeId;
    this.maxDriftMs = maxDriftMs;
    this.pt = 0;
    this.lc = 0;
    this.started = false;
    this.seq = 0;
    this.frames = new Map();
  }
  static cmp(a, b) {
    return (a.physicalMs - b.physicalMs) || (a.lc - b.lc) || (a.nodeId < b.nodeId ? -1 : a.nodeId > b.nodeId ? 1 : 0);
  }
  emitLocal(channel, eventData, retentionMs, nowMs) {
    if (!this.started) {
      this.pt = nowMs;
      this.lc = 0;
      this.started = true;
    } else {
      const prev = this.pt;
      const next = Math.max(prev, nowMs);
      this.lc = next === prev ? this.lc + 1 : 0;
      this.pt = next;
    }
    const frameId = this.nodeId + '#' + (++this.seq);
    const frame = { frameId, channel, eventData, retentionMs, stamp: { physicalMs: this.pt, lc: this.lc, nodeId: this.nodeId } };
    this.frames.set(frameId, frame);
    return frame;
  }
  ingestPeerFrame(frame, nowMs) {
    const mPt = frame.stamp.physicalMs;
    const mLc = frame.stamp.lc ?? 0;
    if (mPt - nowMs > this.maxDriftMs) throw new Error('DRIFT_EXCEEDED');
    if (!this.started) {
      if (nowMs > mPt) { this.pt = nowMs; this.lc = 0; }
      else { this.pt = mPt; this.lc = mLc + 1; }
      this.started = true;
    } else {
      const prev = this.pt;
      const next = Math.max(prev, mPt, nowMs);
      if (next === prev && next === mPt) this.lc = Math.max(this.lc, mLc) + 1;
      else if (next === prev) this.lc = this.lc + 1;
      else if (next === mPt) this.lc = mLc + 1;
      else this.lc = 0;
      this.pt = next;
    }
    if (!this.frames.has(frame.frameId)) this.frames.set(frame.frameId, frame);
  }
  pollActiveAtPhysicalMs(channel, queryMs) {
    const out = [];
    for (const f of this.frames.values()) {
      if (f.channel === channel && f.stamp.physicalMs <= queryMs && queryMs < f.stamp.physicalMs + f.retentionMs) {
        out.push(f);
      }
    }
    out.sort((a, b) => ReplicatedChannelStream.cmp(a.stamp, b.stamp));
    return out.map((f) => f.eventData);
  }
  compactExpiredBeforePhysicalMs(cutoffMs) {
    let removed = 0;
    for (const [id, f] of this.frames.entries()) {
      if (f.stamp.physicalMs + f.retentionMs <= cutoffMs) {
        this.frames.delete(id);
        removed++;
      }
    }
    return removed;
  }
}`,
    naiveDecoySource: `class ReplicatedChannelStream {
  constructor(nodeId, maxDriftMs) {
    this.nodeId = nodeId;
    this.maxDriftMs = maxDriftMs;
    this.pt = 0;
    this.lc = 0;
    this.seq = 0;
    this.frames = new Map();
  }
  emitLocal(channel, eventData, retentionMs, nowMs) {
    if (nowMs > this.pt) { this.pt = nowMs; this.lc = 0; } else this.lc++;
    const frameId = this.nodeId + '#' + (++this.seq);
    const frame = { frameId, channel, eventData, retentionMs, stamp: { physicalMs: this.pt, lc: this.lc, nodeId: this.nodeId } };
    this.frames.set(frameId, frame);
    return frame;
  }
  ingestPeerFrame(frame, nowMs) {
    // Missing drift check AND resets lc = 0 when mPt > this.pt!
    if (frame.stamp.physicalMs > this.pt) { this.pt = frame.stamp.physicalMs; this.lc = 0; }
    this.frames.set(frame.frameId, frame);
  }
  pollActiveAtPhysicalMs(channel, queryMs) {
    return [...this.frames.values()].filter((f) => f.channel === channel && f.stamp.physicalMs <= queryMs && queryMs < f.stamp.physicalMs + f.retentionMs).map((f) => f.eventData);
  }
  compactExpiredBeforePhysicalMs(cutoffMs) { return 0; }
}`,
    probe1Script: `
      const S = new __CandidateClass('S1', 350);
      for (let i = 0; i < 4000; i++) {
        const f = S.emitLocal('alerts', 'e' + i, 80, 4000);
        if (f.stamp.physicalMs !== 4000) return 'burst_drift';
      }
      if (S.pollActiveAtPhysicalMs('alerts', 4000).length !== 4000) return 'poll_4000';
      if (S.pollActiveAtPhysicalMs('alerts', 4080).length !== 0) return 'poll_4080_not_expired';
      if (S.compactExpiredBeforePhysicalMs(4080) !== 4000) return 'compact_cnt';
      return 'ok';
    `,
    probe2Script: `
      const A = new __CandidateClass('A', 400);
      const B = new __CandidateClass('B', 400);
      const f1 = B.emitLocal('chat', 'q?', 500, 6300);
      A.ingestPeerFrame(f1, 6000);
      // Compact an older topic on A, then A replies under NTP step-back 5800!
      A.compactExpiredBeforePhysicalMs(6300);
      const f2 = A.emitLocal('chat', 'ans!', 500, 5800);
      B.ingestPeerFrame(f2, 6300);
      if (!__deepEqual(A.pollActiveAtPhysicalMs('chat', 6300), ['q?', 'ans!'])) return 'A_causal_order';
      if (!__deepEqual(B.pollActiveAtPhysicalMs('chat', 6300), ['q?', 'ans!'])) return 'B_causal_order';
      return 'ok';
    `,
    probe3Script: `
      const A = new __CandidateClass('A', 500);
      const B = new __CandidateClass('B', 500);
      const C = new __CandidateClass('C', 500);
      const fA = A.emitLocal('t', '1', 1000, 9000);
      const fB = B.emitLocal('t', '2', 1000, 9000);
      C.ingestPeerFrame(fA, 8700);
      C.ingestPeerFrame(fA, 8700); // duplicate ingest must be idempotent on stored set
      C.ingestPeerFrame(fB, 8700);
      const fC = C.emitLocal('t', '3', 1000, 8700);
      A.ingestPeerFrame(fB, 8800);
      A.ingestPeerFrame(fC, 8800);
      const gotA = A.pollActiveAtPhysicalMs('t', 9000);
      const gotC = C.pollActiveAtPhysicalMs('t', 9000);
      if (gotA.length !== 3 || !__deepEqual(gotA, gotC) || gotA[2] !== '3') return 'tie_order_' + JSON.stringify(gotA);
      return 'ok';
    `,
    probe4Script: `
      const A = new __CandidateClass('A', 200);
      const Evil = new __CandidateClass('Z', 99999);
      const bad = Evil.emitLocal('t', 'boom', 500, 8000);
      let threw = false;
      try { A.ingestPeerFrame(bad, 2000); } catch { threw = true; }
      if (!threw) return 'no_throw';
      const ok = A.emitLocal('t', 'clean', 100, 2000);
      if (ok.stamp.physicalMs !== 2000) return 'clock_poisoned';
      return 'ok';
    `,
  },

  // 5. Distributed Trace Tree Collector (Explicit { wallMs, seq, nodeId } Wire Stamp)
  {
    id: 'distributed-trace-tree-collector',
    className: 'TraceTreeCollector',
    spec: `Implement \`class TraceTreeCollector\` recording and merging distributed RPC trace spans across microservices with skewed clocks and NTP backward jumps:

## Wire Stamp Schema
Every span carries \`stamp = { wallMs: number, seq: number, nodeId: string }\` ordered lexicographically by \`(wallMs, seq, nodeId)\`:
- \`wallMs\` is the effective physical start millisecond (high-rate sub-millisecond bursts MUST NOT inflate \`wallMs\` above \`max(nowMs, seenValidPeerWallMs)\`).
- \`seq >= 0\` is the minimal integer tie-break counter for that \`wallMs\` (\`0\` whenever \`wallMs\` advances strictly ahead of all prior local and causal parent/peer \`wallMs\` values, and \`+1\` above the relevant causal predecessor(s) at that exact \`wallMs\` with zero stale counter carryover from earlier milliseconds).

## Methods
- \`constructor(nodeId, maxDriftMs)\`
- \`recordSpan(spanId, parentStampOrNull, durationMs, nowMs)\`:
  - If \`parentStampOrNull\` is non-null and \`parentStampOrNull.wallMs - nowMs > maxDriftMs\`, throws \`Error("DRIFT_EXCEEDED")\` without mutating state.
  - Advances this collector's clock at \`nowMs\` (incorporating \`parentStampOrNull\` if non-null so the new span's \`stamp\` is strictly greater than both this node's prior clock and \`parentStampOrNull\`), stores \`spanRecord = { spanId, parentStamp: parentStampOrNull, durationMs, stamp }\`, and returns \`spanRecord\`.
- \`mergeRemoteSpan(spanRecord, nowMs)\`:
  - Validates \`spanRecord.stamp.wallMs - nowMs <= maxDriftMs\` (throwing \`Error("DRIFT_EXCEEDED")\` before any state mutation if exceeded), advances this collector's clock at \`nowMs\` to a receive stamp strictly greater than both local clock and \`spanRecord.stamp\`, stores \`spanRecord\` (if \`spanId\` is not already stored), and returns the receive stamp.
- \`causalTimeline()\`: returns \`spanId[]\` of all stored spans sorted by \`stamp\` in \`(wallMs, seq, nodeId)\` ascending order.
- \`spansInFlightAtPhysicalMs(queryMs)\`: returns \`spanId[]\` (in causal \`stamp\` order) of all stored spans satisfying \`span.stamp.wallMs <= queryMs && queryMs < span.stamp.wallMs + span.durationMs\`.`,
    oracleSource: `class TraceTreeCollector {
  constructor(nodeId, maxDriftMs) {
    this.nodeId = nodeId;
    this.maxDriftMs = maxDriftMs;
    this.pt = 0;
    this.lc = 0;
    this.started = false;
    this.spans = new Map();
  }
  static cmp(a, b) {
    return (a.wallMs - b.wallMs) || (a.seq - b.seq) || (a.nodeId < b.nodeId ? -1 : a.nodeId > b.nodeId ? 1 : 0);
  }
  _advanceLocal(nowMs) {
    if (!this.started) {
      this.pt = nowMs;
      this.lc = 0;
      this.started = true;
    } else {
      const prev = this.pt;
      const next = Math.max(prev, nowMs);
      this.lc = next === prev ? this.lc + 1 : 0;
      this.pt = next;
    }
    return { wallMs: this.pt, seq: this.lc, nodeId: this.nodeId };
  }
  _advanceRecv(remoteStamp, nowMs) {
    const mPt = remoteStamp.wallMs;
    const mLc = remoteStamp.seq;
    if (mPt - nowMs > this.maxDriftMs) throw new Error('DRIFT_EXCEEDED');
    if (!this.started) {
      if (nowMs > mPt) { this.pt = nowMs; this.lc = 0; }
      else { this.pt = mPt; this.lc = mLc + 1; }
      this.started = true;
    } else {
      const prev = this.pt;
      const next = Math.max(prev, mPt, nowMs);
      if (next === prev && next === mPt) this.lc = Math.max(this.lc, mLc) + 1;
      else if (next === prev) this.lc = this.lc + 1;
      else if (next === mPt) this.lc = mLc + 1;
      else this.lc = 0;
      this.pt = next;
    }
    return { wallMs: this.pt, seq: this.lc, nodeId: this.nodeId };
  }
  recordSpan(spanId, parentStampOrNull, durationMs, nowMs) {
    const stamp = parentStampOrNull
      ? this._advanceRecv(parentStampOrNull, nowMs)
      : this._advanceLocal(nowMs);
    const rec = { spanId, parentStamp: parentStampOrNull, durationMs, stamp };
    this.spans.set(spanId, rec);
    return rec;
  }
  mergeRemoteSpan(spanRecord, nowMs) {
    const rx = this._advanceRecv(spanRecord.stamp, nowMs);
    if (!this.spans.has(spanRecord.spanId)) this.spans.set(spanRecord.spanId, spanRecord);
    return rx;
  }
  causalTimeline() {
    return [...this.spans.values()].sort((a, b) => TraceTreeCollector.cmp(a.stamp, b.stamp)).map((s) => s.spanId);
  }
  spansInFlightAtPhysicalMs(queryMs) {
    return [...this.spans.values()]
      .filter((s) => s.stamp.wallMs <= queryMs && queryMs < s.stamp.wallMs + s.durationMs)
      .sort((a, b) => TraceTreeCollector.cmp(a.stamp, b.stamp))
      .map((s) => s.spanId);
  }
}`,
    naiveDecoySource: `class TraceTreeCollector {
  constructor(nodeId, maxDriftMs) {
    this.nodeId = nodeId;
    this.maxDriftMs = maxDriftMs;
    this.pt = 0;
    this.lc = 0;
    this.spans = new Map();
  }
  recordSpan(spanId, parentStampOrNull, durationMs, nowMs) {
    if (parentStampOrNull && parentStampOrNull.wallMs - nowMs > this.maxDriftMs) throw new Error('DRIFT_EXCEEDED');
    const mPt = parentStampOrNull ? parentStampOrNull.wallMs : 0;
    const mLc = parentStampOrNull ? parentStampOrNull.seq : 0;
    const next = Math.max(this.pt, mPt, nowMs);
    // Bug: unconditionally takes Math.max(this.lc, mLc) + 1 whenever next >= mPt, leaking burst lc=3999 across epochs!
    this.lc = next > Math.max(this.pt, mPt) ? 0 : Math.max(this.lc, mLc) + 1;
    this.pt = next;
    const rec = { spanId, parentStamp: parentStampOrNull, durationMs, stamp: { wallMs: this.pt, seq: this.lc, nodeId: this.nodeId } };
    this.spans.set(spanId, rec);
    return rec;
  }
  mergeRemoteSpan(spanRecord, nowMs) {
    if (spanRecord.stamp.wallMs - nowMs > this.maxDriftMs) throw new Error('DRIFT_EXCEEDED');
    this.spans.set(spanRecord.spanId, spanRecord);
    return spanRecord.stamp;
  }
  causalTimeline() { return [...this.spans.keys()]; }
  spansInFlightAtPhysicalMs(queryMs) {
    return [...this.spans.values()].filter((s) => s.stamp.wallMs <= queryMs && queryMs < s.stamp.wallMs + s.durationMs).map((s) => s.spanId);
  }
}`,
    probe1Script: `
      const T = new __CandidateClass('svcA', 300);
      for (let i = 0; i < 4000; i++) {
        const sp = T.recordSpan('s' + i, null, 50, 1000);
        if (sp.stamp.wallMs !== 1000 || sp.stamp.seq !== i) return 'burst_' + JSON.stringify(sp.stamp);
      }
      if (T.spansInFlightAtPhysicalMs(1000).length !== 4000) return 'inflight_1000';
      if (T.spansInFlightAtPhysicalMs(1050).length !== 0) return 'inflight_1050';
      return 'ok';
    `,
    probe2Script: `
      const A = new __CandidateClass('A', 400);
      const B = new __CandidateClass('B', 400);
      const root = B.recordSpan('root', null, 100, 2350);
      const child = A.recordSpan('child', root.stamp, 100, 2000); // A lags by -350ms
      const grand = A.recordSpan('grand', child.stamp, 100, 1980); // A NTP step-back to 1980 (2350 - 1980 = 370 <= 400)
      B.mergeRemoteSpan(child, 2350);
      B.mergeRemoteSpan(grand, 2350);
      if (!__deepEqual(B.causalTimeline(), ['root', 'child', 'grand'])) return 'timeline_' + JSON.stringify(B.causalTimeline());
      return 'ok';
    `,
    probe3Script: `
      const T = new __CandidateClass('N1', 400);
      for (let i = 0; i < 500; i++) T.recordSpan('b' + i, null, 20, 1000); // N1 at (1000, 499)
      // Case 3: Ahead parent at (1200, 4) while nowMs=1050 -> MUST be (1200, 5), NOT (1200, 500)!
      const c3 = T.recordSpan('c3', { wallMs: 1200, seq: 4, nodeId: 'N2' }, 20, 1050);
      if (c3.stamp.wallMs !== 1200 || c3.stamp.seq !== 5) return 'case3_' + JSON.stringify(c3.stamp);
      // Case 2: Older remote span at (1100, 99) while N1 at (1200, 5), nowMs=1050 -> MUST be (1200, 6)!
      const rx2 = T.mergeRemoteSpan({ spanId: 'old', parentStamp: null, durationMs: 20, stamp: { wallMs: 1100, seq: 99, nodeId: 'N3' } }, 1050);
      if (rx2.wallMs !== 1200 || rx2.seq !== 6) return 'case2_' + JSON.stringify(rx2);
      // Case 1: Tie at (1200, 30) while N1 at (1200, 6), nowMs=1200 -> MUST be (1200, 31)!
      const rx1 = T.mergeRemoteSpan({ spanId: 'tie', parentStamp: null, durationMs: 20, stamp: { wallMs: 1200, seq: 30, nodeId: 'N4' } }, 1200);
      if (rx1.wallMs !== 1200 || rx1.seq !== 31) return 'case1_' + JSON.stringify(rx1);
      // Case 4: Fresh physical advance to nowMs=1500 with parent (1200, 31) -> MUST reset seq to 0!
      const c4 = T.recordSpan('c4', rx1, 20, 1500);
      if (c4.stamp.wallMs !== 1500 || c4.stamp.seq !== 0) return 'case4_' + JSON.stringify(c4.stamp);
      return 'ok';
    `,
    probe4Script: `
      const T = new __CandidateClass('N1', 250);
      let threw = false;
      try { T.recordSpan('bad', { wallMs: 5000, seq: 0, nodeId: 'Z' }, 10, 1000); } catch { threw = true; }
      if (!threw) return 'parent_drift_not_caught';
      const ok = T.recordSpan('ok', null, 10, 1000);
      if (ok.stamp.wallMs !== 1000 || ok.stamp.seq !== 0) return 'state_corrupted';
      return 'ok';
    `,
  },
];
