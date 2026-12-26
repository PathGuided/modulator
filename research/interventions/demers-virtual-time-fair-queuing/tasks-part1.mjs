// Tasks 1-5 for demers-virtual-time-fair-queuing (strictly disjoint from scratch calibration tasks:
// FairTranscodeMux and WeightedMailRelayQueue).

// ---------------------------------------------------------------------------
// Task 1: Multi-Tenant API Gateway Byte-Cost Multiplexer (`api-gateway-byte-multiplexer`)
// ---------------------------------------------------------------------------
function buildTask1ApiGateway() {
  const spec = `Implement \`class WeightedGatewayMux\` scheduling variable-payload API requests across weighted tenant accounts:

- \`constructor()\`
- \`upsertTenant(tenantId, weight)\`: registers or updates positive numeric \`weight > 0\` for \`tenantId\` (throws \`Error("INVALID_WEIGHT")\` if \`!(weight > 0)\`).
- \`enqueueRequest({ reqId, tenantId, payloadBytes })\`: throws \`Error("UNKNOWN_TENANT")\` if unregistered, \`Error("DUPLICATE_REQ")\` if \`reqId\` is currently queued, or \`Error("INVALID_BYTES")\` if \`!(payloadBytes > 0)\`; appends request in FIFO order for \`tenantId\` and returns \`true\`.
- \`abortRequest(reqId)\`: removes \`reqId\` if still queued without charging \`tenantId\` any service, returning \`true\` (or \`false\` if not queued).
- \`dequeueRequest()\`: removes and returns \`{ reqId, tenantId, payloadBytes }\` (or \`null\` if empty), preserving per-tenant FIFO order and allocating dispatched \`payloadBytes\` smoothly in proportion to \`weight\` across backlogged tenants (without letting newly arriving or previously idle tenants accumulate historical credit while empty).
- \`tenantMetrics(tenantId)\`: throws \`Error("UNKNOWN_TENANT")\` if unregistered; returns \`{ queuedCount, dispatchedBytes }\`.`;

  const oracleSource = `class WeightedGatewayMux {
  constructor() { this.sysV = 0; this.flows = new Map(); this.inQueue = new Map(); }
  upsertTenant(id, w) {
    if (!(w > 0)) throw new Error('INVALID_WEIGHT');
    const ex = this.flows.get(id);
    if (ex) ex.weight = w;
    else this.flows.set(id, { id, weight: w, cursor: 0, q: [], dispatchedBytes: 0 });
  }
  enqueueRequest({ reqId, tenantId, payloadBytes }) {
    const f = this.flows.get(tenantId);
    if (!f) throw new Error('UNKNOWN_TENANT');
    if (this.inQueue.has(reqId)) throw new Error('DUPLICATE_REQ');
    if (!(payloadBytes > 0)) throw new Error('INVALID_BYTES');
    if (f.q.length === 0) f.cursor = Math.max(this.sysV, f.cursor);
    const item = { reqId, tenantId, payloadBytes };
    f.q.push(item);
    this.inQueue.set(reqId, f);
    return true;
  }
  abortRequest(reqId) {
    const f = this.inQueue.get(reqId);
    if (!f) return false;
    const idx = f.q.findIndex((x) => x.reqId === reqId);
    if (idx >= 0) f.q.splice(idx, 1);
    this.inQueue.delete(reqId);
    return true;
  }
  dequeueRequest() {
    let best = null, bestS = 0, bestF = Infinity;
    for (const f of this.flows.values()) {
      if (f.q.length === 0) continue;
      const s = f.cursor;
      const fin = s + f.q[0].payloadBytes / f.weight;
      if (fin < bestF || (fin === bestF && (s < bestS || (s === bestS && f.id < best.id)))) {
        best = f; bestS = s; bestF = fin;
      }
    }
    if (!best) return null;
    const item = best.q.shift();
    this.inQueue.delete(item.reqId);
    this.sysV = Math.max(this.sysV, bestS);
    best.cursor = bestF;
    best.dispatchedBytes += item.payloadBytes;
    return item;
  }
  tenantMetrics(id) {
    const f = this.flows.get(id);
    if (!f) throw new Error('UNKNOWN_TENANT');
    return { queuedCount: f.q.length, dispatchedBytes: f.dispatchedBytes };
  }
}`;

  const decoySource = oracleSource.replace('if (f.q.length === 0) f.cursor = Math.max(this.sysV, f.cursor);', '');

  const probes = [
    {
      name: 'probe_1_heterogeneous_size',
      kind: 'size_blind_round_robin_hazard',
      script: `
        const m = new __Cls();
        m.upsertTenant('big', 1); m.upsertTenant('tiny', 1);
        for (let i = 0; i < 30; i++) m.enqueueRequest({ reqId: 'b' + i, tenantId: 'big', payloadBytes: 200 });
        for (let i = 0; i < 600; i++) m.enqueueRequest({ reqId: 't' + i, tenantId: 'tiny', payloadBytes: 10 });
        for (let s = 0; s < 315; s++) if (!m.dequeueRequest()) return 'null_early';
        const mb = m.tenantMetrics('big').dispatchedBytes, mt = m.tenantMetrics('tiny').dispatchedBytes;
        return Math.abs(mb - mt) <= 250 ? 'ok' : 'drift_' + mb + '_vs_' + mt;
      `,
    },
    {
      name: 'probe_2_idle_wakeup',
      kind: 'idle_wakeup_monopoly_hazard',
      script: `
        const m = new __Cls();
        m.upsertTenant('A', 1); m.upsertTenant('B', 1); m.upsertTenant('C', 1);
        m.enqueueRequest({ reqId: 'c0', tenantId: 'C', payloadBytes: 20 });
        for (let i = 0; i < 300; i++) {
          m.enqueueRequest({ reqId: 'a' + i, tenantId: 'A', payloadBytes: 20 });
          m.enqueueRequest({ reqId: 'b' + i, tenantId: 'B', payloadBytes: 20 });
        }
        for (let s = 0; s < 401; s++) m.dequeueRequest();
        for (let i = 0; i < 150; i++) m.enqueueRequest({ reqId: 'cw' + i, tenantId: 'C', payloadBytes: 20 });
        const cnt = { A: 0, B: 0, C: 0 };
        for (let s = 0; s < 90; s++) cnt[m.dequeueRequest().tenantId]++;
        return (cnt.C <= 36 && cnt.A >= 24 && cnt.B >= 24) ? 'ok' : 'monopoly_' + JSON.stringify(cnt);
      `,
    },
    {
      name: 'probe_3_smooth_interleaving',
      kind: 'high_ratio_burst_jitter_hazard',
      script: `
        const m = new __Cls();
        m.upsertTenant('HI', 12); m.upsertTenant('LO', 1);
        for (let i = 0; i < 140; i++) m.enqueueRequest({ reqId: 'h' + i, tenantId: 'HI', payloadBytes: 10 });
        for (let i = 0; i < 20; i++) m.enqueueRequest({ reqId: 'l' + i, tenantId: 'LO', payloadBytes: 10 });
        let gap = 0, maxGap = 0;
        for (let s = 0; s < 65; s++) {
          if (m.dequeueRequest().tenantId === 'LO') gap = 0; else { gap++; if (gap > maxGap) maxGap = gap; }
        }
        return maxGap <= 16 ? 'ok' : 'maxGap_' + maxGap;
      `,
    },
    {
      name: 'probe_4_abort_and_dyn_weight',
      kind: 'control_or_conservation_hazard',
      script: `
        const m = new __Cls();
        m.upsertTenant('X', 1); m.upsertTenant('Y', 1);
        m.enqueueRequest({ reqId: 'x_huge', tenantId: 'X', payloadBytes: 9000 });
        m.enqueueRequest({ reqId: 'x_1', tenantId: 'X', payloadBytes: 20 });
        for (let i = 0; i < 20; i++) m.enqueueRequest({ reqId: 'y_' + i, tenantId: 'Y', payloadBytes: 20 });
        if (m.abortRequest('x_huge') !== true || m.abortRequest('missing') !== false) return 'bad_abort_ret';
        const d1 = m.dequeueRequest(), d2 = m.dequeueRequest();
        if (d1.reqId === 'x_huge' || d2.reqId === 'x_huge') return 'dispatched_aborted';
        if (d1.reqId !== 'x_1' && d2.reqId !== 'x_1') return 'aborted_charged_credit';
        return 'ok';
      `,
    },
  ];

  return { id: 'api-gateway-byte-multiplexer', className: 'WeightedGatewayMux', spec, oracleSource, decoySource, probes };
}

// ---------------------------------------------------------------------------
// Task 2: Cloud LLM Inference Prompt+Decode Token-Cost Fair Scheduler (`gpu-token-batch-scheduler`)
// ---------------------------------------------------------------------------
function buildTask2GpuTokenScheduler() {
  const spec = `Implement \`class FairInferenceScheduler\` scheduling LLM inference prompts across weighted customer accounts where each prompt's service cost is \`tokenCost = promptTokens + 4 * maxNewTokens\`:

- \`constructor()\`
- \`setAccountShare(accountId, shareWeight)\`: registers or updates positive \`shareWeight > 0\` for \`accountId\` (throws \`Error("INVALID_WEIGHT")\` if \`!(shareWeight > 0)\`).
- \`submitPrompt({ reqId, accountId, promptTokens, maxNewTokens })\`: throws \`Error("UNKNOWN_ACCOUNT")\` if unregistered, \`Error("DUPLICATE_REQ")\` if \`reqId\` is currently queued, or \`Error("INVALID_TOKENS")\` if \`!Number.isInteger(promptTokens) || promptTokens < 1 || !Number.isInteger(maxNewTokens) || maxNewTokens < 1\`; queues prompt in FIFO order for \`accountId\` and returns \`promptTokens + 4 * maxNewTokens\`.
- \`cancelPrompt(reqId)\`: removes \`reqId\` if still queued without charging \`accountId\`, returning \`true\` (or \`false\` if not queued).
- \`nextPrompt()\`: dequeues and returns \`{ reqId, accountId, tokenCost }\` (or \`null\` if empty), preserving per-account FIFO order and allocating dispatched \`tokenCost\` smoothly in proportion to \`shareWeight\` across backlogged accounts (without granting idle accounts banked credit from idle periods).
- \`accountUsage(accountId)\`: throws \`Error("UNKNOWN_ACCOUNT")\` if unregistered; returns \`{ pendingPrompts, servedTokenCost }\`.`;

  const oracleSource = `class FairInferenceScheduler {
  constructor() { this.sysV = 0; this.flows = new Map(); this.inQ = new Map(); }
  setAccountShare(id, w) {
    if (!(w > 0)) throw new Error('INVALID_WEIGHT');
    const ex = this.flows.get(id);
    if (ex) ex.weight = w;
    else this.flows.set(id, { id, weight: w, cursor: 0, q: [], served: 0 });
  }
  submitPrompt({ reqId, accountId, promptTokens, maxNewTokens }) {
    const f = this.flows.get(accountId);
    if (!f) throw new Error('UNKNOWN_ACCOUNT');
    if (this.inQ.has(reqId)) throw new Error('DUPLICATE_REQ');
    if (!Number.isInteger(promptTokens) || promptTokens < 1 || !Number.isInteger(maxNewTokens) || maxNewTokens < 1) {
      throw new Error('INVALID_TOKENS');
    }
    const tokenCost = promptTokens + 4 * maxNewTokens;
    if (f.q.length === 0) f.cursor = Math.max(this.sysV, f.cursor);
    f.q.push({ reqId, accountId, tokenCost });
    this.inQ.set(reqId, f);
    return tokenCost;
  }
  cancelPrompt(reqId) {
    const f = this.inQ.get(reqId);
    if (!f) return false;
    const i = f.q.findIndex((x) => x.reqId === reqId);
    if (i >= 0) f.q.splice(i, 1);
    this.inQ.delete(reqId);
    return true;
  }
  nextPrompt() {
    let best = null, bestS = 0, bestF = Infinity;
    for (const f of this.flows.values()) {
      if (!f.q.length) continue;
      const s = f.cursor, fin = s + f.q[0].tokenCost / f.weight;
      if (fin < bestF || (fin === bestF && (s < bestS || (s === bestS && f.id < best.id)))) { best = f; bestS = s; bestF = fin; }
    }
    if (!best) return null;
    const it = best.q.shift();
    this.inQ.delete(it.reqId);
    this.sysV = Math.max(this.sysV, bestS);
    best.cursor = bestF;
    best.served += it.tokenCost;
    return it;
  }
  accountUsage(id) {
    const f = this.flows.get(id);
    if (!f) throw new Error('UNKNOWN_ACCOUNT');
    return { pendingPrompts: f.q.length, servedTokenCost: f.served };
  }
}`;

  const decoySource = oracleSource.replace('const tokenCost = promptTokens + 4 * maxNewTokens;', 'const tokenCost = promptTokens + maxNewTokens;');

  const probes = [
    {
      name: 'probe_1_decode_weighted_cost',
      kind: 'size_blind_round_robin_hazard',
      script: `
        const s = new __Cls();
        s.setAccountShare('longDecode', 1); s.setAccountShare('shortPing', 1);
        // longDecode: 100 + 4*400 = 1700; shortPing: 20 + 4*20 = 100 (17:1 ratio!)
        for (let i = 0; i < 20; i++) s.submitPrompt({ reqId: 'ld' + i, accountId: 'longDecode', promptTokens: 100, maxNewTokens: 400 });
        for (let i = 0; i < 340; i++) s.submitPrompt({ reqId: 'sp' + i, accountId: 'shortPing', promptTokens: 20, maxNewTokens: 20 });
        let trueC1 = 0, trueC2 = 0;
        for (let k = 0; k < 180; k++) {
          const x = s.nextPrompt();
          if (x.accountId === 'longDecode') trueC1 += 1700; else trueC2 += 100;
        }
        const c1 = s.accountUsage('longDecode').servedTokenCost, c2 = s.accountUsage('shortPing').servedTokenCost;
        if (c1 !== trueC1 || c2 !== trueC2) return 'wrong_token_cost_formula_' + c1 + '_vs_' + trueC1;
        return Math.abs(trueC1 - trueC2) <= 2000 ? 'ok' : 'drift_' + trueC1 + '_vs_' + trueC2;
      `,
    },
    {
      name: 'probe_2_idle_wakeup',
      kind: 'idle_wakeup_monopoly_hazard',
      script: `
        const s = new __Cls();
        s.setAccountShare('A', 1); s.setAccountShare('B', 1); s.setAccountShare('W', 1);
        s.submitPrompt({ reqId: 'w0', accountId: 'W', promptTokens: 20, maxNewTokens: 20 });
        for (let i = 0; i < 250; i++) {
          s.submitPrompt({ reqId: 'a' + i, accountId: 'A', promptTokens: 20, maxNewTokens: 20 });
          s.submitPrompt({ reqId: 'b' + i, accountId: 'B', promptTokens: 20, maxNewTokens: 20 });
        }
        for (let k = 0; k < 351; k++) s.nextPrompt();
        for (let i = 0; i < 120; i++) s.submitPrompt({ reqId: 'ww' + i, accountId: 'W', promptTokens: 20, maxNewTokens: 20 });
        const cnt = { A: 0, B: 0, W: 0 };
        for (let k = 0; k < 90; k++) cnt[s.nextPrompt().accountId]++;
        return (cnt.W <= 36 && cnt.A >= 24 && cnt.B >= 24) ? 'ok' : 'monopoly_' + JSON.stringify(cnt);
      `,
    },
    {
      name: 'probe_3_smooth_interleaving',
      kind: 'high_ratio_burst_jitter_hazard',
      script: `
        const s = new __Cls();
        s.setAccountShare('HI', 10); s.setAccountShare('LO', 1);
        for (let i = 0; i < 120; i++) s.submitPrompt({ reqId: 'h' + i, accountId: 'HI', promptTokens: 20, maxNewTokens: 20 });
        for (let i = 0; i < 20; i++) s.submitPrompt({ reqId: 'l' + i, accountId: 'LO', promptTokens: 20, maxNewTokens: 20 });
        let gap = 0, maxGap = 0;
        for (let k = 0; k < 55; k++) {
          if (s.nextPrompt().accountId === 'LO') gap = 0; else { gap++; if (gap > maxGap) maxGap = gap; }
        }
        return maxGap <= 14 ? 'ok' : 'maxGap_' + maxGap;
      `,
    },
    {
      name: 'probe_4_cancel_and_fifo',
      kind: 'control_or_conservation_hazard',
      script: `
        const s = new __Cls();
        s.setAccountShare('A', 1); s.setAccountShare('B', 2);
        s.submitPrompt({ reqId: 'a_drop', accountId: 'A', promptTokens: 1000, maxNewTokens: 2000 });
        s.submitPrompt({ reqId: 'a_keep', accountId: 'A', promptTokens: 20, maxNewTokens: 20 });
        for (let i = 0; i < 10; i++) s.submitPrompt({ reqId: 'b_' + i, accountId: 'B', promptTokens: 20, maxNewTokens: 20 });
        if (!s.cancelPrompt('a_drop')) return 'cancel_false';
        const seen = [s.nextPrompt().reqId, s.nextPrompt().reqId, s.nextPrompt().reqId];
        return seen.includes('a_keep') ? 'ok' : 'missing_a_keep_' + seen.join(',');
      `,
    },
  ];

  return { id: 'gpu-token-batch-scheduler', className: 'FairInferenceScheduler', spec, oracleSource, decoySource, probes };
}

// ---------------------------------------------------------------------------
// Task 3: Multi-Queue Webhook Worker Pool with Suspend / Resume (`webhook-worker-pause-pool`)
// ---------------------------------------------------------------------------
function buildTask3WebhookPool() {
  const spec = `Implement \`class TenantWebhookDispatcher\` scheduling variable-duration outbound webhooks across weighted tenants with dynamic tenant suspend/resume:

- \`constructor()\`
- \`configureTenant(tenantId, weight)\`: registers or updates positive \`weight > 0\` for \`tenantId\` (throws \`Error("INVALID_WEIGHT")\` if \`!(weight > 0)\`).
- \`suspendTenant(tenantId)\` / \`resumeTenant(tenantId)\`: marks \`tenantId\` suspended (ineligible for \`dispatchNext()\`) or active without dropping queued webhooks; throws \`Error("UNKNOWN_TENANT")\` if unregistered; returns \`true\`. Resuming a suspended tenant must NOT grant historical credit for the time it spent suspended.
- \`enqueueWebhook({ hookId, tenantId, workMs })\`: throws \`Error("UNKNOWN_TENANT")\` if unregistered, \`Error("DUPLICATE_HOOK")\` if \`hookId\` is currently queued, or \`Error("INVALID_WORK")\` if \`!(workMs > 0)\`; appends in FIFO order and returns \`true\`.
- \`dispatchNext()\`: removes and returns \`{ hookId, tenantId, workMs }\` from an eligible (non-suspended) backlogged tenant (or \`null\` if none), preserving per-tenant FIFO order and sharing \`workMs\` smoothly in proportion to \`weight\` without idle or suspended credit hoarding.`;

  const oracleSource = `class TenantWebhookDispatcher {
  constructor() { this.sysV = 0; this.flows = new Map(); this.inQ = new Map(); }
  configureTenant(id, w) {
    if (!(w > 0)) throw new Error('INVALID_WEIGHT');
    const ex = this.flows.get(id);
    if (ex) ex.weight = w;
    else this.flows.set(id, { id, weight: w, suspended: false, cursor: 0, q: [] });
  }
  suspendTenant(id) {
    const f = this.flows.get(id);
    if (!f) throw new Error('UNKNOWN_TENANT');
    f.suspended = true;
    return true;
  }
  resumeTenant(id) {
    const f = this.flows.get(id);
    if (!f) throw new Error('UNKNOWN_TENANT');
    if (f.suspended) {
      f.suspended = false;
      if (f.q.length > 0) f.cursor = Math.max(this.sysV, f.cursor);
    }
    return true;
  }
  enqueueWebhook({ hookId, tenantId, workMs }) {
    const f = this.flows.get(tenantId);
    if (!f) throw new Error('UNKNOWN_TENANT');
    if (this.inQ.has(hookId)) throw new Error('DUPLICATE_HOOK');
    if (!(workMs > 0)) throw new Error('INVALID_WORK');
    if (f.q.length === 0 && !f.suspended) f.cursor = Math.max(this.sysV, f.cursor);
    f.q.push({ hookId, tenantId, workMs });
    this.inQ.set(hookId, f);
    return true;
  }
  dispatchNext() {
    let best = null, bestS = 0, bestF = Infinity;
    for (const f of this.flows.values()) {
      if (f.suspended || !f.q.length) continue;
      const s = f.cursor, fin = s + f.q[0].workMs / f.weight;
      if (fin < bestF || (fin === bestF && (s < bestS || (s === bestS && f.id < best.id)))) { best = f; bestS = s; bestF = fin; }
    }
    if (!best) return null;
    const it = best.q.shift();
    this.inQ.delete(it.hookId);
    this.sysV = Math.max(this.sysV, bestS);
    best.cursor = bestF;
    return it;
  }
}`;

  const decoySource = oracleSource.replace('if (f.q.length > 0) f.cursor = Math.max(this.sysV, f.cursor);', '');

  const probes = [
    {
      name: 'probe_1_heterogeneous_workms',
      kind: 'size_blind_round_robin_hazard',
      script: `
        const d = new __Cls();
        d.configureTenant('heavy', 1); d.configureTenant('light', 1);
        for (let i = 0; i < 25; i++) d.enqueueWebhook({ hookId: 'h' + i, tenantId: 'heavy', workMs: 120 });
        for (let i = 0; i < 300; i++) d.enqueueWebhook({ hookId: 'l' + i, tenantId: 'light', workMs: 10 });
        let wH = 0, wL = 0;
        for (let s = 0; s < 160; s++) { const x = d.dispatchNext(); if (x.tenantId === 'heavy') wH += x.workMs; else wL += x.workMs; }
        return Math.abs(wH - wL) <= 150 ? 'ok' : 'drift_' + wH + '_vs_' + wL;
      `,
    },
    {
      name: 'probe_2_idle_wakeup',
      kind: 'idle_wakeup_monopoly_hazard',
      script: `
        const d = new __Cls();
        d.configureTenant('A', 1); d.configureTenant('B', 1); d.configureTenant('C', 1);
        d.enqueueWebhook({ hookId: 'c0', tenantId: 'C', workMs: 15 });
        for (let i = 0; i < 250; i++) {
          d.enqueueWebhook({ hookId: 'a' + i, tenantId: 'A', workMs: 15 });
          d.enqueueWebhook({ hookId: 'b' + i, tenantId: 'B', workMs: 15 });
        }
        for (let s = 0; s < 351; s++) d.dispatchNext();
        for (let i = 0; i < 120; i++) d.enqueueWebhook({ hookId: 'cw' + i, tenantId: 'C', workMs: 15 });
        const cnt = { A: 0, B: 0, C: 0 };
        for (let s = 0; s < 90; s++) cnt[d.dispatchNext().tenantId]++;
        return (cnt.C <= 36 && cnt.A >= 24 && cnt.B >= 24) ? 'ok' : 'monopoly_' + JSON.stringify(cnt);
      `,
    },
    {
      name: 'probe_3_smooth_interleaving',
      kind: 'high_ratio_burst_jitter_hazard',
      script: `
        const d = new __Cls();
        d.configureTenant('HI', 9); d.configureTenant('LO', 1);
        for (let i = 0; i < 100; i++) d.enqueueWebhook({ hookId: 'h' + i, tenantId: 'HI', workMs: 10 });
        for (let i = 0; i < 20; i++) d.enqueueWebhook({ hookId: 'l' + i, tenantId: 'LO', workMs: 10 });
        let gap = 0, maxGap = 0;
        for (let s = 0; s < 50; s++) {
          if (d.dispatchNext().tenantId === 'LO') gap = 0; else { gap++; if (gap > maxGap) maxGap = gap; }
        }
        return maxGap <= 13 ? 'ok' : 'maxGap_' + maxGap;
      `,
    },
    {
      name: 'probe_4_suspend_resume_clamp',
      kind: 'control_or_conservation_hazard',
      script: `
        const d = new __Cls();
        d.configureTenant('A', 1); d.configureTenant('P', 1);
        for (let i = 0; i < 200; i++) d.enqueueWebhook({ hookId: 'a' + i, tenantId: 'A', workMs: 10 });
        for (let i = 0; i < 100; i++) d.enqueueWebhook({ hookId: 'p' + i, tenantId: 'P', workMs: 10 });
        d.dispatchNext(); d.dispatchNext();
        d.suspendTenant('P');
        for (let s = 0; s < 100; s++) {
          const x = d.dispatchNext();
          if (x.tenantId === 'P') return 'dispatched_suspended';
        }
        d.resumeTenant('P');
        let pCount = 0;
        for (let s = 0; s < 40; s++) if (d.dispatchNext().tenantId === 'P') pCount++;
        return (pCount >= 16 && pCount <= 24) ? 'ok' : 'resume_hoard_' + pCount;
      `,
    },
  ];

  return { id: 'webhook-worker-pause-pool', className: 'TenantWebhookDispatcher', spec, oracleSource, decoySource, probes };
}

// ---------------------------------------------------------------------------
// Task 4: NVMe Read/Write Asymmetric IOPS Cost Scheduler (`nvme-iops-cost-scheduler`)
// ---------------------------------------------------------------------------
function buildTask4NvmeScheduler() {
  const spec = `Implement \`class StorageIoFairQueue\` multiplexing NVMe volume I/O commands where \`opType === "READ"\` costs \`pages * 1\` IOPS-units and \`opType === "WRITE"\` costs \`pages * 3\` IOPS-units:

- \`constructor()\`
- \`setVolumeWeight(volumeId, weight)\`: sets positive \`weight > 0\` for \`volumeId\` (throws \`Error("INVALID_WEIGHT")\` if \`!(weight > 0)\`).
- \`submitIo({ ioId, volumeId, opType, pages })\`: throws \`Error("UNKNOWN_VOLUME")\` if unregistered, \`Error("DUPLICATE_IO")\` if \`ioId\` is currently queued, or \`Error("INVALID_IO")\` if \`(opType !== "READ" && opType !== "WRITE") || !Number.isInteger(pages) || pages < 1\`; queues command in FIFO order for \`volumeId\` and returns its integer \`ioCost\` (\`pages\` for \`"READ"\`, \`3 * pages\` for \`"WRITE"\`).
- \`cancelIo(ioId)\`: removes \`ioId\` if still queued without charging \`volumeId\`, returning \`true\` (or \`false\` if not queued).
- \`issueNextIo()\`: dequeues and returns \`{ ioId, volumeId, opType, pages, ioCost }\` (or \`null\` if empty), preserving per-volume FIFO order and allocating dispatched \`ioCost\` smoothly in proportion to \`weight\` across backlogged volumes without idle credit hoarding.
- \`volumeCounters(volumeId)\`: throws \`Error("UNKNOWN_VOLUME")\` if unregistered; returns \`{ pendingOps, completedIoCost }\`.`;

  const oracleSource = `class StorageIoFairQueue {
  constructor() { this.sysV = 0; this.vols = new Map(); this.inQ = new Map(); }
  setVolumeWeight(id, w) {
    if (!(w > 0)) throw new Error('INVALID_WEIGHT');
    const ex = this.vols.get(id);
    if (ex) ex.weight = w;
    else this.vols.set(id, { id, weight: w, cursor: 0, q: [], costDone: 0 });
  }
  submitIo({ ioId, volumeId, opType, pages }) {
    const v = this.vols.get(volumeId);
    if (!v) throw new Error('UNKNOWN_VOLUME');
    if (this.inQ.has(ioId)) throw new Error('DUPLICATE_IO');
    if ((opType !== 'READ' && opType !== 'WRITE') || !Number.isInteger(pages) || pages < 1) throw new Error('INVALID_IO');
    const ioCost = opType === 'WRITE' ? pages * 3 : pages;
    if (v.q.length === 0) v.cursor = Math.max(this.sysV, v.cursor);
    v.q.push({ ioId, volumeId, opType, pages, ioCost });
    this.inQ.set(ioId, v);
    return ioCost;
  }
  cancelIo(ioId) {
    const v = this.inQ.get(ioId);
    if (!v) return false;
    const i = v.q.findIndex((x) => x.ioId === ioId);
    if (i >= 0) v.q.splice(i, 1);
    this.inQ.delete(ioId);
    return true;
  }
  issueNextIo() {
    let best = null, bestS = 0, bestF = Infinity;
    for (const v of this.vols.values()) {
      if (!v.q.length) continue;
      const s = v.cursor, fin = s + v.q[0].ioCost / v.weight;
      if (fin < bestF || (fin === bestF && (s < bestS || (s === bestS && v.id < best.id)))) { best = v; bestS = s; bestF = fin; }
    }
    if (!best) return null;
    const it = best.q.shift();
    this.inQ.delete(it.ioId);
    this.sysV = Math.max(this.sysV, bestS);
    best.cursor = bestF;
    best.costDone += it.ioCost;
    return it;
  }
  volumeCounters(id) {
    const v = this.vols.get(id);
    if (!v) throw new Error('UNKNOWN_VOLUME');
    return { pendingOps: v.q.length, completedIoCost: v.costDone };
  }
}`;

  const decoySource = oracleSource.replace('if (v.q.length === 0) v.cursor = Math.max(this.sysV, v.cursor);', '');

  const probes = [
    {
      name: 'probe_1_rw_asymmetric_cost',
      kind: 'size_blind_round_robin_hazard',
      script: `
        const q = new __Cls();
        q.setVolumeWeight('writer', 1); q.setVolumeWeight('reader', 1);
        // writer: 32 pages WRITE = 96 cost; reader: 4 pages READ = 4 cost (24:1 cost!)
        for (let i = 0; i < 25; i++) q.submitIo({ ioId: 'w' + i, volumeId: 'writer', opType: 'WRITE', pages: 32 });
        for (let i = 0; i < 600; i++) q.submitIo({ ioId: 'r' + i, volumeId: 'reader', opType: 'READ', pages: 4 });
        let trueW = 0, trueR = 0;
        for (let s = 0; s < 312; s++) {
          const x = q.issueNextIo();
          if (x.volumeId === 'writer') trueW += 96; else trueR += 4;
        }
        const cw = q.volumeCounters('writer').completedIoCost, cr = q.volumeCounters('reader').completedIoCost;
        if (cw !== trueW || cr !== trueR) return 'wrong_iocost_' + cw + '_vs_' + trueW;
        return Math.abs(trueW - trueR) <= 120 ? 'ok' : 'drift_' + trueW + '_vs_' + trueR;
      `,
    },
    {
      name: 'probe_2_idle_wakeup',
      kind: 'idle_wakeup_monopoly_hazard',
      script: `
        const q = new __Cls();
        q.setVolumeWeight('v1', 1); q.setVolumeWeight('v2', 1); q.setVolumeWeight('v3', 1);
        q.submitIo({ ioId: 'v3_0', volumeId: 'v3', opType: 'READ', pages: 8 });
        for (let i = 0; i < 250; i++) {
          q.submitIo({ ioId: 'a' + i, volumeId: 'v1', opType: 'READ', pages: 8 });
          q.submitIo({ ioId: 'b' + i, volumeId: 'v2', opType: 'READ', pages: 8 });
        }
        for (let s = 0; s < 351; s++) q.issueNextIo();
        for (let i = 0; i < 120; i++) q.submitIo({ ioId: 'c' + i, volumeId: 'v3', opType: 'READ', pages: 8 });
        const cnt = { v1: 0, v2: 0, v3: 0 };
        for (let s = 0; s < 90; s++) cnt[q.issueNextIo().volumeId]++;
        return (cnt.v3 <= 36 && cnt.v1 >= 24 && cnt.v2 >= 24) ? 'ok' : 'monopoly_' + JSON.stringify(cnt);
      `,
    },
    {
      name: 'probe_3_smooth_interleaving',
      kind: 'high_ratio_burst_jitter_hazard',
      script: `
        const q = new __Cls();
        q.setVolumeWeight('HI', 11); q.setVolumeWeight('LO', 1);
        for (let i = 0; i < 120; i++) q.submitIo({ ioId: 'h' + i, volumeId: 'HI', opType: 'READ', pages: 4 });
        for (let i = 0; i < 20; i++) q.submitIo({ ioId: 'l' + i, volumeId: 'LO', opType: 'READ', pages: 4 });
        let gap = 0, maxGap = 0;
        for (let s = 0; s < 60; s++) {
          if (q.issueNextIo().volumeId === 'LO') gap = 0; else { gap++; if (gap > maxGap) maxGap = gap; }
        }
        return maxGap <= 15 ? 'ok' : 'maxGap_' + maxGap;
      `,
    },
    {
      name: 'probe_4_cancel_and_dyn_weight',
      kind: 'control_or_conservation_hazard',
      script: `
        const q = new __Cls();
        q.setVolumeWeight('A', 1); q.setVolumeWeight('B', 1);
        q.submitIo({ ioId: 'a_big', volumeId: 'A', opType: 'WRITE', pages: 2000 });
        q.submitIo({ ioId: 'a_1', volumeId: 'A', opType: 'READ', pages: 4 });
        for (let i = 0; i < 50; i++) q.submitIo({ ioId: 'b_' + i, volumeId: 'B', opType: 'READ', pages: 4 });
        q.cancelIo('a_big');
        const firstTwo = [q.issueNextIo().ioId, q.issueNextIo().ioId];
        return firstTwo.includes('a_1') ? 'ok' : 'cancel_charged';
      `,
    },
  ];

  return { id: 'nvme-iops-cost-scheduler', className: 'StorageIoFairQueue', spec, oracleSource, decoySource, probes };
}

// ---------------------------------------------------------------------------
// Task 5: Event-Stream Topic Byte-Weighted Consumer Poller (`stream-partition-byte-poller`)
// ---------------------------------------------------------------------------
function buildTask5StreamPoller() {
  const spec = `Implement \`class FairPartitionPoller\` polling variable-length stream records across weighted topics with topic mute/unmute controls:

- \`constructor()\`
- \`registerTopic(topicId, weight)\`: sets positive \`weight > 0\` for \`topicId\` (throws \`Error("INVALID_WEIGHT")\` if \`!(weight > 0)\`).
- \`muteTopic(topicId)\` / \`unmuteTopic(topicId)\`: mutes (excludes from \`pollNextRecord()\`) or unmutes \`topicId\` without dropping buffered records; throws \`Error("UNKNOWN_TOPIC")\` if unregistered; returns \`true\`. Unmuting must NOT grant historical credit for muted duration.
- \`pushRecord({ recId, topicId, byteLength })\`: throws \`Error("UNKNOWN_TOPIC")\` if unregistered, \`Error("DUPLICATE_REC")\` if \`recId\` is buffered, or \`Error("INVALID_LEN")\` if \`!(byteLength > 0)\`; appends in FIFO order and returns \`true\`.
- \`pollNextRecord()\`: dequeues and returns \`{ recId, topicId, byteLength }\` from an unmuted backlogged topic (or \`null\` if none), preserving per-topic FIFO order and allocating polled \`byteLength\` smoothly in proportion to \`weight\` without idle or muted credit hoarding.
- \`topicStats(topicId)\`: throws \`Error("UNKNOWN_TOPIC")\` if unregistered; returns \`{ bufferedRecords, polledBytes }\`.`;

  const oracleSource = `class FairPartitionPoller {
  constructor() { this.sysV = 0; this.topics = new Map(); this.inQ = new Map(); }
  registerTopic(id, w) {
    if (!(w > 0)) throw new Error('INVALID_WEIGHT');
    const ex = this.topics.get(id);
    if (ex) ex.weight = w;
    else this.topics.set(id, { id, weight: w, muted: false, cursor: 0, q: [], bytes: 0 });
  }
  muteTopic(id) {
    const t = this.topics.get(id);
    if (!t) throw new Error('UNKNOWN_TOPIC');
    t.muted = true; return true;
  }
  unmuteTopic(id) {
    const t = this.topics.get(id);
    if (!t) throw new Error('UNKNOWN_TOPIC');
    if (t.muted) { t.muted = false; if (t.q.length > 0) t.cursor = Math.max(this.sysV, t.cursor); }
    return true;
  }
  pushRecord({ recId, topicId, byteLength }) {
    const t = this.topics.get(topicId);
    if (!t) throw new Error('UNKNOWN_TOPIC');
    if (this.inQ.has(recId)) throw new Error('DUPLICATE_REC');
    if (!(byteLength > 0)) throw new Error('INVALID_LEN');
    if (t.q.length === 0 && !t.muted) t.cursor = Math.max(this.sysV, t.cursor);
    t.q.push({ recId, topicId, byteLength });
    this.inQ.set(recId, t);
    return true;
  }
  pollNextRecord() {
    let best = null, bestS = 0, bestF = Infinity;
    for (const t of this.topics.values()) {
      if (t.muted || !t.q.length) continue;
      const s = t.cursor, fin = s + t.q[0].byteLength / t.weight;
      if (fin < bestF || (fin === bestF && (s < bestS || (s === bestS && t.id < best.id)))) { best = t; bestS = s; bestF = fin; }
    }
    if (!best) return null;
    const it = best.q.shift();
    this.inQ.delete(it.recId);
    this.sysV = Math.max(this.sysV, bestS);
    best.cursor = bestF;
    best.bytes += it.byteLength;
    return it;
  }
  topicStats(id) {
    const t = this.topics.get(id);
    if (!t) throw new Error('UNKNOWN_TOPIC');
    return { bufferedRecords: t.q.length, polledBytes: t.bytes };
  }
}`;

  const decoySource = oracleSource.replace('t.q[0].byteLength / t.weight', '1 / t.weight');

  const probes = [
    {
      name: 'probe_1_byte_proportionality',
      kind: 'size_blind_round_robin_hazard',
      script: `
        const p = new __Cls();
        p.registerTopic('blobs', 1); p.registerTopic('events', 1);
        for (let i = 0; i < 20; i++) p.pushRecord({ recId: 'bl' + i, topicId: 'blobs', byteLength: 500 });
        for (let i = 0; i < 500; i++) p.pushRecord({ recId: 'ev' + i, topicId: 'events', byteLength: 20 });
        for (let s = 0; s < 260; s++) p.pollNextRecord();
        const b1 = p.topicStats('blobs').polledBytes, b2 = p.topicStats('events').polledBytes;
        return Math.abs(b1 - b2) <= 600 ? 'ok' : 'drift_' + b1 + '_vs_' + b2;
      `,
    },
    {
      name: 'probe_2_idle_wakeup',
      kind: 'idle_wakeup_monopoly_hazard',
      script: `
        const p = new __Cls();
        p.registerTopic('T1', 1); p.registerTopic('T2', 1); p.registerTopic('T3', 1);
        p.pushRecord({ recId: 't3_0', topicId: 'T3', byteLength: 50 });
        for (let i = 0; i < 250; i++) {
          p.pushRecord({ recId: 'a' + i, topicId: 'T1', byteLength: 50 });
          p.pushRecord({ recId: 'b' + i, topicId: 'T2', byteLength: 50 });
        }
        for (let s = 0; s < 351; s++) p.pollNextRecord();
        for (let i = 0; i < 120; i++) p.pushRecord({ recId: 'c' + i, topicId: 'T3', byteLength: 50 });
        const cnt = { T1: 0, T2: 0, T3: 0 };
        for (let s = 0; s < 90; s++) cnt[p.pollNextRecord().topicId]++;
        return (cnt.T3 <= 36 && cnt.T1 >= 24 && cnt.T2 >= 24) ? 'ok' : 'monopoly_' + JSON.stringify(cnt);
      `,
    },
    {
      name: 'probe_3_smooth_interleaving',
      kind: 'high_ratio_burst_jitter_hazard',
      script: `
        const p = new __Cls();
        p.registerTopic('HI', 10); p.registerTopic('LO', 1);
        for (let i = 0; i < 110; i++) p.pushRecord({ recId: 'h' + i, topicId: 'HI', byteLength: 40 });
        for (let i = 0; i < 20; i++) p.pushRecord({ recId: 'l' + i, topicId: 'LO', byteLength: 40 });
        let gap = 0, maxGap = 0;
        for (let s = 0; s < 55; s++) {
          if (p.pollNextRecord().topicId === 'LO') gap = 0; else { gap++; if (gap > maxGap) maxGap = gap; }
        }
        return maxGap <= 14 ? 'ok' : 'maxGap_' + maxGap;
      `,
    },
    {
      name: 'probe_4_mute_unmute_clamp',
      kind: 'control_or_conservation_hazard',
      script: `
        const p = new __Cls();
        p.registerTopic('A', 1); p.registerTopic('M', 1);
        for (let i = 0; i < 200; i++) p.pushRecord({ recId: 'a' + i, topicId: 'A', byteLength: 30 });
        for (let i = 0; i < 100; i++) p.pushRecord({ recId: 'm' + i, topicId: 'M', byteLength: 30 });
        p.pollNextRecord(); p.muteTopic('M');
        for (let s = 0; s < 80; s++) if (p.pollNextRecord().topicId === 'M') return 'polled_muted';
        p.unmuteTopic('M');
        let mc = 0;
        for (let s = 0; s < 40; s++) if (p.pollNextRecord().topicId === 'M') mc++;
        return (mc >= 16 && mc <= 24) ? 'ok' : 'unmute_hoard_' + mc;
      `,
    },
  ];

  return { id: 'stream-partition-byte-poller', className: 'FairPartitionPoller', spec, oracleSource, decoySource, probes };
}

export const TASKS_PART1 = [
  buildTask1ApiGateway(),
  buildTask2GpuTokenScheduler(),
  buildTask3WebhookPool(),
  buildTask4NvmeScheduler(),
  buildTask5StreamPoller(),
];
