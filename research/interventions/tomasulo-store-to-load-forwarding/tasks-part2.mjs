// Tasks 6-10 for tomasulo-store-to-load-forwarding (strictly disjoint from scratch calibration tasks,
// shadow-paging-commits, and aliasing-xor-mutability).

// ---------------------------------------------------------------------------
// Task 6: Staged RBAC Policy Draft Overlay (`rbac-policy-draft-overlay`)
// ---------------------------------------------------------------------------
function buildTask6RbacPolicyDraft() {
  const spec = `Implement \`class StagedBindingOverlay\` providing staged IAM role-binding mutations, unique active \`grantKey\` enforcement across non-revoked bindings, live principal permission previews, scope-level totals, and nested savepoints over \`committedIamStore\`:

## Binding Model
Each binding has \`{ bindingId: string, principal: string, scope: string, grantKey: string, weight: number, revoked: boolean }\` (\`weight >= 1\` integer; \`grantKey\` must be unique across all currently **non-revoked** bindings — revoked bindings do not hold \`grantKey\` exclusivity).

## \`committedIamStore\` Methods (no full-table scan method exists on \`committedIamStore\`)
- \`committedIamStore.getBinding(bindingId)\`: returns committed binding or \`null\`.
- \`committedIamStore.findActiveByGrantKey(grantKey)\`: returns committed \`bindingId\` currently having \`!revoked && binding.grantKey === grantKey\`, or \`null\`.
- \`committedIamStore.queryActiveByPrincipal(principal)\`: returns committed non-revoked bindings for \`principal\`.
- \`committedIamStore.getBaseScopeStats(scope)\`: returns committed \`{ totalBindings, activeBindings, activeWeightSum }\` for \`scope\` in \`O(1)\` (\`totalBindings\` counts both active and revoked bindings in \`scope\`; \`activeBindings\` and \`activeWeightSum\` count only \`!revoked\` bindings in \`scope\`).
- \`committedIamStore.applyCommit({ puts, deletes })\`: atomically applies \`puts\` and \`deletes\`; call ONLY inside \`commit()\`.

## \`StagedBindingOverlay\` Methods
- \`constructor(committedIamStore)\`
- \`get(bindingId)\`: returns cloned effective binding or \`null\`.
- \`putBinding({ bindingId, principal, scope, grantKey, weight, revoked = false })\`:
  - Throws \`Error("INVALID_BINDING")\` if \`!bindingId || !principal || !scope || !grantKey || !Number.isInteger(weight) || weight < 1\`.
  - If \`!revoked\`, throws \`Error("DUPLICATE_GRANT")\` if another effective non-revoked binding (\`other.bindingId !== bindingId && !other.revoked\`) has \`other.grantKey === grantKey\`.
  - Stages binding and returns \`true\`.
- \`adjustWeightAndRevoke(bindingId, weightDelta, nextRevoked)\`: throws \`Error("NOT_FOUND")\` if missing; computes \`nextW = cur.weight + weightDelta\` (throwing \`Error("INVALID_BINDING")\` if \`nextW < 1\`), validates \`DUPLICATE_GRANT\` when \`!nextRevoked\`, stages updated binding, and returns \`nextW\`.
- \`revokePrincipalBelowWeight(principal, maxWeight)\`: sets \`revoked = true\` on every currently non-revoked effective binding for \`principal\` with \`weight <= maxWeight\`, returning the count of newly revoked bindings.
- \`deleteBinding(bindingId)\`: if present, stages deletion and returns \`true\`; else returns \`false\`.
- \`effectiveGrants(principal, scopeFilter = null)\`: returns cloned non-revoked effective bindings for \`principal\` (filtered to \`binding.scope === scopeFilter\` when \`scopeFilter !== null\`), sorted by \`weight\` descending then \`bindingId\` ascending.
- \`scopeStats(scope)\`: returns exact live \`{ totalBindings, activeBindings, activeWeightSum }\` for \`scope\` by reconciling \`committedIamStore.getBaseScopeStats(scope)\` with uncommitted mutations.
- \`savepoint()\`, \`rollbackTo(spId)\` (keeps \`spId\` active, invalidates newer, throws \`Error("INVALID_SP")\` if inactive, returns \`true\`), \`abort()\` (returns \`true\`), \`commit()\` (returns \`true\`).`;

  function makeBacking(initial, phantom = 5000) {
    const map = new Map();
    for (const r of initial) map.set(r.bindingId, { ...r });
    return {
      getBinding(id) { const r = map.get(id); return r ? { ...r } : null; },
      findActiveByGrantKey(gk) {
        for (const r of map.values()) if (!r.revoked && r.grantKey === gk) return r.bindingId;
        return null;
      },
      queryActiveByPrincipal(pr) {
        return [...map.values()].filter((r) => !r.revoked && r.principal === pr).map((r) => ({ ...r }));
      },
      getBaseScopeStats(sc) {
        let totalBindings = phantom, activeBindings = phantom - 400, activeWeightSum = (phantom - 400) * 5;
        for (const r of map.values()) {
          if (r.scope === sc) {
            totalBindings += 1;
            if (!r.revoked) { activeBindings += 1; activeWeightSum += r.weight; }
          }
        }
        return { totalBindings, activeBindings, activeWeightSum };
      },
      applyCommit({ puts = [], deletes = [] }) {
        for (const id of deletes) map.delete(id);
        for (const r of puts) map.set(r.bindingId, { ...r });
      },
      _dump() { return [...map.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)); },
    };
  }

  const oracleSource = `class StagedBindingOverlay {
  constructor(st) { this.st = st; this.buf = new Map(); this.sps = []; this.seq = 0; }
  get(id) {
    if (this.buf.has(id)) { const e = this.buf.get(id); return e.del ? null : { ...e.rec }; }
    return this.st.getBinding(id);
  }
  _gkOwner(gk, ignoreId = null) {
    for (const [id, e] of this.buf.entries()) {
      if (!e.del && id !== ignoreId && !e.rec.revoked && e.rec.grantKey === gk) return id;
    }
    const bid = this.st.findActiveByGrantKey(gk);
    if (bid !== null && bid !== ignoreId && !this.buf.has(bid)) return bid;
    return null;
  }
  putBinding({ bindingId, principal, scope, grantKey, weight, revoked = false }) {
    if (!bindingId || !principal || !scope || !grantKey || !Number.isInteger(weight) || weight < 1) {
      throw new Error('INVALID_BINDING');
    }
    const rev = Boolean(revoked);
    if (!rev && this._gkOwner(grantKey, bindingId) !== null) throw new Error('DUPLICATE_GRANT');
    this.buf.set(bindingId, { del: false, rec: { bindingId, principal, scope, grantKey, weight, revoked: rev } });
    return true;
  }
  adjustWeightAndRevoke(bindingId, weightDelta, nextRevoked) {
    const cur = this.get(bindingId);
    if (!cur) throw new Error('NOT_FOUND');
    const nextW = cur.weight + weightDelta;
    this.putBinding({ ...cur, weight: nextW, revoked: Boolean(nextRevoked) });
    return nextW;
  }
  revokePrincipalBelowWeight(principal, maxWeight) {
    const act = this.effectiveGrants(principal, null);
    let c = 0;
    for (const r of act) {
      if (r.weight <= maxWeight) {
        this.buf.set(r.bindingId, { del: false, rec: { ...r, revoked: true } });
        c += 1;
      }
    }
    return c;
  }
  deleteBinding(bindingId) {
    if (!this.get(bindingId)) return false;
    this.buf.set(bindingId, { del: true, rec: null });
    return true;
  }
  effectiveGrants(principal, scopeFilter = null) {
    const out = this.st.queryActiveByPrincipal(principal).filter((r) => !this.buf.has(r.bindingId) && (scopeFilter === null || r.scope === scopeFilter));
    for (const e of this.buf.values()) {
      if (!e.del && !e.rec.revoked && e.rec.principal === principal && (scopeFilter === null || e.rec.scope === scopeFilter)) out.push({ ...e.rec });
    }
    return out.sort((a, b) => (b.weight - a.weight) || (a.bindingId < b.bindingId ? -1 : a.bindingId > b.bindingId ? 1 : 0));
  }
  scopeStats(scope) {
    let { totalBindings, activeBindings, activeWeightSum } = this.st.getBaseScopeStats(scope);
    for (const [id, e] of this.buf.entries()) {
      const old = this.st.getBinding(id);
      if (old && old.scope === scope) {
        totalBindings -= 1;
        if (!old.revoked) { activeBindings -= 1; activeWeightSum -= old.weight; }
      }
      if (!e.del && e.rec.scope === scope) {
        totalBindings += 1;
        if (!e.rec.revoked) { activeBindings += 1; activeWeightSum += e.rec.weight; }
      }
    }
    return { totalBindings, activeBindings, activeWeightSum };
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
    this.st.applyCommit({ puts, deletes });
    this.buf.clear(); this.sps.length = 0;
    return true;
  }
}`;

  const OracleClass = new Function(`${oracleSource}; return StagedBindingOverlay;`)();
  const naiveDecoySource = oracleSource.replace('!this.buf.has(bid)', 'true');

  function genTrace(rng) {
    const prs = ['alice', 'bob'];
    const scs = ['PROD', 'DEV'];
    const gks = ['gk1', 'gk2', 'gk3', 'gk4'];
    const init = [
      { bindingId: 'b0', principal: 'alice', scope: 'PROD', grantKey: 'gk1', weight: 10, revoked: false },
      { bindingId: 'b1', principal: 'bob', scope: 'DEV', grantKey: 'gk2', weight: 4, revoked: false },
      { bindingId: 'b2', principal: 'alice', scope: 'PROD', grantKey: 'gk1', weight: 8, revoked: true },
    ];
    const ops = [], sps = []; let seq = 0;
    for (let s = 0; s < 36; s++) {
      const p = rng(), id = 'b' + Math.floor(rng() * 5), pr = prs[Math.floor(rng() * 2)], sc = scs[Math.floor(rng() * 2)], gk = gks[Math.floor(rng() * 4)];
      if (p < 0.22) ops.push(['putBinding', [{ bindingId: id, principal: pr, scope: sc, grantKey: gk, weight: Math.floor(rng() * 16), revoked: rng() < 0.25 }]]);
      else if (p < 0.34) ops.push(['adjustWeightAndRevoke', [id, Math.floor(rng() * 11) - 5, rng() < 0.35]]);
      else if (p < 0.43) ops.push(['revokePrincipalBelowWeight', [pr, 6]]);
      else if (p < 0.51) ops.push(['deleteBinding', [id]]);
      else if (p < 0.58) ops.push(['get', [id]]);
      else if (p < 0.70) ops.push(['effectiveGrants', [pr, rng() < 0.5 ? sc : null]]);
      else if (p < 0.80) ops.push(['scopeStats', [sc]]);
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
    id: 'rbac-policy-draft-overlay',
    className: 'StagedBindingOverlay',
    seedOffset: 66,
    spec,
    makeBacking,
    OracleClass,
    oracleSource,
    naiveDecoySource,
    genTrace,
    uniqueMutationMethods: ['putBinding', 'adjustWeightAndRevoke'],
    queryMethods: ['get', 'effectiveGrants'],
    aggregateMethods: ['scopeStats'],
  };
}

// ---------------------------------------------------------------------------
// Task 7: Municipal Cadastre Parcel Zoning & Assessment Overlay (`spatial-parcel-zone-staging`)
// ---------------------------------------------------------------------------
function buildTask7ParcelZoning() {
  const spec = `Implement \`class BufferedParcelOverlay\` providing buffered land-parcel rezoning, unique active \`deedNumber\` enforcement, valuation range queries, live zone tax-base totals, and nested savepoints over \`baseCadastreIndex\`:

## Parcel Model
Each parcel has \`{ parcelId: string, deedNumber: string, zone: "RES" | "COM" | "IND", assessedValue: number, taxExempt: boolean, annualTax: number }\`:
- \`assessedValue >= 100\` integer; \`deedNumber\` must be unique across all live parcels.
- \`annualTax\` is always derived from \`(zone, assessedValue, taxExempt)\`: \`taxExempt ? 0 : Math.trunc(assessedValue * (zone === "IND" ? 3 : zone === "COM" ? 2 : 1) / 100)\`.

## \`baseCadastreIndex\` Methods (no full-table scan method exists on \`baseCadastreIndex\`)
- \`baseCadastreIndex.getParcel(parcelId)\`: returns committed parcel or \`null\`.
- \`baseCadastreIndex.findParcelByDeed(deedNumber)\`: returns committed \`parcelId\` holding \`deedNumber\`, or \`null\`.
- \`baseCadastreIndex.queryZoneValuation(zone, minVal, maxVal)\`: returns committed parcels in \`zone\` with \`minVal <= assessedValue && assessedValue <= maxVal\`.
- \`baseCadastreIndex.getBaseZoneTotals(zone)\`: returns committed \`{ parcelCount, totalAssessed, totalAnnualTax }\` for \`zone\` in \`O(1)\`.
- \`baseCadastreIndex.applyCommit({ puts, deletes })\`: atomically applies \`puts\` and \`deletes\`; call ONLY inside \`commit()\`.

## \`BufferedParcelOverlay\` Methods
- \`constructor(baseCadastreIndex)\`
- \`get(parcelId)\`: returns cloned effective parcel or \`null\`.
- \`registerOrUpdate({ parcelId, deedNumber, zone, assessedValue, taxExempt = false })\`:
  - Throws \`Error("INVALID_PARCEL")\` if \`!parcelId || !deedNumber || !["RES", "COM", "IND"].includes(zone) || !Number.isInteger(assessedValue) || assessedValue < 100\`.
  - Throws \`Error("DUPLICATE_DEED")\` if another live effective parcel (\`other.parcelId !== parcelId\`) holds \`other.deedNumber === deedNumber\`.
  - Derives \`annualTax\`, stages parcel, and returns \`annualTax\`.
- \`rezoneAndReassess(parcelId, newZone, valueDelta)\`: throws \`Error("NOT_FOUND")\` if missing; computes \`nextVal = cur.assessedValue + valueDelta\`, validates \`INVALID_PARCEL\` for \`newZone\` and \`nextVal\`, re-derives \`annualTax\`, stages updated parcel, and returns \`annualTax\`.
- \`grantExemptionInRange(zone, minVal, maxVal)\`: sets \`taxExempt = true\` (\`annualTax = 0\`) on every currently non-exempt effective parcel in \`zone\` with \`minVal <= assessedValue && assessedValue <= maxVal\`, returning the count of newly exempted parcels.
- \`mergeRemoveParcel(parcelId)\`: if live, stages deletion and returns \`true\`; else returns \`false\`.
- \`queryZoneRange(zone, minVal, maxVal)\`: returns cloned live effective parcels in \`zone\` with \`minVal <= assessedValue && assessedValue <= maxVal\`, sorted by \`assessedValue\` descending then \`parcelId\` ascending.
- \`zoneTotals(zone)\`: returns exact live \`{ parcelCount, totalAssessed, totalAnnualTax }\` for \`zone\` by reconciling \`baseCadastreIndex.getBaseZoneTotals(zone)\` with uncommitted mutations (including rezoned parcels).
- \`savepoint()\`, \`rollbackTo(spId)\` (keeps \`spId\` active, invalidates newer, throws \`Error("INVALID_SP")\` if inactive, returns \`true\`), \`abort()\` (returns \`true\`), \`commit()\` (returns \`true\`).`;

  const mk = ({ parcelId, deedNumber, zone, assessedValue, taxExempt = false }) => {
    const ex = Boolean(taxExempt);
    const rate = zone === 'IND' ? 3 : zone === 'COM' ? 2 : 1;
    const annualTax = ex ? 0 : Math.trunc((assessedValue * rate) / 100);
    return { parcelId, deedNumber, zone, assessedValue, taxExempt: ex, annualTax };
  };

  function makeBacking(initial, phantom = 5000) {
    const map = new Map();
    for (const r of initial) map.set(r.parcelId, mk(r));
    return {
      getParcel(id) { const r = map.get(id); return r ? { ...r } : null; },
      findParcelByDeed(dn) {
        for (const r of map.values()) if (r.deedNumber === dn) return r.parcelId;
        return null;
      },
      queryZoneValuation(z, lo, hi) {
        return [...map.values()].filter((r) => r.zone === z && r.assessedValue >= lo && r.assessedValue <= hi).map((r) => ({ ...r }));
      },
      getBaseZoneTotals(z) {
        let parcelCount = phantom, totalAssessed = phantom * 10000, totalAnnualTax = phantom * 150;
        for (const r of map.values()) {
          if (r.zone === z) { parcelCount += 1; totalAssessed += r.assessedValue; totalAnnualTax += r.annualTax; }
        }
        return { parcelCount, totalAssessed, totalAnnualTax };
      },
      applyCommit({ puts = [], deletes = [] }) {
        for (const id of deletes) map.delete(id);
        for (const r of puts) map.set(r.parcelId, { ...r });
      },
      _dump() { return [...map.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)); },
    };
  }

  const oracleSource = `class BufferedParcelOverlay {
  constructor(idx) { this.idx = idx; this.buf = new Map(); this.sps = []; this.seq = 0; }
  _mk({ parcelId, deedNumber, zone, assessedValue, taxExempt = false }) {
    const ex = Boolean(taxExempt);
    const rate = zone === 'IND' ? 3 : zone === 'COM' ? 2 : 1;
    const annualTax = ex ? 0 : Math.trunc((assessedValue * rate) / 100);
    return { parcelId, deedNumber, zone, assessedValue, taxExempt: ex, annualTax };
  }
  get(id) {
    if (this.buf.has(id)) { const e = this.buf.get(id); return e.del ? null : { ...e.rec }; }
    return this.idx.getParcel(id);
  }
  _deedOwner(dn, ignoreId = null) {
    for (const [id, e] of this.buf.entries()) {
      if (!e.del && id !== ignoreId && e.rec.deedNumber === dn) return id;
    }
    const bid = this.idx.findParcelByDeed(dn);
    if (bid !== null && bid !== ignoreId && !this.buf.has(bid)) return bid;
    return null;
  }
  registerOrUpdate({ parcelId, deedNumber, zone, assessedValue, taxExempt = false }) {
    if (!parcelId || !deedNumber || !['RES', 'COM', 'IND'].includes(zone) || !Number.isInteger(assessedValue) || assessedValue < 100) {
      throw new Error('INVALID_PARCEL');
    }
    if (this._deedOwner(deedNumber, parcelId) !== null) throw new Error('DUPLICATE_DEED');
    const rec = this._mk({ parcelId, deedNumber, zone, assessedValue, taxExempt });
    this.buf.set(parcelId, { del: false, rec });
    return rec.annualTax;
  }
  rezoneAndReassess(parcelId, newZone, valueDelta) {
    const cur = this.get(parcelId);
    if (!cur) throw new Error('NOT_FOUND');
    return this.registerOrUpdate({ ...cur, zone: newZone, assessedValue: cur.assessedValue + valueDelta });
  }
  grantExemptionInRange(zone, minVal, maxVal) {
    const hits = this.queryZoneRange(zone, minVal, maxVal);
    let c = 0;
    for (const r of hits) {
      if (!r.taxExempt) {
        this.buf.set(r.parcelId, { del: false, rec: this._mk({ ...r, taxExempt: true }) });
        c += 1;
      }
    }
    return c;
  }
  mergeRemoveParcel(parcelId) {
    if (!this.get(parcelId)) return false;
    this.buf.set(parcelId, { del: true, rec: null });
    return true;
  }
  queryZoneRange(zone, minVal, maxVal) {
    const out = this.idx.queryZoneValuation(zone, minVal, maxVal).filter((r) => !this.buf.has(r.parcelId));
    for (const e of this.buf.values()) {
      if (!e.del && e.rec.zone === zone && e.rec.assessedValue >= minVal && e.rec.assessedValue <= maxVal) out.push({ ...e.rec });
    }
    return out.sort((a, b) => (b.assessedValue - a.assessedValue) || (a.parcelId < b.parcelId ? -1 : a.parcelId > b.parcelId ? 1 : 0));
  }
  zoneTotals(zone) {
    let { parcelCount, totalAssessed, totalAnnualTax } = this.idx.getBaseZoneTotals(zone);
    for (const [id, e] of this.buf.entries()) {
      const old = this.idx.getParcel(id);
      if (old && old.zone === zone) { parcelCount -= 1; totalAssessed -= old.assessedValue; totalAnnualTax -= old.annualTax; }
      if (!e.del && e.rec.zone === zone) { parcelCount += 1; totalAssessed += e.rec.assessedValue; totalAnnualTax += e.rec.annualTax; }
    }
    return { parcelCount, totalAssessed, totalAnnualTax };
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
    this.idx.applyCommit({ puts, deletes });
    this.buf.clear(); this.sps.length = 0;
    return true;
  }
}`;

  const OracleClass = new Function(`${oracleSource}; return BufferedParcelOverlay;`)();
  const naiveDecoySource = oracleSource.replace('.filter((r) => !this.buf.has(r.parcelId))', '');

  function genTrace(rng) {
    const zones = ['RES', 'COM', 'IND'];
    const deeds = ['D1', 'D2', 'D3', 'D4'];
    const init = [
      { parcelId: 'lot0', deedNumber: 'D1', zone: 'RES', assessedValue: 2500, taxExempt: false },
      { parcelId: 'lot1', deedNumber: 'D2', zone: 'COM', assessedValue: 6000, taxExempt: false },
      { parcelId: 'lot2', deedNumber: 'D3', zone: 'IND', assessedValue: 9000, taxExempt: true },
    ];
    const ops = [], sps = []; let seq = 0;
    for (let s = 0; s < 36; s++) {
      const p = rng(), id = 'lot' + Math.floor(rng() * 5), z = zones[Math.floor(rng() * 3)], dn = deeds[Math.floor(rng() * 4)];
      if (p < 0.22) ops.push(['registerOrUpdate', [{ parcelId: id, deedNumber: dn, zone: z, assessedValue: Math.floor(rng() * 10000), taxExempt: rng() < 0.25 }]]);
      else if (p < 0.34) ops.push(['rezoneAndReassess', [id, z, Math.floor(rng() * 6000) - 3000]]);
      else if (p < 0.43) ops.push(['grantExemptionInRange', [z, 1000, 7000]]);
      else if (p < 0.51) ops.push(['mergeRemoveParcel', [id]]);
      else if (p < 0.58) ops.push(['get', [id]]);
      else if (p < 0.70) ops.push(['queryZoneRange', [z, 1500, 8500]]);
      else if (p < 0.80) ops.push(['zoneTotals', [z]]);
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
    id: 'spatial-parcel-zone-staging',
    className: 'BufferedParcelOverlay',
    seedOffset: 77,
    spec,
    makeBacking,
    OracleClass,
    oracleSource,
    naiveDecoySource,
    genTrace,
    uniqueMutationMethods: ['registerOrUpdate'],
    queryMethods: ['get', 'queryZoneRange'],
    aggregateMethods: ['zoneTotals'],
  };
}

// ---------------------------------------------------------------------------
// Task 8: Write-Behind Esports Leaderboard Top-K & Rank Overlay (`writebehind-leaderboard-topk`)
// ---------------------------------------------------------------------------
function buildTask8LeaderboardOverlay() {
  const spec = `Implement \`class StagedLeaderboardOverlay\` providing write-behind tournament rating updates, case-insensitive unique \`gamerTag\` enforcement across non-disqualified players, live division \`topK\` & \`rankInDivision\` queries, division aggregates, and nested savepoints over \`baseLadderStore\`:

## Player Model
Each player has \`{ playerId: string, gamerTag: string, division: "BRONZE" | "SILVER" | "GOLD", elo: number, disqualified: boolean }\` (\`elo >= 0\` integer; \`gamerTag.toLowerCase()\` must be unique across all currently **non-disqualified** players — disqualified players do not hold gamerTag exclusivity).

## \`baseLadderStore\` Methods (no full-table scan method exists on \`baseLadderStore\`)
- \`baseLadderStore.getPlayer(playerId)\`: returns committed player or \`null\`.
- \`baseLadderStore.findEligibleByTagLower(tagLower)\`: returns committed \`playerId\` having \`!disqualified && gamerTag.toLowerCase() === tagLower\`, or \`null\`.
- \`baseLadderStore.queryDivisionEligible(division)\`: returns committed non-disqualified players in \`division\`.
- \`baseLadderStore.getBaseDivisionSummary(division)\`: returns committed \`{ totalPlayers, eligiblePlayers, eligibleEloSum }\` for \`division\` in \`O(1)\`.
- \`baseLadderStore.applyCommit({ puts, deletes })\`: atomically applies \`puts\` and \`deletes\`; call ONLY inside \`commit()\`.

## \`StagedLeaderboardOverlay\` Methods
- \`constructor(baseLadderStore)\`
- \`get(playerId)\`: returns cloned effective player or \`null\`.
- \`upsertPlayer({ playerId, gamerTag, division, elo, disqualified = false })\`:
  - Throws \`Error("INVALID_PLAYER")\` if \`!playerId || !gamerTag || !["BRONZE", "SILVER", "GOLD"].includes(division) || !Number.isInteger(elo) || elo < 0\`.
  - If \`!disqualified\`, throws \`Error("TAG_IN_USE")\` if another effective non-disqualified player (\`other.playerId !== playerId && !other.disqualified\`) has \`other.gamerTag.toLowerCase() === gamerTag.toLowerCase()\`.
  - Stages player and returns \`true\`.
- \`applyMatchResult(playerId, eloDelta)\`: throws \`Error("NOT_FOUND")\` if missing or \`Error("DISQUALIFIED")\` if \`cur.disqualified\`; sets \`nextElo = Math.max(0, cur.elo + eloDelta)\`, auto-promotes \`division\` if \`nextElo >= 2000\` (\`"GOLD"\`) or \`nextElo >= 1500 && cur.division === "BRONZE"\` (\`"SILVER"\`, never auto-demoting!), stages updated player, and returns \`nextElo\`.
- \`disqualifyBelowElo(division, minElo)\`: sets \`disqualified = true\` on every currently non-disqualified effective player in \`division\` with \`elo < minElo\`, returning the count of newly disqualified players.
- \`removePlayer(playerId)\`: if present, stages deletion and returns \`true\`; else returns \`false\`.
- \`topKDivision(division, k)\`: returns up to \`k\` (\`k >= 0\`) cloned non-disqualified effective players in \`division\`, sorted by \`elo\` descending then \`playerId\` ascending.
- \`divisionSummary(division)\`: returns exact live \`{ totalPlayers, eligiblePlayers, eligibleEloSum }\` for \`division\` by reconciling \`baseLadderStore.getBaseDivisionSummary(division)\` with uncommitted mutations.
- \`savepoint()\`, \`rollbackTo(spId)\` (keeps \`spId\` active, invalidates newer, throws \`Error("INVALID_SP")\` if inactive, returns \`true\`), \`abort()\` (returns \`true\`), \`commit()\` (returns \`true\`).`;

  function makeBacking(initial, phantom = 5000) {
    const map = new Map();
    for (const r of initial) map.set(r.playerId, { ...r });
    return {
      getPlayer(id) { const r = map.get(id); return r ? { ...r } : null; },
      findEligibleByTagLower(tl) {
        for (const r of map.values()) if (!r.disqualified && r.gamerTag.toLowerCase() === tl) return r.playerId;
        return null;
      },
      queryDivisionEligible(div) {
        return [...map.values()].filter((r) => !r.disqualified && r.division === div).map((r) => ({ ...r }));
      },
      getBaseDivisionSummary(div) {
        let totalPlayers = phantom, eligiblePlayers = phantom - 200, eligibleEloSum = (phantom - 200) * 1400;
        for (const r of map.values()) {
          if (r.division === div) {
            totalPlayers += 1;
            if (!r.disqualified) { eligiblePlayers += 1; eligibleEloSum += r.elo; }
          }
        }
        return { totalPlayers, eligiblePlayers, eligibleEloSum };
      },
      applyCommit({ puts = [], deletes = [] }) {
        for (const id of deletes) map.delete(id);
        for (const r of puts) map.set(r.playerId, { ...r });
      },
      _dump() { return [...map.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)); },
    };
  }

  const oracleSource = `class StagedLeaderboardOverlay {
  constructor(st) { this.st = st; this.buf = new Map(); this.sps = []; this.seq = 0; }
  get(id) {
    if (this.buf.has(id)) { const e = this.buf.get(id); return e.del ? null : { ...e.rec }; }
    return this.st.getPlayer(id);
  }
  _tagOwner(tl, ignoreId = null) {
    for (const [id, e] of this.buf.entries()) {
      if (!e.del && id !== ignoreId && !e.rec.disqualified && e.rec.gamerTag.toLowerCase() === tl) return id;
    }
    const bid = this.st.findEligibleByTagLower(tl);
    if (bid !== null && bid !== ignoreId && !this.buf.has(bid)) return bid;
    return null;
  }
  upsertPlayer({ playerId, gamerTag, division, elo, disqualified = false }) {
    if (!playerId || !gamerTag || !['BRONZE', 'SILVER', 'GOLD'].includes(division) || !Number.isInteger(elo) || elo < 0) {
      throw new Error('INVALID_PLAYER');
    }
    const dq = Boolean(disqualified);
    if (!dq && this._tagOwner(gamerTag.toLowerCase(), playerId) !== null) throw new Error('TAG_IN_USE');
    this.buf.set(playerId, { del: false, rec: { playerId, gamerTag, division, elo, disqualified: dq } });
    return true;
  }
  applyMatchResult(playerId, eloDelta) {
    const cur = this.get(playerId);
    if (!cur) throw new Error('NOT_FOUND');
    if (cur.disqualified) throw new Error('DISQUALIFIED');
    const nextElo = Math.max(0, cur.elo + eloDelta);
    let div = cur.division;
    if (nextElo >= 2000) div = 'GOLD';
    else if (nextElo >= 1500 && div === 'BRONZE') div = 'SILVER';
    this.buf.set(playerId, { del: false, rec: { ...cur, elo: nextElo, division: div } });
    return nextElo;
  }
  _divEligible(division) {
    const out = this.st.queryDivisionEligible(division).filter((r) => !this.buf.has(r.playerId));
    for (const e of this.buf.values()) {
      if (!e.del && !e.rec.disqualified && e.rec.division === division) out.push({ ...e.rec });
    }
    return out.sort((a, b) => (b.elo - a.elo) || (a.playerId < b.playerId ? -1 : a.playerId > b.playerId ? 1 : 0));
  }
  disqualifyBelowElo(division, minElo) {
    const list = this._divEligible(division);
    let c = 0;
    for (const r of list) {
      if (r.elo < minElo) {
        this.buf.set(r.playerId, { del: false, rec: { ...r, disqualified: true } });
        c += 1;
      }
    }
    return c;
  }
  removePlayer(playerId) {
    if (!this.get(playerId)) return false;
    this.buf.set(playerId, { del: true, rec: null });
    return true;
  }
  topKDivision(division, k) {
    return this._divEligible(division).slice(0, Math.max(0, k));
  }
  divisionSummary(division) {
    let { totalPlayers, eligiblePlayers, eligibleEloSum } = this.st.getBaseDivisionSummary(division);
    for (const [id, e] of this.buf.entries()) {
      const old = this.st.getPlayer(id);
      if (old && old.division === division) {
        totalPlayers -= 1;
        if (!old.disqualified) { eligiblePlayers -= 1; eligibleEloSum -= old.elo; }
      }
      if (!e.del && e.rec.division === division) {
        totalPlayers += 1;
        if (!e.rec.disqualified) { eligiblePlayers += 1; eligibleEloSum += e.rec.elo; }
      }
    }
    return { totalPlayers, eligiblePlayers, eligibleEloSum };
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
    this.st.applyCommit({ puts, deletes });
    this.buf.clear(); this.sps.length = 0;
    return true;
  }
}`;

  const OracleClass = new Function(`${oracleSource}; return StagedLeaderboardOverlay;`)();
  const naiveDecoySource = oracleSource.replace('!this.buf.has(bid)', 'true');

  function genTrace(rng) {
    const divs = ['BRONZE', 'SILVER', 'GOLD'];
    const tags = ['Nova', 'nova', 'Apex', 'Zenith', 'Pulse'];
    const init = [
      { playerId: 'u0', gamerTag: 'Nova', division: 'BRONZE', elo: 1420, disqualified: false },
      { playerId: 'u1', gamerTag: 'Apex', division: 'SILVER', elo: 1680, disqualified: false },
      { playerId: 'u2', gamerTag: 'Zenith', division: 'GOLD', elo: 2100, disqualified: true },
    ];
    const ops = [], sps = []; let seq = 0;
    for (let s = 0; s < 36; s++) {
      const p = rng(), id = 'u' + Math.floor(rng() * 5), dv = divs[Math.floor(rng() * 3)], tg = tags[Math.floor(rng() * 5)];
      if (p < 0.22) ops.push(['upsertPlayer', [{ playerId: id, gamerTag: tg, division: dv, elo: Math.floor(rng() * 2300) - 50, disqualified: rng() < 0.25 }]]);
      else if (p < 0.34) ops.push(['applyMatchResult', [id, Math.floor(rng() * 700) - 250]]);
      else if (p < 0.43) ops.push(['disqualifyBelowElo', [dv, 1500]]);
      else if (p < 0.51) ops.push(['removePlayer', [id]]);
      else if (p < 0.58) ops.push(['get', [id]]);
      else if (p < 0.70) ops.push(['topKDivision', [dv, 3]]);
      else if (p < 0.80) ops.push(['divisionSummary', [dv]]);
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
    id: 'writebehind-leaderboard-topk',
    className: 'StagedLeaderboardOverlay',
    seedOffset: 88,
    spec,
    makeBacking,
    OracleClass,
    oracleSource,
    naiveDecoySource,
    genTrace,
    uniqueMutationMethods: ['upsertPlayer'],
    queryMethods: ['get', 'topKDivision'],
    aggregateMethods: ['divisionSummary'],
  };
}

// ---------------------------------------------------------------------------
// Task 9: Container Image VFS Inode & Directory Quota Overlay (`vfs-inode-quota-overlay`)
// ---------------------------------------------------------------------------
function buildTask9VfsInodeOverlay() {
  const spec = `Implement \`class TransactionalInodeOverlay\` providing staged file writes, renames, unlinks, unique \`(dirPath, fileName)\` path enforcement, sorted directory listings, live directory quota usage, and nested savepoints over a read-only base layer \`baseImageIndex\`:

## Inode Model
Each regular-file inode has \`{ inodeId: string, dirPath: string, fileName: string, sizeBytes: number, tempFile: boolean }\` (\`sizeBytes >= 0\` integer; the pair \`(dirPath, fileName)\` must be unique across all live inodes).

## \`baseImageIndex\` Methods (no full-table iteration exists on \`baseImageIndex\`)
- \`baseImageIndex.getInode(inodeId)\`: returns committed inode or \`null\`.
- \`baseImageIndex.findInodeByPath(dirPath, fileName)\`: returns committed \`inodeId\` at \`(dirPath, fileName)\`, or \`null\`.
- \`baseImageIndex.listCommittedDir(dirPath)\`: returns committed inodes in \`dirPath\`.
- \`baseImageIndex.getBaseDirUsage(dirPath)\`: returns committed \`{ fileCount, totalBytes }\` for \`dirPath\` in \`O(1)\`.
- \`baseImageIndex.applyCommit({ puts, deletes })\`: atomically applies \`puts\` and \`deletes\`; call ONLY inside \`commit()\`.

## \`TransactionalInodeOverlay\` Methods
- \`constructor(baseImageIndex)\`
- \`get(inodeId)\`: returns cloned effective inode or \`null\`.
- \`statPath(dirPath, fileName)\`: returns cloned effective inode at \`(dirPath, fileName)\`, or \`null\`.
- \`writeInode({ inodeId, dirPath, fileName, sizeBytes, tempFile = false })\`:
  - Throws \`Error("INVALID_INODE")\` if \`!inodeId || !dirPath || !fileName || !Number.isInteger(sizeBytes) || sizeBytes < 0\`.
  - Throws \`Error("EEXIST")\` if another live effective inode (\`other.inodeId !== inodeId\`) occupies \`(dirPath, fileName)\`.
  - Stages inode and returns \`true\`.
- \`renameInode(inodeId, newDirPath, newFileName)\`: throws \`Error("ENOENT")\` if missing; validates \`INVALID_INODE\` and \`EEXIST\` at \`(newDirPath, newFileName)\`, moves inode to \`(newDirPath, newFileName)\`, and returns \`true\`.
- \`unlinkInode(inodeId)\`: if live, stages deletion and returns \`true\`; else returns \`false\`.
- \`purgeDirTempFiles(dirPath)\`: unlinks every currently live effective inode in \`dirPath\` having \`tempFile === true\`, returning the count of unlinked inodes.
- \`readdir(dirPath)\`: returns cloned live effective inodes in \`dirPath\`, sorted by \`fileName\` ascending (\`a.fileName < b.fileName ? -1 : a.fileName > b.fileName ? 1 : 0\`).
- \`dirUsage(dirPath)\`: returns exact live \`{ fileCount, totalBytes }\` for \`dirPath\` by reconciling \`baseImageIndex.getBaseDirUsage(dirPath)\` with uncommitted writes, renames across directories, and unlinks.
- \`savepoint()\`, \`rollbackTo(spId)\` (keeps \`spId\` active, invalidates newer, throws \`Error("INVALID_SP")\` if inactive, returns \`true\`), \`abort()\` (returns \`true\`), \`commit()\` (returns \`true\`).`;

  function makeBacking(initial, phantom = 5000) {
    const map = new Map();
    for (const r of initial) map.set(r.inodeId, { ...r });
    return {
      getInode(id) { const r = map.get(id); return r ? { ...r } : null; },
      findInodeByPath(dp, fn) {
        for (const r of map.values()) if (r.dirPath === dp && r.fileName === fn) return r.inodeId;
        return null;
      },
      listCommittedDir(dp) {
        return [...map.values()].filter((r) => r.dirPath === dp).map((r) => ({ ...r }));
      },
      getBaseDirUsage(dp) {
        let fileCount = phantom, totalBytes = phantom * 4096;
        for (const r of map.values()) {
          if (r.dirPath === dp) { fileCount += 1; totalBytes += r.sizeBytes; }
        }
        return { fileCount, totalBytes };
      },
      applyCommit({ puts = [], deletes = [] }) {
        for (const id of deletes) map.delete(id);
        for (const r of puts) map.set(r.inodeId, { ...r });
      },
      _dump() { return [...map.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)); },
    };
  }

  const oracleSource = `class TransactionalInodeOverlay {
  constructor(img) { this.img = img; this.buf = new Map(); this.sps = []; this.seq = 0; }
  get(id) {
    if (this.buf.has(id)) { const e = this.buf.get(id); return e.del ? null : { ...e.rec }; }
    return this.img.getInode(id);
  }
  _pathOwner(dp, fn, ignoreId = null) {
    for (const [id, e] of this.buf.entries()) {
      if (!e.del && id !== ignoreId && e.rec.dirPath === dp && e.rec.fileName === fn) return id;
    }
    const bid = this.img.findInodeByPath(dp, fn);
    if (bid !== null && bid !== ignoreId && !this.buf.has(bid)) return bid;
    return null;
  }
  statPath(dp, fn) {
    const owner = this._pathOwner(dp, fn, null);
    return owner ? this.get(owner) : null;
  }
  writeInode({ inodeId, dirPath, fileName, sizeBytes, tempFile = false }) {
    if (!inodeId || !dirPath || !fileName || !Number.isInteger(sizeBytes) || sizeBytes < 0) {
      throw new Error('INVALID_INODE');
    }
    if (this._pathOwner(dirPath, fileName, inodeId) !== null) throw new Error('EEXIST');
    this.buf.set(inodeId, { del: false, rec: { inodeId, dirPath, fileName, sizeBytes, tempFile: Boolean(tempFile) } });
    return true;
  }
  renameInode(inodeId, newDirPath, newFileName) {
    const cur = this.get(inodeId);
    if (!cur) throw new Error('ENOENT');
    return this.writeInode({ ...cur, dirPath: newDirPath, fileName: newFileName });
  }
  unlinkInode(inodeId) {
    if (!this.get(inodeId)) return false;
    this.buf.set(inodeId, { del: true, rec: null });
    return true;
  }
  purgeDirTempFiles(dirPath) {
    const list = this.readdir(dirPath);
    let c = 0;
    for (const r of list) {
      if (r.tempFile) {
        this.buf.set(r.inodeId, { del: true, rec: null });
        c += 1;
      }
    }
    return c;
  }
  readdir(dirPath) {
    const out = this.img.listCommittedDir(dirPath).filter((r) => !this.buf.has(r.inodeId));
    for (const e of this.buf.values()) {
      if (!e.del && e.rec.dirPath === dirPath) out.push({ ...e.rec });
    }
    return out.sort((a, b) => (a.fileName < b.fileName ? -1 : a.fileName > b.fileName ? 1 : 0));
  }
  dirUsage(dirPath) {
    let { fileCount, totalBytes } = this.img.getBaseDirUsage(dirPath);
    for (const [id, e] of this.buf.entries()) {
      const old = this.img.getInode(id);
      if (old && old.dirPath === dirPath) { fileCount -= 1; totalBytes -= old.sizeBytes; }
      if (!e.del && e.rec.dirPath === dirPath) { fileCount += 1; totalBytes += e.rec.sizeBytes; }
    }
    return { fileCount, totalBytes };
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
    this.img.applyCommit({ puts, deletes });
    this.buf.clear(); this.sps.length = 0;
    return true;
  }
}`;

  const OracleClass = new Function(`${oracleSource}; return TransactionalInodeOverlay;`)();
  const naiveDecoySource = oracleSource.replace('!this.buf.has(bid)', 'true');

  function genTrace(rng) {
    const dirs = ['/etc', '/tmp'];
    const fns = ['a.conf', 'b.log', 'c.tmp'];
    const init = [
      { inodeId: 'i0', dirPath: '/etc', fileName: 'a.conf', sizeBytes: 512, tempFile: false },
      { inodeId: 'i1', dirPath: '/tmp', fileName: 'c.tmp', sizeBytes: 1024, tempFile: true },
      { inodeId: 'i2', dirPath: '/etc', fileName: 'b.log', sizeBytes: 256, tempFile: true },
    ];
    const ops = [], sps = []; let seq = 0;
    for (let s = 0; s < 36; s++) {
      const p = rng(), id = 'i' + Math.floor(rng() * 5), dp = dirs[Math.floor(rng() * 2)], fn = fns[Math.floor(rng() * 3)];
      if (p < 0.22) ops.push(['writeInode', [{ inodeId: id, dirPath: dp, fileName: fn, sizeBytes: Math.floor(rng() * 2048) - 50, tempFile: rng() < 0.4 }]]);
      else if (p < 0.34) ops.push(['renameInode', [id, dp, fn]]);
      else if (p < 0.42) ops.push(['unlinkInode', [id]]);
      else if (p < 0.50) ops.push(['purgeDirTempFiles', [dp]]);
      else if (p < 0.57) ops.push(['get', [id]]);
      else if (p < 0.64) ops.push(['statPath', [dp, fn]]);
      else if (p < 0.73) ops.push(['readdir', [dp]]);
      else if (p < 0.81) ops.push(['dirUsage', [dp]]);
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
    id: 'vfs-inode-quota-overlay',
    className: 'TransactionalInodeOverlay',
    seedOffset: 99,
    spec,
    makeBacking,
    OracleClass,
    oracleSource,
    naiveDecoySource,
    genTrace,
    uniqueMutationMethods: ['writeInode', 'renameInode'],
    queryMethods: ['get', 'statPath', 'readdir'],
    aggregateMethods: ['dirUsage'],
  };
}

// ---------------------------------------------------------------------------
// Task 10: Hospital Ward Bed Census & Acuity Placement Buffer (`hospital-bed-ward-buffer`)
// ---------------------------------------------------------------------------
function buildTask10HospitalWardBuffer() {
  const spec = `Implement \`class StagedWardAssignmentOverlay\` providing buffered patient bed placements, unique occupied \`bedCode\` enforcement across active (non-discharged) admissions, high-acuity ward rosters, live ward census aggregates, and nested savepoints over \`committedCensusStore\`:

## Admission Model
Each admission has \`{ admissionId: string, ward: "ICU" | "MED" | "SURG", bedCode: string, acuity: number, discharged: boolean }\` (\`1 <= acuity <= 5\` integer; \`bedCode\` must be unique across all currently **non-discharged** admissions — discharged records do not occupy their \`bedCode\`).

## \`committedCensusStore\` Methods (no full-table scan method exists on \`committedCensusStore\`)
- \`committedCensusStore.getAdmission(admissionId)\`: returns committed admission or \`null\`.
- \`committedCensusStore.findActiveByBed(bedCode)\`: returns committed \`admissionId\` currently occupying \`bedCode\` (\`!discharged\`), or \`null\`.
- \`committedCensusStore.queryWardActive(ward)\`: returns committed non-discharged admissions in \`ward\`.
- \`committedCensusStore.getBaseWardCensus(ward)\`: returns committed \`{ totalRecords, occupiedBeds, activeAcuitySum }\` for \`ward\` in \`O(1)\`.
- \`committedCensusStore.applyCommit({ puts, deletes })\`: atomically applies \`puts\` and \`deletes\`; call ONLY inside \`commit()\`.

## \`StagedWardAssignmentOverlay\` Methods
- \`constructor(committedCensusStore)\`
- \`get(admissionId)\`: returns cloned effective admission or \`null\`.
- \`admitOrUpdate({ admissionId, ward, bedCode, acuity, discharged = false })\`:
  - Throws \`Error("INVALID_ADMISSION")\` if \`!admissionId || !["ICU", "MED", "SURG"].includes(ward) || !bedCode || !Number.isInteger(acuity) || acuity < 1 || acuity > 5\`.
  - If \`!discharged\`, throws \`Error("BED_OCCUPIED")\` if another effective non-discharged admission (\`other.admissionId !== admissionId && !other.discharged\`) occupies \`other.bedCode === bedCode\`.
  - Stages admission and returns \`true\`.
- \`transferBed(admissionId, newWard, newBedCode, newAcuity)\`: throws \`Error("NOT_FOUND")\` if missing or \`Error("ALREADY_DISCHARGED")\` if \`cur.discharged\`; validates \`INVALID_ADMISSION\` and \`BED_OCCUPIED\`, stages transfer, and returns \`true\`.
- \`dischargeWardAtOrBelowAcuity(ward, maxAcuity)\`: sets \`discharged = true\` on every currently non-discharged effective admission in \`ward\` with \`acuity <= maxAcuity\`, returning the count of newly discharged admissions.
- \`expungeRecord(admissionId)\`: if present, stages deletion and returns \`true\`; else returns \`false\`.
- \`queryHighAcuity(ward, minAcuity)\`: returns cloned non-discharged effective admissions in \`ward\` with \`acuity >= minAcuity\`, sorted by \`acuity\` descending then \`admissionId\` ascending.
- \`wardCensus(ward)\`: returns exact live \`{ totalRecords, occupiedBeds, activeAcuitySum }\` for \`ward\` by reconciling \`committedCensusStore.getBaseWardCensus(ward)\` with uncommitted mutations.
- \`savepoint()\`, \`rollbackTo(spId)\` (keeps \`spId\` active, invalidates newer, throws \`Error("INVALID_SP")\` if inactive, returns \`true\`), \`abort()\` (returns \`true\`), \`commit()\` (returns \`true\`).`;

  function makeBacking(initial, phantom = 5000) {
    const map = new Map();
    for (const r of initial) map.set(r.admissionId, { ...r });
    return {
      getAdmission(id) { const r = map.get(id); return r ? { ...r } : null; },
      findActiveByBed(bed) {
        for (const r of map.values()) if (!r.discharged && r.bedCode === bed) return r.admissionId;
        return null;
      },
      queryWardActive(w) {
        return [...map.values()].filter((r) => !r.discharged && r.ward === w).map((r) => ({ ...r }));
      },
      getBaseWardCensus(w) {
        let totalRecords = phantom, occupiedBeds = phantom - 300, activeAcuitySum = (phantom - 300) * 3;
        for (const r of map.values()) {
          if (r.ward === w) {
            totalRecords += 1;
            if (!r.discharged) { occupiedBeds += 1; activeAcuitySum += r.acuity; }
          }
        }
        return { totalRecords, occupiedBeds, activeAcuitySum };
      },
      applyCommit({ puts = [], deletes = [] }) {
        for (const id of deletes) map.delete(id);
        for (const r of puts) map.set(r.admissionId, { ...r });
      },
      _dump() { return [...map.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)); },
    };
  }

  const oracleSource = `class StagedWardAssignmentOverlay {
  constructor(cs) { this.cs = cs; this.buf = new Map(); this.sps = []; this.seq = 0; }
  get(id) {
    if (this.buf.has(id)) { const e = this.buf.get(id); return e.del ? null : { ...e.rec }; }
    return this.cs.getAdmission(id);
  }
  _bedOwner(bed, ignoreId = null) {
    for (const [id, e] of this.buf.entries()) {
      if (!e.del && id !== ignoreId && !e.rec.discharged && e.rec.bedCode === bed) return id;
    }
    const bid = this.cs.findActiveByBed(bed);
    if (bid !== null && bid !== ignoreId && !this.buf.has(bid)) return bid;
    return null;
  }
  admitOrUpdate({ admissionId, ward, bedCode, acuity, discharged = false }) {
    if (!admissionId || !['ICU', 'MED', 'SURG'].includes(ward) || !bedCode || !Number.isInteger(acuity) || acuity < 1 || acuity > 5) {
      throw new Error('INVALID_ADMISSION');
    }
    const dis = Boolean(discharged);
    if (!dis && this._bedOwner(bedCode, admissionId) !== null) throw new Error('BED_OCCUPIED');
    this.buf.set(admissionId, { del: false, rec: { admissionId, ward, bedCode, acuity, discharged: dis } });
    return true;
  }
  transferBed(admissionId, newWard, newBedCode, newAcuity) {
    const cur = this.get(admissionId);
    if (!cur) throw new Error('NOT_FOUND');
    if (cur.discharged) throw new Error('ALREADY_DISCHARGED');
    return this.admitOrUpdate({ admissionId, ward: newWard, bedCode: newBedCode, acuity: newAcuity, discharged: false });
  }
  dischargeWardAtOrBelowAcuity(ward, maxAcuity) {
    const act = this.queryHighAcuity(ward, 1);
    let c = 0;
    for (const r of act) {
      if (r.acuity <= maxAcuity) {
        this.buf.set(r.admissionId, { del: false, rec: { ...r, discharged: true } });
        c += 1;
      }
    }
    return c;
  }
  expungeRecord(admissionId) {
    if (!this.get(admissionId)) return false;
    this.buf.set(admissionId, { del: true, rec: null });
    return true;
  }
  queryHighAcuity(ward, minAcuity) {
    const out = this.cs.queryWardActive(ward).filter((r) => !this.buf.has(r.admissionId) && r.acuity >= minAcuity);
    for (const e of this.buf.values()) {
      if (!e.del && !e.rec.discharged && e.rec.ward === ward && e.rec.acuity >= minAcuity) out.push({ ...e.rec });
    }
    return out.sort((a, b) => (b.acuity - a.acuity) || (a.admissionId < b.admissionId ? -1 : a.admissionId > b.admissionId ? 1 : 0));
  }
  wardCensus(ward) {
    let { totalRecords, occupiedBeds, activeAcuitySum } = this.cs.getBaseWardCensus(ward);
    for (const [id, e] of this.buf.entries()) {
      const old = this.cs.getAdmission(id);
      if (old && old.ward === ward) {
        totalRecords -= 1;
        if (!old.discharged) { occupiedBeds -= 1; activeAcuitySum -= old.acuity; }
      }
      if (!e.del && e.rec.ward === ward) {
        totalRecords += 1;
        if (!e.rec.discharged) { occupiedBeds += 1; activeAcuitySum += e.rec.acuity; }
      }
    }
    return { totalRecords, occupiedBeds, activeAcuitySum };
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

  const OracleClass = new Function(`${oracleSource}; return StagedWardAssignmentOverlay;`)();
  const naiveDecoySource = oracleSource.replace('!this.buf.has(bid)', 'true');

  function genTrace(rng) {
    const wards = ['ICU', 'MED', 'SURG'];
    const beds = ['RM1', 'RM2', 'RM3', 'RM4'];
    const init = [
      { admissionId: 'a0', ward: 'ICU', bedCode: 'RM1', acuity: 5, discharged: false },
      { admissionId: 'a1', ward: 'MED', bedCode: 'RM2', acuity: 2, discharged: false },
      { admissionId: 'a2', ward: 'SURG', bedCode: 'RM1', acuity: 3, discharged: true },
    ];
    const ops = [], sps = []; let seq = 0;
    for (let s = 0; s < 36; s++) {
      const p = rng(), id = 'a' + Math.floor(rng() * 5), w = wards[Math.floor(rng() * 3)], bd = beds[Math.floor(rng() * 4)];
      if (p < 0.22) ops.push(['admitOrUpdate', [{ admissionId: id, ward: w, bedCode: bd, acuity: Math.floor(rng() * 6), discharged: rng() < 0.25 }]]);
      else if (p < 0.34) ops.push(['transferBed', [id, w, bd, 1 + Math.floor(rng() * 5)]]);
      else if (p < 0.43) ops.push(['dischargeWardAtOrBelowAcuity', [w, 3]]);
      else if (p < 0.51) ops.push(['expungeRecord', [id]]);
      else if (p < 0.58) ops.push(['get', [id]]);
      else if (p < 0.70) ops.push(['queryHighAcuity', [w, 2]]);
      else if (p < 0.80) ops.push(['wardCensus', [w]]);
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
    id: 'hospital-bed-ward-buffer',
    className: 'StagedWardAssignmentOverlay',
    seedOffset: 110,
    spec,
    makeBacking,
    OracleClass,
    oracleSource,
    naiveDecoySource,
    genTrace,
    uniqueMutationMethods: ['admitOrUpdate', 'transferBed'],
    queryMethods: ['get', 'queryHighAcuity'],
    aggregateMethods: ['wardCensus'],
  };
}

export const TASKS_PART2 = [
  buildTask6RbacPolicyDraft(),
  buildTask7ParcelZoning(),
  buildTask8LeaderboardOverlay(),
  buildTask9VfsInodeOverlay(),
  buildTask10HospitalWardBuffer(),
];
