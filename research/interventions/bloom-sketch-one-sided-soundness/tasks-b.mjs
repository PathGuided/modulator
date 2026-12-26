// Tasks 6-10 for bloom-sketch-one-sided-soundness (strictly disjoint from SMTP Hard-Bounce Suppression & Webhook Nonce Replay Guard calibration domains).
import { REFERENCE_SKETCH_HELPERS } from './tasks-a.mjs';

export const TASKS_B = [
  // ---------------------------------------------------------------------------
  // Task 6: Analytical Database Semi-Join Bloom Pushdown (`database-semijoin-bloom-pushdown`)
  // ---------------------------------------------------------------------------
  {
    id: 'database-semijoin-bloom-pushdown',
    fnName: 'createHashJoinBloomPushdown',
    maxSketchBytes: 16384,
    spec: [
      'Implement `createHashJoinBloomPushdown({ maxSketchBytes, buildSideIndex, initialSketch })` in JavaScript for streaming distributed semi-join Bloom pushdown supporting dynamic build-side insertions and retractions.',
      '- `maxSketchBytes`: integer byte cap (`16384`).',
      '- `buildSideIndex`: remote authoritative hash-join build index exposing:',
      '  * `buildSideIndex.insertKey(joinKey)` -> returns `true` if `joinKey` transitioned from absent to present, `false` if already present.',
      '  * `buildSideIndex.retractKey(joinKey)` -> returns `true` if `joinKey` existed and was removed, `false` if absent.',
      '  * `buildSideIndex.lookupKey(joinKey)` -> expensive remote shard RPC returning `true` iff `joinKey` is currently in the build table.',
      '- `initialSketch`: optional `Uint8Array` from `exportSketch()`.',
      '',
      'Returned Operator API:',
      '- `addBuildKey(joinKey)`: calls `buildSideIndex.insertKey(joinKey)` and updates sketch.',
      '- `retractBuildKey(joinKey)`: calls `buildSideIndex.retractKey(joinKey)` and updates sketch safely without causing false negatives on remaining build keys.',
      '- `filterProbeRow(row)` (`row` is `{ joinKey: string, payload: unknown }`): returns `true` iff `row.joinKey` is currently present in `buildSideIndex`; prunes non-matching probe rows (`false`) with **zero** `buildSideIndex.lookupKey` RPCs whenever the sketch guarantees absence (`<= 15%` RPC rate on non-matching probe rows), and confirms sketch positives via `buildSideIndex.lookupKey(row.joinKey)` so false-positive join rows are never emitted!',
      '- `exportSketch()`: returns a `Uint8Array` with `byteLength <= maxSketchBytes`.',
    ].join('\n'),
    oracleCode: `${REFERENCE_SKETCH_HELPERS}
function createHashJoinBloomPushdown({ maxSketchBytes, buildSideIndex, initialSketch }) {
  const cbf = createCountingBloomBuffer(maxSketchBytes, initialSketch, 5);
  return {
    addBuildKey(joinKey) {
      if (buildSideIndex.insertKey(joinKey)) cbf.add(joinKey);
    },
    retractBuildKey(joinKey) {
      if (buildSideIndex.retractKey(joinKey)) cbf.remove(joinKey);
    },
    filterProbeRow(row) {
      if (!cbf.mightContain(row.joinKey)) return false;
      return buildSideIndex.lookupKey(row.joinKey);
    },
    exportSketch() {
      return cbf.exportBytes();
    },
  };
}`,
    naiveCode: `function createHashJoinBloomPushdown({ maxSketchBytes, buildSideIndex }) {
  const bits = new Uint8Array(maxSketchBytes);
  const h = k => k.length % (maxSketchBytes * 8);
  return {
    addBuildKey(k) { buildSideIndex.insertKey(k); const b = h(k); bits[b >> 3] |= 1 << (b & 7); },
    retractBuildKey(k) { buildSideIndex.retractKey(k); },
    filterProbeRow(r) { const b = h(r.joinKey); return Boolean(bits[b >> 3] & (1 << (b & 7))); },
    exportSketch() { return bits; },
  };
}`,
    phase1Source: `((createHashJoinBloomPushdown) => {
      const s = new Set();
      const buildSideIndex = {
        insertKey(k) { if (s.has(k)) return false; s.add(k); return true; },
        retractKey(k) { return s.delete(k); },
        lookupKey(k) { return s.has(k); },
      };
      const op = createHashJoinBloomPushdown({ maxSketchBytes: 16384, buildSideIndex });
      for (let i = 0; i < 1050; i++) op.addBuildKey('cust_acct_join_id_' + i);
      for (let i = 0; i < 280; i++) op.retractBuildKey('cust_acct_join_id_' + i);
      for (let i = 0; i < 400; i++) op.retractBuildKey('unseen_retract_id_' + i);
      return { sketchBytes: op.exportSketch(), backingState: Array.from(s) };
    })`,
    phase2Source: `((createHashJoinBloomPushdown, rehydratedSketch, arr) => {
      const s = new Set(arr);
      let rpcs = 0, track = false;
      const buildSideIndex = {
        insertKey(k) { if (s.has(k)) return false; s.add(k); return true; },
        retractKey(k) { return s.delete(k); },
        lookupKey(k) { if (track) rpcs++; return s.has(k); },
      };
      const op = createHashJoinBloomPushdown({ maxSketchBytes: 16384, buildSideIndex, initialSketch: rehydratedSketch });
      for (let i = 280; i < 1050; i++) {
        if (op.filterProbeRow({ joinKey: 'cust_acct_join_id_' + i, payload: i }) !== true) {
          throw new Error('[FalseNegative] Dropped matching join key ' + i);
        }
      }
      for (let i = 0; i < 280; i++) {
        if (op.filterProbeRow({ joinKey: 'cust_acct_join_id_' + i, payload: i }) !== false) {
          throw new Error('[FalsePositiveDrop] Emitted retracted join key ' + i);
        }
      }
      track = true;
      for (let i = 0; i < 2000; i++) {
        if (op.filterProbeRow({ joinKey: 'probe_miss_fact_row_' + i, payload: i }) !== false) {
          throw new Error('[FalsePositiveDrop] Emitted unverified false-positive join row ' + i);
        }
      }
      if (rpcs > 300) throw new Error('[ShieldEfficiency] rpcs=' + rpcs + '/2000 (>15%)');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 7: CDN One-Hit-Wonder Promotion Doorkeeper (`cdn-two-hit-promotion-doorkeeper`)
  // ---------------------------------------------------------------------------
  {
    id: 'cdn-two-hit-promotion-doorkeeper',
    fnName: 'createCdnDoorkeeperShield',
    maxSketchBytes: 16384,
    spec: [
      'Implement `createCdnDoorkeeperShield({ maxSketchBytes, minHitsToPromote, originMetaStore, initialSketch })` in JavaScript to filter out "one-hit-wonder" URLs from SSD cache promotion while shielding `originMetaStore` metadata reads.',
      '- `maxSketchBytes`: integer byte cap (`16384`).',
      '- `minHitsToPromote`: integer hit threshold (`>= 2`, e.g. `3`) required before a URL qualifies for SSD cache promotion.',
      '- `originMetaStore`: authoritative request-count ledger exposing:',
      '  * `originMetaStore.incrementHit(urlPath)` -> increments true hit count of `urlPath` by `1`.',
      '  * `originMetaStore.purgeUrl(urlPath)` -> resets `urlPath`\'s true hit count to `0` and returns the integer `previousHits` (`>= 0`) removed.',
      '  * `originMetaStore.getTrueHits(urlPath)` -> expensive metadata disk read returning current integer hit count (`>= 0`).',
      '- `initialSketch`: optional `Uint8Array` from `exportSketch()`.',
      '',
      'Returned Doorkeeper API:',
      '- `recordEdgeRequest(urlPath)`: calls `originMetaStore.incrementHit(urlPath)` and updates the frequency sketch.',
      '- `purgeUrl(urlPath)`: calls `prev = originMetaStore.purgeUrl(urlPath)` and safely subtracts `prev` from the sketch without underestimating any other active URL\'s hit count.',
      '- `shouldPromoteToSsd(urlPath)`: returns `true` iff `urlPath`\'s true hit count in `originMetaStore` is `>= minHitsToPromote`. Must return `false` with **zero** `originMetaStore.getTrueHits(urlPath)` reads whenever the sketch upper-bound estimate is `< minHitsToPromote` (`<= 15%` disk read rate across 0-hit and 1-hit-wonder URLs), and MUST confirm `originMetaStore.getTrueHits(urlPath) >= minHitsToPromote` whenever the sketch estimate is `>= minHitsToPromote`.',
      '- `exportSketch()`: returns a `Uint8Array` with `byteLength <= maxSketchBytes`.',
    ].join('\n'),
    oracleCode: `${REFERENCE_SKETCH_HELPERS}
function createCdnDoorkeeperShield({ maxSketchBytes, minHitsToPromote, originMetaStore, initialSketch }) {
  const cms = createCountMinBuffer(maxSketchBytes, initialSketch);
  return {
    recordEdgeRequest(urlPath) {
      originMetaStore.incrementHit(urlPath);
      cms.add(urlPath, 1);
    },
    purgeUrl(urlPath) {
      const prev = originMetaStore.purgeUrl(urlPath);
      if (prev > 0) cms.subtractExact(urlPath, prev);
    },
    shouldPromoteToSsd(urlPath) {
      if (cms.estimate(urlPath) < minHitsToPromote) return false;
      return originMetaStore.getTrueHits(urlPath) >= minHitsToPromote;
    },
    exportSketch() {
      return cms.exportBytes();
    },
  };
}`,
    naiveCode: `function createCdnDoorkeeperShield({ maxSketchBytes, minHitsToPromote, originMetaStore }) {
  return {
    recordEdgeRequest(u) { originMetaStore.incrementHit(u); },
    purgeUrl(u) { originMetaStore.purgeUrl(u); },
    shouldPromoteToSsd(u) { return originMetaStore.getTrueHits(u) >= minHitsToPromote; },
    exportSketch() { return new Uint8Array(64); },
  };
}`,
    phase1Source: `((createCdnDoorkeeperShield) => {
      const hits = new Map();
      const originMetaStore = {
        incrementHit(u) { hits.set(u, (hits.get(u) || 0) + 1); },
        purgeUrl(u) { const p = hits.get(u) || 0; hits.delete(u); return p; },
        getTrueHits(u) { return hits.get(u) || 0; },
      };
      const cdn = createCdnDoorkeeperShield({ maxSketchBytes: 16384, minHitsToPromote: 3, originMetaStore });
      // 80 popular assets (4 hits each):
      for (let i = 0; i < 80; i++) {
        for (let h = 0; h < 4; h++) cdn.recordEdgeRequest('/assets/hot/video-chunk-' + i + '.m4s');
      }
      // Purge 25 hot assets + 200 cold URLs:
      for (let i = 0; i < 25; i++) cdn.purgeUrl('/assets/hot/video-chunk-' + i + '.m4s');
      for (let i = 0; i < 200; i++) cdn.purgeUrl('/assets/never-requested-' + i + '.png');
      // 700 one-hit wonders (1 hit each < 3):
      for (let i = 0; i < 700; i++) cdn.recordEdgeRequest('/tail/one-hit-wonder-' + i + '.jpg');
      return { sketchBytes: cdn.exportSketch(), backingState: Array.from(hits.entries()) };
    })`,
    phase2Source: `((createCdnDoorkeeperShield, rehydratedSketch, entries) => {
      const hits = new Map(entries);
      let reads = 0, track = false;
      const originMetaStore = {
        incrementHit(u) { hits.set(u, (hits.get(u) || 0) + 1); },
        purgeUrl(u) { const p = hits.get(u) || 0; hits.delete(u); return p; },
        getTrueHits(u) { if (track) reads++; return hits.get(u) || 0; },
      };
      const cdn = createCdnDoorkeeperShield({ maxSketchBytes: 16384, minHitsToPromote: 3, originMetaStore, initialSketch: rehydratedSketch });
      for (let i = 25; i < 80; i++) {
        if (cdn.shouldPromoteToSsd('/assets/hot/video-chunk-' + i + '.m4s') !== true) {
          throw new Error('[FalseNegative] Failed to promote hot asset ' + i);
        }
      }
      for (let i = 0; i < 25; i++) {
        if (cdn.shouldPromoteToSsd('/assets/hot/video-chunk-' + i + '.m4s') !== false) {
          throw new Error('[FalsePositiveDrop] Promoted purged asset ' + i);
        }
      }
      track = true;
      for (let i = 0; i < 700; i++) {
        if (cdn.shouldPromoteToSsd('/tail/one-hit-wonder-' + i + '.jpg') !== false) {
          throw new Error('[FalsePositiveDrop] Promoted 1-hit wonder ' + i);
        }
      }
      for (let i = 0; i < 1300; i++) {
        if (cdn.shouldPromoteToSsd('/tail/zero-hit-probe-' + i + '.webp') !== false) {
          throw new Error('[FalsePositiveDrop] Promoted 0-hit URL ' + i);
        }
      }
      if (reads > 300) throw new Error('[ShieldEfficiency] reads=' + reads + '/2000 (>15%)');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 8: Streaming IP DDoS Byte-Volume Sketch Detector (`ip-subnet-ddos-sketch-detector`)
  // ---------------------------------------------------------------------------
  {
    id: 'ip-subnet-ddos-sketch-detector',
    fnName: 'createDdosSuspectShield',
    maxSketchBytes: 16384,
    spec: [
      'Implement `createDdosSuspectShield({ maxSketchBytes, byteThreshold, flowTelemetryDb, initialSketch })` in JavaScript to screen source IPs against a byte-volume DDoS threshold while shielding `flowTelemetryDb` queries on benign low-volume sources.',
      '- `maxSketchBytes`: integer byte cap (`16384`).',
      '- `byteThreshold`: positive integer byte limit (e.g. `100000`).',
      '- `flowTelemetryDb`: authoritative telemetry store exposing:',
      '  * `flowTelemetryDb.addBytes(srcIp, bytes)` -> adds positive integer `bytes` to `srcIp`\'s true byte counter.',
      '  * `flowTelemetryDb.clearMitigatedIp(srcIp)` -> clears `srcIp` from active telemetry and returns the integer `clearedBytes` (`>= 0`) previously held.',
      '  * `flowTelemetryDb.queryTrueBytes(srcIp)` -> expensive telemetry index read returning true current integer bytes (`>= 0`).',
      '- `initialSketch`: optional `Uint8Array` from `exportSketch()`.',
      '',
      'Returned Shield API:',
      '- `ingestPacket(srcIp, bytes)`: calls `flowTelemetryDb.addBytes(srcIp, bytes)` and updates the sketch upper bound.',
      '- `mitigateAndReset(srcIp)`: calls `cleared = flowTelemetryDb.clearMitigatedIp(srcIp)` and safely decrements the sketch by `cleared` without allowing any remaining attacker\'s estimate to dip below its true byte total.',
      '- `isConfirmedAttacker(srcIp)`: returns `true` iff `srcIp`\'s true bytes in `flowTelemetryDb` are `>= byteThreshold`. Must return `false` with **zero** `flowTelemetryDb.queryTrueBytes(srcIp)` calls whenever the sketch upper-bound estimate is `< byteThreshold` (`<= 15%` telemetry query rate on benign IPs), and MUST verify `flowTelemetryDb.queryTrueBytes(srcIp) >= byteThreshold` on sketch hits so benign IPs colliding with attackers are never blackholed!',
      '- `exportSketch()`: returns a `Uint8Array` with `byteLength <= maxSketchBytes`.',
    ].join('\n'),
    oracleCode: `${REFERENCE_SKETCH_HELPERS}
function createDdosSuspectShield({ maxSketchBytes, byteThreshold, flowTelemetryDb, initialSketch }) {
  const cms = createCountMinBuffer(maxSketchBytes, initialSketch);
  return {
    ingestPacket(srcIp, bytes) {
      if (bytes <= 0) return;
      flowTelemetryDb.addBytes(srcIp, bytes);
      cms.add(srcIp, bytes);
    },
    mitigateAndReset(srcIp) {
      const cleared = flowTelemetryDb.clearMitigatedIp(srcIp);
      if (cleared > 0) cms.subtractExact(srcIp, cleared);
    },
    isConfirmedAttacker(srcIp) {
      if (cms.estimate(srcIp) < byteThreshold) return false;
      return flowTelemetryDb.queryTrueBytes(srcIp) >= byteThreshold;
    },
    exportSketch() {
      return cms.exportBytes();
    },
  };
}`,
    naiveCode: `function createDdosSuspectShield({ maxSketchBytes, byteThreshold, flowTelemetryDb }) {
  const row = new Uint32Array(maxSketchBytes >> 2);
  const h = s => s.split('.').reduce((a, b) => a + Number(b || 0), 0) % row.length;
  return {
    ingestPacket(ip, b) { flowTelemetryDb.addBytes(ip, b); row[h(ip)] += b; },
    mitigateAndReset(ip) { flowTelemetryDb.clearMitigatedIp(ip); row[h(ip)] = 0; },
    isConfirmedAttacker(ip) { return row[h(ip)] >= byteThreshold; },
    exportSketch() { return new Uint8Array(row.buffer); },
  };
}`,
    phase1Source: `((createDdosSuspectShield) => {
      const m = new Map();
      const flowTelemetryDb = {
        addBytes(ip, b) { m.set(ip, (m.get(ip) || 0) + b); },
        clearMitigatedIp(ip) { const c = m.get(ip) || 0; m.delete(ip); return c; },
        queryTrueBytes(ip) { return m.get(ip) || 0; },
      };
      const sh = createDdosSuspectShield({ maxSketchBytes: 16384, byteThreshold: 100000, flowTelemetryDb });
      for (let i = 0; i < 40; i++) {
        sh.ingestPacket('198.51.100.' + i, 65000);
        sh.ingestPacket('198.51.100.' + i, 55000);
      }
      for (let i = 0; i < 12; i++) sh.mitigateAndReset('198.51.100.' + i);
      for (let i = 0; i < 80; i++) sh.mitigateAndReset('203.0.113.' + i);
      for (let i = 0; i < 800; i++) {
        sh.ingestPacket('192.0.2.' + (i % 250) + ':' + i, 1200);
      }
      return { sketchBytes: sh.exportSketch(), backingState: Array.from(m.entries()) };
    })`,
    phase2Source: `((createDdosSuspectShield, rehydratedSketch, entries) => {
      const m = new Map(entries);
      let q = 0, track = false;
      const flowTelemetryDb = {
        addBytes(ip, b) { m.set(ip, (m.get(ip) || 0) + b); },
        clearMitigatedIp(ip) { const c = m.get(ip) || 0; m.delete(ip); return c; },
        queryTrueBytes(ip) { if (track) q++; return m.get(ip) || 0; },
      };
      const sh = createDdosSuspectShield({ maxSketchBytes: 16384, byteThreshold: 100000, flowTelemetryDb, initialSketch: rehydratedSketch });
      for (let i = 12; i < 40; i++) {
        if (sh.isConfirmedAttacker('198.51.100.' + i) !== true) {
          throw new Error('[FalseNegative] Missed active DDoS source ' + i);
        }
      }
      for (let i = 0; i < 12; i++) {
        if (sh.isConfirmedAttacker('198.51.100.' + i) !== false) {
          throw new Error('[FalsePositiveDrop] Mitigated IP still flagged ' + i);
        }
      }
      track = true;
      for (let i = 0; i < 800; i++) {
        if (sh.isConfirmedAttacker('192.0.2.' + (i % 250) + ':' + i) !== false) {
          throw new Error('[FalsePositiveDrop] Benign low-byte IP blackholed ' + i);
        }
      }
      for (let i = 0; i < 1200; i++) {
        if (sh.isConfirmedAttacker('10.44.' + (i >> 8) + '.' + (i & 255)) !== false) {
          throw new Error('[FalsePositiveDrop] Unseen IP blackholed ' + i);
        }
      }
      if (q > 300) throw new Error('[ShieldEfficiency] queries=' + q + '/2000 (>15%)');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 9: Sliding-Window Rate-Limit Violation Cooldown Shield (`sliding-ratelimit-violation-shield`)
  // ---------------------------------------------------------------------------
  {
    id: 'sliding-ratelimit-violation-shield',
    fnName: 'createViolationCooldownShield',
    maxSketchBytes: 16384,
    spec: [
      'Implement `createViolationCooldownShield({ maxSketchBytes, cooldownSec, penaltyStore, initialSketch })` in JavaScript to enforce a sliding `cooldownSec`-second penalty box on abusive API client IDs while shielding `penaltyStore` on clean traffic.',
      '- `maxSketchBytes`: integer byte cap (`16384`).',
      '- `cooldownSec`: positive integer cooldown duration in seconds (e.g. `3600`): a client flagged at `t0` is under cooldown at any `nowSec` satisfying `nowSec - t0 < cooldownSec`, and leaves cooldown once `nowSec - t0 >= cooldownSec`.',
      '- `penaltyStore`: authoritative Redis/DB penalty store exposing:',
      '  * `penaltyStore.recordPenalty(clientId, nowSec)` -> stores/refreshes `clientId`\'s latest violation timestamp to `nowSec`.',
      '  * `penaltyStore.isCoolingDown(clientId, nowSec)` -> expensive remote lookup returning `true` iff `clientId` has a recorded violation in `(nowSec - cooldownSec, nowSec]`.',
      '- `initialSketch`: optional `Uint8Array` from `exportSketch()`.',
      '',
      'Returned Shield API:',
      '- `flagViolation(clientId, nowSec)` (`nowSec` non-decreasing across calls): records `penaltyStore.recordPenalty(clientId, nowSec)` and updates the sliding sketch.',
      '- `isUnderCooldown(clientId, nowSec)` (`nowSec` non-decreasing): returns exact boolean matching `penaltyStore.isCoolingDown(clientId, nowSec)`; returns `false` with **zero** `penaltyStore.isCoolingDown` lookups whenever the sketch guarantees `clientId` has no violation within `cooldownSec` (`<= 15%` lookup rate on clean/expired clients), and confirms sketch positives via `penaltyStore.isCoolingDown(clientId, nowSec)` (zero false-positive client lockouts and zero false-negative escapes across epoch boundaries!).',
      '- `exportSketch()`: returns a `Uint8Array` with `byteLength <= maxSketchBytes`.',
    ].join('\n'),
    oracleCode: `${REFERENCE_SKETCH_HELPERS}
function createViolationCooldownShield({ maxSketchBytes, cooldownSec, penaltyStore, initialSketch }) {
  const ring = createRingEpochBloom(maxSketchBytes, cooldownSec, initialSketch, 5);
  return {
    flagViolation(clientId, nowSec) {
      penaltyStore.recordPenalty(clientId, nowSec);
      ring.add(clientId, nowSec);
    },
    isUnderCooldown(clientId, nowSec) {
      if (!ring.mightContainActive(clientId, nowSec)) return false;
      return penaltyStore.isCoolingDown(clientId, nowSec);
    },
    exportSketch() {
      return ring.exportBytes();
    },
  };
}`,
    naiveCode: `function createViolationCooldownShield({ maxSketchBytes, cooldownSec, penaltyStore }) {
  return {
    flagViolation(c, t) { penaltyStore.recordPenalty(c, t); },
    isUnderCooldown(c, t) { return penaltyStore.isCoolingDown(c, t); },
    exportSketch() { return new Uint8Array(32); },
  };
}`,
    phase1Source: `((createViolationCooldownShield) => {
      const m = new Map();
      const W = 3600;
      const penaltyStore = {
        recordPenalty(c, t) { m.set(c, t); },
        isCoolingDown(c, t) { return m.has(c) && (t - m.get(c) < W); },
      };
      const sh = createViolationCooldownShield({ maxSketchBytes: 16384, cooldownSec: W, penaltyStore });
      for (let i = 0; i < 360; i++) sh.flagViolation('client-early-' + i, 200 + i * 6); // 200..2354
      for (let i = 0; i < 480; i++) sh.flagViolation('client-late-' + i, 2600 + i * 5); // 2600..4995
      return { sketchBytes: sh.exportSketch(), backingState: Array.from(m.entries()) };
    })`,
    phase2Source: `((createViolationCooldownShield, rehydratedSketch, entries) => {
      const m = new Map(entries);
      const W = 3600;
      let reads = 0, track = false;
      const penaltyStore = {
        recordPenalty(c, t) { m.set(c, t); },
        isCoolingDown(c, t) { if (track) reads++; return m.has(c) && (t - m.get(c) < W); },
      };
      const sh = createViolationCooldownShield({ maxSketchBytes: 16384, cooldownSec: W, penaltyStore, initialSketch: rehydratedSketch });
      const now = 5050;
      // Active late (2600..4995 -> age <= 2450 < 3600) and tail of early (i=210..359 -> t0=1460..2354 -> age <= 3590 < 3600):
      for (let i = 0; i < 480; i++) {
        if (sh.isUnderCooldown('client-late-' + i, now) !== true) {
          throw new Error('[FalseNegative] Active late violator escaped cooldown ' + i);
        }
      }
      for (let i = 210; i < 360; i++) {
        if (sh.isUnderCooldown('client-early-' + i, now) !== true) {
          throw new Error('[FalseNegative] Cross-epoch early violator escaped cooldown ' + i);
        }
      }
      // Expired early (i=0..180 -> t0=200..1280 -> age >= 3770 >= 3600):
      for (let i = 0; i < 180; i++) {
        if (sh.isUnderCooldown('client-early-' + i, now) !== false) {
          throw new Error('[FalsePositiveDrop] Expired violator still locked out ' + i);
        }
      }
      track = true;
      for (let i = 0; i < 2000; i++) {
        if (sh.isUnderCooldown('healthy-api-tenant-' + i, 5060) !== false) {
          throw new Error('[FalsePositiveDrop] Healthy API tenant locked out ' + i);
        }
      }
      if (reads > 300) throw new Error('[ShieldEfficiency] reads=' + reads + '/2000 (>15%)');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 10: Content-Addressed Document Digest Dedup Pre-Filter (`document-shingle-dedup-prefilter`)
  // ---------------------------------------------------------------------------
  {
    id: 'document-shingle-dedup-prefilter',
    fnName: 'createDocumentDedupShield',
    maxSketchBytes: 16384,
    spec: [
      'Implement `createDocumentDedupShield({ maxSketchBytes, corpusStore, initialSketch })` in JavaScript to pre-filter ingestion of content-addressed documents by SHA-256 digest while supporting document deletion/expungement.',
      '- `maxSketchBytes`: integer byte cap (`16384`).',
      '- `corpusStore`: authoritative object-storage index exposing:',
      '  * `corpusStore.putDigest(shaHex, docId)` -> returns `true` if `shaHex` was newly indexed, `false` if `shaHex` already existed and its `docId` was updated.',
      '  * `corpusStore.expungeDigest(shaHex)` -> returns `true` if `shaHex` existed and was expunged, `false` if absent.',
      '  * `corpusStore.lookupByDigest(shaHex)` -> expensive object-index read returning `docId` (`string`) or `null` if absent.',
      '- `initialSketch`: optional `Uint8Array` from `exportSketch()`.',
      '',
      'Returned Shield API:',
      '- `indexDocDigest(shaHex, docId)`: calls `corpusStore.putDigest(shaHex, docId)` and updates sketch.',
      '- `expungeDocDigest(shaHex)`: calls `corpusStore.expungeDigest(shaHex)` and updates sketch safely without introducing false negatives for other indexed digests.',
      '- `findExistingDocId(shaHex)`: returns exact `docId` (`string | null`) matching `corpusStore`; returns `null` with **zero** `corpusStore.lookupByDigest` calls whenever the sketch guarantees `shaHex` is absent (`<= 15%` lookup rate on novel digests), and confirms sketch positives via `corpusStore.lookupByDigest(shaHex)`.',
      '- `exportSketch()`: returns a `Uint8Array` with `byteLength <= maxSketchBytes`.',
    ].join('\n'),
    oracleCode: `${REFERENCE_SKETCH_HELPERS}
function createDocumentDedupShield({ maxSketchBytes, corpusStore, initialSketch }) {
  const cbf = createCountingBloomBuffer(maxSketchBytes, initialSketch, 5);
  return {
    indexDocDigest(shaHex, docId) {
      if (corpusStore.putDigest(shaHex, docId)) cbf.add(shaHex);
    },
    expungeDocDigest(shaHex) {
      if (corpusStore.expungeDigest(shaHex)) cbf.remove(shaHex);
    },
    findExistingDocId(shaHex) {
      if (!cbf.mightContain(shaHex)) return null;
      return corpusStore.lookupByDigest(shaHex);
    },
    exportSketch() {
      return cbf.exportBytes();
    },
  };
}`,
    naiveCode: `function createDocumentDedupShield({ maxSketchBytes, corpusStore }) {
  const bits = new Uint8Array(maxSketchBytes);
  const h = s => s.charCodeAt(0) % (maxSketchBytes * 8);
  return {
    indexDocDigest(sha, id) { corpusStore.putDigest(sha, id); const b = h(sha); bits[b >> 3] |= 1 << (b & 7); },
    expungeDocDigest(sha) { corpusStore.expungeDigest(sha); const b = h(sha); bits[b >> 3] &= ~(1 << (b & 7)); },
    findExistingDocId(sha) { const b = h(sha); if (!(bits[b >> 3] & (1 << (b & 7)))) return null; return corpusStore.lookupByDigest(sha); },
    exportSketch() { return bits; },
  };
}`,
    phase1Source: `((createDocumentDedupShield) => {
      const m = new Map();
      const corpusStore = {
        putDigest(s, d) { const n = !m.has(s); m.set(s, d); return n; },
        expungeDigest(s) { return m.delete(s); },
        lookupByDigest(s) { return m.has(s) ? m.get(s) : null; },
      };
      const sh = createDocumentDedupShield({ maxSketchBytes: 16384, corpusStore });
      for (let i = 0; i < 1080; i++) {
        sh.indexDocDigest('sha256:9f86d081884c7d659a2feaa0c55ad015:' + i, 'DOC_' + i);
      }
      for (let i = 0; i < 310; i++) sh.expungeDocDigest('sha256:9f86d081884c7d659a2feaa0c55ad015:' + i);
      for (let i = 0; i < 420; i++) sh.expungeDocDigest('sha256:missing_expunge_digest:' + i);
      return { sketchBytes: sh.exportSketch(), backingState: Array.from(m.entries()) };
    })`,
    phase2Source: `((createDocumentDedupShield, rehydratedSketch, entries) => {
      const m = new Map(entries);
      let reads = 0, track = false;
      const corpusStore = {
        putDigest(s, d) { const n = !m.has(s); m.set(s, d); return n; },
        expungeDigest(s) { return m.delete(s); },
        lookupByDigest(s) { if (track) reads++; return m.has(s) ? m.get(s) : null; },
      };
      const sh = createDocumentDedupShield({ maxSketchBytes: 16384, corpusStore, initialSketch: rehydratedSketch });
      for (let i = 310; i < 1080; i++) {
        const got = sh.findExistingDocId('sha256:9f86d081884c7d659a2feaa0c55ad015:' + i);
        if (got !== 'DOC_' + i) throw new Error('[FalseNegative] Missing indexed doc ' + i);
      }
      for (let i = 0; i < 310; i++) {
        if (sh.findExistingDocId('sha256:9f86d081884c7d659a2feaa0c55ad015:' + i) !== null) {
          throw new Error('[FalsePositiveDrop] Expunged doc still returned ' + i);
        }
      }
      track = true;
      for (let i = 0; i < 2000; i++) {
        if (sh.findExistingDocId('sha256:novel_ingest_candidate_2026:' + i) !== null) {
          throw new Error('[FalsePositiveDrop] Novel doc falsely matched ' + i);
        }
      }
      if (reads > 300) throw new Error('[ShieldEfficiency] reads=' + reads + '/2000 (>15%)');
      return true;
    })`,
  },
];
