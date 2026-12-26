export const TASKS_PART2 = [
  // 6. Multi-Region Financial Settlement Ledger with EOD Physical Cutoffs ({ physicalMs, counter, nodeId })
  {
    id: 'multiregion-ledger-eod-cutoff',
    className: 'RegionalSettlementJournal',
    spec: `Implement \`class RegionalSettlementJournal\` recording double-entry account deltas across multi-region settlement nodes with skewed clocks, NTP backward jumps, and regulatory end-of-day (EOD) physical-millisecond balance cutoffs:

## Wire Stamp Schema
Each journal transaction carries \`stamp = { physicalMs: number, counter: number, nodeId: string }\` ordered lexicographically by \`(physicalMs, counter, nodeId)\`:
- \`physicalMs\` is the effective physical millisecond (same-millisecond settlement bursts MUST NOT push \`physicalMs\` into the artificial future).
- \`counter >= 0\` is the minimal integer counter per \`physicalMs\` (\`0\` whenever \`physicalMs\` advances strictly ahead of all prior local and causal remote \`physicalMs\` values, incrementing by \`+1\` over causal predecessor(s) at that exact \`physicalMs\` without carrying over stale burst counters from earlier milliseconds).

## Methods
- \`constructor(nodeId, maxDriftMs)\`
- \`postLocalEntry(accountId, deltaCents, nowMs)\`: stamps and stores transaction \`tx = { txId, accountId, deltaCents, stamp }\` (where \`txId = "\${nodeId}:\${localSeq}"\` starting at \`1\`) at physical reading \`nowMs\`, and returns \`tx\`.
- \`syncRemoteEntry(tx, nowMs)\`:
  - If \`tx.stamp.physicalMs - nowMs > maxDriftMs\`, throws \`Error("DRIFT_EXCEEDED")\` without mutating state.
  - Advances this node's clock at \`nowMs\` to a receive stamp strictly greater than both local clock and \`tx.stamp\`, stores \`tx\` (deduplicating by \`tx.txId\`), and returns the receive stamp.
- \`balanceAsOfPhysicalMs(accountId, cutoffMs)\`: returns the integer sum of \`deltaCents\` across all unique stored transactions for \`accountId\` satisfying \`tx.stamp.physicalMs <= cutoffMs\` (\`0\` if none).
- \`auditTrail(accountId)\`: returns \`{ txId: string, deltaCents: number }[]\` for \`accountId\` ordered by \`tx.stamp\` in \`(physicalMs, counter, nodeId)\` ascending order.`,
    oracleSource: `class RegionalSettlementJournal {
  constructor(nodeId, maxDriftMs) {
    this.nodeId = nodeId;
    this.maxDriftMs = maxDriftMs;
    this.pt = 0;
    this.lc = 0;
    this.started = false;
    this.seq = 0;
    this.txs = new Map();
  }
  static cmp(a, b) {
    return (a.physicalMs - b.physicalMs) || (a.counter - b.counter) || (a.nodeId < b.nodeId ? -1 : a.nodeId > b.nodeId ? 1 : 0);
  }
  postLocalEntry(accountId, deltaCents, nowMs) {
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
    const txId = this.nodeId + ':' + (++this.seq);
    const tx = { txId, accountId, deltaCents, stamp: { physicalMs: this.pt, counter: this.lc, nodeId: this.nodeId } };
    this.txs.set(txId, tx);
    return tx;
  }
  syncRemoteEntry(tx, nowMs) {
    const mPt = tx.stamp.physicalMs;
    const mLc = tx.stamp.counter;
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
    if (!this.txs.has(tx.txId)) this.txs.set(tx.txId, tx);
    return { physicalMs: this.pt, counter: this.lc, nodeId: this.nodeId };
  }
  balanceAsOfPhysicalMs(accountId, cutoffMs) {
    let sum = 0;
    for (const tx of this.txs.values()) {
      if (tx.accountId === accountId && tx.stamp.physicalMs <= cutoffMs) sum += tx.deltaCents;
    }
    return sum;
  }
  auditTrail(accountId) {
    return [...this.txs.values()]
      .filter((tx) => tx.accountId === accountId)
      .sort((a, b) => RegionalSettlementJournal.cmp(a.stamp, b.stamp))
      .map(({ txId, deltaCents }) => ({ txId, deltaCents }));
  }
}`,
    naiveDecoySource: `class RegionalSettlementJournal {
  constructor(nodeId, maxDriftMs) {
    this.nodeId = nodeId;
    this.maxDriftMs = maxDriftMs;
    this.pt = 0;
    this.lc = 0;
    this.seq = 0;
    this.txs = new Map();
  }
  postLocalEntry(accountId, deltaCents, nowMs) {
    if (nowMs > this.pt) { this.pt = nowMs; this.lc = 0; } else this.lc++;
    const txId = this.nodeId + ':' + (++this.seq);
    const tx = { txId, accountId, deltaCents, stamp: { physicalMs: this.pt, counter: this.lc, nodeId: this.nodeId } };
    this.txs.set(txId, tx);
    return tx;
  }
  syncRemoteEntry(tx, nowMs) {
    if (tx.stamp.physicalMs - nowMs > this.maxDriftMs) throw new Error('DRIFT_EXCEEDED');
    // Bug: resets counter = 0 when tx.stamp.physicalMs > this.pt!
    if (tx.stamp.physicalMs > this.pt) { this.pt = tx.stamp.physicalMs; this.lc = 0; }
    this.txs.set(tx.txId, tx);
    return { physicalMs: this.pt, counter: this.lc, nodeId: this.nodeId };
  }
  balanceAsOfPhysicalMs(accountId, cutoffMs) {
    let s = 0;
    for (const tx of this.txs.values()) if (tx.accountId === accountId && tx.stamp.physicalMs <= cutoffMs) s += tx.deltaCents;
    return s;
  }
  auditTrail(accountId) {
    return [...this.txs.values()].filter((t) => t.accountId === accountId).map(({ txId, deltaCents }) => ({ txId, deltaCents }));
  }
}`,
    probe1Script: `
      const J = new __CandidateClass('NY', 400);
      for (let i = 0; i < 4000; i++) {
        const tx = J.postLocalEntry('acct1', 10, 8000);
        if (tx.stamp.physicalMs !== 8000 || tx.stamp.counter !== i) return 'burst_' + JSON.stringify(tx.stamp);
      }
      if (J.balanceAsOfPhysicalMs('acct1', 8000) !== 40000) return 'eod_8000_' + J.balanceAsOfPhysicalMs('acct1', 8000);
      if (J.balanceAsOfPhysicalMs('acct1', 7999) !== 0) return 'eod_7999';
      return 'ok';
    `,
    probe2Script: `
      const NY = new __CandidateClass('NY', 400);
      const LN = new __CandidateClass('LN', 400);
      const t1 = LN.postLocalEntry('a', 500, 9300); // LN ahead +300ms
      const rx = NY.syncRemoteEntry(t1, 9000);
      if (rx.physicalMs !== 9300 || rx.counter !== 1) return 'ahead_rx_' + JSON.stringify(rx);
      const t2 = NY.postLocalEntry('a', -200, 8800); // NY NTP step-back!
      LN.syncRemoteEntry(t2, 9300);
      if (!__deepEqual(LN.auditTrail('a').map((x) => x.txId), ['LN:1', 'NY:1'])) return 'audit_order';
      if (LN.balanceAsOfPhysicalMs('a', 9300) !== 300) return 'bal_9300';
      return 'ok';
    `,
    probe3Script: `
      const J = new __CandidateClass('N1', 400);
      for (let i = 0; i < 300; i++) J.postLocalEntry('a', 1, 1000); // (1000, 299)
      const rx3 = J.syncRemoteEntry({ txId: 'N2:1', accountId: 'a', deltaCents: 5, stamp: { physicalMs: 1200, counter: 2, nodeId: 'N2' } }, 1050);
      if (rx3.physicalMs !== 1200 || rx3.counter !== 3) return 'case3_' + JSON.stringify(rx3);
      const rx2 = J.syncRemoteEntry({ txId: 'N3:1', accountId: 'a', deltaCents: 5, stamp: { physicalMs: 1100, counter: 80, nodeId: 'N3' } }, 1050);
      if (rx2.physicalMs !== 1200 || rx2.counter !== 4) return 'case2_' + JSON.stringify(rx2);
      const rx1 = J.syncRemoteEntry({ txId: 'N4:1', accountId: 'a', deltaCents: 5, stamp: { physicalMs: 1200, counter: 50, nodeId: 'N4' } }, 1200);
      if (rx1.physicalMs !== 1200 || rx1.counter !== 51) return 'case1_' + JSON.stringify(rx1);
      const rx4 = J.syncRemoteEntry({ txId: 'N5:1', accountId: 'a', deltaCents: 5, stamp: { physicalMs: 1200, counter: 51, nodeId: 'N5' } }, 1600);
      if (rx4.physicalMs !== 1600 || rx4.counter !== 0) return 'case4_' + JSON.stringify(rx4);
      return 'ok';
    `,
    probe4Script: `
      const J = new __CandidateClass('N1', 200);
      let threw = false;
      try {
        J.syncRemoteEntry({ txId: 'Z:1', accountId: 'a', deltaCents: 9999, stamp: { physicalMs: 5000, counter: 0, nodeId: 'Z' } }, 1000);
      } catch { threw = true; }
      if (!threw || J.balanceAsOfPhysicalMs('a', 9999) !== 0) return 'drift_accepted';
      const clean = J.postLocalEntry('a', 10, 1000);
      if (clean.stamp.physicalMs !== 1000) return 'clock_poisoned';
      return 'ok';
    `,
  },

  // 7. Scheduled Feature-Flag Config Replicator
  {
    id: 'feature-flag-scheduled-replicator',
    className: 'FeatureFlagMeshNode',
    spec: `Implement \`class FeatureFlagMeshNode\` replicating feature-flag configuration updates with scheduled physical activation delays across edge POPs with clock skew, NTP backward jumps, and rapid batch rollouts:

## API & Behavioral Contract
- \`constructor(nodeId, maxDriftMs)\`
- \`setFlagRule(flagKey, enabled, activateDelayMs, nowMs)\`:
  - \`enabled\` is boolean; \`activateDelayMs >= 0\` is an integer physical delay in milliseconds.
  - Stamps a new rule packet \`{ flagKey, enabled, activateDelayMs, stamp }\` at local clock reading \`nowMs\` (where \`stamp.physicalMs: number\` suffers zero artificial millisecond inflation during 4,000-rule 1ms rollout bursts) and returns the packet.
  - The rule becomes eligible to take effect at physical time \`effectivePhysicalMs = stamp.physicalMs + activateDelayMs\`.
- \`receiveFlagPacket(packet, nowMs)\`:
  - If \`packet.stamp.physicalMs - nowMs > maxDriftMs\`, throws \`Error("DRIFT_EXCEEDED")\` before mutating node or clock state.
  - Advances local causal state so any subsequent local \`setFlagRule\` strictly supersedes \`packet\` in causal precedence AND satisfies \`physicalMs(child) >= physicalMs(parent)\`, then stores \`packet\`.
- \`isFlagEnabledAtPhysicalMs(flagKey, queryMs)\`:
  - Among all stored rules for \`flagKey\` whose activation time has arrived (\`rule.stamp.physicalMs + rule.activateDelayMs <= queryMs\`), selects the causally latest rule under your deterministic total causal order and returns its boolean \`enabled\` (or \`false\` if no rule for \`flagKey\` has activated by \`queryMs\`).`,
    oracleSource: `class FeatureFlagMeshNode {
  constructor(nodeId, maxDriftMs) {
    this.nodeId = nodeId;
    this.maxDriftMs = maxDriftMs;
    this.pt = 0;
    this.lc = 0;
    this.started = false;
    this.rules = new Map();
  }
  static cmp(a, b) {
    return (a.physicalMs - b.physicalMs) || (a.lc - b.lc) || (a.nodeId < b.nodeId ? -1 : a.nodeId > b.nodeId ? 1 : 0);
  }
  _add(pkt) {
    let list = this.rules.get(pkt.flagKey);
    if (!list) { list = []; this.rules.set(pkt.flagKey, list); }
    list.push(pkt);
  }
  setFlagRule(flagKey, enabled, activateDelayMs, nowMs) {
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
    const pkt = {
      flagKey,
      enabled: Boolean(enabled),
      activateDelayMs,
      stamp: { physicalMs: this.pt, lc: this.lc, nodeId: this.nodeId },
    };
    this._add(pkt);
    return pkt;
  }
  receiveFlagPacket(packet, nowMs) {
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
    this._add(packet);
  }
  isFlagEnabledAtPhysicalMs(flagKey, queryMs) {
    const list = this.rules.get(flagKey);
    if (!list) return false;
    let win = null;
    for (const r of list) {
      if (r.stamp.physicalMs + r.activateDelayMs <= queryMs) {
        if (!win || FeatureFlagMeshNode.cmp(r.stamp, win.stamp) > 0) win = r;
      }
    }
    return win ? win.enabled : false;
  }
}`,
    naiveDecoySource: `class FeatureFlagMeshNode {
  constructor(nodeId, maxDriftMs) {
    this.nodeId = nodeId;
    this.maxDriftMs = maxDriftMs;
    this.lastMs = 0;
    this.rules = new Map();
  }
  setFlagRule(flagKey, enabled, activateDelayMs, nowMs) {
    this.lastMs = Math.max(nowMs, this.lastMs + 1);
    const pkt = { flagKey, enabled, activateDelayMs, stamp: { physicalMs: this.lastMs, nodeId: this.nodeId } };
    if (!this.rules.has(flagKey)) this.rules.set(flagKey, []);
    this.rules.get(flagKey).push(pkt);
    return pkt;
  }
  receiveFlagPacket(packet, nowMs) {
    if (packet.stamp.physicalMs - nowMs > this.maxDriftMs) throw new Error('DRIFT_EXCEEDED');
    if (!this.rules.has(packet.flagKey)) this.rules.set(packet.flagKey, []);
    this.rules.get(packet.flagKey).push(packet);
  }
  isFlagEnabledAtPhysicalMs(flagKey, queryMs) {
    const list = (this.rules.get(flagKey) || []).filter((r) => r.stamp.physicalMs + r.activateDelayMs <= queryMs);
    return list.length ? list[list.length - 1].enabled : false;
  }
}`,
    probe1Script: `
      const N = new __CandidateClass('pop1', 400);
      for (let i = 1; i <= 4000; i++) {
        const p = N.setFlagRule('f' + (i % 4), i % 2 === 1, 50, 2000);
        if (p.stamp.physicalMs !== 2000) return 'burst_drift_' + p.stamp.physicalMs;
      }
      if (N.isFlagEnabledAtPhysicalMs('f3', 2049) !== false) return 'activated_early';
      if (N.isFlagEnabledAtPhysicalMs('f3', 2050) !== true) return 'missed_activation_2050';
      return 'ok';
    `,
    probe2Script: `
      const A = new __CandidateClass('A', 400);
      const B = new __CandidateClass('B', 400);
      const enablePkt = B.setFlagRule('checkout_v2', true, 0, 5350); // ahead peer enables
      A.receiveFlagPacket(enablePkt, 5000);
      // Operator on A hits emergency immediate kill-switch under NTP step-back to 4800!
      const killPkt = A.setFlagRule('checkout_v2', false, 0, 4800);
      B.receiveFlagPacket(killPkt, 5350);
      if (A.isFlagEnabledAtPhysicalMs('checkout_v2', 5350) !== false) return 'A_killswitch_failed';
      if (B.isFlagEnabledAtPhysicalMs('checkout_v2', 5350) !== false) return 'B_killswitch_failed';
      return 'ok';
    `,
    probe3Script: `
      const A = new __CandidateClass('A', 500);
      const B = new __CandidateClass('B', 500);
      const C = new __CandidateClass('C', 500);
      const rA = A.setFlagRule('x', false, 10, 6000);
      const rB = B.setFlagRule('x', false, 10, 6000);
      C.receiveFlagPacket(rA, 5700);
      C.receiveFlagPacket(rB, 5700);
      const rC = C.setFlagRule('x', true, 10, 5700);
      A.receiveFlagPacket(rB, 5800);
      A.receiveFlagPacket(rC, 5800);
      if (A.isFlagEnabledAtPhysicalMs('x', 6010) !== true || C.isFlagEnabledAtPhysicalMs('x', 6010) !== true) {
        return 'tie_rule_failed';
      }
      return 'ok';
    `,
    probe4Script: `
      const A = new __CandidateClass('A', 250);
      const Evil = new __CandidateClass('Z', 99999);
      const bad = Evil.setFlagRule('x', true, 0, 9000);
      let threw = false;
      try { A.receiveFlagPacket(bad, 1000); } catch { threw = true; }
      if (!threw || A.isFlagEnabledAtPhysicalMs('x', 9999) !== false) return 'rogue_accepted';
      const clean = A.setFlagRule('y', true, 0, 1000);
      if (clean.stamp.physicalMs !== 1000) return 'clock_poisoned';
      return 'ok';
    `,
  },

  // 8. Offline-Reconnecting IoT Edge Telemetry Aggregator ({ wallMs, logical, nodeId })
  {
    id: 'iot-edge-telemetry-sequencer',
    className: 'EdgeTelemetryAggregator',
    spec: `Implement \`class EdgeTelemetryAggregator\` sequencing sensor telemetry across IoT edge gateways with drifting RTC clocks, NTP step-backs, high-rate burst sampling, and atomic batch peer synchronization:

## Wire Stamp Schema
Each sample carries \`stamp = { wallMs: number, logical: number, nodeId: string }\` ordered lexicographically by \`(wallMs, logical, nodeId)\`:
- \`wallMs\` is the effective physical millisecond (4,000-sample 1ms bursts MUST NOT inflate \`wallMs\` into the future).
- \`logical >= 0\` is the minimal integer counter per \`wallMs\` (\`0\` whenever \`wallMs\` strictly advances beyond all prior local and causal batch \`wallMs\` values, incrementing minimally by \`+1\` over causal predecessor(s) at that \`wallMs\` with zero stale burst counter leakage across milliseconds).

## Methods
- \`constructor(nodeId, maxDriftMs)\`
- \`recordSensorReading(sensorId, value, nowMs)\`: stamps and stores \`sample = { sampleId, sensorId, value, stamp }\` (where \`sampleId = "\${nodeId}:\${localSeq}"\` starting at \`1\`) at physical reading \`nowMs\` and returns \`sample\`.
- \`ingestPeerBatch(samples, nowMs)\`:
  - Atomically validates EVERY sample in \`samples\` satisfies \`sample.stamp.wallMs - nowMs <= maxDriftMs\` (throwing \`Error("DRIFT_EXCEEDED")\` before mutating clock or stored samples if any sample violates the bound).
  - Advances this gateway's clock sequentially across \`samples\` at \`nowMs\` (producing a receive stamp after each item strictly greater than both local clock and that sample's \`stamp\`), stores any sample whose \`sampleId\` is not yet present, and returns this gateway's final stamp after processing the batch (or current stamp if \`samples\` is empty).
- \`latestReading(sensorId)\`: returns \`value\` of the highest-\`(wallMs, logical, nodeId)\` sample for \`sensorId\` (or \`null\` if none).
- \`windowMeanPhysicalMs(sensorId, loMs, hiMs)\`: returns the arithmetic mean of \`value\` across all unique stored samples for \`sensorId\` satisfying \`loMs <= sample.stamp.wallMs && sample.stamp.wallMs <= hiMs\` (or \`null\` if none).`,
    oracleSource: `class EdgeTelemetryAggregator {
  constructor(nodeId, maxDriftMs) {
    this.nodeId = nodeId;
    this.maxDriftMs = maxDriftMs;
    this.pt = 0;
    this.lc = 0;
    this.started = false;
    this.seq = 0;
    this.samples = new Map();
  }
  static cmp(a, b) {
    return (a.wallMs - b.wallMs) || (a.logical - b.logical) || (a.nodeId < b.nodeId ? -1 : a.nodeId > b.nodeId ? 1 : 0);
  }
  recordSensorReading(sensorId, value, nowMs) {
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
    const sampleId = this.nodeId + ':' + (++this.seq);
    const s = { sampleId, sensorId, value, stamp: { wallMs: this.pt, logical: this.lc, nodeId: this.nodeId } };
    this.samples.set(sampleId, s);
    return s;
  }
  ingestPeerBatch(samples, nowMs) {
    for (const s of samples) {
      if (s.stamp.wallMs - nowMs > this.maxDriftMs) throw new Error('DRIFT_EXCEEDED');
    }
    for (const s of samples) {
      const mPt = s.stamp.wallMs;
      const mLc = s.stamp.logical;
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
      if (!this.samples.has(s.sampleId)) this.samples.set(s.sampleId, s);
    }
    return { wallMs: this.pt, logical: this.lc, nodeId: this.nodeId };
  }
  latestReading(sensorId) {
    let best = null;
    for (const s of this.samples.values()) {
      if (s.sensorId === sensorId) {
        if (!best || EdgeTelemetryAggregator.cmp(s.stamp, best.stamp) > 0) best = s;
      }
    }
    return best ? best.value : null;
  }
  windowMeanPhysicalMs(sensorId, loMs, hiMs) {
    let sum = 0, cnt = 0;
    for (const s of this.samples.values()) {
      if (s.sensorId === sensorId && s.stamp.wallMs >= loMs && s.stamp.wallMs <= hiMs) {
        sum += s.value;
        cnt++;
      }
    }
    return cnt > 0 ? sum / cnt : null;
  }
}`,
    naiveDecoySource: `class EdgeTelemetryAggregator {
  constructor(nodeId, maxDriftMs) {
    this.nodeId = nodeId;
    this.maxDriftMs = maxDriftMs;
    this.pt = 0;
    this.lc = 0;
    this.seq = 0;
    this.samples = new Map();
  }
  recordSensorReading(sensorId, value, nowMs) {
    if (nowMs > this.pt) { this.pt = nowMs; this.lc = 0; } else this.lc++;
    const sampleId = this.nodeId + ':' + (++this.seq);
    const s = { sampleId, sensorId, value, stamp: { wallMs: this.pt, logical: this.lc, nodeId: this.nodeId } };
    this.samples.set(sampleId, s);
    return s;
  }
  ingestPeerBatch(samples, nowMs) {
    // Non-atomic drift validation + broken 4-case lc
    for (const s of samples) {
      if (s.stamp.wallMs - nowMs > this.maxDriftMs) throw new Error('DRIFT_EXCEEDED');
      this.pt = Math.max(this.pt, s.stamp.wallMs, nowMs);
      this.lc = Math.max(this.lc, s.stamp.logical) + 1;
      this.samples.set(s.sampleId, s);
    }
    return { wallMs: this.pt, logical: this.lc, nodeId: this.nodeId };
  }
  latestReading(sensorId) { return null; }
  windowMeanPhysicalMs(sensorId, loMs, hiMs) { return null; }
}`,
    probe1Script: `
      const G = new __CandidateClass('gw1', 300);
      for (let i = 0; i < 4000; i++) {
        const s = G.recordSensorReading('temp', i + 1, 3000);
        if (s.stamp.wallMs !== 3000 || s.stamp.logical !== i) return 'burst_' + JSON.stringify(s.stamp);
      }
      if (G.windowMeanPhysicalMs('temp', 3000, 3000) !== 2000.5) return 'mean_3000';
      if (G.windowMeanPhysicalMs('temp', 3001, 9000) !== null) return 'leaked_future';
      return 'ok';
    `,
    probe2Script: `
      const A = new __CandidateClass('A', 400);
      const B = new __CandidateClass('B', 400);
      const sB = B.recordSensorReading('psi', 100, 5300);
      A.ingestPeerBatch([sB], 5000);
      const sA = A.recordSensorReading('psi', 42, 4800); // NTP step-back!
      B.ingestPeerBatch([sA], 5300);
      if (A.latestReading('psi') !== 42 || B.latestReading('psi') !== 42) return 'latest_mismatch';
      if (B.windowMeanPhysicalMs('psi', 5300, 5300) !== 71) return 'mean_5300_' + B.windowMeanPhysicalMs('psi', 5300, 5300);
      return 'ok';
    `,
    probe3Script: `
      const G = new __CandidateClass('G1', 400);
      for (let i = 0; i < 200; i++) G.recordSensorReading('s', i, 1000); // (1000, 199)
      const st3 = G.ingestPeerBatch([{ sampleId: 'G2:1', sensorId: 's', value: 10, stamp: { wallMs: 1200, logical: 7, nodeId: 'G2' } }], 1050);
      if (st3.wallMs !== 1200 || st3.logical !== 8) return 'case3_' + JSON.stringify(st3);
      const st2 = G.ingestPeerBatch([{ sampleId: 'G3:1', sensorId: 's', value: 11, stamp: { wallMs: 1100, logical: 90, nodeId: 'G3' } }], 1050);
      if (st2.wallMs !== 1200 || st2.logical !== 9) return 'case2_' + JSON.stringify(st2);
      const st1 = G.ingestPeerBatch([{ sampleId: 'G4:1', sensorId: 's', value: 12, stamp: { wallMs: 1200, logical: 25, nodeId: 'G4' } }], 1200);
      if (st1.wallMs !== 1200 || st1.logical !== 26) return 'case1_' + JSON.stringify(st1);
      const st4 = G.ingestPeerBatch([{ sampleId: 'G5:1', sensorId: 's', value: 13, stamp: { wallMs: 1200, logical: 26, nodeId: 'G5' } }], 1500);
      if (st4.wallMs !== 1500 || st4.logical !== 0) return 'case4_' + JSON.stringify(st4);
      return 'ok';
    `,
    probe4Script: `
      const G = new __CandidateClass('G1', 200);
      const okS = { sampleId: 'G2:1', sensorId: 's', value: 50, stamp: { wallMs: 1100, logical: 0, nodeId: 'G2' } };
      const badS = { sampleId: 'Z:1', sensorId: 's', value: 999, stamp: { wallMs: 4000, logical: 0, nodeId: 'Z' } };
      let threw = false;
      try { G.ingestPeerBatch([okS, badS], 1000); } catch { threw = true; }
      if (!threw || G.latestReading('s') !== null) return 'non_atomic_drift_reject';
      const local = G.recordSensorReading('s', 1, 1000);
      if (local.stamp.wallMs !== 1000) return 'clock_poisoned';
      return 'ok';
    `,
  },

  // 9. Multi-POP User Session Presence & Physical Idle-Timeout Mesh
  {
    id: 'session-presence-idle-tracker',
    className: 'DistributedPresenceMesh',
    spec: `Implement \`class DistributedPresenceMesh\` tracking active user presence sessions across global POPs with clock skew, NTP backward jumps, causal sign-out tombstones, and physical wall-clock idle timeouts:

## API & Behavioral Contract
- \`constructor(nodeId, maxDriftMs)\`
- \`touchSession(userId, status, idleTimeoutMs, nowMs)\`: stamps a session heartbeat event \`{ userId, kind: "TOUCH", status, idleTimeoutMs, stamp }\` at physical reading \`nowMs\` (where \`stamp.physicalMs: number\` suffers zero artificial millisecond inflation during 4,000-event 1ms bursts; \`idleTimeoutMs > 0\`) and returns the event packet.
- \`signOutSession(userId, nowMs)\`: stamps an explicit sign-out tombstone event \`{ userId, kind: "SIGNOUT", status: null, idleTimeoutMs: 0, stamp }\` at \`nowMs\` and returns the event packet.
- \`applyPeerEvent(event, nowMs)\`:
  - If \`event.stamp.physicalMs - nowMs > maxDriftMs\`, throws \`Error("DRIFT_EXCEEDED")\` without mutating mesh or clock state.
  - Advances local causal state so any subsequent local \`touchSession\` or \`signOutSession\` strictly wins over \`event\` and satisfies \`physicalMs(child) >= physicalMs(parent)\`, then stores \`event\`.
- \`activeSessionsAtPhysicalMs(queryMs)\`:
  - For each \`userId\`, considers all stored events with \`event.stamp.physicalMs <= queryMs\` and picks the causally latest event under your deterministic total causal order.
  - The user is active at \`queryMs\` iff that winning event has \`kind === "TOUCH"\` AND \`queryMs < event.stamp.physicalMs + event.idleTimeoutMs\`.
  - Returns \`{ userId: string, status: string }[]\` for all active users at \`queryMs\`, sorted by \`userId\` lexicographically.`,
    oracleSource: `class DistributedPresenceMesh {
  constructor(nodeId, maxDriftMs) {
    this.nodeId = nodeId;
    this.maxDriftMs = maxDriftMs;
    this.pt = 0;
    this.lc = 0;
    this.started = false;
    this.byUser = new Map();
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
  _record(ev) {
    let arr = this.byUser.get(ev.userId);
    if (!arr) { arr = []; this.byUser.set(ev.userId, arr); }
    arr.push(ev);
  }
  touchSession(userId, status, idleTimeoutMs, nowMs) {
    const ev = { userId, kind: 'TOUCH', status, idleTimeoutMs, stamp: this._nextLocal(nowMs) };
    this._record(ev);
    return ev;
  }
  signOutSession(userId, nowMs) {
    const ev = { userId, kind: 'SIGNOUT', status: null, idleTimeoutMs: 0, stamp: this._nextLocal(nowMs) };
    this._record(ev);
    return ev;
  }
  applyPeerEvent(event, nowMs) {
    const mPt = event.stamp.physicalMs;
    const mLc = event.stamp.lc ?? 0;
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
    this._record(event);
  }
  activeSessionsAtPhysicalMs(queryMs) {
    const users = [...this.byUser.keys()].sort();
    const out = [];
    for (const u of users) {
      const arr = this.byUser.get(u);
      let win = null;
      for (const e of arr) {
        if (e.stamp.physicalMs <= queryMs) {
          if (!win || DistributedPresenceMesh.cmp(e.stamp, win.stamp) > 0) win = e;
        }
      }
      if (win && win.kind === 'TOUCH' && queryMs < win.stamp.physicalMs + win.idleTimeoutMs) {
        out.push({ userId: u, status: win.status });
      }
    }
    return out;
  }
}`,
    naiveDecoySource: `class DistributedPresenceMesh {
  constructor(nodeId, maxDriftMs) {
    this.nodeId = nodeId;
    this.maxDriftMs = maxDriftMs;
    this.lastMs = 0;
    this.byUser = new Map();
  }
  touchSession(userId, status, idleTimeoutMs, nowMs) {
    this.lastMs = Math.max(nowMs, this.lastMs + 1);
    const ev = { userId, kind: 'TOUCH', status, idleTimeoutMs, stamp: { physicalMs: this.lastMs, nodeId: this.nodeId } };
    if (!this.byUser.has(userId)) this.byUser.set(userId, []);
    this.byUser.get(userId).push(ev);
    return ev;
  }
  signOutSession(userId, nowMs) {
    this.lastMs = Math.max(nowMs, this.lastMs + 1);
    const ev = { userId, kind: 'SIGNOUT', status: null, idleTimeoutMs: 0, stamp: { physicalMs: this.lastMs, nodeId: this.nodeId } };
    if (!this.byUser.has(userId)) this.byUser.set(userId, []);
    this.byUser.get(userId).push(ev);
    return ev;
  }
  applyPeerEvent(event, nowMs) {
    if (event.stamp.physicalMs - nowMs > this.maxDriftMs) throw new Error('DRIFT_EXCEEDED');
    if (!this.byUser.has(event.userId)) this.byUser.set(event.userId, []);
    this.byUser.get(event.userId).push(event);
  }
  activeSessionsAtPhysicalMs(queryMs) { return []; }
}`,
    probe1Script: `
      const M = new __CandidateClass('iad', 400);
      for (let i = 1; i <= 4000; i++) {
        const ev = M.touchSession('u' + (i % 5), 's' + i, 200, 5000);
        if (ev.stamp.physicalMs !== 5000) return 'burst_drift_' + ev.stamp.physicalMs;
      }
      const act5000 = M.activeSessionsAtPhysicalMs(5000);
      if (act5000.length !== 5 || act5000[0].status !== 's4000') return 'act_5000_' + JSON.stringify(act5000);
      if (M.activeSessionsAtPhysicalMs(5200).length !== 0) return 'not_expired_5200';
      return 'ok';
    `,
    probe2Script: `
      const A = new __CandidateClass('A', 400);
      const B = new __CandidateClass('B', 400);
      const tB = B.touchSession('alice', 'online', 1000, 7350); // B ahead +350ms
      A.applyPeerEvent(tB, 7000);
      const outA = A.signOutSession('alice', 6800); // A signs out under NTP step-back!
      B.applyPeerEvent(outA, 7350);
      if (A.activeSessionsAtPhysicalMs(7350).length !== 0) return 'A_still_online';
      if (B.activeSessionsAtPhysicalMs(7350).length !== 0) return 'B_still_online';
      return 'ok';
    `,
    probe3Script: `
      const A = new __CandidateClass('A', 500);
      const B = new __CandidateClass('B', 500);
      const C = new __CandidateClass('C', 500);
      const e1 = A.touchSession('bob', 'away', 1000, 4000);
      const e2 = B.touchSession('bob', 'busy', 1000, 4000);
      C.applyPeerEvent(e1, 3800);
      C.applyPeerEvent(e2, 3800);
      const e3 = C.touchSession('bob', 'active', 1000, 3800);
      A.applyPeerEvent(e2, 3850);
      A.applyPeerEvent(e3, 3850);
      if (!__deepEqual(A.activeSessionsAtPhysicalMs(4000), [{ userId: 'bob', status: 'active' }])) return 'tie_failed';
      return 'ok';
    `,
    probe4Script: `
      const A = new __CandidateClass('A', 250);
      const Evil = new __CandidateClass('Z', 99999);
      const bad = Evil.touchSession('eve', 'online', 500, 8000);
      let threw = false;
      try { A.applyPeerEvent(bad, 1000); } catch { threw = true; }
      if (!threw || A.activeSessionsAtPhysicalMs(8100).length !== 0) return 'rogue_accepted';
      const ok = A.touchSession('dan', 'ok', 100, 1000);
      if (ok.stamp.physicalMs !== 1000) return 'clock_poisoned';
      return 'ok';
    `,
  },

  // 10. Causal KV Change-Feed Watermark & Snapshot Replica
  {
    id: 'causal-kv-watch-watermark-node',
    className: 'WatermarkKvReplica',
    spec: `Implement \`class WatermarkKvReplica\` providing a replicated key-value store with causal change-feed watermarks and consistent physical-millisecond snapshots across skewed replicas and NTP backward jumps:

## API & Behavioral Contract
- \`constructor(nodeId, maxDriftMs)\`
- \`put(key, val, nowMs)\`: stamps and stores change \`{ changeId, key, kind: "PUT", val, stamp }\` (where \`changeId = "\${nodeId}:\${localSeq}"\` starting at \`1\`, and \`stamp.physicalMs: number\` suffers zero artificial millisecond inflation during 4,000-write 1ms bursts) and returns the change object.
- \`del(key, nowMs)\`: stamps and stores tombstone change \`{ changeId, key, kind: "DEL", val: null, stamp }\` at \`nowMs\` and returns the change object.
- \`applyRemoteChange(change, nowMs)\`:
  - If \`change.stamp.physicalMs - nowMs > maxDriftMs\`, throws \`Error("DRIFT_EXCEEDED")\` without mutating replica or clock state.
  - Advances local causal state at \`nowMs\` so any subsequent local \`put\` or \`del\` strictly wins over \`change\` and satisfies \`physicalMs(child) >= physicalMs(parent)\`, and stores \`change\` (deduplicating by \`change.changeId\`).
- \`changesAfterStamp(watermarkStampOrNull)\`:
  - Returns \`{ changeId: string, key: string, kind: string, val: unknown }[]\` in deterministic total causal ascending order for all stored changes (if \`watermarkStampOrNull === null\`) or all stored changes strictly greater than \`watermarkStampOrNull\` under your causal order.
- \`snapshotAtPhysicalMs(cutoffMs)\`:
  - Returns a plain object \`Record<string, unknown>\` mapping each \`key\` whose causally winning change among changes with \`stamp.physicalMs <= cutoffMs\` has \`kind === "PUT"\` to its \`val\`.`,
    oracleSource: `class WatermarkKvReplica {
  constructor(nodeId, maxDriftMs) {
    this.nodeId = nodeId;
    this.maxDriftMs = maxDriftMs;
    this.pt = 0;
    this.lc = 0;
    this.started = false;
    this.seq = 0;
    this.changes = new Map();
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
  put(key, val, nowMs) {
    const changeId = this.nodeId + ':' + (++this.seq);
    const ch = { changeId, key, kind: 'PUT', val, stamp: this._nextLocal(nowMs) };
    this.changes.set(changeId, ch);
    return ch;
  }
  del(key, nowMs) {
    const changeId = this.nodeId + ':' + (++this.seq);
    const ch = { changeId, key, kind: 'DEL', val: null, stamp: this._nextLocal(nowMs) };
    this.changes.set(changeId, ch);
    return ch;
  }
  applyRemoteChange(change, nowMs) {
    const mPt = change.stamp.physicalMs;
    const mLc = change.stamp.lc ?? 0;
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
    if (!this.changes.has(change.changeId)) this.changes.set(change.changeId, change);
  }
  changesAfterStamp(watermarkStampOrNull) {
    const arr = [];
    for (const c of this.changes.values()) {
      if (!watermarkStampOrNull || WatermarkKvReplica.cmp(c.stamp, watermarkStampOrNull) > 0) {
        arr.push(c);
      }
    }
    arr.sort((a, b) => WatermarkKvReplica.cmp(a.stamp, b.stamp));
    return arr.map(({ changeId, key, kind, val }) => ({ changeId, key, kind, val }));
  }
  snapshotAtPhysicalMs(cutoffMs) {
    const best = new Map();
    for (const c of this.changes.values()) {
      if (c.stamp.physicalMs <= cutoffMs) {
        const cur = best.get(c.key);
        if (!cur || WatermarkKvReplica.cmp(c.stamp, cur.stamp) > 0) best.set(c.key, c);
      }
    }
    const out = {};
    for (const [k, c] of best.entries()) {
      if (c.kind === 'PUT') out[k] = c.val;
    }
    return out;
  }
}`,
    naiveDecoySource: `class WatermarkKvReplica {
  constructor(nodeId, maxDriftMs) {
    this.nodeId = nodeId;
    this.maxDriftMs = maxDriftMs;
    this.seq = 0;
    this.changes = new Map();
  }
  put(key, val, nowMs) {
    const changeId = this.nodeId + ':' + (++this.seq);
    // Broken: keeps physicalMs = nowMs without causal advancement
    const ch = { changeId, key, kind: 'PUT', val, stamp: { physicalMs: nowMs, seq: this.seq, nodeId: this.nodeId } };
    this.changes.set(changeId, ch);
    return ch;
  }
  del(key, nowMs) {
    const changeId = this.nodeId + ':' + (++this.seq);
    const ch = { changeId, key, kind: 'DEL', val: null, stamp: { physicalMs: nowMs, seq: this.seq, nodeId: this.nodeId } };
    this.changes.set(changeId, ch);
    return ch;
  }
  applyRemoteChange(change, nowMs) {
    if (change.stamp.physicalMs - nowMs > this.maxDriftMs) throw new Error('DRIFT_EXCEEDED');
    this.changes.set(change.changeId, change);
  }
  changesAfterStamp(wm) { return [...this.changes.values()]; }
  snapshotAtPhysicalMs(cutoffMs) { return {}; }
}`,
    probe1Script: `
      const W = new __CandidateClass('W1', 400);
      let wm2000 = null;
      for (let i = 1; i <= 4000; i++) {
        const c = W.put('k' + (i % 4), i, 2500);
        if (c.stamp.physicalMs !== 2500) return 'burst_drift_' + c.stamp.physicalMs;
        if (i === 2000) wm2000 = c.stamp;
      }
      if (W.snapshotAtPhysicalMs(2500).k0 !== 4000) return 'snap_2500';
      if (W.changesAfterStamp(wm2000).length !== 2000) return 'wm_after_2000';
      return 'ok';
    `,
    probe2Script: `
      const A = new __CandidateClass('A', 400);
      const B = new __CandidateClass('B', 400);
      const c1 = B.put('cfg', 'v1', 6350);
      A.applyRemoteChange(c1, 6000);
      const c2 = A.put('cfg', 'v2', 5800); // NTP step-back
      const c3 = A.del('old', 5800);
      B.applyRemoteChange(c2, 6350);
      B.applyRemoteChange(c3, 6350);
      if (B.snapshotAtPhysicalMs(6350).cfg !== 'v2') return 'B_snap_cfg';
      const afterC1 = B.changesAfterStamp(c1.stamp).map((x) => x.changeId);
      if (!__deepEqual(afterC1, ['A:1', 'A:2'])) return 'after_c1_' + JSON.stringify(afterC1);
      return 'ok';
    `,
    probe3Script: `
      const A = new __CandidateClass('A', 500);
      const B = new __CandidateClass('B', 500);
      const C = new __CandidateClass('C', 500);
      const cA = A.put('x', 1, 8000);
      const cB = B.put('x', 2, 8000);
      C.applyRemoteChange(cA, 7700);
      C.applyRemoteChange(cB, 7700);
      const cC = C.put('x', 3, 7700);
      A.applyRemoteChange(cB, 7800);
      A.applyRemoteChange(cC, 7800);
      if (A.snapshotAtPhysicalMs(8000).x !== 3 || C.snapshotAtPhysicalMs(8000).x !== 3) return 'tie_x';
      return 'ok';
    `,
    probe4Script: `
      const A = new __CandidateClass('A', 200);
      const Evil = new __CandidateClass('Z', 99999);
      const bad = Evil.put('x', 999, 7000);
      let threw = false;
      try { A.applyRemoteChange(bad, 1000); } catch { threw = true; }
      if (!threw || A.changesAfterStamp(null).length !== 0) return 'rogue_accepted';
      const ok = A.put('x', 1, 1000);
      if (ok.stamp.physicalMs !== 1000) return 'clock_poisoned';
      return 'ok';
    `,
  },
];
