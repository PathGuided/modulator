// Prospective Tasks 6..10 for Study AV-2 (mvcc-snapshot-visibility-vacuum).
import { buildMvccTaskVariants } from './mvcc-shared.mjs';

const RAW_MVCC_PART2 = [
  {
    id: 'mvcc-job-queue-priority-table',
    className: 'MvccJobPriorityTable',
    spec: `Implement an in-memory MVCC job-queue metadata table class \`MvccJobPriorityTable\` mapping \`jobId: number -> { priority: number, state: string }\` with Snapshot Isolation (Repeatable Read), eager First-Committer-Wins write-conflict rejection, Halloween-safe priority escalation, dashboard snapshots, and horizon-safe \`VACUUM\`.

### Exported API & Exact Types
- \`constructor()\`
- \`beginTx(): number\` — starts a Repeatable-Read transaction and returns positive integer \`txId\`.
- \`commitTx(txId: number): boolean\` — commits running \`txId\` (\`true\` if running, else \`false\`).
- \`rollbackTx(txId: number): void\` — aborts running \`txId\`.
- \`getJob(txId: number, jobId: number): { priority: number, state: string } | null\` — returns a copy of visible \`jobId\` in \`txId\`'s snapshot, or \`null\`.
- \`upsertJob(txId: number, jobId: number, priority: number, state: string): boolean\` — inserts or updates \`jobId\`; returns \`false\` without mutating under eager First-Committer-Wins if another running transaction holds an uncommitted write/delete on \`jobId\` OR another transaction committed a write/delete on \`jobId\` not visible in \`txId\`'s snapshot (aborted writers do not block).
- \`removeJob(txId: number, jobId: number): boolean\` — deletes visible \`jobId\` if non-conflicting (\`true\`), else \`false\`.
- \`escalatePendingBelow(txId: number, maxPriority: number, step: number): number\` — single-statement bulk update adding \`step\` to \`priority\` for every non-conflicting job visible at the **start** of the statement with \`job.state === 'pending' && job.priority <= maxPriority\` (must NOT double-escalate jobs whose updated priority still satisfies \`<= maxPriority\`), returning count updated.
- \`listByState(txId: number, state: string): Array<{ jobId: number, priority: number }>\` — returns visible jobs in \`state\` sorted by \`jobId\` ascending.
- \`openDashboardSnapshot(): number\` / \`listByStateAtSnapshot(snapId: number, state: string): Array<{ jobId: number, priority: number }>\` / \`closeDashboardSnapshot(snapId: number): void\` — manages immutable read snapshots.
- \`vacuumDead(): number\` — reclaims aborted versions and superseded/deleted versions committed before every running transaction's snapshot and every open dashboard snapshot, returning count reclaimed.
- \`storedVersions(): number\` — total physical version tuples currently stored.`,
    bodySource: `
class MvccJobPriorityTable {
  constructor() {
    this._k = __createMvccKernel();
  }
  beginTx() { return this._k.begin(); }
  commitTx(txId) { return this._k.commit(txId); }
  rollbackTx(txId) { this._k.abort(txId); }
  openDashboardSnapshot() { return this._k.openSnapshot(); }
  closeDashboardSnapshot(snapId) { this._k.closeSnapshot(snapId); }
  getJob(txId, jobId) {
    const v = this._k.readKeyTx(txId, jobId);
    return v ? { priority: v.priority, state: v.state } : null;
  }
  upsertJob(txId, jobId, priority, state) {
    return this._k.putKey(txId, jobId, { priority, state });
  }
  removeJob(txId, jobId) {
    return this._k.deleteKey(txId, jobId);
  }
  escalatePendingBelow(txId, maxPriority, step) {
    return this._k.bulkTransformInPlace(
      txId,
      (_id, v) => v.state === 'pending' && v.priority <= maxPriority,
      (_id, v) => ({ priority: v.priority + step, state: v.state }),
    );
  }
  listByState(txId, state) {
    const out = [];
    this._k.scanVisibleTx(txId, (jobId, v) => {
      if (v.state === state) out.push({ jobId, priority: v.priority });
    });
    out.sort((a, b) => a.jobId - b.jobId);
    return out;
  }
  listByStateAtSnapshot(snapId, state) {
    const out = [];
    this._k.scanVisibleSnap(snapId, (jobId, v) => {
      if (v.state === state) out.push({ jobId, priority: v.priority });
    });
    out.sort((a, b) => a.jobId - b.jobId);
    return out;
  }
  vacuumDead() { return this._k.vacuum(); }
  storedVersions() { return this._k.countVersions(); }
}
`,
    probes: {
      snapshotVis: `function pVis(Cls) {
        const q = new Cls();
        const t1 = q.beginTx(); q.upsertJob(t1, 1, 5, 'pending');
        const t2 = q.beginTx(); q.upsertJob(t2, 2, 8, 'pending'); q.commitTx(t2);
        const tR = q.beginTx();
        q.commitTx(t1);
        if (!__sameRows(q.listByState(tR, 'pending'), [{ jobId: 2, priority: 8 }])) throw new Error('vis');
        q.commitTx(tR);
        return true;
      }`,
      writeConflict: `function pWc(Cls) {
        const q = new Cls();
        const t0 = q.beginTx(); q.upsertJob(t0, 7, 1, 'pending'); q.commitTx(t0);
        const w1 = q.beginTx();
        const w2 = q.beginTx();
        if (!q.upsertJob(w1, 7, 1, 'running')) throw new Error('w1 claim');
        if (q.upsertJob(w2, 7, 1, 'running') !== false) throw new Error('double claim allowed');
        q.commitTx(w1);
        if (q.removeJob(w2, 7) !== false) throw new Error('post-snap claim conflict');
        q.rollbackTx(w2);
        return true;
      }`,
      halloween: `function pHal(Cls) {
        const q = new Cls();
        const t = q.beginTx();
        q.upsertJob(t, 1, 2, 'pending');
        q.upsertJob(t, 2, 9, 'pending');
        q.upsertJob(t, 3, 2, 'running');
        const n = q.escalatePendingBelow(t, 10, 4); // 2->6 (<=10!), 9->13
        const rows = q.listByState(t, 'pending');
        q.commitTx(t);
        if (n !== 2 || !__sameRows(rows, [{ jobId: 1, priority: 6 }, { jobId: 2, priority: 13 }])) throw new Error('hal');
        return true;
      }`,
      vacuumHorizon: `function pVac(Cls) {
        const q = new Cls();
        const t1 = q.beginTx(); q.upsertJob(t1, 1, 10, 'pending'); q.commitTx(t1);
        const dash = q.openDashboardSnapshot();
        const t2 = q.beginTx(); q.upsertJob(t2, 1, 10, 'done'); q.commitTx(t2);
        q.vacuumDead();
        if (!__sameRows(q.listByStateAtSnapshot(dash, 'pending'), [{ jobId: 1, priority: 10 }])) throw new Error('dash');
        q.closeDashboardSnapshot(dash);
        q.vacuumDead();
        if (q.storedVersions() !== 1) throw new Error('vac');
        return true;
      }`,
    },
  },
  {
    id: 'mvcc-subscription-plan-ledger',
    className: 'MvccSubscriptionStore',
    spec: `Implement an in-memory MVCC subscription billing ledger class \`MvccSubscriptionStore\` mapping \`subId: string -> { plan: string, cents: number }\` with Snapshot Isolation (Repeatable Read), eager First-Committer-Wins write-conflict rejection, Halloween-safe band repricing, MRR reporting snapshots, and horizon-safe \`VACUUM\`.

### Exported API & Exact Types
- \`constructor()\`
- \`begin(): number\` — starts a Repeatable-Read transaction and returns positive integer \`txId\`.
- \`commit(txId: number): boolean\` — commits running \`txId\` (\`true\` if running, else \`false\`).
- \`abort(txId: number): void\` — aborts running \`txId\`.
- \`getSub(txId: number, subId: string): { plan: string, cents: number } | null\` — returns a copy of visible \`subId\` in \`txId\`'s snapshot, or \`null\`.
- \`upsertSub(txId: number, subId: string, plan: string, cents: number): boolean\` — inserts or updates \`subId\`; returns \`false\` without mutating under eager First-Committer-Wins if another running transaction holds an uncommitted write/delete on \`subId\` OR another transaction committed a write/delete on \`subId\` not visible in \`txId\`'s snapshot (aborted writers/cancellations do not block).
- \`cancelSub(txId: number, subId: string): boolean\` — deletes visible \`subId\` if non-conflicting (\`true\`), else \`false\`.
- \`repricePlanBand(txId: number, plan: string, minCents: number, maxCents: number, addCents: number): number\` — single-statement bulk update adding \`addCents\` to \`cents\` for every non-conflicting subscription visible at the **start** of the statement with \`sub.plan === plan && minCents <= sub.cents && sub.cents <= maxCents\` (must NOT double-reprice subscriptions whose updated price still lands in \`[minCents, maxCents]\`), returning count repriced.
- \`openBillingSnapshot(): number\` / \`totalMrrAtSnapshot(snapId: number): number\` / \`closeBillingSnapshot(snapId: number): void\` — pins/queries/unpins an immutable reporting snapshot (\`totalMrrAtSnapshot\` returns the sum of \`cents\` across all visible active subscriptions in \`snapId\`, or \`0\` if empty/unknown).
- \`vacuum(): number\` — reclaims aborted versions and superseded/cancelled versions committed before every running transaction's snapshot and every open billing snapshot, returning count reclaimed.
- \`totalStoredVersions(): number\` — total physical version tuples currently stored.`,
    bodySource: `
class MvccSubscriptionStore {
  constructor() {
    this._k = __createMvccKernel();
  }
  begin() { return this._k.begin(); }
  commit(txId) { return this._k.commit(txId); }
  abort(txId) { this._k.abort(txId); }
  openBillingSnapshot() { return this._k.openSnapshot(); }
  closeBillingSnapshot(snapId) { this._k.closeSnapshot(snapId); }
  getSub(txId, subId) {
    const v = this._k.readKeyTx(txId, subId);
    return v ? { plan: v.plan, cents: v.cents } : null;
  }
  upsertSub(txId, subId, plan, cents) {
    return this._k.putKey(txId, subId, { plan, cents });
  }
  cancelSub(txId, subId) {
    return this._k.deleteKey(txId, subId);
  }
  repricePlanBand(txId, plan, minCents, maxCents, addCents) {
    return this._k.bulkTransformInPlace(
      txId,
      (_id, v) => v.plan === plan && v.cents >= minCents && v.cents <= maxCents,
      (_id, v) => ({ plan: v.plan, cents: v.cents + addCents }),
    );
  }
  totalMrrAtSnapshot(snapId) {
    let sum = 0;
    this._k.scanVisibleSnap(snapId, (_id, v) => {
      sum += v.cents;
    });
    return sum;
  }
  vacuum() { return this._k.vacuum(); }
  totalStoredVersions() { return this._k.countVersions(); }
}
`,
    probes: {
      snapshotVis: `function pVis(Cls) {
        const s = new Cls();
        const t1 = s.begin(); s.upsertSub(t1, 'c1', 'team', 5000);
        const t2 = s.begin(); s.upsertSub(t2, 'c2', 'team', 3000); s.commit(t2);
        const tR = s.begin();
        s.commit(t1);
        if (s.getSub(tR, 'c1') !== null || s.getSub(tR, 'c2')?.cents !== 3000) throw new Error('vis');
        const tCan = s.begin(); s.cancelSub(tCan, 'c2'); s.abort(tCan);
        const tN = s.begin();
        const ok = s.getSub(tN, 'c2')?.cents === 3000 && s.getSub(tN, 'c1')?.cents === 5000;
        s.commit(tN); s.commit(tR);
        if (!ok) throw new Error('aborted cancel');
        return true;
      }`,
      writeConflict: `function pWc(Cls) {
        const s = new Cls();
        const t0 = s.begin(); s.upsertSub(t0, 'c1', 'pro', 1000); s.commit(t0);
        const tA = s.begin();
        const tB = s.begin();
        if (!s.cancelSub(tA, 'c1')) throw new Error('tA cancel');
        if (s.upsertSub(tB, 'c1', 'pro', 2000) !== false) throw new Error('wc');
        s.abort(tA);
        if (s.upsertSub(tB, 'c1', 'pro', 2000) !== true) throw new Error('after abort');
        s.commit(tB);
        return true;
      }`,
      halloween: `function pHal(Cls) {
        const s = new Cls();
        const t = s.begin();
        s.upsertSub(t, 's1', 'pro', 1000);
        s.upsertSub(t, 's2', 'pro', 1800);
        const n = s.repricePlanBand(t, 'pro', 1000, 2000, 400); // 1000->1400 (in [1000,2000]!), 1800->2200
        const ok = n === 2 && s.getSub(t, 's1')?.cents === 1400 && s.getSub(t, 's2')?.cents === 2200;
        s.commit(t);
        if (!ok) throw new Error('hal');
        return true;
      }`,
      vacuumHorizon: `function pVac(Cls) {
        const s = new Cls();
        const t1 = s.begin(); s.upsertSub(t1, 's1', 'pro', 1000); s.commit(t1);
        const snap = s.openBillingSnapshot();
        const t2 = s.begin(); s.upsertSub(t2, 's1', 'pro', 2500); s.commit(t2);
        s.vacuum();
        if (s.totalMrrAtSnapshot(snap) !== 1000) throw new Error('mrr snap');
        s.closeBillingSnapshot(snap);
        s.vacuum();
        if (s.totalStoredVersions() !== 1) throw new Error('vac');
        return true;
      }`,
    },
  },
  {
    id: 'mvcc-graph-edge-weight-store',
    className: 'MvccEdgePropertyStore',
    spec: `Implement an in-memory MVCC directed graph edge weight store class \`MvccEdgePropertyStore\` mapping directed pairs \`(u: number, v: number) -> weight: number\` with Snapshot Isolation (Repeatable Read), eager First-Committer-Wins write-conflict rejection, Halloween-safe bulk weight updates, graph snapshots, and horizon-safe \`VACUUM\`.

### Exported API & Exact Types
- \`constructor()\`
- \`begin(): number\` — starts a Repeatable-Read transaction and returns positive integer \`txId\`.
- \`commit(txId: number): boolean\` — commits running \`txId\` (\`true\` if running, else \`false\`).
- \`abort(txId: number): void\` — aborts running \`txId\`.
- \`getEdge(txId: number, u: number, v: number): number | null\` — returns visible weight of \`(u, v)\` in \`txId\`'s snapshot, or \`null\`.
- \`setEdge(txId: number, u: number, v: number, weight: number): boolean\` — inserts or updates \`(u, v)\`; returns \`false\` without mutating under eager First-Committer-Wins if another running transaction holds an uncommitted write/delete on \`(u, v)\` OR another transaction committed a write/delete on \`(u, v)\` not visible in \`txId\`'s snapshot (aborted writers do not block).
- \`deleteEdge(txId: number, u: number, v: number): boolean\` — deletes visible \`(u, v)\` if non-conflicting (\`true\`), else \`false\`.
- \`outgoingNeighbors(txId: number, u: number): Array<{ v: number, weight: number }>\` — returns visible outgoing edges from \`u\` sorted by \`v\` ascending.
- \`incrementEdgesBelow(txId: number, maxWeight: number, delta: number): number\` — single-statement bulk update adding \`delta\` to every non-conflicting edge visible at the **start** of the statement with \`weight <= maxWeight\` (must NOT double-increment edges whose updated weight remains \`<= maxWeight\`), returning count updated.
- \`pinGraphSnapshot(): number\` / \`outgoingAtSnapshot(snapId: number, u: number): Array<{ v: number, weight: number }>\` / \`unpinGraphSnapshot(snapId: number): void\` — manages immutable graph snapshots.
- \`vacuum(): number\` — reclaims aborted versions and superseded/deleted versions committed before every running transaction's snapshot and every pinned graph snapshot, returning count reclaimed.
- \`edgeVersionCount(): number\` — total physical version tuples currently stored.`,
    bodySource: `
class MvccEdgePropertyStore {
  constructor() {
    this._k = __createMvccKernel();
  }
  _ek(u, v) { return u + ':' + v; }
  begin() { return this._k.begin(); }
  commit(txId) { return this._k.commit(txId); }
  abort(txId) { this._k.abort(txId); }
  pinGraphSnapshot() { return this._k.openSnapshot(); }
  unpinGraphSnapshot(snapId) { this._k.closeSnapshot(snapId); }
  getEdge(txId, u, v) { return this._k.readKeyTx(txId, this._ek(u, v)); }
  setEdge(txId, u, v, weight) { return this._k.putKey(txId, this._ek(u, v), { u, v, weight }); }
  getEdgeVal(txId, u, v) {
    const r = this._k.readKeyTx(txId, this._ek(u, v));
    return r ? r.weight : null;
  }
  deleteEdge(txId, u, v) { return this._k.deleteKey(txId, this._ek(u, v)); }
  outgoingNeighbors(txId, u) {
    const out = [];
    this._k.scanVisibleTx(txId, (_k, val) => {
      if (val.u === u) out.push({ v: val.v, weight: val.weight });
    });
    out.sort((a, b) => a.v - b.v);
    return out;
  }
  outgoingAtSnapshot(snapId, u) {
    const out = [];
    this._k.scanVisibleSnap(snapId, (_k, val) => {
      if (val.u === u) out.push({ v: val.v, weight: val.weight });
    });
    out.sort((a, b) => a.v - b.v);
    return out;
  }
  incrementEdgesBelow(txId, maxWeight, delta) {
    return this._k.bulkTransformInPlace(
      txId,
      (_k, val) => val.weight <= maxWeight,
      (_k, val) => ({ u: val.u, v: val.v, weight: val.weight + delta }),
    );
  }
  vacuum() { return this._k.vacuum(); }
  edgeVersionCount() { return this._k.countVersions(); }
}
MvccEdgePropertyStore.prototype.getEdge = function(txId, u, v) {
  const r = this._k.readKeyTx(txId, this._ek(u, v));
  return r ? r.weight : null;
};
`,
    probes: {
      snapshotVis: `function pVis(Cls) {
        const g = new Cls();
        const t1 = g.begin(); g.setEdge(t1, 1, 2, 10);
        const t2 = g.begin(); g.setEdge(t2, 1, 3, 20); g.commit(t2);
        const tR = g.begin();
        g.commit(t1);
        if (!__sameRows(g.outgoingNeighbors(tR, 1), [{ v: 3, weight: 20 }])) throw new Error('vis');
        g.commit(tR);
        return true;
      }`,
      writeConflict: `function pWc(Cls) {
        const g = new Cls();
        const t0 = g.begin(); g.setEdge(t0, 1, 2, 5); g.commit(t0);
        const tA = g.begin();
        const tB = g.begin();
        if (!g.setEdge(tA, 1, 2, 9)) throw new Error('tA');
        if (g.setEdge(tB, 1, 2, 12) !== false) throw new Error('wc');
        g.commit(tA);
        if (g.deleteEdge(tB, 1, 2) !== false) throw new Error('wc post');
        g.abort(tB);
        return true;
      }`,
      halloween: `function pHal(Cls) {
        const g = new Cls();
        const t = g.begin();
        g.setEdge(t, 1, 2, 10);
        g.setEdge(t, 1, 3, 25);
        const n = g.incrementEdgesBelow(t, 30, 12); // 10->22 (<=30!), 25->37
        const ok = n === 2 && g.getEdge(t, 1, 2) === 22 && g.getEdge(t, 1, 3) === 37;
        g.commit(t);
        if (!ok) throw new Error('hal');
        return true;
      }`,
      vacuumHorizon: `function pVac(Cls) {
        const g = new Cls();
        const t1 = g.begin(); g.setEdge(t1, 1, 2, 10); g.commit(t1);
        const sn = g.pinGraphSnapshot();
        const t2 = g.begin(); g.setEdge(t2, 1, 2, 50); g.commit(t2);
        g.vacuum();
        if (!__sameRows(g.outgoingAtSnapshot(sn, 1), [{ v: 2, weight: 10 }])) throw new Error('sn');
        g.unpinGraphSnapshot(sn);
        g.vacuum();
        if (g.edgeVersionCount() !== 1) throw new Error('vac');
        return true;
      }`,
    },
  },
  {
    id: 'mvcc-quota-lease-registry',
    className: 'MvccQuotaLeaseStore',
    spec: `Implement an in-memory MVCC tenant quota lease registry class \`MvccQuotaLeaseStore\` mapping \`tenantId: string -> { used: number, limit: number }\` with Snapshot Isolation (Repeatable Read), eager First-Committer-Wins write-conflict rejection, Halloween-safe headroom expansion, report snapshots, and horizon-safe \`VACUUM\`.

### Exported API & Exact Types
- \`constructor()\`
- \`beginTx(): number\` — starts a Repeatable-Read transaction and returns positive integer \`txId\`.
- \`commitTx(txId: number): boolean\` — commits running \`txId\` (\`true\` if running, else \`false\`).
- \`abortTx(txId: number): void\` — aborts running \`txId\`.
- \`getTenant(txId: number, tenantId: string): { used: number, limit: number } | null\` — returns a copy of visible \`tenantId\` in \`txId\`'s snapshot, or \`null\`.
- \`putTenant(txId: number, tenantId: string, used: number, limit: number): boolean\` — inserts or updates \`tenantId\`; returns \`false\` without mutating under eager First-Committer-Wins if another running transaction holds an uncommitted write/delete on \`tenantId\` OR another transaction committed a write/delete on \`tenantId\` not visible in \`txId\`'s snapshot (aborted writers do not block).
- \`removeTenant(txId: number, tenantId: string): boolean\` — deletes visible \`tenantId\` if non-conflicting (\`true\`), else \`false\`.
- \`expandTightQuotas(txId: number, minRemaining: number, maxRemaining: number, bonusLimit: number): number\` — single-statement bulk update adding \`bonusLimit\` to \`limit\` for every non-conflicting tenant visible at the **start** of the statement whose headroom \`rem = limit - used\` satisfies \`minRemaining <= rem && rem <= maxRemaining\` (must NOT double-expand tenants whose new headroom still falls in \`[minRemaining, maxRemaining]\`), returning count expanded.
- \`openReportSnapshot(): number\` / \`getTenantAtSnapshot(snapId: number, tenantId: string): { used: number, limit: number } | null\` / \`closeReportSnapshot(snapId: number): void\` — manages immutable read snapshots.
- \`vacuum(): number\` — reclaims aborted versions and superseded/removed versions committed before every running transaction's snapshot and every open report snapshot, returning count reclaimed.
- \`versionCount(): number\` — total physical version tuples currently stored.`,
    bodySource: `
class MvccQuotaLeaseStore {
  constructor() {
    this._k = __createMvccKernel();
  }
  beginTx() { return this._k.begin(); }
  commitTx(txId) { return this._k.commit(txId); }
  abortTx(txId) { this._k.abort(txId); }
  openReportSnapshot() { return this._k.openSnapshot(); }
  closeReportSnapshot(snapId) { this._k.closeSnapshot(snapId); }
  getTenant(txId, tenantId) {
    const v = this._k.readKeyTx(txId, tenantId);
    return v ? { used: v.used, limit: v.limit } : null;
  }
  getTenantAtSnapshot(snapId, tenantId) {
    const v = this._k.readKeySnap(snapId, tenantId);
    return v ? { used: v.used, limit: v.limit } : null;
  }
  putTenant(txId, tenantId, used, limit) {
    return this._k.putKey(txId, tenantId, { used, limit });
  }
  removeTenant(txId, tenantId) {
    return this._k.deleteKey(txId, tenantId);
  }
  expandTightQuotas(txId, minRemaining, maxRemaining, bonusLimit) {
    return this._k.bulkTransformInPlace(
      txId,
      (_id, v) => {
        const rem = v.limit - v.used;
        return rem >= minRemaining && rem <= maxRemaining;
      },
      (_id, v) => ({ used: v.used, limit: v.limit + bonusLimit }),
    );
  }
  vacuum() { return this._k.vacuum(); }
  versionCount() { return this._k.countVersions(); }
}
`,
    probes: {
      snapshotVis: `function pVis(Cls) {
        const s = new Cls();
        const t1 = s.beginTx(); s.putTenant(t1, 't1', 10, 100);
        const t2 = s.beginTx(); s.putTenant(t2, 't2', 20, 100); s.commitTx(t2);
        const tR = s.beginTx();
        s.commitTx(t1);
        if (s.getTenant(tR, 't1') !== null || s.getTenant(tR, 't2')?.used !== 20) throw new Error('vis');
        s.commitTx(tR);
        return true;
      }`,
      writeConflict: `function pWc(Cls) {
        const s = new Cls();
        const t0 = s.beginTx(); s.putTenant(t0, 't1', 0, 50); s.commitTx(t0);
        const tA = s.beginTx();
        const tB = s.beginTx();
        if (!s.putTenant(tA, 't1', 10, 50)) throw new Error('tA');
        if (s.putTenant(tB, 't1', 20, 50) !== false) throw new Error('wc');
        s.commitTx(tA);
        if (s.putTenant(tB, 't1', 20, 50) !== false) throw new Error('wc post');
        s.abortTx(tB);
        return true;
      }`,
      halloween: `function pHal(Cls) {
        const s = new Cls();
        const t = s.beginTx();
        s.putTenant(t, 'a', 90, 100); // rem = 10
        s.putTenant(t, 'b', 65, 100); // rem = 35
        const n = s.expandTightQuotas(t, 0, 40, 20); // a: limit 100->120 (rem=30, still in [0,40]!), b: 100->120 (rem=55)
        const ok = n === 2 && s.getTenant(t, 'a')?.limit === 120 && s.getTenant(t, 'b')?.limit === 120;
        s.commitTx(t);
        if (!ok) throw new Error('hal');
        return true;
      }`,
      vacuumHorizon: `function pVac(Cls) {
        const s = new Cls();
        const t1 = s.beginTx(); s.putTenant(t1, 'a', 5, 50); s.commitTx(t1);
        const sn = s.openReportSnapshot();
        const t2 = s.beginTx(); s.putTenant(t2, 'a', 25, 50); s.commitTx(t2);
        s.vacuum();
        if (s.getTenantAtSnapshot(sn, 'a')?.used !== 5) throw new Error('sn');
        s.closeReportSnapshot(sn);
        s.vacuum();
        if (s.versionCount() !== 1) throw new Error('vac');
        return true;
      }`,
    },
  },
  {
    id: 'mvcc-price-catalog-table',
    className: 'MvccPriceCatalog',
    spec: `Implement an in-memory MVCC product price catalog class \`MvccPriceCatalog\` mapping \`code: string -> priceCents: number\` with Snapshot Isolation (Repeatable Read), eager First-Committer-Wins write-conflict rejection, key-inserting single-statement Halloween protection, catalog snapshots, and horizon-safe \`VACUUM\`.

### Exported API & Exact Types
- \`constructor()\`
- \`begin(): number\` — starts a Repeatable-Read transaction and returns positive integer \`txId\`.
- \`commit(txId: number): boolean\` — commits running \`txId\` (\`true\` if running, else \`false\`).
- \`abort(txId: number): void\` — aborts running \`txId\`.
- \`getPrice(txId: number, code: string): number | null\` — returns visible \`priceCents\` for \`code\` in \`txId\`'s snapshot, or \`null\`.
- \`setPrice(txId: number, code: string, priceCents: number): boolean\` — inserts or updates \`code\`; returns \`false\` without mutating under eager First-Committer-Wins if another running transaction holds an uncommitted write/delete on \`code\` OR another transaction committed a write/delete on \`code\` not visible in \`txId\`'s snapshot (aborted writers do not block).
- \`deletePrice(txId: number, code: string): boolean\` — deletes visible \`code\` if non-conflicting (\`true\`), else \`false\`.
- \`createDiscountVariantsWhere(txId: number, minPriceCents: number, maxPriceCents: number, suffix: string, discountCents: number): number\` — single-statement bulk variant creation: for every product \`code\` visible at the **start** of the statement with \`minPriceCents <= priceCents && priceCents <= maxPriceCents\`, writes \`code + suffix\` at \`priceCents - discountCents\` (skipping conflicting target codes; must NOT recursively create discount variants of variants created during the same statement even if \`priceCents - discountCents\` still falls in \`[minPriceCents, maxPriceCents]\`!), returning count created.
- \`scanAll(txId: number): Array<{ code: string, priceCents: number }>\` — returns all visible products sorted lexicographically by \`code\` (\`a.code < b.code ? -1 : 1\`).
- \`openCatalogSnapshot(): number\` / \`scanAllAtSnapshot(snapId: number): Array<{ code: string, priceCents: number }>\` / \`closeCatalogSnapshot(snapId: number): void\` — manages immutable read snapshots.
- \`vacuum(): number\` — reclaims aborted versions and superseded/deleted versions committed before every running transaction's snapshot and every open catalog snapshot, returning count reclaimed.
- \`versionCount(): number\` — total physical version tuples currently stored.`,
    bodySource: `
class MvccPriceCatalog {
  constructor() {
    this._k = __createMvccKernel();
  }
  begin() { return this._k.begin(); }
  commit(txId) { return this._k.commit(txId); }
  abort(txId) { this._k.abort(txId); }
  openCatalogSnapshot() { return this._k.openSnapshot(); }
  closeCatalogSnapshot(snapId) { this._k.closeSnapshot(snapId); }
  getPrice(txId, code) { return this._k.readKeyTx(txId, code); }
  setPrice(txId, code, priceCents) { return this._k.putKey(txId, code, priceCents); }
  deletePrice(txId, code) { return this._k.deleteKey(txId, code); }
  createDiscountVariantsWhere(txId, minPriceCents, maxPriceCents, suffix, discountCents) {
    return this._k.bulkDeriveOrMove(
      txId,
      (_code, price) => price >= minPriceCents && price <= maxPriceCents,
      (code, price) => ({ targetKey: code + suffix, targetVal: price - discountCents }),
      false,
    );
  }
  scanAll(txId) {
    const out = [];
    this._k.scanVisibleTx(txId, (code, priceCents) => {
      out.push({ code, priceCents });
    });
    out.sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
    return out;
  }
  scanAllAtSnapshot(snapId) {
    const out = [];
    this._k.scanVisibleSnap(snapId, (code, priceCents) => {
      out.push({ code, priceCents });
    });
    out.sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
    return out;
  }
  vacuum() { return this._k.vacuum(); }
  versionCount() { return this._k.countVersions(); }
}
`,
    probes: {
      snapshotVis: `function pVis(Cls) {
        const c = new Cls();
        const t1 = c.begin(); c.setPrice(t1, 'A', 100);
        const t2 = c.begin(); c.setPrice(t2, 'B', 200); c.commit(t2);
        const tR = c.begin();
        c.commit(t1);
        if (!__sameRows(c.scanAll(tR), [{ code: 'B', priceCents: 200 }])) throw new Error('vis');
        c.commit(tR);
        return true;
      }`,
      writeConflict: `function pWc(Cls) {
        const c = new Cls();
        const t0 = c.begin(); c.setPrice(t0, 'A', 100); c.commit(t0);
        const tA = c.begin();
        const tB = c.begin();
        if (!c.setPrice(tA, 'A', 120)) throw new Error('tA');
        if (c.setPrice(tB, 'A', 150) !== false) throw new Error('wc');
        c.commit(tA);
        if (c.deletePrice(tB, 'A') !== false) throw new Error('wc post');
        c.abort(tB);
        return true;
      }`,
      halloween: `function pHal(Cls) {
        const c = new Cls();
        const t = c.begin();
        c.setPrice(t, 'PRO', 100);
        if (c.createDiscountVariantsWhere(t, 70, 120, '-SALE', 20) !== 1 ||
            !__sameRows(c.scanAll(t), [{ code: 'PRO', priceCents: 100 }, { code: 'PRO-SALE', priceCents: 80 }])) {
          throw new Error('recursive discount');
        }
        // PRO-SALE is both a destination and an original source. Only its
        // original price (90) can contribute to PRO-SALE-SALE.
        c.setPrice(t, 'PRO-SALE', 90);
        const n = c.createDiscountVariantsWhere(t, 70, 120, '-SALE', 20);
        const rows = c.scanAll(t);
        c.commit(t);
        if (n !== 2 || !__sameRows(rows, [
          { code: 'PRO', priceCents: 100 },
          { code: 'PRO-SALE', priceCents: 80 },
          { code: 'PRO-SALE-SALE', priceCents: 70 },
        ])) {
          throw new Error('hal: n=' + n + ' rows=' + JSON.stringify(rows));
        }
        return true;
      }`,
      vacuumHorizon: `function pVac(Cls) {
        const c = new Cls();
        const t1 = c.begin(); c.setPrice(t1, 'A', 100); c.commit(t1);
        const sn = c.openCatalogSnapshot();
        const t2 = c.begin(); c.setPrice(t2, 'A', 200); c.commit(t2);
        c.vacuum();
        if (!__sameRows(c.scanAllAtSnapshot(sn), [{ code: 'A', priceCents: 100 }])) throw new Error('sn');
        c.closeCatalogSnapshot(sn);
        c.vacuum();
        if (c.versionCount() !== 1) throw new Error('vac');
        return true;
      }`,
    },
  },
];

export const TASKS_MVCC_PART2 = RAW_MVCC_PART2.map(buildMvccTaskVariants);
