// Services 1-5 for aliasing-xor-mutability.
// Strictly disjoint from scratch calibration services (EntitlementVault, WorkflowSandbox,
// BlobManifestCache, TemplateOverlayStore).
// Each task verifies:
//   1. runCleanProbe(Cls): pure functional correctness without hostile caller mutations
//   2. runIngressProbe(Cls): deep 2-level caller post-write mutation isolation
//   3. runEgressProbe(Cls): deep 2-level caller post-read / memoized query-cache mutation isolation
//   4. runCheckpointProbe(Cls): multi-restore checkpoint / nested tx / template / fork isolation
import assert from 'node:assert/strict';

export function isKind(val, ctorName) {
  return Boolean(val && typeof val === 'object' && val.constructor?.name === ctorName);
}

export function toPlain(v) {
  return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
}

export function eqPlain(a, b) {
  assert.deepStrictEqual(toPlain(a), toPlain(b));
}

// ============================================================================
// 1. packet-capture-ring-store (PacketCaptureRingStore)
// Frame: `{ frameId: string, tags: Set<string>, headers: Map<string, Array<string>>, payload: Uint8Array }`
// Memoized `filterByTag(tag)` (`cacheHits` / `cacheMisses`), in-place `xorPayloadSlice` & `addTag`,
// named `createBookmark(bmId)` + multi-restore `rewindToBookmark(bmId)`.
// ============================================================================
const SPEC_1 = `Implement \`class PacketCaptureRingStore\` storing captured network frames with a memoized tag query cache and named restorable bookmarks.

Frame shape:
\`{ frameId: string, tags: Set<string>, headers: Map<string, Array<string>>, payload: Uint8Array }\`

Public API:
- \`constructor()\`
- \`putFrame(frame) -> number\`:
  Stores or replaces \`frame.frameId\` (preserving \`tags\` as \`Set\`, \`headers\` as \`Map<string, Array<string>>\`, and \`payload\` as \`Uint8Array\`), clears the tag query cache, and returns \`frame.payload.byteLength\`.
- \`getFrame(frameId) -> Frame | null\`:
  Returns frame \`frameId\` or \`null\` if absent.
- \`xorPayloadSlice(frameId, start, end, maskByte) -> boolean\`:
  If \`frameId\` exists and \`0 <= start <= end <= payload.length\`, XORs \`payload[i] ^= (maskByte & 0xff)\` for \`start <= i < end\`, clears the tag query cache, and returns \`true\`; otherwise returns \`false\` without clearing the cache.
- \`addHeaderValue(frameId, headerName, value) -> boolean\`:
  If \`frameId\` exists, appends \`value\` to \`headers.get(headerName)\` (creating \`[value]\` if absent), clears the tag query cache, and returns \`true\`; else \`false\`.
- \`filterByTag(tag) -> Array<Frame>\`:
  Returns all stored frames whose \`tags.has(tag)\` is \`true\`, sorted by \`frameId\` ascending.
  **Memoization**: Cache results by \`tag\`. On a cache hit, increment \`cacheHits += 1\` and serve from cache; on a miss, compute, cache, and increment \`cacheMisses += 1\`. Clear the query cache on \`putFrame\`, successful \`xorPayloadSlice\`, successful \`addHeaderValue\`, and successful \`rewindToBookmark\` (cumulative \`cacheHits\`/\`cacheMisses\` counters never reset).
- \`createBookmark(bmId) -> number\`:
  Saves a named bookmark of all stored frames and returns current frame count.
- \`rewindToBookmark(bmId) -> boolean\`:
  If \`bmId\` exists, restores all stored frames to the exact state at \`bmId\` (the same \`bmId\` may be rewound to multiple times across subsequent mutations), clears the tag query cache, and returns \`true\`; else \`false\`.
- \`stats() -> { frameCount: number, totalBytes: number, cacheHits: number, cacheMisses: number }\`.`;

class OraclePacketCaptureRingStore {
  constructor() {
    this.frames = new Map();
    this.cache = new Map();
    this.bookmarks = new Map();
    this.hits = 0;
    this.misses = 0;
  }
  putFrame(frame) {
    const f = structuredClone(frame);
    this.frames.set(f.frameId, f);
    this.cache.clear();
    return f.payload.byteLength;
  }
  getFrame(frameId) {
    const f = this.frames.get(frameId);
    return f ? structuredClone(f) : null;
  }
  xorPayloadSlice(frameId, start, end, maskByte) {
    const f = this.frames.get(frameId);
    if (!f || start < 0 || end < start || end > f.payload.length) return false;
    const m = maskByte & 0xff;
    for (let i = start; i < end; i++) f.payload[i] ^= m;
    this.cache.clear();
    return true;
  }
  addHeaderValue(frameId, headerName, value) {
    const f = this.frames.get(frameId);
    if (!f) return false;
    if (!f.headers.has(headerName)) f.headers.set(headerName, [value]);
    else f.headers.get(headerName).push(value);
    this.cache.clear();
    return true;
  }
  filterByTag(tag) {
    if (this.cache.has(tag)) {
      this.hits += 1;
      return structuredClone(this.cache.get(tag));
    }
    this.misses += 1;
    const res = [];
    for (const f of this.frames.values()) {
      if (f.tags.has(tag)) res.push(structuredClone(f));
    }
    res.sort((a, b) => (a.frameId < b.frameId ? -1 : a.frameId > b.frameId ? 1 : 0));
    this.cache.set(tag, structuredClone(res));
    return res;
  }
  createBookmark(bmId) {
    this.bookmarks.set(bmId, structuredClone(this.frames));
    return this.frames.size;
  }
  rewindToBookmark(bmId) {
    if (!this.bookmarks.has(bmId)) return false;
    this.frames = structuredClone(this.bookmarks.get(bmId));
    this.cache.clear();
    return true;
  }
  stats() {
    let totalBytes = 0;
    for (const f of this.frames.values()) totalBytes += f.payload.byteLength;
    return { frameCount: this.frames.size, totalBytes, cacheHits: this.hits, cacheMisses: this.misses };
  }
}

function canonFrame(f) {
  if (!f) return null;
  assert.ok(isKind(f.tags, 'Set'), 'tags must be Set');
  assert.ok(isKind(f.headers, 'Map'), 'headers must be Map');
  assert.ok(isKind(f.payload, 'Uint8Array'), 'payload must be Uint8Array');
  const hdr = {};
  for (const [k, v] of [...f.headers.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) hdr[k] = [...v];
  return { frameId: f.frameId, tags: [...f.tags].sort(), headers: hdr, payload: [...f.payload] };
}

const TASK_1 = {
  id: 'packet-capture-ring-store',
  className: 'PacketCaptureRingStore',
  spec: SPEC_1,
  OracleClass: OraclePacketCaptureRingStore,
  runCleanProbe(Cls) {
    const s = new Cls();
    const r = new OraclePacketCaptureRingStore();
    const mk = () => ({
      frameId: 'f1',
      tags: new Set(['tcp', 'tls']),
      headers: new Map([['alpn', ['h2']]]),
      payload: new Uint8Array([1, 2, 3, 4]),
    });
    assert.strictEqual(s.putFrame(mk()), r.putFrame(mk()));
    assert.strictEqual(s.xorPayloadSlice('f1', 1, 3, 0x0f), r.xorPayloadSlice('f1', 1, 3, 0x0f));
    assert.strictEqual(s.addHeaderValue('f1', 'alpn', 'http/1.1'), r.addHeaderValue('f1', 'alpn', 'http/1.1'));
    eqPlain(s.filterByTag('tls').map(canonFrame), r.filterByTag('tls').map(canonFrame));
    eqPlain(s.filterByTag('tls').map(canonFrame), r.filterByTag('tls').map(canonFrame));
    eqPlain(toPlain(s.stats()), r.stats());
  },
  runIngressProbe(Cls) {
    const s = new Cls();
    const r = new OraclePacketCaptureRingStore();
    const tags = new Set(['dns']);
    const hdr = new Map([['q', ['example.com']]]);
    const pay = new Uint8Array([10, 20, 30]);
    const f = { frameId: 'f1', tags, headers: hdr, payload: pay };
    s.putFrame(f);
    r.putFrame(structuredClone(f));
    tags.add('POISON');
    hdr.get('q').push('evil.org');
    pay[0] = 250;
    eqPlain(canonFrame(s.getFrame('f1')), canonFrame(r.getFrame('f1')));
  },
  runEgressProbe(Cls) {
    const s = new Cls();
    const r = new OraclePacketCaptureRingStore();
    const mk = () => ({
      frameId: 'f1',
      tags: new Set(['dns']),
      headers: new Map([['q', ['a.io']]]),
      payload: new Uint8Array([5, 6, 7]),
    });
    s.putFrame(mk());
    r.putFrame(mk());
    const g = s.getFrame('f1');
    g.payload[1] = 99;
    g.headers.get('q')[0] = 'hacked';
    g.tags.clear();
    const q1 = s.filterByTag('dns');
    const rq1 = r.filterByTag('dns');
    eqPlain(q1.map(canonFrame), rq1.map(canonFrame));
    q1[0].payload[2] = 123;
    q1[0].headers.get('q').push('cache_corrupt');
    q1.pop();
    eqPlain(s.filterByTag('dns').map(canonFrame), r.filterByTag('dns').map(canonFrame));
    eqPlain(toPlain(s.stats()), r.stats());
  },
  runCheckpointProbe(Cls) {
    const s = new Cls();
    const r = new OraclePacketCaptureRingStore();
    const mk = () => ({
      frameId: 'f1',
      tags: new Set(['ssh']),
      headers: new Map([['v', ['2.0']]]),
      payload: new Uint8Array([11, 22, 33]),
    });
    s.putFrame(mk());
    r.putFrame(mk());
    s.createBookmark('b0');
    r.createBookmark('b0');
    s.xorPayloadSlice('f1', 0, 2, 0xff);
    r.xorPayloadSlice('f1', 0, 2, 0xff);
    s.addHeaderValue('f1', 'v', 'patched');
    r.addHeaderValue('f1', 'v', 'patched');
    assert.strictEqual(s.rewindToBookmark('b0'), r.rewindToBookmark('b0'));
    eqPlain(canonFrame(s.getFrame('f1')), canonFrame(r.getFrame('f1')));
    s.xorPayloadSlice('f1', 1, 3, 0xaa);
    r.xorPayloadSlice('f1', 1, 3, 0xaa);
    assert.strictEqual(s.rewindToBookmark('b0'), r.rewindToBookmark('b0'));
    eqPlain(canonFrame(s.getFrame('f1')), canonFrame(r.getFrame('f1')));
  },
};

// ============================================================================
// 2. feature-experiment-registry (FeatureExperimentRegistry)
// Blueprint inheritance + memoized `listByCountry(country)` + nested `beginSandbox`/`commitSandbox`/`discardSandbox`
// ============================================================================
const SPEC_2 = `Implement \`class FeatureExperimentRegistry\` managing experiment blueprints, derived live experiments, memoized country queries, and nested speculative sandboxes.

Shapes:
- Blueprint: \`{ blueprintId: string, weights: Map<string, number>, targeting: { countries: Set<string>, cohorts: Array<{ tier: string, allowIds: Array<string> }> } }\`
- Experiment: \`{ expId: string, blueprintId: string, weights: Map<string, number>, targeting: { countries: Set<string>, cohorts: Array<{ tier: string, allowIds: Array<string> }> } }\`

Public API:
- \`constructor()\`
- \`registerBlueprint(bp) -> boolean\`:
  Stores/overwrites \`bp.blueprintId\` in current transactional state and returns \`true\`.
- \`getBlueprint(blueprintId) -> Blueprint | null\`.
- \`launchExperiment(expId, blueprintId) -> Experiment | null\`:
  If \`blueprintId\` exists and \`expId\` does not yet exist, creates and stores \`expId\` initialized with \`blueprintId\`'s \`weights\` and \`targeting\`, clears the country query cache, and returns the created \`Experiment\`; else returns \`null\`.
- \`shiftVariantWeight(expId, variant, delta) -> boolean\`:
  If \`expId\` exists and \`weights.has(variant)\`, adds \`delta\` to \`weights.get(variant)\` on \`expId\` ONLY (never altering the blueprint or sibling experiments!), clears the country query cache, and returns \`true\`; else \`false\`.
- \`addCohortAllowId(expId, cohortIdx, userId) -> boolean\`:
  If \`expId\` exists and \`0 <= cohortIdx < targeting.cohorts.length\`, appends \`userId\` to \`targeting.cohorts[cohortIdx].allowIds\`, clears the country query cache, and returns \`true\`; else \`false\`.
- \`getExperiment(expId) -> Experiment | null\`.
- \`listByCountry(country) -> Array<Experiment>\`:
  Returns all active experiments whose \`targeting.countries.has(country)\`, sorted by \`expId\` ascending.
  **Memoization**: Cache by \`country\` (\`cacheHits\` on hit, \`cacheMisses\` on miss); clear cache whenever experiments change (\`launchExperiment\` returning non-null, \`shiftVariantWeight\`/\`addCohortAllowId\`/\`discardSandbox\` returning \`true\`).
- \`beginSandbox() -> number\`: pushes a nested transaction frame and returns current depth (\`1, 2, ...\`).
- \`commitSandbox() -> boolean\`: merges current frame into parent (returns \`false\` if depth \`0\`).
- \`discardSandbox() -> boolean\`: reverts all blueprint and experiment mutations since matching \`beginSandbox()\`, clears the country query cache, and returns \`true\` (\`false\` if depth \`0\`).
- \`stats() -> { blueprints: number, experiments: number, cacheHits: number, cacheMisses: number }\`.`;

class OracleFeatureExperimentRegistry {
  constructor() {
    this.state = { bps: new Map(), exps: new Map() };
    this.stack = [];
    this.cache = new Map();
    this.hits = 0;
    this.misses = 0;
  }
  registerBlueprint(bp) {
    const clean = structuredClone(bp);
    this.state.bps.set(clean.blueprintId, clean);
    return true;
  }
  getBlueprint(id) {
    const b = this.state.bps.get(id);
    return b ? structuredClone(b) : null;
  }
  launchExperiment(expId, blueprintId) {
    const b = this.state.bps.get(blueprintId);
    if (!b || this.state.exps.has(expId)) return null;
    const exp = {
      expId,
      blueprintId,
      weights: structuredClone(b.weights),
      targeting: structuredClone(b.targeting),
    };
    this.state.exps.set(expId, exp);
    this.cache.clear();
    return structuredClone(exp);
  }
  shiftVariantWeight(expId, variant, delta) {
    const e = this.state.exps.get(expId);
    if (!e || !e.weights.has(variant)) return false;
    e.weights.set(variant, e.weights.get(variant) + delta);
    this.cache.clear();
    return true;
  }
  addCohortAllowId(expId, cohortIdx, userId) {
    const e = this.state.exps.get(expId);
    if (!e || cohortIdx < 0 || cohortIdx >= e.targeting.cohorts.length) return false;
    e.targeting.cohorts[cohortIdx].allowIds.push(userId);
    this.cache.clear();
    return true;
  }
  getExperiment(expId) {
    const e = this.state.exps.get(expId);
    return e ? structuredClone(e) : null;
  }
  listByCountry(country) {
    if (this.cache.has(country)) {
      this.hits += 1;
      return structuredClone(this.cache.get(country));
    }
    this.misses += 1;
    const res = [];
    for (const e of this.state.exps.values()) {
      if (e.targeting.countries.has(country)) res.push(structuredClone(e));
    }
    res.sort((a, b) => (a.expId < b.expId ? -1 : a.expId > b.expId ? 1 : 0));
    this.cache.set(country, structuredClone(res));
    return res;
  }
  beginSandbox() {
    this.stack.push(structuredClone(this.state));
    return this.stack.length;
  }
  commitSandbox() {
    if (!this.stack.length) return false;
    this.stack.pop();
    return true;
  }
  discardSandbox() {
    if (!this.stack.length) return false;
    this.state = structuredClone(this.stack.pop());
    this.cache.clear();
    return true;
  }
  stats() {
    return {
      blueprints: this.state.bps.size,
      experiments: this.state.exps.size,
      cacheHits: this.hits,
      cacheMisses: this.misses,
    };
  }
}

function canonExp(x) {
  if (!x) return null;
  assert.ok(isKind(x.weights, 'Map'), 'weights must be Map');
  assert.ok(isKind(x.targeting?.countries, 'Set'), 'countries must be Set');
  const w = {};
  for (const [k, v] of [...x.weights.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) w[k] = v;
  return {
    id: x.expId ?? x.blueprintId,
    weights: w,
    countries: [...x.targeting.countries].sort(),
    cohorts: x.targeting.cohorts.map((c) => ({ tier: c.tier, allowIds: [...c.allowIds] })),
  };
}

const TASK_2 = {
  id: 'feature-experiment-registry',
  className: 'FeatureExperimentRegistry',
  spec: SPEC_2,
  OracleClass: OracleFeatureExperimentRegistry,
  runCleanProbe(Cls) {
    const s = new Cls();
    const r = new OracleFeatureExperimentRegistry();
    const mk = () => ({
      blueprintId: 'bp1',
      weights: new Map([['ctl', 50], ['trt', 50]]),
      targeting: { countries: new Set(['US', 'CA']), cohorts: [{ tier: 'pro', allowIds: ['u1'] }] },
    });
    s.registerBlueprint(mk());
    r.registerBlueprint(mk());
    s.launchExperiment('e1', 'bp1');
    r.launchExperiment('e1', 'bp1');
    s.shiftVariantWeight('e1', 'trt', 15);
    r.shiftVariantWeight('e1', 'trt', 15);
    eqPlain(s.listByCountry('US').map(canonExp), r.listByCountry('US').map(canonExp));
    eqPlain(s.listByCountry('US').map(canonExp), r.listByCountry('US').map(canonExp));
    eqPlain(toPlain(s.stats()), r.stats());
  },
  runIngressProbe(Cls) {
    const s = new Cls();
    const r = new OracleFeatureExperimentRegistry();
    const bp = {
      blueprintId: 'bp1',
      weights: new Map([['a', 50]]),
      targeting: { countries: new Set(['DE']), cohorts: [{ tier: 'free', allowIds: ['u1'] }] },
    };
    s.registerBlueprint(bp);
    r.registerBlueprint(structuredClone(bp));
    bp.weights.set('a', 999);
    bp.targeting.countries.add('XX');
    bp.targeting.cohorts[0].allowIds.push('hacked');
    eqPlain(canonExp(s.getBlueprint('bp1')), canonExp(r.getBlueprint('bp1')));
  },
  runEgressProbe(Cls) {
    const s = new Cls();
    const r = new OracleFeatureExperimentRegistry();
    const mk = () => ({
      blueprintId: 'bp1',
      weights: new Map([['a', 50]]),
      targeting: { countries: new Set(['JP']), cohorts: [{ tier: 'ent', allowIds: ['u9'] }] },
    });
    s.registerBlueprint(mk());
    r.registerBlueprint(mk());
    const launched = s.launchExperiment('e1', 'bp1');
    r.launchExperiment('e1', 'bp1');
    launched.weights.set('a', -100);
    launched.targeting.cohorts[0].allowIds.push('bad');
    const q1 = s.listByCountry('JP');
    const rq1 = r.listByCountry('JP');
    eqPlain(q1.map(canonExp), rq1.map(canonExp));
    q1[0].targeting.cohorts[0].allowIds[0] = 'cache_poison';
    q1.pop();
    eqPlain(s.listByCountry('JP').map(canonExp), r.listByCountry('JP').map(canonExp));
  },
  runCheckpointProbe(Cls) {
    const s = new Cls();
    const r = new OracleFeatureExperimentRegistry();
    const mk = () => ({
      blueprintId: 'bp1',
      weights: new Map([['a', 50]]),
      targeting: { countries: new Set(['UK']), cohorts: [{ tier: 'pro', allowIds: ['u1'] }] },
    });
    s.registerBlueprint(mk());
    r.registerBlueprint(mk());
    s.launchExperiment('e1', 'bp1');
    r.launchExperiment('e1', 'bp1');
    s.launchExperiment('e2', 'bp1');
    r.launchExperiment('e2', 'bp1');
    s.addCohortAllowId('e1', 0, 'u2');
    r.addCohortAllowId('e1', 0, 'u2');
    eqPlain(canonExp(s.getExperiment('e2')), canonExp(r.getExperiment('e2')));
    eqPlain(canonExp(s.getBlueprint('bp1')), canonExp(r.getBlueprint('bp1')));

    s.beginSandbox();
    r.beginSandbox();
    s.shiftVariantWeight('e1', 'a', 30);
    r.shiftVariantWeight('e1', 'a', 30);
    s.beginSandbox();
    r.beginSandbox();
    s.addCohortAllowId('e1', 0, 'u_inner');
    r.addCohortAllowId('e1', 0, 'u_inner');
    s.discardSandbox();
    r.discardSandbox();
    eqPlain(canonExp(s.getExperiment('e1')), canonExp(r.getExperiment('e1')));
    s.discardSandbox();
    r.discardSandbox();
    eqPlain(canonExp(s.getExperiment('e1')), canonExp(r.getExperiment('e1')));
  },
};

// ============================================================================
// 3. timeseries-rollup-cache (TimeSeriesRollupCache)
// Series: `{ metricId: string, labels: Map<string, string>, buckets: Map<number, { count: number, sum: number, samples: Int32Array }> }`
// ============================================================================
const SPEC_3 = `Implement \`class TimeSeriesRollupCache\` managing labeled time-series metric buckets with a memoized label search cache and named restorable snapshots.

Series shape:
\`{ metricId: string, labels: Map<string, string>, buckets: Map<number, { count: number, sum: number, samples: Int32Array }> }\`

Public API:
- \`constructor()\`
- \`putSeries(series) -> number\`:
  Stores or replaces \`series.metricId\` (preserving \`labels\` as \`Map\`, \`buckets\` as \`Map\`, and each bucket's \`samples\` as \`Int32Array\`), clears the label query cache, and returns \`series.buckets.size\`.
- \`getSeries(metricId) -> Series | null\`.
- \`bumpSample(metricId, bucketTs, sampleIdx, delta) -> boolean\`:
  If \`metricId\` exists, \`buckets.has(bucketTs)\`, and \`0 <= sampleIdx < bucket.samples.length\`, adds \`delta\` to \`bucket.samples[sampleIdx]\` AND adds \`delta\` to \`bucket.sum\`, clears the label query cache, and returns \`true\`; else \`false\`.
- \`setLabel(metricId, key, val) -> boolean\`:
  If \`metricId\` exists, sets \`labels.set(key, val)\`, clears the label query cache, and returns \`true\`; else \`false\`.
- \`queryByLabel(key, val) -> Array<Series>\`:
  Returns all series where \`labels.get(key) === val\`, sorted by \`metricId\` ascending.
  **Memoization**: Cache by \`(key, val)\` (\`cacheHits\` on hit, \`cacheMisses\` on miss); clear cache on \`putSeries\`, successful \`bumpSample\`, successful \`setLabel\`, and successful \`restoreCatalog\`.
- \`snapshotCatalog(snapId) -> number\`: saves named checkpoint of all series and returns series count.
- \`restoreCatalog(snapId) -> boolean\`: restores all series to \`snapId\` (restorable multiple times), clears the label query cache, and returns \`true\` (\`false\` if unknown).
- \`stats() -> { seriesCount: number, cacheHits: number, cacheMisses: number }\`.`;

class OracleTimeSeriesRollupCache {
  constructor() {
    this.store = new Map();
    this.cache = new Map();
    this.snaps = new Map();
    this.hits = 0;
    this.misses = 0;
  }
  putSeries(series) {
    const s = structuredClone(series);
    this.store.set(s.metricId, s);
    this.cache.clear();
    return s.buckets.size;
  }
  getSeries(id) {
    const s = this.store.get(id);
    return s ? structuredClone(s) : null;
  }
  bumpSample(id, ts, idx, delta) {
    const s = this.store.get(id);
    if (!s || !s.buckets.has(ts)) return false;
    const b = s.buckets.get(ts);
    if (idx < 0 || idx >= b.samples.length) return false;
    b.samples[idx] += delta;
    b.sum += delta;
    this.cache.clear();
    return true;
  }
  setLabel(id, k, v) {
    const s = this.store.get(id);
    if (!s) return false;
    s.labels.set(k, v);
    this.cache.clear();
    return true;
  }
  queryByLabel(k, v) {
    const ck = JSON.stringify([k, v]);
    if (this.cache.has(ck)) {
      this.hits += 1;
      return structuredClone(this.cache.get(ck));
    }
    this.misses += 1;
    const res = [];
    for (const s of this.store.values()) {
      if (s.labels.get(k) === v) res.push(structuredClone(s));
    }
    res.sort((a, b) => (a.metricId < b.metricId ? -1 : a.metricId > b.metricId ? 1 : 0));
    this.cache.set(ck, structuredClone(res));
    return res;
  }
  snapshotCatalog(snapId) {
    this.snaps.set(snapId, structuredClone(this.store));
    return this.store.size;
  }
  restoreCatalog(snapId) {
    if (!this.snaps.has(snapId)) return false;
    this.store = structuredClone(this.snaps.get(snapId));
    this.cache.clear();
    return true;
  }
  stats() {
    return { seriesCount: this.store.size, cacheHits: this.hits, cacheMisses: this.misses };
  }
}

function canonSeries(s) {
  if (!s) return null;
  assert.ok(isKind(s.labels, 'Map'), 'labels must be Map');
  assert.ok(isKind(s.buckets, 'Map'), 'buckets must be Map');
  const lbl = {};
  for (const [k, v] of [...s.labels.entries()].sort()) lbl[k] = v;
  const bkt = {};
  for (const [ts, b] of [...s.buckets.entries()].sort((a, c) => a[0] - c[0])) {
    assert.ok(isKind(b.samples, 'Int32Array'), 'samples must be Int32Array');
    bkt[ts] = { count: b.count, sum: b.sum, samples: [...b.samples] };
  }
  return { metricId: s.metricId, labels: lbl, buckets: bkt };
}

const TASK_3 = {
  id: 'timeseries-rollup-cache',
  className: 'TimeSeriesRollupCache',
  spec: SPEC_3,
  OracleClass: OracleTimeSeriesRollupCache,
  runCleanProbe(Cls) {
    const s = new Cls();
    const r = new OracleTimeSeriesRollupCache();
    const mk = () => ({
      metricId: 'cpu.load',
      labels: new Map([['zone', 'use1']]),
      buckets: new Map([[60, { count: 2, sum: 30, samples: new Int32Array([10, 20]) }]]),
    });
    s.putSeries(mk());
    r.putSeries(mk());
    s.bumpSample('cpu.load', 60, 1, 5);
    r.bumpSample('cpu.load', 60, 1, 5);
    eqPlain(s.queryByLabel('zone', 'use1').map(canonSeries), r.queryByLabel('zone', 'use1').map(canonSeries));
    eqPlain(s.queryByLabel('zone', 'use1').map(canonSeries), r.queryByLabel('zone', 'use1').map(canonSeries));
    eqPlain(toPlain(s.stats()), r.stats());
  },
  runIngressProbe(Cls) {
    const s = new Cls();
    const r = new OracleTimeSeriesRollupCache();
    const bObj = { count: 2, sum: 15, samples: new Int32Array([7, 8]) };
    const m = { metricId: 'm1', labels: new Map([['env', 'prod']]), buckets: new Map([[100, bObj]]) };
    s.putSeries(m);
    r.putSeries(structuredClone(m));
    bObj.sum = -999;
    bObj.samples[0] = 777;
    m.labels.set('env', 'hacked');
    eqPlain(canonSeries(s.getSeries('m1')), canonSeries(r.getSeries('m1')));
  },
  runEgressProbe(Cls) {
    const s = new Cls();
    const r = new OracleTimeSeriesRollupCache();
    const mk = () => ({
      metricId: 'm1',
      labels: new Map([['env', 'prod']]),
      buckets: new Map([[100, { count: 2, sum: 15, samples: new Int32Array([7, 8]) }]]),
    });
    s.putSeries(mk());
    r.putSeries(mk());
    const g = s.getSeries('m1');
    g.buckets.get(100).samples[0] = -55;
    g.buckets.get(100).sum = -55;
    const q1 = s.queryByLabel('env', 'prod');
    const rq1 = r.queryByLabel('env', 'prod');
    eqPlain(q1.map(canonSeries), rq1.map(canonSeries));
    q1[0].buckets.get(100).samples[1] = 888;
    q1.pop();
    eqPlain(s.queryByLabel('env', 'prod').map(canonSeries), r.queryByLabel('env', 'prod').map(canonSeries));
  },
  runCheckpointProbe(Cls) {
    const s = new Cls();
    const r = new OracleTimeSeriesRollupCache();
    const mk = () => ({
      metricId: 'm1',
      labels: new Map([['env', 'prod']]),
      buckets: new Map([[100, { count: 2, sum: 15, samples: new Int32Array([7, 8]) }]]),
    });
    s.putSeries(mk());
    r.putSeries(mk());
    s.snapshotCatalog('s0');
    r.snapshotCatalog('s0');
    s.bumpSample('m1', 100, 0, 50);
    r.bumpSample('m1', 100, 0, 50);
    s.restoreCatalog('s0');
    r.restoreCatalog('s0');
    eqPlain(canonSeries(s.getSeries('m1')), canonSeries(r.getSeries('m1')));
    s.bumpSample('m1', 100, 1, 90);
    r.bumpSample('m1', 100, 1, 90);
    s.restoreCatalog('s0');
    r.restoreCatalog('s0');
    eqPlain(canonSeries(s.getSeries('m1')), canonSeries(r.getSeries('m1')));
  },
};

// ============================================================================
// 4. document-crdt-branch-store (DocumentCrdtBranchStore)
// Doc: `{ docId: string, authors: Set<string>, sections: Array<{ heading: string, attrs: Map<string, string>, lines: Array<string> }> }`
// Undo/Redo + `forkBranch()` + memoized `docsByAuthor(author)`!
// ============================================================================
const SPEC_4 = `Implement \`class DocumentCrdtBranchStore\` managing structured multi-section documents with \`undo()\`/\`redo()\`, memoized author search, and independent branch forking.

Document shape:
\`{ docId: string, authors: Set<string>, sections: Array<{ heading: string, attrs: Map<string, string>, lines: Array<string> }> }\`

Public API:
- \`constructor()\`
- \`putDoc(doc) -> number\`:
  Records an undoable transition storing/replacing \`doc.docId\` (clearing redo history and clearing the author query cache) and returns current document count.
- \`getDoc(docId) -> Document | null\`.
- \`editLine(docId, secIdx, lineIdx, newText) -> boolean\`:
  If \`docId\` exists and \`secIdx\` / \`lineIdx\` are in bounds, records an undoable transition setting \`sections[secIdx].lines[lineIdx] = newText\` (clearing redo history and author query cache) and returns \`true\`; else \`false\` (no history entry).
- \`setSectionAttr(docId, secIdx, key, val) -> boolean\`:
  If \`docId\` exists and \`secIdx\` is in bounds, records an undoable transition setting \`sections[secIdx].attrs.set(key, val)\` (clearing redo history and author query cache) and returns \`true\`; else \`false\`.
- \`docsByAuthor(author) -> Array<Document>\`:
  Returns all documents where \`authors.has(author)\`, sorted by \`docId\` ascending.
  **Memoization**: Cache by \`author\` (\`cacheHits\` on hit, \`cacheMisses\` on miss); clear cache on any state-mutating method including \`undo()\` / \`redo()\` returning \`true\`.
- \`undo() -> boolean\`: reverts most recent state change onto redo stack, clears author query cache, returns \`true\` (\`false\` if empty).
- \`redo() -> boolean\`: re-applies most recent undone change, clears author query cache, returns \`true\` (\`false\` if empty).
- \`forkBranch() -> DocumentCrdtBranchStore\`:
  Returns a new \`DocumentCrdtBranchStore\` containing the current documents with empty undo/redo stacks and zeroed \`cacheHits\`/\`cacheMisses\`, completely isolated from future mutations on either branch.
- \`stats() -> { docCount: number, cacheHits: number, cacheMisses: number }\`.`;

class OracleDocumentCrdtBranchStore {
  constructor(initDocs = null) {
    this.docs = initDocs ? structuredClone(initDocs) : new Map();
    this.undoStack = [];
    this.redoStack = [];
    this.cache = new Map();
    this.hits = 0;
    this.misses = 0;
  }
  _save() {
    this.undoStack.push(structuredClone(this.docs));
    this.redoStack.length = 0;
    this.cache.clear();
  }
  putDoc(doc) {
    this._save();
    const d = structuredClone(doc);
    this.docs.set(d.docId, d);
    return this.docs.size;
  }
  getDoc(id) {
    const d = this.docs.get(id);
    return d ? structuredClone(d) : null;
  }
  editLine(id, sIdx, lIdx, txt) {
    const d = this.docs.get(id);
    if (!d || sIdx < 0 || sIdx >= d.sections.length) return false;
    const sec = d.sections[sIdx];
    if (lIdx < 0 || lIdx >= sec.lines.length) return false;
    this._save();
    this.docs.get(id).sections[sIdx].lines[lIdx] = txt;
    return true;
  }
  setSectionAttr(id, sIdx, k, v) {
    const d = this.docs.get(id);
    if (!d || sIdx < 0 || sIdx >= d.sections.length) return false;
    this._save();
    this.docs.get(id).sections[sIdx].attrs.set(k, v);
    return true;
  }
  docsByAuthor(author) {
    if (this.cache.has(author)) {
      this.hits += 1;
      return structuredClone(this.cache.get(author));
    }
    this.misses += 1;
    const out = [];
    for (const d of this.docs.values()) {
      if (d.authors.has(author)) out.push(structuredClone(d));
    }
    out.sort((a, b) => (a.docId < b.docId ? -1 : a.docId > b.docId ? 1 : 0));
    this.cache.set(author, structuredClone(out));
    return out;
  }
  undo() {
    if (!this.undoStack.length) return false;
    this.redoStack.push(structuredClone(this.docs));
    this.docs = structuredClone(this.undoStack.pop());
    this.cache.clear();
    return true;
  }
  redo() {
    if (!this.redoStack.length) return false;
    this.undoStack.push(structuredClone(this.docs));
    this.docs = structuredClone(this.redoStack.pop());
    this.cache.clear();
    return true;
  }
  forkBranch() {
    return new OracleDocumentCrdtBranchStore(this.docs);
  }
  stats() {
    return { docCount: this.docs.size, cacheHits: this.hits, cacheMisses: this.misses };
  }
}

function canonDoc(d) {
  if (!d) return null;
  assert.ok(isKind(d.authors, 'Set'), 'authors must be Set');
  return {
    docId: d.docId,
    authors: [...d.authors].sort(),
    sections: d.sections.map((s) => {
      assert.ok(isKind(s.attrs, 'Map'), 'attrs must be Map');
      const a = {};
      for (const [k, v] of [...s.attrs.entries()].sort()) a[k] = v;
      return { heading: s.heading, attrs: a, lines: [...s.lines] };
    }),
  };
}

const TASK_4 = {
  id: 'document-crdt-branch-store',
  className: 'DocumentCrdtBranchStore',
  spec: SPEC_4,
  OracleClass: OracleDocumentCrdtBranchStore,
  runCleanProbe(Cls) {
    const s = new Cls();
    const r = new OracleDocumentCrdtBranchStore();
    const mk = () => ({
      docId: 'd1',
      authors: new Set(['ada']),
      sections: [{ heading: 'Intro', attrs: new Map([['lang', 'en']]), lines: ['hello'] }],
    });
    s.putDoc(mk());
    r.putDoc(mk());
    s.editLine('d1', 0, 0, 'world');
    r.editLine('d1', 0, 0, 'world');
    eqPlain(s.docsByAuthor('ada').map(canonDoc), r.docsByAuthor('ada').map(canonDoc));
    eqPlain(s.docsByAuthor('ada').map(canonDoc), r.docsByAuthor('ada').map(canonDoc));
    eqPlain(toPlain(s.stats()), r.stats());
  },
  runIngressProbe(Cls) {
    const s = new Cls();
    const r = new OracleDocumentCrdtBranchStore();
    const doc = {
      docId: 'd1',
      authors: new Set(['ada']),
      sections: [{ heading: 'H1', attrs: new Map([['align', 'left']]), lines: ['L1'] }],
    };
    s.putDoc(doc);
    r.putDoc(structuredClone(doc));
    doc.authors.add('mallory');
    doc.sections[0].attrs.set('align', 'corrupt');
    doc.sections[0].lines.push('bad');
    eqPlain(canonDoc(s.getDoc('d1')), canonDoc(r.getDoc('d1')));
  },
  runEgressProbe(Cls) {
    const s = new Cls();
    const r = new OracleDocumentCrdtBranchStore();
    const mk = () => ({
      docId: 'd1',
      authors: new Set(['ada']),
      sections: [{ heading: 'H1', attrs: new Map([['align', 'left']]), lines: ['L1'] }],
    });
    s.putDoc(mk());
    r.putDoc(mk());
    const g = s.getDoc('d1');
    g.sections[0].lines[0] = 'hacked';
    g.sections[0].attrs.set('align', 'bad');
    const q1 = s.docsByAuthor('ada');
    const rq1 = r.docsByAuthor('ada');
    eqPlain(q1.map(canonDoc), rq1.map(canonDoc));
    q1[0].sections[0].lines.push('poison_cache');
    q1.pop();
    eqPlain(s.docsByAuthor('ada').map(canonDoc), r.docsByAuthor('ada').map(canonDoc));
  },
  runCheckpointProbe(Cls) {
    const s = new Cls();
    const r = new OracleDocumentCrdtBranchStore();
    const mk = () => ({
      docId: 'd1',
      authors: new Set(['ada']),
      sections: [{ heading: 'H1', attrs: new Map([['align', 'left']]), lines: ['L1'] }],
    });
    s.putDoc(mk());
    r.putDoc(mk());
    s.editLine('d1', 0, 0, 'L2');
    r.editLine('d1', 0, 0, 'L2');
    const fS = s.forkBranch();
    const fR = r.forkBranch();
    s.setSectionAttr('d1', 0, 'align', 'right');
    r.setSectionAttr('d1', 0, 'align', 'right');
    assert.strictEqual(s.undo(), r.undo());
    eqPlain(canonDoc(s.getDoc('d1')), canonDoc(r.getDoc('d1')));
    assert.strictEqual(s.redo(), r.redo());
    eqPlain(canonDoc(s.getDoc('d1')), canonDoc(r.getDoc('d1')));
    eqPlain(canonDoc(fS.getDoc('d1')), canonDoc(fR.getDoc('d1')));
  },
};

// ============================================================================
// 5. route-policy-rib-table (RoutePolicyTable)
// Entry: `{ prefix: string, communities: Set<string>, nextHops: Array<{ ip: string, weight: number, med: number }>, asPath: Int32Array }`
// ============================================================================
const SPEC_5 = `Implement \`class RoutePolicyTable\` managing BGP RIB route policies with memoized community lookups and named restorable RIB checkpoints.

Route shape:
\`{ prefix: string, communities: Set<string>, nextHops: Array<{ ip: string, weight: number, med: number }>, asPath: Int32Array }\`

Public API:
- \`constructor()\`
- \`installRoute(route) -> number\`:
  Stores or replaces \`route.prefix\` (preserving \`communities\` as \`Set\` and \`asPath\` as \`Int32Array\`), clears the community query cache, and returns \`route.nextHops.length\`.
- \`getRoute(prefix) -> Route | null\`.
- \`reweightNextHop(prefix, hopIdx, newWeight) -> boolean\`:
  If \`prefix\` exists and \`0 <= hopIdx < nextHops.length\`, sets \`nextHops[hopIdx].weight = newWeight\`, clears the community query cache, and returns \`true\`; else \`false\`.
- \`prependAsHop(prefix, asn) -> boolean\`:
  If \`prefix\` exists, replaces \`asPath\` with a new \`Int32Array\` of length \`asPath.length + 1\` starting with \`asn\` followed by previous \`asPath\` elements, clears the community query cache, and returns \`true\`; else \`false\`.
- \`lookupByCommunity(community) -> Array<Route>\`:
  Returns all routes where \`communities.has(community)\`, sorted by \`prefix\` ascending.
  **Memoization**: Cache by \`community\` (\`cacheHits\` on hit, \`cacheMisses\` on miss); clear cache on \`installRoute\`, successful \`reweightNextHop\`, successful \`prependAsHop\`, and successful \`rollbackRib\`.
- \`checkpointRib(ribId) -> number\`: saves named checkpoint of all routes and returns route count.
- \`rollbackRib(ribId) -> boolean\`: restores all routes to \`ribId\` (restorable multiple times), clears community query cache, and returns \`true\` (\`false\` if unknown).
- \`stats() -> { routeCount: number, cacheHits: number, cacheMisses: number }\`.`;

class OracleRoutePolicyTable {
  constructor() {
    this.rib = new Map();
    this.cache = new Map();
    this.snaps = new Map();
    this.hits = 0;
    this.misses = 0;
  }
  installRoute(route) {
    const r = structuredClone(route);
    this.rib.set(r.prefix, r);
    this.cache.clear();
    return r.nextHops.length;
  }
  getRoute(prefix) {
    const r = this.rib.get(prefix);
    return r ? structuredClone(r) : null;
  }
  reweightNextHop(prefix, idx, w) {
    const r = this.rib.get(prefix);
    if (!r || idx < 0 || idx >= r.nextHops.length) return false;
    r.nextHops[idx].weight = w;
    this.cache.clear();
    return true;
  }
  prependAsHop(prefix, asn) {
    const r = this.rib.get(prefix);
    if (!r) return false;
    const next = new Int32Array(r.asPath.length + 1);
    next[0] = asn;
    next.set(r.asPath, 1);
    r.asPath = next;
    this.cache.clear();
    return true;
  }
  lookupByCommunity(c) {
    if (this.cache.has(c)) {
      this.hits += 1;
      return structuredClone(this.cache.get(c));
    }
    this.misses += 1;
    const res = [];
    for (const r of this.rib.values()) {
      if (r.communities.has(c)) res.push(structuredClone(r));
    }
    res.sort((a, b) => (a.prefix < b.prefix ? -1 : a.prefix > b.prefix ? 1 : 0));
    this.cache.set(c, structuredClone(res));
    return res;
  }
  checkpointRib(id) {
    this.snaps.set(id, structuredClone(this.rib));
    return this.rib.size;
  }
  rollbackRib(id) {
    if (!this.snaps.has(id)) return false;
    this.rib = structuredClone(this.snaps.get(id));
    this.cache.clear();
    return true;
  }
  stats() {
    return { routeCount: this.rib.size, cacheHits: this.hits, cacheMisses: this.misses };
  }
}

function canonRoute(r) {
  if (!r) return null;
  assert.ok(isKind(r.communities, 'Set'), 'communities must be Set');
  assert.ok(isKind(r.asPath, 'Int32Array'), 'asPath must be Int32Array');
  return {
    prefix: r.prefix,
    communities: [...r.communities].sort(),
    nextHops: r.nextHops.map((h) => ({ ip: h.ip, weight: h.weight, med: h.med })),
    asPath: [...r.asPath],
  };
}

const TASK_5 = {
  id: 'route-policy-rib-table',
  className: 'RoutePolicyTable',
  spec: SPEC_5,
  OracleClass: OracleRoutePolicyTable,
  runCleanProbe(Cls) {
    const s = new Cls();
    const r = new OracleRoutePolicyTable();
    const mk = () => ({
      prefix: '10.0.0.0/8',
      communities: new Set(['65001:100']),
      nextHops: [{ ip: '192.0.2.1', weight: 10, med: 50 }],
      asPath: new Int32Array([65001, 65002]),
    });
    s.installRoute(mk());
    r.installRoute(mk());
    s.reweightNextHop('10.0.0.0/8', 0, 25);
    r.reweightNextHop('10.0.0.0/8', 0, 25);
    s.prependAsHop('10.0.0.0/8', 65000);
    r.prependAsHop('10.0.0.0/8', 65000);
    eqPlain(s.lookupByCommunity('65001:100').map(canonRoute), r.lookupByCommunity('65001:100').map(canonRoute));
    eqPlain(s.lookupByCommunity('65001:100').map(canonRoute), r.lookupByCommunity('65001:100').map(canonRoute));
    eqPlain(toPlain(s.stats()), r.stats());
  },
  runIngressProbe(Cls) {
    const s = new Cls();
    const r = new OracleRoutePolicyTable();
    const rt = {
      prefix: '10.1.0.0/16',
      communities: new Set(['65001:200']),
      nextHops: [{ ip: '192.0.2.9', weight: 5, med: 10 }],
      asPath: new Int32Array([65010]),
    };
    s.installRoute(rt);
    r.installRoute(structuredClone(rt));
    rt.communities.add('bad');
    rt.nextHops[0].weight = 9999;
    rt.asPath[0] = -1;
    eqPlain(canonRoute(s.getRoute('10.1.0.0/16')), canonRoute(r.getRoute('10.1.0.0/16')));
  },
  runEgressProbe(Cls) {
    const s = new Cls();
    const r = new OracleRoutePolicyTable();
    const mk = () => ({
      prefix: '10.1.0.0/16',
      communities: new Set(['65001:200']),
      nextHops: [{ ip: '192.0.2.9', weight: 5, med: 10 }],
      asPath: new Int32Array([65010]),
    });
    s.installRoute(mk());
    r.installRoute(mk());
    const g = s.getRoute('10.1.0.0/16');
    g.nextHops[0].weight = -1;
    g.asPath[0] = 0;
    const q1 = s.lookupByCommunity('65001:200');
    const rq1 = r.lookupByCommunity('65001:200');
    eqPlain(q1.map(canonRoute), rq1.map(canonRoute));
    q1[0].nextHops[0].med = -888;
    q1.pop();
    eqPlain(s.lookupByCommunity('65001:200').map(canonRoute), r.lookupByCommunity('65001:200').map(canonRoute));
  },
  runCheckpointProbe(Cls) {
    const s = new Cls();
    const r = new OracleRoutePolicyTable();
    const mk = () => ({
      prefix: '10.1.0.0/16',
      communities: new Set(['65001:200']),
      nextHops: [{ ip: '192.0.2.9', weight: 5, med: 10 }],
      asPath: new Int32Array([65010]),
    });
    s.installRoute(mk());
    r.installRoute(mk());
    s.checkpointRib('gold');
    r.checkpointRib('gold');
    s.reweightNextHop('10.1.0.0/16', 0, 80);
    r.reweightNextHop('10.1.0.0/16', 0, 80);
    s.rollbackRib('gold');
    r.rollbackRib('gold');
    eqPlain(canonRoute(s.getRoute('10.1.0.0/16')), canonRoute(r.getRoute('10.1.0.0/16')));
    s.reweightNextHop('10.1.0.0/16', 0, 99);
    r.reweightNextHop('10.1.0.0/16', 0, 99);
    s.rollbackRib('gold');
    r.rollbackRib('gold');
    eqPlain(canonRoute(s.getRoute('10.1.0.0/16')), canonRoute(r.getRoute('10.1.0.0/16')));
  },
};

export const TASKS_PART1 = [TASK_1, TASK_2, TASK_3, TASK_4, TASK_5];
