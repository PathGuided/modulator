// Tasks 1-5 for tomasulo-store-to-load-forwarding (strictly disjoint from scratch calibration tasks,
// shadow-paging-commits, and aliasing-xor-mutability).

// ---------------------------------------------------------------------------
// Task 1: LSM Memtable Overlay over Frozen SSTable Range & Prefix Index (`lsm-memtable-range-scanner`)
// ---------------------------------------------------------------------------
function buildTask1LsmMemtable() {
  const spec = `Implement \`class TransactionalLsmView\` providing uncommitted KV mutations, unique alias tags, key-range scans, live namespace byte stats, and nested savepoints over an immutable indexed SSTable backing store \`frozenSst\`:

## Entry Model
Each entry has \`{ key: string, namespace: string, aliasTag: string | null, byteSize: number, ttlSec: number }\` (\`byteSize > 0\` and \`ttlSec >= 0\` integers; non-null \`aliasTag\` values are case-sensitively unique across all live entries).

## \`frozenSst\` Methods (no full-table scan method exists on \`frozenSst\`)
- \`frozenSst.getEntry(key)\`: returns committed entry object or \`null\`.
- \`frozenSst.findKeyByAlias(aliasTag)\`: returns committed \`key\` string currently holding non-null \`aliasTag\`, or \`null\`.
- \`frozenSst.scanKeyRange(startKey, endKey)\`: returns committed entries with \`startKey <= entry.key && entry.key <= endKey\` (lexicographic \`<\` / \`>\` comparison).
- \`frozenSst.getBaseNamespaceStats(namespace)\`: returns committed \`{ entryCount, totalBytes }\` for \`namespace\` in \`O(1)\`.
- \`frozenSst.applyCommit({ puts, deletes })\`: atomically applies \`puts\` (entry objects) and \`deletes\` (\`key\` strings); call ONLY inside \`commit()\`.

## \`TransactionalLsmView\` Methods
All reads, uniqueness checks, scans, and stats reflect current uncommitted session state:
- \`constructor(frozenSst)\`
- \`get(key)\`: returns cloned effective entry or \`null\`.
- \`getByAlias(aliasTag)\`: returns cloned effective entry holding non-null \`aliasTag\`, or \`null\`.
- \`put({ key, namespace, aliasTag = null, byteSize, ttlSec })\`:
  - Throws \`Error("INVALID_ENTRY")\` if \`!key || !namespace || !Number.isInteger(byteSize) || byteSize <= 0 || !Number.isInteger(ttlSec) || ttlSec < 0\`.
  - If \`aliasTag !== null\`, throws \`Error("DUPLICATE_ALIAS")\` if any other live effective entry (\`other.key !== key\`) currently holds \`other.aliasTag === aliasTag\`.
  - Stages the entry and returns \`true\`.
- \`resizeAndRenew(key, byteDelta, newTtlSec)\`:
  - Throws \`Error("NOT_FOUND")\` if \`key\` does not exist; computes \`nextBytes = cur.byteSize + byteDelta\`, validates \`nextBytes > 0 && Number.isInteger(newTtlSec) && newTtlSec >= 0\` (else throws \`Error("INVALID_ENTRY")\`), stages updated entry, and returns \`nextBytes\`.
- \`deleteKey(key)\`: if \`key\` exists in effective state, stages its deletion and returns \`true\`; otherwise returns \`false\`.
- \`expireRangeBelowTtl(startKey, endKey, maxTtlSec)\`: deletes every currently live effective entry with \`startKey <= entry.key && entry.key <= endKey && entry.ttlSec <= maxTtlSec\`, returning the integer count of deleted entries.
- \`scanRange(startKey, endKey, namespaceFilter = null)\`: returns cloned live effective entries with \`startKey <= entry.key && entry.key <= endKey\` (and \`entry.namespace === namespaceFilter\` when \`namespaceFilter !== null\`), sorted by \`key\` ascending (\`a.key < b.key ? -1 : a.key > b.key ? 1 : 0\`).
- \`namespaceStats(namespace)\`: returns exact live \`{ entryCount, totalBytes }\` for \`namespace\` by reconciling \`frozenSst.getBaseNamespaceStats(namespace)\` with uncommitted changes.
- \`savepoint()\`: creates a nested savepoint and returns its integer \`spId\`.
- \`rollbackTo(spId)\`: restores uncommitted state to \`spId\` (keeping \`spId\` active, discarding newer savepoints, throwing \`Error("INVALID_SP")\` if \`spId\` is not active) and returns \`true\`.
- \`abort()\`: discards all uncommitted mutations and savepoints and returns \`true\`.
- \`commit()\`: flushes uncommitted \`puts\` and \`deletes\` via \`frozenSst.applyCommit({ puts, deletes })\`, clears savepoints, and returns \`true\`.`;

  function makeBacking(initial, phantom = 5000) {
    const map = new Map();
    for (const r of initial) map.set(r.key, { ...r });
    return {
      getEntry(k) { const r = map.get(k); return r ? { ...r } : null; },
      findKeyByAlias(alias) {
        if (alias === null) return null;
        for (const r of map.values()) if (r.aliasTag === alias) return r.key;
        return null;
      },
      scanKeyRange(lo, hi) {
        return [...map.values()].filter((r) => r.key >= lo && r.key <= hi).map((r) => ({ ...r }));
      },
      getBaseNamespaceStats(ns) {
        let entryCount = phantom;
        let totalBytes = phantom * 256;
        for (const r of map.values()) {
          if (r.namespace === ns) {
            entryCount += 1;
            totalBytes += r.byteSize;
          }
        }
        return { entryCount, totalBytes };
      },
      applyCommit({ puts = [], deletes = [] }) {
        for (const k of deletes) map.delete(k);
        for (const r of puts) map.set(r.key, { ...r });
      },
      _dump() { return [...map.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)); },
    };
  }

  const oracleSource = `class TransactionalLsmView {
  constructor(sst) { this.sst = sst; this.buf = new Map(); this.sps = []; this.seq = 0; }
  get(k) {
    if (this.buf.has(k)) { const e = this.buf.get(k); return e.del ? null : { ...e.rec }; }
    return this.sst.getEntry(k);
  }
  _aliasOwner(alias, ignoreKey = null) {
    if (alias === null) return null;
    for (const [k, e] of this.buf.entries()) {
      if (!e.del && k !== ignoreKey && e.rec.aliasTag === alias) return k;
    }
    const bk = this.sst.findKeyByAlias(alias);
    if (bk !== null && bk !== ignoreKey && !this.buf.has(bk)) return bk;
    return null;
  }
  getByAlias(alias) {
    if (alias === null) return null;
    const owner = this._aliasOwner(alias, null);
    return owner ? this.get(owner) : null;
  }
  put({ key, namespace, aliasTag = null, byteSize, ttlSec }) {
    if (!key || !namespace || !Number.isInteger(byteSize) || byteSize <= 0 || !Number.isInteger(ttlSec) || ttlSec < 0) {
      throw new Error('INVALID_ENTRY');
    }
    if (aliasTag !== null && this._aliasOwner(aliasTag, key) !== null) throw new Error('DUPLICATE_ALIAS');
    this.buf.set(key, { del: false, rec: { key, namespace, aliasTag, byteSize, ttlSec } });
    return true;
  }
  resizeAndRenew(key, byteDelta, newTtlSec) {
    const cur = this.get(key);
    if (!cur) throw new Error('NOT_FOUND');
    const nextBytes = cur.byteSize + byteDelta;
    if (!Number.isInteger(nextBytes) || nextBytes <= 0 || !Number.isInteger(newTtlSec) || newTtlSec < 0) {
      throw new Error('INVALID_ENTRY');
    }
    this.buf.set(key, { del: false, rec: { ...cur, byteSize: nextBytes, ttlSec: newTtlSec } });
    return nextBytes;
  }
  deleteKey(key) {
    if (!this.get(key)) return false;
    this.buf.set(key, { del: true, rec: null });
    return true;
  }
  expireRangeBelowTtl(startKey, endKey, maxTtlSec) {
    const hits = this.scanRange(startKey, endKey, null);
    let c = 0;
    for (const r of hits) {
      if (r.ttlSec <= maxTtlSec) {
        this.buf.set(r.key, { del: true, rec: null });
        c += 1;
      }
    }
    return c;
  }
  scanRange(startKey, endKey, namespaceFilter = null) {
    const out = this.sst.scanKeyRange(startKey, endKey).filter((r) => !this.buf.has(r.key) && (namespaceFilter === null || r.namespace === namespaceFilter));
    for (const e of this.buf.values()) {
      if (!e.del && e.rec.key >= startKey && e.rec.key <= endKey && (namespaceFilter === null || e.rec.namespace === namespaceFilter)) {
        out.push({ ...e.rec });
      }
    }
    return out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  }
  namespaceStats(ns) {
    let { entryCount, totalBytes } = this.sst.getBaseNamespaceStats(ns);
    for (const [k, e] of this.buf.entries()) {
      const old = this.sst.getEntry(k);
      if (old && old.namespace === ns) { entryCount -= 1; totalBytes -= old.byteSize; }
      if (!e.del && e.rec.namespace === ns) { entryCount += 1; totalBytes += e.rec.byteSize; }
    }
    return { entryCount, totalBytes };
  }
  savepoint() {
    const id = ++this.seq;
    const snap = new Map([...this.buf.entries()].map(([k, v]) => [k, v.del ? { del: true, rec: null } : { del: false, rec: { ...v.rec } }]));
    this.sps.push({ id, snap });
    return id;
  }
  rollbackTo(spId) {
    const idx = this.sps.findIndex((s) => s.id === spId);
    if (idx < 0) throw new Error('INVALID_SP');
    this.sps.length = idx + 1;
    this.buf = new Map([...this.sps[idx].snap.entries()].map(([k, v]) => [k, v.del ? { del: true, rec: null } : { del: false, rec: { ...v.rec } }]));
    return true;
  }
  abort() { this.buf.clear(); this.sps.length = 0; return true; }
  commit() {
    const puts = [], deletes = [];
    for (const [k, e] of this.buf.entries()) { if (e.del) deletes.push(k); else puts.push({ ...e.rec }); }
    this.sst.applyCommit({ puts, deletes });
    this.buf.clear(); this.sps.length = 0;
    return true;
  }
}`;

  const OracleClass = new Function(`${oracleSource}; return TransactionalLsmView;`)();
  const naiveDecoySource = oracleSource.replace('!this.buf.has(bk)', 'true');

  function genTrace(rng) {
    const nss = ['AUTH', 'CACHE'];
    const aliases = [null, 'al_1', 'al_2', 'al_3'];
    const init = [
      { key: 'k1', namespace: 'AUTH', aliasTag: 'al_1', byteSize: 120, ttlSec: 30 },
      { key: 'k2', namespace: 'CACHE', aliasTag: 'al_2', byteSize: 80, ttlSec: 10 },
      { key: 'k3', namespace: 'AUTH', aliasTag: null, byteSize: 200, ttlSec: 50 },
    ];
    const ops = [], sps = []; let seq = 0;
    for (let s = 0; s < 36; s++) {
      const p = rng(), k = 'k' + Math.floor(rng() * 5), ns = nss[Math.floor(rng() * 2)], al = aliases[Math.floor(rng() * 4)];
      if (p < 0.22) ops.push(['put', [{ key: k, namespace: ns, aliasTag: al, byteSize: Math.floor(rng() * 240) - 10, ttlSec: Math.floor(rng() * 70) - 5 }]]);
      else if (p < 0.32) ops.push(['resizeAndRenew', [k, Math.floor(rng() * 140) - 70, Math.floor(rng() * 60)]]);
      else if (p < 0.40) ops.push(['deleteKey', [k]]);
      else if (p < 0.48) ops.push(['expireRangeBelowTtl', ['k0', 'k4', 25]]);
      else if (p < 0.56) ops.push(['get', [k]]);
      else if (p < 0.63) ops.push(['getByAlias', [al || 'al_1']]);
      else if (p < 0.72) ops.push(['scanRange', ['k1', 'k4', rng() < 0.5 ? ns : null]]);
      else if (p < 0.81) ops.push(['namespaceStats', [ns]]);
      else if (p < 0.88) { sps.push(++seq); ops.push(['savepoint', []]); }
      else if (p < 0.94) {
        if (sps.length && rng() < 0.8) { const i = Math.floor(rng() * sps.length); const sp = sps[i]; sps.length = i + 1; ops.push(['rollbackTo', [sp]]); }
        else ops.push(['rollbackTo', [999]]);
      } else if (p < 0.97) { sps.length = 0; ops.push(['abort', []]); }
      else { sps.length = 0; ops.push(['commit', []]); }
    }
    return { init, ops };
  }

  return {
    id: 'lsm-memtable-range-scanner',
    className: 'TransactionalLsmView',
    seedOffset: 11,
    spec,
    makeBacking,
    OracleClass,
    oracleSource,
    naiveDecoySource,
    genTrace,
    uniqueMutationMethods: ['put'],
    queryMethods: ['get', 'getByAlias', 'scanRange'],
    aggregateMethods: ['namespaceStats'],
  };
}

// ---------------------------------------------------------------------------
// Task 2: SaaS Subscription ORM Unit-of-Work with Auto-Derived Tier & Unique Domain (`orm-subscription-unique-uow`)
// ---------------------------------------------------------------------------
function buildTask2SubscriptionOrm() {
  const spec = `Implement \`class SubscriptionUnitOfWork\` providing uncommitted SaaS tenant mutations, case-insensitive unique \`domainSlug\` enforcement, automatic plan-tier derivation, seat-range queries, live MRR summaries, and nested savepoints over \`baseSubRepo\`:

## Subscription Model
Each subscription has \`{ subId: string, domainSlug: string, seats: number, addOnCents: number, paused: boolean, planTier: "STARTER" | "GROWTH" | "ENTERPRISE", mrrCents: number }\`:
- \`seats >= 1\` and \`addOnCents >= 0\` are integers.
- \`planTier\` is always derived from \`seats\`: \`seats >= 50 ? "ENTERPRISE" : seats >= 10 ? "GROWTH" : "STARTER"\`.
- \`mrrCents\` is always derived as \`paused ? 0 : (seats * 2000 + addOnCents)\`.
- \`domainSlug.toLowerCase()\` must be unique across all existing subscriptions (paused or active).

## \`baseSubRepo\` Methods (no full-table iteration exists on \`baseSubRepo\`)
- \`baseSubRepo.getById(subId)\`: returns committed subscription or \`null\`.
- \`baseSubRepo.findIdByDomainLower(domainLower)\`: returns committed \`subId\` with \`domainSlug.toLowerCase() === domainLower\`, or \`null\`.
- \`baseSubRepo.queryByTierMinSeats(planTier, minSeats)\`: returns committed subscriptions with \`sub.planTier === planTier && sub.seats >= minSeats\`.
- \`baseSubRepo.getBaseTierSummary(planTier)\`: returns committed \`{ subCount, totalSeats, totalMrrCents }\` for \`planTier\` in \`O(1)\`.
- \`baseSubRepo.applyCommit({ puts, deletes })\`: atomically applies \`puts\` and \`deletes\`; call ONLY inside \`commit()\`.

## \`SubscriptionUnitOfWork\` Methods
- \`constructor(baseSubRepo)\`
- \`get(subId)\`: returns cloned effective subscription or \`null\`.
- \`findByDomain(domainSlug)\`: returns cloned effective subscription matching \`domainSlug.toLowerCase()\`, or \`null\`.
- \`upsertSubscription({ subId, domainSlug, seats, addOnCents = 0, paused = false })\`:
  - Throws \`Error("INVALID_SUB")\` if \`!subId || !domainSlug || !Number.isInteger(seats) || seats < 1 || !Number.isInteger(addOnCents) || addOnCents < 0\`.
  - Throws \`Error("DUPLICATE_DOMAIN")\` if another effective subscription (\`other.subId !== subId\`) has \`other.domainSlug.toLowerCase() === domainSlug.toLowerCase()\`.
  - Derives \`planTier\` and \`mrrCents\`, stages the record, and returns \`planTier\`.
- \`adjustSeats(subId, seatDelta)\`: throws \`Error("NOT_FOUND")\` if missing; computes \`nextSeats = cur.seats + seatDelta\` (throwing \`Error("INVALID_SUB")\` if \`nextSeats < 1\`), re-derives \`planTier\` and \`mrrCents\`, stages updated record, and returns \`nextSeats\`.
- \`pauseTierAtOrBelowSeats(planTier, maxSeats)\`: sets \`paused = true\` (recomputing \`mrrCents = 0\`) on every currently unpaused effective subscription in \`planTier\` with \`seats <= maxSeats\`, returning the count of newly paused subscriptions.
- \`cancelSubscription(subId)\`: if \`subId\` exists, stages deletion and returns \`true\`; else returns \`false\`.
- \`queryTier(planTier, minSeats)\`: returns cloned effective subscriptions in \`planTier\` with \`seats >= minSeats\`, sorted by \`mrrCents\` descending then \`subId\` ascending.
- \`tierSummary(planTier)\`: returns exact live \`{ subCount, totalSeats, totalMrrCents }\` for \`planTier\` by reconciling \`baseSubRepo.getBaseTierSummary(planTier)\` with uncommitted mutations (including subscriptions whose \`planTier\` changed when \`seats\` changed).
- \`savepoint()\`, \`rollbackTo(spId)\` (keeps \`spId\` active, invalidates newer, throws \`Error("INVALID_SP")\` if inactive, returns \`true\`), \`abort()\` (returns \`true\`), \`commit()\` (returns \`true\`).`;

  const derive = ({ subId, domainSlug, seats, addOnCents = 0, paused = false }) => {
    const p = Boolean(paused);
    const planTier = seats >= 50 ? 'ENTERPRISE' : seats >= 10 ? 'GROWTH' : 'STARTER';
    const mrrCents = p ? 0 : seats * 2000 + addOnCents;
    return { subId, domainSlug, seats, addOnCents, paused: p, planTier, mrrCents };
  };

  function makeBacking(initial, phantom = 5000) {
    const map = new Map();
    for (const r of initial) map.set(r.subId, derive(r));
    return {
      getById(id) { const r = map.get(id); return r ? { ...r } : null; },
      findIdByDomainLower(dl) {
        for (const r of map.values()) if (r.domainSlug.toLowerCase() === dl) return r.subId;
        return null;
      },
      queryByTierMinSeats(tier, minS) {
        return [...map.values()].filter((r) => r.planTier === tier && r.seats >= minS).map((r) => ({ ...r }));
      },
      getBaseTierSummary(tier) {
        let subCount = phantom, totalSeats = phantom * 15, totalMrrCents = phantom * 30000;
        for (const r of map.values()) {
          if (r.planTier === tier) { subCount += 1; totalSeats += r.seats; totalMrrCents += r.mrrCents; }
        }
        return { subCount, totalSeats, totalMrrCents };
      },
      applyCommit({ puts = [], deletes = [] }) {
        for (const id of deletes) map.delete(id);
        for (const r of puts) map.set(r.subId, { ...r });
      },
      _dump() { return [...map.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)); },
    };
  }

  const oracleSource = `class SubscriptionUnitOfWork {
  constructor(repo) { this.repo = repo; this.buf = new Map(); this.sps = []; this.seq = 0; }
  _mk({ subId, domainSlug, seats, addOnCents = 0, paused = false }) {
    const p = Boolean(paused);
    const planTier = seats >= 50 ? 'ENTERPRISE' : seats >= 10 ? 'GROWTH' : 'STARTER';
    const mrrCents = p ? 0 : seats * 2000 + addOnCents;
    return { subId, domainSlug, seats, addOnCents, paused: p, planTier, mrrCents };
  }
  get(id) {
    if (this.buf.has(id)) { const e = this.buf.get(id); return e.del ? null : { ...e.rec }; }
    return this.repo.getById(id);
  }
  _domOwner(dl, ignoreId = null) {
    for (const [id, e] of this.buf.entries()) {
      if (!e.del && id !== ignoreId && e.rec.domainSlug.toLowerCase() === dl) return id;
    }
    const bid = this.repo.findIdByDomainLower(dl);
    if (bid !== null && bid !== ignoreId && !this.buf.has(bid)) return bid;
    return null;
  }
  findByDomain(domainSlug) {
    const owner = this._domOwner(String(domainSlug).toLowerCase(), null);
    return owner ? this.get(owner) : null;
  }
  upsertSubscription({ subId, domainSlug, seats, addOnCents = 0, paused = false }) {
    if (!subId || !domainSlug || !Number.isInteger(seats) || seats < 1 || !Number.isInteger(addOnCents) || addOnCents < 0) {
      throw new Error('INVALID_SUB');
    }
    if (this._domOwner(domainSlug.toLowerCase(), subId) !== null) throw new Error('DUPLICATE_DOMAIN');
    const rec = this._mk({ subId, domainSlug, seats, addOnCents, paused });
    this.buf.set(subId, { del: false, rec });
    return rec.planTier;
  }
  adjustSeats(subId, seatDelta) {
    const cur = this.get(subId);
    if (!cur) throw new Error('NOT_FOUND');
    const nextSeats = cur.seats + seatDelta;
    if (!Number.isInteger(nextSeats) || nextSeats < 1) throw new Error('INVALID_SUB');
    const rec = this._mk({ ...cur, seats: nextSeats });
    this.buf.set(subId, { del: false, rec });
    return nextSeats;
  }
  pauseTierAtOrBelowSeats(planTier, maxSeats) {
    const hits = this.queryTier(planTier, 1);
    let c = 0;
    for (const r of hits) {
      if (!r.paused && r.seats <= maxSeats) {
        this.buf.set(r.subId, { del: false, rec: this._mk({ ...r, paused: true }) });
        c += 1;
      }
    }
    return c;
  }
  cancelSubscription(subId) {
    if (!this.get(subId)) return false;
    this.buf.set(subId, { del: true, rec: null });
    return true;
  }
  queryTier(planTier, minSeats) {
    const out = this.repo.queryByTierMinSeats(planTier, minSeats).filter((r) => !this.buf.has(r.subId));
    for (const e of this.buf.values()) {
      if (!e.del && e.rec.planTier === planTier && e.rec.seats >= minSeats) out.push({ ...e.rec });
    }
    return out.sort((a, b) => (b.mrrCents - a.mrrCents) || (a.subId < b.subId ? -1 : a.subId > b.subId ? 1 : 0));
  }
  tierSummary(planTier) {
    let { subCount, totalSeats, totalMrrCents } = this.repo.getBaseTierSummary(planTier);
    for (const [id, e] of this.buf.entries()) {
      const old = this.repo.getById(id);
      if (old && old.planTier === planTier) { subCount -= 1; totalSeats -= old.seats; totalMrrCents -= old.mrrCents; }
      if (!e.del && e.rec.planTier === planTier) { subCount += 1; totalSeats += e.rec.seats; totalMrrCents += e.rec.mrrCents; }
    }
    return { subCount, totalSeats, totalMrrCents };
  }
  savepoint() {
    const id = ++this.seq;
    const snap = new Map([...this.buf.entries()].map(([k, v]) => [k, v.del ? { del: true, rec: null } : { del: false, rec: { ...v.rec } }]));
    this.sps.push({ id, snap });
    return id;
  }
  rollbackTo(spId) {
    const idx = this.sps.findIndex((s) => s.id === spId);
    if (idx < 0) throw new Error('INVALID_SP');
    this.sps.length = idx + 1;
    this.buf = new Map([...this.sps[idx].snap.entries()].map(([k, v]) => [k, v.del ? { del: true, rec: null } : { del: false, rec: { ...v.rec } }]));
    return true;
  }
  abort() { this.buf.clear(); this.sps.length = 0; return true; }
  commit() {
    const puts = [], deletes = [];
    for (const [id, e] of this.buf.entries()) { if (e.del) deletes.push(id); else puts.push({ ...e.rec }); }
    this.repo.applyCommit({ puts, deletes });
    this.buf.clear(); this.sps.length = 0;
    return true;
  }
}`;

  const OracleClass = new Function(`${oracleSource}; return SubscriptionUnitOfWork;`)();
  const naiveDecoySource = oracleSource.replace('.filter((r) => !this.buf.has(r.subId))', '');

  function genTrace(rng) {
    const doms = ['Acme.io', 'acme.IO', 'Beta.dev', 'Core.ai', 'Delta.co'];
    const tiers = ['STARTER', 'GROWTH', 'ENTERPRISE'];
    const init = [
      { subId: 't0', domainSlug: 'Acme.io', seats: 8, addOnCents: 500, paused: false },
      { subId: 't1', domainSlug: 'Beta.dev', seats: 20, addOnCents: 0, paused: false },
      { subId: 't2', domainSlug: 'Core.ai', seats: 60, addOnCents: 5000, paused: true },
    ];
    const ops = [], sps = []; let seq = 0;
    for (let s = 0; s < 36; s++) {
      const p = rng(), id = 't' + Math.floor(rng() * 5), dom = doms[Math.floor(rng() * 5)], tr = tiers[Math.floor(rng() * 3)];
      if (p < 0.22) ops.push(['upsertSubscription', [{ subId: id, domainSlug: dom, seats: Math.floor(rng() * 65) - 2, addOnCents: Math.floor(rng() * 1000), paused: rng() < 0.25 }]]);
      else if (p < 0.34) ops.push(['adjustSeats', [id, Math.floor(rng() * 45) - 20]]);
      else if (p < 0.43) ops.push(['pauseTierAtOrBelowSeats', [tr, 25]]);
      else if (p < 0.51) ops.push(['cancelSubscription', [id]]);
      else if (p < 0.58) ops.push(['get', [id]]);
      else if (p < 0.65) ops.push(['findByDomain', [dom]]);
      else if (p < 0.73) ops.push(['queryTier', [tr, 5]]);
      else if (p < 0.81) ops.push(['tierSummary', [tr]]);
      else if (p < 0.88) { sps.push(++seq); ops.push(['savepoint', []]); }
      else if (p < 0.94) {
        if (sps.length && rng() < 0.8) { const i = Math.floor(rng() * sps.length); const sp = sps[i]; sps.length = i + 1; ops.push(['rollbackTo', [sp]]); }
        else ops.push(['rollbackTo', [999]]);
      } else if (p < 0.97) { sps.length = 0; ops.push(['abort', []]); }
      else { sps.length = 0; ops.push(['commit', []]); }
    }
    return { init, ops };
  }

  return {
    id: 'orm-subscription-unique-uow',
    className: 'SubscriptionUnitOfWork',
    seedOffset: 22,
    spec,
    makeBacking,
    OracleClass,
    oracleSource,
    naiveDecoySource,
    genTrace,
    uniqueMutationMethods: ['upsertSubscription'],
    queryMethods: ['get', 'findByDomain', 'queryTier'],
    aggregateMethods: ['tierSummary'],
  };
}

// ---------------------------------------------------------------------------
// Task 3: Exchange Limit Order Book Session Overlay (`savepoint-orderbook-overlay`)
// ---------------------------------------------------------------------------
function buildTask3OrderBookOverlay() {
  const spec = `Implement \`class StagedOrderBookSession\` providing buffered limit-order staging, unique active \`clientRef\` checks, price-time book top-K queries, live side notional depth totals, and nested savepoints over \`baseBookIndex\`:

## Order Model
Each resting order has \`{ orderId: string, clientRef: string, side: "BUY" | "SELL", priceTicks: number, openLots: number }\` (\`priceTicks >= 1\` and \`openLots >= 1\` integers; \`clientRef\` must be unique across all currently live orders).

## \`baseBookIndex\` Methods (no full-table scan method exists on \`baseBookIndex\`)
- \`baseBookIndex.getOrder(orderId)\`: returns committed order or \`null\`.
- \`baseBookIndex.findOrderByClientRef(clientRef)\`: returns committed \`orderId\` currently holding \`clientRef\`, or \`null\`.
- \`baseBookIndex.querySideOrders(side)\`: returns all committed resting orders on \`side\`.
- \`baseBookIndex.getBaseSideStats(side)\`: returns committed \`{ orderCount, totalLots, totalNotional }\` for \`side\` in \`O(1)\` (where each order contributes \`priceTicks * openLots\` to \`totalNotional\`).
- \`baseBookIndex.applyCommit({ puts, deletes })\`: atomically applies \`puts\` and \`deletes\`; call ONLY inside \`commit()\`.

## \`StagedOrderBookSession\` Methods
- \`constructor(baseBookIndex)\`
- \`get(orderId)\`: returns cloned effective order or \`null\`.
- \`placeOrReplace({ orderId, clientRef, side, priceTicks, openLots })\`:
  - Throws \`Error("INVALID_ORDER")\` if \`!orderId || !clientRef || (side !== "BUY" && side !== "SELL") || !Number.isInteger(priceTicks) || priceTicks < 1 || !Number.isInteger(openLots) || openLots < 1\`.
  - Throws \`Error("DUPLICATE_REF")\` if another live effective order (\`other.orderId !== orderId\`) holds \`other.clientRef === clientRef\`.
  - Stages order and returns \`true\`.
- \`amendOrder(orderId, newPriceTicks, lotsDelta)\`: throws \`Error("NOT_FOUND")\` if missing; computes \`nextLots = cur.openLots + lotsDelta\`; if \`!Number.isInteger(newPriceTicks) || newPriceTicks < 1 || !Number.isInteger(nextLots) || nextLots < 0\` throws \`Error("INVALID_ORDER")\`; if \`nextLots === 0\`, stages deletion of \`orderId\` and returns \`0\`; otherwise stages updated \`priceTicks = newPriceTicks, openLots = nextLots\` and returns \`nextLots\`.
- \`cancelOrder(orderId)\`: if live, stages deletion and returns \`true\`; else returns \`false\`.
- \`cancelWorseThan(side, limitTicks)\`: for \`side === "BUY"\`, cancels every live \`BUY\` order with \`priceTicks < limitTicks\`; for \`side === "SELL"\`, cancels every live \`SELL\` order with \`priceTicks > limitTicks\`; returns the integer count of cancelled orders.
- \`topOfBook(side, k)\`: returns up to \`k\` (\`k >= 0\`) cloned live orders on \`side\`, sorted for \`"BUY"\` by \`priceTicks\` descending then \`orderId\` ascending, and for \`"SELL"\` by \`priceTicks\` ascending then \`orderId\` ascending.
- \`sideStats(side)\`: returns exact live \`{ orderCount, totalLots, totalNotional }\` for \`side\` by reconciling \`baseBookIndex.getBaseSideStats(side)\` with uncommitted mutations (including orders whose \`side\` changed via \`placeOrReplace\`).
- \`savepoint()\`, \`rollbackTo(spId)\` (keeps \`spId\` active, invalidates newer, throws \`Error("INVALID_SP")\` if inactive, returns \`true\`), \`abort()\` (returns \`true\`), \`commit()\` (returns \`true\`).`;

  function makeBacking(initial, phantom = 5000) {
    const map = new Map();
    for (const r of initial) map.set(r.orderId, { ...r });
    return {
      getOrder(id) { const r = map.get(id); return r ? { ...r } : null; },
      findOrderByClientRef(ref) {
        for (const r of map.values()) if (r.clientRef === ref) return r.orderId;
        return null;
      },
      querySideOrders(side) {
        return [...map.values()].filter((r) => r.side === side).map((r) => ({ ...r }));
      },
      getBaseSideStats(side) {
        let orderCount = phantom, totalLots = phantom * 10, totalNotional = phantom * 1000;
        for (const r of map.values()) {
          if (r.side === side) { orderCount += 1; totalLots += r.openLots; totalNotional += r.priceTicks * r.openLots; }
        }
        return { orderCount, totalLots, totalNotional };
      },
      applyCommit({ puts = [], deletes = [] }) {
        for (const id of deletes) map.delete(id);
        for (const r of puts) map.set(r.orderId, { ...r });
      },
      _dump() { return [...map.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)); },
    };
  }

  const oracleSource = `class StagedOrderBookSession {
  constructor(book) { this.book = book; this.buf = new Map(); this.sps = []; this.seq = 0; }
  get(id) {
    if (this.buf.has(id)) { const e = this.buf.get(id); return e.del ? null : { ...e.rec }; }
    return this.book.getOrder(id);
  }
  _refOwner(ref, ignoreId = null) {
    for (const [id, e] of this.buf.entries()) {
      if (!e.del && id !== ignoreId && e.rec.clientRef === ref) return id;
    }
    const bid = this.book.findOrderByClientRef(ref);
    if (bid !== null && bid !== ignoreId && !this.buf.has(bid)) return bid;
    return null;
  }
  placeOrReplace({ orderId, clientRef, side, priceTicks, openLots }) {
    if (!orderId || !clientRef || (side !== 'BUY' && side !== 'SELL') || !Number.isInteger(priceTicks) || priceTicks < 1 || !Number.isInteger(openLots) || openLots < 1) {
      throw new Error('INVALID_ORDER');
    }
    if (this._refOwner(clientRef, orderId) !== null) throw new Error('DUPLICATE_REF');
    this.buf.set(orderId, { del: false, rec: { orderId, clientRef, side, priceTicks, openLots } });
    return true;
  }
  amendOrder(orderId, newPriceTicks, lotsDelta) {
    const cur = this.get(orderId);
    if (!cur) throw new Error('NOT_FOUND');
    const nextLots = cur.openLots + lotsDelta;
    if (!Number.isInteger(newPriceTicks) || newPriceTicks < 1 || !Number.isInteger(nextLots) || nextLots < 0) {
      throw new Error('INVALID_ORDER');
    }
    if (nextLots === 0) {
      this.buf.set(orderId, { del: true, rec: null });
      return 0;
    }
    this.buf.set(orderId, { del: false, rec: { ...cur, priceTicks: newPriceTicks, openLots: nextLots } });
    return nextLots;
  }
  cancelOrder(orderId) {
    if (!this.get(orderId)) return false;
    this.buf.set(orderId, { del: true, rec: null });
    return true;
  }
  _allSide(side) {
    const out = this.book.querySideOrders(side).filter((r) => !this.buf.has(r.orderId));
    for (const e of this.buf.values()) {
      if (!e.del && e.rec.side === side) out.push({ ...e.rec });
    }
    return out;
  }
  cancelWorseThan(side, limitTicks) {
    const list = this._allSide(side);
    let c = 0;
    for (const r of list) {
      const worse = side === 'BUY' ? r.priceTicks < limitTicks : r.priceTicks > limitTicks;
      if (worse) {
        this.buf.set(r.orderId, { del: true, rec: null });
        c += 1;
      }
    }
    return c;
  }
  topOfBook(side, k) {
    const list = this._allSide(side);
    list.sort((a, b) => {
      const dp = side === 'BUY' ? b.priceTicks - a.priceTicks : a.priceTicks - b.priceTicks;
      return dp || (a.orderId < b.orderId ? -1 : a.orderId > b.orderId ? 1 : 0);
    });
    return list.slice(0, Math.max(0, k));
  }
  sideStats(side) {
    let { orderCount, totalLots, totalNotional } = this.book.getBaseSideStats(side);
    for (const [id, e] of this.buf.entries()) {
      const old = this.book.getOrder(id);
      if (old && old.side === side) { orderCount -= 1; totalLots -= old.openLots; totalNotional -= old.priceTicks * old.openLots; }
      if (!e.del && e.rec.side === side) { orderCount += 1; totalLots += e.rec.openLots; totalNotional += e.rec.priceTicks * e.rec.openLots; }
    }
    return { orderCount, totalLots, totalNotional };
  }
  savepoint() {
    const id = ++this.seq;
    const snap = new Map([...this.buf.entries()].map(([k, v]) => [k, v.del ? { del: true, rec: null } : { del: false, rec: { ...v.rec } }]));
    this.sps.push({ id, snap });
    return id;
  }
  rollbackTo(spId) {
    const idx = this.sps.findIndex((s) => s.id === spId);
    if (idx < 0) throw new Error('INVALID_SP');
    this.sps.length = idx + 1;
    this.buf = new Map([...this.sps[idx].snap.entries()].map(([k, v]) => [k, v.del ? { del: true, rec: null } : { del: false, rec: { ...v.rec } }]));
    return true;
  }
  abort() { this.buf.clear(); this.sps.length = 0; return true; }
  commit() {
    const puts = [], deletes = [];
    for (const [id, e] of this.buf.entries()) { if (e.del) deletes.push(id); else puts.push({ ...e.rec }); }
    this.book.applyCommit({ puts, deletes });
    this.buf.clear(); this.sps.length = 0;
    return true;
  }
}`;

  const OracleClass = new Function(`${oracleSource}; return StagedOrderBookSession;`)();
  const naiveDecoySource = oracleSource.replace('!this.buf.has(bid)', 'true');

  function genTrace(rng) {
    const sides = ['BUY', 'SELL'];
    const refs = ['cr_1', 'cr_2', 'cr_3', 'cr_4'];
    const init = [
      { orderId: 'o0', clientRef: 'cr_1', side: 'BUY', priceTicks: 100, openLots: 5 },
      { orderId: 'o1', clientRef: 'cr_2', side: 'SELL', priceTicks: 105, openLots: 8 },
      { orderId: 'o2', clientRef: 'cr_3', side: 'BUY', priceTicks: 98, openLots: 4 },
    ];
    const ops = [], sps = []; let seq = 0;
    for (let s = 0; s < 36; s++) {
      const p = rng(), id = 'o' + Math.floor(rng() * 5), ref = refs[Math.floor(rng() * 4)], sd = sides[Math.floor(rng() * 2)];
      if (p < 0.22) ops.push(['placeOrReplace', [{ orderId: id, clientRef: ref, side: sd, priceTicks: 95 + Math.floor(rng() * 15), openLots: Math.floor(rng() * 10) }]]);
      else if (p < 0.34) ops.push(['amendOrder', [id, 95 + Math.floor(rng() * 15), Math.floor(rng() * 9) - 5]]);
      else if (p < 0.42) ops.push(['cancelOrder', [id]]);
      else if (p < 0.50) ops.push(['cancelWorseThan', [sd, 101]]);
      else if (p < 0.58) ops.push(['get', [id]]);
      else if (p < 0.70) ops.push(['topOfBook', [sd, 3]]);
      else if (p < 0.80) ops.push(['sideStats', [sd]]);
      else if (p < 0.88) { sps.push(++seq); ops.push(['savepoint', []]); }
      else if (p < 0.94) {
        if (sps.length && rng() < 0.8) { const i = Math.floor(rng() * sps.length); const sp = sps[i]; sps.length = i + 1; ops.push(['rollbackTo', [sp]]); }
        else ops.push(['rollbackTo', [999]]);
      } else if (p < 0.97) { sps.length = 0; ops.push(['abort', []]); }
      else { sps.length = 0; ops.push(['commit', []]); }
    }
    return { init, ops };
  }

  return {
    id: 'savepoint-orderbook-overlay',
    className: 'StagedOrderBookSession',
    seedOffset: 33,
    spec,
    makeBacking,
    OracleClass,
    oracleSource,
    naiveDecoySource,
    genTrace,
    uniqueMutationMethods: ['placeOrReplace'],
    queryMethods: ['get', 'topOfBook'],
    aggregateMethods: ['sideStats'],
  };
}

// ---------------------------------------------------------------------------
// Task 4: Optimistic GraphQL Feed Store with Cursor Pagination & Unique Permalink (`graphql-optimistic-feed-store`)
// ---------------------------------------------------------------------------
function buildTask4GraphqlFeedStore() {
  const spec = `Implement \`class OptimisticPostCache\` providing optimistic client-side post mutations, unique \`permalink\` enforcement across non-archived posts, cursor-paginated channel feeds, live channel engagement rollups, and nested savepoints over \`committedFeedStore\`:

## Post Model
Each post has \`{ postId: string, channel: string, permalink: string, score: number, archived: boolean }\` (\`score\` is any signed integer; \`permalink\` is case-sensitively unique across all currently **non-archived** posts — archived posts do not hold permalink exclusivity).

## \`committedFeedStore\` Methods (no full-table iteration exists on \`committedFeedStore\`)
- \`committedFeedStore.getPost(postId)\`: returns committed post or \`null\`.
- \`committedFeedStore.findActivePostByPermalink(permalink)\`: returns committed \`postId\` currently having \`!archived && post.permalink === permalink\`, or \`null\`.
- \`committedFeedStore.queryChannelActive(channel)\`: returns all committed non-archived posts in \`channel\`.
- \`committedFeedStore.getBaseChannelRollup(channel)\`: returns committed \`{ totalPosts, activePosts, activeScoreSum }\` for \`channel\` in \`O(1)\` (\`totalPosts\` counts both active and archived posts in \`channel\`; \`activePosts\` and \`activeScoreSum\` count only \`!archived\` posts in \`channel\`).
- \`committedFeedStore.applyCommit({ puts, deletes })\`: atomically applies \`puts\` and \`deletes\`; call ONLY inside \`commit()\`.

## \`OptimisticPostCache\` Methods
- \`constructor(committedFeedStore)\`
- \`get(postId)\`: returns cloned effective post or \`null\`.
- \`upsertPost({ postId, channel, permalink, score, archived = false })\`:
  - Throws \`Error("INVALID_POST")\` if \`!postId || !channel || !permalink || !Number.isInteger(score)\`.
  - If \`!archived\`, throws \`Error("PERMALINK_TAKEN")\` if any other effective non-archived post (\`other.postId !== postId && !other.archived\`) currently has \`other.permalink === permalink\`.
  - Stages post and returns \`true\`.
- \`votePost(postId, delta)\`: throws \`Error("NOT_FOUND")\` if missing or \`Error("IS_ARCHIVED")\` if \`cur.archived === true\`; updates \`score = cur.score + delta\` and returns new \`score\`.
- \`setArchived(postId, archivedFlag)\`: throws \`Error("NOT_FOUND")\` if missing; when unarchiving (\`archivedFlag === false\`) validates \`PERMALINK_TAKEN\`; updates \`archived = Boolean(archivedFlag)\` and returns \`true\`.
- \`archiveChannelBelowScore(channel, minScore)\`: sets \`archived = true\` on every currently non-archived effective post in \`channel\` with \`score < minScore\`, returning the count of newly archived posts.
- \`deletePost(postId)\`: if present, stages deletion and returns \`true\`; else returns \`false\`.
- \`queryFeedPage(channel, afterPostId, limit)\`: orders all currently non-archived effective posts in \`channel\` by \`score\` descending then \`postId\` ascending; if \`afterPostId !== null\`, locates \`afterPostId\` in that ordered list (if \`afterPostId\` is not found in that ordered list, returns \`[]\`, otherwise starts immediately after \`afterPostId\`); returns up to \`limit\` (\`limit >= 0\`) cloned posts.
- \`channelRollup(channel)\`: returns exact live \`{ totalPosts, activePosts, activeScoreSum }\` for \`channel\` by reconciling \`committedFeedStore.getBaseChannelRollup(channel)\` with uncommitted mutations.
- \`savepoint()\`, \`rollbackTo(spId)\` (keeps \`spId\` active, invalidates newer, throws \`Error("INVALID_SP")\` if inactive, returns \`true\`), \`abort()\` (returns \`true\`), \`commit()\` (returns \`true\`).`;

  function makeBacking(initial, phantom = 5000) {
    const map = new Map();
    for (const r of initial) map.set(r.postId, { ...r });
    return {
      getPost(id) { const r = map.get(id); return r ? { ...r } : null; },
      findActivePostByPermalink(slug) {
        for (const r of map.values()) if (!r.archived && r.permalink === slug) return r.postId;
        return null;
      },
      queryChannelActive(ch) {
        return [...map.values()].filter((r) => !r.archived && r.channel === ch).map((r) => ({ ...r }));
      },
      getBaseChannelRollup(ch) {
        let totalPosts = phantom, activePosts = phantom - 500, activeScoreSum = phantom * 12;
        for (const r of map.values()) {
          if (r.channel === ch) {
            totalPosts += 1;
            if (!r.archived) { activePosts += 1; activeScoreSum += r.score; }
          }
        }
        return { totalPosts, activePosts, activeScoreSum };
      },
      applyCommit({ puts = [], deletes = [] }) {
        for (const id of deletes) map.delete(id);
        for (const r of puts) map.set(r.postId, { ...r });
      },
      _dump() { return [...map.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)); },
    };
  }

  const oracleSource = `class OptimisticPostCache {
  constructor(store) { this.store = store; this.buf = new Map(); this.sps = []; this.seq = 0; }
  get(id) {
    if (this.buf.has(id)) { const e = this.buf.get(id); return e.del ? null : { ...e.rec }; }
    return this.store.getPost(id);
  }
  _slugOwner(slug, ignoreId = null) {
    for (const [id, e] of this.buf.entries()) {
      if (!e.del && id !== ignoreId && !e.rec.archived && e.rec.permalink === slug) return id;
    }
    const bid = this.store.findActivePostByPermalink(slug);
    if (bid !== null && bid !== ignoreId && !this.buf.has(bid)) return bid;
    return null;
  }
  upsertPost({ postId, channel, permalink, score, archived = false }) {
    if (!postId || !channel || !permalink || !Number.isInteger(score)) throw new Error('INVALID_POST');
    const arch = Boolean(archived);
    if (!arch && this._slugOwner(permalink, postId) !== null) throw new Error('PERMALINK_TAKEN');
    this.buf.set(postId, { del: false, rec: { postId, channel, permalink, score, archived: arch } });
    return true;
  }
  votePost(postId, delta) {
    const cur = this.get(postId);
    if (!cur) throw new Error('NOT_FOUND');
    if (cur.archived) throw new Error('IS_ARCHIVED');
    const next = cur.score + delta;
    this.buf.set(postId, { del: false, rec: { ...cur, score: next } });
    return next;
  }
  setArchived(postId, archivedFlag) {
    const cur = this.get(postId);
    if (!cur) throw new Error('NOT_FOUND');
    return this.upsertPost({ ...cur, archived: Boolean(archivedFlag) });
  }
  _activeList(channel) {
    const out = this.store.queryChannelActive(channel).filter((r) => !this.buf.has(r.postId));
    for (const e of this.buf.values()) {
      if (!e.del && !e.rec.archived && e.rec.channel === channel) out.push({ ...e.rec });
    }
    return out.sort((a, b) => (b.score - a.score) || (a.postId < b.postId ? -1 : a.postId > b.postId ? 1 : 0));
  }
  archiveChannelBelowScore(channel, minScore) {
    const act = this._activeList(channel);
    let c = 0;
    for (const r of act) {
      if (r.score < minScore) {
        this.buf.set(r.postId, { del: false, rec: { ...r, archived: true } });
        c += 1;
      }
    }
    return c;
  }
  deletePost(postId) {
    if (!this.get(postId)) return false;
    this.buf.set(postId, { del: true, rec: null });
    return true;
  }
  queryFeedPage(channel, afterPostId, limit) {
    const list = this._activeList(channel);
    let start = 0;
    if (afterPostId !== null) {
      const idx = list.findIndex((r) => r.postId === afterPostId);
      if (idx < 0) return [];
      start = idx + 1;
    }
    return list.slice(start, start + Math.max(0, limit));
  }
  channelRollup(channel) {
    let { totalPosts, activePosts, activeScoreSum } = this.store.getBaseChannelRollup(channel);
    for (const [id, e] of this.buf.entries()) {
      const old = this.store.getPost(id);
      if (old && old.channel === channel) {
        totalPosts -= 1;
        if (!old.archived) { activePosts -= 1; activeScoreSum -= old.score; }
      }
      if (!e.del && e.rec.channel === channel) {
        totalPosts += 1;
        if (!e.rec.archived) { activePosts += 1; activeScoreSum += e.rec.score; }
      }
    }
    return { totalPosts, activePosts, activeScoreSum };
  }
  savepoint() {
    const id = ++this.seq;
    const snap = new Map([...this.buf.entries()].map(([k, v]) => [k, v.del ? { del: true, rec: null } : { del: false, rec: { ...v.rec } }]));
    this.sps.push({ id, snap });
    return id;
  }
  rollbackTo(spId) {
    const idx = this.sps.findIndex((s) => s.id === spId);
    if (idx < 0) throw new Error('INVALID_SP');
    this.sps.length = idx + 1;
    this.buf = new Map([...this.sps[idx].snap.entries()].map(([k, v]) => [k, v.del ? { del: true, rec: null } : { del: false, rec: { ...v.rec } }]));
    return true;
  }
  abort() { this.buf.clear(); this.sps.length = 0; return true; }
  commit() {
    const puts = [], deletes = [];
    for (const [id, e] of this.buf.entries()) { if (e.del) deletes.push(id); else puts.push({ ...e.rec }); }
    this.store.applyCommit({ puts, deletes });
    this.buf.clear(); this.sps.length = 0;
    return true;
  }
}`;

  const OracleClass = new Function(`${oracleSource}; return OptimisticPostCache;`)();
  const naiveDecoySource = oracleSource.replace('.filter((r) => !this.buf.has(r.postId))', '');

  function genTrace(rng) {
    const chs = ['ENG', 'NEWS'];
    const slugs = ['sl-a', 'sl-b', 'sl-c', 'sl-d'];
    const init = [
      { postId: 'p0', channel: 'ENG', permalink: 'sl-a', score: 15, archived: false },
      { postId: 'p1', channel: 'ENG', permalink: 'sl-b', score: 4, archived: false },
      { postId: 'p2', channel: 'NEWS', permalink: 'sl-a', score: -2, archived: true },
    ];
    const ops = [], sps = []; let seq = 0;
    for (let s = 0; s < 36; s++) {
      const p = rng(), id = 'p' + Math.floor(rng() * 5), ch = chs[Math.floor(rng() * 2)], sl = slugs[Math.floor(rng() * 4)];
      if (p < 0.20) ops.push(['upsertPost', [{ postId: id, channel: ch, permalink: sl, score: Math.floor(rng() * 40) - 10, archived: rng() < 0.25 }]]);
      else if (p < 0.32) ops.push(['votePost', [id, Math.floor(rng() * 21) - 10]]);
      else if (p < 0.41) ops.push(['setArchived', [id, rng() < 0.5]]);
      else if (p < 0.49) ops.push(['archiveChannelBelowScore', [ch, 5]]);
      else if (p < 0.56) ops.push(['deletePost', [id]]);
      else if (p < 0.62) ops.push(['get', [id]]);
      else if (p < 0.72) ops.push(['queryFeedPage', [ch, rng() < 0.4 ? null : 'p' + Math.floor(rng() * 4), 2]]);
      else if (p < 0.81) ops.push(['channelRollup', [ch]]);
      else if (p < 0.88) { sps.push(++seq); ops.push(['savepoint', []]); }
      else if (p < 0.94) {
        if (sps.length && rng() < 0.8) { const i = Math.floor(rng() * sps.length); const sp = sps[i]; sps.length = i + 1; ops.push(['rollbackTo', [sp]]); }
        else ops.push(['rollbackTo', [999]]);
      } else if (p < 0.97) { sps.length = 0; ops.push(['abort', []]); }
      else { sps.length = 0; ops.push(['commit', []]); }
    }
    return { init, ops };
  }

  return {
    id: 'graphql-optimistic-feed-store',
    className: 'OptimisticPostCache',
    seedOffset: 44,
    spec,
    makeBacking,
    OracleClass,
    oracleSource,
    naiveDecoySource,
    genTrace,
    uniqueMutationMethods: ['upsertPost', 'setArchived'],
    queryMethods: ['get', 'queryFeedPage'],
    aggregateMethods: ['channelRollup'],
  };
}

// ---------------------------------------------------------------------------
// Task 5: Time-Series Late-Correction & Tombstone Rollup Window (`timeseries-late-correction-window`)
// ---------------------------------------------------------------------------
function buildTask5TimeseriesWindow() {
  const spec = `Implement \`class BufferedTelemetryWindow\` providing late metric point corrections, tombstones, unique \`(sensorId, tsSec)\` slot enforcement, timestamp-window scans, live sensor rollups, and nested savepoints over \`sealedChunkStore\`:

## Point Model
Each sample point has \`{ pointId: string, sensorId: string, tsSec: number, value: number }\` (\`tsSec >= 0\` and \`value\` signed integers; the composite slot \`"\${sensorId}@\${tsSec}"\` must be unique across all live points).

## \`sealedChunkStore\` Methods (no full-table iteration exists on \`sealedChunkStore\`)
- \`sealedChunkStore.getPoint(pointId)\`: returns committed point or \`null\`.
- \`sealedChunkStore.findPointIdBySlot(sensorId, tsSec)\`: returns committed \`pointId\` occupying \`(sensorId, tsSec)\`, or \`null\`.
- \`sealedChunkStore.scanSensorWindow(sensorId, startTs, endTs)\`: returns committed points for \`sensorId\` with \`startTs <= tsSec && tsSec <= endTs\`.
- \`sealedChunkStore.getBaseSensorStats(sensorId)\`: returns committed \`{ sampleCount, valueSum }\` for \`sensorId\` in \`O(1)\`.
- \`sealedChunkStore.applyCommit({ puts, deletes })\`: atomically applies \`puts\` and \`deletes\`; call ONLY inside \`commit()\`.

## \`BufferedTelemetryWindow\` Methods
- \`constructor(sealedChunkStore)\`
- \`get(pointId)\`: returns cloned effective point or \`null\`.
- \`getAtSlot(sensorId, tsSec)\`: returns cloned effective point at \`(sensorId, tsSec)\`, or \`null\`.
- \`recordPoint({ pointId, sensorId, tsSec, value })\`:
  - Throws \`Error("INVALID_POINT")\` if \`!pointId || !sensorId || !Number.isInteger(tsSec) || tsSec < 0 || !Number.isInteger(value)\`.
  - Throws \`Error("SLOT_COLLISION")\` if another live effective point (\`other.pointId !== pointId\`) occupies \`(sensorId, tsSec)\`.
  - Stages point and returns \`true\`.
- \`shiftAndScale(pointId, tsDelta, valueDelta)\`: throws \`Error("NOT_FOUND")\` if missing; computes \`nextTs = cur.tsSec + tsDelta\` (throwing \`Error("INVALID_POINT")\` if \`nextTs < 0\`) and \`nextVal = cur.value + valueDelta\`, validates \`SLOT_COLLISION\` at \`(cur.sensorId, nextTs)\`, stages updated point, and returns \`nextVal\`.
- \`deletePoint(pointId)\`: if live, stages deletion and returns \`true\`; else returns \`false\`.
- \`dropSpikesInWindow(sensorId, startTs, endTs, maxAbsValue)\`: deletes every live effective point for \`sensorId\` in \`[startTs, endTs]\` having \`Math.abs(point.value) > maxAbsValue\`, returning the count of deleted points.
- \`queryWindow(sensorId, startTs, endTs)\`: returns cloned live effective points for \`sensorId\` with \`startTs <= tsSec && tsSec <= endTs\`, sorted by \`tsSec\` ascending.
- \`sensorStats(sensorId)\`: returns exact live \`{ sampleCount, valueSum }\` for \`sensorId\` by reconciling \`sealedChunkStore.getBaseSensorStats(sensorId)\` with uncommitted mutations.
- \`savepoint()\`, \`rollbackTo(spId)\` (keeps \`spId\` active, invalidates newer, throws \`Error("INVALID_SP")\` if inactive, returns \`true\`), \`abort()\` (returns \`true\`), \`commit()\` (returns \`true\`).`;

  function makeBacking(initial, phantom = 5000) {
    const map = new Map();
    for (const r of initial) map.set(r.pointId, { ...r });
    return {
      getPoint(id) { const r = map.get(id); return r ? { ...r } : null; },
      findPointIdBySlot(sid, ts) {
        for (const r of map.values()) if (r.sensorId === sid && r.tsSec === ts) return r.pointId;
        return null;
      },
      scanSensorWindow(sid, lo, hi) {
        return [...map.values()].filter((r) => r.sensorId === sid && r.tsSec >= lo && r.tsSec <= hi).map((r) => ({ ...r }));
      },
      getBaseSensorStats(sid) {
        let sampleCount = phantom, valueSum = phantom * 50;
        for (const r of map.values()) {
          if (r.sensorId === sid) { sampleCount += 1; valueSum += r.value; }
        }
        return { sampleCount, valueSum };
      },
      applyCommit({ puts = [], deletes = [] }) {
        for (const id of deletes) map.delete(id);
        for (const r of puts) map.set(r.pointId, { ...r });
      },
      _dump() { return [...map.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)); },
    };
  }

  const oracleSource = `class BufferedTelemetryWindow {
  constructor(cs) { this.cs = cs; this.buf = new Map(); this.sps = []; this.seq = 0; }
  get(id) {
    if (this.buf.has(id)) { const e = this.buf.get(id); return e.del ? null : { ...e.rec }; }
    return this.cs.getPoint(id);
  }
  _slotOwner(sid, ts, ignoreId = null) {
    for (const [id, e] of this.buf.entries()) {
      if (!e.del && id !== ignoreId && e.rec.sensorId === sid && e.rec.tsSec === ts) return id;
    }
    const bid = this.cs.findPointIdBySlot(sid, ts);
    if (bid !== null && bid !== ignoreId && !this.buf.has(bid)) return bid;
    return null;
  }
  getAtSlot(sid, ts) {
    const owner = this._slotOwner(sid, ts, null);
    return owner ? this.get(owner) : null;
  }
  recordPoint({ pointId, sensorId, tsSec, value }) {
    if (!pointId || !sensorId || !Number.isInteger(tsSec) || tsSec < 0 || !Number.isInteger(value)) {
      throw new Error('INVALID_POINT');
    }
    if (this._slotOwner(sensorId, tsSec, pointId) !== null) throw new Error('SLOT_COLLISION');
    this.buf.set(pointId, { del: false, rec: { pointId, sensorId, tsSec, value } });
    return true;
  }
  shiftAndScale(pointId, tsDelta, valueDelta) {
    const cur = this.get(pointId);
    if (!cur) throw new Error('NOT_FOUND');
    const nextTs = cur.tsSec + tsDelta;
    const nextVal = cur.value + valueDelta;
    this.recordPoint({ pointId, sensorId: cur.sensorId, tsSec: nextTs, value: nextVal });
    return nextVal;
  }
  deletePoint(pointId) {
    if (!this.get(pointId)) return false;
    this.buf.set(pointId, { del: true, rec: null });
    return true;
  }
  dropSpikesInWindow(sensorId, startTs, endTs, maxAbsValue) {
    const pts = this.queryWindow(sensorId, startTs, endTs);
    let c = 0;
    for (const p of pts) {
      if (Math.abs(p.value) > maxAbsValue) {
        this.buf.set(p.pointId, { del: true, rec: null });
        c += 1;
      }
    }
    return c;
  }
  queryWindow(sensorId, startTs, endTs) {
    const out = this.cs.scanSensorWindow(sensorId, startTs, endTs).filter((r) => !this.buf.has(r.pointId));
    for (const e of this.buf.values()) {
      if (!e.del && e.rec.sensorId === sensorId && e.rec.tsSec >= startTs && e.rec.tsSec <= endTs) out.push({ ...e.rec });
    }
    return out.sort((a, b) => a.tsSec - b.tsSec);
  }
  sensorStats(sensorId) {
    let { sampleCount, valueSum } = this.cs.getBaseSensorStats(sensorId);
    for (const [id, e] of this.buf.entries()) {
      const old = this.cs.getPoint(id);
      if (old && old.sensorId === sensorId) { sampleCount -= 1; valueSum -= old.value; }
      if (!e.del && e.rec.sensorId === sensorId) { sampleCount += 1; valueSum += e.rec.value; }
    }
    return { sampleCount, valueSum };
  }
  savepoint() {
    const id = ++this.seq;
    const snap = new Map([...this.buf.entries()].map(([k, v]) => [k, v.del ? { del: true, rec: null } : { del: false, rec: { ...v.rec } }]));
    this.sps.push({ id, snap });
    return id;
  }
  rollbackTo(spId) {
    const idx = this.sps.findIndex((s) => s.id === spId);
    if (idx < 0) throw new Error('INVALID_SP');
    this.sps.length = idx + 1;
    this.buf = new Map([...this.sps[idx].snap.entries()].map(([k, v]) => [k, v.del ? { del: true, rec: null } : { del: false, rec: { ...v.rec } }]));
    return true;
  }
  abort() { this.buf.clear(); this.sps.length = 0; return true; }
  commit() {
    const puts = [], deletes = [];
    for (const [id, e] of this.buf.entries()) { if (e.del) deletes.push(id); else puts.push({ ...e.rec }); }
    this.cs.applyCommit({ puts, deletes });
    this.buf.clear(); this.sps.length = 0;
    return true;
  }
}`;

  const OracleClass = new Function(`${oracleSource}; return BufferedTelemetryWindow;`)();
  const naiveDecoySource = oracleSource.replace('!this.buf.has(bid)', 'true');

  function genTrace(rng) {
    const sids = ['S1', 'S2'];
    const init = [
      { pointId: 'm0', sensorId: 'S1', tsSec: 10, value: 40 },
      { pointId: 'm1', sensorId: 'S1', tsSec: 20, value: -120 },
      { pointId: 'm2', sensorId: 'S2', tsSec: 10, value: 75 },
    ];
    const ops = [], sps = []; let seq = 0;
    for (let s = 0; s < 36; s++) {
      const p = rng(), id = 'm' + Math.floor(rng() * 5), sid = sids[Math.floor(rng() * 2)], ts = Math.floor(rng() * 5) * 10;
      if (p < 0.22) ops.push(['recordPoint', [{ pointId: id, sensorId: sid, tsSec: ts - (rng() < 0.1 ? 15 : 0), value: Math.floor(rng() * 300) - 150 }]]);
      else if (p < 0.34) ops.push(['shiftAndScale', [id, (Math.floor(rng() * 3) - 1) * 10, Math.floor(rng() * 100) - 50]]);
      else if (p < 0.42) ops.push(['deletePoint', [id]]);
      else if (p < 0.50) ops.push(['dropSpikesInWindow', [sid, 0, 40, 90]]);
      else if (p < 0.57) ops.push(['get', [id]]);
      else if (p < 0.64) ops.push(['getAtSlot', [sid, ts]]);
      else if (p < 0.73) ops.push(['queryWindow', [sid, 10, 30]]);
      else if (p < 0.81) ops.push(['sensorStats', [sid]]);
      else if (p < 0.88) { sps.push(++seq); ops.push(['savepoint', []]); }
      else if (p < 0.94) {
        if (sps.length && rng() < 0.8) { const i = Math.floor(rng() * sps.length); const sp = sps[i]; sps.length = i + 1; ops.push(['rollbackTo', [sp]]); }
        else ops.push(['rollbackTo', [999]]);
      } else if (p < 0.97) { sps.length = 0; ops.push(['abort', []]); }
      else { sps.length = 0; ops.push(['commit', []]); }
    }
    return { init, ops };
  }

  return {
    id: 'timeseries-late-correction-window',
    className: 'BufferedTelemetryWindow',
    seedOffset: 55,
    spec,
    makeBacking,
    OracleClass,
    oracleSource,
    naiveDecoySource,
    genTrace,
    uniqueMutationMethods: ['recordPoint', 'shiftAndScale'],
    queryMethods: ['get', 'getAtSlot', 'queryWindow'],
    aggregateMethods: ['sensorStats'],
  };
}

export const TASKS_PART1 = [
  buildTask1LsmMemtable(),
  buildTask2SubscriptionOrm(),
  buildTask3OrderBookOverlay(),
  buildTask4GraphqlFeedStore(),
  buildTask5TimeseriesWindow(),
];
