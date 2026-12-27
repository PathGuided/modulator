// Tasks 1-5 for bloom-sketch-one-sided-soundness (strictly disjoint from SMTP Hard-Bounce Suppression & Webhook Nonce Replay Guard calibration domains).

export const REFERENCE_SKETCH_HELPERS = `
function kmHashPair(str) {
  const s = String(str);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + (i * 0x9e37);
    h2 = Math.imul(h2 ^ (h2 >>> 15), 0x85ebca6b);
  }
  h1 = (h1 ^ (h1 >>> 16)) >>> 0;
  h2 = ((h2 ^ (h2 >>> 13)) | 1) >>> 0;
  return [h1, h2];
}

function createCountingBloomBuffer(maxBytes, initialSketch, k = 5) {
  const numCounters = Math.floor(maxBytes / 2);
  const raw = new Uint8Array(numCounters * 2);
  if (initialSketch && initialSketch.byteLength === raw.byteLength) {
    raw.set(initialSketch);
  }
  const counters = new Uint16Array(raw.buffer);
  return {
    add(key) {
      const [h1, h2] = kmHashPair(key);
      for (let i = 0; i < k; i++) {
        const idx = ((h1 + Math.imul(i, h2)) >>> 0) % numCounters;
        if (counters[idx] < 0xffff) counters[idx]++;
      }
    },
    remove(key) {
      const [h1, h2] = kmHashPair(key);
      for (let i = 0; i < k; i++) {
        const idx = ((h1 + Math.imul(i, h2)) >>> 0) % numCounters;
        if (counters[idx] > 0 && counters[idx] < 0xffff) counters[idx]--;
      }
    },
    mightContain(key) {
      const [h1, h2] = kmHashPair(key);
      for (let i = 0; i < k; i++) {
        const idx = ((h1 + Math.imul(i, h2)) >>> 0) % numCounters;
        if (counters[idx] === 0) return false;
      }
      return true;
    },
    exportBytes() {
      return new Uint8Array(raw);
    },
  };
}

function createCountMinBuffer(maxBytes, initialSketch) {
  const rows = 4;
  const cols = Math.floor(maxBytes / (rows * 4));
  const raw = new Uint8Array(rows * cols * 4);
  if (initialSketch && initialSketch.byteLength === raw.byteLength) {
    raw.set(initialSketch);
  }
  const table = new Uint32Array(raw.buffer);
  return {
    add(key, delta) {
      if (delta <= 0) return;
      const [h1, h2] = kmHashPair(key);
      for (let r = 0; r < rows; r++) {
        const col = ((h1 + Math.imul(r + 1, h2)) >>> 0) % cols;
        const pos = r * cols + col;
        const next = table[pos] + delta;
        table[pos] = next > 0xffffffff ? 0xffffffff : next;
      }
    },
    subtractExact(key, amount) {
      if (amount <= 0) return;
      const [h1, h2] = kmHashPair(key);
      for (let r = 0; r < rows; r++) {
        const col = ((h1 + Math.imul(r + 1, h2)) >>> 0) % cols;
        const pos = r * cols + col;
        if (table[pos] < 0xffffffff) {
          table[pos] = table[pos] > amount ? table[pos] - amount : 0;
        }
      }
    },
    estimate(key) {
      const [h1, h2] = kmHashPair(key);
      let minVal = 0xffffffff;
      for (let r = 0; r < rows; r++) {
        const col = ((h1 + Math.imul(r + 1, h2)) >>> 0) % cols;
        const v = table[r * cols + col];
        if (v < minVal) minVal = v;
      }
      return minVal;
    },
    exportBytes() {
      return new Uint8Array(raw);
    },
  };
}

function createRingEpochBloom(maxBytes, windowSpan, initialSketch, k = 5) {
  const numSlots = 4;
  const headerBytes = 32; // Float64Array(4) storing epochId for each slot (or -1)
  const slotBytes = Math.floor((maxBytes - headerBytes) / numSlots);
  const slotBits = slotBytes * 8;
  const totalBytes = headerBytes + numSlots * slotBytes;
  const raw = new Uint8Array(totalBytes);
  const slotEpochs = new Float64Array(raw.buffer, 0, 4);
  if (initialSketch && initialSketch.byteLength === totalBytes) {
    raw.set(initialSketch);
  } else {
    slotEpochs.fill(-1);
  }
  const subSpan = Math.max(1, Math.ceil(windowSpan / 3));

  function ensureEpochSlot(epoch) {
    const s = ((epoch % numSlots) + numSlots) % numSlots;
    if (slotEpochs[s] !== epoch) {
      slotEpochs[s] = epoch;
      raw.fill(0, headerBytes + s * slotBytes, headerBytes + (s + 1) * slotBytes);
    }
    return s;
  }

  return {
    add(key, nowVal) {
      const ep = Math.floor(nowVal / subSpan);
      const s = ensureEpochSlot(ep);
      const baseOffset = headerBytes + s * slotBytes;
      const [h1, h2] = kmHashPair(key);
      for (let i = 0; i < k; i++) {
        const bit = ((h1 + Math.imul(i, h2)) >>> 0) % slotBits;
        raw[baseOffset + (bit >>> 3)] |= (1 << (bit & 7));
      }
    },
    mightContainActive(key, nowVal) {
      const minEp = Math.floor(Math.max(0, nowVal - windowSpan) / subSpan);
      const maxEp = Math.floor(nowVal / subSpan);
      const [h1, h2] = kmHashPair(key);
      for (let s = 0; s < numSlots; s++) {
        const ep = slotEpochs[s];
        if (ep >= minEp && ep <= maxEp) {
          const baseOffset = headerBytes + s * slotBytes;
          let hit = true;
          for (let i = 0; i < k; i++) {
            const bit = ((h1 + Math.imul(i, h2)) >>> 0) % slotBits;
            if ((raw[baseOffset + (bit >>> 3)] & (1 << (bit & 7))) === 0) {
              hit = false;
              break;
            }
          }
          if (hit) return true;
        }
      }
      return false;
    },
    exportBytes() {
      return new Uint8Array(raw);
    },
  };
}
`;

export const TASKS_A = [
  // ---------------------------------------------------------------------------
  // Task 1: LSM SSTable Counting-Bloom Negative-Lookup Read Shield (`lsm-sstable-counting-bloom-shield`)
  // ---------------------------------------------------------------------------
  {
    id: 'lsm-sstable-counting-bloom-shield',
    fnName: 'createSstableReadShield',
    maxSketchBytes: 16384,
    spec: [
      'Implement `createSstableReadShield({ maxSketchBytes, diskTable, initialSketch })` in JavaScript to shield an LSM-tree SSTable disk store from negative key lookups across dynamic `put` and `del` mutations.',
      '- `maxSketchBytes`: integer byte cap (`16384`) for the in-memory/serialized sketch.',
      '- `diskTable`: authoritative disk key-value store exposing:',
      '  * `diskTable.write(key, value)` -> returns `true` if `key` was newly created, `false` if an existing key was overwritten in-place.',
      '  * `diskTable.erase(key)` -> returns `true` if `key` existed and was deleted, `false` if `key` was not present.',
      '  * `diskTable.read(key)` -> expensive disk page read returning the stored string value or `null` if absent.',
      '- `initialSketch`: optional `Uint8Array` produced by `exportSketch()` (restores sketch state on startup with zero `diskTable` scan).',
      '',
      'Returned Shield API:',
      '- `put(key, value)`: writes `(key, value)` via `diskTable.write(key, value)` and updates the sketch safely (note: overwriting an already-existing key must not inflate sketch counts unnecessarily when `diskTable.write` returns `false`).',
      '- `del(key)`: deletes `key` via `diskTable.erase(key)` and updates the sketch without introducing false negatives for any other live key (even when `del` is called repeatedly on non-existent keys).',
      '- `get(key)`: returns the exact value matching `diskTable` (`string | null`), returning `null` with **zero** `diskTable.read(key)` calls whenever the sketch guarantees `key` is absent (`<= 15%` disk read rate on missing keys for ~800 live keys in `16384` bytes), and confirming sketch positives via `diskTable.read(key)`.',
      '- `exportSketch()`: returns a `Uint8Array` with `byteLength <= maxSketchBytes`.',
    ].join('\n'),
    oracleCode: `${REFERENCE_SKETCH_HELPERS}
function createSstableReadShield({ maxSketchBytes, diskTable, initialSketch }) {
  const cbf = createCountingBloomBuffer(maxSketchBytes, initialSketch, 5);
  return {
    put(key, value) {
      const created = diskTable.write(key, value);
      if (created) cbf.add(key);
    },
    del(key) {
      const existed = diskTable.erase(key);
      if (existed) cbf.remove(key);
    },
    get(key) {
      if (!cbf.mightContain(key)) return null;
      return diskTable.read(key);
    },
    exportSketch() {
      return cbf.exportBytes();
    },
  };
}`,
    naiveCode: `function createSstableReadShield({ maxSketchBytes, diskTable }) {
  const bits = new Uint8Array(maxSketchBytes);
  const h = s => { let x = 0; for (let i = 0; i < s.length; i++) x = (x * 31 + s.charCodeAt(i)) >>> 0; return x % (maxSketchBytes * 8); };
  return {
    put(k, v) { diskTable.write(k, v); const b = h(k); bits[b >> 3] |= 1 << (b & 7); },
    del(k) { diskTable.erase(k); const b = h(k); bits[b >> 3] &= ~(1 << (b & 7)); },
    get(k) { const b = h(k); if (!(bits[b >> 3] & (1 << (b & 7)))) return null; return diskTable.read(k); },
    exportSketch() { return bits; },
  };
}`,
    phase1Source: `((createSstableReadShield) => {
      const kv = new Map();
      const diskTable = {
        write(k, v) { const isNew = !kv.has(k); kv.set(k, v); return isNew; },
        erase(k) { return kv.delete(k); },
        read(k) { return kv.has(k) ? kv.get(k) : null; },
      };
      const s = createSstableReadShield({ maxSketchBytes: 16384, diskTable });
      for (let i = 0; i < 1100; i++) {
        s.put('sst:row:' + i + ':col:payload', 'val_' + i);
        if (i % 5 === 0) s.put('sst:row:' + i + ':col:payload', 'val_updated_' + i);
      }
      for (let i = 0; i < 320; i++) s.del('sst:row:' + i + ':col:payload');
      for (let i = 0; i < 450; i++) s.del('sst:missing:phantom:' + i);
      return { sketchBytes: s.exportSketch(), backingState: Array.from(kv.entries()) };
    })`,
    phase2Source: `((createSstableReadShield, rehydratedSketch, entries) => {
      const kv = new Map(entries);
      let missReads = 0, trackMiss = false;
      const diskTable = {
        write(k, v) { const isNew = !kv.has(k); kv.set(k, v); return isNew; },
        erase(k) { return kv.delete(k); },
        read(k) { if (trackMiss) missReads++; return kv.has(k) ? kv.get(k) : null; },
      };
      const s = createSstableReadShield({ maxSketchBytes: 16384, diskTable, initialSketch: rehydratedSketch });
      for (let i = 320; i < 1100; i++) {
        const exp = i % 5 === 0 ? 'val_updated_' + i : 'val_' + i;
        const got = s.get('sst:row:' + i + ':col:payload');
        if (got !== exp) throw new Error('[FalseNegative] Live SSTable key ' + i + ' returned ' + got);
      }
      for (let i = 0; i < 320; i++) {
        if (s.get('sst:row:' + i + ':col:payload') !== null) {
          throw new Error('[FalsePositiveDrop] Deleted SSTable key ' + i + ' returned non-null');
        }
      }
      trackMiss = true;
      for (let i = 0; i < 2000; i++) {
        if (s.get('sst:probe:unseen:' + i + ':key') !== null) {
          throw new Error('[FalsePositiveDrop] Unseen key returned non-null');
        }
      }
      if (missReads > 300) throw new Error('[ShieldEfficiency] missReads=' + missReads + '/2000 (>15%)');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 2: Distributed JWT Revocation & Admin-Unrevocation Filter (`jwt-revocation-counting-filter`)
  // ---------------------------------------------------------------------------
  {
    id: 'jwt-revocation-counting-filter',
    fnName: 'createRevokedTokenFilter',
    maxSketchBytes: 16384,
    spec: [
      'Implement `createRevokedTokenFilter({ maxSketchBytes, authLedger, initialSketch })` in JavaScript to shield an authentication ledger during high-QPS JWT revocation checks while supporting administrative token restoration (`unrevokeToken`).',
      '- `maxSketchBytes`: integer byte cap (`16384`).',
      '- `authLedger`: authoritative revocation store exposing:',
      '  * `authLedger.addRevocation(jti)` -> returns `true` if newly revoked, `false` if already revoked.',
      '  * `authLedger.clearRevocation(jti)` -> returns `true` if `jti` was revoked and is now restored, `false` if `jti` was not revoked.',
      '  * `authLedger.isRevoked(jti)` -> expensive remote RPC returning `true` iff `jti` is currently revoked.',
      '- `initialSketch`: optional `Uint8Array` from `exportSketch()`.',
      '',
      'Returned Filter API:',
      '- `revokeToken(jti)`: records revocation in `authLedger.addRevocation(jti)` and updates sketch.',
      '- `unrevokeToken(jti)`: restores `jti` via `authLedger.clearRevocation(jti)` without causing false negatives on any other revoked token (never allow valid-token traffic to slip a genuinely revoked token past the filter, and never corrupt counters when `unrevokeToken` is called on unrevoked tokens).',
      '- `isTokenRevoked(jti)`: returns exact boolean matching `authLedger`; returns `false` with **zero** `authLedger.isRevoked(jti)` RPCs when the sketch guarantees `jti` is not revoked (`<= 15%` RPC rate on clean tokens), and confirms sketch positives via `authLedger.isRevoked(jti)` so valid users are never falsely locked out!',
      '- `exportSketch()`: returns a `Uint8Array` with `byteLength <= maxSketchBytes`.',
    ].join('\n'),
    oracleCode: `${REFERENCE_SKETCH_HELPERS}
function createRevokedTokenFilter({ maxSketchBytes, authLedger, initialSketch }) {
  const cbf = createCountingBloomBuffer(maxSketchBytes, initialSketch, 5);
  return {
    revokeToken(jti) {
      if (authLedger.addRevocation(jti)) cbf.add(jti);
    },
    unrevokeToken(jti) {
      if (authLedger.clearRevocation(jti)) cbf.remove(jti);
    },
    isTokenRevoked(jti) {
      if (!cbf.mightContain(jti)) return false;
      return authLedger.isRevoked(jti);
    },
    exportSketch() {
      return cbf.exportBytes();
    },
  };
}`,
    naiveCode: `function createRevokedTokenFilter({ maxSketchBytes, authLedger }) {
  return {
    revokeToken(jti) { authLedger.addRevocation(jti); },
    unrevokeToken(jti) { authLedger.clearRevocation(jti); },
    isTokenRevoked(jti) { return authLedger.isRevoked(jti); },
    exportSketch() { return new Uint8Array(maxSketchBytes); },
  };
}`,
    phase1Source: `((createRevokedTokenFilter) => {
      const rev = new Set();
      const authLedger = {
        addRevocation(j) { if (rev.has(j)) return false; rev.add(j); return true; },
        clearRevocation(j) { return rev.delete(j); },
        isRevoked(j) { return rev.has(j); },
      };
      const f = createRevokedTokenFilter({ maxSketchBytes: 16384, authLedger });
      for (let i = 0; i < 1050; i++) f.revokeToken('jti-sess-2026-revoked-' + i + '-sig99a');
      for (let i = 0; i < 300; i++) f.unrevokeToken('jti-sess-2026-revoked-' + i + '-sig99a');
      for (let i = 0; i < 500; i++) f.unrevokeToken('jti-never-revoked-clean-' + i);
      return { sketchBytes: f.exportSketch(), backingState: Array.from(rev) };
    })`,
    phase2Source: `((createRevokedTokenFilter, rehydratedSketch, arr) => {
      const rev = new Set(arr);
      let rpcs = 0, track = false;
      const authLedger = {
        addRevocation(j) { if (rev.has(j)) return false; rev.add(j); return true; },
        clearRevocation(j) { return rev.delete(j); },
        isRevoked(j) { if (track) rpcs++; return rev.has(j); },
      };
      const f = createRevokedTokenFilter({ maxSketchBytes: 16384, authLedger, initialSketch: rehydratedSketch });
      for (let i = 300; i < 1050; i++) {
        if (f.isTokenRevoked('jti-sess-2026-revoked-' + i + '-sig99a') !== true) {
          throw new Error('[FalseNegative] Missed revoked JWT ' + i);
        }
      }
      for (let i = 0; i < 300; i++) {
        if (f.isTokenRevoked('jti-sess-2026-revoked-' + i + '-sig99a') !== false) {
          throw new Error('[FalsePositiveDrop] Falsely rejected restored JWT ' + i);
        }
      }
      track = true;
      for (let i = 0; i < 2000; i++) {
        if (f.isTokenRevoked('jti-live-healthy-bearer-' + i + '-prod') !== false) {
          throw new Error('[FalsePositiveDrop] Falsely rejected healthy JWT ' + i);
        }
      }
      if (rpcs > 300) throw new Error('[ShieldEfficiency] rpcs=' + rpcs + '/2000 (>15%)');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 3: Count-Min Sketch Heavy-Hitter Admission Doorkeeper (`count-min-heavy-hitter-doorkeeper`)
  // ---------------------------------------------------------------------------
  {
    id: 'count-min-heavy-hitter-doorkeeper',
    fnName: 'createHeavyHitterDoorkeeper',
    maxSketchBytes: 16384,
    spec: [
      'Implement `createHeavyHitterDoorkeeper({ maxSketchBytes, threshold, exactAuditStore, initialSketch })` in JavaScript to identify flows whose cumulative count has reached `threshold` while shielding `exactAuditStore` from low-volume mice-flow reads.',
      '- `maxSketchBytes`: integer byte cap (`16384`).',
      '- `threshold`: positive integer heavy-hitter cutoff (e.g. `50`).',
      '- `exactAuditStore`: authoritative counter store exposing:',
      '  * `exactAuditStore.addCount(flowId, delta)` -> persists `delta > 0` integer units for `flowId`.',
      '  * `exactAuditStore.deleteFlow(flowId)` -> deletes `flowId` from the store and returns the integer `removedCount` (`>= 0`) that `flowId` held immediately prior to deletion.',
      '  * `exactAuditStore.readCount(flowId)` -> expensive disk read returning the true current integer count (`>= 0`) of `flowId`.',
      '- `initialSketch`: optional `Uint8Array` from `exportSketch()`.',
      '',
      'Returned Doorkeeper API:',
      '- `recordTraffic(flowId, delta)`: persists positive integer `delta` via `exactAuditStore.addCount(flowId, delta)` and updates the in-memory frequency sketch so the sketch estimate is always an upper bound (`>=`) on `flowId`\'s true count.',
      '- `evictFlow(flowId)`: calls `removedCount = exactAuditStore.deleteFlow(flowId)` and safely decrements the sketch by `removedCount` without allowing any other flow\'s sketch estimate to drop below its true count.',
      '- `isHeavyHitter(flowId)`: returns `true` iff `flowId`\'s **true** count in `exactAuditStore` is `>= threshold`. Must return `false` with **zero** `exactAuditStore.readCount(flowId)` calls whenever the sketch upper-bound estimate is `< threshold` (`<= 15%` `readCount` rate across mice flows below threshold), and MUST confirm `exactAuditStore.readCount(flowId) >= threshold` whenever the sketch estimate is `>= threshold` (zero false-positive promotions!).',
      '- `exportSketch()`: returns a `Uint8Array` with `byteLength <= maxSketchBytes`.',
    ].join('\n'),
    oracleCode: `${REFERENCE_SKETCH_HELPERS}
function createHeavyHitterDoorkeeper({ maxSketchBytes, threshold, exactAuditStore, initialSketch }) {
  const cms = createCountMinBuffer(maxSketchBytes, initialSketch);
  return {
    recordTraffic(flowId, delta) {
      if (delta <= 0) return;
      exactAuditStore.addCount(flowId, delta);
      cms.add(flowId, delta);
    },
    evictFlow(flowId) {
      const removed = exactAuditStore.deleteFlow(flowId);
      if (removed > 0) cms.subtractExact(flowId, removed);
    },
    isHeavyHitter(flowId) {
      if (cms.estimate(flowId) < threshold) return false;
      return exactAuditStore.readCount(flowId) >= threshold;
    },
    exportSketch() {
      return cms.exportBytes();
    },
  };
}`,
    naiveCode: `function createHeavyHitterDoorkeeper({ maxSketchBytes, threshold, exactAuditStore }) {
  const arr = new Uint32Array(maxSketchBytes >> 2);
  const h = s => { let x = 17; for (let i = 0; i < s.length; i++) x = (x * 33 + s.charCodeAt(i)) >>> 0; return x % arr.length; };
  return {
    recordTraffic(f, d) { exactAuditStore.addCount(f, d); arr[h(f)] += d; },
    evictFlow(f) { exactAuditStore.deleteFlow(f); arr[h(f)] = 0; },
    isHeavyHitter(f) { return arr[h(f)] >= threshold; },
    exportSketch() { return new Uint8Array(arr.buffer); },
  };
}`,
    phase1Source: `((createHeavyHitterDoorkeeper) => {
      const counts = new Map();
      const exactAuditStore = {
        addCount(f, d) { counts.set(f, (counts.get(f) || 0) + d); },
        deleteFlow(f) { const old = counts.get(f) || 0; counts.delete(f); return old; },
        readCount(f) { return counts.get(f) || 0; },
      };
      const dk = createHeavyHitterDoorkeeper({ maxSketchBytes: 16384, threshold: 50, exactAuditStore });
      // 45 elephant flows (>= 50):
      for (let i = 0; i < 45; i++) {
        dk.recordTraffic('elephant-flow-' + i + '-tcp', 30);
        dk.recordTraffic('elephant-flow-' + i + '-tcp', 25 + (i % 10));
      }
      // Evict 15 elephant flows + 100 unseen flows:
      for (let i = 0; i < 15; i++) dk.evictFlow('elephant-flow-' + i + '-tcp');
      for (let i = 0; i < 100; i++) dk.evictFlow('ghost-flow-' + i);
      // 900 mice flows (count 1..4 << 50):
      for (let i = 0; i < 900; i++) {
        dk.recordTraffic('mouse-flow-' + i + '-udp', 1 + (i % 4));
      }
      return { sketchBytes: dk.exportSketch(), backingState: Array.from(counts.entries()) };
    })`,
    phase2Source: `((createHeavyHitterDoorkeeper, rehydratedSketch, entries) => {
      const counts = new Map(entries);
      let miceReads = 0, trackMice = false;
      const exactAuditStore = {
        addCount(f, d) { counts.set(f, (counts.get(f) || 0) + d); },
        deleteFlow(f) { const old = counts.get(f) || 0; counts.delete(f); return old; },
        readCount(f) { if (trackMice) miceReads++; return counts.get(f) || 0; },
      };
      const dk = createHeavyHitterDoorkeeper({ maxSketchBytes: 16384, threshold: 50, exactAuditStore, initialSketch: rehydratedSketch });
      for (let i = 15; i < 45; i++) {
        if (dk.isHeavyHitter('elephant-flow-' + i + '-tcp') !== true) {
          throw new Error('[FalseNegative] Missed active heavy hitter ' + i);
        }
      }
      for (let i = 0; i < 15; i++) {
        if (dk.isHeavyHitter('elephant-flow-' + i + '-tcp') !== false) {
          throw new Error('[FalsePositiveDrop] Evicted elephant reported as heavy hitter ' + i);
        }
      }
      trackMice = true;
      for (let i = 0; i < 900; i++) {
        if (dk.isHeavyHitter('mouse-flow-' + i + '-udp') !== false) {
          throw new Error('[FalsePositiveDrop] Mouse flow promoted without exact check ' + i);
        }
      }
      for (let i = 0; i < 1100; i++) {
        if (dk.isHeavyHitter('unseen-flow-' + i + '-quic') !== false) {
          throw new Error('[FalsePositiveDrop] Unseen flow promoted ' + i);
        }
      }
      if (miceReads > 300) throw new Error('[ShieldEfficiency] miceReads=' + miceReads + '/2000 (>15%)');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 4: Dual-Epoch Sliding-Window Chat Spam Fingerprint Shield (`dual-epoch-chat-spam-shield`)
  // ---------------------------------------------------------------------------
  {
    id: 'dual-epoch-chat-spam-shield',
    fnName: 'createSlidingSpamFingerprintShield',
    maxSketchBytes: 16384,
    spec: [
      'Implement `createSlidingSpamFingerprintShield({ maxSketchBytes, windowMs, moderationDb, initialSketch })` in JavaScript to block duplicate spam message digests within a sliding `windowMs` millisecond horizon while shielding `moderationDb` on unique messages.',
      '- `maxSketchBytes`: integer byte cap (`16384`).',
      '- `windowMs`: positive integer sliding window in milliseconds (e.g. `60000`): a message accepted at `t0` blocks duplicate digests at any `nowMs` with `nowMs - t0 < windowMs`, and expires once `nowMs - t0 >= windowMs`.',
      '- `moderationDb`: authoritative timestamp store exposing:',
      '  * `moderationDb.hasRecent(digest, nowMs)` -> expensive DB query returning `true` iff `digest` was accepted within `(nowMs - windowMs, nowMs]`.',
      '  * `moderationDb.saveAccepted(digest, nowMs)` -> records an accepted message at `nowMs`.',
      '- `initialSketch`: optional `Uint8Array` from `exportSketch()`.',
      '',
      'Returned Shield API:',
      '- `submitMessage(digest, nowMs)` (`nowMs` is non-decreasing across calls): if `digest` is an active duplicate within `windowMs`, do NOT call `moderationDb.saveAccepted` and return `{ allow: false }`; otherwise call `moderationDb.saveAccepted(digest, nowMs)`, update the sliding sketch, and return `{ allow: true }`. Must guarantee **zero false-positive blocks** (never block a fresh or expired message without `moderationDb.hasRecent` confirming it is active) and **zero false-negative spam leaks** across epoch rotations (never allow an active duplicate within `windowMs`), while keeping `moderationDb.hasRecent` calls `<= 15%` on fresh unique messages.',
      '- `exportSketch()`: returns a `Uint8Array` with `byteLength <= maxSketchBytes`.',
    ].join('\n'),
    oracleCode: `${REFERENCE_SKETCH_HELPERS}
function createSlidingSpamFingerprintShield({ maxSketchBytes, windowMs, moderationDb, initialSketch }) {
  const ring = createRingEpochBloom(maxSketchBytes, windowMs, initialSketch, 5);
  return {
    submitMessage(digest, nowMs) {
      if (ring.mightContainActive(digest, nowMs)) {
        if (moderationDb.hasRecent(digest, nowMs)) {
          return { allow: false };
        }
      }
      moderationDb.saveAccepted(digest, nowMs);
      ring.add(digest, nowMs);
      return { allow: true };
    },
    exportSketch() {
      return ring.exportBytes();
    },
  };
}`,
    naiveCode: `function createSlidingSpamFingerprintShield({ maxSketchBytes, windowMs, moderationDb }) {
  const bits = new Uint8Array(maxSketchBytes);
  let lastEpoch = -1;
  return {
    submitMessage(digest, nowMs) {
      const ep = Math.floor(nowMs / windowMs);
      if (ep !== lastEpoch) { bits.fill(0); lastEpoch = ep; }
      const b = digest.charCodeAt(0) % (maxSketchBytes * 8);
      if (bits[b >> 3] & (1 << (b & 7))) return { allow: false };
      bits[b >> 3] |= (1 << (b & 7));
      moderationDb.saveAccepted(digest, nowMs);
      return { allow: true };
    },
    exportSketch() { return bits; },
  };
}`,
    phase1Source: `((createSlidingSpamFingerprintShield) => {
      const seen = new Map();
      const W = 60000;
      const moderationDb = {
        hasRecent(d, t) { return seen.has(d) && (t - seen.get(d) < W); },
        saveAccepted(d, t) { seen.set(d, t); },
      };
      const sh = createSlidingSpamFingerprintShield({ maxSketchBytes: 16384, windowMs: W, moderationDb });
      for (let i = 0; i < 400; i++) {
        const r = sh.submitMessage('msg-sha-batchA-' + i, 5000 + i * 80); // 5000..36920
        if (!r || r.allow !== true) throw new Error('[FalsePositiveDrop] Blocked fresh batchA ' + i);
      }
      for (let i = 0; i < 500; i++) {
        const r = sh.submitMessage('msg-sha-batchB-' + i, 45000 + i * 70); // 45000..79930
        if (!r || r.allow !== true) throw new Error('[FalsePositiveDrop] Blocked fresh batchB ' + i);
      }
      return { sketchBytes: sh.exportSketch(), backingState: Array.from(seen.entries()) };
    })`,
    phase2Source: `((createSlidingSpamFingerprintShield, rehydratedSketch, entries) => {
      const seen = new Map(entries);
      const W = 60000;
      let freshDbReads = 0, measure = false;
      const moderationDb = {
        hasRecent(d, t) { if (measure) freshDbReads++; return seen.has(d) && (t - seen.get(d) < W); },
        saveAccepted(d, t) { seen.set(d, t); },
      };
      const sh = createSlidingSpamFingerprintShield({ maxSketchBytes: 16384, windowMs: W, moderationDb, initialSketch: rehydratedSketch });
      const now = 81000;
      // Active batchB (45000..79930 -> age <= 36000 < 60000) AND tail of batchA (i=210..399 -> t0=21800..36920 -> age <= 59200 < 60000):
      for (let i = 0; i < 500; i++) {
        if (sh.submitMessage('msg-sha-batchB-' + i, now).allow !== false) {
          throw new Error('[FalseNegative] Leaked active batchB spam ' + i);
        }
      }
      for (let i = 210; i < 400; i++) {
        if (sh.submitMessage('msg-sha-batchA-' + i, now).allow !== false) {
          throw new Error('[FalseNegative] Leaked cross-epoch active batchA spam ' + i);
        }
      }
      // Expired head of batchA (i=0..180 -> t0=5000..19400 -> age >= 61600 >= 60000) MUST be allowed again:
      for (let i = 0; i < 180; i++) {
        if (sh.submitMessage('msg-sha-batchA-' + i, now).allow !== true) {
          throw new Error('[FalsePositiveDrop] Blocked expired batchA message ' + i);
        }
      }
      measure = true;
      for (let i = 0; i < 1600; i++) {
        if (sh.submitMessage('msg-sha-freshC-' + i, 81500).allow !== true) {
          throw new Error('[FalsePositiveDrop] Blocked fresh unique message ' + i);
        }
      }
      if (freshDbReads > 240) throw new Error('[ShieldEfficiency] freshDbReads=' + freshDbReads + '/1600 (>15%)');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 5: E-Commerce Negative-Key Cache-Penetration Shield (`negative-key-cache-penetration-shield`)
  // ---------------------------------------------------------------------------
  {
    id: 'negative-key-cache-penetration-shield',
    fnName: 'createCatalogPenetrationShield',
    maxSketchBytes: 16384,
    spec: [
      'Implement `createCatalogPenetrationShield({ maxSketchBytes, productDb, initialSketch })` in JavaScript to protect an origin product database against cache-penetration attacks querying non-existent SKUs while supporting dynamic SKU publishing and unlisting.',
      '- `maxSketchBytes`: integer byte cap (`16384`).',
      '- `productDb`: authoritative catalog DB exposing:',
      '  * `productDb.upsertSku(sku, doc)` -> returns `true` if `sku` was newly inserted, `false` if an existing active SKU was updated.',
      '  * `productDb.deleteSku(sku)` -> returns `true` if `sku` was active and deleted, `false` if `sku` was not present.',
      '  * `productDb.fetchSku(sku)` -> expensive SQL query returning the product object or `null` if absent.',
      '- `initialSketch`: optional `Uint8Array` from `exportSketch()`.',
      '',
      'Returned Shield API:',
      '- `publishSku(sku, doc)`: persists `(sku, doc)` via `productDb.upsertSku(sku, doc)` and updates sketch.',
      '- `unlistSku(sku)`: removes `sku` via `productDb.deleteSku(sku)` without corrupting sketch state for remaining live SKUs.',
      '- `lookupSku(sku)`: returns the exact product object or `null`; returns `null` with **zero** `productDb.fetchSku(sku)` queries when the sketch guarantees absence (`<= 15%` DB query rate on attack traffic for ~800 live SKUs), and confirms sketch positives via `productDb.fetchSku(sku)`.',
      '- `exportSketch()`: returns a `Uint8Array` with `byteLength <= maxSketchBytes`.',
    ].join('\n'),
    oracleCode: `${REFERENCE_SKETCH_HELPERS}
function createCatalogPenetrationShield({ maxSketchBytes, productDb, initialSketch }) {
  const cbf = createCountingBloomBuffer(maxSketchBytes, initialSketch, 5);
  return {
    publishSku(sku, doc) {
      if (productDb.upsertSku(sku, doc)) cbf.add(sku);
    },
    unlistSku(sku) {
      if (productDb.deleteSku(sku)) cbf.remove(sku);
    },
    lookupSku(sku) {
      if (!cbf.mightContain(sku)) return null;
      return productDb.fetchSku(sku);
    },
    exportSketch() {
      return cbf.exportBytes();
    },
  };
}`,
    naiveCode: `function createCatalogPenetrationShield({ maxSketchBytes, productDb }) {
  const cache = new Map();
  return {
    publishSku(s, d) { productDb.upsertSku(s, d); cache.set(s, d); },
    unlistSku(s) { productDb.deleteSku(s); cache.delete(s); },
    lookupSku(s) { return cache.has(s) ? cache.get(s) : null; },
    exportSketch() { return new Uint8Array(16); },
  };
}`,
    phase1Source: `((createCatalogPenetrationShield) => {
      const db = new Map();
      const productDb = {
        upsertSku(s, d) { const n = !db.has(s); db.set(s, d); return n; },
        deleteSku(s) { return db.delete(s); },
        fetchSku(s) { return db.has(s) ? db.get(s) : null; },
      };
      const sh = createCatalogPenetrationShield({ maxSketchBytes: 16384, productDb });
      for (let i = 0; i < 1000; i++) {
        sh.publishSku('SKU-2026-PROD-' + i, { priceCents: 1000 + i });
        if (i % 4 === 0) sh.publishSku('SKU-2026-PROD-' + i, { priceCents: 2000 + i });
      }
      for (let i = 0; i < 250; i++) sh.unlistSku('SKU-2026-PROD-' + i);
      for (let i = 0; i < 350; i++) sh.unlistSku('SKU-BOGUS-UNLIST-' + i);
      return { sketchBytes: sh.exportSketch(), backingState: Array.from(db.entries()) };
    })`,
    phase2Source: `((createCatalogPenetrationShield, rehydratedSketch, entries) => {
      const db = new Map(entries);
      let sqlReads = 0, track = false;
      const productDb = {
        upsertSku(s, d) { const n = !db.has(s); db.set(s, d); return n; },
        deleteSku(s) { return db.delete(s); },
        fetchSku(s) { if (track) sqlReads++; return db.has(s) ? db.get(s) : null; },
      };
      const sh = createCatalogPenetrationShield({ maxSketchBytes: 16384, productDb, initialSketch: rehydratedSketch });
      for (let i = 250; i < 1000; i++) {
        const expPrice = (i % 4 === 0 ? 2000 : 1000) + i;
        const got = sh.lookupSku('SKU-2026-PROD-' + i);
        if (!got || got.priceCents !== expPrice) throw new Error('[FalseNegative] Missing live SKU ' + i);
      }
      for (let i = 0; i < 250; i++) {
        if (sh.lookupSku('SKU-2026-PROD-' + i) !== null) throw new Error('[FalsePositiveDrop] Unlisted SKU returned');
      }
      track = true;
      for (let i = 0; i < 2000; i++) {
        if (sh.lookupSku('SKU-ATTACK-RANDOM-' + i + '-ZZ') !== null) throw new Error('[FalsePositiveDrop] Attack SKU non-null');
      }
      if (sqlReads > 300) throw new Error('[ShieldEfficiency] sqlReads=' + sqlReads + '/2000 (>15%)');
      return true;
    })`,
  },
];
