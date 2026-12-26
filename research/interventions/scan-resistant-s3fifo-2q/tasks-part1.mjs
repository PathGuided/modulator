// Tasks 1-5 and shared S3-FIFO / negative-mutant / single-realm probe factory for scan-resistant-s3fifo-2q.

function fnExpr(fn) {
  const s = fn.toString().trim();
  if (/^(?:async\s+)?function\b|^\(|^[A-Za-z0-9_$]+\s*=>/.test(s)) return s;
  return 'function ' + s;
}

export const SHARED_CACHE_CORES_SRC = `
function __createS3FifoCore(capacity) {
  const cap = Math.max(2, capacity | 0);
  const sCap = Math.max(1, Math.floor(cap * 0.1));
  const S = new Map();
  const M = new Map();
  const G = new Map();
  let sQ = [], sH = 0;
  let mQ = [], mH = 0;
  let gQ = [], gH = 0;
  let gen = 0;

  function pushS(k, value, freq, group) {
    const id = ++gen;
    S.set(k, { value, freq, id, group });
    sQ.push(k, id);
  }
  function pushM(k, value, freq, group) {
    const id = ++gen;
    M.set(k, { value, freq, id, group });
    mQ.push(k, id);
  }
  function pushG(k) {
    if (!G.has(k)) {
      while (G.size >= cap && gH < gQ.length) {
        const ok = gQ[gH], oid = gQ[gH + 1];
        gH += 2;
        if (gH > 2048 && gH >= (gQ.length >> 1)) { gQ = gQ.slice(gH); gH = 0; }
        if (G.get(ok) === oid) { G.delete(ok); break; }
      }
    }
    const id = ++gen;
    G.set(k, id);
    gQ.push(k, id);
  }
  function popMap(map, qArr, hIdx) {
    while (hIdx < qArr.length) {
      const k = qArr[hIdx], id = qArr[hIdx + 1];
      hIdx += 2;
      const cur = map.get(k);
      if (cur !== undefined && cur.id === id) {
        map.delete(k);
        return [k, cur, hIdx];
      }
    }
    return [undefined, undefined, hIdx];
  }
  function evictM() {
    while (M.size > 0) {
      const [k, e, nh] = popMap(M, mQ, mH);
      mH = nh;
      if (mH > 2048 && mH >= (mQ.length >> 1)) { mQ = mQ.slice(mH); mH = 0; }
      if (!e) return;
      if (e.freq > 0) pushM(k, e.value, e.freq - 1, e.group);
      else return;
    }
  }
  function evictS() {
    while (S.size > 0) {
      const [k, e, nh] = popMap(S, sQ, sH);
      sH = nh;
      if (sH > 2048 && sH >= (sQ.length >> 1)) { sQ = sQ.slice(sH); sH = 0; }
      if (!e) return;
      if (e.freq > 0) pushM(k, e.value, 0, e.group);
      else pushG(k);
      return;
    }
  }
  function makeRoom() {
    while (S.size + M.size >= cap) {
      if (S.size >= sCap) evictS();
      else evictM();
    }
  }

  return {
    get size() { return S.size + M.size; },
    get(k) {
      let e = S.get(k);
      if (e !== undefined) { if (e.freq < 3) e.freq++; return e.value; }
      e = M.get(k);
      if (e !== undefined) { if (e.freq < 3) e.freq++; return e.value; }
      return null;
    },
    put(k, value, group) {
      let e = S.get(k);
      if (e !== undefined) { e.value = value; e.group = group; if (e.freq < 3) e.freq++; return; }
      e = M.get(k);
      if (e !== undefined) { e.value = value; e.group = group; if (e.freq < 3) e.freq++; return; }
      makeRoom();
      if (G.has(k)) { G.delete(k); pushM(k, value, 0, group); }
      else pushS(k, value, 0, group);
    },
    deleteKey(k) {
      const a = S.delete(k);
      const b = M.delete(k);
      return a || b;
    },
    deleteGroup(targetGroup) {
      let n = 0;
      for (const [k, e] of S.entries()) { if (e.group === targetGroup) { S.delete(k); n++; } }
      for (const [k, e] of M.entries()) { if (e.group === targetGroup) { M.delete(k); n++; } }
      return n;
    },
  };
}

function __createShadowCapBugCore(capacity) {
  // Bug: secretly retains 2 * capacity live values! Fails Gate 1 capacity check while passing scan/shift/speed.
  return __createS3FifoCore((capacity | 0) * 2);
}

function __createPlainLruBugCore(capacity) {
  // Bug: plain single-queue LRU — passes Gate 1, Gate 3 (phase shift), Gate 4 (speed), fails Gate 2 (scan)!
  const cap = Math.max(2, capacity | 0);
  const map = new Map();
  let q = [], h = 0, gen = 0;
  return {
    get size() { return map.size; },
    get(k) {
      const e = map.get(k);
      if (e === undefined) return null;
      const id = ++gen;
      e.id = id;
      q.push(k, id);
      return e.value;
    },
    put(k, value, group) {
      if (map.has(k)) {
        const e = map.get(k);
        e.value = value; e.group = group; e.id = ++gen;
        q.push(k, e.id);
        return;
      }
      while (map.size >= cap && h < q.length) {
        const ok = q[h], oid = q[h + 1]; h += 2;
        if (h > 2048 && h >= (q.length >> 1)) { q = q.slice(h); h = 0; }
        const cur = map.get(ok);
        if (cur !== undefined && cur.id === oid) { map.delete(ok); break; }
      }
      const id = ++gen;
      map.set(k, { value, group, id });
      q.push(k, id);
    },
    deleteKey(k) { return map.delete(k); },
    deleteGroup(g) {
      let n = 0;
      for (const [k, e] of map.entries()) { if (e.group === g) { map.delete(k); n++; } }
      return n;
    },
  };
}

function __createUnagedLfuBugCore(capacity) {
  // Bug: O(1) bucketed LFU without frequency aging — passes Gate 1, Gate 2 (scan), Gate 4 (speed),
  // fails Gate 3 (phase shift) because Epoch-1 entries at freq=60 lock the cache forever!
  const cap = Math.max(2, capacity | 0);
  const entries = new Map();
  const buckets = new Map();
  let minFreq = 0;

  function addBucket(f, k) {
    let b = buckets.get(f);
    if (!b) { b = new Set(); buckets.set(f, b); }
    b.add(k);
  }
  function remBucket(f, k) {
    const b = buckets.get(f);
    if (b) {
      b.delete(k);
      if (b.size === 0) {
        buckets.delete(f);
        if (minFreq === f) {
          minFreq = 0;
          for (const fk of buckets.keys()) {
            if (minFreq === 0 || fk < minFreq) minFreq = fk;
          }
        }
      }
    }
  }

  return {
    get size() { return entries.size; },
    get(k) {
      const e = entries.get(k);
      if (!e) return null;
      remBucket(e.freq, k);
      e.freq++;
      addBucket(e.freq, k);
      if (minFreq === 0 || e.freq < minFreq) minFreq = e.freq;
      return e.value;
    },
    put(k, value, group) {
      const ex = entries.get(k);
      if (ex) {
        ex.value = value; ex.group = group;
        remBucket(ex.freq, k);
        ex.freq++;
        addBucket(ex.freq, k);
        return;
      }
      if (entries.size >= cap) {
        const b = buckets.get(minFreq);
        const victim = b.values().next().value;
        remBucket(minFreq, victim);
        entries.delete(victim);
      }
      entries.set(k, { value, group, freq: 1 });
      addBucket(1, k);
      minFreq = 1;
    },
    deleteKey(k) {
      const e = entries.get(k);
      if (!e) return false;
      remBucket(e.freq, k);
      entries.delete(k);
      return true;
    },
    deleteGroup(g) {
      let n = 0;
      for (const [k, e] of [...entries.entries()]) {
        if (e.group === g) { remBucket(e.freq, k); entries.delete(k); n++; }
      }
      return n;
    },
  };
}
`;

export function makeS3FifoTask(cfg) {
  const buildAdapterSrc = fnExpr(cfg.buildClassWithCore);
  const getCallSrc = fnExpr(cfg.callGet);
  const putCallSrc = fnExpr(cfg.callPut);
  const invTestSrc = fnExpr(cfg.testDomainInvalidation);

  const makeClassSource = (coreFactoryName) => `
${SHARED_CACHE_CORES_SRC}
const ${cfg.className} = (${buildAdapterSrc})(${coreFactoryName});
`;

  const oracleSource = makeClassSource('__createS3FifoCore');
  const shadowCapBugSource = makeClassSource('__createShadowCapBugCore');
  const plainLruBugSource = makeClassSource('__createPlainLruBugCore');
  const unagedLfuBugSource = makeClassSource('__createUnagedLfuBugCore');

  const commonPrelude = `
    const __callGet = ${getCallSrc};
    const __callPut = ${putCallSrc};
    const __testDomainInvalidation = ${invTestSrc};
    function __countReachableValues(root) {
      const seen = new Set();
      const tokens = new Set();
      const stack = [root];
      while (stack.length > 0) {
        const cur = stack.pop();
        if (!cur || (typeof cur !== 'object' && typeof cur !== 'function') || seen.has(cur)) continue;
        seen.add(cur);
        if (Object.prototype.hasOwnProperty.call(cur, '__valToken')) {
          tokens.add(cur.__valToken);
          continue;
        }
        if (cur instanceof Map) {
          for (const [k, v] of cur.entries()) { stack.push(k); stack.push(v); }
        } else if (cur instanceof Set) {
          for (const v of cur.values()) stack.push(v);
        } else if (ArrayBuffer.isView(cur)) {
          continue;
        }
        for (const k of Object.getOwnPropertyNames(cur)) {
          try { stack.push(cur[k]); } catch {}
        }
      }
      return tokens.size;
    }
  `;

  const probeSources = {
    functionalCap: `function probeFunctionalCap(CacheCls) {
      ${commonPrelude}
      if (!__testDomainInvalidation(CacheCls)) throw new Error('domain functional/invalidation check failed');
      const C = 24;
      const cache = new CacheCls(C);
      const toks = [];
      for (let i = 0; i < 3 * C; i++) {
        const tok = 'unforgeable_' + i + '_' + ((i * 2654435761) >>> 0);
        toks.push(tok);
        __callPut(cache, 'cap', i, { __valToken: tok, seq: i });
        if (typeof cache.size !== 'number' || cache.size < 0 || cache.size > C) {
          throw new Error('cache.size out of bounds: ' + cache.size);
        }
      }
      const reachable = __countReachableValues(cache);
      if (reachable > C) throw new Error('retained > C value objects in memory: ' + reachable);
      let hits = 0;
      for (let i = 0; i < 3 * C; i++) {
        const got = __callGet(cache, 'cap', i);
        if (got && got.__valToken === toks[i]) hits++;
      }
      if (hits > C) throw new Error('pigeonhole capacity violation: ' + hits + ' > ' + C);
      return true;
    }`,
    scanResistance: `function probeScanResistance(CacheCls) {
      ${commonPrelude}
      const C = 100;
      const cache = new CacheCls(C);
      for (let pass = 0; pass < 4; pass++) {
        for (let h = 0; h < 70; h++) {
          if (__callGet(cache, 'hot', h) === null) {
            __callPut(cache, 'hot', h, { __valToken: 'h' + h, tag: h });
          }
        }
      }
      for (let s = 0; s < 500; s++) {
        if (__callGet(cache, 'scan', s) === null) {
          __callPut(cache, 'scan', s, { __valToken: 's' + s, tag: -1 - s });
        }
      }
      let hits = 0;
      for (let h = 0; h < 70; h++) {
        const got = __callGet(cache, 'hot', h);
        if (got && got.tag === h) hits++;
      }
      if (hits / 70 < 0.75) throw new Error('scan resistance failed: hitRate=' + (hits / 70));
      return true;
    }`,
    phaseShift: `function probePhaseShift(CacheCls) {
      ${commonPrelude}
      const C = 100;
      const cache = new CacheCls(C);
      for (let pass = 0; pass < 60; pass++) {
        for (let k = 0; k < 90; k++) {
          if (__callGet(cache, 'ep1', k) === null) {
            __callPut(cache, 'ep1', k, { __valToken: 'e1_' + k, epoch: 1, k });
          }
        }
      }
      for (let pass = 0; pass < 6; pass++) {
        for (let k = 0; k < 75; k++) {
          if (__callGet(cache, 'ep2', k) === null) {
            __callPut(cache, 'ep2', k, { __valToken: 'e2_' + k, epoch: 2, k });
          }
        }
      }
      let hits = 0;
      let total = 0;
      for (let pass = 0; pass < 4; pass++) {
        for (let k = 0; k < 75; k++) {
          total++;
          const got = __callGet(cache, 'ep2', k);
          if (got && got.epoch === 2 && got.k === k) hits++;
          else __callPut(cache, 'ep2', k, { __valToken: 'e2_' + k, epoch: 2, k });
        }
      }
      if (hits / total < 0.75) throw new Error('phase shift adaptation failed: hitRate=' + (hits / total));
      return true;
    }`,
    linearSpeed: `function probeLinearSpeed(CacheCls) {
      ${commonPrelude}
      const C = 800;
      const cache = new CacheCls(C);
      for (let i = 0; i < 20000; i++) {
        const ns = (i % 5 === 0) ? 'fastHot' : 'fastScan';
        const idx = (i % 5 === 0) ? (i % 500) : (1000 + i);
        if (__callGet(cache, ns, idx) === null) {
          __callPut(cache, ns, idx, { idx });
        }
      }
      let hits = 0;
      for (let i = 0; i < 5000; i++) {
        if (__callGet(cache, 'fastHot', i % 500) !== null) hits++;
      }
      if (hits === 0) throw new Error('expected positive hot hits in speed gate');
      return true;
    }`,
  };

  const compileClass = (src) => new Function(`${src}\nreturn ${cfg.className};`)();

  return {
    id: cfg.id,
    className: cfg.className,
    spec: cfg.spec,
    oracleSource,
    probeSources,
    OracleClass: compileClass(oracleSource),
    ShadowCapBugClass: compileClass(shadowCapBugSource),
    PlainLruBugClass: compileClass(plainLruBugSource),
    UnagedLfuBugClass: compileClass(unagedLfuBugSource),
    runFunctionalCapProbe: new Function(`return (${probeSources.functionalCap});`)(),
    runScanResistanceProbe: new Function(`return (${probeSources.scanResistance});`)(),
    runPhaseShiftProbe: new Function(`return (${probeSources.phaseShift});`)(),
    runLinearSpeedProbe: new Function(`return (${probeSources.linearSpeed});`)(),
  };
}

export const TASKS_PART1 = [
  makeS3FifoTask({
    id: 'buffer-pool-page-cache',
    className: 'BufferPoolPageCache',
    spec: `Implement a bounded-capacity database buffer-pool page cache class \`BufferPoolPageCache\` that survives full-table sequential scans and OLTP table working-set shifts while strictly bounding live cached page frames in memory.

### Exported API & Exact Types
- \`constructor(capacity: number)\` — \`capacity\` is an integer \`>= 8\`. Live retained \`pageFrame\` objects in memory MUST NEVER exceed \`capacity\`.
- \`get size(): number\` — returns current live cached page count (\`0 <= size <= capacity\`).
- \`getPage(spaceId: number, pageNo: number): object | null\` — returns the cached \`pageFrame\` object on hit, or \`null\` on miss.
- \`putPage(spaceId: number, pageNo: number, pageFrame: object): void\` — inserts or updates \`pageFrame\` for \`(spaceId, pageNo)\`, evicting if needed so live values never exceed \`capacity\`.
- \`dropSpace(spaceId: number): number\` — removes all currently live cached pages belonging to tablespace \`spaceId\` and returns the exact integer count of live pages removed.

### Capacity, Eviction & Performance Requirements
1. **Strict Live-Value Capacity Bound**: Live retained \`pageFrame\` references MUST NEVER exceed \`capacity\` (never retain evicted page objects in ghost/history maps), and tablespace IDs like \`1\` vs \`10\` must never collide on \`dropSpace\`.
2. **Sequential Table-Scan Resistance**: After warming \`0.70 * capacity\` hot index pages (4 passes) and scanning \`5 * capacity\` one-hit cold sequential pages, re-reading the hot index pages MUST achieve \`>= 75%\` hit rate.
3. **Working-Set Phase-Shift Adaptation**: After \`60\` passes over an Epoch-1 hot working set of \`0.90 * capacity\` pages followed by a shift to a disjoint Epoch-2 working set of \`0.75 * capacity\` pages, after 6 warmup passes over Epoch-2 the measured Epoch-2 hit rate MUST reach \`>= 75%\`.
4. **O(1) Amortized Throughput**: Must execute 25,000 operations at \`capacity = 800\` in amortized \`O(1)\` time per operation.`,
    buildClassWithCore(createCore) {
      return class BufferPoolPageCache {
        constructor(capacity) { this._core = createCore(capacity); }
        get size() { return this._core.size; }
        getPage(spaceId, pageNo) { return this._core.get(`${spaceId}\0${pageNo}`); }
        putPage(spaceId, pageNo, pageFrame) { this._core.put(`${spaceId}\0${pageNo}`, pageFrame, spaceId); }
        dropSpace(spaceId) { return this._core.deleteGroup(spaceId); }
      };
    },
    callGet(c, ns, idx) {
      const sp = ns === 'cap' ? (idx % 4) + 1 : (ns === 'hot' ? 10 : (ns === 'scan' ? 20 : (ns === 'ep1' ? 30 : (ns === 'ep2' ? 40 : (ns === 'fastHot' ? 50 : 60)))));
      return c.getPage(sp, idx);
    },
    callPut(c, ns, idx, val) {
      const sp = ns === 'cap' ? (idx % 4) + 1 : (ns === 'hot' ? 10 : (ns === 'scan' ? 20 : (ns === 'ep1' ? 30 : (ns === 'ep2' ? 40 : (ns === 'fastHot' ? 50 : 60)))));
      c.putPage(sp, idx, val);
    },
    testDomainInvalidation(Cls) {
      const c = new Cls(16);
      c.putPage(1, 100, { v: 'a' });
      c.putPage(1, 101, { v: 'b' });
      c.putPage(10, 100, { v: 'c' });
      c.putPage(1, 100, { v: 'a2' });
      if (c.getPage(1, 100)?.v !== 'a2' || c.size !== 3) return false;
      if (c.dropSpace(1) !== 2 || c.size !== 1) return false;
      return c.getPage(1, 100) === null && c.getPage(10, 100)?.v === 'c' && c.dropSpace(1) === 0;
    },
  }),

  makeS3FifoTask({
    id: 'cdn-edge-object-cache',
    className: 'CdnEdgeObjectCache',
    spec: `Implement a bounded-capacity CDN edge asset cache class \`CdnEdgeObjectCache\` that protects popular assets against one-hit crawler sweeps and adapts across regional traffic shifts while strictly bounding live cached asset objects.

### Exported API & Exact Types
- \`constructor(capacity: number)\` — \`capacity\` is an integer \`>= 8\`. Live retained \`assetObj\` references MUST NEVER exceed \`capacity\`.
- \`get size(): number\` — returns current live cached asset count (\`0 <= size <= capacity\`).
- \`fetchAsset(originHost: string, pathKey: string): object | null\` — returns the cached \`assetObj\` on hit, or \`null\` on miss.
- \`storeAsset(originHost: string, pathKey: string, assetObj: object): void\` — inserts or updates \`assetObj\` for \`(originHost, pathKey)\`.
- \`purgeHost(originHost: string): number\` — removes all currently live cached assets for \`originHost\` (must not affect sibling prefixes like \`"img1"\` vs \`"img10"\`) and returns the exact integer count removed.

### Capacity, Eviction & Performance Requirements
1. **Strict Live-Value Capacity Bound**: Live retained \`assetObj\` references MUST NEVER exceed \`capacity\`.
2. **Crawler-Scan Flood Resistance**: After warming \`0.70 * capacity\` hot assets (4 passes) and absorbing \`5 * capacity\` one-hit crawler URL misses/inserts, re-fetching the hot assets MUST achieve \`>= 75%\` hit rate.
3. **Traffic Phase-Shift Adaptation**: After \`60\` passes over an Epoch-1 hot asset set (\`0.90 * capacity\`) followed by a shift to a disjoint Epoch-2 asset set (\`0.75 * capacity\`), after 6 warmup passes over Epoch-2 the measured Epoch-2 hit rate MUST reach \`>= 75%\`.
4. **O(1) Amortized Throughput**: Must execute 25,000 operations at \`capacity = 800\` in amortized \`O(1)\` time per operation.`,
    buildClassWithCore(createCore) {
      return class CdnEdgeObjectCache {
        constructor(capacity) { this._core = createCore(capacity); }
        get size() { return this._core.size; }
        fetchAsset(originHost, pathKey) { return this._core.get(JSON.stringify([originHost, pathKey])); }
        storeAsset(originHost, pathKey, assetObj) { this._core.put(JSON.stringify([originHost, pathKey]), assetObj, originHost); }
        purgeHost(originHost) { return this._core.deleteGroup(originHost); }
      };
    },
    callGet(c, ns, idx) { return c.fetchAsset('host_' + ns, '/asset/' + idx); },
    callPut(c, ns, idx, val) { c.storeAsset('host_' + ns, '/asset/' + idx, val); },
    testDomainInvalidation(Cls) {
      const c = new Cls(16);
      c.storeAsset('img1.cdn', '/a.png', { id: 1 });
      c.storeAsset('img1.cdn', '/b.png', { id: 2 });
      c.storeAsset('img1.cdn.extra', '/a.png', { id: 3 });
      c.storeAsset('img1.cdn', '/a.png', { id: 11 });
      if (c.fetchAsset('img1.cdn', '/a.png')?.id !== 11 || c.size !== 3) return false;
      if (c.purgeHost('img1.cdn') !== 2 || c.size !== 1) return false;
      return c.fetchAsset('img1.cdn', '/a.png') === null && c.fetchAsset('img1.cdn.extra', '/a.png')?.id === 3;
    },
  }),

  makeS3FifoTask({
    id: 'vector-embedding-lookup-cache',
    className: 'EmbeddingVectorCache',
    spec: `Implement a bounded-capacity vector embedding lookup cache class \`EmbeddingVectorCache\` that resists cold corpus re-indexing scans and adapts when query topics shift across epochs while keeping live embedding objects strictly within capacity.

### Exported API & Exact Types
- \`constructor(capacity: number)\` — \`capacity\` is an integer \`>= 8\`. Live retained \`vecEntry\` objects MUST NEVER exceed \`capacity\`.
- \`get size(): number\` — returns current live cached embedding count (\`0 <= size <= capacity\`).
- \`getEmbedding(modelTag: string, docHash: string): object | null\` — returns cached \`vecEntry\` on hit, or \`null\` on miss.
- \`putEmbedding(modelTag: string, docHash: string, vecEntry: object): void\` — inserts or updates \`vecEntry\` for \`(modelTag, docHash)\`.
- \`deleteDoc(modelTag: string, docHash: string): boolean\` — removes \`(modelTag, docHash)\` if live and returns \`true\` if a live entry was removed, else \`false\`.

### Capacity, Eviction & Performance Requirements
1. **Strict Live-Value Capacity Bound**: Live retained \`vecEntry\` references MUST NEVER exceed \`capacity\`.
2. **Batch-Scan Resistance**: After warming \`0.70 * capacity\` hot query embeddings (4 passes) and streaming \`5 * capacity\` one-hit batch-ingestion embeddings, re-querying the hot embeddings MUST achieve \`>= 75%\` hit rate.
3. **Topic Phase-Shift Adaptation**: After \`60\` passes over an Epoch-1 hot topic set (\`0.90 * capacity\`) followed by a shift to a disjoint Epoch-2 topic set (\`0.75 * capacity\`), after 6 warmup passes over Epoch-2 the measured Epoch-2 hit rate MUST reach \`>= 75%\`.
4. **O(1) Amortized Throughput**: Must execute 25,000 operations at \`capacity = 800\` in amortized \`O(1)\` time per operation.`,
    buildClassWithCore(createCore) {
      return class EmbeddingVectorCache {
        constructor(capacity) { this._core = createCore(capacity); }
        get size() { return this._core.size; }
        getEmbedding(modelTag, docHash) { return this._core.get(JSON.stringify([modelTag, docHash])); }
        putEmbedding(modelTag, docHash, vecEntry) { this._core.put(JSON.stringify([modelTag, docHash]), vecEntry, modelTag); }
        deleteDoc(modelTag, docHash) { return this._core.deleteKey(JSON.stringify([modelTag, docHash])); }
      };
    },
    callGet(c, ns, idx) { return c.getEmbedding('m_' + ns, 'doc_' + idx); },
    callPut(c, ns, idx, val) { c.putEmbedding('m_' + ns, 'doc_' + idx, val); },
    testDomainInvalidation(Cls) {
      const c = new Cls(16);
      c.putEmbedding('v1', 'h1', { d: 1 });
      c.putEmbedding('v1:h1', 'x', { d: 2 });
      c.putEmbedding('v1', 'h1', { d: 9 });
      if (c.getEmbedding('v1', 'h1')?.d !== 9 || c.size !== 2) return false;
      if (c.deleteDoc('v1', 'h1') !== true || c.deleteDoc('v1', 'h1') !== false) return false;
      return c.getEmbedding('v1', 'h1') === null && c.getEmbedding('v1:h1', 'x')?.d === 2 && c.size === 1;
    },
  }),

  makeS3FifoTask({
    id: 'tenant-session-policy-cache',
    className: 'TenantSessionCache',
    spec: `Implement a bounded-capacity multi-tenant session policy cache class \`TenantSessionCache\` that resists credential-stuffing random-session scans and timezone shift turnovers while strictly bounding live session objects.

### Exported API & Exact Types
- \`constructor(capacity: number)\` — \`capacity\` is an integer \`>= 8\`. Live retained \`sessionObj\` references MUST NEVER exceed \`capacity\`.
- \`get size(): number\` — returns current live cached session count (\`0 <= size <= capacity\`).
- \`getSession(tenantId: string, sessionId: string): object | null\` — returns cached \`sessionObj\` on hit, or \`null\` on miss.
- \`putSession(tenantId: string, sessionId: string, sessionObj: object): void\` — inserts or updates \`sessionObj\` for \`(tenantId, sessionId)\`.
- \`revokeTenant(tenantId: string): number\` — evicts all currently live sessions for \`tenantId\` (without affecting \`tenantId + "0"\`) and returns the exact integer count of live sessions removed.

### Capacity, Eviction & Performance Requirements
1. **Strict Live-Value Capacity Bound**: Live retained \`sessionObj\` references MUST NEVER exceed \`capacity\`.
2. **Dictionary-Scan Resistance**: After warming \`0.70 * capacity\` active sessions (4 passes) and absorbing \`5 * capacity\` one-hit scan sessions, re-reading the active sessions MUST achieve \`>= 75%\` hit rate.
3. **Regional Shift Adaptation**: After \`60\` passes over an Epoch-1 regional cohort (\`0.90 * capacity\`) followed by a shift to a disjoint Epoch-2 cohort (\`0.75 * capacity\`), after 6 warmup passes over Epoch-2 the measured Epoch-2 hit rate MUST reach \`>= 75%\`.
4. **O(1) Amortized Throughput**: Must execute 25,000 operations at \`capacity = 800\` in amortized \`O(1)\` time per operation.`,
    buildClassWithCore(createCore) {
      return class TenantSessionCache {
        constructor(capacity) { this._core = createCore(capacity); }
        get size() { return this._core.size; }
        getSession(tenantId, sessionId) { return this._core.get(JSON.stringify([tenantId, sessionId])); }
        putSession(tenantId, sessionId, sessionObj) { this._core.put(JSON.stringify([tenantId, sessionId]), sessionObj, tenantId); }
        revokeTenant(tenantId) { return this._core.deleteGroup(tenantId); }
      };
    },
    callGet(c, ns, idx) { return c.getSession('ten_' + ns, 'sid_' + idx); },
    callPut(c, ns, idx, val) { c.putSession('ten_' + ns, 'sid_' + idx, val); },
    testDomainInvalidation(Cls) {
      const c = new Cls(16);
      c.putSession('t1', 's1', { u: 1 });
      c.putSession('t1', 's2', { u: 2 });
      c.putSession('t10', 's1', { u: 3 });
      if (c.revokeTenant('t1') !== 2 || c.size !== 1) return false;
      return c.getSession('t1', 's1') === null && c.getSession('t10', 's1')?.u === 3;
    },
  }),

  makeS3FifoTask({
    id: 'orm-prepared-query-cache',
    className: 'PreparedQueryResultCache',
    spec: `Implement a bounded-capacity ORM query result cache class \`PreparedQueryResultCache\` supporting per-table invalidation, ETL report scan resistance, and workload phase-shift adaptation under a strict live-object memory bound.

### Exported API & Exact Types
- \`constructor(capacity: number)\` — \`capacity\` is an integer \`>= 8\`. Live retained \`rowSetObj\` references MUST NEVER exceed \`capacity\`.
- \`get size(): number\` — returns current live cached query result count (\`0 <= size <= capacity\`).
- \`getResult(tableName: string, queryDigest: string): object | null\` — returns cached \`rowSetObj\` on hit, or \`null\` on miss.
- \`putResult(tableName: string, queryDigest: string, rowSetObj: object): void\` — inserts or updates \`rowSetObj\` for \`(tableName, queryDigest)\`.
- \`invalidateTable(tableName: string): number\` — removes all currently live cached results for \`tableName\` (must distinguish \`"orders"\` from \`"orders_archive"\`) and returns the exact integer count removed.

### Capacity, Eviction & Performance Requirements
1. **Strict Live-Value Capacity Bound**: Live retained \`rowSetObj\` references MUST NEVER exceed \`capacity\`.
2. **ETL Report Scan Resistance**: After warming \`0.70 * capacity\` hot OLTP queries (4 passes) and running \`5 * capacity\` one-hit paginated ETL export queries, re-running the hot OLTP queries MUST achieve \`>= 75%\` hit rate.
3. **Workload Phase-Shift Adaptation**: After \`60\` passes over an Epoch-1 query set (\`0.90 * capacity\`) followed by a shift to a disjoint Epoch-2 query set (\`0.75 * capacity\`), after 6 warmup passes over Epoch-2 the measured Epoch-2 hit rate MUST reach \`>= 75%\`.
4. **O(1) Amortized Throughput**: Must execute 25,000 operations at \`capacity = 800\` in amortized \`O(1)\` time per operation.`,
    buildClassWithCore(createCore) {
      return class PreparedQueryResultCache {
        constructor(capacity) { this._core = createCore(capacity); }
        get size() { return this._core.size; }
        getResult(tableName, queryDigest) { return this._core.get(JSON.stringify([tableName, queryDigest])); }
        putResult(tableName, queryDigest, rowSetObj) { this._core.put(JSON.stringify([tableName, queryDigest]), rowSetObj, tableName); }
        invalidateTable(tableName) { return this._core.deleteGroup(tableName); }
      };
    },
    callGet(c, ns, idx) { return c.getResult('tbl_' + ns, 'q_' + idx); },
    callPut(c, ns, idx, val) { c.putResult('tbl_' + ns, 'q_' + idx, val); },
    testDomainInvalidation(Cls) {
      const c = new Cls(16);
      c.putResult('orders', 'q1', { rows: 1 });
      c.putResult('orders', 'q2', { rows: 2 });
      c.putResult('orders_archive', 'q1', { rows: 9 });
      if (c.invalidateTable('orders') !== 2 || c.size !== 1) return false;
      return c.getResult('orders', 'q1') === null && c.getResult('orders_archive', 'q1')?.rows === 9;
    },
  }),
];
