// Prospective Tasks 1..5 for Study AV-1 (hdr-subbucket-percentile-histogram).
// Strictly disjoint from scratch calibration tasks (GrpcTailLatencySketch, RollingWindowSloTracker).
import { buildHdrTaskVariants } from './hdr-shared.mjs';

const RAW_PART1 = [
  {
    id: 'rpc-endpoint-tail-aggregator',
    className: 'EndpointLatencyAggregator',
    spec: `Implement a fixed-memory multi-route RPC tail-latency aggregator class \`EndpointLatencyAggregator\` over integer latencies \`0 .. 3,600,000,000\` ns supporting route-level and global percentiles, periodic generator stall backfill, shard merging, and route removal.

### Exported API & Exact Types
- \`constructor()\`
- \`recordRoute(route: string, latencyNs: number): void\` — records one integer latency sample \`0 <= latencyNs <= 3600000000\` for \`route\`.
- \`recordRoutePeriodic(route: string, latencyNs: number, expectedIntervalNs: number): void\` — records \`latencyNs\` once for \`route\`, AND whenever \`expectedIntervalNs > 0 && latencyNs >= 2 * expectedIntervalNs\`, also records every stalled periodic cadence point \`m = latencyNs - expectedIntervalNs, latencyNs - 2 * expectedIntervalNs, ...\` while \`m >= expectedIntervalNs\` (stalled calls have at most \`4,096\` missed intervals per call).
- \`mergeFrom(other: EndpointLatencyAggregator): void\` — losslessly adds all per-route distributions from \`other\` into \`this\`.
- \`removeRoute(route: string): boolean\` — deletes \`route\` and subtracts its contribution from global totals, returning \`true\` if \`route\` existed with >= 1 sample (else \`false\`).
- \`routeCount(route: string): number\` — total recorded + backfilled samples currently active for \`route\` (\`0\` if unknown/removed).
- \`totalCount(): number\` — total active samples across all routes.
- \`routePercentile(route: string, p: number): number\` — for \`0 <= p <= 100\`, returns \`0\` if \`routeCount(route) === 0\`, else an estimate within \`<= max(1, 0.008 * exact)\` of nearest-rank \`ceil((p / 100) * routeCount(route))\`.
- \`globalPercentile(p: number): number\` — same \`0 <= p <= 100\` nearest-rank estimate across all active routes combined (\`0\` if \`totalCount() === 0\`).

### Memory & Throughput Requirements
1. **Strict O(1) Memory per Route**: With up to 4 active routes, total array, typed-array, Map, and Set slots inside an instance MUST NEVER exceed \`65,536\` elements even after \`200,000+\` samples.
2. **Throughput**: Must ingest \`140,000\` samples interleaved with \`200\` percentile queries well within 1,500ms.`,
    bodySource: `
class EndpointLatencyAggregator {
  constructor() {
    this._routes = new Map();
    this._global = new __HdrVec();
  }
  _ensure(route) {
    let h = this._routes.get(route);
    if (!h) {
      h = new __HdrVec();
      this._routes.set(route, h);
    }
    return h;
  }
  recordRoute(route, latencyNs) {
    this._ensure(route).addOne(latencyNs);
    this._global.addOne(latencyNs);
  }
  recordRoutePeriodic(route, latencyNs, expectedIntervalNs) {
    this._ensure(route).addCorrected(latencyNs, expectedIntervalNs);
    this._global.addCorrected(latencyNs, expectedIntervalNs);
  }
  mergeFrom(other) {
    for (const [r, vec] of other._routes.entries()) {
      this._ensure(r).merge(vec);
    }
    this._global.merge(other._global);
  }
  removeRoute(route) {
    const h = this._routes.get(route);
    if (!h || h.n <= 0) {
      this._routes.delete(route);
      return false;
    }
    this._global.subtract(h);
    this._routes.delete(route);
    return true;
  }
  routeCount(route) {
    const h = this._routes.get(route);
    return h ? h.n : 0;
  }
  totalCount() {
    return this._global.n;
  }
  routePercentile(route, p) {
    const h = this._routes.get(route);
    return h ? h.percentile100(p) : 0;
  }
  globalPercentile(p) {
    return this._global.percentile100(p);
  }
}
`,
    probes: {
      quantiles: `function qProbe(Cls) {
        const agg = new Cls();
        if (agg.globalPercentile(99) !== 0 || agg.routePercentile('pay', 50) !== 0) throw new Error('empty');
        const raw = [];
        let s = 0x9e3779b9;
        for (let i = 0; i < 9900; i++) {
          s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
          const v = i < 5000 ? (1 + (s % 450)) : (20000 + (s % 800000));
          agg.recordRoute('pay', v);
          raw.push(v);
        }
        for (let i = 0; i < 99; i++) {
          const v = 80000000 + i * 500000;
          agg.recordRoute('pay', v);
          raw.push(v);
        }
        agg.recordRoute('pay', 3100000000);
        raw.push(3100000000);
        raw.sort((a, b) => a - b);
        for (const p of [50, 90, 99, 99.9, 99.99]) {
          const exact = raw[Math.max(1, Math.ceil((p / 100) * raw.length)) - 1];
          const gotR = __finite(agg.routePercentile('pay', p));
          const gotG = __finite(agg.globalPercentile(p));
          if (Math.abs(gotR - exact) > Math.max(1, 0.008 * exact)) throw new Error('route p=' + p);
          if (Math.abs(gotG - exact) > Math.max(1, 0.008 * exact)) throw new Error('global p=' + p);
        }
        return true;
      }`,
      coordOmission: `function coProbe(Cls) {
        const agg = new Cls();
        for (let i = 0; i < 4000; i++) agg.recordRoutePeriodic('auth', 25, 25);
        agg.recordRoutePeriodic('auth', 2500, 25); // 1 + 99 backfilled = 100 samples
        if (agg.routeCount('auth') !== 4100 || agg.totalCount() !== 4100) throw new Error('count');
        const p98 = __finite(agg.routePercentile('auth', 98)); // rank 4018 => 18th stalled = 450
        if (Math.abs(p98 - 450) > 60) throw new Error('co p98=' + p98);
        return true;
      }`,
      mergeSubtractMem: `function memProbe(Cls) {
        const a = new Cls();
        for (let i = 0; i < 199980; i++) a.recordRoute('fast', 120 + (i % 80));
        const b = new Cls();
        for (let i = 0; i < 20; i++) b.recordRoute('slow', 2800000000);
        b.mergeFrom(a);
        if (b.totalCount() !== 200000) throw new Error('merged count');
        if (__countSlots(b) > 65536) throw new Error('mem exceeded');
        if (__finite(b.globalPercentile(99.995)) < 2200000000) throw new Error('missing merged spike');
        if (b.removeRoute('slow') !== true || b.removeRoute('slow') !== false) throw new Error('removeRoute bool');
        if (b.totalCount() !== 199980 || __finite(b.globalPercentile(99.99)) > 500) throw new Error('spike not subtracted');
        return true;
      }`,
      speed: `function spdProbe(Cls) {
        const agg = new Cls();
        const routes = ['r0', 'r1', 'r2'];
        let acc = 0;
        for (let i = 1; i <= 140000; i++) {
          const v = ((i * 2654435761) >>> 0) % 3600000001;
          agg.recordRoute(routes[i % 3], v);
          if (i % 700 === 0) acc += __finite(agg.globalPercentile(99));
        }
        if (acc <= 0 || agg.totalCount() !== 140000) throw new Error('speed');
        return true;
      }`,
    },
  },
  {
    id: 'sliding-epoch-slo-ring',
    className: 'SlidingEpochLatencyRing',
    spec: `Implement an 8-epoch sliding-window latency percentile tracker class \`SlidingEpochLatencyRing\` over integer durations \`0 .. 3,600,000,000\` µs maintaining active epochs \`[currentEpoch - 7 .. currentEpoch]\` inclusive in fixed O(1) memory.

### Exported API & Exact Types
- \`constructor()\` — initializes \`currentEpoch = 0\` with 0 active samples.
- \`advanceEpoch(epoch: number): void\` — monotonically advances \`currentEpoch\` to integer \`epoch\` (no-op if \`epoch <= currentEpoch\`), evicting all samples from epochs \`< currentEpoch - 7\`.
- \`record(epoch: number, latencyUs: number, expectedCadenceUs: number): void\`
  - If \`epoch > currentEpoch\`, first advances \`currentEpoch\` to \`epoch\`; if \`epoch < currentEpoch - 7\`, ignores the expired sample.
  - Records integer \`0 <= latencyUs <= 3600000000\` in \`epoch\`, AND whenever \`expectedCadenceUs > 0 && latencyUs >= 2 * expectedCadenceUs\`, backfills \`m = latencyUs - expectedCadenceUs, latencyUs - 2 * expectedCadenceUs, ...\` while \`m >= expectedCadenceUs\` in \`epoch\` (at most \`4,096\` missed intervals per call).
- \`activeSamples(): number\` — exact total count of non-expired recorded + backfilled samples in \`[currentEpoch - 7 .. currentEpoch]\`.
- \`percentile(p: number): number\` — for \`0 <= p <= 100\`, returns \`0\` if \`activeSamples() === 0\`, else an estimate within \`<= max(1, 0.008 * exact)\` of nearest-rank \`ceil((p / 100) * activeSamples())\`.

### Memory & Throughput Requirements
1. **Strict O(1) Memory Bound**: Total array, typed-array, Map, and Set slots retained MUST NEVER exceed \`90,000\` elements even after \`200,000+\` samples land inside the 8-epoch window.
2. **Throughput**: Must process \`140,000\` sliding-epoch samples interleaved with \`200\` \`percentile\` queries within 1,500ms.`,
    bodySource: `
class SlidingEpochLatencyRing {
  constructor() {
    this._now = 0;
    this._slots = Array.from({ length: 8 }, () => new __HdrVec());
    this._epochs = new Float64Array(8).fill(-1);
    this._agg = new __HdrVec();
  }
  _evictSlot(s) {
    if (this._slots[s].n > 0) {
      this._agg.subtract(this._slots[s]);
      this._slots[s].clear();
    }
    this._epochs[s] = -1;
  }
  advanceEpoch(epoch) {
    if (epoch <= this._now) return;
    this._now = epoch;
    const minEp = epoch - 7;
    for (let s = 0; s < 8; s++) {
      if (this._epochs[s] >= 0 && this._epochs[s] < minEp) {
        this._evictSlot(s);
      }
    }
  }
  record(epoch, latencyUs, expectedCadenceUs) {
    if (epoch > this._now) this.advanceEpoch(epoch);
    if (epoch < this._now - 7) return;
    const s = ((epoch % 8) + 8) % 8;
    if (this._epochs[s] !== epoch) {
      this._evictSlot(s);
      this._epochs[s] = epoch;
    }
    this._slots[s].addCorrected(latencyUs, expectedCadenceUs);
    this._agg.addCorrected(latencyUs, expectedCadenceUs);
  }
  activeSamples() {
    return this._agg.n;
  }
  percentile(p) {
    return this._agg.percentile100(p);
  }
}
`,
    probes: {
      quantiles: `function qProbe(Cls) {
        const ring = new Cls();
        if (ring.percentile(95) !== 0 || ring.activeSamples() !== 0) throw new Error('empty');
        const raw = [];
        let s = 0x517cc1b7;
        for (let i = 0; i < 9900; i++) {
          s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
          const v = i < 4500 ? (2 + (s % 300)) : (15000 + (s % 600000));
          ring.record(i % 8, v, 0);
          raw.push(v);
        }
        for (let i = 0; i < 99; i++) {
          const v = 90000000 + i * 200000;
          ring.record(7, v, 0);
          raw.push(v);
        }
        ring.record(7, 2900000000, 0);
        raw.push(2900000000);
        raw.sort((a, b) => a - b);
        for (const p of [50, 90, 99, 99.9, 99.99]) {
          const exact = raw[Math.max(1, Math.ceil((p / 100) * raw.length)) - 1];
          const got = __finite(ring.percentile(p));
          if (Math.abs(got - exact) > Math.max(1, 0.008 * exact)) throw new Error('p=' + p);
        }
        return true;
      }`,
      coordOmission: `function coProbe(Cls) {
        const ring = new Cls();
        for (let i = 0; i < 2000; i++) ring.record(1, 50, 50);
        ring.record(2, 5000, 50); // 1 + 99 = 100 samples
        if (ring.activeSamples() !== 2100) throw new Error('co count');
        const p98 = __finite(ring.percentile(98)); // rank 2058 => 58th stalled = 2900
        if (Math.abs(p98 - 2900) > 250) throw new Error('co p98=' + p98);
        ring.advanceEpoch(10); // epochs 1 and 2 (< 3) evicted
        if (ring.activeSamples() !== 0 || __finite(ring.percentile(99)) !== 0) throw new Error('evict all');
        return true;
      }`,
      mergeSubtractMem: `function memProbe(Cls) {
        const ring = new Cls();
        for (let i = 0; i < 200; i++) ring.record(1, 3400000000, 0);
        for (let i = 0; i < 200000; i++) ring.record(2 + (i % 8), 80 + (i % 40), 0);
        // currentEpoch is 9; active window is [2..9], so epoch 1 spikes MUST be evicted!
        if (__countSlots(ring) > 90000) throw new Error('mem exceeded');
        if (ring.activeSamples() !== 200000) throw new Error('active count');
        if (__finite(ring.percentile(99.99)) > 500) throw new Error('stale spike survived');
        return true;
      }`,
      speed: `function spdProbe(Cls) {
        const ring = new Cls();
        let acc = 0;
        for (let i = 1; i <= 140000; i++) {
          const v = ((i * 2246822519) >>> 0) % 3600000001;
          ring.record(Math.floor(i / 3000), v, 0);
          if (i % 700 === 0) acc += __finite(ring.percentile(95));
        }
        if (acc <= 0) throw new Error('speed');
        return true;
      }`,
    },
  },
  {
    id: 'storage-iops-class-profiler',
    className: 'BlockIoLatencyProfiler',
    spec: `Implement a storage block-IO tail latency profiler class \`BlockIoLatencyProfiler\` tracking separate \`read\` and \`write\` distributions plus combined IO across \`0 .. 3,600,000,000\` ns with periodic schedule stall backfill, lossless merging, and subtraction.

### Exported API & Exact Types
- \`constructor()\`
- \`recordIo(isWrite: boolean, latencyNs: number, scheduleIntervalNs: number): void\` — records \`0 <= latencyNs <= 3600000000\` into the read (\`false\`) or write (\`true\`) class, AND whenever \`scheduleIntervalNs > 0 && latencyNs >= 2 * scheduleIntervalNs\`, backfills \`m = latencyNs - scheduleIntervalNs, latencyNs - 2 * scheduleIntervalNs, ...\` while \`m >= scheduleIntervalNs\` into that same IO class (at most \`4,096\` missed intervals per call).
- \`mergeProfiler(other: BlockIoLatencyProfiler): void\` — folds both read and write distributions from \`other\` into \`this\`.
- \`subtractProfiler(other: BlockIoLatencyProfiler): void\` — subtracts both read and write bucket distributions of \`other\` from \`this\` (clamping counts at \`0\`).
- \`ioCount(isWrite: boolean): number\` — sample count for read (\`false\`) or write (\`true\`).
- \`totalIoCount(): number\` — combined read + write sample count.
- \`classPercentile(isWrite: boolean, q: number): number\` — for quantile fraction \`0 <= q <= 1\`, returns \`0\` if \`ioCount(isWrite) === 0\`, else an estimate within \`<= max(1, 0.008 * exact)\` of nearest-rank \`ceil(q * ioCount(isWrite))\`.
- \`combinedPercentile(q: number): number\` — same \`0 <= q <= 1\` nearest-rank estimate across combined read + write samples (\`0\` if \`totalIoCount() === 0\`).

### Memory & Throughput Requirements
1. **Strict O(1) Memory Bound**: Total array, typed-array, Map, and Set slots inside an instance MUST NEVER exceed \`40,000\` elements even after \`200,000+\` samples.
2. **Throughput**: Must ingest \`150,000\` IO samples interleaved with \`200\` quantile queries within 1,500ms.`,
    bodySource: `
class BlockIoLatencyProfiler {
  constructor() {
    this._rd = new __HdrVec();
    this._wr = new __HdrVec();
    this._all = new __HdrVec();
  }
  recordIo(isWrite, latencyNs, scheduleIntervalNs) {
    if (isWrite) this._wr.addCorrected(latencyNs, scheduleIntervalNs);
    else this._rd.addCorrected(latencyNs, scheduleIntervalNs);
    this._all.addCorrected(latencyNs, scheduleIntervalNs);
  }
  mergeProfiler(other) {
    this._rd.merge(other._rd);
    this._wr.merge(other._wr);
    this._all.merge(other._all);
  }
  subtractProfiler(other) {
    this._rd.subtract(other._rd);
    this._wr.subtract(other._wr);
    // A deficit in one distribution cannot cancel another in the same bucket.
    this._all.clear();
    this._all.merge(this._rd);
    this._all.merge(this._wr);
  }
  ioCount(isWrite) {
    return isWrite ? this._wr.n : this._rd.n;
  }
  totalIoCount() {
    return this._all.n;
  }
  classPercentile(isWrite, q) {
    return isWrite ? this._wr.quantile01(q) : this._rd.quantile01(q);
  }
  combinedPercentile(q) {
    return this._all.quantile01(q);
  }
}
`,
    probes: {
      quantiles: `function qProbe(Cls) {
        const prof = new Cls();
        if (prof.combinedPercentile(0.99) !== 0 || prof.classPercentile(true, 0.5) !== 0) throw new Error('empty');
        const rd = [], wr = [], all = [];
        let s = 0x27d4eb2f;
        for (let i = 0; i < 5000; i++) {
          s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
          const v = 5 + (s % 400);
          prof.recordIo(false, v, 0);
          rd.push(v); all.push(v);
        }
        for (let i = 0; i < 4999; i++) {
          s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
          const v = 50000 + (s % 900000);
          prof.recordIo(true, v, 0);
          wr.push(v); all.push(v);
        }
        prof.recordIo(true, 2600000000, 0);
        wr.push(2600000000); all.push(2600000000);
        rd.sort((a, b) => a - b); wr.sort((a, b) => a - b); all.sort((a, b) => a - b);
        for (const q of [0.5, 0.9, 0.99, 0.999, 0.9999]) {
          const exAll = all[Math.max(1, Math.ceil(q * all.length)) - 1];
          const exWr = wr[Math.max(1, Math.ceil(q * wr.length)) - 1];
          if (Math.abs(__finite(prof.combinedPercentile(q)) - exAll) > Math.max(1, 0.008 * exAll)) throw new Error('all q=' + q);
          if (Math.abs(__finite(prof.classPercentile(true, q)) - exWr) > Math.max(1, 0.008 * exWr)) throw new Error('wr q=' + q);
        }
        return true;
      }`,
      coordOmission: `function coProbe(Cls) {
        const prof = new Cls();
        for (let i = 0; i < 3000; i++) prof.recordIo(true, 100, 100);
        prof.recordIo(true, 10000, 100); // 1 + 99 = 100
        if (prof.ioCount(true) !== 3100 || prof.totalIoCount() !== 3100) throw new Error('co count');
        const p98 = __finite(prof.classPercentile(true, 0.98)); // rank 3038 => 38th stalled = 3800
        if (Math.abs(p98 - 3800) > 320) throw new Error('co p98=' + p98);
        return true;
      }`,
      mergeSubtractMem: `function memProbe(Cls) {
        const base = new Cls();
        for (let i = 0; i < 199980; i++) base.recordIo(false, 40 + (i % 60), 0);
        const burst = new Cls();
        for (let i = 0; i < 20; i++) burst.recordIo(true, 3300000000, 0);
        base.mergeProfiler(burst);
        if (__countSlots(base) > 40000) throw new Error('mem exceeded');
        if (base.totalIoCount() !== 200000 || __finite(base.combinedPercentile(0.99995)) < 2800000000) throw new Error('merge');
        base.subtractProfiler(burst);
        if (base.totalIoCount() !== 199980 || base.ioCount(true) !== 0 || __finite(base.combinedPercentile(0.9999)) > 500) throw new Error('subtract');
        const reads = new Cls(), writes = new Cls();
        reads.recordIo(false, 4, 0);
        writes.recordIo(true, 4, 0);
        reads.subtractProfiler(writes);
        if (reads.ioCount(false) !== 1 || reads.ioCount(true) !== 0 || reads.totalIoCount() !== 1 ||
            Math.abs(__finite(reads.combinedPercentile(0.5)) - 4) > 1) throw new Error('cross-class subtraction');
        return true;
      }`,
      speed: `function spdProbe(Cls) {
        const prof = new Cls();
        let acc = 0;
        for (let i = 1; i <= 150000; i++) {
          const v = ((i * 2654435761) >>> 0) % 3600000001;
          prof.recordIo((i & 1) === 1, v, 0);
          if (i % 750 === 0) acc += __finite(prof.combinedPercentile(0.99));
        }
        if (acc <= 0 || prof.totalIoCount() !== 150000) throw new Error('speed');
        return true;
      }`,
    },
  },
  {
    id: 'canary-baseline-tail-comparator',
    className: 'CanaryLatencyComparator',
    spec: `Implement a fixed-memory canary deployment tail-regression comparator class \`CanaryLatencyComparator\` over integer latencies \`0 .. 3,600,000,000\` ns supporting shard fold/unfold, Coordinated Omission stall backfill, and canary-to-baseline tail ratio computation.

### Exported API & Exact Types
- \`constructor()\`
- \`recordBaseline(latencyNs: number, expectedIntervalNs: number): void\` — records \`0 <= latencyNs <= 3600000000\` into \`'baseline'\`, backfilling \`m = latencyNs - expectedIntervalNs, ...\` while \`m >= expectedIntervalNs\` whenever \`expectedIntervalNs > 0 && latencyNs >= 2 * expectedIntervalNs\` (at most \`4,096\` missed intervals per call).
- \`recordCanary(latencyNs: number, expectedIntervalNs: number): void\` — same for \`'canary'\`.
- \`addShard(role: 'baseline' | 'canary', other: CanaryLatencyComparator): void\` — folds \`other\`'s distribution for \`role\` into \`this\`'s \`role\` distribution.
- \`removeShard(role: 'baseline' | 'canary', other: CanaryLatencyComparator): void\` — subtracts \`other\`'s distribution for \`role\` from \`this\`'s \`role\` distribution (clamping bucket counts at \`0\`).
- \`sampleCount(role: 'baseline' | 'canary'): number\` — total active samples for \`role\`.
- \`percentile(role: 'baseline' | 'canary', p: number): number\` — for \`0 <= p <= 100\`, returns \`0\` if \`sampleCount(role) === 0\`, else an estimate within \`<= max(1, 0.008 * exact)\` of nearest-rank \`ceil((p / 100) * sampleCount(role))\`.
- \`tailRatio(p: number): number\` — returns \`0\` if \`percentile('baseline', p) === 0\`, else \`percentile('canary', p) / percentile('baseline', p)\`.

### Memory & Throughput Requirements
1. **Strict O(1) Memory Bound**: Total array, typed-array, Map, and Set slots retained MUST NEVER exceed \`40,000\` elements even after \`200,000+\` samples.
2. **Throughput**: Must process \`150,000\` samples interleaved with \`200\` \`tailRatio\` queries within 1,500ms.`,
    bodySource: `
class CanaryLatencyComparator {
  constructor() {
    this._base = new __HdrVec();
    this._can = new __HdrVec();
  }
  _pick(role) {
    return role === 'canary' ? this._can : this._base;
  }
  recordBaseline(latencyNs, expectedIntervalNs) {
    this._base.addCorrected(latencyNs, expectedIntervalNs);
  }
  recordCanary(latencyNs, expectedIntervalNs) {
    this._can.addCorrected(latencyNs, expectedIntervalNs);
  }
  addShard(role, other) {
    this._pick(role).merge(other._pick(role));
  }
  removeShard(role, other) {
    this._pick(role).subtract(other._pick(role));
  }
  sampleCount(role) {
    return this._pick(role).n;
  }
  percentile(role, p) {
    return this._pick(role).percentile100(p);
  }
  tailRatio(p) {
    const b = this._base.percentile100(p);
    if (b <= 0) return 0;
    return this._can.percentile100(p) / b;
  }
}
`,
    probes: {
      quantiles: `function qProbe(Cls) {
        const cmp = new Cls();
        if (cmp.tailRatio(99) !== 0) throw new Error('empty');
        const bRaw = [], cRaw = [];
        let s = 0x13579bdf;
        for (let i = 0; i < 9999; i++) {
          s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
          const bv = i < 5000 ? (10 + (s % 250)) : (30000 + (s % 400000));
          const cv = bv * 2;
          cmp.recordBaseline(bv, 0); bRaw.push(bv);
          cmp.recordCanary(cv, 0); cRaw.push(cv);
        }
        cmp.recordBaseline(1400000000, 0); bRaw.push(1400000000);
        cmp.recordCanary(2800000000, 0); cRaw.push(2800000000);
        bRaw.sort((a, b) => a - b); cRaw.sort((a, b) => a - b);
        for (const p of [50, 90, 99, 99.9, 99.99]) {
          const eb = bRaw[Math.max(1, Math.ceil((p / 100) * bRaw.length)) - 1];
          const ec = cRaw[Math.max(1, Math.ceil((p / 100) * cRaw.length)) - 1];
          if (Math.abs(__finite(cmp.percentile('baseline', p)) - eb) > Math.max(1, 0.008 * eb)) throw new Error('base p=' + p);
          if (Math.abs(__finite(cmp.percentile('canary', p)) - ec) > Math.max(1, 0.008 * ec)) throw new Error('can p=' + p);
          if (Math.abs(__finite(cmp.tailRatio(p)) - 2) > 0.025) throw new Error('ratio p=' + p);
        }
        return true;
      }`,
      coordOmission: `function coProbe(Cls) {
        const cmp = new Cls();
        for (let i = 0; i < 4000; i++) {
          cmp.recordBaseline(20, 20);
          cmp.recordCanary(20, 20);
        }
        cmp.recordCanary(4000, 20); // 1 + 199 = 200 stalled samples on canary!
        if (cmp.sampleCount('canary') !== 4200 || cmp.sampleCount('baseline') !== 4000) throw new Error('co count');
        if (__finite(cmp.tailRatio(98)) < 40) throw new Error('expected huge canary stall ratio');
        return true;
      }`,
      mergeSubtractMem: `function memProbe(Cls) {
        const main = new Cls();
        for (let i = 0; i < 199980; i++) main.recordCanary(100 + (i % 50), 0);
        const badPod = new Cls();
        for (let i = 0; i < 20; i++) badPod.recordCanary(3000000000, 0);
        main.addShard('canary', badPod);
        if (__countSlots(main) > 40000) throw new Error('mem exceeded');
        if (main.sampleCount('canary') !== 200000 || __finite(main.percentile('canary', 99.995)) < 2500000000) throw new Error('addShard');
        main.removeShard('canary', badPod);
        if (main.sampleCount('canary') !== 199980 || __finite(main.percentile('canary', 99.99)) > 500) throw new Error('removeShard');
        return true;
      }`,
      speed: `function spdProbe(Cls) {
        const cmp = new Cls();
        let acc = 0;
        for (let i = 1; i <= 150000; i++) {
          const v = 1 + (((i * 2654435761) >>> 0) % 3600000000);
          if (i & 1) cmp.recordBaseline(v, 0);
          else cmp.recordCanary(v, 0);
          if (i % 750 === 0) acc += __finite(cmp.tailRatio(95));
        }
        if (acc <= 0) throw new Error('speed');
        return true;
      }`,
    },
  },
  {
    id: 'kafka-partition-dwell-rollup',
    className: 'PartitionDwellHistogram',
    spec: `Implement a streaming consumer-group partition dwell histogram class \`PartitionDwellHistogram\` over integer dwell durations \`0 .. 3,600,000,000\` ns supporting partition rebalance eviction, partition transfer merging, and poll-stall Coordinated Omission backfill.

### Exported API & Exact Types
- \`constructor()\`
- \`recordDwell(partitionId: number, dwellNs: number, pollIntervalNs: number): void\` — records \`0 <= dwellNs <= 3600000000\` for integer \`partitionId\`, AND whenever \`pollIntervalNs > 0 && dwellNs >= 2 * pollIntervalNs\`, backfills \`m = dwellNs - pollIntervalNs, dwellNs - 2 * pollIntervalNs, ...\` while \`m >= pollIntervalNs\` into \`partitionId\` and the group total (at most \`4,096\` missed intervals per call).
- \`evictPartition(partitionId: number): boolean\` — removes \`partitionId\` on consumer rebalance and subtracts its counts from the group rollup, returning \`true\` if \`partitionId\` had >= 1 sample (else \`false\`).
- \`mergePartitionFrom(partitionId: number, other: PartitionDwellHistogram): void\` — folds \`partitionId\`'s distribution from \`other\` into \`this\`'s \`partitionId\` and group rollup (no-op if \`other\` has no samples for \`partitionId\`).
- \`partitionCount(partitionId: number): number\` — sample count for \`partitionId\` (\`0\` if absent).
- \`groupCount(): number\` — total active samples across all assigned partitions.
- \`partitionPercentile(partitionId: number, p: number): number\` — for \`0 <= p <= 100\`, returns \`0\` if \`partitionCount(partitionId) === 0\`, else an estimate within \`<= max(1, 0.008 * exact)\` of nearest-rank \`ceil((p / 100) * partitionCount(partitionId))\`.
- \`groupPercentile(p: number): number\` — same \`0 <= p <= 100\` nearest-rank estimate across the consumer group (\`0\` if \`groupCount() === 0\`).

### Memory & Throughput Requirements
1. **Strict O(1) Memory per Partition**: With up to 4 assigned partitions, total array, typed-array, Map, and Set slots retained MUST NEVER exceed \`65,536\` elements even after \`200,000+\` samples.
2. **Throughput**: Must process \`140,000\` samples interleaved with \`200\` \`groupPercentile\` calls within 1,500ms.`,
    bodySource: `
class PartitionDwellHistogram {
  constructor() {
    this._parts = new Map();
    this._grp = new __HdrVec();
  }
  _ensure(pid) {
    let h = this._parts.get(pid);
    if (!h) {
      h = new __HdrVec();
      this._parts.set(pid, h);
    }
    return h;
  }
  recordDwell(partitionId, dwellNs, pollIntervalNs) {
    this._ensure(partitionId).addCorrected(dwellNs, pollIntervalNs);
    this._grp.addCorrected(dwellNs, pollIntervalNs);
  }
  evictPartition(partitionId) {
    const h = this._parts.get(partitionId);
    if (!h || h.n <= 0) {
      this._parts.delete(partitionId);
      return false;
    }
    this._grp.subtract(h);
    this._parts.delete(partitionId);
    return true;
  }
  mergePartitionFrom(partitionId, other) {
    const oh = other._parts.get(partitionId);
    if (!oh || oh.n <= 0) return;
    this._ensure(partitionId).merge(oh);
    this._grp.merge(oh);
  }
  partitionCount(partitionId) {
    const h = this._parts.get(partitionId);
    return h ? h.n : 0;
  }
  groupCount() {
    return this._grp.n;
  }
  partitionPercentile(partitionId, p) {
    const h = this._parts.get(partitionId);
    return h ? h.percentile100(p) : 0;
  }
  groupPercentile(p) {
    return this._grp.percentile100(p);
  }
}
`,
    probes: {
      quantiles: `function qProbe(Cls) {
        const h = new Cls();
        if (h.groupPercentile(99) !== 0) throw new Error('empty');
        const raw = [];
        let s = 0x85ebca6b;
        for (let i = 0; i < 9998; i++) {
          s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
          const v = i < 5000 ? (1 + (s % 350)) : (40000 + (s % 700000));
          h.recordDwell(i & 1, v, 0);
          raw.push(v);
        }
        h.recordDwell(0, 2450000000, 0); raw.push(2450000000);
        h.recordDwell(1, 3550000000, 0); raw.push(3550000000);
        raw.sort((a, b) => a - b);
        for (const p of [50, 90, 99, 99.9, 99.99]) {
          const ex = raw[Math.max(1, Math.ceil((p / 100) * raw.length)) - 1];
          const got = __finite(h.groupPercentile(p));
          if (Math.abs(got - ex) > Math.max(1, 0.008 * ex)) throw new Error('p=' + p);
        }
        return true;
      }`,
      coordOmission: `function coProbe(Cls) {
        const h = new Cls();
        for (let i = 0; i < 5000; i++) h.recordDwell(3, 10, 10);
        h.recordDwell(3, 3000, 10); // 1 + 299 = 300
        if (h.partitionCount(3) !== 5300 || h.groupCount() !== 5300) throw new Error('co count');
        const p97 = __finite(h.partitionPercentile(3, 97)); // rank 5141 => 141st stalled = 1410
        if (Math.abs(p97 - 1410) > 120) throw new Error('co p97=' + p97);
        return true;
      }`,
      mergeSubtractMem: `function memProbe(Cls) {
        const c1 = new Cls();
        for (let i = 0; i < 199980; i++) c1.recordDwell(0, 70 + (i % 50), 0);
        const c2 = new Cls();
        for (let i = 0; i < 20; i++) c2.recordDwell(7, 2950000000, 0);
        c1.mergePartitionFrom(7, c2);
        if (__countSlots(c1) > 65536) throw new Error('mem exceeded');
        if (c1.groupCount() !== 200000 || __finite(c1.groupPercentile(99.995)) < 2500000000) throw new Error('mergePartitionFrom');
        if (c1.evictPartition(7) !== true || c1.evictPartition(7) !== false) throw new Error('evict bool');
        if (c1.groupCount() !== 199980 || __finite(c1.groupPercentile(99.99)) > 500) throw new Error('evict subtract');
        return true;
      }`,
      speed: `function spdProbe(Cls) {
        const h = new Cls();
        let acc = 0;
        for (let i = 1; i <= 140000; i++) {
          const v = ((i * 2654435761) >>> 0) % 3600000001;
          h.recordDwell(i & 3, v, 0);
          if (i % 700 === 0) acc += __finite(h.groupPercentile(99));
        }
        if (acc <= 0 || h.groupCount() !== 140000) throw new Error('speed');
        return true;
      }`,
    },
  },
];

export const TASKS_PART1 = RAW_PART1.map(buildHdrTaskVariants);
