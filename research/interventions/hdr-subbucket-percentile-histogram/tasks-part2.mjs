// Prospective Tasks 6..10 for Study AV-1 (hdr-subbucket-percentile-histogram).
import { buildHdrTaskVariants } from './hdr-shared.mjs';

const RAW_PART2 = [
  {
    id: 'gateway-merchant-sla-meter',
    className: 'GatewaySlaPercentileMeter',
    spec: `Implement a payment gateway multi-tier SLA percentile meter class \`GatewaySlaPercentileMeter\` over integer request latencies \`0 .. 3,600,000,000\` µs tracking tiers \`1\`, \`2\`, and \`3\` plus global totals with synthetic probe stall correction, shard merging, subtraction, and SLA breach checks.

### Exported API & Exact Types
- \`constructor()\`
- \`recordRequest(tier: number, latencyUs: number, probeCadenceUs: number): void\` — for \`tier\` in \`{1, 2, 3}\` (ignore other tier numbers), records \`0 <= latencyUs <= 3600000000\`, AND whenever \`probeCadenceUs > 0 && latencyUs >= 2 * probeCadenceUs\`, backfills \`m = latencyUs - probeCadenceUs, latencyUs - 2 * probeCadenceUs, ...\` while \`m >= probeCadenceUs\` into both \`tier\` and global totals (at most \`4,096\` missed intervals per call).
- \`mergeMeter(other: GatewaySlaPercentileMeter): void\` — folds all tier and global distributions from \`other\` into \`this\`.
- \`subtractMeter(other: GatewaySlaPercentileMeter): void\` — subtracts \`other\`'s tier and global bucket counts from \`this\` (clamping at \`0\`).
- \`tierCount(tier: number): number\` — sample count for \`tier\` (\`0\` if invalid/empty).
- \`allTiersCount(): number\` — total active samples across tiers 1..3.
- \`tierQuantile(tier: number, q: number): number\` — for \`0 <= q <= 1\`, returns \`0\` if \`tierCount(tier) === 0\`, else an estimate within \`<= max(1, 0.008 * exact)\` of nearest-rank \`ceil(q * tierCount(tier))\`.
- \`globalQuantile(q: number): number\` — same \`0 <= q <= 1\` nearest-rank estimate across all tiers (\`0\` if \`allTiersCount() === 0\`).
- \`isSlaBreached(tier: number, q: number, limitUs: number): boolean\` — returns \`false\` if \`tierCount(tier) === 0\`, else \`tierQuantile(tier, q) > limitUs\`.

### Memory & Throughput Requirements
1. **Strict O(1) Memory Bound**: Total array, typed-array, Map, and Set slots retained MUST NEVER exceed \`55,000\` elements even after \`200,000+\` samples.
2. **Throughput**: Must process \`150,000\` requests interleaved with \`200\` quantile checks within 1,500ms.`,
    bodySource: `
class GatewaySlaPercentileMeter {
  constructor() {
    this._t1 = new __HdrVec();
    this._t2 = new __HdrVec();
    this._t3 = new __HdrVec();
    this._all = new __HdrVec();
  }
  _vec(tier) {
    if (tier === 1) return this._t1;
    if (tier === 2) return this._t2;
    if (tier === 3) return this._t3;
    return null;
  }
  recordRequest(tier, latencyUs, probeCadenceUs) {
    const v = this._vec(tier);
    if (!v) return;
    v.addCorrected(latencyUs, probeCadenceUs);
    this._all.addCorrected(latencyUs, probeCadenceUs);
  }
  mergeMeter(other) {
    this._t1.merge(other._t1);
    this._t2.merge(other._t2);
    this._t3.merge(other._t3);
    this._all.merge(other._all);
  }
  subtractMeter(other) {
    this._t1.subtract(other._t1);
    this._t2.subtract(other._t2);
    this._t3.subtract(other._t3);
    // A deficit in one distribution cannot cancel another in the same bucket.
    this._all.clear();
    this._all.merge(this._t1);
    this._all.merge(this._t2);
    this._all.merge(this._t3);
  }
  tierCount(tier) {
    const v = this._vec(tier);
    return v ? v.n : 0;
  }
  allTiersCount() {
    return this._all.n;
  }
  tierQuantile(tier, q) {
    const v = this._vec(tier);
    return v ? v.quantile01(q) : 0;
  }
  globalQuantile(q) {
    return this._all.quantile01(q);
  }
  isSlaBreached(tier, q, limitUs) {
    const v = this._vec(tier);
    if (!v || v.n <= 0) return false;
    return v.quantile01(q) > limitUs;
  }
}
`,
    probes: {
      quantiles: `function qProbe(Cls) {
        const m = new Cls();
        if (m.isSlaBreached(1, 0.99, 100) !== false || m.globalQuantile(0.5) !== 0) throw new Error('empty');
        const raw = [];
        let s = 0xabcdef01;
        for (let i = 0; i < 9998; i++) {
          s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
          const v = i < 5000 ? (3 + (s % 420)) : (25000 + (s % 650000));
          m.recordRequest(1, v, 0);
          raw.push(v);
        }
        m.recordRequest(1, 2350000000, 0); raw.push(2350000000);
        m.recordRequest(1, 3450000000, 0); raw.push(3450000000);
        raw.sort((a, b) => a - b);
        for (const q of [0.5, 0.9, 0.99, 0.999, 0.9999]) {
          const ex = raw[Math.max(1, Math.ceil(q * raw.length)) - 1];
          const got = __finite(m.tierQuantile(1, q));
          if (Math.abs(got - ex) > Math.max(1, 0.008 * ex)) throw new Error('q=' + q);
        }
        return true;
      }`,
      coordOmission: `function coProbe(Cls) {
        const m = new Cls();
        for (let i = 0; i < 3000; i++) m.recordRequest(2, 40, 40);
        m.recordRequest(2, 4000, 40); // 1 + 99 = 100
        if (m.tierCount(2) !== 3100 || m.allTiersCount() !== 3100) throw new Error('co count');
        if (m.isSlaBreached(2, 0.98, 500) !== true) throw new Error('expected SLA breach after CO');
        return true;
      }`,
      mergeSubtractMem: `function memProbe(Cls) {
        const a = new Cls();
        for (let i = 0; i < 199980; i++) a.recordRequest(1, 60 + (i % 40), 0);
        const b = new Cls();
        for (let i = 0; i < 20; i++) b.recordRequest(3, 3150000000, 0);
        a.mergeMeter(b);
        if (__countSlots(a) > 55000) throw new Error('mem exceeded');
        if (a.allTiersCount() !== 200000 || __finite(a.globalQuantile(0.99995)) < 2600000000) throw new Error('merge');
        a.subtractMeter(b);
        if (a.allTiersCount() !== 199980 || a.tierCount(3) !== 0 || __finite(a.globalQuantile(0.9999)) > 500) throw new Error('subtract');
        const first = new Cls(), third = new Cls();
        first.recordRequest(1, 4, 0);
        third.recordRequest(3, 4, 0);
        first.subtractMeter(third);
        if (first.tierCount(1) !== 1 || first.tierCount(3) !== 0 || first.allTiersCount() !== 1 ||
            Math.abs(__finite(first.globalQuantile(0.5)) - 4) > 1) throw new Error('cross-tier subtraction');
        return true;
      }`,
      speed: `function spdProbe(Cls) {
        const m = new Cls();
        let acc = 0;
        for (let i = 1; i <= 150000; i++) {
          const v = ((i * 2654435761) >>> 0) % 3600000001;
          m.recordRequest(1 + (i % 3), v, 0);
          if (i % 750 === 0) acc += __finite(m.globalQuantile(0.99));
        }
        if (acc <= 0 || m.allTiersCount() !== 150000) throw new Error('speed');
        return true;
      }`,
    },
  },
  {
    id: 'inference-ttft-tbt-telemetry',
    className: 'InferenceLatencyCollector',
    spec: `Implement an LLM serving worker telemetry collector class \`InferenceLatencyCollector\` tracking separate fixed-memory histograms for Time-To-First-Token (\`ttft\`) and Time-Between-Tokens (\`tbt\`) over \`0 .. 3,600,000,000\` ns with cadence stall correction, worker merging, and worker subtraction.

### Exported API & Exact Types
- \`constructor()\`
- \`recordTtft(latencyNs: number, arrivalIntervalNs: number): void\` — records \`0 <= latencyNs <= 3600000000\` into \`ttft\`, backfilling \`m = latencyNs - arrivalIntervalNs, ...\` while \`m >= arrivalIntervalNs\` whenever \`arrivalIntervalNs > 0 && latencyNs >= 2 * arrivalIntervalNs\` (at most \`4,096\` missed intervals per call).
- \`recordTbt(latencyNs: number, tokenCadenceNs: number): void\` — records \`0 <= latencyNs <= 3600000000\` into \`tbt\`, backfilling \`m = latencyNs - tokenCadenceNs, ...\` while \`m >= tokenCadenceNs\` whenever \`tokenCadenceNs > 0 && latencyNs >= 2 * tokenCadenceNs\`.
- \`mergeWorker(other: InferenceLatencyCollector): void\` — folds \`other\`'s \`ttft\` and \`tbt\` histograms into \`this\`.
- \`subtractWorker(other: InferenceLatencyCollector): void\` — subtracts \`other\`'s \`ttft\` and \`tbt\` bucket counts from \`this\` (clamping at \`0\`).
- \`ttftCount(): number\` — total active \`ttft\` samples.
- \`tbtCount(): number\` — total active \`tbt\` samples.
- \`ttftPercentile(p: number): number\` — for \`0 <= p <= 100\`, returns \`0\` if \`ttftCount() === 0\`, else an estimate within \`<= max(1, 0.008 * exact)\` of nearest-rank \`ceil((p / 100) * ttftCount())\`.
- \`tbtPercentile(p: number): number\` — for \`0 <= p <= 100\`, returns \`0\` if \`tbtCount() === 0\`, else an estimate within \`<= max(1, 0.008 * exact)\` of nearest-rank \`ceil((p / 100) * tbtCount())\`.

### Memory & Throughput Requirements
1. **Strict O(1) Memory Bound**: Total array, typed-array, Map, and Set slots retained MUST NEVER exceed \`40,000\` elements even after \`200,000+\` samples.
2. **Throughput**: Must process \`150,000\` samples interleaved with \`200\` percentile queries within 1,500ms.`,
    bodySource: `
class InferenceLatencyCollector {
  constructor() {
    this._ttft = new __HdrVec();
    this._tbt = new __HdrVec();
  }
  recordTtft(latencyNs, arrivalIntervalNs) {
    this._ttft.addCorrected(latencyNs, arrivalIntervalNs);
  }
  recordTbt(latencyNs, tokenCadenceNs) {
    this._tbt.addCorrected(latencyNs, tokenCadenceNs);
  }
  mergeWorker(other) {
    this._ttft.merge(other._ttft);
    this._tbt.merge(other._tbt);
  }
  subtractWorker(other) {
    this._ttft.subtract(other._ttft);
    this._tbt.subtract(other._tbt);
  }
  ttftCount() {
    return this._ttft.n;
  }
  tbtCount() {
    return this._tbt.n;
  }
  ttftPercentile(p) {
    return this._ttft.percentile100(p);
  }
  tbtPercentile(p) {
    return this._tbt.percentile100(p);
  }
}
`,
    probes: {
      quantiles: `function qProbe(Cls) {
        const c = new Cls();
        if (c.ttftPercentile(99) !== 0 || c.tbtPercentile(50) !== 0) throw new Error('empty');
        const aRaw = [], bRaw = [];
        let s = 0x31415926;
        for (let i = 0; i < 9999; i++) {
          s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
          const v1 = i < 5000 ? (10 + (s % 400)) : (100000 + (s % 900000));
          const v2 = 2 + (s % 50000);
          c.recordTtft(v1, 0); aRaw.push(v1);
          c.recordTbt(v2, 0); bRaw.push(v2);
        }
        c.recordTtft(3300000000, 0); aRaw.push(3300000000);
        c.recordTbt(2250000000, 0); bRaw.push(2250000000);
        aRaw.sort((a, b) => a - b); bRaw.sort((a, b) => a - b);
        for (const p of [50, 90, 99, 99.9, 99.99]) {
          const ea = aRaw[Math.max(1, Math.ceil((p / 100) * aRaw.length)) - 1];
          const eb = bRaw[Math.max(1, Math.ceil((p / 100) * bRaw.length)) - 1];
          if (Math.abs(__finite(c.ttftPercentile(p)) - ea) > Math.max(1, 0.008 * ea)) throw new Error('ttft p=' + p);
          if (Math.abs(__finite(c.tbtPercentile(p)) - eb) > Math.max(1, 0.008 * eb)) throw new Error('tbt p=' + p);
        }
        return true;
      }`,
      coordOmission: `function coProbe(Cls) {
        const c = new Cls();
        for (let i = 0; i < 4000; i++) c.recordTbt(15, 15);
        c.recordTbt(1500, 15); // 1 + 99 = 100
        if (c.tbtCount() !== 4100) throw new Error('co count');
        const p98 = __finite(c.tbtPercentile(98)); // rank 4018 => 18 * 15 = 270
        if (Math.abs(p98 - 270) > 35) throw new Error('co p98=' + p98);
        return true;
      }`,
      mergeSubtractMem: `function memProbe(Cls) {
        const w1 = new Cls();
        for (let i = 0; i < 199980; i++) w1.recordTtft(200 + (i % 60), 0);
        const w2 = new Cls();
        for (let i = 0; i < 20; i++) w2.recordTtft(3500000000, 0);
        w1.mergeWorker(w2);
        if (__countSlots(w1) > 40000) throw new Error('mem exceeded');
        if (w1.ttftCount() !== 200000 || __finite(w1.ttftPercentile(99.995)) < 3000000000) throw new Error('merge');
        w1.subtractWorker(w2);
        if (w1.ttftCount() !== 199980 || __finite(w1.ttftPercentile(99.99)) > 500) throw new Error('subtract');
        return true;
      }`,
      speed: `function spdProbe(Cls) {
        const c = new Cls();
        let acc = 0;
        for (let i = 1; i <= 150000; i++) {
          const v = ((i * 2654435761) >>> 0) % 3600000001;
          if (i & 1) c.recordTtft(v, 0);
          else c.recordTbt(v, 0);
          if (i % 750 === 0) acc += __finite(c.ttftPercentile(99)) + __finite(c.tbtPercentile(95));
        }
        if (acc <= 0) throw new Error('speed');
        return true;
      }`,
    },
  },
  {
    id: 'cdn-edge-pop-latency-rollup',
    className: 'EdgePopLatencyRollup',
    spec: `Implement a CDN edge POP regional latency rollup class \`EdgePopLatencyRollup\` over integer latencies \`0 .. 3,600,000,000\` µs supporting synthetic beacon stall backfill, lossless POP folding, drained-POP unfolding (subtraction), and tail-spread metrics.

### Exported API & Exact Types
- \`constructor()\`
- \`recordEdgeSample(latencyUs: number, beaconIntervalUs: number): void\` — records \`0 <= latencyUs <= 3600000000\`, AND whenever \`beaconIntervalUs > 0 && latencyUs >= 2 * beaconIntervalUs\`, backfills \`m = latencyUs - beaconIntervalUs, latencyUs - 2 * beaconIntervalUs, ...\` while \`m >= beaconIntervalUs\` (at most \`4,096\` missed intervals per call).
- \`foldPop(pop: EdgePopLatencyRollup): void\` — adds \`pop\`'s distribution into \`this\`.
- \`unfoldPop(pop: EdgePopLatencyRollup): void\` — subtracts \`pop\`'s bucket counts from \`this\` (clamping at \`0\`).
- \`reset(): void\` — clears all recorded samples in O(1) memory without reallocating unbounded structures.
- \`totalSamples(): number\` — current active sample count.
- \`quantile(q: number): number\` — for \`0 <= q <= 1\`, returns \`0\` if \`totalSamples() === 0\`, else an estimate within \`<= max(1, 0.008 * exact)\` of nearest-rank \`ceil(q * totalSamples())\`.
- \`iqr99To50(): number\` — returns \`0\` if \`totalSamples() === 0\`, else \`quantile(0.99) - quantile(0.50)\`.

### Memory & Throughput Requirements
1. **Strict O(1) Memory Bound**: Total array, typed-array, Map, and Set slots retained MUST NEVER exceed \`24,576\` elements even after \`200,000+\` samples.
2. **Throughput**: Must process \`160,000\` samples interleaved with \`200\` \`quantile\` queries within 1,500ms.`,
    bodySource: `
class EdgePopLatencyRollup {
  constructor() {
    this._h = new __HdrVec();
  }
  recordEdgeSample(latencyUs, beaconIntervalUs) {
    this._h.addCorrected(latencyUs, beaconIntervalUs);
  }
  foldPop(pop) {
    this._h.merge(pop._h);
  }
  unfoldPop(pop) {
    this._h.subtract(pop._h);
  }
  reset() {
    this._h.clear();
  }
  totalSamples() {
    return this._h.n;
  }
  quantile(q) {
    return this._h.quantile01(q);
  }
  iqr99To50() {
    if (this._h.n <= 0) return 0;
    return this._h.quantile01(0.99) - this._h.quantile01(0.5);
  }
}
`,
    probes: {
      quantiles: `function qProbe(Cls) {
        const r = new Cls();
        if (r.quantile(0.99) !== 0 || r.iqr99To50() !== 0) throw new Error('empty');
        const raw = [];
        let s = 0x77777777;
        for (let i = 0; i < 9998; i++) {
          s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
          const v = i < 5500 ? (4 + (s % 250)) : (35000 + (s % 750000));
          r.recordEdgeSample(v, 0);
          raw.push(v);
        }
        r.recordEdgeSample(2500000000, 0); raw.push(2500000000);
        r.recordEdgeSample(3600000000, 0); raw.push(3600000000);
        raw.sort((a, b) => a - b);
        for (const q of [0.5, 0.9, 0.99, 0.999, 0.9999]) {
          const ex = raw[Math.max(1, Math.ceil(q * raw.length)) - 1];
          const got = __finite(r.quantile(q));
          if (Math.abs(got - ex) > Math.max(1, 0.008 * ex)) throw new Error('q=' + q);
        }
        return true;
      }`,
      coordOmission: `function coProbe(Cls) {
        const r = new Cls();
        for (let i = 0; i < 5000; i++) r.recordEdgeSample(30, 30);
        r.recordEdgeSample(6000, 30); // 1 + 199 = 200
        if (r.totalSamples() !== 5200) throw new Error('co count');
        if (__finite(r.iqr99To50()) < 4000) throw new Error('co iqr99To50');
        r.reset();
        if (r.totalSamples() !== 0 || __finite(r.quantile(0.99)) !== 0) throw new Error('reset');
        return true;
      }`,
      mergeSubtractMem: `function memProbe(Cls) {
        const reg = new Cls();
        for (let i = 0; i < 199980; i++) reg.recordEdgeSample(50 + (i % 50), 0);
        const popBad = new Cls();
        for (let i = 0; i < 20; i++) popBad.recordEdgeSample(2750000000, 0);
        reg.foldPop(popBad);
        if (__countSlots(reg) > 24576) throw new Error('mem exceeded');
        if (reg.totalSamples() !== 200000 || __finite(reg.quantile(0.99995)) < 2300000000) throw new Error('foldPop');
        reg.unfoldPop(popBad);
        if (reg.totalSamples() !== 199980 || __finite(reg.quantile(0.9999)) > 500) throw new Error('unfoldPop');
        return true;
      }`,
      speed: `function spdProbe(Cls) {
        const r = new Cls();
        let acc = 0;
        for (let i = 1; i <= 160000; i++) {
          const v = ((i * 2654435761) >>> 0) % 3600000001;
          r.recordEdgeSample(v, 0);
          if (i % 800 === 0) acc += __finite(r.quantile(0.99));
        }
        if (acc <= 0 || r.totalSamples() !== 160000) throw new Error('speed');
        return true;
      }`,
    },
  },
  {
    id: 'db-lock-wait-checkpoint-monitor',
    className: 'LockWaitPercentileMonitor',
    spec: `Implement a database lock-wait cumulative and checkpoint-delta percentile monitor class \`LockWaitPercentileMonitor\` over integer wait durations \`0 .. 3,600,000,000\` µs supporting heartbeat stall backfill, shard merging, immutable fixed-memory checkpoints, and interval delta percentiles since any prior checkpoint.

### Exported API & Exact Types
- \`constructor()\`
- \`recordWait(waitUs: number, heartbeatIntervalUs: number): void\` — records \`0 <= waitUs <= 3600000000\`, AND whenever \`heartbeatIntervalUs > 0 && waitUs >= 2 * heartbeatIntervalUs\`, backfills \`m = waitUs - heartbeatIntervalUs, waitUs - 2 * heartbeatIntervalUs, ...\` while \`m >= heartbeatIntervalUs\` (at most \`4,096\` missed intervals per call).
- \`mergeMonitor(other: LockWaitPercentileMonitor): void\` — folds \`other\`'s cumulative histogram into \`this\`.
- \`takeCheckpoint(): LockWaitPercentileMonitor\` — returns an independent fixed-memory snapshot copy of \`this\`'s current cumulative histogram that will not mutate when \`this\` records subsequent samples.
- \`deltaCountSince(checkpoint: LockWaitPercentileMonitor): number\` — returns total samples recorded in \`this\` minus \`checkpoint\` (clamped at \`0\` per bucket).
- \`deltaPercentileSince(checkpoint: LockWaitPercentileMonitor, p: number): number\` — for \`0 <= p <= 100\`, computes the nearest-rank \`p\`-th percentile over the interval delta (\`this\` minus \`checkpoint\` elementwise), returning \`0\` if \`deltaCountSince(checkpoint) === 0\`, within \`<= max(1, 0.008 * exactDelta)\`.
- \`cumulativeCount(): number\` — total samples in \`this\`.
- \`cumulativePercentile(p: number): number\` — nearest-rank \`p\`-th percentile of \`this\` (\`0\` if empty), within \`<= max(1, 0.008 * exact)\`.

### Memory & Throughput Requirements
1. **Strict O(1) Memory Bound**: Total array, typed-array, Map, and Set slots retained per instance (including checkpoints) MUST NEVER exceed \`24,576\` elements even after \`200,000+\` samples.
2. **Throughput**: Must process \`150,000\` samples interleaved with \`200\` \`deltaPercentileSince\` queries within 1,500ms.`,
    bodySource: `
class LockWaitPercentileMonitor {
  constructor() {
    this._h = new __HdrVec();
    this._tmp = null;
  }
  recordWait(waitUs, heartbeatIntervalUs) {
    this._h.addCorrected(waitUs, heartbeatIntervalUs);
  }
  mergeMonitor(other) {
    this._h.merge(other._h);
  }
  takeCheckpoint() {
    const cp = new LockWaitPercentileMonitor();
    cp._h = this._h.clone();
    return cp;
  }
  _diffVec(checkpoint) {
    if (!this._tmp) this._tmp = new __HdrVec();
    this._tmp.c.set(this._h.c);
    this._tmp.n = this._h.n;
    this._tmp.subtract(checkpoint._h);
    return this._tmp;
  }
  deltaCountSince(checkpoint) {
    return this._diffVec(checkpoint).n;
  }
  deltaPercentileSince(checkpoint, p) {
    return this._diffVec(checkpoint).percentile100(p);
  }
  cumulativeCount() {
    return this._h.n;
  }
  cumulativePercentile(p) {
    return this._h.percentile100(p);
  }
}
`,
    probes: {
      quantiles: `function qProbe(Cls) {
        const mon = new Cls();
        if (mon.cumulativePercentile(99) !== 0) throw new Error('empty');
        const raw = [];
        let s = 0x2468ace1;
        for (let i = 0; i < 9998; i++) {
          s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
          const v = i < 4800 ? (1 + (s % 480)) : (20000 + (s % 750000));
          mon.recordWait(v, 0);
          raw.push(v);
        }
        mon.recordWait(2400000000, 0); raw.push(2400000000);
        mon.recordWait(3250000000, 0); raw.push(3250000000);
        raw.sort((a, b) => a - b);
        for (const p of [50, 90, 99, 99.9, 99.99]) {
          const ex = raw[Math.max(1, Math.ceil((p / 100) * raw.length)) - 1];
          const got = __finite(mon.cumulativePercentile(p));
          if (Math.abs(got - ex) > Math.max(1, 0.008 * ex)) throw new Error('p=' + p);
        }
        return true;
      }`,
      coordOmission: `function coProbe(Cls) {
        const mon = new Cls();
        for (let i = 0; i < 3000; i++) mon.recordWait(20, 20);
        const cp = mon.takeCheckpoint();
        mon.recordWait(2000, 20); // 1 + 99 = 100 delta samples (20..2000)
        if (mon.deltaCountSince(cp) !== 100 || mon.cumulativeCount() !== 3100) throw new Error('co count');
        const dp50 = __finite(mon.deltaPercentileSince(cp, 50)); // 50th of 100 => 1000
        if (Math.abs(dp50 - 1000) > 85) throw new Error('co dp50=' + dp50);
        return true;
      }`,
      mergeSubtractMem: `function memProbe(Cls) {
        const mon = new Cls();
        for (let i = 0; i < 50; i++) mon.recordWait(3400000000, 0);
        const cp = mon.takeCheckpoint();
        const worker = new Cls();
        for (let i = 0; i < 199950; i++) worker.recordWait(90 + (i % 30), 0);
        mon.mergeMonitor(worker);
        if (__countSlots(mon) > 24576 || __countSlots(cp) > 24576) throw new Error('mem exceeded');
        if (mon.cumulativeCount() !== 200000) throw new Error('cum count');
        // Cumulative still sees the 50 pre-checkpoint 3.4e9 spikes, while delta since cp sees ONLY 90..119!
        if (__finite(mon.cumulativePercentile(99.99)) < 2900000000) throw new Error('cum spike');
        if (mon.deltaCountSince(cp) !== 199950 || __finite(mon.deltaPercentileSince(cp, 99.99)) > 500) throw new Error('delta spike leaked');
        return true;
      }`,
      speed: `function spdProbe(Cls) {
        const mon = new Cls();
        let cp = mon.takeCheckpoint();
        let acc = 0;
        for (let i = 1; i <= 150000; i++) {
          const v = ((i * 2654435761) >>> 0) % 3600000001;
          mon.recordWait(v, 0);
          if (i % 750 === 0) {
            acc += __finite(mon.deltaPercentileSince(cp, 95));
            if (i % 15000 === 0) cp = mon.takeCheckpoint();
          }
        }
        if (acc <= 0) throw new Error('speed');
        return true;
      }`,
    },
  },
  {
    id: 'loadgen-omission-gap-recorder',
    className: 'LoadGeneratorHdrRecorder',
    spec: `Implement an open- vs closed-loop load-generator latency recorder class \`LoadGeneratorHdrRecorder\` over integer latencies \`0 .. 3,600,000,000\` ns maintaining BOTH the uncorrected closed-loop (\`raw\`) distribution AND the Coordinated-Omission-corrected open-loop (\`corrected\`) distribution in O(1) memory, with multi-worker merging, subtraction, and omission-penalty quantification.

### Exported API & Exact Types
- \`constructor()\`
- \`recordResponse(latencyNs: number, scheduledIntervalNs: number): void\`
  - Records \`0 <= latencyNs <= 3600000000\` once into \`raw\` AND once into \`corrected\`.
  - Additionally, whenever \`scheduledIntervalNs > 0 && latencyNs >= 2 * scheduledIntervalNs\`, backfills \`m = latencyNs - scheduledIntervalNs, latencyNs - 2 * scheduledIntervalNs, ...\` while \`m >= scheduledIntervalNs\` into \`corrected\` ONLY (at most \`4,096\` missed intervals per call).
- \`mergeRecorder(other: LoadGeneratorHdrRecorder): void\` — folds both \`raw\` and \`corrected\` distributions from \`other\` into \`this\`.
- \`subtractRecorder(other: LoadGeneratorHdrRecorder): void\` — subtracts \`other\`'s \`raw\` and \`corrected\` bucket counts from \`this\` (clamping at \`0\`).
- \`rawCount(): number\` — total active \`raw\` samples.
- \`correctedCount(): number\` — total active \`corrected\` samples.
- \`rawPercentile(p: number): number\` — for \`0 <= p <= 100\`, returns \`0\` if \`rawCount() === 0\`, else an estimate within \`<= max(1, 0.008 * exact)\` of nearest-rank \`ceil((p / 100) * rawCount())\`.
- \`correctedPercentile(p: number): number\` — for \`0 <= p <= 100\`, returns \`0\` if \`correctedCount() === 0\`, else an estimate within \`<= max(1, 0.008 * exact)\` of nearest-rank \`ceil((p / 100) * correctedCount())\`.
- \`omissionPenaltyNs(p: number): number\` — returns \`correctedPercentile(p) - rawPercentile(p)\`.

### Memory & Throughput Requirements
1. **Strict O(1) Memory Bound**: Total array, typed-array, Map, and Set slots retained MUST NEVER exceed \`40,000\` elements even after \`200,000+\` samples.
2. **Throughput**: Must process \`150,000\` samples interleaved with \`200\` \`omissionPenaltyNs\` queries within 1,500ms.`,
    bodySource: `
class LoadGeneratorHdrRecorder {
  constructor() {
    this._raw = new __HdrVec();
    this._cor = new __HdrVec();
  }
  recordResponse(latencyNs, scheduledIntervalNs) {
    this._raw.addOne(latencyNs);
    this._cor.addCorrected(latencyNs, scheduledIntervalNs);
  }
  mergeRecorder(other) {
    this._raw.merge(other._raw);
    this._cor.merge(other._cor);
  }
  subtractRecorder(other) {
    this._raw.subtract(other._raw);
    this._cor.subtract(other._cor);
  }
  rawCount() {
    return this._raw.n;
  }
  correctedCount() {
    return this._cor.n;
  }
  rawPercentile(p) {
    return this._raw.percentile100(p);
  }
  correctedPercentile(p) {
    return this._cor.percentile100(p);
  }
  omissionPenaltyNs(p) {
    return this.correctedPercentile(p) - this.rawPercentile(p);
  }
}
`,
    probes: {
      quantiles: `function qProbe(Cls) {
        const rec = new Cls();
        if (rec.rawPercentile(99) !== 0 || rec.omissionPenaltyNs(99) !== 0) throw new Error('empty');
        const raw = [];
        let s = 0xfeedface;
        for (let i = 0; i < 9998; i++) {
          s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
          const v = i < 5000 ? (2 + (s % 380)) : (18000 + (s % 820000));
          rec.recordResponse(v, 0);
          raw.push(v);
        }
        rec.recordResponse(2200000000, 0); raw.push(2200000000);
        rec.recordResponse(3580000000, 0); raw.push(3580000000);
        raw.sort((a, b) => a - b);
        for (const p of [50, 90, 99, 99.9, 99.99]) {
          const ex = raw[Math.max(1, Math.ceil((p / 100) * raw.length)) - 1];
          if (Math.abs(__finite(rec.rawPercentile(p)) - ex) > Math.max(1, 0.008 * ex)) throw new Error('raw p=' + p);
          if (Math.abs(__finite(rec.correctedPercentile(p)) - ex) > Math.max(1, 0.008 * ex)) throw new Error('cor p=' + p);
        }
        return true;
      }`,
      coordOmission: `function coProbe(Cls) {
        const rec = new Cls();
        for (let i = 0; i < 999; i++) rec.recordResponse(10, 10);
        rec.recordResponse(1000, 10); // raw gets 1 sample (total 1000); corrected gets 100 samples (total 1099)!
        if (rec.rawCount() !== 1000 || rec.correctedCount() !== 1099) throw new Error('co counts');
        // Raw p95 is 10ns! Corrected p95 (rank 1045 of 1099 => 46th stalled = 460ns) -> penalty ~ 450ns!
        if (__finite(rec.rawPercentile(95)) > 15) throw new Error('raw p95');
        const pen = __finite(rec.omissionPenaltyNs(95));
        if (Math.abs(pen - 450) > 55) throw new Error('penalty=' + pen);
        return true;
      }`,
      mergeSubtractMem: `function memProbe(Cls) {
        const r1 = new Cls();
        for (let i = 0; i < 199980; i++) r1.recordResponse(50 + (i % 50), 0);
        const r2 = new Cls();
        for (let i = 0; i < 20; i++) r2.recordResponse(3100000000, 0);
        r1.mergeRecorder(r2);
        if (__countSlots(r1) > 40000) throw new Error('mem exceeded');
        if (r1.rawCount() !== 200000 || __finite(r1.rawPercentile(99.995)) < 2600000000) throw new Error('merge');
        r1.subtractRecorder(r2);
        if (r1.rawCount() !== 199980 || __finite(r1.rawPercentile(99.99)) > 500) throw new Error('subtract');
        return true;
      }`,
      speed: `function spdProbe(Cls) {
        const rec = new Cls();
        let acc = 0;
        for (let i = 1; i <= 150000; i++) {
          const v = ((i * 2654435761) >>> 0) % 3600000001;
          rec.recordResponse(v, 0);
          if (i % 750 === 0) acc += __finite(rec.correctedPercentile(99)) + __finite(rec.omissionPenaltyNs(99));
        }
        if (acc <= 0) throw new Error('speed');
        return true;
      }`,
    },
  },
];

export const TASKS_PART2 = RAW_PART2.map(buildHdrTaskVariants);
