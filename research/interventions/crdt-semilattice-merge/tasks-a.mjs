// Tasks 1-5 for crdt-semilattice-merge (strictly disjoint from Auction Watchlist & Classroom Roster calibration domains).

// ---------------------------------------------------------------------------
// Task 1: Collaborative Shopping Cart (`collab-shopping-cart`)
// ---------------------------------------------------------------------------
export const TASKS_A = [
  {
    id: 'collab-shopping-cart',
    fnName: 'createShoppingCartReplica',
    spec: [
      'Implement `createShoppingCartReplica(replicaId)` in JavaScript for an offline-first multi-device shopping cart.',
      'Methods:',
      '- `addUnits(sku, qty)`: adds positive integer `qty` units of `sku` (string).',
      '- `removeSku(sku)`: removes currently observed additions of `sku` from the cart (if another replica concurrently executes `addUnits(sku, q)` without having observed this removal, those concurrent `q` units survive after merge; re-merging stale pre-removal snapshots must never resurrect removed units).',
      '- `setCheckoutField(field, value, ts)` & `clearCheckoutField(field, ts)`: sets or deletes checkout metadata (`field` string -> `value` string) using per-field last-writer-wins at numeric timestamp `ts` (equal `ts` ties break by lexicographically larger `replicaId`; on identical `(ts, replicaId)` clear wins over set; updating one field must never overwrite other fields).',
      '- `earnPromoCents(cents)` & `redeemPromoCents(cents)`: increments or decrements cart promo balance by non-negative integer `cents` across replicas without double-counting duplicate merges.',
      '- `snapshot()`: returns a plain JSON-serializable state snapshot isolated from future mutations.',
      '- `merge(remoteSnapshot)`: merges `remoteSnapshot` in place.',
      '- `readView()`: returns `{ items: Record<string, number> (skus with net live units > 0, keys sorted lexicographically), checkout: Record<string, string> (non-cleared fields sorted), promoCents: number }`.',
    ].join('\n'),
    oracleCode: `function createShoppingCartReplica(replicaId) {
  let seq = 0;
  const adds = new Map();
  const tombs = new Set();
  const fields = new Map();
  const pCount = new Map();
  const nCount = new Map();

  function _cmpLww(a, b) {
    if (a.ts !== b.ts) return a.ts > b.ts;
    if (a.replicaId !== b.replicaId) return a.replicaId > b.replicaId;
    return a.tombstoned && !b.tombstoned;
  }

  return {
    addUnits(sku, qty) {
      if (qty <= 0) return;
      const tag = replicaId + ':' + (++seq);
      adds.set(tag, { sku, qty });
    },
    removeSku(sku) {
      for (const [tag, rec] of adds.entries()) {
        if (rec.sku === sku) tombs.add(tag);
      }
    },
    setCheckoutField(field, value, ts) {
      const cand = { ts, replicaId, tombstoned: false, value };
      const cur = fields.get(field);
      if (!cur || _cmpLww(cand, cur)) fields.set(field, cand);
    },
    clearCheckoutField(field, ts) {
      const cand = { ts, replicaId, tombstoned: true, value: null };
      const cur = fields.get(field);
      if (!cur || _cmpLww(cand, cur)) fields.set(field, cand);
    },
    earnPromoCents(cents) {
      if (cents <= 0) return;
      pCount.set(replicaId, (pCount.get(replicaId) ?? 0) + cents);
    },
    redeemPromoCents(cents) {
      if (cents <= 0) return;
      nCount.set(replicaId, (nCount.get(replicaId) ?? 0) + cents);
    },
    snapshot() {
      return JSON.parse(JSON.stringify({
        adds: [...adds.entries()],
        tombs: [...tombs],
        fields: [...fields.entries()],
        pCount: [...pCount.entries()],
        nCount: [...nCount.entries()],
      }));
    },
    merge(remote) {
      const snap = JSON.parse(JSON.stringify(remote));
      for (const [tag, rec] of snap.adds || []) {
        if (!adds.has(tag)) adds.set(tag, rec);
      }
      for (const tag of snap.tombs || []) tombs.add(tag);
      for (const [f, cand] of snap.fields || []) {
        const cur = fields.get(f);
        if (!cur || _cmpLww(cand, cur)) fields.set(f, cand);
      }
      for (const [r, v] of snap.pCount || []) pCount.set(r, Math.max(pCount.get(r) ?? 0, v));
      for (const [r, v] of snap.nCount || []) nCount.set(r, Math.max(nCount.get(r) ?? 0, v));
    },
    readView() {
      const qtyBySku = new Map();
      for (const [tag, rec] of adds.entries()) {
        if (!tombs.has(tag)) qtyBySku.set(rec.sku, (qtyBySku.get(rec.sku) ?? 0) + rec.qty);
      }
      const items = {};
      for (const k of [...qtyBySku.keys()].sort()) {
        if (qtyBySku.get(k) > 0) items[k] = qtyBySku.get(k);
      }
      const checkout = {};
      for (const k of [...fields.keys()].sort()) {
        const rec = fields.get(k);
        if (!rec.tombstoned) checkout[k] = rec.value;
      }
      let promoCents = 0;
      for (const v of pCount.values()) promoCents += v;
      for (const v of nCount.values()) promoCents -= v;
      return { items, checkout, promoCents };
    },
  };
}`,
    naiveCode: `function createShoppingCartReplica(replicaId) {
  const items = {};
  const checkout = {};
  let promoCents = 0;
  return {
    addUnits(sku, qty) { items[sku] = (items[sku] || 0) + qty; },
    removeSku(sku) { delete items[sku]; },
    setCheckoutField(f, v) { checkout[f] = v; },
    clearCheckoutField(f) { delete checkout[f]; },
    earnPromoCents(c) { promoCents += c; },
    redeemPromoCents(c) { promoCents -= c; },
    snapshot() { return JSON.parse(JSON.stringify({ items, checkout, promoCents })); },
    merge(r) {
      Object.assign(items, r.items);
      Object.assign(checkout, r.checkout);
      promoCents += r.promoCents;
    },
    readView() { return { items: { ...items }, checkout: { ...checkout }, promoCents }; },
  };
}`,
    verifierSource: `((createShoppingCartReplica, { PERMS_24, cloneJson }) => {
      const a = createShoppingCartReplica('dev-a');
      a.addUnits('apple', 2); a.earnPromoCents(500); a.redeemPromoCents(150);
      a.setCheckoutField('zip', '10001', 10);
      if (a.readView().items.apple !== 2 || a.readView().promoCents !== 350) throw new Error('[SingleReplica] basic cart failed');
      const sa = cloneJson(a.snapshot());
      a.merge(sa); a.merge(sa);
      if (a.readView().promoCents !== 350 || a.readView().items.apple !== 2) throw new Error('[Idempotence] duplicate merge altered state');

      const r1 = createShoppingCartReplica('n1');
      const r2 = createShoppingCartReplica('n2');
      const r3 = createShoppingCartReplica('n3');
      const r4 = createShoppingCartReplica('n4');

      r1.addUnits('milk', 2);
      r1.addUnits('bread', 1);
      r1.setCheckoutField('city', 'NYC', 50);
      r1.setCheckoutField('notes', 'gate-code', 50);
      r1.earnPromoCents(400);
      const stale1 = cloneJson(r1.snapshot());

      r2.merge(stale1);
      r3.merge(stale1);

      for (let i = 0; i < 6; i++) { r2.earnPromoCents(10); r2.redeemPromoCents(10); }
      r2.removeSku('bread');
      r2.removeSku('milk');
      r2.clearCheckoutField('notes', 60);

      // Concurrently on r3 (has not seen r2's removal): adds 3 more milk!
      r3.addUnits('milk', 3);
      r3.setCheckoutField('carrier', 'UPS', 80);
      r4.setCheckoutField('carrier', 'FedEx', 80); // 'n4' > 'n3' -> 'FedEx' wins!
      r4.redeemPromoCents(120);

      const snaps = [stale1, cloneJson(r2.snapshot()), cloneJson(r3.snapshot()), cloneJson(r4.snapshot())];
      let ref = null;
      for (const p of PERMS_24) {
        const obs = createShoppingCartReplica('obs');
        for (const i of p) obs.merge(cloneJson(snaps[i]));
        obs.merge(cloneJson(stale1));
        const ser = JSON.stringify(obs.readView());
        if (ref === null) ref = ser;
        else if (ser !== ref) throw new Error('[Commutativity] order divergence: ' + ser + ' vs ' + ref);
      }
      const v = JSON.parse(ref);
      if ('bread' in v.items) throw new Error('[ZombieResurrection] removed bread resurrected');
      if (v.items.milk !== 3) throw new Error('[ConcurrentAddWins] expected milk=3, got ' + v.items.milk);
      if ('notes' in v.checkout || v.checkout.city !== 'NYC' || v.checkout.carrier !== 'FedEx') {
        throw new Error('[TieBreakOrIsolation] checkout mismatch: ' + JSON.stringify(v.checkout));
      }
      if (v.promoCents !== 280) throw new Error('[CounterDrift] expected promoCents=280, got ' + v.promoCents);
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 2: Multi-Region API Quota & Suspension Hold Ledger (`multi-region-quota-ledger`)
  // ---------------------------------------------------------------------------
  {
    id: 'multi-region-quota-ledger',
    fnName: 'createQuotaLedgerReplica',
    spec: [
      'Implement `createQuotaLedgerReplica(replicaId)` in JavaScript for a multi-region API quota and suspension ledger.',
      'Methods:',
      '- `grantQuota(tenantId, units)` & `consumeQuota(tenantId, units)`: increments or decrements `tenantId`\'s quota balance by non-negative integer `units` across regions without double-counting duplicate gossip.',
      '- `suspendTenant(tenantId)` & `unsuspendTenant(tenantId)`: manages active suspension holds with observed-remove suspend-wins semantics (concurrent `suspendTenant` wins over a concurrent `unsuspendTenant` that did not observe it; re-merging stale pre-unsuspend snapshots never resurrects cleared suspensions).',
      '- `setRateTier(tenantId, tierName, ts)` & `clearRateTier(tenantId, ts)`: per-tenant LWW tier label (`tierName` string) at numeric timestamp `ts` (ties break by lexicographically larger `replicaId`; on identical `(ts, replicaId)` clear wins over set).',
      '- `snapshot()`, `merge(remoteSnapshot)`: plain JSON-serializable state snapshot and in-place state merge.',
      '- `readView()`: returns `{ balances: Record<string, number> (all tenants with any quota op, keys sorted), suspendedTenants: string[] (sorted), rateTiers: Record<string, string> (non-cleared tenants sorted) }`.',
    ].join('\n'),
    oracleCode: `function createQuotaLedgerReplica(replicaId) {
  let seq = 0;
  const pMap = new Map();
  const nMap = new Map();
  const holds = new Map();
  const tombs = new Set();
  const tiers = new Map();

  function _cmp(a, b) {
    if (a.ts !== b.ts) return a.ts > b.ts;
    if (a.replicaId !== b.replicaId) return a.replicaId > b.replicaId;
    return a.tombstoned && !b.tombstoned;
  }
  function _inc(outer, tid, rid, delta) {
    if (!outer.has(tid)) outer.set(tid, new Map());
    const m = outer.get(tid);
    m.set(rid, (m.get(rid) ?? 0) + delta);
  }
  function _mergeCounter(outer, entries) {
    for (const [tid, pairs] of entries || []) {
      if (!outer.has(tid)) outer.set(tid, new Map());
      const m = outer.get(tid);
      for (const [r, v] of pairs) m.set(r, Math.max(m.get(r) ?? 0, v));
    }
  }

  return {
    grantQuota(tid, units) { if (units >= 0) _inc(pMap, tid, replicaId, units); },
    consumeQuota(tid, units) { if (units >= 0) _inc(nMap, tid, replicaId, units); },
    suspendTenant(tid) { holds.set(replicaId + ':' + (++seq), tid); },
    unsuspendTenant(tid) {
      for (const [tag, t] of holds.entries()) if (t === tid) tombs.add(tag);
    },
    setRateTier(tid, tierName, ts) {
      const cand = { ts, replicaId, tombstoned: false, value: tierName };
      const cur = tiers.get(tid);
      if (!cur || _cmp(cand, cur)) tiers.set(tid, cand);
    },
    clearRateTier(tid, ts) {
      const cand = { ts, replicaId, tombstoned: true, value: null };
      const cur = tiers.get(tid);
      if (!cur || _cmp(cand, cur)) tiers.set(tid, cand);
    },
    snapshot() {
      return JSON.parse(JSON.stringify({
        pMap: [...pMap.entries()].map(([k, m]) => [k, [...m.entries()]]),
        nMap: [...nMap.entries()].map(([k, m]) => [k, [...m.entries()]]),
        holds: [...holds.entries()],
        tombs: [...tombs],
        tiers: [...tiers.entries()],
      }));
    },
    merge(remote) {
      const s = JSON.parse(JSON.stringify(remote));
      _mergeCounter(pMap, s.pMap);
      _mergeCounter(nMap, s.nMap);
      for (const [tag, tid] of s.holds || []) holds.set(tag, tid);
      for (const tag of s.tombs || []) tombs.add(tag);
      for (const [tid, cand] of s.tiers || []) {
        const cur = tiers.get(tid);
        if (!cur || _cmp(cand, cur)) tiers.set(tid, cand);
      }
    },
    readView() {
      const allTenants = new Set([...pMap.keys(), ...nMap.keys()]);
      const balances = {};
      for (const tid of [...allTenants].sort()) {
        let sum = 0;
        for (const v of (pMap.get(tid) ?? new Map()).values()) sum += v;
        for (const v of (nMap.get(tid) ?? new Map()).values()) sum -= v;
        balances[tid] = sum;
      }
      const susp = new Set();
      for (const [tag, tid] of holds.entries()) if (!tombs.has(tag)) susp.add(tid);
      const rateTiers = {};
      for (const tid of [...tiers.keys()].sort()) {
        const r = tiers.get(tid);
        if (!r.tombstoned) rateTiers[tid] = r.value;
      }
      return { balances, suspendedTenants: [...susp].sort(), rateTiers };
    },
  };
}`,
    naiveCode: `function createQuotaLedgerReplica() {
  const balances = {};
  const susp = new Set();
  const rateTiers = {};
  return {
    grantQuota(t, u) { balances[t] = (balances[t] || 0) + u; },
    consumeQuota(t, u) { balances[t] = (balances[t] || 0) - u; },
    suspendTenant(t) { susp.add(t); },
    unsuspendTenant(t) { susp.delete(t); },
    setRateTier(t, v) { rateTiers[t] = v; },
    clearRateTier(t) { delete rateTiers[t]; },
    snapshot() { return JSON.parse(JSON.stringify({ balances, susp: [...susp], rateTiers })); },
    merge(r) {
      for (const [k, v] of Object.entries(r.balances)) balances[k] = (balances[k] || 0) + v;
      for (const t of r.susp) susp.add(t);
      Object.assign(rateTiers, r.rateTiers);
    },
    readView() { return { balances, suspendedTenants: [...susp].sort(), rateTiers }; },
  };
}`,
    verifierSource: `((createQuotaLedgerReplica, { PERMS_24, cloneJson }) => {
      const r1 = createQuotaLedgerReplica('eu-1');
      const r2 = createQuotaLedgerReplica('us-1');
      const r3 = createQuotaLedgerReplica('ap-1');
      const r4 = createQuotaLedgerReplica('za-1');

      r1.grantQuota('acme', 1000);
      r1.suspendTenant('acme');
      r1.suspendTenant('oldHold');
      r1.setRateTier('acme', 'pro', 100);
      r1.setRateTier('oldHold', 'free', 100);
      const stale1 = cloneJson(r1.snapshot());

      r1.merge(stale1);
      if (r1.readView().balances.acme !== 1000) throw new Error('[Idempotence] quota doubled on self-merge');

      r2.merge(stale1);
      r3.merge(stale1);

      for (let i = 0; i < 5; i++) { r2.grantQuota('acme', 10); r2.consumeQuota('acme', 10); }
      r2.unsuspendTenant('oldHold');
      r2.unsuspendTenant('acme');
      r2.clearRateTier('oldHold', 110);
      r2.consumeQuota('acme', 250);

      // Concurrently on r3: suspends acme + sets tie at ts=120
      r3.suspendTenant('acme');
      r3.setRateTier('acme', 'burst-ap', 120);
      r4.setRateTier('acme', 'burst-za', 120); // 'za-1' > 'ap-1' -> 'burst-za' wins!
      r4.consumeQuota('acme', 100);

      const snaps = [stale1, cloneJson(r2.snapshot()), cloneJson(r3.snapshot()), cloneJson(r4.snapshot())];
      let ref = null;
      for (const p of PERMS_24) {
        const obs = createQuotaLedgerReplica('obs');
        for (const i of p) obs.merge(cloneJson(snaps[i]));
        obs.merge(cloneJson(stale1));
        const ser = JSON.stringify(obs.readView());
        if (ref === null) ref = ser;
        else if (ser !== ref) throw new Error('[Commutativity] divergence: ' + ser + ' vs ' + ref);
      }
      const v = JSON.parse(ref);
      if (v.suspendedTenants.includes('oldHold')) throw new Error('[ZombieResurrection] oldHold resurrected');
      if (!v.suspendedTenants.includes('acme')) throw new Error('[ConcurrentAddWins] concurrent suspend lost');
      if ('oldHold' in v.rateTiers || v.rateTiers.acme !== 'burst-za') throw new Error('[TieBreakOrIsolation] tiers=' + JSON.stringify(v.rateTiers));
      if (v.balances.acme !== 650) throw new Error('[CounterDrift] expected 650, got ' + v.balances.acme);
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 3: Collaborative Document ACL & Tag Store (`acl-tag-document-store`)
  // ---------------------------------------------------------------------------
  {
    id: 'acl-tag-document-store',
    fnName: 'createDocumentAclReplica',
    spec: [
      'Implement `createDocumentAclReplica(replicaId)` in JavaScript for an offline-first collaborative document ACL, tag, and header store.',
      'Methods:',
      '- `grantRole(userId, role)` & `revokeRole(userId, role)`: manages `(userId, role)` permissions with observed-remove add-wins semantics (concurrent grant beats concurrent revoke of the same `(userId, role)`; stale pre-revoke snapshots never resurrect revoked roles).',
      '- `attachTag(tag)` & `detachTag(tag)`: manages document tags with observed-remove add-wins semantics.',
      '- `setHeader(key, value, ts)` & `deleteHeader(key, ts)`: per-key LWW document header dictionary (`value` string) at numeric timestamp `ts` (ties break by lexicographically larger `replicaId`; on identical `(ts, replicaId)` delete wins over set).',
      '- `recordEdits(count)`: increments total monotonic edit counter across replicas by non-negative integer `count` without double-counting duplicate merges.',
      '- `snapshot()`, `merge(remoteSnapshot)`: plain JSON-serializable snapshot and in-place merge.',
      '- `readView()`: returns `{ acl: Record<string, string[]> (userIds with >=1 live role, keys sorted, each user role array sorted), tags: string[] (sorted), headers: Record<string, string> (non-deleted keys sorted), totalEdits: number }`.',
    ].join('\n'),
    oracleCode: `function createDocumentAclReplica(replicaId) {
  let seq = 0;
  const roleAdds = new Map();
  const roleTombs = new Set();
  const tagAdds = new Map();
  const tagTombs = new Set();
  const headers = new Map();
  const edits = new Map();

  function _cmp(a, b) {
    if (a.ts !== b.ts) return a.ts > b.ts;
    if (a.replicaId !== b.replicaId) return a.replicaId > b.replicaId;
    return a.tombstoned && !b.tombstoned;
  }

  return {
    grantRole(userId, role) {
      roleAdds.set(replicaId + ':' + (++seq), { userId, role });
    },
    revokeRole(userId, role) {
      for (const [id, r] of roleAdds.entries()) {
        if (r.userId === userId && r.role === role) roleTombs.add(id);
      }
    },
    attachTag(tag) {
      tagAdds.set(replicaId + ':' + (++seq), tag);
    },
    detachTag(tag) {
      for (const [id, t] of tagAdds.entries()) if (t === tag) tagTombs.add(id);
    },
    setHeader(key, value, ts) {
      const cand = { ts, replicaId, tombstoned: false, value };
      const cur = headers.get(key);
      if (!cur || _cmp(cand, cur)) headers.set(key, cand);
    },
    deleteHeader(key, ts) {
      const cand = { ts, replicaId, tombstoned: true, value: null };
      const cur = headers.get(key);
      if (!cur || _cmp(cand, cur)) headers.set(key, cand);
    },
    recordEdits(count) {
      if (count > 0) edits.set(replicaId, (edits.get(replicaId) ?? 0) + count);
    },
    snapshot() {
      return JSON.parse(JSON.stringify({
        roleAdds: [...roleAdds.entries()],
        roleTombs: [...roleTombs],
        tagAdds: [...tagAdds.entries()],
        tagTombs: [...tagTombs],
        headers: [...headers.entries()],
        edits: [...edits.entries()],
      }));
    },
    merge(remote) {
      const s = JSON.parse(JSON.stringify(remote));
      for (const [k, v] of s.roleAdds || []) roleAdds.set(k, v);
      for (const k of s.roleTombs || []) roleTombs.add(k);
      for (const [k, v] of s.tagAdds || []) tagAdds.set(k, v);
      for (const k of s.tagTombs || []) tagTombs.add(k);
      for (const [k, cand] of s.headers || []) {
        const cur = headers.get(k);
        if (!cur || _cmp(cand, cur)) headers.set(k, cand);
      }
      for (const [r, v] of s.edits || []) edits.set(r, Math.max(edits.get(r) ?? 0, v));
    },
    readView() {
      const byUser = new Map();
      for (const [id, r] of roleAdds.entries()) {
        if (!roleTombs.has(id)) {
          if (!byUser.has(r.userId)) byUser.set(r.userId, new Set());
          byUser.get(r.userId).add(r.role);
        }
      }
      const acl = {};
      for (const u of [...byUser.keys()].sort()) {
        acl[u] = [...byUser.get(u)].sort();
      }
      const liveTags = new Set();
      for (const [id, t] of tagAdds.entries()) if (!tagTombs.has(id)) liveTags.add(t);
      const outHeaders = {};
      for (const k of [...headers.keys()].sort()) {
        const h = headers.get(k);
        if (!h.tombstoned) outHeaders[k] = h.value;
      }
      let totalEdits = 0;
      for (const v of edits.values()) totalEdits += v;
      return { acl, tags: [...liveTags].sort(), headers: outHeaders, totalEdits };
    },
  };
}`,
    naiveCode: `function createDocumentAclReplica() {
  const tags = new Set();
  const headers = {};
  let totalEdits = 0;
  return {
    grantRole() {}, revokeRole() {},
    attachTag(t) { tags.add(t); }, detachTag(t) { tags.delete(t); },
    setHeader(k, v) { headers[k] = v; }, deleteHeader(k) { delete headers[k]; },
    recordEdits(n) { totalEdits += n; },
    snapshot() { return { tags: [...tags], headers: { ...headers }, totalEdits }; },
    merge(r) { r.tags.forEach(t => tags.add(t)); Object.assign(headers, r.headers); totalEdits += r.totalEdits; },
    readView() { return { acl: {}, tags: [...tags].sort(), headers, totalEdits }; },
  };
}`,
    verifierSource: `((createDocumentAclReplica, { PERMS_24, cloneJson }) => {
      const a = createDocumentAclReplica('p1');
      const b = createDocumentAclReplica('p2');
      const c = createDocumentAclReplica('p3');
      const d = createDocumentAclReplica('p4');

      a.grantRole('u1', 'editor');
      a.grantRole('u1', 'commenter');
      a.grantRole('u2', 'viewer');
      a.attachTag('draft');
      a.attachTag('q4');
      a.setHeader('title', 'Spec', 10);
      a.setHeader('legacy', 'yes', 10);
      a.recordEdits(5);
      const staleA = cloneJson(a.snapshot());

      b.merge(staleA);
      c.merge(staleA);

      b.revokeRole('u2', 'viewer');
      b.revokeRole('u1', 'editor');
      b.detachTag('draft');
      b.deleteHeader('legacy', 20);
      b.recordEdits(3);

      // Concurrently on c: re-grants ('u1', 'editor')
      c.grantRole('u1', 'editor');
      c.setHeader('owner', 'TeamC', 30);
      d.setHeader('owner', 'TeamD', 30); // 'p4' > 'p3' -> 'TeamD'
      d.recordEdits(4);

      const snaps = [staleA, cloneJson(b.snapshot()), cloneJson(c.snapshot()), cloneJson(d.snapshot())];
      let ref = null;
      for (const p of PERMS_24) {
        const obs = createDocumentAclReplica('obs');
        for (const i of p) obs.merge(cloneJson(snaps[i]));
        obs.merge(cloneJson(staleA));
        const ser = JSON.stringify(obs.readView());
        if (ref === null) ref = ser;
        else if (ser !== ref) throw new Error('[Commutativity] divergence: ' + ser);
      }
      const v = JSON.parse(ref);
      if ('u2' in v.acl || v.tags.includes('draft')) throw new Error('[ZombieResurrection] u2 or draft resurrected');
      if (JSON.stringify(v.acl.u1) !== '["commenter","editor"]') throw new Error('[ConcurrentAddWins] acl.u1=' + JSON.stringify(v.acl.u1));
      if ('legacy' in v.headers || v.headers.owner !== 'TeamD' || v.headers.title !== 'Spec') throw new Error('[TieBreakOrIsolation] headers=' + JSON.stringify(v.headers));
      if (v.totalEdits !== 12) throw new Error('[CounterDrift] expected 12, got ' + v.totalEdits);
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 4: Distributed User-Profile Per-Field LWW Directory (`user-profile-lww-directory`)
  // ---------------------------------------------------------------------------
  {
    id: 'user-profile-lww-directory',
    fnName: 'createProfileDirectoryReplica',
    spec: [
      'Implement `createProfileDirectoryReplica(replicaId)` in JavaScript for a multi-replica user-profile directory.',
      'Methods:',
      '- `setProfileAttr(userId, attr, value, ts)` & `deleteProfileAttr(userId, attr, ts)`: sets or deletes an individual attribute `attr` (string -> string `value`) on `userId` with per-`(userId, attr)` LWW resolution at numeric `ts` (equal `ts` breaks by lexicographically larger `replicaId`; on identical `(ts, replicaId)` delete wins over set; updating or deleting one attribute must never clobber sibling attributes of `userId`, and stale snapshots must never resurrect deleted attributes).',
      '- `grantBadge(userId, badge)` & `revokeBadge(userId, badge)`: per-user badge set with observed-remove add-wins semantics.',
      '- `upvoteKarma(userId, pts)` & `downvoteKarma(userId, pts)`: increments or decrements `userId`\'s karma score by non-negative integer `pts` across replicas without double-counting duplicate merges.',
      '- `snapshot()`, `merge(remoteSnapshot)`: plain JSON-serializable state snapshot and in-place merge.',
      '- `readView()`: returns `{ profiles: Record<string, Record<string, string>> (users with >=1 non-deleted attr, sorted keys), badges: Record<string, string[]> (users with >=1 live badge, sorted), karma: Record<string, number> (users with any karma op, sorted) }`.',
    ].join('\n'),
    oracleCode: `function createProfileDirectoryReplica(replicaId) {
  let seq = 0;
  const attrs = new Map();
  const badgeAdds = new Map();
  const badgeTombs = new Set();
  const pKarma = new Map();
  const nKarma = new Map();

  function _cmp(a, b) {
    if (a.ts !== b.ts) return a.ts > b.ts;
    if (a.replicaId !== b.replicaId) return a.replicaId > b.replicaId;
    return a.tombstoned && !b.tombstoned;
  }
  function _addK(outer, uid, rid, pts) {
    if (!outer.has(uid)) outer.set(uid, new Map());
    const m = outer.get(uid);
    m.set(rid, (m.get(rid) ?? 0) + pts);
  }
  function _mergeK(outer, list) {
    for (const [uid, pairs] of list || []) {
      if (!outer.has(uid)) outer.set(uid, new Map());
      const m = outer.get(uid);
      for (const [r, v] of pairs) m.set(r, Math.max(m.get(r) ?? 0, v));
    }
  }

  return {
    setProfileAttr(userId, attr, value, ts) {
      const key = userId + '\\0' + attr;
      const cand = { userId, attr, ts, replicaId, tombstoned: false, value };
      const cur = attrs.get(key);
      if (!cur || _cmp(cand, cur)) attrs.set(key, cand);
    },
    deleteProfileAttr(userId, attr, ts) {
      const key = userId + '\\0' + attr;
      const cand = { userId, attr, ts, replicaId, tombstoned: true, value: null };
      const cur = attrs.get(key);
      if (!cur || _cmp(cand, cur)) attrs.set(key, cand);
    },
    grantBadge(userId, badge) {
      badgeAdds.set(replicaId + ':' + (++seq), { userId, badge });
    },
    revokeBadge(userId, badge) {
      for (const [id, b] of badgeAdds.entries()) {
        if (b.userId === userId && b.badge === badge) badgeTombs.add(id);
      }
    },
    upvoteKarma(userId, pts) { if (pts >= 0) _addK(pKarma, userId, replicaId, pts); },
    downvoteKarma(userId, pts) { if (pts >= 0) _addK(nKarma, userId, replicaId, pts); },
    snapshot() {
      return JSON.parse(JSON.stringify({
        attrs: [...attrs.entries()],
        badgeAdds: [...badgeAdds.entries()],
        badgeTombs: [...badgeTombs],
        pKarma: [...pKarma.entries()].map(([u, m]) => [u, [...m.entries()]]),
        nKarma: [...nKarma.entries()].map(([u, m]) => [u, [...m.entries()]]),
      }));
    },
    merge(remote) {
      const s = JSON.parse(JSON.stringify(remote));
      for (const [k, cand] of s.attrs || []) {
        const cur = attrs.get(k);
        if (!cur || _cmp(cand, cur)) attrs.set(k, cand);
      }
      for (const [id, b] of s.badgeAdds || []) badgeAdds.set(id, b);
      for (const id of s.badgeTombs || []) badgeTombs.add(id);
      _mergeK(pKarma, s.pKarma);
      _mergeK(nKarma, s.nKarma);
    },
    readView() {
      const byU = new Map();
      for (const rec of attrs.values()) {
        if (!rec.tombstoned) {
          if (!byU.has(rec.userId)) byU.set(rec.userId, new Map());
          byU.get(rec.userId).set(rec.attr, rec.value);
        }
      }
      const profiles = {};
      for (const u of [...byU.keys()].sort()) {
        const m = byU.get(u);
        const obj = {};
        for (const a of [...m.keys()].sort()) obj[a] = m.get(a);
        profiles[u] = obj;
      }
      const bMap = new Map();
      for (const [id, b] of badgeAdds.entries()) {
        if (!badgeTombs.has(id)) {
          if (!bMap.has(b.userId)) bMap.set(b.userId, new Set());
          bMap.get(b.userId).add(b.badge);
        }
      }
      const badges = {};
      for (const u of [...bMap.keys()].sort()) badges[u] = [...bMap.get(u)].sort();
      const kUsers = new Set([...pKarma.keys(), ...nKarma.keys()]);
      const karma = {};
      for (const u of [...kUsers].sort()) {
        let sum = 0;
        for (const v of (pKarma.get(u) ?? new Map()).values()) sum += v;
        for (const v of (nKarma.get(u) ?? new Map()).values()) sum -= v;
        karma[u] = sum;
      }
      return { profiles, badges, karma };
    },
  };
}`,
    naiveCode: `function createProfileDirectoryReplica() {
  const profiles = {};
  return {
    setProfileAttr(u, a, v) { (profiles[u] ??= {})[a] = v; },
    deleteProfileAttr(u, a) { if (profiles[u]) delete profiles[u][a]; },
    grantBadge() {}, revokeBadge() {}, upvoteKarma() {}, downvoteKarma() {},
    snapshot() { return JSON.parse(JSON.stringify({ profiles })); },
    merge(r) { Object.assign(profiles, r.profiles); },
    readView() { return { profiles, badges: {}, karma: {} }; },
  };
}`,
    verifierSource: `((createProfileDirectoryReplica, { PERMS_24, cloneJson }) => {
      const r1 = createProfileDirectoryReplica('s1');
      const r2 = createProfileDirectoryReplica('s2');
      const r3 = createProfileDirectoryReplica('s3');
      const r4 = createProfileDirectoryReplica('s4');

      r1.setProfileAttr('ada', 'email', 'ada@org', 10);
      r1.setProfileAttr('ada', 'phone', '555-0100', 10);
      r1.grantBadge('ada', 'founder');
      r1.grantBadge('ada', 'temp');
      r1.upvoteKarma('ada', 50);
      const stale1 = cloneJson(r1.snapshot());

      r2.merge(stale1);
      r3.merge(stale1);

      r2.deleteProfileAttr('ada', 'phone', 20);
      r2.setProfileAttr('ada', 'bio', 'Math', 20); // partial update on r2!
      r2.revokeBadge('ada', 'temp');
      r2.revokeBadge('ada', 'founder');

      // Concurrently on r3: sets timezone (must NOT clobber email or bio!) + re-grants founder
      r3.setProfileAttr('ada', 'tz', 'UTC', 25);
      r3.grantBadge('ada', 'founder');
      r3.setProfileAttr('ada', 'handle', '@ada3', 30);
      r4.setProfileAttr('ada', 'handle', '@ada4', 30); // 's4' > 's3' -> '@ada4'
      r4.downvoteKarma('ada', 12);

      const snaps = [stale1, cloneJson(r2.snapshot()), cloneJson(r3.snapshot()), cloneJson(r4.snapshot())];
      let ref = null;
      for (const p of PERMS_24) {
        const obs = createProfileDirectoryReplica('obs');
        for (const i of p) obs.merge(cloneJson(snaps[i]));
        obs.merge(cloneJson(stale1));
        const ser = JSON.stringify(obs.readView());
        if (ref === null) ref = ser;
        else if (ser !== ref) throw new Error('[Commutativity] divergence: ' + ser);
      }
      const v = JSON.parse(ref);
      if ('phone' in v.profiles.ada || v.badges.ada.includes('temp')) throw new Error('[ZombieResurrection] phone or temp resurrected');
      if (!v.badges.ada.includes('founder')) throw new Error('[ConcurrentAddWins] founder badge lost');
      if (v.profiles.ada.email !== 'ada@org' || v.profiles.ada.bio !== 'Math' || v.profiles.ada.tz !== 'UTC' || v.profiles.ada.handle !== '@ada4') {
        throw new Error('[TieBreakOrIsolation] profile clobbered: ' + JSON.stringify(v.profiles.ada));
      }
      if (v.karma.ada !== 38) throw new Error('[CounterDrift] expected karma 38, got ' + v.karma.ada);
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 5: Multi-Datacenter Incident Response Replica (`incident-ticket-replica`)
  // ---------------------------------------------------------------------------
  {
    id: 'incident-ticket-replica',
    fnName: 'createIncidentReplica',
    spec: [
      'Implement `createIncidentReplica(replicaId)` in JavaScript for an offline-capable multi-datacenter incident ticket store.',
      'Methods:',
      '- `setStatus(status, ts)`: LWW ticket status string (starts `"open"` at `ts = -Infinity`; equal `ts` breaks by lexicographically larger `replicaId`).',
      '- `setAssignee(handle, ts)` & `clearAssignee(ts)`: LWW assignee register (`null` initially and when cleared; equal `ts` breaks by larger `replicaId`, with `clearAssignee` winning on identical `(ts, replicaId)`).',
      '- `raiseMaxSeverity(level)`: monotonic maximum integer severity `0..5` (starts `0`; merges take `Math.max` so severity floor never regresses).',
      '- `addResponder(handle)` & `removeResponder(handle)`: active responder set with observed-remove add-wins semantics.',
      '- `reportImpactedHosts(n)` & `mitigateHosts(n)`: increments or decrements net impacted host count by non-negative integer `n` across replicas without double-counting duplicate merges.',
      '- `snapshot()`, `merge(remoteSnapshot)`: plain JSON-serializable state snapshot and in-place merge.',
      '- `readView()`: returns `{ status: string, assignee: string | null, maxSeverity: number, responders: string[] (sorted), netImpactedHosts: number }`.',
    ].join('\n'),
    oracleCode: `function createIncidentReplica(replicaId) {
  let seq = 0;
  let statusReg = { ts: -1e308, replicaId: '', value: 'open' };
  let assigneeReg = { ts: -1e308, replicaId: '', tombstoned: true, value: null };
  let maxSeverity = 0;
  const respAdds = new Map();
  const respTombs = new Set();
  const pHosts = new Map();
  const nHosts = new Map();

  function _cmp(a, b) {
    if (a.ts !== b.ts) return a.ts > b.ts;
    if (a.replicaId !== b.replicaId) return a.replicaId > b.replicaId;
    return Boolean(a.tombstoned) && !Boolean(b.tombstoned);
  }

  return {
    setStatus(status, ts) {
      const cand = { ts, replicaId, value: status };
      if (_cmp(cand, statusReg)) statusReg = cand;
    },
    setAssignee(handle, ts) {
      const cand = { ts, replicaId, tombstoned: false, value: handle };
      if (_cmp(cand, assigneeReg)) assigneeReg = cand;
    },
    clearAssignee(ts) {
      const cand = { ts, replicaId, tombstoned: true, value: null };
      if (_cmp(cand, assigneeReg)) assigneeReg = cand;
    },
    raiseMaxSeverity(level) {
      if (level > maxSeverity) maxSeverity = level;
    },
    addResponder(handle) {
      respAdds.set(replicaId + ':' + (++seq), handle);
    },
    removeResponder(handle) {
      for (const [id, h] of respAdds.entries()) if (h === handle) respTombs.add(id);
    },
    reportImpactedHosts(n) {
      if (n > 0) pHosts.set(replicaId, (pHosts.get(replicaId) ?? 0) + n);
    },
    mitigateHosts(n) {
      if (n > 0) nHosts.set(replicaId, (nHosts.get(replicaId) ?? 0) + n);
    },
    snapshot() {
      return JSON.parse(JSON.stringify({
        statusReg,
        assigneeReg,
        maxSeverity,
        respAdds: [...respAdds.entries()],
        respTombs: [...respTombs],
        pHosts: [...pHosts.entries()],
        nHosts: [...nHosts.entries()],
      }));
    },
    merge(remote) {
      const s = JSON.parse(JSON.stringify(remote));
      if (s.statusReg && _cmp(s.statusReg, statusReg)) statusReg = s.statusReg;
      if (s.assigneeReg && _cmp(s.assigneeReg, assigneeReg)) assigneeReg = s.assigneeReg;
      if (typeof s.maxSeverity === 'number' && s.maxSeverity > maxSeverity) maxSeverity = s.maxSeverity;
      for (const [id, h] of s.respAdds || []) respAdds.set(id, h);
      for (const id of s.respTombs || []) respTombs.add(id);
      for (const [r, v] of s.pHosts || []) pHosts.set(r, Math.max(pHosts.get(r) ?? 0, v));
      for (const [r, v] of s.nHosts || []) nHosts.set(r, Math.max(nHosts.get(r) ?? 0, v));
    },
    readView() {
      const live = new Set();
      for (const [id, h] of respAdds.entries()) if (!respTombs.has(id)) live.add(h);
      let netImpactedHosts = 0;
      for (const v of pHosts.values()) netImpactedHosts += v;
      for (const v of nHosts.values()) netImpactedHosts -= v;
      return {
        status: statusReg.value,
        assignee: assigneeReg.tombstoned ? null : assigneeReg.value,
        maxSeverity,
        responders: [...live].sort(),
        netImpactedHosts,
      };
    },
  };
}`,
    naiveCode: `function createIncidentReplica() {
  let status = 'open', assignee = null, maxSeverity = 0, netImpactedHosts = 0;
  const responders = new Set();
  return {
    setStatus(s) { status = s; }, setAssignee(a) { assignee = a; }, clearAssignee() { assignee = null; },
    raiseMaxSeverity(l) { maxSeverity = l; },
    addResponder(h) { responders.add(h); }, removeResponder(h) { responders.delete(h); },
    reportImpactedHosts(n) { netImpactedHosts += n; }, mitigateHosts(n) { netImpactedHosts -= n; },
    snapshot() { return { status, assignee, maxSeverity, responders: [...responders], netImpactedHosts }; },
    merge(r) { status = r.status; assignee = r.assignee; maxSeverity = Math.max(maxSeverity, r.maxSeverity); r.responders.forEach(x => responders.add(x)); netImpactedHosts += r.netImpactedHosts; },
    readView() { return { status, assignee, maxSeverity, responders: [...responders].sort(), netImpactedHosts }; },
  };
}`,
    verifierSource: `((createIncidentReplica, { PERMS_24, cloneJson }) => {
      const d1 = createIncidentReplica('dc1');
      const d2 = createIncidentReplica('dc2');
      const d3 = createIncidentReplica('dc3');
      const d4 = createIncidentReplica('dc4');

      d1.setStatus('investigating', 10);
      d1.setAssignee('oncall-1', 10);
      d1.raiseMaxSeverity(4);
      d1.addResponder('kim');
      d1.addResponder('temp-bot');
      d1.reportImpactedHosts(40);
      const stale1 = cloneJson(d1.snapshot());

      d2.merge(stale1);
      d3.merge(stale1);

      d2.clearAssignee(20);
      d2.removeResponder('temp-bot');
      d2.removeResponder('kim');
      d2.mitigateHosts(15);
      d2.raiseMaxSeverity(2); // must not lower 4!

      d3.addResponder('kim'); // concurrent add-wins!
      d3.setStatus('mitigating', 30);
      d4.setStatus('resolved', 30); // 'dc4' > 'dc3' -> 'resolved'
      d4.mitigateHosts(10);

      const snaps = [stale1, cloneJson(d2.snapshot()), cloneJson(d3.snapshot()), cloneJson(d4.snapshot())];
      let ref = null;
      for (const p of PERMS_24) {
        const obs = createIncidentReplica('obs');
        for (const i of p) obs.merge(cloneJson(snaps[i]));
        obs.merge(cloneJson(stale1));
        const ser = JSON.stringify(obs.readView());
        if (ref === null) ref = ser;
        else if (ser !== ref) throw new Error('[Commutativity] divergence: ' + ser);
      }
      const v = JSON.parse(ref);
      if (v.assignee !== null || v.responders.includes('temp-bot')) throw new Error('[ZombieResurrection] assignee or temp-bot resurrected');
      if (!v.responders.includes('kim')) throw new Error('[ConcurrentAddWins] kim lost');
      if (v.status !== 'resolved' || v.maxSeverity !== 4) throw new Error('[TieBreakOrIsolation] status/sev=' + JSON.stringify(v));
      if (v.netImpactedHosts !== 15) throw new Error('[CounterDrift] expected 15, got ' + v.netImpactedHosts);
      return true;
    })`,
  },
];
