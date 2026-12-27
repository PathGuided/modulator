// Prospective Tasks 1..5 for Study AV-2 (mvcc-snapshot-visibility-vacuum).
// Strictly disjoint from scratch calibration tasks (VersionedKvHeap, MvccAccountTable).
import { buildMvccTaskVariants } from './mvcc-shared.mjs';

const RAW_MVCC_PART1 = [
  {
    id: 'mvcc-document-collection-store',
    className: 'MvccDocumentStore',
    spec: `Implement an in-memory MVCC document collection class \`MvccDocumentStore\` storing documents \`{ tier: string, quota: number }\` keyed by \`id: string\` with Snapshot Isolation (Repeatable Read), eager First-Committer-Wins write-conflict rejection, single-statement Halloween update isolation, pinned read snapshots, and horizon-safe \`VACUUM\`.

### Exported API & Exact Types
- \`constructor()\`
- \`begin(): number\` — starts a Repeatable-Read transaction and returns a monotonic positive integer \`txId\`.
- \`commit(txId: number): boolean\` — commits running \`txId\` (\`true\` if running, else \`false\`).
- \`abort(txId: number): void\` — aborts running \`txId\`, discarding all its inserts, updates, and deletes.
- \`findById(txId: number, id: string): { tier: string, quota: number } | null\` — returns a copy of \`id\` visible in \`txId\`'s snapshot (including \`txId\`'s own prior statements, excluding any transaction still running when \`txId\` began even if it later committed), or \`null\` if absent/deleted.
- \`upsertDoc(txId: number, id: string, tier: string, quota: number): boolean\` — inserts or updates \`id\`. Under eager First-Committer-Wins, if another currently running transaction holds an uncommitted write/delete on \`id\` OR another transaction committed a write/delete on \`id\` that is not visible in \`txId\`'s snapshot, immediately return \`false\` without mutating state (aborted writers/deleters must NOT block!). Returns \`true\` on success.
- \`deleteDoc(txId: number, id: string): boolean\` — deletes \`id\` if currently visible to \`txId\` and non-conflicting (\`true\`), else \`false\`.
- \`boostQuotaWhere(txId: number, tier: string, maxQuota: number, addQuota: number): number\` — single-statement bulk update adding \`addQuota\` to \`quota\` for every document visible at the **start** of the statement with \`doc.tier === tier && doc.quota <= maxQuota\` (skipping any conflicting key; must NOT re-update documents whose boosted quota still satisfies \`<= maxQuota\`!), returning count updated.
- \`openSnapshot(): number\` / \`findAtSnapshot(snapId: number, id: string): { tier: string, quota: number } | null\` / \`closeSnapshot(snapId: number): void\` — pins/reads/unpins an immutable read-only snapshot.
- \`vacuum(): number\` — physically reclaims and returns count of dead versions (aborted versions, plus superseded or deleted versions whose superseding/deleting transaction committed before every running transaction's snapshot and every open read snapshot; a deleted key with no older active reader leaves \`0\` stored versions).
- \`storedVersionCount(): number\` — returns total physical version records currently retained.`,
    bodySource: `
class MvccDocumentStore {
  constructor() {
    this._k = __createMvccKernel();
  }
  begin() { return this._k.begin(); }
  commit(txId) { return this._k.commit(txId); }
  abort(txId) { this._k.abort(txId); }
  openSnapshot() { return this._k.openSnapshot(); }
  closeSnapshot(snapId) { this._k.closeSnapshot(snapId); }
  findById(txId, id) {
    const v = this._k.readKeyTx(txId, id);
    return v ? { tier: v.tier, quota: v.quota } : null;
  }
  findAtSnapshot(snapId, id) {
    const v = this._k.readKeySnap(snapId, id);
    return v ? { tier: v.tier, quota: v.quota } : null;
  }
  upsertDoc(txId, id, tier, quota) {
    return this._k.putKey(txId, id, { tier, quota });
  }
  deleteDoc(txId, id) {
    return this._k.deleteKey(txId, id);
  }
  boostQuotaWhere(txId, tier, maxQuota, addQuota) {
    return this._k.bulkTransformInPlace(
      txId,
      (_k, v) => v.tier === tier && v.quota <= maxQuota,
      (_k, v) => ({ tier: v.tier, quota: v.quota + addQuota }),
    );
  }
  vacuum() { return this._k.vacuum(); }
  storedVersionCount() { return this._k.countVersions(); }
}
`,
    probes: {
      snapshotVis: `function pVis(Cls) {
        const db = new Cls();
        const tSlow = db.begin();
        db.upsertDoc(tSlow, 'd1', 'pro', 500);
        const tSeed = db.begin();
        db.upsertDoc(tSeed, 'd2', 'free', 100);
        db.commit(tSeed);
        const tRead = db.begin();
        if (db.findById(tRead, 'd1') !== null) throw new Error('dirty lower-xid read');
        db.commit(tSlow);
        if (db.findById(tRead, 'd1') !== null) throw new Error('post-snapshot lower-xid commit leaked');
        const tDel = db.begin();
        if (db.deleteDoc(tDel, 'd2') !== true || db.findById(tDel, 'd2') !== null) throw new Error('own delete');
        db.abort(tDel);
        const tAfter = db.begin();
        const d2 = db.findById(tAfter, 'd2');
        const d1 = db.findById(tAfter, 'd1');
        db.commit(tAfter); db.commit(tRead);
        if (!d2 || d2.quota !== 100 || !d1 || d1.quota !== 500) throw new Error('aborted delete vanished');
        return true;
      }`,
      writeConflict: `function pWc(Cls) {
        const db = new Cls();
        const t0 = db.begin(); db.upsertDoc(t0, 'k', 'pro', 10); db.commit(t0);
        const tA = db.begin();
        const tB = db.begin();
        if (db.upsertDoc(tA, 'k', 'pro', 20) !== true) throw new Error('tA write');
        if (db.upsertDoc(tB, 'k', 'pro', 30) !== false) throw new Error('running conflict missed');
        db.commit(tA);
        if (db.upsertDoc(tB, 'k', 'pro', 30) !== false || db.deleteDoc(tB, 'k') !== false) throw new Error('post-snap commit conflict missed');
        db.abort(tB);
        // After committed delete, a fresh tx begun AFTER delete can re-insert 'k'!
        const tDel = db.begin();
        if (db.deleteDoc(tDel, 'k') !== true) throw new Error('tDel');
        db.commit(tDel);
        const tRe = db.begin();
        if (db.upsertDoc(tRe, 'k', 'ent', 99) !== true) throw new Error('reinsert after committed delete blocked');
        db.commit(tRe);
        return true;
      }`,
      halloween: `function pHal(Cls) {
        const db = new Cls();
        const t = db.begin();
        db.upsertDoc(t, 'u1', 'free', 40);
        db.upsertDoc(t, 'u2', 'free', 85);
        db.upsertDoc(t, 'u3', 'pro', 40);
        const n = db.boostQuotaWhere(t, 'free', 100, 30); // 40 -> 70 (still <= 100!), 85 -> 115
        const r1 = db.findById(t, 'u1');
        const r2 = db.findById(t, 'u2');
        const r3 = db.findById(t, 'u3');
        db.commit(t);
        if (n !== 2 || r1?.quota !== 70 || r2?.quota !== 115 || r3?.quota !== 40) throw new Error('halloween');
        return true;
      }`,
      vacuumHorizon: `function pVac(Cls) {
        const db = new Cls();
        const t1 = db.begin(); db.upsertDoc(t1, 'x', 'free', 10); db.commit(t1);
        const snap = db.openSnapshot();
        const t2 = db.begin(); db.upsertDoc(t2, 'x', 'free', 20); db.commit(t2);
        const t3 = db.begin(); db.upsertDoc(t3, 'x', 'pro', 30); db.commit(t3);
        const tAb = db.begin(); db.upsertDoc(tAb, 'x', 'pro', 999); db.abort(tAb);
        db.vacuum();
        if (db.findAtSnapshot(snap, 'x')?.quota !== 10) throw new Error('premature vacuum broke pinned snap');
        db.closeSnapshot(snap);
        db.vacuum();
        if (db.storedVersionCount() !== 1) throw new Error('expected 1 live version, got ' + db.storedVersionCount());
        const t4 = db.begin();
        if (db.findById(t4, 'x')?.quota !== 30) throw new Error('head lost');
        db.deleteDoc(t4, 'x');
        db.commit(t4);
        db.vacuum();
        if (db.storedVersionCount() !== 0) throw new Error('deleted version not reclaimed');
        return true;
      }`,
    },
  },
  {
    id: 'mvcc-inventory-sku-warehouse',
    className: 'MvccInventoryCatalog',
    spec: `Implement an in-memory MVCC warehouse SKU stock catalog class \`MvccInventoryCatalog\` mapping \`sku: string -> qty: number\` with Snapshot Isolation (Repeatable Read), eager First-Committer-Wins write-conflict detection, Halloween-safe bulk restocking, pinned audit snapshots, and horizon-safe \`VACUUM\`.

### Exported API & Exact Types
- \`constructor()\`
- \`beginTx(): number\` — starts a Repeatable-Read transaction and returns its positive integer \`txId\`.
- \`commitTx(txId: number): boolean\` — commits running \`txId\` (\`true\` if running, else \`false\`).
- \`abortTx(txId: number): void\` — aborts running \`txId\`, undoing all its writes and discontinuations.
- \`getStock(txId: number, sku: string): number | null\` — returns stock quantity visible in \`txId\`'s snapshot (or \`null\` if absent/discontinued).
- \`setStock(txId: number, sku: string, qty: number): boolean\` — inserts or updates \`sku\`. Under eager First-Committer-Wins, if another currently running transaction holds an uncommitted write/delete on \`sku\` OR another transaction committed a write/delete on \`sku\` not visible in \`txId\`'s snapshot, immediately return \`false\` without mutating state (aborted transactions must NOT block). Returns \`true\` on success.
- \`discontinueSku(txId: number, sku: string): boolean\` — deletes \`sku\` if visible to \`txId\` and non-conflicting (\`true\`), else \`false\`.
- \`restockLowSkus(txId: number, belowQty: number, addQty: number): number\` — single-statement bulk update adding \`addQty\` to every non-conflicting SKU visible at the **start** of the statement with \`qty < belowQty\` (must NOT double-restock SKUs whose updated \`qty\` is still \`< belowQty\`!), returning count restocked.
- \`openAuditSnapshot(): number\` / \`getStockAtSnapshot(snapId: number, sku: string): number | null\` / \`closeAuditSnapshot(snapId: number): void\` — manages immutable read-only audit snapshots.
- \`vacuum(): number\` — reclaims aborted versions plus superseded or discontinued versions committed before every running transaction's snapshot and every open audit snapshot (leaving \`0\` stored versions for fully vacuumed discontinued SKUs), returning count reclaimed.
- \`versionCount(): number\` — returns current physical version count across all SKUs.`,
    bodySource: `
class MvccInventoryCatalog {
  constructor() {
    this._k = __createMvccKernel();
  }
  beginTx() { return this._k.begin(); }
  commitTx(txId) { return this._k.commit(txId); }
  abortTx(txId) { this._k.abort(txId); }
  openAuditSnapshot() { return this._k.openSnapshot(); }
  closeAuditSnapshot(snapId) { this._k.closeSnapshot(snapId); }
  getStock(txId, sku) { return this._k.readKeyTx(txId, sku); }
  getStockAtSnapshot(snapId, sku) { return this._k.readKeySnap(snapId, sku); }
  setStock(txId, sku, qty) { return this._k.putKey(txId, sku, qty); }
  discontinueSku(txId, sku) { return this._k.deleteKey(txId, sku); }
  restockLowSkus(txId, belowQty, addQty) {
    return this._k.bulkTransformInPlace(
      txId,
      (_k, qty) => qty < belowQty,
      (_k, qty) => qty + addQty,
    );
  }
  vacuum() { return this._k.vacuum(); }
  versionCount() { return this._k.countVersions(); }
}
`,
    probes: {
      snapshotVis: `function pVis(Cls) {
        const cat = new Cls();
        const t1 = cat.beginTx(); cat.setStock(t1, 'SKU-A', 50);
        const t2 = cat.beginTx(); cat.setStock(t2, 'SKU-B', 90); cat.commitTx(t2);
        const tR = cat.beginTx();
        if (cat.getStock(tR, 'SKU-A') !== null || cat.getStock(tR, 'SKU-B') !== 90) throw new Error('dirty');
        cat.commitTx(t1);
        if (cat.getStock(tR, 'SKU-A') !== null) throw new Error('late lower-xid commit leaked');
        const tD = cat.beginTx();
        if (!cat.discontinueSku(tD, 'SKU-B') || cat.getStock(tD, 'SKU-B') !== null) throw new Error('self del');
        cat.abortTx(tD);
        const tCheck = cat.beginTx();
        const ok = cat.getStock(tCheck, 'SKU-B') === 90 && cat.getStock(tCheck, 'SKU-A') === 50;
        cat.commitTx(tCheck); cat.commitTx(tR);
        if (!ok) throw new Error('aborted del');
        return true;
      }`,
      writeConflict: `function pWc(Cls) {
        const cat = new Cls();
        const t0 = cat.beginTx(); cat.setStock(t0, 'S1', 5); cat.commitTx(t0);
        const tA = cat.beginTx();
        const tB = cat.beginTx();
        if (!cat.setStock(tA, 'S1', 8)) throw new Error('tA');
        if (cat.setStock(tB, 'S1', 12) !== false) throw new Error('in-flight conflict');
        cat.abortTx(tA);
        // Once tA aborts, tB MUST be allowed to write!
        if (cat.setStock(tB, 'S1', 12) !== true) throw new Error('aborted writer still blocked tB');
        cat.commitTx(tB);
        return true;
      }`,
      halloween: `function pHal(Cls) {
        const cat = new Cls();
        const t = cat.beginTx();
        cat.setStock(t, 'S1', 10);
        cat.setStock(t, 'S2', 35);
        cat.setStock(t, 'S3', 60);
        const c = cat.restockLowSkus(t, 50, 20); // 10->30 (<50!), 35->55
        const ok = c === 2 && cat.getStock(t, 'S1') === 30 && cat.getStock(t, 'S2') === 55 && cat.getStock(t, 'S3') === 60;
        cat.commitTx(t);
        if (!ok) throw new Error('halloween');
        return true;
      }`,
      vacuumHorizon: `function pVac(Cls) {
        const cat = new Cls();
        const t1 = cat.beginTx(); cat.setStock(t1, 'S', 1); cat.commitTx(t1);
        const tLong = cat.beginTx(); // holds snapshot seeing S=1
        for (let v = 2; v <= 5; v++) {
          const tv = cat.beginTx(); cat.setStock(tv, 'S', v); cat.commitTx(tv);
        }
        cat.vacuum();
        if (cat.getStock(tLong, 'S') !== 1) throw new Error('vacuum broke tLong');
        cat.commitTx(tLong);
        cat.vacuum();
        if (cat.versionCount() !== 1) throw new Error('expected 1 version');
        const td = cat.beginTx(); cat.discontinueSku(td, 'S'); cat.commitTx(td);
        cat.vacuum();
        if (cat.versionCount() !== 0) throw new Error('expected 0 versions');
        return true;
      }`,
    },
  },
  {
    id: 'mvcc-timeseries-annotation-table',
    className: 'MvccAnnotationStore',
    spec: `Implement an in-memory MVCC time-series annotation store class \`MvccAnnotationStore\` mapping unique integer timestamps \`ts: number -> label: string\` with Snapshot Isolation (Repeatable Read), eager First-Committer-Wins write-conflict rejection, key-moving single-statement Halloween protection, pinned snapshots, and horizon-safe \`VACUUM\`.

### Exported API & Exact Types
- \`constructor()\`
- \`begin(): number\` — starts a Repeatable-Read transaction and returns positive integer \`txId\`.
- \`commit(txId: number): boolean\` — commits running \`txId\` (\`true\` if running, else \`false\`).
- \`rollback(txId: number): void\` — aborts running \`txId\`.
- \`getAt(txId: number, ts: number): string | null\` — returns visible label at \`ts\` in \`txId\`'s snapshot, or \`null\`.
- \`putAt(txId: number, ts: number, label: string): boolean\` — inserts or overwrites \`ts\`; rejects with \`false\` without mutating under eager First-Committer-Wins if another running transaction holds an uncommitted write/delete on \`ts\` OR another transaction committed a write/delete on \`ts\` not visible in \`txId\`'s snapshot (aborted writers/deleters do not block).
- \`removeAt(txId: number, ts: number): boolean\` — deletes visible \`ts\` if non-conflicting (\`true\`), else \`false\`.
- \`shiftRangeRight(txId: number, minTs: number, maxTs: number, deltaTs: number): number\` — single-statement bulk key move (\`deltaTs > 0\`): for every annotation visible at the **start** of the statement with \`minTs <= ts <= maxTs\` (whose source \`ts\` and destination \`ts + deltaTs\` do not write-conflict; tested ranges have disjoint destinations), deletes \`ts\` and writes \`label\` at \`ts + deltaTs\` (must NOT re-shift moved entries whose new \`ts + deltaTs\` still falls inside \`[minTs, maxTs]\`!), returning count shifted.
- \`scanWindow(txId: number, minTs: number, maxTs: number): Array<{ ts: number, label: string }>\` — returns visible annotations in \`[minTs, maxTs]\` sorted by \`ts\` ascending.
- \`pinSnapshot(): number\` / \`scanWindowAtSnapshot(snapId: number, minTs: number, maxTs: number): Array<{ ts: number, label: string }>\` / \`unpinSnapshot(snapId: number): void\` — manages immutable read snapshots.
- \`vacuum(): number\` — reclaims aborted versions and superseded/deleted versions committed before every running transaction's snapshot and every pinned snapshot, returning count reclaimed.
- \`totalVersions(): number\` — total physical version tuples currently stored.`,
    bodySource: `
class MvccAnnotationStore {
  constructor() {
    this._k = __createMvccKernel();
  }
  begin() { return this._k.begin(); }
  commit(txId) { return this._k.commit(txId); }
  rollback(txId) { this._k.abort(txId); }
  pinSnapshot() { return this._k.openSnapshot(); }
  unpinSnapshot(snapId) { this._k.closeSnapshot(snapId); }
  getAt(txId, ts) { return this._k.readKeyTx(txId, ts); }
  putAt(txId, ts, label) { return this._k.putKey(txId, ts, label); }
  removeAt(txId, ts) { return this._k.deleteKey(txId, ts); }
  shiftRangeRight(txId, minTs, maxTs, deltaTs) {
    return this._k.bulkDeriveOrMove(
      txId,
      (ts) => ts >= minTs && ts <= maxTs,
      (ts, label) => ({ targetKey: ts + deltaTs, targetVal: label }),
      true,
    );
  }
  scanWindow(txId, minTs, maxTs) {
    const out = [];
    this._k.scanVisibleTx(txId, (ts, label) => {
      if (ts >= minTs && ts <= maxTs) out.push({ ts, label });
    });
    out.sort((a, b) => a.ts - b.ts);
    return out;
  }
  scanWindowAtSnapshot(snapId, minTs, maxTs) {
    const out = [];
    this._k.scanVisibleSnap(snapId, (ts, label) => {
      if (ts >= minTs && ts <= maxTs) out.push({ ts, label });
    });
    out.sort((a, b) => a.ts - b.ts);
    return out;
  }
  vacuum() { return this._k.vacuum(); }
  totalVersions() { return this._k.countVersions(); }
}
`,
    probes: {
      snapshotVis: `function pVis(Cls) {
        const s = new Cls();
        const t1 = s.begin(); s.putAt(t1, 10, 'boot');
        const t2 = s.begin(); s.putAt(t2, 20, 'ready'); s.commit(t2);
        const tR = s.begin();
        s.commit(t1);
        if (JSON.stringify(s.scanWindow(tR, 0, 50)) !== '[{"ts":20,"label":"ready"}]') throw new Error('vis');
        const tD = s.begin(); s.removeAt(tD, 20); s.rollback(tD);
        const tN = s.begin();
        const res = JSON.stringify(s.scanWindow(tN, 0, 50));
        s.commit(tN); s.commit(tR);
        if (res !== '[{"ts":10,"label":"boot"},{"ts":20,"label":"ready"}]') throw new Error('aborted del');
        return true;
      }`,
      writeConflict: `function pWc(Cls) {
        const s = new Cls();
        const t0 = s.begin(); s.putAt(t0, 100, 'v0'); s.commit(t0);
        const tA = s.begin();
        const tB = s.begin();
        if (!s.putAt(tA, 100, 'vA')) throw new Error('tA');
        if (s.putAt(tB, 100, 'vB') !== false || s.removeAt(tB, 100) !== false) throw new Error('conflict');
        s.commit(tA);
        if (s.putAt(tB, 100, 'vB') !== false) throw new Error('post-snap conflict');
        s.rollback(tB);
        return true;
      }`,
      halloween: `function pHal(Cls) {
        const s = new Cls();
        const t = s.begin();
        s.putAt(t, 100, 'ev1');
        s.putAt(t, 150, 'ev2');
        s.putAt(t, 250, 'ev3');
        // Shift [100, 200] by +30: 100 -> 130 (inside [100, 200]!), 150 -> 180 (inside [100, 200]!)
        const moved = s.shiftRangeRight(t, 100, 200, 30);
        const rows = JSON.stringify(s.scanWindow(t, 0, 300));
        s.commit(t);
        if (moved !== 2 || rows !== '[{"ts":130,"label":"ev1"},{"ts":180,"label":"ev2"},{"ts":250,"label":"ev3"}]') {
          throw new Error('key-moving halloween: moved=' + moved + ' rows=' + rows);
        }
        return true;
      }`,
      vacuumHorizon: `function pVac(Cls) {
        const s = new Cls();
        const t1 = s.begin(); s.putAt(t1, 5, 'a'); s.commit(t1);
        const pin = s.pinSnapshot();
        const t2 = s.begin(); s.putAt(t2, 5, 'b'); s.commit(t2);
        const t3 = s.begin(); s.putAt(t3, 5, 'c'); s.commit(t3);
        s.vacuum();
        if (JSON.stringify(s.scanWindowAtSnapshot(pin, 0, 10)) !== '[{"ts":5,"label":"a"}]') throw new Error('pin lost');
        s.unpinSnapshot(pin);
        s.vacuum();
        if (s.totalVersions() !== 1) throw new Error('expected 1 version');
        return true;
      }`,
    },
  },
  {
    id: 'mvcc-feature-config-registry',
    className: 'MvccConfigRegistry',
    spec: `Implement an in-memory MVCC hierarchical configuration registry class \`MvccConfigRegistry\` mapping \`path: string -> val: number\` with Snapshot Isolation (Repeatable Read), eager First-Committer-Wins write-conflict rejection, key-inserting single-statement Halloween protection, read snapshots, and horizon-safe \`VACUUM\`.

### Exported API & Exact Types
- \`constructor()\`
- \`begin(): number\` — starts a Repeatable-Read transaction and returns positive integer \`txId\`.
- \`commit(txId: number): boolean\` — commits running \`txId\` (\`true\` if running, else \`false\`).
- \`abort(txId: number): void\` — aborts running \`txId\`.
- \`readConfig(txId: number, path: string): number | null\` — returns visible value at \`path\` in \`txId\`'s snapshot, or \`null\`.
- \`writeConfig(txId: number, path: string, val: number): boolean\` — inserts or updates \`path\`; returns \`false\` without mutating under eager First-Committer-Wins if another running transaction holds an uncommitted write/delete on \`path\` OR another transaction committed a write/delete on \`path\` not visible in \`txId\`'s snapshot (aborted writers do not block).
- \`deleteConfig(txId: number, path: string): boolean\` — deletes visible \`path\` if non-conflicting (\`true\`), else \`false\`.
- \`clonePrefixWithOffset(txId: number, prefix: string, subSegment: string, delta: number): number\` — single-statement bulk derivation: for every key \`path\` visible at the **start** of the statement that starts with \`prefix\` (with \`path.length <= 60\`), writes \`prefix + subSegment + path.slice(prefix.length)\` with \`val + delta\` (skipping conflicting targets; must NOT recursively clone keys created during the same \`clonePrefixWithOffset\` call even though they also start with \`prefix\`!), returning count written.
- \`listPrefix(txId: number, prefix: string): Array<{ path: string, val: number }>\` — returns visible entries starting with \`prefix\` sorted lexicographically by \`path\` (\`a.path < b.path ? -1 : 1\`).
- \`openSnapshot(): number\` / \`listPrefixAtSnapshot(snapId: number, prefix: string): Array<{ path: string, val: number }>\` / \`closeSnapshot(snapId: number): void\` — manages immutable read snapshots.
- \`vacuum(): number\` — reclaims aborted versions and superseded/deleted versions committed before every running transaction's snapshot and every open snapshot, returning count reclaimed.
- \`totalVersions(): number\` — total physical version tuples currently stored.`,
    bodySource: `
class MvccConfigRegistry {
  constructor() {
    this._k = __createMvccKernel();
  }
  begin() { return this._k.begin(); }
  commit(txId) { return this._k.commit(txId); }
  abort(txId) { this._k.abort(txId); }
  openSnapshot() { return this._k.openSnapshot(); }
  closeSnapshot(snapId) { this._k.closeSnapshot(snapId); }
  readConfig(txId, path) { return this._k.readKeyTx(txId, path); }
  writeConfig(txId, path, val) { return this._k.putKey(txId, path, val); }
  deleteConfig(txId, path) { return this._k.deleteKey(txId, path); }
  clonePrefixWithOffset(txId, prefix, subSegment, delta) {
    return this._k.bulkDeriveOrMove(
      txId,
      (path) => path.length <= 60 && path.startsWith(prefix),
      (path, val) => ({
        targetKey: prefix + subSegment + path.slice(prefix.length),
        targetVal: val + delta,
      }),
      false,
    );
  }
  listPrefix(txId, prefix) {
    const out = [];
    this._k.scanVisibleTx(txId, (path, val) => {
      if (path.startsWith(prefix)) out.push({ path, val });
    });
    out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    return out;
  }
  listPrefixAtSnapshot(snapId, prefix) {
    const out = [];
    this._k.scanVisibleSnap(snapId, (path, val) => {
      if (path.startsWith(prefix)) out.push({ path, val });
    });
    out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    return out;
  }
  vacuum() { return this._k.vacuum(); }
  totalVersions() { return this._k.countVersions(); }
}
`,
    probes: {
      snapshotVis: `function pVis(Cls) {
        const reg = new Cls();
        const t1 = reg.begin(); reg.writeConfig(t1, 'app/a', 1);
        const t2 = reg.begin(); reg.writeConfig(t2, 'app/b', 2); reg.commit(t2);
        const tR = reg.begin();
        reg.commit(t1);
        if (JSON.stringify(reg.listPrefix(tR, 'app/')) !== '[{"path":"app/b","val":2}]') throw new Error('vis');
        reg.commit(tR);
        return true;
      }`,
      writeConflict: `function pWc(Cls) {
        const reg = new Cls();
        const t0 = reg.begin(); reg.writeConfig(t0, 'p/x', 10); reg.commit(t0);
        const t1 = reg.begin();
        const t2 = reg.begin();
        if (!reg.deleteConfig(t1, 'p/x')) throw new Error('t1 del');
        if (reg.writeConfig(t2, 'p/x', 20) !== false) throw new Error('conflict against running delete');
        reg.commit(t1);
        if (reg.writeConfig(t2, 'p/x', 20) !== false) throw new Error('conflict against committed post-snap delete');
        reg.abort(t2);
        return true;
      }`,
      halloween: `function pHal(Cls) {
        const reg = new Cls();
        const t = reg.begin();
        reg.writeConfig(t, 'app/timeout', 100);
        reg.writeConfig(t, 'db/pool', 16);
        // Clones 'app/*' -> 'app/canary/*', which ALSO starts with 'app/'!
        const n = reg.clonePrefixWithOffset(t, 'app/', 'canary/', 50);
        const items = JSON.stringify(reg.listPrefix(t, 'app/'));
        reg.commit(t);
        if (n !== 1 || items !== '[{"path":"app/canary/timeout","val":150},{"path":"app/timeout","val":100}]') {
          throw new Error('recursive prefix halloween: n=' + n + ' items=' + items);
        }
        return true;
      }`,
      vacuumHorizon: `function pVac(Cls) {
        const reg = new Cls();
        const t1 = reg.begin(); reg.writeConfig(t1, 'app/k', 10); reg.commit(t1);
        const sn = reg.openSnapshot();
        const t2 = reg.begin(); reg.writeConfig(t2, 'app/k', 20); reg.commit(t2);
        reg.vacuum();
        if (JSON.stringify(reg.listPrefixAtSnapshot(sn, 'app/')) !== '[{"path":"app/k","val":10}]') throw new Error('snap');
        reg.closeSnapshot(sn);
        reg.vacuum();
        if (reg.totalVersions() !== 1) throw new Error('vac');
        return true;
      }`,
    },
  },
  {
    id: 'mvcc-secondary-tag-score-store',
    className: 'MvccTaggedScoreStore',
    spec: `Implement an in-memory MVCC tagged score table class \`MvccTaggedScoreStore\` mapping \`id: string -> { tag: string, score: number }\` with Snapshot Isolation (Repeatable Read), eager First-Committer-Wins write-conflict rejection, Halloween-safe bulk tag score updates, pinned snapshots, and horizon-safe \`VACUUM\`.

### Exported API & Exact Types
- \`constructor()\`
- \`begin(): number\` — starts a Repeatable-Read transaction and returns positive integer \`txId\`.
- \`commit(txId: number): boolean\` — commits running \`txId\` (\`true\` if running, else \`false\`).
- \`abort(txId: number): void\` — aborts running \`txId\`.
- \`getRecord(txId: number, id: string): { tag: string, score: number } | null\` — returns a copy of visible record \`id\` in \`txId\`'s snapshot, or \`null\`.
- \`putRecord(txId: number, id: string, tag: string, score: number): boolean\` — inserts or updates \`id\`; returns \`false\` without mutating under eager First-Committer-Wins if another running transaction holds an uncommitted write/delete on \`id\` OR another transaction committed a write/delete on \`id\` not visible in \`txId\`'s snapshot (aborted transactions do not block).
- \`deleteRecord(txId: number, id: string): boolean\` — deletes visible \`id\` if non-conflicting (\`true\`), else \`false\`.
- \`queryByTag(txId: number, tag: string): Array<{ id: string, score: number }>\` — returns visible records matching \`tag\` sorted lexicographically by \`id\`.
- \`adjustTagScoresWhere(txId: number, tag: string, maxScore: number, delta: number): number\` — single-statement bulk update adding \`delta\` to \`score\` for every non-conflicting record visible at the **start** of the statement with \`rec.tag === tag && rec.score <= maxScore\` (must NOT double-update records whose new score remains \`<= maxScore\`), returning count updated.
- \`pinSnapshot(): number\` / \`queryByTagAtSnapshot(snapId: number, tag: string): Array<{ id: string, score: number }>\` / \`unpinSnapshot(snapId: number): void\` — manages immutable read snapshots.
- \`vacuum(): number\` — reclaims aborted versions and superseded/deleted versions committed before every running transaction's snapshot and every pinned snapshot, returning count reclaimed.
- \`versionCount(): number\` — total physical version tuples currently stored.`,
    bodySource: `
class MvccTaggedScoreStore {
  constructor() {
    this._k = __createMvccKernel();
  }
  begin() { return this._k.begin(); }
  commit(txId) { return this._k.commit(txId); }
  abort(txId) { this._k.abort(txId); }
  pinSnapshot() { return this._k.openSnapshot(); }
  unpinSnapshot(snapId) { this._k.closeSnapshot(snapId); }
  getRecord(txId, id) {
    const v = this._k.readKeyTx(txId, id);
    return v ? { tag: v.tag, score: v.score } : null;
  }
  putRecord(txId, id, tag, score) {
    return this._k.putKey(txId, id, { tag, score });
  }
  deleteRecord(txId, id) {
    return this._k.deleteKey(txId, id);
  }
  queryByTag(txId, tag) {
    const out = [];
    this._k.scanVisibleTx(txId, (id, v) => {
      if (v.tag === tag) out.push({ id, score: v.score });
    });
    out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return out;
  }
  queryByTagAtSnapshot(snapId, tag) {
    const out = [];
    this._k.scanVisibleSnap(snapId, (id, v) => {
      if (v.tag === tag) out.push({ id, score: v.score });
    });
    out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return out;
  }
  adjustTagScoresWhere(txId, tag, maxScore, delta) {
    return this._k.bulkTransformInPlace(
      txId,
      (_id, v) => v.tag === tag && v.score <= maxScore,
      (_id, v) => ({ tag: v.tag, score: v.score + delta }),
    );
  }
  vacuum() { return this._k.vacuum(); }
  versionCount() { return this._k.countVersions(); }
}
`,
    probes: {
      snapshotVis: `function pVis(Cls) {
        const st = new Cls();
        const t1 = st.begin(); st.putRecord(t1, 'r1', 'ml', 10);
        const t2 = st.begin(); st.putRecord(t2, 'r2', 'ml', 20); st.commit(t2);
        const tR = st.begin();
        st.commit(t1);
        if (JSON.stringify(st.queryByTag(tR, 'ml')) !== '[{"id":"r2","score":20}]') throw new Error('vis');
        st.commit(tR);
        return true;
      }`,
      writeConflict: `function pWc(Cls) {
        const st = new Cls();
        const t0 = st.begin(); st.putRecord(t0, 'r1', 'ml', 10); st.commit(t0);
        const tA = st.begin();
        const tB = st.begin();
        if (!st.putRecord(tA, 'r1', 'ai', 30)) throw new Error('tA');
        if (st.putRecord(tB, 'r1', 'db', 40) !== false) throw new Error('wc');
        st.commit(tA);
        if (st.deleteRecord(tB, 'r1') !== false) throw new Error('wc del');
        st.abort(tB);
        return true;
      }`,
      halloween: `function pHal(Cls) {
        const st = new Cls();
        const t = st.begin();
        st.putRecord(t, 'a', 'hot', 20);
        st.putRecord(t, 'b', 'hot', 45);
        const n = st.adjustTagScoresWhere(t, 'hot', 50, 15); // 20->35 (<=50!), 45->60
        const res = JSON.stringify(st.queryByTag(t, 'hot'));
        st.commit(t);
        if (n !== 2 || res !== '[{"id":"a","score":35},{"id":"b","score":60}]') throw new Error('hal');
        return true;
      }`,
      vacuumHorizon: `function pVac(Cls) {
        const st = new Cls();
        const t1 = st.begin(); st.putRecord(t1, 'a', 'hot', 1); st.commit(t1);
        const pin = st.pinSnapshot();
        const t2 = st.begin(); st.putRecord(t2, 'a', 'hot', 2); st.commit(t2);
        st.vacuum();
        if (JSON.stringify(st.queryByTagAtSnapshot(pin, 'hot')) !== '[{"id":"a","score":1}]') throw new Error('pin');
        st.unpinSnapshot(pin);
        st.vacuum();
        if (st.versionCount() !== 1) throw new Error('vac');
        return true;
      }`,
    },
  },
];

export const TASKS_MVCC_PART1 = RAW_MVCC_PART1.map(buildMvccTaskVariants);
