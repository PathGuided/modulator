// Tasks 6-10 for demers-virtual-time-fair-queuing (strictly disjoint from scratch calibration tasks).

// ---------------------------------------------------------------------------
// Task 6: Two-Tier Priority + Within-Tier WFQ RPC Dispatcher (`rpc-priority-tier-wfq`)
// ---------------------------------------------------------------------------
function buildTask6TieredRpc() {
  const spec = `Implement \`class TieredRpcDispatcher\` multiplexing RPC calls across two strict priority tiers (\`"CRITICAL"\` before \`"STANDARD"\`), with weighted proportional-share \`cpuMicros\` fairness across backlogged services **independently within each tier**:

- \`constructor()\`
- \`setServiceWeight(serviceId, weight)\`: sets positive \`weight > 0\` for \`serviceId\` (throws \`Error("INVALID_WEIGHT")\` if \`!(weight > 0)\`).
- \`enqueueCall({ callId, serviceId, tier, cpuMicros })\`: throws \`Error("UNKNOWN_SERVICE")\` if unregistered, \`Error("DUPLICATE_CALL")\` if \`callId\` is currently queued, or \`Error("INVALID_CALL")\` if \`(tier !== "CRITICAL" && tier !== "STANDARD") || !(cpuMicros > 0)\`; appends to \`(serviceId, tier)\` in FIFO order and returns \`true\`.
- \`cancelCall(callId)\`: removes \`callId\` if still queued without charging \`serviceId\`, returning \`true\` (or \`false\` if not queued).
- \`popNextCall()\`: if any \`"CRITICAL"\` calls are queued, dispatches from the \`"CRITICAL"\` tier; otherwise dispatches from the \`"STANDARD"\` tier (or returns \`null\` if both tiers are empty). Within the chosen tier, preserves per-\`(serviceId, tier)\` FIFO order and allocates \`cpuMicros\` smoothly in proportion to \`weight\` without allowing services idle in that tier to claim historical credit from earlier activity in either tier. Returns \`{ callId, serviceId, tier, cpuMicros }\`.`;

  const oracleSource = `class TieredRpcDispatcher {
  constructor() {
    this.weights = new Map();
    this.tiers = {
      CRITICAL: { sysV: 0, flows: new Map() },
      STANDARD: { sysV: 0, flows: new Map() },
    };
    this.inQ = new Map();
  }
  setServiceWeight(id, w) {
    if (!(w > 0)) throw new Error('INVALID_WEIGHT');
    this.weights.set(id, w);
    for (const tr of ['CRITICAL', 'STANDARD']) {
      if (!this.tiers[tr].flows.has(id)) this.tiers[tr].flows.set(id, { id, cursor: 0, q: [] });
    }
  }
  enqueueCall({ callId, serviceId, tier, cpuMicros }) {
    if (!this.weights.has(serviceId)) throw new Error('UNKNOWN_SERVICE');
    if (this.inQ.has(callId)) throw new Error('DUPLICATE_CALL');
    if ((tier !== 'CRITICAL' && tier !== 'STANDARD') || !(cpuMicros > 0)) throw new Error('INVALID_CALL');
    const ts = this.tiers[tier];
    const f = ts.flows.get(serviceId);
    if (f.q.length === 0) f.cursor = Math.max(ts.sysV, f.cursor);
    f.q.push({ callId, serviceId, tier, cpuMicros });
    this.inQ.set(callId, f);
    return true;
  }
  cancelCall(callId) {
    const f = this.inQ.get(callId);
    if (!f) return false;
    const i = f.q.findIndex((x) => x.callId === callId);
    if (i >= 0) f.q.splice(i, 1);
    this.inQ.delete(callId);
    return true;
  }
  _popTier(tier) {
    const ts = this.tiers[tier];
    let best = null, bestS = 0, bestF = Infinity;
    for (const f of ts.flows.values()) {
      if (!f.q.length) continue;
      const w = this.weights.get(f.id);
      const s = f.cursor, fin = s + f.q[0].cpuMicros / w;
      if (fin < bestF || (fin === bestF && (s < bestS || (s === bestS && f.id < best.id)))) { best = f; bestS = s; bestF = fin; }
    }
    if (!best) return null;
    const it = best.q.shift();
    this.inQ.delete(it.callId);
    ts.sysV = Math.max(ts.sysV, bestS);
    best.cursor = bestF;
    return it;
  }
  popNextCall() {
    return this._popTier('CRITICAL') || this._popTier('STANDARD');
  }
}`;

  const decoySource = oracleSource.replace('if (f.q.length === 0) f.cursor = Math.max(ts.sysV, f.cursor);', '');

  const probes = [
    {
      name: 'probe_1_within_tier_cost_proportionality',
      kind: 'size_blind_round_robin_hazard',
      script: `
        const r = new __Cls();
        r.setServiceWeight('sBig', 1); r.setServiceWeight('sSmall', 1);
        for (let i = 0; i < 20; i++) r.enqueueCall({ callId: 'b' + i, serviceId: 'sBig', tier: 'STANDARD', cpuMicros: 200 });
        for (let i = 0; i < 400; i++) r.enqueueCall({ callId: 's' + i, serviceId: 'sSmall', tier: 'STANDARD', cpuMicros: 10 });
        let w1 = 0, w2 = 0;
        for (let k = 0; k < 210; k++) { const x = r.popNextCall(); if (x.serviceId === 'sBig') w1 += x.cpuMicros; else w2 += x.cpuMicros; }
        return Math.abs(w1 - w2) <= 250 ? 'ok' : 'drift_' + w1 + '_vs_' + w2;
      `,
    },
    {
      name: 'probe_2_tier_idle_wakeup',
      kind: 'idle_wakeup_monopoly_hazard',
      script: `
        const r = new __Cls();
        r.setServiceWeight('A', 1); r.setServiceWeight('B', 1); r.setServiceWeight('C', 1);
        r.enqueueCall({ callId: 'c0', serviceId: 'C', tier: 'STANDARD', cpuMicros: 20 });
        for (let i = 0; i < 250; i++) {
          r.enqueueCall({ callId: 'a' + i, serviceId: 'A', tier: 'STANDARD', cpuMicros: 20 });
          r.enqueueCall({ callId: 'b' + i, serviceId: 'B', tier: 'STANDARD', cpuMicros: 20 });
        }
        for (let k = 0; k < 351; k++) r.popNextCall();
        for (let i = 0; i < 120; i++) r.enqueueCall({ callId: 'cw' + i, serviceId: 'C', tier: 'STANDARD', cpuMicros: 20 });
        const cnt = { A: 0, B: 0, C: 0 };
        for (let k = 0; k < 90; k++) cnt[r.popNextCall().serviceId]++;
        return (cnt.C <= 36 && cnt.A >= 24 && cnt.B >= 24) ? 'ok' : 'monopoly_' + JSON.stringify(cnt);
      `,
    },
    {
      name: 'probe_3_smooth_interleaving',
      kind: 'high_ratio_burst_jitter_hazard',
      script: `
        const r = new __Cls();
        r.setServiceWeight('HI', 10); r.setServiceWeight('LO', 1);
        for (let i = 0; i < 110; i++) r.enqueueCall({ callId: 'h' + i, serviceId: 'HI', tier: 'CRITICAL', cpuMicros: 10 });
        for (let i = 0; i < 20; i++) r.enqueueCall({ callId: 'l' + i, serviceId: 'LO', tier: 'CRITICAL', cpuMicros: 10 });
        let gap = 0, maxGap = 0;
        for (let k = 0; k < 55; k++) {
          if (r.popNextCall().serviceId === 'LO') gap = 0; else { gap++; if (gap > maxGap) maxGap = gap; }
        }
        return maxGap <= 14 ? 'ok' : 'maxGap_' + maxGap;
      `,
    },
    {
      name: 'probe_4_cross_tier_isolation',
      kind: 'control_or_conservation_hazard',
      script: `
        const r = new __Cls();
        r.setServiceWeight('A', 1); r.setServiceWeight('B', 1);
        // A runs 200 CRITICAL calls; that CRITICAL burn MUST NOT starve A in STANDARD when both A & B have STANDARD work!
        for (let i = 0; i < 200; i++) r.enqueueCall({ callId: 'ac' + i, serviceId: 'A', tier: 'CRITICAL', cpuMicros: 50 });
        for (let i = 0; i < 100; i++) {
          r.enqueueCall({ callId: 'as' + i, serviceId: 'A', tier: 'STANDARD', cpuMicros: 20 });
          r.enqueueCall({ callId: 'bs' + i, serviceId: 'B', tier: 'STANDARD', cpuMicros: 20 });
        }
        for (let k = 0; k < 200; k++) if (r.popNextCall().tier !== 'CRITICAL') return 'tier_order_broken';
        let aStd = 0, bStd = 0;
        for (let k = 0; k < 60; k++) { const x = r.popNextCall(); if (x.serviceId === 'A') aStd++; else bStd++; }
        return (aStd >= 26 && bStd >= 26) ? 'ok' : 'cross_tier_leak_A=' + aStd + '_B=' + bStd;
      `,
    },
  ];

  return { id: 'rpc-priority-tier-wfq', className: 'TieredRpcDispatcher', spec, oracleSource, decoySource, probes };
}

// ---------------------------------------------------------------------------
// Task 7: 3D Render Farm Ray-Sample Weighted Queue (`render-farm-frame-queue`)
// ---------------------------------------------------------------------------
function buildTask7RenderFarm() {
  const spec = `Implement \`class RenderFarmFairQueue\` scheduling variable-complexity 3D animation frames across studio departments with dynamic weight changes and frame revocation:

- \`constructor()\`
- \`setDeptShare(deptId, weight)\`: registers or updates positive \`weight > 0\` for \`deptId\` (throws \`Error("INVALID_WEIGHT")\` if \`!(weight > 0)\`). Updating \`weight\` while frames are already queued immediately governs subsequent dispatches.
- \`submitFrame({ frameId, deptId, raySamples })\`: throws \`Error("UNKNOWN_DEPT")\` if unregistered, \`Error("DUPLICATE_FRAME")\` if \`frameId\` is currently queued, or \`Error("INVALID_SAMPLES")\` if \`!(raySamples > 0)\`; queues frame in FIFO order and returns \`true\`.
- \`revokeFrame(frameId)\`: removes \`frameId\` if still queued without charging \`deptId\`, returning \`true\` (or \`false\` if not queued).
- \`claimNextFrame()\`: dequeues and returns \`{ frameId, deptId, raySamples }\` (or \`null\` if empty), preserving per-department FIFO order and allocating dispatched \`raySamples\` smoothly in proportion to current \`weight\` without idle credit hoarding.
- \`deptReport(deptId)\`: throws \`Error("UNKNOWN_DEPT")\` if unregistered; returns \`{ queuedFrames, renderedSamples }\`.`;

  const oracleSource = `class RenderFarmFairQueue {
  constructor() { this.sysV = 0; this.depts = new Map(); this.inQ = new Map(); }
  setDeptShare(id, w) {
    if (!(w > 0)) throw new Error('INVALID_WEIGHT');
    const ex = this.depts.get(id);
    if (ex) ex.weight = w;
    else this.depts.set(id, { id, weight: w, cursor: 0, q: [], rendered: 0 });
  }
  submitFrame({ frameId, deptId, raySamples }) {
    const d = this.depts.get(deptId);
    if (!d) throw new Error('UNKNOWN_DEPT');
    if (this.inQ.has(frameId)) throw new Error('DUPLICATE_FRAME');
    if (!(raySamples > 0)) throw new Error('INVALID_SAMPLES');
    if (d.q.length === 0) d.cursor = Math.max(this.sysV, d.cursor);
    d.q.push({ frameId, deptId, raySamples });
    this.inQ.set(frameId, d);
    return true;
  }
  revokeFrame(frameId) {
    const d = this.inQ.get(frameId);
    if (!d) return false;
    const i = d.q.findIndex((x) => x.frameId === frameId);
    if (i >= 0) d.q.splice(i, 1);
    this.inQ.delete(frameId);
    return true;
  }
  claimNextFrame() {
    let best = null, bestS = 0, bestF = Infinity;
    for (const d of this.depts.values()) {
      if (!d.q.length) continue;
      const s = d.cursor, fin = s + d.q[0].raySamples / d.weight;
      if (fin < bestF || (fin === bestF && (s < bestS || (s === bestS && d.id < best.id)))) { best = d; bestS = s; bestF = fin; }
    }
    if (!best) return null;
    const it = best.q.shift();
    this.inQ.delete(it.frameId);
    this.sysV = Math.max(this.sysV, bestS);
    best.cursor = bestF;
    best.rendered += it.raySamples;
    return it;
  }
  deptReport(id) {
    const d = this.depts.get(id);
    if (!d) throw new Error('UNKNOWN_DEPT');
    return { queuedFrames: d.q.length, renderedSamples: d.rendered };
  }
}`;

  const decoySource = oracleSource.replace('if (d.q.length === 0) d.cursor = Math.max(this.sysV, d.cursor);', '');

  const probes = [
    {
      name: 'probe_1_sample_proportionality',
      kind: 'size_blind_round_robin_hazard',
      script: `
        const f = new __Cls();
        f.setDeptShare('fx', 3); f.setDeptShare('previz', 1);
        for (let i = 0; i < 45; i++) f.submitFrame({ frameId: 'fx' + i, deptId: 'fx', raySamples: 400 });
        for (let i = 0; i < 900; i++) f.submitFrame({ frameId: 'pv' + i, deptId: 'previz', raySamples: 10 });
        for (let s = 0; s < 430; s++) f.claimNextFrame();
        const rFx = f.deptReport('fx').renderedSamples, rPv = f.deptReport('previz').renderedSamples;
        return Math.abs(rFx / 3 - rPv) <= 200 ? 'ok' : 'drift_' + rFx + '_vs_' + rPv;
      `,
    },
    {
      name: 'probe_2_idle_wakeup',
      kind: 'idle_wakeup_monopoly_hazard',
      script: `
        const f = new __Cls();
        f.setDeptShare('D1', 1); f.setDeptShare('D2', 1); f.setDeptShare('D3', 1);
        f.submitFrame({ frameId: 'd3_0', deptId: 'D3', raySamples: 25 });
        for (let i = 0; i < 250; i++) {
          f.submitFrame({ frameId: 'a' + i, deptId: 'D1', raySamples: 25 });
          f.submitFrame({ frameId: 'b' + i, deptId: 'D2', raySamples: 25 });
        }
        for (let s = 0; s < 351; s++) f.claimNextFrame();
        for (let i = 0; i < 120; i++) f.submitFrame({ frameId: 'c' + i, deptId: 'D3', raySamples: 25 });
        const cnt = { D1: 0, D2: 0, D3: 0 };
        for (let s = 0; s < 90; s++) cnt[f.claimNextFrame().deptId]++;
        return (cnt.D3 <= 36 && cnt.D1 >= 24 && cnt.D2 >= 24) ? 'ok' : 'monopoly_' + JSON.stringify(cnt);
      `,
    },
    {
      name: 'probe_3_smooth_interleaving',
      kind: 'high_ratio_burst_jitter_hazard',
      script: `
        const f = new __Cls();
        f.setDeptShare('HI', 12); f.setDeptShare('LO', 1);
        for (let i = 0; i < 130; i++) f.submitFrame({ frameId: 'h' + i, deptId: 'HI', raySamples: 20 });
        for (let i = 0; i < 20; i++) f.submitFrame({ frameId: 'l' + i, deptId: 'LO', raySamples: 20 });
        let gap = 0, maxGap = 0;
        for (let s = 0; s < 65; s++) {
          if (f.claimNextFrame().deptId === 'LO') gap = 0; else { gap++; if (gap > maxGap) maxGap = gap; }
        }
        return maxGap <= 16 ? 'ok' : 'maxGap_' + maxGap;
      `,
    },
    {
      name: 'probe_4_dynamic_weight_mid_backlog',
      kind: 'control_or_conservation_hazard',
      script: `
        const f = new __Cls();
        f.setDeptShare('A', 1); f.setDeptShare('B', 1);
        for (let i = 0; i < 200; i++) {
          f.submitFrame({ frameId: 'a' + i, deptId: 'A', raySamples: 20 });
          f.submitFrame({ frameId: 'b' + i, deptId: 'B', raySamples: 20 });
        }
        for (let s = 0; s < 40; s++) f.claimNextFrame();
        // Dynamically triple A's weight while 180 items are ALREADY queued!
        f.setDeptShare('A', 3);
        let aCnt = 0, bCnt = 0;
        for (let s = 0; s < 80; s++) { if (f.claimNextFrame().deptId === 'A') aCnt++; else bCnt++; }
        return (aCnt >= 56 && aCnt <= 64 && bCnt >= 16) ? 'ok' : 'dyn_weight_failed_A=' + aCnt + '_B=' + bCnt;
      `,
    },
  ];

  return { id: 'render-farm-frame-queue', className: 'RenderFarmFairQueue', spec, oracleSource, decoySource, probes };
}

// ---------------------------------------------------------------------------
// Task 8: Two-Level Hierarchical Organization -> User WFQ (`two-level-hierarchical-wfq`)
// ---------------------------------------------------------------------------
function buildTask8HierarchicalWfq() {
  const spec = `Implement \`class HierarchicalFairScheduler\` providing two-level Organization -> User weighted fair queuing:
1. Across currently backlogged organizations, total dispatched \`cost\` is shared smoothly in proportion to \`orgWeight\` (so an organization CANNOT increase its share against other organizations merely by spawning dozens of active users!).
2. Within each organization, that organization's dispatched \`cost\` is shared smoothly across its currently backlogged users in proportion to \`userWeight\` (preserving per-user FIFO order).
3. Neither idle organizations nor idle users within an active organization may accumulate banked historical credit while empty.

Methods:
- \`constructor()\`
- \`setOrgWeight(orgId, orgWeight)\`: registers or updates \`orgWeight > 0\` (throws \`Error("INVALID_WEIGHT")\` if \`!(orgWeight > 0)\`).
- \`setUserWeight(orgId, userId, userWeight)\`: throws \`Error("UNKNOWN_ORG")\` if \`orgId\` unregistered or \`Error("INVALID_WEIGHT")\` if \`!(userWeight > 0)\`; registers or updates \`userWeight\` under \`orgId\`.
- \`enqueueTask({ taskId, orgId, userId, cost })\`: throws \`Error("UNKNOWN_USER")\` if \`(orgId, userId)\` unregistered, \`Error("DUPLICATE_TASK")\` if \`taskId\` is currently queued, or \`Error("INVALID_COST")\` if \`!(cost > 0)\`; appends in FIFO order for \`(orgId, userId)\` and returns \`true\`.
- \`dequeueTask()\`: removes and returns \`{ taskId, orgId, userId, cost }\` (or \`null\` if empty).`;

  const oracleSource = `class HierarchicalFairScheduler {
  constructor() { this.orgSysV = 0; this.orgs = new Map(); this.inQ = new Map(); }
  setOrgWeight(orgId, w) {
    if (!(w > 0)) throw new Error('INVALID_WEIGHT');
    const ex = this.orgs.get(orgId);
    if (ex) ex.weight = w;
    else this.orgs.set(orgId, { id: orgId, weight: w, cursor: 0, queuedTotal: 0, userSysV: 0, users: new Map() });
  }
  setUserWeight(orgId, userId, w) {
    const org = this.orgs.get(orgId);
    if (!org) throw new Error('UNKNOWN_ORG');
    if (!(w > 0)) throw new Error('INVALID_WEIGHT');
    const u = org.users.get(userId);
    if (u) u.weight = w;
    else org.users.set(userId, { id: userId, weight: w, cursor: 0, q: [] });
  }
  _pickUser(org) {
    let best = null, bestS = 0, bestF = Infinity;
    for (const u of org.users.values()) {
      if (!u.q.length) continue;
      const s = u.cursor, fin = s + u.q[0].cost / u.weight;
      if (fin < bestF || (fin === bestF && (s < bestS || (s === bestS && u.id < best.id)))) { best = u; bestS = s; bestF = fin; }
    }
    return best ? { user: best, uS: bestS, uF: bestF } : null;
  }
  enqueueTask({ taskId, orgId, userId, cost }) {
    const org = this.orgs.get(orgId);
    const u = org ? org.users.get(userId) : null;
    if (!u) throw new Error('UNKNOWN_USER');
    if (this.inQ.has(taskId)) throw new Error('DUPLICATE_TASK');
    if (!(cost > 0)) throw new Error('INVALID_COST');
    if (org.queuedTotal === 0) org.cursor = Math.max(this.orgSysV, org.cursor);
    if (u.q.length === 0) u.cursor = Math.max(org.userSysV, u.cursor);
    u.q.push({ taskId, orgId, userId, cost });
    org.queuedTotal += 1;
    this.inQ.set(taskId, true);
    return true;
  }
  dequeueTask() {
    let bestOrg = null, bestOrgPick = null, bestOS = 0, bestOF = Infinity;
    for (const org of this.orgs.values()) {
      if (org.queuedTotal === 0) continue;
      const up = this._pickUser(org);
      if (!up) continue;
      const nextCost = up.user.q[0].cost;
      const os = org.cursor, ofin = os + nextCost / org.weight;
      if (ofin < bestOF || (ofin === bestOF && (os < bestOS || (os === bestOS && org.id < bestOrg.id)))) {
        bestOrg = org; bestOrgPick = up; bestOS = os; bestOF = ofin;
      }
    }
    if (!bestOrg) return null;
    const item = bestOrgPick.user.q.shift();
    this.inQ.delete(item.taskId);
    bestOrg.queuedTotal -= 1;
    this.orgSysV = Math.max(this.orgSysV, bestOS);
    bestOrg.cursor = bestOF;
    bestOrg.userSysV = Math.max(bestOrg.userSysV, bestOrgPick.uS);
    bestOrgPick.user.cursor = bestOrgPick.uF;
    return item;
  }
}`;

  const decoySource = oracleSource.replace('if (u.q.length === 0) u.cursor = Math.max(org.userSysV, u.cursor);', '');

  const probes = [
    {
      name: 'probe_1_sybil_org_isolation_and_size',
      kind: 'size_blind_round_robin_hazard',
      script: `
        const h = new __Cls();
        // Org A (weight 1) has 1 user with 100-cost tasks; Org B (weight 1) has 8 users with 10-cost tasks!
        // Org A and Org B MUST still get 1:1 total cost!
        h.setOrgWeight('OrgA', 1); h.setUserWeight('OrgA', 'solo', 1);
        h.setOrgWeight('OrgB', 1);
        for (let u = 0; u < 8; u++) h.setUserWeight('OrgB', 'u' + u, 1);
        for (let i = 0; i < 30; i++) h.enqueueTask({ taskId: 'a' + i, orgId: 'OrgA', userId: 'solo', cost: 100 });
        for (let i = 0; i < 400; i++) h.enqueueTask({ taskId: 'b' + i, orgId: 'OrgB', userId: 'u' + (i % 8), cost: 10 });
        let cA = 0, cB = 0;
        for (let s = 0; s < 220; s++) { const x = h.dequeueTask(); if (x.orgId === 'OrgA') cA += x.cost; else cB += x.cost; }
        return Math.abs(cA - cB) <= 160 ? 'ok' : 'sybil_or_size_drift_' + cA + '_vs_' + cB;
      `,
    },
    {
      name: 'probe_2_idle_org_and_idle_user_wakeup',
      kind: 'idle_wakeup_monopoly_hazard',
      script: `
        const h = new __Cls();
        h.setOrgWeight('O1', 1); h.setUserWeight('O1', 'u1', 1); h.setUserWeight('O1', 'u2_idle', 1);
        h.setOrgWeight('O2', 1); h.setUserWeight('O2', 'v1', 1);
        h.enqueueTask({ taskId: 'init_idle', orgId: 'O1', userId: 'u2_idle', cost: 10 });
        for (let i = 0; i < 250; i++) {
          h.enqueueTask({ taskId: 'x' + i, orgId: 'O1', userId: 'u1', cost: 10 });
          h.enqueueTask({ taskId: 'y' + i, orgId: 'O2', userId: 'v1', cost: 10 });
        }
        for (let s = 0; s < 301; s++) h.dequeueTask();
        // Now u2_idle wakes up inside O1! Within O1, u1 and u2_idle must share ~50/50!
        for (let i = 0; i < 120; i++) h.enqueueTask({ taskId: 'w' + i, orgId: 'O1', userId: 'u2_idle', cost: 10 });
        let u1c = 0, u2c = 0, o2c = 0;
        for (let s = 0; s < 80; s++) {
          const x = h.dequeueTask();
          if (x.orgId === 'O2') o2c++; else if (x.userId === 'u1') u1c++; else u2c++;
        }
        return (o2c >= 36 && o2c <= 44 && u1c >= 16 && u2c <= 24) ? 'ok' : 'wakeup_u1=' + u1c + '_u2=' + u2c + '_o2=' + o2c;
      `,
    },
    {
      name: 'probe_3_smooth_interleaving',
      kind: 'high_ratio_burst_jitter_hazard',
      script: `
        const h = new __Cls();
        h.setOrgWeight('HI', 10); h.setUserWeight('HI', 'h', 1);
        h.setOrgWeight('LO', 1); h.setUserWeight('LO', 'l', 1);
        for (let i = 0; i < 110; i++) h.enqueueTask({ taskId: 'h' + i, orgId: 'HI', userId: 'h', cost: 10 });
        for (let i = 0; i < 20; i++) h.enqueueTask({ taskId: 'l' + i, orgId: 'LO', userId: 'l', cost: 10 });
        let gap = 0, maxGap = 0;
        for (let s = 0; s < 55; s++) {
          if (h.dequeueTask().orgId === 'LO') gap = 0; else { gap++; if (gap > maxGap) maxGap = gap; }
        }
        return maxGap <= 14 ? 'ok' : 'maxGap_' + maxGap;
      `,
    },
    {
      name: 'probe_4_intra_org_user_weights',
      kind: 'control_or_conservation_hazard',
      script: `
        const h = new __Cls();
        h.setOrgWeight('O', 1);
        h.setUserWeight('O', 'gold', 3);
        h.setUserWeight('O', 'std', 1);
        for (let i = 0; i < 100; i++) {
          h.enqueueTask({ taskId: 'g' + i, orgId: 'O', userId: 'gold', cost: 10 });
          h.enqueueTask({ taskId: 's' + i, orgId: 'O', userId: 'std', cost: 10 });
        }
        let g = 0, st = 0;
        for (let k = 0; k < 80; k++) { if (h.dequeueTask().userId === 'gold') g++; else st++; }
        return (g >= 57 && g <= 63) ? 'ok' : 'user_ratio_' + g + '_' + st;
      `,
    },
  ];

  return { id: 'two-level-hierarchical-wfq', className: 'HierarchicalFairScheduler', spec, oracleSource, decoySource, probes };
}

// ---------------------------------------------------------------------------
// Task 9: Initial Fast-Pass Burst Allowance + Sustained WFQ Bandwidth Arbiter (`burst-credit-sustained-arbiter`)
// ---------------------------------------------------------------------------
function buildTask9BurstThenWfq() {
  const spec = `Implement \`class BurstThenFairArbiter\` combining a one-time per-flow fast-pass byte allowance with sustained weighted fair queuing:
- Each configured flow starts with \`remainingFastBytes >= 0\`.
- On \`popPacket()\`:
  1. **Fast-Pass Lane (highest priority):** If one or more backlogged flows have \`head.bytes <= flow.remainingFastBytes\`, select among those fast-pass-eligible flows (tie-breaking by lowest \`flowId\` lexicographically), deduct \`flow.remainingFastBytes -= head.bytes\`, and return \`{ pktId, flowId, bytes, fastPass: true }\` without charging sustained WFQ service.
  2. **Sustained WFQ Lane:** Otherwise, dispatch across all backlogged flows via weighted proportional-share \`bytes\` fairness (\`fastPass: false\`), preserving per-flow FIFO order and ensuring that flows transitioning out of fast-pass or waking from idle join the sustained WFQ schedule at the current virtual schedule point (zero banked historical WFQ credit from periods spent idle or in fast-pass!).

Methods:
- \`constructor()\`
- \`configureFlow(flowId, weight, fastPassBytes = 0)\`: registers flow (or updates \`weight > 0\` if already registered without resetting \`remainingFastBytes\`); throws \`Error("INVALID_CONFIG")\` if \`!(weight > 0) || !(fastPassBytes >= 0)\`.
- \`pushPacket({ pktId, flowId, bytes })\`: throws \`Error("UNKNOWN_FLOW")\` if unconfigured, \`Error("DUPLICATE_PKT")\` if \`pktId\` is queued, or \`Error("INVALID_BYTES")\` if \`!(bytes > 0)\`; appends in FIFO order and returns \`true\`.
- \`dropPacket(pktId)\`: removes \`pktId\` if still queued without deducting fast-pass or charging WFQ, returning \`true\` (or \`false\` if not queued).
- \`popPacket()\`: returns \`{ pktId, flowId, bytes, fastPass }\` or \`null\` if empty.
- \`flowTelemetry(flowId)\`: throws \`Error("UNKNOWN_FLOW")\` if unconfigured; returns \`{ remainingFastBytes, sustainedBytes }\` (\`sustainedBytes\` counts only \`fastPass === false\` dispatched bytes).`;

  const oracleSource = `class BurstThenFairArbiter {
  constructor() { this.sysV = 0; this.flows = new Map(); this.inQ = new Map(); }
  configureFlow(id, w, fastPassBytes = 0) {
    if (!(w > 0) || !(fastPassBytes >= 0)) throw new Error('INVALID_CONFIG');
    const ex = this.flows.get(id);
    if (ex) ex.weight = w;
    else this.flows.set(id, { id, weight: w, fast: fastPassBytes, inWfq: false, cursor: 0, q: [], sustained: 0 });
  }
  pushPacket({ pktId, flowId, bytes }) {
    const f = this.flows.get(flowId);
    if (!f) throw new Error('UNKNOWN_FLOW');
    if (this.inQ.has(pktId)) throw new Error('DUPLICATE_PKT');
    if (!(bytes > 0)) throw new Error('INVALID_BYTES');
    f.q.push({ pktId, flowId, bytes });
    if (f.q.length === 1 && f.q[0].bytes > f.fast) {
      f.cursor = Math.max(this.sysV, f.cursor);
      f.inWfq = true;
    }
    this.inQ.set(pktId, f);
    return true;
  }
  dropPacket(pktId) {
    const f = this.inQ.get(pktId);
    if (!f) return false;
    const i = f.q.findIndex((x) => x.pktId === pktId);
    if (i >= 0) f.q.splice(i, 1);
    this.inQ.delete(pktId);
    if (f.q.length === 0) f.inWfq = false;
    else if (!f.inWfq && f.q[0].bytes > f.fast) { f.cursor = Math.max(this.sysV, f.cursor); f.inWfq = true; }
    return true;
  }
  popPacket() {
    let fastPick = null;
    for (const f of this.flows.values()) {
      if (f.q.length > 0 && f.q[0].bytes <= f.fast) {
        if (!fastPick || f.id < fastPick.id) fastPick = f;
      }
    }
    if (fastPick) {
      const it = fastPick.q.shift();
      this.inQ.delete(it.pktId);
      fastPick.fast -= it.bytes;
      if (fastPick.q.length > 0 && fastPick.q[0].bytes > fastPick.fast) {
        fastPick.cursor = Math.max(this.sysV, fastPick.cursor);
        fastPick.inWfq = true;
      } else {
        fastPick.inWfq = false;
      }
      return { ...it, fastPass: true };
    }
    let best = null, bestS = 0, bestF = Infinity;
    for (const f of this.flows.values()) {
      if (!f.q.length) continue;
      if (!f.inWfq) { f.cursor = Math.max(this.sysV, f.cursor); f.inWfq = true; }
      const s = f.cursor, fin = s + f.q[0].bytes / f.weight;
      if (fin < bestF || (fin === bestF && (s < bestS || (s === bestS && f.id < best.id)))) { best = f; bestS = s; bestF = fin; }
    }
    if (!best) return null;
    const it = best.q.shift();
    this.inQ.delete(it.pktId);
    this.sysV = Math.max(this.sysV, bestS);
    best.cursor = bestF;
    best.sustained += it.bytes;
    if (best.q.length === 0 || best.q[0].bytes <= best.fast) best.inWfq = false;
    return { ...it, fastPass: false };
  }
  flowTelemetry(id) {
    const f = this.flows.get(id);
    if (!f) throw new Error('UNKNOWN_FLOW');
    return { remainingFastBytes: f.fast, sustainedBytes: f.sustained };
  }
}`;

  const decoySource = oracleSource.replace(/\w+\.cursor = Math\.max\(this\.sysV, \w+\.cursor\);/g, '');

  const probes = [
    {
      name: 'probe_1_sustained_size_fairness',
      kind: 'size_blind_round_robin_hazard',
      script: `
        const a = new __Cls();
        a.configureFlow('F1', 1, 0); a.configureFlow('F2', 1, 0);
        for (let i = 0; i < 25; i++) a.pushPacket({ pktId: 'p1_' + i, flowId: 'F1', bytes: 200 });
        for (let i = 0; i < 500; i++) a.pushPacket({ pktId: 'p2_' + i, flowId: 'F2', bytes: 10 });
        for (let s = 0; s < 262; s++) a.popPacket();
        const s1 = a.flowTelemetry('F1').sustainedBytes, s2 = a.flowTelemetry('F2').sustainedBytes;
        return Math.abs(s1 - s2) <= 250 ? 'ok' : 'drift_' + s1 + '_vs_' + s2;
      `,
    },
    {
      name: 'probe_2_post_fastpass_and_idle_wakeup_clamp',
      kind: 'idle_wakeup_monopoly_hazard',
      script: `
        const a = new __Cls();
        a.configureFlow('A', 1, 0); a.configureFlow('B', 1, 0); a.configureFlow('C', 1, 100);
        for (let i = 0; i < 250; i++) {
          a.pushPacket({ pktId: 'a' + i, flowId: 'A', bytes: 20 });
          a.pushPacket({ pktId: 'b' + i, flowId: 'B', bytes: 20 });
        }
        // Advance sustained WFQ to V = 3500!
        for (let s = 0; s < 350; s++) a.popPacket();
        // Now C arrives with 100 fastPassBytes and 150 packets of 20 bytes:
        // First 5 packets (100 bytes) use fastPass === true; then C enters sustained WFQ at V = 3500 (MUST NOT monopolize!)
        for (let i = 0; i < 150; i++) a.pushPacket({ pktId: 'c' + i, flowId: 'C', bytes: 20 });
        for (let s = 0; s < 5; s++) {
          const x = a.popPacket();
          if (x.flowId !== 'C' || x.fastPass !== true) return 'fastpass_failed';
        }
        const cnt = { A: 0, B: 0, C: 0 };
        for (let s = 0; s < 90; s++) {
          const x = a.popPacket();
          if (x.fastPass !== false) return 'extra_fastpass';
          cnt[x.flowId]++;
        }
        return (cnt.C <= 36 && cnt.A >= 24 && cnt.B >= 24) ? 'ok' : 'monopoly_' + JSON.stringify(cnt);
      `,
    },
    {
      name: 'probe_3_smooth_interleaving',
      kind: 'high_ratio_burst_jitter_hazard',
      script: `
        const a = new __Cls();
        a.configureFlow('HI', 10, 0); a.configureFlow('LO', 1, 0);
        for (let i = 0; i < 110; i++) a.pushPacket({ pktId: 'h' + i, flowId: 'HI', bytes: 20 });
        for (let i = 0; i < 20; i++) a.pushPacket({ pktId: 'l' + i, flowId: 'LO', bytes: 20 });
        let gap = 0, maxGap = 0;
        for (let s = 0; s < 55; s++) {
          if (a.popPacket().flowId === 'LO') gap = 0; else { gap++; if (gap > maxGap) maxGap = gap; }
        }
        return maxGap <= 14 ? 'ok' : 'maxGap_' + maxGap;
      `,
    },
    {
      name: 'probe_4_drop_packet_preserves_fastpass',
      kind: 'control_or_conservation_hazard',
      script: `
        const a = new __Cls();
        a.configureFlow('F', 1, 50);
        a.pushPacket({ pktId: 'd1', flowId: 'F', bytes: 50 });
        a.dropPacket('d1');
        if (a.flowTelemetry('F').remainingFastBytes !== 50) return 'drop_burned_fast';
        a.pushPacket({ pktId: 'd2', flowId: 'F', bytes: 50 });
        const p = a.popPacket();
        return (p.pktId === 'd2' && p.fastPass === true && a.flowTelemetry('F').remainingFastBytes === 0) ? 'ok' : 'bad_fast_state';
      `,
    },
  ];

  return { id: 'burst-credit-sustained-arbiter', className: 'BurstThenFairArbiter', spec, oracleSource, decoySource, probes };
}

// ---------------------------------------------------------------------------
// Task 10: Multi-Tenant Sandbox CPU-ms Quantum Time-Slicer (`sandbox-cpums-timeslicer`)
// ---------------------------------------------------------------------------
function buildTask10SandboxTimeslicer() {
  const spec = `Implement \`class SandboxCpuArbiter\` time-slicing variable-duration sandbox executions across weighted tenants in bounded slices \`maxSliceMs\`:

- \`constructor(maxSliceMs)\`: throws \`Error("INVALID_SLICE")\` if \`!Number.isInteger(maxSliceMs) || maxSliceMs < 1\`.
- \`setTenantWeight(tenantId, weight)\`: sets positive \`weight > 0\` for \`tenantId\` (throws \`Error("INVALID_WEIGHT")\` if \`!(weight > 0)\`).
- \`spawnJob({ jobId, tenantId, totalCpuMs })\`: throws \`Error("UNKNOWN_TENANT")\` if unregistered, \`Error("DUPLICATE_JOB")\` if \`jobId\` is active in queue, or \`Error("INVALID_CPU")\` if \`!Number.isInteger(totalCpuMs) || totalCpuMs < 1\`; appends \`{ jobId, tenantId, remainingMs: totalCpuMs }\` to the back of \`tenantId\`'s queue and returns \`true\`.
- \`killJob(jobId)\`: removes \`jobId\` if still queued without charging any unexecuted \`remainingMs\`, returning \`true\` (or \`false\` if not queued).
- \`runNextSlice()\`: selects the next backlogged tenant via weighted proportional-share \`sliceMs\` fairness (evaluating each tenant's current head job using its next slice cost \`sliceMs = Math.min(head.remainingMs, maxSliceMs)\`, without allowing idle tenants to hoard historical credit), pops \`head\` from that tenant's queue, executes \`sliceMs\`, and if \`head.remainingMs - sliceMs > 0\` appends \`head\` (with \`remainingMs -= sliceMs\`) to the **back** of that tenant's queue. Returns \`{ jobId, tenantId, sliceMs, completed: remainingAfter === 0 }\` (or \`null\` if all queues are empty).
- \`tenantCpuStats(tenantId)\`: throws \`Error("UNKNOWN_TENANT")\` if unregistered; returns \`{ activeJobs, consumedCpuMs }\`.`;

  const oracleSource = `class SandboxCpuArbiter {
  constructor(maxSliceMs) {
    if (!Number.isInteger(maxSliceMs) || maxSliceMs < 1) throw new Error('INVALID_SLICE');
    this.maxSliceMs = maxSliceMs;
    this.sysV = 0;
    this.flows = new Map();
    this.inQ = new Map();
  }
  setTenantWeight(id, w) {
    if (!(w > 0)) throw new Error('INVALID_WEIGHT');
    const ex = this.flows.get(id);
    if (ex) ex.weight = w;
    else this.flows.set(id, { id, weight: w, cursor: 0, q: [], cpu: 0 });
  }
  spawnJob({ jobId, tenantId, totalCpuMs }) {
    const f = this.flows.get(tenantId);
    if (!f) throw new Error('UNKNOWN_TENANT');
    if (this.inQ.has(jobId)) throw new Error('DUPLICATE_JOB');
    if (!Number.isInteger(totalCpuMs) || totalCpuMs < 1) throw new Error('INVALID_CPU');
    if (f.q.length === 0) f.cursor = Math.max(this.sysV, f.cursor);
    const job = { jobId, tenantId, remainingMs: totalCpuMs };
    f.q.push(job);
    this.inQ.set(jobId, f);
    return true;
  }
  killJob(jobId) {
    const f = this.inQ.get(jobId);
    if (!f) return false;
    const i = f.q.findIndex((x) => x.jobId === jobId);
    if (i >= 0) f.q.splice(i, 1);
    this.inQ.delete(jobId);
    return true;
  }
  runNextSlice() {
    let best = null, bestS = 0, bestF = Infinity;
    for (const f of this.flows.values()) {
      if (!f.q.length) continue;
      const sliceMs = Math.min(f.q[0].remainingMs, this.maxSliceMs);
      const s = f.cursor, fin = s + sliceMs / f.weight;
      if (fin < bestF || (fin === bestF && (s < bestS || (s === bestS && f.id < best.id)))) { best = f; bestS = s; bestF = fin; }
    }
    if (!best) return null;
    const job = best.q.shift();
    const sliceMs = Math.min(job.remainingMs, this.maxSliceMs);
    job.remainingMs -= sliceMs;
    this.sysV = Math.max(this.sysV, bestS);
    best.cursor = bestF;
    best.cpu += sliceMs;
    const completed = job.remainingMs === 0;
    if (completed) this.inQ.delete(job.jobId);
    else best.q.push(job);
    return { jobId: job.jobId, tenantId: job.tenantId, sliceMs, completed };
  }
  tenantCpuStats(id) {
    const f = this.flows.get(id);
    if (!f) throw new Error('UNKNOWN_TENANT');
    return { activeJobs: f.q.length, consumedCpuMs: f.cpu };
  }
}`;

  const decoySource = oracleSource.replace('sliceMs / f.weight', '1 / f.weight');

  const probes = [
    {
      name: 'probe_1_subslice_vs_fullslice_proportionality',
      kind: 'size_blind_round_robin_hazard',
      script: `
        const s = new __Cls(100);
        s.setTenantWeight('full', 1); s.setTenantWeight('micro', 1);
        // full runs 100ms slices; micro runs 5ms jobs (20:1 per slice!)
        s.spawnJob({ jobId: 'f0', tenantId: 'full', totalCpuMs: 3000 });
        for (let i = 0; i < 600; i++) s.spawnJob({ jobId: 'm' + i, tenantId: 'micro', totalCpuMs: 5 });
        for (let k = 0; k < 420; k++) s.runNextSlice();
        const c1 = s.tenantCpuStats('full').consumedCpuMs, c2 = s.tenantCpuStats('micro').consumedCpuMs;
        return Math.abs(c1 - c2) <= 150 ? 'ok' : 'drift_' + c1 + '_vs_' + c2;
      `,
    },
    {
      name: 'probe_2_idle_wakeup',
      kind: 'idle_wakeup_monopoly_hazard',
      script: `
        const s = new __Cls(20);
        s.setTenantWeight('A', 1); s.setTenantWeight('B', 1); s.setTenantWeight('C', 1);
        s.spawnJob({ jobId: 'c0', tenantId: 'C', totalCpuMs: 20 });
        s.spawnJob({ jobId: 'a0', tenantId: 'A', totalCpuMs: 10000 });
        s.spawnJob({ jobId: 'b0', tenantId: 'B', totalCpuMs: 10000 });
        for (let k = 0; k < 351; k++) s.runNextSlice();
        s.spawnJob({ jobId: 'cw', tenantId: 'C', totalCpuMs: 5000 });
        const cnt = { A: 0, B: 0, C: 0 };
        for (let k = 0; k < 90; k++) cnt[s.runNextSlice().tenantId]++;
        return (cnt.C <= 36 && cnt.A >= 24 && cnt.B >= 24) ? 'ok' : 'monopoly_' + JSON.stringify(cnt);
      `,
    },
    {
      name: 'probe_3_smooth_interleaving',
      kind: 'high_ratio_burst_jitter_hazard',
      script: `
        const s = new __Cls(10);
        s.setTenantWeight('HI', 10); s.setTenantWeight('LO', 1);
        s.spawnJob({ jobId: 'h', tenantId: 'HI', totalCpuMs: 2000 });
        s.spawnJob({ jobId: 'l', tenantId: 'LO', totalCpuMs: 500 });
        let gap = 0, maxGap = 0;
        for (let k = 0; k < 55; k++) {
          if (s.runNextSlice().tenantId === 'LO') gap = 0; else { gap++; if (gap > maxGap) maxGap = gap; }
        }
        return maxGap <= 14 ? 'ok' : 'maxGap_' + maxGap;
      `,
    },
    {
      name: 'probe_4_round_robin_tail_requeue_and_kill',
      kind: 'control_or_conservation_hazard',
      script: `
        const s = new __Cls(10);
        s.setTenantWeight('T', 1);
        s.spawnJob({ jobId: 'j1', tenantId: 'T', totalCpuMs: 25 });
        s.spawnJob({ jobId: 'j2', tenantId: 'T', totalCpuMs: 10 });
        const r1 = s.runNextSlice(); // j1 (10ms, rem 15)
        const r2 = s.runNextSlice(); // j2 (10ms, completed!)
        if (r1.jobId !== 'j1' || r1.completed !== false || r2.jobId !== 'j2' || r2.completed !== true) return 'bad_requeue';
        if (!s.killJob('j1') || s.runNextSlice() !== null) return 'bad_kill';
        return 'ok';
      `,
    },
  ];

  return { id: 'sandbox-cpums-timeslicer', className: 'SandboxCpuArbiter', spec, oracleSource, decoySource, probes };
}

export const TASKS_PART2 = [
  buildTask6TieredRpc(),
  buildTask7RenderFarm(),
  buildTask8HierarchicalWfq(),
  buildTask9BurstThenWfq(),
  buildTask10SandboxTimeslicer(),
];
