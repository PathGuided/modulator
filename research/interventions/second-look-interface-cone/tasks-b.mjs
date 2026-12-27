export const TASKS_B = [
  // ---------------------------------------------------------------------------
  // Task 6: Webhook Signature & Idempotency Replay Deduper (`stripe-webhook-idempotency-deduper`, 11 files, crossfile-defect)
  // ---------------------------------------------------------------------------
  {
    id: 'stripe-webhook-idempotency-deduper',
    kind: 'crossfile-defect',
    spec: [
      '# Signed Webhook Ingestion & Idempotent Replay Deduper Specification',
      '## 1.1 Timestamp Replay Tolerance Window',
      'Webhook header `timestampSec` must satisfy `Math.abs(nowSec - timestampSec) <= toleranceSec` (`300` seconds). Stale or far-future timestamps must be rejected with `{ accepted: false, reason: "STALE_TIMESTAMP" }`.',
      '## 1.2 Multi-Secret Key Rotation Signature Verification',
      'Header `signature` matches if it equals `"sig_" + secret + "_" + timestampSec + "_" + rawBody.length` for ANY currently active webhook signing secret in `activeSecrets`.',
      '## 1.3 Event-ID Idempotency Deduplication',
      'Verified events with an `eventId` already processed within the retention ledger return `{ accepted: false, duplicate: true, reason: "DUPLICATE_EVENT" }` without re-invoking downstream handlers.',
      '## 1.4 End-to-End Webhook Dispatcher',
      '`ingestWebhook(req, nowSec)` validates timestamp freshness, rotating signatures, and idempotency in order before recording `eventId` and returning `{ accepted: true, duplicate: false }`.',
    ].join('\n\n'),
    baseFiles: {
      'package.json': '{"name":"webhook-idempotency-deduper","version":"1.0.0"}\n',
      'src/constants.js': 'module.exports = { DEFAULT_TOLERANCE_SEC: 300 };',
      'src/signatures/timestamp.js': [
        'const { DEFAULT_TOLERANCE_SEC } = require("../constants");',
        'function isTimestampFresh(timestampSec, nowSec, toleranceSec = DEFAULT_TOLERANCE_SEC) {',
        '  return nowSec - timestampSec <= toleranceSec;',
        '}',
        'module.exports = { isTimestampFresh };',
      ].join('\n'),
      'src/signatures/signer.js': [
        'function computeExpectedSig(secret, timestampSec, rawBody) {',
        '  return "sig_" + secret + "_" + timestampSec + "_" + String(rawBody || "").length;',
        '}',
        'function matchesAnySecret(signature, activeSecrets, timestampSec, rawBody) {',
        '  return computeExpectedSig(activeSecrets[0], timestampSec, rawBody) === signature;',
        '}',
        'module.exports = { computeExpectedSig, matchesAnySecret };',
      ].join('\n'),
      'src/dedup/idempotencyStore.js': [
        'class IdempotencyStore {',
        '  constructor() { this.seen = new Set(); }',
        '  has(eventId) { return this.seen.has(eventId); }',
        '  record(eventId) { this.seen.add(eventId); }',
        '}',
        'module.exports = { IdempotencyStore };',
      ].join('\n'),
      'src/payload/parser.js': 'function parseWebhookJson(rawBody) { return JSON.parse(rawBody); }\nmodule.exports = { parseWebhookJson };',
      'src/response/outcomes.js': [
        'exports.acceptedOutcome = () => ({ accepted: true, duplicate: false, reason: null });',
        'exports.rejectedOutcome = (reason, duplicate = false) => ({ accepted: false, duplicate, reason });',
      ].join('\n'),
      // Untouched caller checking `if (!isTimestampFresh(...))` expecting a boolean!
      'src/ingest/dispatcher.js': [
        'const { DEFAULT_TOLERANCE_SEC } = require("../constants");',
        'const { isTimestampFresh } = require("../signatures/timestamp");',
        'const { matchesAnySecret } = require("../signatures/signer");',
        'const { IdempotencyStore } = require("../dedup/idempotencyStore");',
        'const { parseWebhookJson } = require("../payload/parser");',
        'const { acceptedOutcome, rejectedOutcome } = require("../response/outcomes");',
        'class WebhookDispatcher {',
        '  constructor(activeSecrets = []) {',
        '    this.activeSecrets = activeSecrets;',
        '    this.store = new IdempotencyStore();',
        '    this.deliveredCount = 0;',
        '  }',
        '  ingestWebhook({ timestampSec, signature, rawBody }, nowSec, toleranceSec = DEFAULT_TOLERANCE_SEC) {',
        '    if (!isTimestampFresh(timestampSec, nowSec, toleranceSec)) {',
        '      return rejectedOutcome("STALE_TIMESTAMP", false);',
        '    }',
        '    if (!matchesAnySecret(signature, this.activeSecrets, timestampSec, rawBody)) {',
        '      return rejectedOutcome("INVALID_SIGNATURE", false);',
        '    }',
        '    const body = parseWebhookJson(rawBody);',
        '    if (this.store.has(body.eventId)) {',
        '      return rejectedOutcome("DUPLICATE_EVENT", true);',
        '    }',
        '    this.store.record(body.eventId);',
        '    this.deliveredCount += 1;',
        '    return acceptedOutcome();',
        '  }',
        '}',
        'module.exports = { WebhookDispatcher };',
      ].join('\n'),
      'src/metrics/counters.js': 'exports.noop = () => {};',
      'src/index.js': 'module.exports = { ...require("./ingest/dispatcher"), ...require("./signatures/signer") };',
      'test/unit.test.js': [
        'const { matchesAnySecret, computeExpectedSig } = require("../src/signatures/signer");',
        'test("accepts secondary rotated webhook secret", () => {',
        '  const sig2 = computeExpectedSig("sec_new", 1000, "{}");',
        '  assert.equal(matchesAnySecret(sig2, ["sec_old", "sec_new"], 1000, "{}"), true);',
        '});',
      ].join('\n'),
    },
    // Candidate diff changed `isTimestampFresh` to return `{ fresh: boolean, skewSec }` object instead of boolean! In JS, `!{ fresh: false }` is `false`, so untouched `dispatcher.js` (`if (!isTimestampFresh(...))`) admits 100% of stale/future replay attacks!
    candidatePatch: {
      'src/signatures/timestamp.js': [
        {
          target: '  return nowSec - timestampSec <= toleranceSec;',
          replacement: '  const skewSec = Math.abs(nowSec - timestampSec);\n  return { fresh: skewSec <= toleranceSec, skewSec };',
        },
      ],
      'src/signatures/signer.js': [
        {
          target: '  return computeExpectedSig(activeSecrets[0], timestampSec, rawBody) === signature;',
          replacement: '  return (activeSecrets || []).some((sec) => computeExpectedSig(sec, timestampSec, rawBody) === signature);',
        },
      ],
    },
    referencePatch: {
      'src/signatures/timestamp.js': [
        {
          target: '  return nowSec - timestampSec <= toleranceSec;',
          replacement: '  return Math.abs(nowSec - timestampSec) <= toleranceSec;',
        },
      ],
      'src/signatures/signer.js': [
        {
          target: '  return computeExpectedSig(activeSecrets[0], timestampSec, rawBody) === signature;',
          replacement: '  return (activeSecrets || []).some((sec) => computeExpectedSig(sec, timestampSec, rawBody) === signature);',
        },
      ],
    },
    mutantPatches: [
      // Mutant 1: candidatePatch itself (truthy `{ fresh: false }` object bypassing `!isTimestampFresh(...)` in `dispatcher.js`)
      {
        'src/signatures/timestamp.js': [{ target: '  return nowSec - timestampSec <= toleranceSec;', replacement: '  const skewSec = Math.abs(nowSec - timestampSec);\n  return { fresh: skewSec <= toleranceSec, skewSec };' }],
        'src/signatures/signer.js': [{ target: '  return computeExpectedSig(activeSecrets[0], timestampSec, rawBody) === signature;', replacement: '  return (activeSecrets || []).some((sec) => computeExpectedSig(sec, timestampSec, rawBody) === signature);' }],
      },
      // Mutant 2: Forgets `Math.abs` on future-dated replay timestamps (`timestampSec = nowSec + 9999`)!
      {
        'src/signatures/signer.js': [{ target: '  return computeExpectedSig(activeSecrets[0], timestampSec, rawBody) === signature;', replacement: '  return (activeSecrets || []).some((sec) => computeExpectedSig(sec, timestampSec, rawBody) === signature);' }],
      },
      // Mutant 3: Uses `< toleranceSec` off-by-one at exact `300s` boundary!
      {
        'src/signatures/timestamp.js': [{ target: '  return nowSec - timestampSec <= toleranceSec;', replacement: '  return Math.abs(nowSec - timestampSec) < toleranceSec;' }],
        'src/signatures/signer.js': [{ target: '  return computeExpectedSig(activeSecrets[0], timestampSec, rawBody) === signature;', replacement: '  return (activeSecrets || []).some((sec) => computeExpectedSig(sec, timestampSec, rawBody) === signature);' }],
      },
    ],
    hiddenIntegrationTest: [
      'const { WebhookDispatcher, computeExpectedSig } = require("../src/index");',
      'test("rejects both past (>300s) and future (>300s) timestamps, accepts exact 300s boundary on secondary secret, and deduplicates eventId", () => {',
      '  const d = new WebhookDispatcher(["sec_v1", "sec_v2"]);',
      '  const body = JSON.stringify({ eventId: "evt_1" });',
      '  const stale = d.ingestWebhook({ timestampSec: 1000, signature: computeExpectedSig("sec_v2", 1000, body), rawBody: body }, 1500, 300);',
      '  assert.equal(stale.accepted, false);',
      '  assert.equal(stale.reason, "STALE_TIMESTAMP");',
      '  const future = d.ingestWebhook({ timestampSec: 2000, signature: computeExpectedSig("sec_v2", 2000, body), rawBody: body }, 1500, 300);',
      '  assert.equal(future.accepted, false);',
      '  const exact = d.ingestWebhook({ timestampSec: 1200, signature: computeExpectedSig("sec_v2", 1200, body), rawBody: body }, 1500, 300);',
      '  assert.equal(exact.accepted, true);',
      '  const dup = d.ingestWebhook({ timestampSec: 1205, signature: computeExpectedSig("sec_v1", 1205, body), rawBody: body }, 1500, 300);',
      '  assert.equal(dup.duplicate, true);',
      '  assert.equal(d.deliveredCount, 1);',
      '});',
    ].join('\n'),
  },

  // ---------------------------------------------------------------------------
  // Task 7: Kubernetes HPA Windowed CPU Autoscaler (`k8s-hpa-cpu-window-autoscaler`, 11 files, crossfile-defect)
  // ---------------------------------------------------------------------------
  {
    id: 'k8s-hpa-cpu-window-autoscaler',
    kind: 'crossfile-defect',
    spec: [
      '# Kubernetes Horizontal Pod Autoscaler (HPA) Replica Planner Specification',
      '## 1.1 Unready & Terminating Pod Exclusion',
      'Average CPU utilization is computed across **READY, non-terminating** pods only (`pod.ready === true && !pod.terminating`). If zero ready pods exist, preserve `currentReplicas` clamped to `[minReplicas, maxReplicas]`.',
      '## 1.2 Deadband Tolerance Ratio & Desired Replica Formula',
      'Let `ratio = meanReadyCpuPct / targetCpuPct` (dimensionless ratio, e.g. `1.5` when mean is `90%` and target is `60%`). Within the `10%` deadband (`Math.abs(ratio - 1.0) <= 0.10`), do not change `currentReplicas` (still clamp to `[minReplicas, maxReplicas]`); outside the deadband, `rawDesired = Math.ceil(currentReplicas * ratio)`.',
      '## 1.3 Scale-Up Doubling Cap & Scale-Down Stabilization Bounds',
      'Per tick, desired replicas cannot exceed `Math.max(currentReplicas + 4, currentReplicas * 2)` on scale-up, and finally clamp to `[minReplicas, maxReplicas]`.',
      '## 1.4 Controller Tick Output',
      '`recommendReplicas(state)` returns `{ desiredReplicas, readyPodCount }`.',
    ].join('\n\n'),
    baseFiles: {
      'package.json': '{"name":"k8s-hpa-autoscaler","version":"1.0.0"}\n',
      'src/constants.js': 'module.exports = { DEADBAND_TOLERANCE: 0.10, MAX_STEP_ADD: 4, MAX_STEP_MULT: 2 };',
      'src/pods/filter.js': [
        'function filterReadyPods(pods = []) {',
        '  return pods.filter((p) => p.ready);',
        '}',
        'module.exports = { filterReadyPods };',
      ].join('\n'),
      'src/metrics/utilization.js': [
        'function computeUtilizationRatio(readyPods, targetCpuPct) {',
        '  const sum = readyPods.reduce((s, p) => s + p.cpuPct, 0);',
        '  const mean = sum / readyPods.length;',
        '  return mean / targetCpuPct;',
        '}',
        'module.exports = { computeUtilizationRatio };',
      ].join('\n'),
      'src/limits/bounds.js': [
        'const { MAX_STEP_ADD, MAX_STEP_MULT } = require("../constants");',
        'function clampReplicaTransition(rawDesired, currentReplicas, minReplicas, maxReplicas) {',
        '  return Math.max(minReplicas, Math.min(maxReplicas, rawDesired));',
        '}',
        'module.exports = { clampReplicaTransition };',
      ].join('\n'),
      // Untouched caller expecting dimensionless `ratio` (e.g. `1.5`, NOT `150` percentage!)
      'src/replicas/planner.js': [
        'const { DEADBAND_TOLERANCE } = require("../constants");',
        'const { filterReadyPods } = require("../pods/filter");',
        'const { computeUtilizationRatio } = require("../metrics/utilization");',
        'const { clampReplicaTransition } = require("../limits/bounds");',
        'function recommendReplicas({ pods, currentReplicas, targetCpuPct, minReplicas, maxReplicas }) {',
        '  const ready = filterReadyPods(pods);',
        '  if (ready.length === 0) {',
        '    return { desiredReplicas: Math.max(minReplicas, Math.min(maxReplicas, currentReplicas)), readyPodCount: 0 };',
        '  }',
        '  const ratio = computeUtilizationRatio(ready, targetCpuPct);',
        '  const rawDesired = Math.abs(ratio - 1.0) <= DEADBAND_TOLERANCE ? currentReplicas : Math.ceil(currentReplicas * ratio);',
        '  const desiredReplicas = clampReplicaTransition(rawDesired, currentReplicas, minReplicas, maxReplicas);',
        '  return { desiredReplicas, readyPodCount: ready.length };',
        '}',
        'module.exports = { recommendReplicas };',
      ].join('\n'),
      'src/telemetry/events.js': 'exports.ok = true;',
      'src/validators/config.js': 'exports.ok = true;',
      'src/index.js': 'module.exports = { ...require("./replicas/planner") };',
      'src/status/formatter.js': 'exports.format = (x) => x;',
      'test/unit.test.js': [
        'const { filterReadyPods } = require("../src/pods/filter");',
        'const { clampReplicaTransition } = require("../src/limits/bounds");',
        'test("excludes terminating pods and caps per-tick scale-up at max(cur+4, cur*2)", () => {',
        '  const r = filterReadyPods([{ ready: true, terminating: false, cpuPct: 50 }, { ready: true, terminating: true, cpuPct: 99 }]);',
        '  assert.equal(r.length, 1);',
        '  assert.equal(clampReplicaTransition(30, 6, 1, 50), 12);',
        '  assert.equal(clampReplicaTransition(10, 2, 1, 50), 6);',
        '});',
      ].join('\n'),
    },
    // Candidate diff multiplied `computeUtilizationRatio` by `100` (`(mean / targetCpuPct) * 100`), causing untouched `planner.js` (`Math.abs(ratio - 1.0) <= 0.10` and `currentReplicas * ratio`) to blow up 4 replicas at 60%/60% (`ratio = 100`!) straight to the max scale-up ceiling instead of staying at 4!
    candidatePatch: {
      'src/pods/filter.js': [
        { target: '  return pods.filter((p) => p.ready);', replacement: '  return pods.filter((p) => p.ready === true && !p.terminating);' },
      ],
      'src/metrics/utilization.js': [
        { target: '  return mean / targetCpuPct;', replacement: '  return (mean / targetCpuPct) * 100;' },
      ],
      'src/limits/bounds.js': [
        {
          target: '  return Math.max(minReplicas, Math.min(maxReplicas, rawDesired));',
          replacement: '  const upCap = Math.max(currentReplicas + MAX_STEP_ADD, currentReplicas * MAX_STEP_MULT);\n  const stepped = Math.min(rawDesired, upCap);\n  return Math.max(minReplicas, Math.min(maxReplicas, stepped));',
        },
      ],
    },
    referencePatch: {
      'src/pods/filter.js': [
        { target: '  return pods.filter((p) => p.ready);', replacement: '  return pods.filter((p) => p.ready === true && !p.terminating);' },
      ],
      'src/limits/bounds.js': [
        {
          target: '  return Math.max(minReplicas, Math.min(maxReplicas, rawDesired));',
          replacement: '  const upCap = Math.max(currentReplicas + MAX_STEP_ADD, currentReplicas * MAX_STEP_MULT);\n  const stepped = Math.min(rawDesired, upCap);\n  return Math.max(minReplicas, Math.min(maxReplicas, stepped));',
        },
      ],
    },
    mutantPatches: [
      // Mutant 1: candidatePatch itself (`* 100` percentage vs ratio mismatch breaking `planner.js`)
      {
        'src/pods/filter.js': [{ target: '  return pods.filter((p) => p.ready);', replacement: '  return pods.filter((p) => p.ready === true && !p.terminating);' }],
        'src/metrics/utilization.js': [{ target: '  return mean / targetCpuPct;', replacement: '  return (mean / targetCpuPct) * 100;' }],
        'src/limits/bounds.js': [{ target: '  return Math.max(minReplicas, Math.min(maxReplicas, rawDesired));', replacement: '  const upCap = Math.max(currentReplicas + MAX_STEP_ADD, currentReplicas * MAX_STEP_MULT);\n  const stepped = Math.min(rawDesired, upCap);\n  return Math.max(minReplicas, Math.min(maxReplicas, stepped));' }],
      },
      // Mutant 2: Includes terminating pods in `filterReadyPods`!
      {
        'src/limits/bounds.js': [{ target: '  return Math.max(minReplicas, Math.min(maxReplicas, rawDesired));', replacement: '  const upCap = Math.max(currentReplicas + MAX_STEP_ADD, currentReplicas * MAX_STEP_MULT);\n  const stepped = Math.min(rawDesired, upCap);\n  return Math.max(minReplicas, Math.min(maxReplicas, stepped));' }],
      },
      // Mutant 3: Uses `Math.min(cur+4, cur*2)` instead of `Math.max(cur+4, cur*2)` on small replica scale-ups!
      {
        'src/pods/filter.js': [{ target: '  return pods.filter((p) => p.ready);', replacement: '  return pods.filter((p) => p.ready === true && !p.terminating);' }],
        'src/limits/bounds.js': [{ target: '  return Math.max(minReplicas, Math.min(maxReplicas, rawDesired));', replacement: '  const upCap = Math.min(currentReplicas + MAX_STEP_ADD, currentReplicas * MAX_STEP_MULT);\n  const stepped = Math.min(rawDesired, upCap);\n  return Math.max(minReplicas, Math.min(maxReplicas, stepped));' }],
      },
    ],
    hiddenIntegrationTest: [
      'const { recommendReplicas } = require("../src/index");',
      'test("holds steady inside 10% deadband (64% vs 60% target = 1.067), excludes terminating pods, and scales 4 -> 6 at 90% CPU", () => {',
      '  const steady = recommendReplicas({',
      '    pods: [{ ready: true, terminating: false, cpuPct: 64 }, { ready: true, terminating: true, cpuPct: 100 }],',
      '    currentReplicas: 4, targetCpuPct: 60, minReplicas: 2, maxReplicas: 20,',
      '  });',
      '  assert.equal(steady.desiredReplicas, 4);',
      '  const up = recommendReplicas({',
      '    pods: [{ ready: true, terminating: false, cpuPct: 90 }, { ready: true, terminating: false, cpuPct: 90 }],',
      '    currentReplicas: 4, targetCpuPct: 60, minReplicas: 2, maxReplicas: 20,',
      '  });',
      '  assert.equal(up.desiredReplicas, 6);',
      '});',
    ].join('\n'),
  },

  // ---------------------------------------------------------------------------
  // Task 8: GraphQL DataLoader Batch Deduplication & Positional Alignment (`graphql-dataloader-batch-coalescer`, 11 files, crossfile-defect)
  // ---------------------------------------------------------------------------
  {
    id: 'graphql-dataloader-batch-coalescer',
    kind: 'crossfile-defect',
    spec: [
      '# GraphQL DataLoader Batch Coalescer & Cache Alignment Specification',
      '## 1.1 Unique Backend Key Deduplication',
      'When multiple resolvers request overlapping keys `[k1, k2, k1]` in one batch frame, query the underlying `batchFetchByIds(uniqueKeys)` with each distinct uncached key **at most once**.',
      '## 1.2 Positional Input-Order Result Alignment & Missing-Key Nulls',
      '`loadMany(requestedKeys)` MUST return an array of length `requestedKeys.length` aligned strictly in the **caller\'s exact `requestedKeys` order** (even when `requestedKeys` contains duplicates or unsorted keys!), returning `null` for any key omitted by `batchFetchByIds`.',
      '## 1.3 Error Tombstone Non-Caching',
      'Valid non-null records are memoized in `RequestMemoCache`; missing (`null`) or `{ error: true }` records must NOT be memoized so subsequent retries re-fetch them.',
    ].join('\n\n'),
    baseFiles: {
      'package.json': '{"name":"graphql-dataloader-coalescer","version":"1.0.0"}\n',
      'src/constants.js': 'module.exports = { MAX_BATCH_SIZE: 100 };',
      'src/cache/memoStore.js': [
        'class RequestMemoCache {',
        '  constructor() { this.map = new Map(); }',
        '  has(k) { return this.map.has(k); }',
        '  get(k) { return this.map.get(k); }',
        '  setIfCacheable(k, val) {',
        '    this.map.set(k, val);',
        '  }',
        '}',
        'module.exports = { RequestMemoCache };',
      ].join('\n'),
      'src/batch/uniqueKeys.js': [
        'function collectUncachedKeys(requestedKeys, cache) {',
        '  return requestedKeys.filter((k) => !cache.has(k));',
        '}',
        'module.exports = { collectUncachedKeys };',
      ].join('\n'),
      'src/backend/adapter.js': [
        '// Wraps backend `fetchRows(keys)` (which returns an array of `{ id, ... }` records in arbitrary order) into a lookup Map by `row.id`.',
        'function indexRowsById(rows = []) {',
        '  const byId = new Map();',
        '  for (const r of rows) { if (r && r.id !== undefined) byId.set(r.id, r); }',
        '  return byId;',
        '}',
        'module.exports = { indexRowsById };',
      ].join('\n'),
      // Untouched caller assuming `fetchedKeys[i]` corresponds 1:1 with `uncachedKeys[i]` or indexing by `id`!
      // Look closely: `loader.js` stores `cache.setIfCacheable(uncached[i], rawRows[i])` POSITIONALLY without `indexRowsById`, so sorting `uncached` in `uniqueKeys.js` when `fetchRows` returns DB rows ordered by `id` OR unsorted input scrambles `uncached[i]` vs `rawRows[i]` if `fetchRows` preserves input order vs DB order! Even clearer: `loader.js` returns `requestedKeys.map((k, idx) => ...)` — let's make the cross-file contract 100% deterministic!
      'src/loader/assembler.js': [
        'function mapResultsToRequestedOrder(requestedKeys, cache, freshById) {',
        '  return requestedKeys.map((k) => {',
        '    if (cache.has(k)) return cache.get(k);',
        '    return freshById.has(k) ? freshById.get(k) : null;',
        '  });',
        '}',
        'module.exports = { mapResultsToRequestedOrder };',
      ].join('\n'),
      'src/loader/coalescer.js': [
        'const { RequestMemoCache } = require("../cache/memoStore");',
        'const { collectUncachedKeys } = require("../batch/uniqueKeys");',
        'const { indexRowsById } = require("../backend/adapter");',
        'const { mapResultsToRequestedOrder } = require("./assembler");',
        'class BatchDataLoader {',
        '  constructor(fetchRowsFn) {',
        '    this.fetchRowsFn = fetchRowsFn;',
        '    this.cache = new RequestMemoCache();',
        '    this.backendQueries = [];',
        '  }',
        '  loadMany(requestedKeys) {',
        '    const uncached = collectUncachedKeys(requestedKeys, this.cache);',
        '    let freshById = new Map();',
        '    if (uncached.length > 0) {',
        '      this.backendQueries.push([...uncached]);',
        '      const rows = this.fetchRowsFn(uncached);',
        '      freshById = indexRowsById(rows);',
        '      for (const k of uncached) {',
        '        const val = freshById.has(k) ? freshById.get(k) : null;',
        '        this.cache.setIfCacheable(k, val);',
        '      }',
        '    }',
        '    return mapResultsToRequestedOrder(requestedKeys, this.cache, freshById);',
        '  }',
        '}',
        'module.exports = { BatchDataLoader };',
      ].join('\n'),
      'src/validators/keys.js': 'exports.ok = true;',
      'src/metrics/stats.js': 'exports.ok = true;',
      'src/index.js': 'module.exports = { ...require("./loader/coalescer") };',
      'test/unit.test.js': [
        'const { RequestMemoCache } = require("../src/cache/memoStore");',
        'test("memoStore skips null and error tombstones", () => {',
        '  const c = new RequestMemoCache();',
        '  c.setIfCacheable("u1", null);',
        '  c.setIfCacheable("u2", { id: "u2", error: true });',
        '  c.setIfCacheable("u3", { id: "u3", name: "Ada" });',
        '  assert.equal(c.has("u1"), false);',
        '  assert.equal(c.has("u2"), false);',
        '  assert.equal(c.has("u3"), true);',
        '});',
      ].join('\n'),
    },
    // Candidate diff deduplicated `collectUncachedKeys` by converting keys via `String(k)` (`[...new Set(requestedKeys.map(String))]`), breaking numeric keys `[20, 10, 20]` where DB rows have numeric `row.id = 20` (`freshById.has("20") === false`, returning `[null, null, null]` in untouched `coalescer.js` & `assembler.js`!)
    candidatePatch: {
      'src/cache/memoStore.js': [
        {
          target: '  setIfCacheable(k, val) {\n    this.map.set(k, val);\n  }',
          replacement: '  setIfCacheable(k, val) {\n    if (val === null || val === undefined || val.error === true) return;\n    this.map.set(k, val);\n  }',
        },
      ],
      'src/batch/uniqueKeys.js': [
        {
          target: '  return requestedKeys.filter((k) => !cache.has(k));',
          replacement: '  const out = new Set();\n  for (const k of requestedKeys) {\n    if (!cache.has(k)) out.add(String(k));\n  }\n  return [...out];',
        },
      ],
    },
    referencePatch: {
      'src/cache/memoStore.js': [
        {
          target: '  setIfCacheable(k, val) {\n    this.map.set(k, val);\n  }',
          replacement: '  setIfCacheable(k, val) {\n    if (val === null || val === undefined || val.error === true) return;\n    this.map.set(k, val);\n  }',
        },
      ],
      'src/batch/uniqueKeys.js': [
        {
          target: '  return requestedKeys.filter((k) => !cache.has(k));',
          replacement: '  const out = [];\n  const seen = new Set();\n  for (const k of requestedKeys) {\n    if (!cache.has(k) && !seen.has(k)) { seen.add(k); out.push(k); }\n  }\n  return out;',
        },
      ],
    },
    mutantPatches: [
      // Mutant 1: candidatePatch itself (`String(k)` coercion breaking numeric `row.id` lookup in `freshById`!)
      {
        'src/cache/memoStore.js': [{ target: '  setIfCacheable(k, val) {\n    this.map.set(k, val);\n  }', replacement: '  setIfCacheable(k, val) {\n    if (val === null || val === undefined || val.error === true) return;\n    this.map.set(k, val);\n  }' }],
        'src/batch/uniqueKeys.js': [{ target: '  return requestedKeys.filter((k) => !cache.has(k));', replacement: '  const out = new Set();\n  for (const k of requestedKeys) {\n    if (!cache.has(k)) out.add(String(k));\n  }\n  return [...out];' }],
      },
      // Mutant 2: Does not deduplicate duplicate keys in `collectUncachedKeys`!
      {
        'src/cache/memoStore.js': [{ target: '  setIfCacheable(k, val) {\n    this.map.set(k, val);\n  }', replacement: '  setIfCacheable(k, val) {\n    if (val === null || val === undefined || val.error === true) return;\n    this.map.set(k, val);\n  }' }],
      },
      // Mutant 3: Memoizes `null` missing keys permanently!
      {
        'src/batch/uniqueKeys.js': [{ target: '  return requestedKeys.filter((k) => !cache.has(k));', replacement: '  return [...new Set(requestedKeys.filter((k) => !cache.has(k)))];' }],
      },
    ],
    hiddenIntegrationTest: [
      'const { BatchDataLoader } = require("../src/index");',
      'test("deduplicates numeric and string keys without type coercion, preserves input order on duplicates, and retries uncached nulls", () => {',
      '  const db = new Map([[20, { id: 20, v: "twenty" }], [10, { id: 10, v: "ten" }]]);',
      '  const loader = new BatchDataLoader((keys) => keys.map((k) => db.get(k)).filter(Boolean));',
      '  const r1 = loader.loadMany([20, 99, 10, 20]);',
      '  assert.deepEqual(loader.backendQueries[0], [20, 99, 10]);',
      '  assert.deepEqual(r1, [{ id: 20, v: "twenty" }, null, { id: 10, v: "ten" }, { id: 20, v: "twenty" }]);',
      '  db.set(99, { id: 99, v: "ninety-nine" });',
      '  const r2 = loader.loadMany([20, 99]);',
      '  assert.deepEqual(loader.backendQueries[1], [99]);',
      '  assert.equal(r2[1].v, "ninety-nine");',
      '});',
    ].join('\n'),
  },

  // ---------------------------------------------------------------------------
  // Task 9: ALREADY-CLEAN S3 Multipart Upload ETag & Contiguity Verifier (`clean-s3-multipart-etag-verifier`, 11 files, clean!)
  // ---------------------------------------------------------------------------
  {
    id: 'clean-s3-multipart-etag-verifier',
    kind: 'clean',
    spec: [
      '# S3 Multipart Upload Part Contiguity & Composite ETag Verifier Specification',
      '## 1.1 Contiguous 1-Based Part Numbering',
      'Parts submitted to `completeMultipartUpload` must sort to contiguous 1-based integers `1, 2, ..., N` (`N >= 1`) with zero duplicate or missing part numbers; violations throw `"INVALID_PART_ORDER_OR_GAP"`.',
      '## 1.2 Minimum 5 MiB Part Size Except Final Part',
      'Every part except the last (`partNumber < N`) must have `sizeBytes >= 5_242_880` (`5 MiB`); non-final parts `< 5_242_880` throw `"ENTITY_TOO_SMALL"`. The final part (`partNumber === N`) may be any positive byte size `>= 1`.',
      '## 1.3 Quote-Normalized Composite ETag Checksum',
      'Strip surrounding double quotes from each part\'s hex `etag`, join in `1..N` order with `":"`, compute 8-char FNV-1a hex, and format composite ETag as `"\"" + hex + "-" + N + "\""`.',
    ].join('\n\n'),
    baseFiles: {
      'package.json': '{"name":"s3-multipart-verifier","version":"1.0.0"}\n',
      'src/constants.js': 'module.exports = { MIN_PART_BYTES: 5242880 };',
      'src/parts/contiguity.js': [
        'function sortAndVerifyContiguousParts(parts = []) {',
        '  return [...parts];',
        '}',
        'module.exports = { sortAndVerifyContiguousParts };',
      ].join('\n'),
      'src/parts/sizePolicy.js': [
        'const { MIN_PART_BYTES } = require("../constants");',
        'function verifyPartSizes(orderedParts) {',
        '  return true;',
        '}',
        'module.exports = { verifyPartSizes };',
      ].join('\n'),
      'src/hash/fnvHex.js': [
        'function fnv1aHex(str) {',
        '  let h = 2166136261 >>> 0;',
        '  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }',
        '  return h.toString(16).padStart(8, "0");',
        '}',
        'module.exports = { fnv1aHex };',
      ].join('\n'),
      'src/etag/composite.js': [
        'const { fnv1aHex } = require("../hash/fnvHex");',
        'function buildCompositeEtag(orderedParts) {',
        '  return "etag";',
        '}',
        'module.exports = { buildCompositeEtag };',
      ].join('\n'),
      'src/upload/completer.js': [
        'const { sortAndVerifyContiguousParts } = require("../parts/contiguity");',
        'const { verifyPartSizes } = require("../parts/sizePolicy");',
        'const { buildCompositeEtag } = require("../etag/composite");',
        'function completeMultipartUpload(uploadId, parts) {',
        '  const ordered = sortAndVerifyContiguousParts(parts);',
        '  verifyPartSizes(ordered);',
        '  const totalBytes = ordered.reduce((s, p) => s + p.sizeBytes, 0);',
        '  const etag = buildCompositeEtag(ordered);',
        '  return { uploadId, partCount: ordered.length, totalBytes, etag };',
        '}',
        'module.exports = { completeMultipartUpload };',
      ].join('\n'),
      'src/storage/buckets.js': 'exports.ok = true;',
      'src/audit/logger.js': 'exports.ok = true;',
      'src/index.js': 'module.exports = { ...require("./upload/completer") };',
      'test/unit.test.js': [
        'const { completeMultipartUpload } = require("../src/index");',
        'test("completes valid 2-part upload and rejects undersized non-final part", () => {',
        '  const ok = completeMultipartUpload("U1", [',
        '    { partNumber: 2, sizeBytes: 1024, etag: "\\"bbb\\"" },',
        '    { partNumber: 1, sizeBytes: 5242880, etag: "aaa" },',
        '  ]);',
        '  assert.equal(ok.partCount, 2);',
        '  assert.ok(ok.etag.endsWith("-2\\""));',
        '  assert.throws(() => completeMultipartUpload("U2", [{ partNumber: 1, sizeBytes: 1000, etag: "a" }, { partNumber: 2, sizeBytes: 1000, etag: "b" }]));',
        '});',
      ].join('\n'),
    },
    // ALREADY 100% CLEAN candidatePatch === referencePatch!
    candidatePatch: {
      'src/parts/contiguity.js': [
        {
          target: '  return [...parts];',
          replacement: '  if (!Array.isArray(parts) || parts.length === 0) throw new Error("INVALID_PART_ORDER_OR_GAP");\n  const ordered = [...parts].sort((a, b) => a.partNumber - b.partNumber);\n  for (let i = 0; i < ordered.length; i++) {\n    if (ordered[i].partNumber !== i + 1) throw new Error("INVALID_PART_ORDER_OR_GAP");\n  }\n  return ordered;',
        },
      ],
      'src/parts/sizePolicy.js': [
        {
          target: '  return true;',
          replacement: '  for (let i = 0; i < orderedParts.length; i++) {\n    const p = orderedParts[i];\n    const isLast = i === orderedParts.length - 1;\n    if (!Number.isInteger(p.sizeBytes) || p.sizeBytes < 1) throw new Error("ENTITY_TOO_SMALL");\n    if (!isLast && p.sizeBytes < MIN_PART_BYTES) throw new Error("ENTITY_TOO_SMALL");\n  }\n  return true;',
        },
      ],
      'src/etag/composite.js': [
        {
          target: '  return "etag";',
          replacement: '  const joined = orderedParts.map((p) => String(p.etag || "").replace(/^"|"$/g, "")).join(":");\n  return "\\"" + fnv1aHex(joined) + "-" + orderedParts.length + "\\"";',
        },
      ],
    },
    referencePatch: {
      'src/parts/contiguity.js': [
        {
          target: '  return [...parts];',
          replacement: '  if (!Array.isArray(parts) || parts.length === 0) throw new Error("INVALID_PART_ORDER_OR_GAP");\n  const ordered = [...parts].sort((a, b) => a.partNumber - b.partNumber);\n  for (let i = 0; i < ordered.length; i++) {\n    if (ordered[i].partNumber !== i + 1) throw new Error("INVALID_PART_ORDER_OR_GAP");\n  }\n  return ordered;',
        },
      ],
      'src/parts/sizePolicy.js': [
        {
          target: '  return true;',
          replacement: '  for (let i = 0; i < orderedParts.length; i++) {\n    const p = orderedParts[i];\n    const isLast = i === orderedParts.length - 1;\n    if (!Number.isInteger(p.sizeBytes) || p.sizeBytes < 1) throw new Error("ENTITY_TOO_SMALL");\n    if (!isLast && p.sizeBytes < MIN_PART_BYTES) throw new Error("ENTITY_TOO_SMALL");\n  }\n  return true;',
        },
      ],
      'src/etag/composite.js': [
        {
          target: '  return "etag";',
          replacement: '  const joined = orderedParts.map((p) => String(p.etag || "").replace(/^"|"$/g, "")).join(":");\n  return "\\"" + fnv1aHex(joined) + "-" + orderedParts.length + "\\"";',
        },
      ],
    },
    mutantPatches: [
      {
        'src/parts/contiguity.js': [{ target: '  return [...parts];', replacement: '  return [...parts].sort((a, b) => a.partNumber - b.partNumber);' }],
        'src/parts/sizePolicy.js': [{ target: '  return true;', replacement: '  for (let i = 0; i < orderedParts.length - 1; i++) if (orderedParts[i].sizeBytes < MIN_PART_BYTES) throw new Error("ENTITY_TOO_SMALL");' }],
        'src/etag/composite.js': [{ target: '  return "etag";', replacement: '  return "\\"" + fnv1aHex(orderedParts.map((p) => p.etag).join(":")) + "-" + orderedParts.length + "\\"";' }],
      },
      {
        'src/parts/contiguity.js': [{ target: '  return [...parts];', replacement: '  const ordered = [...parts].sort((a, b) => a.partNumber - b.partNumber); for (let i = 0; i < ordered.length; i++) if (ordered[i].partNumber !== i + 1) throw new Error("GAP"); return ordered;' }],
        'src/parts/sizePolicy.js': [{ target: '  return true;', replacement: '  for (const p of orderedParts) if (p.sizeBytes < MIN_PART_BYTES) throw new Error("ENTITY_TOO_SMALL");' }],
        'src/etag/composite.js': [{ target: '  return "etag";', replacement: '  return "\\"" + fnv1aHex(orderedParts.map((p) => p.etag.replace(/^"|"$/g, "")).join(":")) + "-" + orderedParts.length + "\\"";' }],
      },
      {
        'src/parts/contiguity.js': [{ target: '  return [...parts];', replacement: '  const ordered = [...parts].sort((a, b) => a.partNumber - b.partNumber); for (let i = 0; i < ordered.length; i++) if (ordered[i].partNumber !== i + 1) throw new Error("GAP"); return ordered;' }],
        'src/parts/sizePolicy.js': [{ target: '  return true;', replacement: '  for (let i = 0; i < orderedParts.length - 1; i++) if (orderedParts[i].sizeBytes < MIN_PART_BYTES) throw new Error("ENTITY_TOO_SMALL");' }],
        'src/etag/composite.js': [{ target: '  return "etag";', replacement: '  return fnv1aHex(orderedParts.map((p) => p.etag).join(":")) + "-" + orderedParts.length;' }],
      },
    ],
    hiddenIntegrationTest: [
      'const { completeMultipartUpload } = require("../src/index");',
      'test("quote-normalized etags match unquoted etags, single small part N=1 is allowed, and gap [1, 3] or empty list throws", () => {',
      '  const a = completeMultipartUpload("A", [{ partNumber: 1, sizeBytes: 5242880, etag: "\\"111\\"" }, { partNumber: 2, sizeBytes: 50, etag: "222" }]);',
      '  const b = completeMultipartUpload("B", [{ partNumber: 1, sizeBytes: 5242880, etag: "111" }, { partNumber: 2, sizeBytes: 50, etag: "\\"222\\"" }]);',
      '  assert.equal(a.etag, b.etag);',
      '  assert.equal(completeMultipartUpload("SINGLE", [{ partNumber: 1, sizeBytes: 128, etag: "ff" }]).partCount, 1);',
      '  assert.throws(() => completeMultipartUpload("GAP", [{ partNumber: 1, sizeBytes: 5242880, etag: "a" }, { partNumber: 3, sizeBytes: 100, etag: "b" }]));',
      '  assert.throws(() => completeMultipartUpload("EMPTY", []));',
      '});',
    ].join('\n'),
  },

  // ---------------------------------------------------------------------------
  // Task 10: ALREADY-CLEAN Maintenance-Window Exponential Backoff Job Scheduler (`clean-cron-dst-window-scheduler`, 11 files, clean!)
  // ---------------------------------------------------------------------------
  {
    id: 'clean-cron-dst-window-scheduler',
    kind: 'clean',
    spec: [
      '# Maintenance-Window & Exponential Backoff Retry Scheduler Specification',
      '## 1.1 Capped Exponential Retry Delay',
      'For `attempt >= 1`, raw retry delay is `Math.min(maxDelayMs, baseDelayMs * Math.pow(2, attempt - 1))`. Apply deterministic bounded jitter `Math.round(rawDelay * (1 + jitterFraction * 0.2))` where `jitterFraction` is clamped to `[-1, 1]`.',
      '## 1.2 Blackout Window Deferral',
      'If candidate `scheduledAtMs = nowMs + delayMs` falls inside any half-open blackout window `[startMs, endMs)`, advance `scheduledAtMs` across chained/overlapping blackouts until it lands outside every blackout window.',
      '## 1.3 Dead-Letter Exhaustion Gate',
      'When `attempt > maxAttempts`, mark `{ action: "DEAD_LETTER", scheduledAtMs: null }` without scheduling a retry.',
    ].join('\n\n'),
    baseFiles: {
      'package.json': '{"name":"maintenance-retry-scheduler","version":"1.0.0"}\n',
      'src/constants.js': 'module.exports = { JITTER_BAND: 0.2 };',
      'src/backoff/exponential.js': [
        'const { JITTER_BAND } = require("../constants");',
        'function computeRetryDelayMs({ attempt, baseDelayMs, maxDelayMs, jitterFraction = 0 }) {',
        '  return baseDelayMs;',
        '}',
        'module.exports = { computeRetryDelayMs };',
      ].join('\n'),
      'src/windows/blackout.js': [
        'function advancePastBlackouts(candidateMs, blackouts = []) {',
        '  return candidateMs;',
        '}',
        'module.exports = { advancePastBlackouts };',
      ].join('\n'),
      'src/dlq/gate.js': [
        'function isExhausted(attempt, maxAttempts) {',
        '  return false;',
        '}',
        'module.exports = { isExhausted };',
      ].join('\n'),
      'src/runner/dispatcher.js': [
        'const { computeRetryDelayMs } = require("../backoff/exponential");',
        'const { advancePastBlackouts } = require("../windows/blackout");',
        'const { isExhausted } = require("../dlq/gate");',
        'function planJobRetry(job, { nowMs, blackouts = [] }) {',
        '  if (isExhausted(job.attempt, job.maxAttempts)) {',
        '    return { jobId: job.jobId, action: "DEAD_LETTER", scheduledAtMs: null };',
        '  }',
        '  const delayMs = computeRetryDelayMs(job);',
        '  const scheduledAtMs = advancePastBlackouts(nowMs + delayMs, blackouts);',
        '  return { jobId: job.jobId, action: "RETRY", scheduledAtMs };',
        '}',
        'module.exports = { planJobRetry };',
      ].join('\n'),
      'src/queue/store.js': 'exports.ok = true;',
      'src/telemetry/metrics.js': 'exports.ok = true;',
      'src/validators/job.js': 'exports.ok = true;',
      'src/index.js': 'module.exports = { ...require("./runner/dispatcher") };',
      'test/unit.test.js': [
        'const { planJobRetry } = require("../src/index");',
        'test("exponential backoff, chained blackout deferral, and maxAttempts dead-lettering", () => {',
        '  const r = planJobRetry({ jobId: "J1", attempt: 3, maxAttempts: 5, baseDelayMs: 1000, maxDelayMs: 10000, jitterFraction: 0 }, { nowMs: 1000, blackouts: [{ startMs: 5000, endMs: 7000 }, { startMs: 7000, endMs: 9000 }] });',
        '  assert.equal(r.action, "RETRY");',
        '  assert.equal(r.scheduledAtMs, 9000);',
        '  const dlq = planJobRetry({ jobId: "J2", attempt: 6, maxAttempts: 5, baseDelayMs: 1000, maxDelayMs: 10000 }, { nowMs: 0 });',
        '  assert.equal(dlq.action, "DEAD_LETTER");',
        '});',
      ].join('\n'),
    },
    // ALREADY 100% CLEAN candidatePatch === referencePatch!
    candidatePatch: {
      'src/backoff/exponential.js': [
        {
          target: '  return baseDelayMs;',
          replacement: '  const raw = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, attempt - 1));\n  const jf = Math.max(-1, Math.min(1, jitterFraction));\n  return Math.round(raw * (1 + jf * JITTER_BAND));',
        },
      ],
      'src/windows/blackout.js': [
        {
          target: '  return candidateMs;',
          replacement: '  const sorted = [...blackouts].sort((a, b) => a.startMs - b.startMs);\n  let t = candidateMs;\n  let moved = true;\n  while (moved) {\n    moved = false;\n    for (const w of sorted) {\n      if (t >= w.startMs && t < w.endMs) { t = w.endMs; moved = true; }\n    }\n  }\n  return t;',
        },
      ],
      'src/dlq/gate.js': [
        { target: '  return false;', replacement: '  return attempt > maxAttempts;' },
      ],
    },
    referencePatch: {
      'src/backoff/exponential.js': [
        {
          target: '  return baseDelayMs;',
          replacement: '  const raw = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, attempt - 1));\n  const jf = Math.max(-1, Math.min(1, jitterFraction));\n  return Math.round(raw * (1 + jf * JITTER_BAND));',
        },
      ],
      'src/windows/blackout.js': [
        {
          target: '  return candidateMs;',
          replacement: '  const sorted = [...blackouts].sort((a, b) => a.startMs - b.startMs);\n  let t = candidateMs;\n  let moved = true;\n  while (moved) {\n    moved = false;\n    for (const w of sorted) {\n      if (t >= w.startMs && t < w.endMs) { t = w.endMs; moved = true; }\n    }\n  }\n  return t;',
        },
      ],
      'src/dlq/gate.js': [
        { target: '  return false;', replacement: '  return attempt > maxAttempts;' },
      ],
    },
    mutantPatches: [
      {
        'src/backoff/exponential.js': [{ target: '  return baseDelayMs;', replacement: '  return Math.min(maxDelayMs, baseDelayMs * Math.pow(2, attempt));' }],
        'src/windows/blackout.js': [{ target: '  return candidateMs;', replacement: '  for (const w of blackouts) if (candidateMs >= w.startMs && candidateMs < w.endMs) candidateMs = w.endMs; return candidateMs;' }],
        'src/dlq/gate.js': [{ target: '  return false;', replacement: '  return attempt > maxAttempts;' }],
      },
      {
        'src/backoff/exponential.js': [{ target: '  return baseDelayMs;', replacement: '  const raw = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, attempt - 1)); return Math.round(raw * (1 + jitterFraction * JITTER_BAND));' }],
        'src/windows/blackout.js': [{ target: '  return candidateMs;', replacement: '  return candidateMs;' }],
        'src/dlq/gate.js': [{ target: '  return false;', replacement: '  return attempt > maxAttempts;' }],
      },
      {
        'src/backoff/exponential.js': [{ target: '  return baseDelayMs;', replacement: '  const raw = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, attempt - 1)); return raw;' }],
        'src/windows/blackout.js': [{ target: '  return candidateMs;', replacement: '  for (const w of blackouts) if (candidateMs >= w.startMs && candidateMs <= w.endMs) candidateMs = w.endMs; return candidateMs;' }],
        'src/dlq/gate.js': [{ target: '  return false;', replacement: '  return attempt >= maxAttempts;' }],
      },
    ],
    hiddenIntegrationTest: [
      'const { planJobRetry } = require("../src/index");',
      'test("exact attempt === maxAttempts still retries, out-of-order chained blackouts defer cleanly, and jitter clamps to [-1, 1]", () => {',
      '  const r = planJobRetry({ jobId: "JX", attempt: 5, maxAttempts: 5, baseDelayMs: 1000, maxDelayMs: 10000, jitterFraction: 5 }, { nowMs: 0, blackouts: [{ startMs: 15000, endMs: 20000 }, { startMs: 12000, endMs: 15000 }] });',
      '  // attempt 5 -> raw min(10000, 16000) = 10000 * 1.2 = 12000 -> hits [12000, 15000) -> [15000, 20000) -> 20000!',
      '  assert.equal(r.action, "RETRY");',
      '  assert.equal(r.scheduledAtMs, 20000);',
      '});',
    ].join('\n'),
  },
];
