const SHARED_HRW_MIX = `
  function mix01(key, id) {
    const s = String(key).length + ':' + key + '|' + id;
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    h ^= h >>> 16;
    h = Math.imul(h, 0x85ebca6b);
    h ^= h >>> 13;
    h = Math.imul(h, 0xc2b2ae35);
    h = (h ^ (h >>> 16)) >>> 0;
    return (h + 0.5) / 4294967296;
  }
`;

export const TASKS_PART2 = [
  // 6. Object-Storage Erasure-Stripe Chassis-Disjoint Allocator
  {
    id: 's3-erasure-stripe-rack-allocator',
    className: 'ObjectStripeAllocator',
    spec: `Implement \`class ObjectStripeAllocator\` in plain JavaScript allocating object-storage erasure-coding stripes across capacity-weighted storage targets in distinct hardware chassis with bounded-load put-batch placement:

## API & Behavioral Contract
- \`constructor()\`: zero-argument constructor.
- \`addTarget(targetId, chassisId, capacityWeight)\`: adds or updates \`targetId\` in \`chassisId\` with \`capacityWeight > 0\` (throw Error if \`capacityWeight <= 0\`).
- \`removeTarget(targetId)\`: removes \`targetId\` (no-op if absent).
- \`leadTarget(objectKey)\`: returns top-ranked \`targetId\` for \`objectKey\` (\`null\` if cluster is empty), satisfying strict consistent monotonicity (\`0\` peer-to-peer churn on \`addTarget\`/\`removeTarget\` and weight increases) and exact weight proportionality (\`capacityWeight_i / totalWeight\` within \`±3.5%\` across 4,000 object keys on \`5 : 3 : 1\`).
- \`allocateChassisDisjointStripe(objectKey, stripeWidth)\`: (\`[]\` if \`stripeWidth === 0\`; throw an \`Error\` if \`stripeWidth < 0\` OR if fewer than \`stripeWidth\` distinct \`chassisId\`s currently exist in the cluster!) returns exactly \`stripeWidth\` \`targetId\`s in descending preference order for \`objectKey\` across **distinct \`chassisId\`s**.
- \`allocateBatchBounded(objectKeys, slackEps)\`: (\`[]\` if \`objectKeys.length === 0\`; throw Error if \`objectKeys.length > 0\` and cluster is empty) assigns each \`objectKey\` sequentially to the first target in its consistent ranking with batch count \`< Math.ceil((1 + slackEps) * objectKeys.length * (capacityWeight_i / totalWeight))\`, returning \`string[]\` of assigned \`targetId\`s.`,
    oracleSource: `class ObjectStripeAllocator {
  constructor() { this.targets = new Map(); }
  addTarget(targetId, chassisId, capacityWeight) {
    if (!(capacityWeight > 0)) throw new Error('Bad weight');
    this.targets.set(targetId, { id: targetId, ch: chassisId, w: capacityWeight });
  }
  removeTarget(targetId) { this.targets.delete(targetId); }
  _rank(key) {
    ${SHARED_HRW_MIX}
    const arr = [];
    for (const t of this.targets.values()) arr.push({ t, s: -t.w / Math.log(mix01(key, t.id)) });
    arr.sort((a, b) => (b.s - a.s) || (a.t.id < b.t.id ? -1 : a.t.id > b.t.id ? 1 : 0));
    return arr;
  }
  leadTarget(objectKey) {
    if (this.targets.size === 0) return null;
    return this._rank(objectKey)[0].t.id;
  }
  allocateChassisDisjointStripe(objectKey, stripeWidth) {
    if (stripeWidth < 0) throw new Error('Negative width');
    if (stripeWidth === 0) return [];
    const out = [], seen = new Set();
    for (const { t } of this._rank(objectKey)) {
      if (seen.has(t.ch)) continue;
      seen.add(t.ch);
      out.push(t.id);
      if (out.length === stripeWidth) return out;
    }
    throw new Error('Insufficient distinct chassis');
  }
  allocateBatchBounded(objectKeys, slackEps) {
    if (objectKeys.length === 0) return [];
    if (this.targets.size === 0) throw new Error('Empty');
    let tot = 0;
    for (const t of this.targets.values()) tot += t.w;
    const cap = new Map(), load = new Map();
    for (const t of this.targets.values()) {
      cap.set(t.id, Math.ceil((1 + slackEps) * objectKeys.length * (t.w / tot)));
      load.set(t.id, 0);
    }
    return objectKeys.map((k) => {
      for (const { t } of this._rank(k)) {
        if (load.get(t.id) < cap.get(t.id)) {
          load.set(t.id, load.get(t.id) + 1);
          return t.id;
        }
      }
      throw new Error('Cap');
    });
  }
}`,
    naiveDecoySource: `class ObjectStripeAllocator {
  constructor() {}
  addTarget() {}
  removeTarget() {}
  leadTarget() { return null; }
  allocateChassisDisjointStripe() { return []; }
  allocateBatchBounded() { return []; }
}`,
    gate1Script: `
      const a = new __CandidateClass();
      a.addTarget('t1', 'c1', 4);
      a.addTarget('t2', 'c2', 4);
      a.addTarget('t3', 'c3', 2);
      const N = 3000;
      const pre = Array.from({ length: N }, (_, i) => a.leadTarget('s3://' + i));
      a.addTarget('t4', 'c4', 2);
      for (let i = 0; i < N; i++) {
        const cur = a.leadTarget('s3://' + i);
        if (cur !== pre[i] && cur !== 't4') return 'add_churn';
      }
      return 'ok';
    `,
    gate2Script: `
      const a = new __CandidateClass();
      a.addTarget('t1', 'c1', 5);
      a.addTarget('t2', 'c2', 3);
      a.addTarget('t3', 'c3', 1);
      const N = 4000;
      const cnt = { t1: 0, t2: 0, t3: 0 };
      for (let i = 0; i < N; i++) cnt[a.leadTarget('blob/' + i)]++;
      if (Math.abs(cnt.t1 / N - 5 / 9) > 0.035 || Math.abs(cnt.t2 / N - 3 / 9) > 0.035 || Math.abs(cnt.t3 / N - 1 / 9) > 0.035) {
        return 'skew: ' + JSON.stringify(cnt);
      }
      return 'ok';
    `,
    gate3Script: `
      const a = new __CandidateClass();
      a.addTarget('t1', 'chA', 10);
      a.addTarget('t2', 'chA', 9);
      a.addTarget('t3', 'chB', 2);
      const ch = { t1: 'chA', t2: 'chA', t3: 'chB' };
      const st = a.allocateChassisDisjointStripe('obj1', 2);
      if (st.length !== 2 || ch[st[0]] === ch[st[1]]) return 'stripe_collision';
      let threw = false;
      try { a.allocateChassisDisjointStripe('obj1', 3); } catch { threw = true; }
      if (!threw) return 'insufficient_chassis_did_not_throw';
      return 'ok';
    `,
    gate4Script: `
      const a = new __CandidateClass();
      a.addTarget('t1', 'c1', 6);
      a.addTarget('t2', 'c2', 4);
      const batch = new Array(800).fill('HOT_BUCKET_INDEX');
      // slackEps = 0.125 => 1.125 * 800 = 900 => caps: t1=540, t2=360 (exact!)
      const expected = __expectedBatch(batch, { t1: 540, t2: 360 },
        key => a.leadTarget(key), (key, n) => a.allocateChassisDisjointStripe(key, n));
      const out = a.allocateBatchBounded(batch, 0.125);
      if (!__deepEqual(out, expected.assigned)) return 'incorrect_ranked_spillover';
      return 'ok';
    `,
  },

  // 7. Weighted Canary & Tenant-Sticky GraphQL Subgraph Balancer
  {
    id: 'graphql-subgraph-gateway-balancer',
    className: 'SubgraphCanaryRouter',
    spec: `Implement \`class SubgraphCanaryRouter\` in plain JavaScript routing tenant-sticky GraphQL subgraph calls across weighted canary/stable cluster deployments with zone-diverse failover chains and bounded-load window dispatching:

## API & Behavioral Contract
- \`constructor()\`: zero-argument constructor.
- \`setEndpoint(endpointId, clusterZone, trafficWeight)\`: registers or updates \`endpointId\` in \`clusterZone\` with \`trafficWeight > 0\` (throw Error if \`trafficWeight <= 0\`), preserving strict weight-increase monotonicity (\`0\` tenants move away from an endpoint whose canary \`trafficWeight\` is ramped up, and \`0\` tenants move between untouched endpoints!).
- \`deleteEndpoint(endpointId)\`: removes \`endpointId\` (no-op if absent).
- \`selectEndpoint(tenantKey)\`: returns top-ranked \`endpointId\` (\`null\` if empty), with strict add/delete monotonicity and exact weight proportionality (\`trafficWeight_i / totalWeight\` within \`±3.5%\` across 4,000 tenants on \`5 : 3 : 1\` and \`9 : 1\` canary splits).
- \`failoverChainByZone(tenantKey, maxZones)\`: returns up to \`maxZones\` (\`[]\` if \`<= 0\` or empty) \`endpointId\`s in preference order across **distinct \`clusterZone\`s**.
- \`dispatchWindowBounded(tenantKeys, slackEps)\`: (\`{}\` if \`tenantKeys.length === 0\`; throw Error if \`tenantKeys.length > 0\` and empty) assigns each key sequentially to the first endpoint in its consistent preference ranking with window load \`< Math.ceil((1 + slackEps) * tenantKeys.length * (trafficWeight_i / totalWeight))\`, returning \`Record<string, number>\` of non-zero assigned counts.`,
    oracleSource: `class SubgraphCanaryRouter {
  constructor() { this.eps = new Map(); }
  setEndpoint(endpointId, clusterZone, trafficWeight) {
    if (!(trafficWeight > 0)) throw new Error('Bad weight');
    this.eps.set(endpointId, { id: endpointId, zone: clusterZone, w: trafficWeight });
  }
  deleteEndpoint(endpointId) { this.eps.delete(endpointId); }
  _rank(key) {
    ${SHARED_HRW_MIX}
    const arr = [];
    for (const e of this.eps.values()) arr.push({ e, s: -e.w / Math.log(mix01(key, e.id)) });
    arr.sort((a, b) => (b.s - a.s) || (a.e.id < b.e.id ? -1 : a.e.id > b.e.id ? 1 : 0));
    return arr;
  }
  selectEndpoint(tenantKey) {
    if (this.eps.size === 0) return null;
    return this._rank(tenantKey)[0].e.id;
  }
  failoverChainByZone(tenantKey, maxZones) {
    if (!(maxZones > 0) || this.eps.size === 0) return [];
    const out = [], seen = new Set();
    for (const { e } of this._rank(tenantKey)) {
      if (seen.has(e.zone)) continue;
      seen.add(e.zone);
      out.push(e.id);
      if (out.length === maxZones) break;
    }
    return out;
  }
  dispatchWindowBounded(tenantKeys, slackEps) {
    if (tenantKeys.length === 0) return {};
    if (this.eps.size === 0) throw new Error('Empty');
    let tot = 0;
    for (const e of this.eps.values()) tot += e.w;
    const cap = new Map(), load = new Map();
    for (const e of this.eps.values()) {
      cap.set(e.id, Math.ceil((1 + slackEps) * tenantKeys.length * (e.w / tot)));
      load.set(e.id, 0);
    }
    for (const k of tenantKeys) {
      for (const { e } of this._rank(k)) {
        if (load.get(e.id) < cap.get(e.id)) {
          load.set(e.id, load.get(e.id) + 1);
          break;
        }
      }
    }
    const out = {};
    for (const [id, c] of load.entries()) if (c > 0) out[id] = c;
    return out;
  }
}`,
    naiveDecoySource: `class SubgraphCanaryRouter {
  constructor() {}
  setEndpoint() {}
  deleteEndpoint() {}
  selectEndpoint() { return null; }
  failoverChainByZone() { return []; }
  dispatchWindowBounded() { return {}; }
}`,
    gate1Script: `
      const r = new __CandidateClass();
      r.setEndpoint('stable1', 'z1', 45);
      r.setEndpoint('stable2', 'z2', 45);
      r.setEndpoint('canary', 'z1', 10);
      const N = 3000;
      const pre = Array.from({ length: N }, (_, i) => r.selectEndpoint('org-' + i));
      // Ramp canary from 10 -> 30: zero tenants move away from canary or between stable1 <-> stable2!
      r.setEndpoint('canary', 'z1', 30);
      for (let i = 0; i < N; i++) {
        const cur = r.selectEndpoint('org-' + i);
        if (cur !== pre[i] && cur !== 'canary') return 'canary_ramp_churn: ' + pre[i] + ' -> ' + cur;
      }
      return 'ok';
    `,
    gate2Script: `
      const r = new __CandidateClass();
      r.setEndpoint('e1', 'z1', 5);
      r.setEndpoint('e2', 'z2', 3);
      r.setEndpoint('e3', 'z3', 1);
      const N = 4000;
      const cnt = { e1: 0, e2: 0, e3: 0 };
      for (let i = 0; i < N; i++) cnt[r.selectEndpoint('tenant_' + i)]++;
      if (Math.abs(cnt.e1 / N - 5 / 9) > 0.035 || Math.abs(cnt.e2 / N - 3 / 9) > 0.035 || Math.abs(cnt.e3 / N - 1 / 9) > 0.035) {
        return 'skew: ' + JSON.stringify(cnt);
      }
      return 'ok';
    `,
    gate3Script: `
      const r = new __CandidateClass();
      r.setEndpoint('e1', 'use1', 9);
      r.setEndpoint('e2', 'use1', 8);
      r.setEndpoint('e3', 'usw2', 2);
      const z = { e1: 'use1', e2: 'use1', e3: 'usw2' };
      for (let i = 0; i < 30; i++) {
        const c = r.failoverChainByZone('t' + i, 2);
        if (c.length !== 2 || z[c[0]] === z[c[1]]) return 'zone_dup';
      }
      return 'ok';
    `,
    gate4Script: `
      const r = new __CandidateClass();
      r.setEndpoint('e1', 'z1', 7);
      r.setEndpoint('e2', 'z2', 3);
      const batch = new Array(800).fill('MEGA_CORP');
      // slackEps = 0.125 => 1.125 * 800 = 900 => caps: e1=630, e2=270 (exact!)
      const expected = __expectedBatch(batch, { e1: 630, e2: 270 },
        key => r.selectEndpoint(key), (key, n) => r.failoverChainByZone(key, n));
      const d = r.dispatchWindowBounded(batch, 0.125);
      if (!__deepEqual(d, expected.loads)) return 'incorrect_ranked_spillover';
      return 'ok';
    `,
  },

  // 8. Distributed Search Shard Query Director with Health Quarantine
  {
    id: 'search-index-shard-replica-router',
    className: 'SearchShardDirector',
    spec: `Implement \`class SearchShardDirector\` in plain JavaScript directing search queries across QPS-weighted shard replicas in distinct power cabinets, supporting reversible replica health quarantine and bounded-load query batch routing:

## API & Behavioral Contract
- \`constructor()\`: zero-argument constructor.
- \`addReplica(replicaId, cabinetId, qpsWeight)\`: adds or updates \`replicaId\` in \`cabinetId\` with \`qpsWeight > 0\` (unquarantined by default; throw Error if \`qpsWeight <= 0\`).
- \`removeReplica(replicaId)\`: permanently removes \`replicaId\` (no-op if absent).
- \`setQuarantined(replicaId, isQuarantined)\`: toggles boolean quarantine flag on existing \`replicaId\` (throw Error if \`replicaId\` is not registered). Quarantined replicas are excluded from all routing, replica selection, and bounded-load capacity totals just like removed replicas, while un-quarantining (\`false\`) restores the replica with its saved \`cabinetId\` and \`qpsWeight\` and **exact consistent-hashing monotonicity** (\`0\` queries move between other healthy replicas!).
- \`routeQuery(queryHash)\`: returns top-ranked healthy (unquarantined) \`replicaId\` (\`null\` if no healthy replicas exist), with strict monotonicity and exact weight proportionality (\`qpsWeight_i / totalHealthyWeight\` within \`±3.5%\` across 4,000 queries on \`5 : 3 : 1\`).
- \`cabinetDisjointTargets(queryHash, k)\`: returns up to \`k\` (\`[]\` if \`<= 0\` or no healthy replicas) healthy \`replicaId\`s in preference order across **distinct \`cabinetId\`s**.
- \`routeQueryBatchBounded(queryHashes, slackEps)\`: (\`[]\` if \`queryHashes.length === 0\`; throw Error if \`queryHashes.length > 0\` and no healthy replicas exist) routes each query sequentially to the first healthy replica in its consistent ranking with batch count \`< Math.ceil((1 + slackEps) * queryHashes.length * (qpsWeight_i / totalHealthyWeight))\`, returning \`string[]\` of assigned \`replicaId\`s.`,
    oracleSource: `class SearchShardDirector {
  constructor() { this.reps = new Map(); }
  addReplica(replicaId, cabinetId, qpsWeight) {
    if (!(qpsWeight > 0)) throw new Error('Bad weight');
    const prev = this.reps.get(replicaId);
    this.reps.set(replicaId, { id: replicaId, cab: cabinetId, w: qpsWeight, q: prev ? prev.q : false });
  }
  removeReplica(replicaId) { this.reps.delete(replicaId); }
  setQuarantined(replicaId, isQuarantined) {
    const r = this.reps.get(replicaId);
    if (!r) throw new Error('Unknown replica');
    r.q = Boolean(isQuarantined);
  }
  _healthy() {
    const out = [];
    for (const r of this.reps.values()) if (!r.q) out.push(r);
    return out;
  }
  _rank(key, healthy) {
    ${SHARED_HRW_MIX}
    const arr = healthy.map((r) => ({ r, s: -r.w / Math.log(mix01(key, r.id)) }));
    arr.sort((a, b) => (b.s - a.s) || (a.r.id < b.r.id ? -1 : a.r.id > b.r.id ? 1 : 0));
    return arr;
  }
  routeQuery(queryHash) {
    const h = this._healthy();
    if (h.length === 0) return null;
    return this._rank(queryHash, h)[0].r.id;
  }
  cabinetDisjointTargets(queryHash, k) {
    const h = this._healthy();
    if (!(k > 0) || h.length === 0) return [];
    const out = [], seen = new Set();
    for (const { r } of this._rank(queryHash, h)) {
      if (seen.has(r.cab)) continue;
      seen.add(r.cab);
      out.push(r.id);
      if (out.length === k) break;
    }
    return out;
  }
  routeQueryBatchBounded(queryHashes, slackEps) {
    if (queryHashes.length === 0) return [];
    const h = this._healthy();
    if (h.length === 0) throw new Error('No healthy replicas');
    let tot = 0;
    for (const r of h) tot += r.w;
    const cap = new Map(), load = new Map();
    for (const r of h) {
      cap.set(r.id, Math.ceil((1 + slackEps) * queryHashes.length * (r.w / tot)));
      load.set(r.id, 0);
    }
    return queryHashes.map((q) => {
      for (const { r } of this._rank(q, h)) {
        if (load.get(r.id) < cap.get(r.id)) {
          load.set(r.id, load.get(r.id) + 1);
          return r.id;
        }
      }
      throw new Error('Cap');
    });
  }
}`,
    naiveDecoySource: `class SearchShardDirector {
  constructor() {}
  addReplica() {}
  removeReplica() {}
  setQuarantined() {}
  routeQuery() { return null; }
  cabinetDisjointTargets() { return []; }
  routeQueryBatchBounded() { return []; }
}`,
    gate1Script: `
      const d = new __CandidateClass();
      d.addReplica('r1', 'cab1', 4);
      d.addReplica('r2', 'cab2', 4);
      d.addReplica('r3', 'cab3', 4);
      const N = 3000;
      const pre = Array.from({ length: N }, (_, i) => d.routeQuery('q-' + i));
      d.setQuarantined('r2', true);
      for (let i = 0; i < N; i++) {
        const cur = d.routeQuery('q-' + i);
        if (cur === 'r2') return 'routed_to_quarantined';
        if (pre[i] !== 'r2' && cur !== pre[i]) return 'quarantine_churn';
      }
      d.setQuarantined('r2', false);
      for (let i = 0; i < N; i++) {
        if (d.routeQuery('q-' + i) !== pre[i]) return 'unquarantine_not_restored';
      }
      return 'ok';
    `,
    gate2Script: `
      const d = new __CandidateClass();
      d.addReplica('r1', 'c1', 5);
      d.addReplica('r2', 'c2', 3);
      d.addReplica('r3', 'c3', 1);
      d.addReplica('r_sick', 'c4', 100);
      d.setQuarantined('r_sick', true);
      const N = 4000;
      const cnt = { r1: 0, r2: 0, r3: 0 };
      for (let i = 0; i < N; i++) cnt[d.routeQuery('vec:' + i)]++;
      if (Math.abs(cnt.r1 / N - 5 / 9) > 0.035 || Math.abs(cnt.r2 / N - 3 / 9) > 0.035 || Math.abs(cnt.r3 / N - 1 / 9) > 0.035) {
        return 'skew: ' + JSON.stringify(cnt);
      }
      return 'ok';
    `,
    gate3Script: `
      const d = new __CandidateClass();
      d.addReplica('r1', 'cabA', 10);
      d.addReplica('r2', 'cabA', 9);
      d.addReplica('r3', 'cabB', 2);
      const cab = { r1: 'cabA', r2: 'cabA', r3: 'cabB' };
      for (let i = 0; i < 30; i++) {
        const t = d.cabinetDisjointTargets('q' + i, 2);
        if (t.length !== 2 || cab[t[0]] === cab[t[1]]) return 'cab_collision';
      }
      d.setQuarantined('r1', true);
      d.setQuarantined('r2', true);
      d.setQuarantined('r3', true);
      if (d.routeQuery('q0') !== null) return 'all_quarantined_not_null';
      return 'ok';
    `,
    gate4Script: `
      const d = new __CandidateClass();
      d.addReplica('r1', 'c1', 6);
      d.addReplica('r2', 'c2', 4);
      d.addReplica('r3', 'c3', 50);
      d.setQuarantined('r3', true);
      const batch = new Array(800).fill('TRENDING_QUERY');
      // slackEps = 0.125 => caps: r1=540, r2=360 (exact!)
      const expected = __expectedBatch(batch, { r1: 540, r2: 360 },
        key => d.routeQuery(key), (key, n) => d.cabinetDisjointTargets(key, n));
      const out = d.routeQueryBatchBounded(batch, 0.125);
      if (!__deepEqual(out, expected.assigned)) return 'incorrect_ranked_spillover';
      return 'ok';
    `,
  },

  // 9. Multi-Region Payment Ledger Cell Router
  {
    id: 'payment-ledger-cell-router',
    className: 'LedgerCellRouter',
    spec: `Implement \`class LedgerCellRouter\` in plain JavaScript routing merchant payment settlements across TPS-weighted regional ledger cells with region-redundant standby selection and bounded-load flash-sale spillover:

## API & Behavioral Contract
- \`constructor()\`: zero-argument constructor.
- \`registerCell(cellId, regionId, tpsWeight)\`: registers or updates \`cellId\` in \`regionId\` with \`tpsWeight > 0\` (throw Error if \`tpsWeight <= 0\`).
- \`retireCell(cellId)\`: removes \`cellId\` (no-op if absent).
- \`adjustTpsWeight(cellId, tpsWeight)\`: updates existing \`cellId\` to \`tpsWeight > 0\` (throw Error if absent or \`<= 0\`), preserving strict monotonicity.
- \`resolveCell(merchantId)\`: returns primary \`cellId\` for \`merchantId\` (\`null\` if empty), with strict consistent monotonicity and exact weight proportionality (\`tpsWeight_i / totalTps\` within \`±3.5%\` across 4,000 merchants on \`6 : 2 : 1\`).
- \`regionRedundantCells(merchantId, regionCount)\`: returns up to \`regionCount\` (\`[]\` if \`<= 0\` or empty) \`cellId\`s in preference order across **distinct \`regionId\`s**.
- \`routeTransactionsBounded(merchantIds, slackEps)\`: (\`{ cellByIndex: [], loadByCell: {} }\` if \`merchantIds.length === 0\`; throw Error if \`merchantIds.length > 0\` and empty):
  - Assigns each transaction sequentially to the first cell in \`merchantId\`'s consistent ranking with batch load \`< Math.ceil((1 + slackEps) * merchantIds.length * (tpsWeight_i / totalTps))\`.
  - Returns \`{ cellByIndex: string[], loadByCell: Record<string, number> }\` (including only cells with \`> 0\` assigned transactions in \`loadByCell\`).`,
    oracleSource: `class LedgerCellRouter {
  constructor() { this.cells = new Map(); }
  registerCell(cellId, regionId, tpsWeight) {
    if (!(tpsWeight > 0)) throw new Error('Bad weight');
    this.cells.set(cellId, { id: cellId, reg: regionId, w: tpsWeight });
  }
  retireCell(cellId) { this.cells.delete(cellId); }
  adjustTpsWeight(cellId, tpsWeight) {
    const c = this.cells.get(cellId);
    if (!c || !(tpsWeight > 0)) throw new Error('Bad adjust');
    c.w = tpsWeight;
  }
  _rank(key) {
    ${SHARED_HRW_MIX}
    const arr = [];
    for (const c of this.cells.values()) arr.push({ c, s: -c.w / Math.log(mix01(key, c.id)) });
    arr.sort((a, b) => (b.s - a.s) || (a.c.id < b.c.id ? -1 : a.c.id > b.c.id ? 1 : 0));
    return arr;
  }
  resolveCell(merchantId) {
    if (this.cells.size === 0) return null;
    return this._rank(merchantId)[0].c.id;
  }
  regionRedundantCells(merchantId, regionCount) {
    if (!(regionCount > 0) || this.cells.size === 0) return [];
    const out = [], seen = new Set();
    for (const { c } of this._rank(merchantId)) {
      if (seen.has(c.reg)) continue;
      seen.add(c.reg);
      out.push(c.id);
      if (out.length === regionCount) break;
    }
    return out;
  }
  routeTransactionsBounded(merchantIds, slackEps) {
    if (merchantIds.length === 0) return { cellByIndex: [], loadByCell: {} };
    if (this.cells.size === 0) throw new Error('Empty');
    let tot = 0;
    for (const c of this.cells.values()) tot += c.w;
    const cap = new Map(), load = new Map();
    for (const c of this.cells.values()) {
      cap.set(c.id, Math.ceil((1 + slackEps) * merchantIds.length * (c.w / tot)));
      load.set(c.id, 0);
    }
    const cellByIndex = merchantIds.map((m) => {
      for (const { c } of this._rank(m)) {
        if (load.get(c.id) < cap.get(c.id)) {
          load.set(c.id, load.get(c.id) + 1);
          return c.id;
        }
      }
      throw new Error('Cap');
    });
    const loadByCell = {};
    for (const [id, n] of load.entries()) if (n > 0) loadByCell[id] = n;
    return { cellByIndex, loadByCell };
  }
}`,
    naiveDecoySource: `class LedgerCellRouter {
  constructor() {}
  registerCell() {}
  retireCell() {}
  adjustTpsWeight() {}
  resolveCell() { return null; }
  regionRedundantCells() { return []; }
  routeTransactionsBounded() { return { cellByIndex: [], loadByCell: {} }; }
}`,
    gate1Script: `
      const r = new __CandidateClass();
      r.registerCell('c1', 'us', 3);
      r.registerCell('c2', 'eu', 3);
      r.registerCell('c3', 'ap', 3);
      const N = 3000;
      const pre = Array.from({ length: N }, (_, i) => r.resolveCell('m#' + i));
      r.registerCell('c4', 'sa', 3);
      for (let i = 0; i < N; i++) {
        const cur = r.resolveCell('m#' + i);
        if (cur !== pre[i] && cur !== 'c4') return 'add_churn';
      }
      return 'ok';
    `,
    gate2Script: `
      const r = new __CandidateClass();
      r.registerCell('c1', 'r1', 6);
      r.registerCell('c2', 'r2', 2);
      r.registerCell('c3', 'r3', 1);
      const N = 4000;
      const cnt = { c1: 0, c2: 0, c3: 0 };
      for (let i = 0; i < N; i++) cnt[r.resolveCell('merch-' + i)]++;
      if (Math.abs(cnt.c1 / N - 6 / 9) > 0.035 || Math.abs(cnt.c2 / N - 2 / 9) > 0.035 || Math.abs(cnt.c3 / N - 1 / 9) > 0.035) {
        return 'skew: ' + JSON.stringify(cnt);
      }
      return 'ok';
    `,
    gate3Script: `
      const r = new __CandidateClass();
      r.registerCell('c1', 'us', 10);
      r.registerCell('c2', 'us', 9);
      r.registerCell('c3', 'eu', 2);
      const reg = { c1: 'us', c2: 'us', c3: 'eu' };
      for (let i = 0; i < 30; i++) {
        const red = r.regionRedundantCells('m' + i, 2);
        if (red.length !== 2 || reg[red[0]] === reg[red[1]]) return 'reg_dup';
      }
      return 'ok';
    `,
    gate4Script: `
      const r = new __CandidateClass();
      r.registerCell('c1', 'us', 5);
      r.registerCell('c2', 'eu', 5);
      const batch = new Array(800).fill('FLASH_SALE_MERCHANT');
      // slackEps = 0.125 => 1.125 * 800 * 0.5 = 450 (exact!)
      const expected = __expectedBatch(batch, { c1: 450, c2: 450 },
        key => r.resolveCell(key), (key, n) => r.regionRedundantCells(key, n));
      const res = r.routeTransactionsBounded(batch, 0.125);
      if (!__deepEqual(res, { cellByIndex: expected.assigned, loadByCell: expected.loads })) return 'incorrect_ranked_spillover';
      return 'ok';
    `,
  },

  // 10. ML Feature-Store Weighted Redis Cluster Router
  {
    id: 'feature-store-redis-cluster-router',
    className: 'FeatureCacheSharder',
    spec: `Implement \`class FeatureCacheSharder\` in plain JavaScript sharding ML entity feature vectors across memory-weighted Redis shards in distinct server racks, supporting multi-key primary pipeline grouping and bounded-load hot-entity read spillover:

## API & Behavioral Contract
- \`constructor()\`: zero-argument constructor.
- \`addShard(shardId, rack, memoryGb)\`: adds or updates \`shardId\` in \`rack\` with \`memoryGb > 0\` (throw Error if \`memoryGb <= 0\`).
- \`removeShard(shardId)\`: removes \`shardId\` (no-op if absent).
- \`updateMemoryGb(shardId, memoryGb)\`: updates existing \`shardId\` to \`memoryGb > 0\` (throw Error if absent or \`<= 0\`), preserving strict monotonicity.
- \`shardForEntity(entityKey)\`: returns primary \`shardId\` (\`null\` if empty), with strict consistent monotonicity (\`0\` peer-to-peer churn) and exact weight proportionality (\`memoryGb_i / totalMemoryGb\` within \`±3.5%\` across 4,000 entities on \`5 : 3 : 1\`).
- \`rackDistinctReplicas(entityKey, count)\`: returns up to \`count\` (\`[]\` if \`<= 0\` or empty) \`shardId\`s in preference order across **distinct \`rack\`s**.
- \`groupPipelineByPrimary(entityKeys)\`: (\`{}\` if \`entityKeys.length === 0\`; throw Error if \`entityKeys.length > 0\` and empty) returns \`Record<string, string[]>\` mapping each winning primary \`shardId\` (with \`>= 1\` key) to the array of \`entityKeys\` routed to it in their original input order.
- \`routeReadsBounded(entityKeys, slackEps)\`: (\`[]\` if \`entityKeys.length === 0\`; throw Error if \`entityKeys.length > 0\` and empty) assigns each read sequentially to the first shard in \`entityKey\`'s consistent ranking with batch count \`< Math.ceil((1 + slackEps) * entityKeys.length * (memoryGb_i / totalMemoryGb))\`, returning \`string[]\` of assigned \`shardId\`s.`,
    oracleSource: `class FeatureCacheSharder {
  constructor() { this.shards = new Map(); }
  addShard(shardId, rack, memoryGb) {
    if (!(memoryGb > 0)) throw new Error('Bad mem');
    this.shards.set(shardId, { id: shardId, rack, w: memoryGb });
  }
  removeShard(shardId) { this.shards.delete(shardId); }
  updateMemoryGb(shardId, memoryGb) {
    const s = this.shards.get(shardId);
    if (!s || !(memoryGb > 0)) throw new Error('Bad update');
    s.w = memoryGb;
  }
  _rank(key) {
    ${SHARED_HRW_MIX}
    const arr = [];
    for (const s of this.shards.values()) arr.push({ s, sc: -s.w / Math.log(mix01(key, s.id)) });
    arr.sort((a, b) => (b.sc - a.sc) || (a.s.id < b.s.id ? -1 : a.s.id > b.s.id ? 1 : 0));
    return arr;
  }
  shardForEntity(entityKey) {
    if (this.shards.size === 0) return null;
    return this._rank(entityKey)[0].s.id;
  }
  rackDistinctReplicas(entityKey, count) {
    if (!(count > 0) || this.shards.size === 0) return [];
    const out = [], seen = new Set();
    for (const { s } of this._rank(entityKey)) {
      if (seen.has(s.rack)) continue;
      seen.add(s.rack);
      out.push(s.id);
      if (out.length === count) break;
    }
    return out;
  }
  groupPipelineByPrimary(entityKeys) {
    if (entityKeys.length === 0) return {};
    if (this.shards.size === 0) throw new Error('Empty');
    const out = {};
    for (const k of entityKeys) {
      const id = this.shardForEntity(k);
      if (!out[id]) out[id] = [];
      out[id].push(k);
    }
    return out;
  }
  routeReadsBounded(entityKeys, slackEps) {
    if (entityKeys.length === 0) return [];
    if (this.shards.size === 0) throw new Error('Empty');
    let tot = 0;
    for (const s of this.shards.values()) tot += s.w;
    const cap = new Map(), load = new Map();
    for (const s of this.shards.values()) {
      cap.set(s.id, Math.ceil((1 + slackEps) * entityKeys.length * (s.w / tot)));
      load.set(s.id, 0);
    }
    return entityKeys.map((k) => {
      for (const { s } of this._rank(k)) {
        if (load.get(s.id) < cap.get(s.id)) {
          load.set(s.id, load.get(s.id) + 1);
          return s.id;
        }
      }
      throw new Error('Cap');
    });
  }
}`,
    naiveDecoySource: `class FeatureCacheSharder {
  constructor() {}
  addShard() {}
  removeShard() {}
  updateMemoryGb() {}
  shardForEntity() { return null; }
  rackDistinctReplicas() { return []; }
  groupPipelineByPrimary() { return {}; }
  routeReadsBounded() { return []; }
}`,
    gate1Script: `
      const f = new __CandidateClass();
      f.addShard('s1', 'r1', 32);
      f.addShard('s2', 'r2', 32);
      f.addShard('s3', 'r3', 16);
      const N = 3000;
      const pre = Array.from({ length: N }, (_, i) => f.shardForEntity('user:' + i));
      f.addShard('s4', 'r4', 32);
      for (let i = 0; i < N; i++) {
        const cur = f.shardForEntity('user:' + i);
        if (cur !== pre[i] && cur !== 's4') return 'add_churn';
      }
      return 'ok';
    `,
    gate2Script: `
      const f = new __CandidateClass();
      f.addShard('s1', 'r1', 5);
      f.addShard('s2', 'r2', 3);
      f.addShard('s3', 'r3', 1);
      const N = 4000;
      const cnt = { s1: 0, s2: 0, s3: 0 };
      for (let i = 0; i < N; i++) cnt[f.shardForEntity('ent_' + i)]++;
      if (Math.abs(cnt.s1 / N - 5 / 9) > 0.035 || Math.abs(cnt.s2 / N - 3 / 9) > 0.035 || Math.abs(cnt.s3 / N - 1 / 9) > 0.035) {
        return 'skew: ' + JSON.stringify(cnt);
      }
      return 'ok';
    `,
    gate3Script: `
      const f = new __CandidateClass();
      f.addShard('s1', 'rkA', 8);
      f.addShard('s2', 'rkA', 7);
      f.addShard('s3', 'rkB', 2);
      const rk = { s1: 'rkA', s2: 'rkA', s3: 'rkB' };
      for (let i = 0; i < 20; i++) {
        const rep = f.rackDistinctReplicas('e' + i, 2);
        if (rep.length !== 2 || rk[rep[0]] === rk[rep[1]]) return 'rk_dup';
      }
      const grp = f.groupPipelineByPrimary(['e0', 'e1', 'e2', 'e3']);
      const flat = Object.values(grp).flat();
      if (flat.length !== 4) return 'group_len';
      return 'ok';
    `,
    gate4Script: `
      const f = new __CandidateClass();
      f.addShard('s1', 'r1', 6);
      f.addShard('s2', 'r2', 4);
      const batch = new Array(800).fill('CELEB_PROFILE');
      // slackEps = 0.125 => caps: s1=540, s2=360 (exact!)
      const expected = __expectedBatch(batch, { s1: 540, s2: 360 },
        key => f.shardForEntity(key), (key, n) => f.rackDistinctReplicas(key, n));
      const out = f.routeReadsBounded(batch, 0.125);
      if (!__deepEqual(out, expected.assigned)) return 'incorrect_ranked_spillover';
      return 'ok';
    `,
  },
];
