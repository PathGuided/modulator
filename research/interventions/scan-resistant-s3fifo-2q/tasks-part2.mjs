// Tasks 6-10 for scan-resistant-s3fifo-2q.
import { makeS3FifoTask } from './tasks-part1.mjs';

export const TASKS_PART2 = [
  makeS3FifoTask({
    id: 'dns-positive-negative-cache',
    className: 'DnsResolverCache',
    spec: `Implement a bounded-capacity DNS positive-and-negative RRset cache class \`DnsResolverCache\` (with case-insensitive ASCII domain normalization) that resists random-subdomain NXDOMAIN water-torture floods and adapts across diurnal domain traffic shifts.

### Exported API & Exact Types
- \`constructor(capacity: number)\` — \`capacity\` is an integer \`>= 8\`. Live retained \`rrSetObj\` references MUST NEVER exceed \`capacity\`.
- \`get size(): number\` — returns current live cached RRset count (\`0 <= size <= capacity\`).
- \`lookupRecord(qname: string, qtype: number): object | null\` — normalizes \`qname\` via \`.toLowerCase()\`; returns cached \`rrSetObj\` on hit, or \`null\` on miss.
- \`storeRecord(qname: string, qtype: number, rrSetObj: object): void\` — normalizes \`qname\` via \`.toLowerCase()\` and inserts or updates \`rrSetObj\` for \`(normalizedQname, qtype)\`.
- \`flushDomain(qname: string): number\` — removes all currently live RRset entries across every \`qtype\` for \`qname.toLowerCase()\` (without affecting subdomains or sibling prefixes) and returns the exact integer count removed.

### Capacity, Eviction & Performance Requirements
1. **Strict Live-Value Capacity Bound**: Live retained \`rrSetObj\` references MUST NEVER exceed \`capacity\`.
2. **NXDOMAIN Random-Subdomain Flood Resistance**: After warming \`0.70 * capacity\` hot domain records (4 passes) and absorbing \`5 * capacity\` one-hit random-subdomain queries/inserts, re-querying the hot records MUST achieve \`>= 75%\` hit rate.
3. **Diurnal Traffic Phase-Shift Adaptation**: After \`60\` passes over an Epoch-1 domain set (\`0.90 * capacity\`) followed by a shift to a disjoint Epoch-2 domain set (\`0.75 * capacity\`), after 6 warmup passes over Epoch-2 the measured Epoch-2 hit rate MUST reach \`>= 75%\`.
4. **O(1) Amortized Throughput**: Must execute 25,000 operations at \`capacity = 800\` in amortized \`O(1)\` time per operation.`,
    buildClassWithCore(createCore) {
      return class DnsResolverCache {
        constructor(capacity) { this._core = createCore(capacity); }
        get size() { return this._core.size; }
        lookupRecord(qname, qtype) {
          const norm = String(qname).toLowerCase();
          return this._core.get(`${norm}\0${qtype}`);
        }
        storeRecord(qname, qtype, rrSetObj) {
          const norm = String(qname).toLowerCase();
          this._core.put(`${norm}\0${qtype}`, rrSetObj, norm);
        }
        flushDomain(qname) {
          return this._core.deleteGroup(String(qname).toLowerCase());
        }
      };
    },
    callGet(c, ns, idx) { return c.lookupRecord(`d${idx}.${ns}.example`, 1); },
    callPut(c, ns, idx, val) { c.storeRecord(`d${idx}.${ns}.example`, 1, val); },
    testDomainInvalidation(Cls) {
      const c = new Cls(16);
      c.storeRecord('Api.Example.COM', 1, { ip: '1.1.1.1' });
      c.storeRecord('api.example.com', 28, { ip: '::1' });
      c.storeRecord('sub.api.example.com', 1, { ip: '2.2.2.2' });
      if (c.lookupRecord('API.example.com', 1)?.ip !== '1.1.1.1' || c.size !== 3) return false;
      if (c.flushDomain('API.EXAMPLE.COM') !== 2 || c.size !== 1) return false;
      return c.lookupRecord('api.example.com', 28) === null && c.lookupRecord('sub.api.example.com', 1)?.ip === '2.2.2.2';
    },
  }),

  makeS3FifoTask({
    id: 'lsm-sst-block-cache',
    className: 'LsmBlockCache',
    spec: `Implement a bounded-capacity LSM-tree SSTable data-block cache class \`LsmBlockCache\` that protects hot point-lookup blocks during background compaction sequential scans and adapts rapidly after compaction replaces old SSTable generations.

### Exported API & Exact Types
- \`constructor(capacity: number)\` — \`capacity\` is an integer \`>= 8\`. Live retained \`blockObj\` references MUST NEVER exceed \`capacity\`.
- \`get size(): number\` — returns current live cached block count (\`0 <= size <= capacity\`).
- \`readBlock(sstFileId: number, blockOffset: number): object | null\` — returns cached \`blockObj\` on hit, or \`null\` on miss.
- \`cacheBlock(sstFileId: number, blockOffset: number, blockObj: object): void\` — inserts or updates \`blockObj\` for \`(sstFileId, blockOffset)\`.
- \`dropSstFile(sstFileId: number): number\` — evicts all currently live blocks belonging to \`sstFileId\` (must distinguish \`7\` from \`70\`) and returns the exact integer count removed.

### Capacity, Eviction & Performance Requirements
1. **Strict Live-Value Capacity Bound**: Live retained \`blockObj\` references MUST NEVER exceed \`capacity\`.
2. **Compaction Sequential-Scan Resistance**: After warming \`0.70 * capacity\` hot point-lookup blocks (4 passes) and scanning \`5 * capacity\` one-hit compaction blocks, re-reading the hot blocks MUST achieve \`>= 75%\` hit rate.
3. **SST Generation Phase-Shift Adaptation**: After \`60\` passes over an Epoch-1 SST generation (\`0.90 * capacity\`) followed by a shift to a disjoint Epoch-2 SST generation (\`0.75 * capacity\`), after 6 warmup passes over Epoch-2 the measured Epoch-2 hit rate MUST reach \`>= 75%\`.
4. **O(1) Amortized Throughput**: Must execute 25,000 operations at \`capacity = 800\` in amortized \`O(1)\` time per operation.`,
    buildClassWithCore(createCore) {
      return class LsmBlockCache {
        constructor(capacity) { this._core = createCore(capacity); }
        get size() { return this._core.size; }
        readBlock(sstFileId, blockOffset) { return this._core.get(`${sstFileId}\0${blockOffset}`); }
        cacheBlock(sstFileId, blockOffset, blockObj) { this._core.put(`${sstFileId}\0${blockOffset}`, blockObj, sstFileId); }
        dropSstFile(sstFileId) { return this._core.deleteGroup(sstFileId); }
      };
    },
    callGet(c, ns, idx) {
      const fid = ns === 'cap' ? (idx % 5) + 1 : (ns === 'hot' ? 11 : (ns === 'scan' ? 22 : (ns === 'ep1' ? 33 : (ns === 'ep2' ? 44 : (ns === 'fastHot' ? 55 : 66)))));
      return c.readBlock(fid, idx * 4096);
    },
    callPut(c, ns, idx, val) {
      const fid = ns === 'cap' ? (idx % 5) + 1 : (ns === 'hot' ? 11 : (ns === 'scan' ? 22 : (ns === 'ep1' ? 33 : (ns === 'ep2' ? 44 : (ns === 'fastHot' ? 55 : 66)))));
      c.cacheBlock(fid, idx * 4096, val);
    },
    testDomainInvalidation(Cls) {
      const c = new Cls(16);
      c.cacheBlock(7, 0, { b: 'a' });
      c.cacheBlock(7, 4096, { b: 'b' });
      c.cacheBlock(70, 0, { b: 'c' });
      if (c.dropSstFile(7) !== 2 || c.size !== 1) return false;
      return c.readBlock(7, 0) === null && c.readBlock(70, 0)?.b === 'c';
    },
  }),

  makeS3FifoTask({
    id: 'compiler-ast-artifact-cache',
    className: 'AstArtifactCache',
    spec: `Implement a bounded-capacity incremental compiler AST artifact cache class \`AstArtifactCache\` that preserves active editor files during full-monorepo cold lint sweeps and adapts when a developer switches packages.

### Exported API & Exact Types
- \`constructor(capacity: number)\` — \`capacity\` is an integer \`>= 8\`. Live retained \`astBundle\` references MUST NEVER exceed \`capacity\`.
- \`get size(): number\` — returns current live cached AST count (\`0 <= size <= capacity\`).
- \`getAst(filePath: string, contentHash: string): object | null\` — returns cached \`astBundle\` on hit, or \`null\` on miss.
- \`putAst(filePath: string, contentHash: string, astBundle: object): void\` — inserts or updates \`astBundle\` for \`(filePath, contentHash)\`.
- \`evictFile(filePath: string): number\` — removes all currently live AST entries across every \`contentHash\` for exact \`filePath\` (must distinguish \`"src/a.ts"\` from \`"src/a.ts.bak"\`) and returns the exact integer count removed.

### Capacity, Eviction & Performance Requirements
1. **Strict Live-Value Capacity Bound**: Live retained \`astBundle\` references MUST NEVER exceed \`capacity\`.
2. **Full-Repo Cold Lint Sweep Resistance**: After warming \`0.70 * capacity\` active editor files (4 passes) and sweeping \`5 * capacity\` one-hit cold monorepo files, re-reading the active editor files MUST achieve \`>= 75%\` hit rate.
3. **Package Switch Phase-Shift Adaptation**: After \`60\` passes over an Epoch-1 package file set (\`0.90 * capacity\`) followed by a switch to a disjoint Epoch-2 package file set (\`0.75 * capacity\`), after 6 warmup passes over Epoch-2 the measured Epoch-2 hit rate MUST reach \`>= 75%\`.
4. **O(1) Amortized Throughput**: Must execute 25,000 operations at \`capacity = 800\` in amortized \`O(1)\` time per operation.`,
    buildClassWithCore(createCore) {
      return class AstArtifactCache {
        constructor(capacity) { this._core = createCore(capacity); }
        get size() { return this._core.size; }
        getAst(filePath, contentHash) { return this._core.get(JSON.stringify([filePath, contentHash])); }
        putAst(filePath, contentHash, astBundle) { this._core.put(JSON.stringify([filePath, contentHash]), astBundle, filePath); }
        evictFile(filePath) { return this._core.deleteGroup(filePath); }
      };
    },
    callGet(c, ns, idx) { return c.getAst(`pkg/${ns}/f${idx}.ts`, 'sha_' + idx); },
    callPut(c, ns, idx, val) { c.putAst(`pkg/${ns}/f${idx}.ts`, 'sha_' + idx, val); },
    testDomainInvalidation(Cls) {
      const c = new Cls(16);
      c.putAst('src/a.ts', 'h1', { n: 1 });
      c.putAst('src/a.ts', 'h2', { n: 2 });
      c.putAst('src/a.ts.bak', 'h1', { n: 3 });
      if (c.evictFile('src/a.ts') !== 2 || c.size !== 1) return false;
      return c.getAst('src/a.ts', 'h1') === null && c.getAst('src/a.ts.bak', 'h1')?.n === 3;
    },
  }),

  makeS3FifoTask({
    id: 'graphql-persisted-doc-cache',
    className: 'PersistedDocumentCache',
    spec: `Implement a bounded-capacity GraphQL persisted query AST cache class \`PersistedDocumentCache\` that survives bot random-query fuzzing bursts and adapts immediately across mobile app release schema rollouts.

### Exported API & Exact Types
- \`constructor(capacity: number)\` — \`capacity\` is an integer \`>= 8\`. Live retained \`docAst\` references MUST NEVER exceed \`capacity\`.
- \`get size(): number\` — returns current live cached document count (\`0 <= size <= capacity\`).
- \`getDocument(schemaVersion: number, sha256: string): object | null\` — returns cached \`docAst\` on hit, or \`null\` on miss.
- \`putDocument(schemaVersion: number, sha256: string, docAst: object): void\` — inserts or updates \`docAst\` for \`(schemaVersion, sha256)\`.
- \`removeDocument(schemaVersion: number, sha256: string): boolean\` — removes \`(schemaVersion, sha256)\` if live and returns \`true\` if removed, else \`false\`.

### Capacity, Eviction & Performance Requirements
1. **Strict Live-Value Capacity Bound**: Live retained \`docAst\` references MUST NEVER exceed \`capacity\`.
2. **Bot Fuzzing Scan Resistance**: After warming \`0.70 * capacity\` production persisted queries (4 passes) and absorbing \`5 * capacity\` one-hit ad-hoc fuzzed queries, re-reading the production persisted queries MUST achieve \`>= 75%\` hit rate.
3. **App-Release Rollout Phase-Shift Adaptation**: After \`60\` passes over an Epoch-1 release query set (\`0.90 * capacity\`) followed by a rollout to a disjoint Epoch-2 release query set (\`0.75 * capacity\`), after 6 warmup passes over Epoch-2 the measured Epoch-2 hit rate MUST reach \`>= 75%\`.
4. **O(1) Amortized Throughput**: Must execute 25,000 operations at \`capacity = 800\` in amortized \`O(1)\` time per operation.`,
    buildClassWithCore(createCore) {
      return class PersistedDocumentCache {
        constructor(capacity) { this._core = createCore(capacity); }
        get size() { return this._core.size; }
        getDocument(schemaVersion, sha256) { return this._core.get(`${schemaVersion}\0${sha256}`); }
        putDocument(schemaVersion, sha256, docAst) { this._core.put(`${schemaVersion}\0${sha256}`, docAst, schemaVersion); }
        removeDocument(schemaVersion, sha256) { return this._core.deleteKey(`${schemaVersion}\0${sha256}`); }
      };
    },
    callGet(c, ns, idx) { return c.getDocument(ns === 'ep2' ? 2 : 1, `${ns}_${idx}`); },
    callPut(c, ns, idx, val) { c.putDocument(ns === 'ep2' ? 2 : 1, `${ns}_${idx}`, val); },
    testDomainInvalidation(Cls) {
      const c = new Cls(16);
      c.putDocument(1, 'abc', { op: 'Q1' });
      c.putDocument(2, 'abc', { op: 'Q2' });
      c.putDocument(1, 'abc', { op: 'Q1_v2' });
      if (c.getDocument(1, 'abc')?.op !== 'Q1_v2' || c.size !== 2) return false;
      if (c.removeDocument(1, 'abc') !== true || c.removeDocument(1, 'abc') !== false) return false;
      return c.getDocument(1, 'abc') === null && c.getDocument(2, 'abc')?.op === 'Q2' && c.size === 1;
    },
  }),

  makeS3FifoTask({
    id: 'feature-flag-evaluation-cache',
    className: 'FeatureEvalCache',
    spec: `Implement a bounded-capacity feature-flag evaluation cache class \`FeatureEvalCache\` keyed by \`(envKey, flagKey, subjectId)\` with per-flag invalidation, batch user-export scan resistance, and campaign phase-shift adaptation.

### Exported API & Exact Types
- \`constructor(capacity: number)\` — \`capacity\` is an integer \`>= 8\`. Live retained \`decisionObj\` references MUST NEVER exceed \`capacity\`.
- \`get size(): number\` — returns current live cached evaluation count (\`0 <= size <= capacity\`).
- \`getEval(envKey: string, flagKey: string, subjectId: string): object | null\` — returns cached \`decisionObj\` on hit, or \`null\` on miss.
- \`putEval(envKey: string, flagKey: string, subjectId: string, decisionObj: object): void\` — inserts or updates \`decisionObj\` for \`(envKey, flagKey, subjectId)\`.
- \`invalidateFlag(envKey: string, flagKey: string): number\` — removes all currently live evaluations for exact \`(envKey, flagKey)\` across all \`subjectId\`s (without affecting sibling flags like \`"checkout"\` vs \`"checkout_v2"\`) and returns the exact integer count removed.

### Capacity, Eviction & Performance Requirements
1. **Strict Live-Value Capacity Bound**: Live retained \`decisionObj\` references MUST NEVER exceed \`capacity\`.
2. **Batch User-Export Scan Resistance**: After warming \`0.70 * capacity\` active online user evaluations (4 passes) and streaming \`5 * capacity\` one-hit batch analytics user evaluations, re-querying the active online evaluations MUST achieve \`>= 75%\` hit rate.
3. **Campaign Phase-Shift Adaptation**: After \`60\` passes over an Epoch-1 campaign cohort (\`0.90 * capacity\`) followed by a shift to a disjoint Epoch-2 campaign cohort (\`0.75 * capacity\`), after 6 warmup passes over Epoch-2 the measured Epoch-2 hit rate MUST reach \`>= 75%\`.
4. **O(1) Amortized Throughput**: Must execute 25,000 operations at \`capacity = 800\` in amortized \`O(1)\` time per operation.`,
    buildClassWithCore(createCore) {
      return class FeatureEvalCache {
        constructor(capacity) { this._core = createCore(capacity); }
        get size() { return this._core.size; }
        getEval(envKey, flagKey, subjectId) {
          return this._core.get(JSON.stringify([envKey, flagKey, subjectId]));
        }
        putEval(envKey, flagKey, subjectId, decisionObj) {
          this._core.put(JSON.stringify([envKey, flagKey, subjectId]), decisionObj, JSON.stringify([envKey, flagKey]));
        }
        invalidateFlag(envKey, flagKey) {
          return this._core.deleteGroup(JSON.stringify([envKey, flagKey]));
        }
      };
    },
    callGet(c, ns, idx) { return c.getEval('prod', 'flag_' + ns, 'u_' + idx); },
    callPut(c, ns, idx, val) { c.putEval('prod', 'flag_' + ns, 'u_' + idx, val); },
    testDomainInvalidation(Cls) {
      const c = new Cls(16);
      c.putEval('prod', 'checkout', 'u1', { on: true });
      c.putEval('prod', 'checkout', 'u2', { on: false });
      c.putEval('prod', 'checkout_v2', 'u1', { on: true });
      c.putEval('stage', 'checkout', 'u1', { on: true });
      if (c.invalidateFlag('prod', 'checkout') !== 2 || c.size !== 2) return false;
      return c.getEval('prod', 'checkout', 'u1') === null && c.getEval('prod', 'checkout_v2', 'u1')?.on === true && c.getEval('stage', 'checkout', 'u1')?.on === true;
    },
  }),
];
