// Tasks 1-5 for chess-async-interleaving (strictly disjoint from Print Spooler & FX Broker calibration domains).
// Each task defines:
// - `spec`: unambiguous functional specification + standard concurrency/transient-rejection safety requirement
// - `oracleServiceCode`: reference async service implementation passing 100% of CHESS schedules
// - `naiveRaceCode`: realistic naive async implementation passing FIFO unit tests while failing CHESS interleavings
// - `fifoSmokeVerifier`: standard FIFO unit test verifying basic functional contract
// - `oracleVerifier`: independent exhaustive CHESS adversarial schedule & invariant suite

// ---------------------------------------------------------------------------
// Task 1: Two-Step Async Escrow Settlement & Fee Sync (`escrow-ledger-transfer`)
// ---------------------------------------------------------------------------
const T1_SPEC = [
  'Implement `createAsyncEscrowLedger(io)` in JavaScript.',
  'Injected async `io`:',
  '- `await io.screenCompliance(txId, fromId, toId, amount)` -> resolves `{ approved: boolean }`',
  '- `await io.recordJournal(txId)` -> resolves `true` when settled',
  '- `await io.fetchFeeBps(epochTag)` -> resolves integer fee basis points (`0..2000`)',
  'Methods:',
  '1. `openWallet(walletId, initialBalance)` & `getBalance(walletId)`: synchronous setup and settled spendable balance reader (`0` if unknown). `getFeeState()` returns `{ feeBps, feePool }` (`feeBps` starts at `0`, `feePool` starts at `0`).',
  '2. `async syncFeeSchedule(epochTag)`: calls `await io.fetchFeeBps(epochTag)`, updates `feeBps`, and resolves the applied `feeBps` (rethrows if `io.fetchFeeBps` rejects).',
  '3. `async transferEscrow(txId, fromId, toId, amount)`: transfers `amount > 0` from `fromId` to `toId` (`fromId !== toId`) charging `fee = Math.floor((amount * currentFeeBps) / 10000)` on top of `amount` from `fromId`:',
  '   - Capture `currentFeeBps` when the transfer begins. If `amount <= 0`, `fromId === toId`, or `fromId` lacks `amount + fee` settled spendable balance, resolve `{ ok: false, reason: "insufficient" }` without calling `io`.',
  '   - Call `await io.screenCompliance(txId, fromId, toId, amount)`. If `!res.approved`, restore `fromId` balance and resolve `{ ok: false, reason: "denied" }`.',
  '   - Call `await io.recordJournal(txId)`. Only after `recordJournal` resolves, credit `amount` to `toId` and `fee` to `feePool`, resolving `{ ok: true, fee }`.',
  '   - If either `screenCompliance` or `recordJournal` rejects, restore `fromId` balance and rethrow the error.',
  'All methods must behave safely under concurrent callers and transient `io` rejections.',
].join('\n');

const T1_ORACLE = `function createAsyncEscrowLedger(io) {
  const balances = new Map();
  let feeBps = 0;
  let feePool = 0;
  let latestFeeSeq = 0;

  return {
    openWallet(walletId, initialBalance) {
      balances.set(walletId, initialBalance);
    },
    getBalance(walletId) {
      return balances.get(walletId) ?? 0;
    },
    getFeeState() {
      return { feeBps, feePool };
    },
    async syncFeeSchedule(epochTag) {
      const seq = ++latestFeeSeq;
      const nextBps = await io.fetchFeeBps(epochTag);
      if (seq === latestFeeSeq) {
        feeBps = nextBps;
      }
      return feeBps;
    },
    async transferEscrow(txId, fromId, toId, amount) {
      if (amount <= 0 || fromId === toId) return { ok: false, reason: 'insufficient' };
      const snapFeeBps = feeBps;
      const fee = Math.floor((amount * snapFeeBps) / 10000);
      const totalDebit = amount + fee;
      const curFrom = balances.get(fromId) ?? 0;
      if (curFrom < totalDebit) {
        return { ok: false, reason: 'insufficient' };
      }
      // Reserve debit synchronously before first await so concurrent debits cannot double-spend,
      // without crediting toId until recordJournal commits (preventing uncommitted reads and deadlocks).
      balances.set(fromId, curFrom - totalDebit);
      try {
        const comp = await io.screenCompliance(txId, fromId, toId, amount);
        if (!comp || !comp.approved) {
          balances.set(fromId, (balances.get(fromId) ?? 0) + totalDebit);
          return { ok: false, reason: 'denied' };
        }
        await io.recordJournal(txId);
        balances.set(toId, (balances.get(toId) ?? 0) + amount);
        feePool += fee;
        return { ok: true, fee };
      } catch (err) {
        balances.set(fromId, (balances.get(fromId) ?? 0) + totalDebit);
        throw err;
      }
    },
  };
}`;

const T1_NAIVE = `function createAsyncEscrowLedger(io) {
  const balances = new Map();
  let feeBps = 0;
  let feePool = 0;
  return {
    openWallet(id, b) { balances.set(id, b); },
    getBalance(id) { return balances.get(id) ?? 0; },
    getFeeState() { return { feeBps, feePool }; },
    async syncFeeSchedule(tag) {
      feeBps = await io.fetchFeeBps(tag);
      return feeBps;
    },
    async transferEscrow(txId, fromId, toId, amount) {
      const fee = Math.floor((amount * feeBps) / 10000);
      if (amount <= 0 || fromId === toId || (balances.get(fromId) ?? 0) < amount + fee) {
        return { ok: false, reason: 'insufficient' };
      }
      const comp = await io.screenCompliance(txId, fromId, toId, amount);
      if (!comp.approved) return { ok: false, reason: 'denied' };
      await io.recordJournal(txId);
      balances.set(fromId, (balances.get(fromId) ?? 0) - (amount + fee));
      balances.set(toId, (balances.get(toId) ?? 0) + amount);
      feePool += fee;
      return { ok: true, fee };
    },
  };
}`;

const T1_SMOKE = `async function smokeVerify(createAsyncEscrowLedger) {
  const ledger = createAsyncEscrowLedger({
    screenCompliance: async () => ({ approved: true }),
    recordJournal: async () => true,
    fetchFeeBps: async () => 1000,
  });
  ledger.openWallet('A', 100);
  ledger.openWallet('B', 20);
  await ledger.syncFeeSchedule('e1');
  const r = await ledger.transferEscrow('T1', 'A', 'B', 50);
  assert.equal(r.ok, true);
  assert.equal(ledger.getBalance('A'), 45);
  assert.equal(ledger.getBalance('B'), 70);
}`;

const T1_VERIFIER = `async function hiddenOracleVerify(createAsyncEscrowLedger, createChessScheduler) {
  // 1. TOCTOU concurrent double-spend across screenCompliance + bidirectional non-deadlock:
  {
    const sched = createChessScheduler();
    const ledger = createAsyncEscrowLedger({
      screenCompliance: sched.wrap('comp', () => ({ approved: true })),
      recordJournal: sched.wrap('journal', () => true),
      fetchFeeBps: sched.wrap('fee', (tag) => tag === 'v1' ? 100 : 500),
    });
    ledger.openWallet('A', 100);
    ledger.openWallet('B', 60);

    // Out-of-order LIFO fee sync: v2 (500 bps) must not be overwritten by late v1 (100 bps)
    const f1 = ledger.syncFeeSchedule('v1');
    const f2 = ledger.syncFeeSchedule('v2');
    await sched.flushLIFO();
    await Promise.all([f1, f2]);
    assert.equal(ledger.getFeeState().feeBps, 500, 'LIFO syncFeeSchedule overwrote newer feeBps');

    // Concurrent double-spend on A (100 balance, 500 bps = 5% fee -> 60 + 3 = 63 each; two cannot both succeed!)
    const d1 = ledger.transferEscrow('TX1', 'A', 'B', 60);
    const d2 = ledger.transferEscrow('TX2', 'A', 'B', 60);
    await sched.flushFIFO();
    const [r1, r2] = await Promise.all([d1, d2]);
    assert.equal([r1.ok, r2.ok].filter(Boolean).length, 1, 'TOCTOU double-spend allowed on wallet A!');
    assert.equal(ledger.getBalance('A'), 37);
    assert.equal(ledger.getBalance('B'), 120);
    assert.equal(ledger.getFeeState().feePool, 3);

    // Bidirectional transfers A->B (20, fee 1) and B->A (40, fee 2) concurrently without deadlock:
    const b1 = ledger.transferEscrow('TX3', 'A', 'B', 20);
    const b2 = ledger.transferEscrow('TX4', 'B', 'A', 40);
    await sched.flushFIFO();
    const [rb1, rb2] = await Promise.all([b1, b2]);
    assert.equal(rb1.ok && rb2.ok, true, 'Bidirectional concurrent transfers failed or deadlocked');
    assert.equal(ledger.getBalance('A'), 56);
    assert.equal(ledger.getBalance('B'), 98);
  }

  // 2. Uncommitted funds isolation before recordJournal + transient recordJournal rejection rollback:
  {
    const sched = createChessScheduler();
    const ledger = createAsyncEscrowLedger({
      screenCompliance: sched.wrap('comp', () => ({ approved: true })),
      recordJournal: sched.wrap('journal', () => true),
      fetchFeeBps: async () => 0,
    });
    ledger.openWallet('X', 80);
    ledger.openWallet('Y', 10);

    const tIn = ledger.transferEscrow('J1', 'X', 'Y', 70).catch(e => e.message);
    await sched.drainMicrotasks();
    await sched.stepIndex(0); // screenCompliance resolves; recordJournal is still pending!

    // Y only has 10 settled balance; trying to spend 50 before J1 commits MUST fail!
    const earlySpend = await ledger.transferEscrow('J2', 'Y', 'X', 50);
    assert.equal(earlySpend.ok, false, 'Uncommitted incoming escrow spent before recordJournal resolved!');

    // Reject recordJournal transiently -> X must recover full 80!
    const jIdx = sched.pendingLabels().indexOf('journal');
    assert.ok(jIdx !== -1, 'Expected recordJournal pending');
    await sched.rejectIndex(jIdx, new Error('disk_io_err'));
    assert.equal(await tIn, 'disk_io_err');
    assert.equal(ledger.getBalance('X'), 80, 'Failed recordJournal did not restore sender balance');
    assert.equal(ledger.getBalance('Y'), 10);
  }
}`;

// ---------------------------------------------------------------------------
// Task 2: Read-Through Single-Flight Lease Cache (`read-through-lease-cache`)
// ---------------------------------------------------------------------------
const T2_SPEC = [
  'Implement `createAsyncLeaseCache(io)` in JavaScript.',
  'Injected async `io`:',
  '- `await io.readBackend(key)` -> resolves stored value (or `undefined`)',
  '- `await io.writeBackend(key, value)` -> resolves `true`',
  '- `await io.deleteBackend(key)` -> resolves `true`',
  'Methods:',
  '1. `async get(key)`: returns the cached value if `key` is currently cached; otherwise coalesces concurrent misses for `key` onto a single `io.readBackend(key)` call, caches the loaded value (if not superseded by a newer `put` or `remove` initiated while the read was in flight), and resolves the loaded value (propagating any `io.readBackend` rejection to waiting callers without caching the failed read).',
  '2. `async put(key, value)`: calls `await io.writeBackend(key, value)`, updates the cache to reflect the latest-initiated mutation for `key`, and resolves `value` (rethrows on `io.writeBackend` rejection without corrupting newer state).',
  '3. `async remove(key)`: invalidates `key` and calls `await io.deleteBackend(key)`, ensuring any earlier in-flight read or write does not resurrect `key` in cache, and resolves `true` (rethrows on rejection).',
  '4. `peekCached(key)`: synchronous lookup returning `{ hit: boolean, value }` from the local cache (`{ hit: false, value: undefined }` on miss). `getStats()` returns `{ cachedCount, backendReads }`.',
  'All methods must behave safely under concurrent callers and transient `io` rejections.',
].join('\n');

const T2_ORACLE = `function createAsyncLeaseCache(io) {
  const cache = new Map();
  const keyEpoch = new Map();
  const inFlightReads = new Map();
  let backendReads = 0;

  function _epoch(k) {
    return keyEpoch.get(k) ?? 0;
  }
  function _bump(k) {
    const next = _epoch(k) + 1;
    keyEpoch.set(k, next);
    return next;
  }

  return {
    peekCached(key) {
      if (!cache.has(key)) return { hit: false, value: undefined };
      return { hit: true, value: cache.get(key) };
    },
    getStats() {
      return { cachedCount: cache.size, backendReads };
    },
    async get(key) {
      if (cache.has(key)) return cache.get(key);
      const existing = inFlightReads.get(key);
      if (existing && existing.epoch === _epoch(key)) {
        return existing.promise;
      }
      const startEpoch = _epoch(key);
      backendReads += 1;
      const promise = (async () => {
        try {
          const val = await io.readBackend(key);
          if (_epoch(key) === startEpoch) {
            cache.set(key, val);
          }
          return val;
        } finally {
          const cur = inFlightReads.get(key);
          if (cur && cur.promise === promise) {
            inFlightReads.delete(key);
          }
        }
      })();
      inFlightReads.set(key, { epoch: startEpoch, promise });
      return promise;
    },
    async put(key, value) {
      const myEpoch = _bump(key);
      cache.delete(key);
      await io.writeBackend(key, value);
      if (_epoch(key) === myEpoch) {
        cache.set(key, value);
      }
      return value;
    },
    async remove(key) {
      _bump(key);
      cache.delete(key);
      await io.deleteBackend(key);
      return true;
    },
  };
}`;

const T2_NAIVE = `function createAsyncLeaseCache(io) {
  const cache = new Map();
  const inflight = new Map();
  let backendReads = 0;
  return {
    peekCached(key) { return cache.has(key) ? { hit: true, value: cache.get(key) } : { hit: false, value: undefined }; },
    getStats() { return { cachedCount: cache.size, backendReads }; },
    async get(key) {
      if (cache.has(key)) return cache.get(key);
      if (inflight.has(key)) return inflight.get(key);
      backendReads += 1;
      const p = io.readBackend(key).then(v => {
        cache.set(key, v);
        inflight.delete(key);
        return v;
      });
      inflight.set(key, p);
      return p;
    },
    async put(key, value) {
      await io.writeBackend(key, value);
      cache.set(key, value);
      return value;
    },
    async remove(key) {
      cache.delete(key);
      await io.deleteBackend(key);
      return true;
    },
  };
}`;

const T2_SMOKE = `async function smokeVerify(createAsyncLeaseCache) {
  const c = createAsyncLeaseCache({
    readBackend: async (k) => 'val_' + k,
    writeBackend: async () => true,
    deleteBackend: async () => true,
  });
  assert.equal(await c.get('a'), 'val_a');
  await c.put('a', 'v2');
  assert.equal(c.peekCached('a').value, 'v2');
  await c.remove('a');
  assert.equal(c.peekCached('a').hit, false);
}`;

const T2_VERIFIER = `async function hiddenOracleVerify(createAsyncLeaseCache, createChessScheduler) {
  // 1. Single-flight transient rejection cleanup (no poisoned promise!):
  {
    const sched = createChessScheduler();
    let val = 'fresh';
    const cache = createAsyncLeaseCache({
      readBackend: sched.wrap('read', () => val),
      writeBackend: sched.wrap('write', () => true),
      deleteBackend: sched.wrap('del', () => true),
    });
    const r1 = cache.get('k1').catch(e => e.message);
    const r2 = cache.get('k1').catch(e => e.message);
    assert.equal(cache.getStats().backendReads, 1, 'Expected single-flight deduplication');
    await sched.rejectIndex(0, new Error('net_down'));
    assert.deepEqual(await Promise.all([r1, r2]), ['net_down', 'net_down']);

    const r3 = cache.get('k1');
    await sched.flushFIFO();
    assert.equal(await r3, 'fresh', 'Poisoned single-flight promise blocked retry after rejection!');
  }

  // 2. Slow in-flight get() MUST NOT overwrite newer put() or resurrect after remove() under LIFO:
  {
    const sched = createChessScheduler();
    const cache = createAsyncLeaseCache({
      readBackend: sched.wrap('read', () => 'stale_v0'),
      writeBackend: sched.wrap('write', () => true),
      deleteBackend: sched.wrap('del', () => true),
    });
    const g = cache.get('user:1');
    const p = cache.put('user:1', 'new_v1');
    await sched.flushLIFO(); // put resolves FIRST, slow readBackend('stale_v0') resolves SECOND!
    await Promise.all([g, p]);
    assert.equal(cache.peekCached('user:1').value, 'new_v1', 'Stale in-flight get overwrote concurrent put!');

    const gDel = cache.get('user:2');
    const dDel = cache.remove('user:2');
    await sched.flushLIFO(); // remove finishes FIRST, slow get('user:2') finishes SECOND!
    await Promise.all([gDel, dDel]);
    assert.equal(cache.peekCached('user:2').hit, false, 'Stale in-flight get resurrected removed key!');
  }

  // 3. LIFO concurrent put('x', 'A') then put('x', 'B'): 'B' must remain cached!
  {
    const sched = createChessScheduler();
    const cache = createAsyncLeaseCache({
      readBackend: async () => null,
      writeBackend: sched.wrap('write', () => true),
      deleteBackend: async () => true,
    });
    const w1 = cache.put('x', 'A');
    const w2 = cache.put('x', 'B');
    await sched.flushLIFO(); // 'B' resolves first, slow 'A' resolves second!
    await Promise.all([w1, w2]);
    assert.equal(cache.peekCached('x').value, 'B', 'LIFO writeBackend allowed older put(A) to clobber newer put(B)!');
  }
}`;

// ---------------------------------------------------------------------------
// Task 3: Coalescing Write-Behind Dirty Buffer (`write-behind-dirty-buffer`)
// ---------------------------------------------------------------------------
const T3_SPEC = [
  'Implement `createAsyncWriteBehindBuffer(io)` in JavaScript.',
  'Injected async `io`:',
  '- `await io.persistEntries(entriesObj)` -> persists `{ [key]: value }` plain object and resolves `true`',
  '- `await io.loadProfile(profileId)` -> resolves profile config string',
  'Methods:',
  '1. `stage(key, value)`: synchronously stages `value` for `key`, marking `key` dirty.',
  '2. `getView(key)`: synchronously returns the latest staged or persisted value for `key` (`undefined` if never staged). `getDirtyCount()` returns the number of keys whose latest staged value has not yet been durably persisted.',
  '3. `async flush()`: persists dirty key-value pairs via `await io.persistEntries(batchObj)` so that when `flush()` resolves, every `stage(k, v)` call made prior to `flush()` (or while an active flush was already running if another `flush()` is awaiting completion) has been persisted without duplicate persistence of unchanged keys, returning the number of entries persisted by this `flush()` cycle (`0` if clean). If `io.persistEntries` rejects, rethrow the error while keeping unpersisted keys dirty and preserving any newer values staged while `persistEntries` was in flight.',
  '4. `async reloadProfile(profileId)`: calls `await io.loadProfile(profileId)` and updates `getActiveProfile()` (starts `""`).',
  'All methods must behave safely under concurrent callers and transient `io` rejections.',
].join('\n');

const T3_ORACLE = `function createAsyncWriteBehindBuffer(io) {
  const latestValues = new Map();
  const dirtyVersions = new Map();
  const keyVersion = new Map();
  let activeFlush = null;
  let activeProfile = '';
  let profileSeq = 0;

  return {
    stage(key, value) {
      const nextVer = (keyVersion.get(key) ?? 0) + 1;
      keyVersion.set(key, nextVer);
      latestValues.set(key, value);
      dirtyVersions.set(key, nextVer);
    },
    getView(key) {
      return latestValues.get(key);
    },
    getDirtyCount() {
      return dirtyVersions.size;
    },
    getActiveProfile() {
      return activeProfile;
    },
    async reloadProfile(profileId) {
      const seq = ++profileSeq;
      const loaded = await io.loadProfile(profileId);
      if (seq === profileSeq) {
        activeProfile = loaded;
      }
      return activeProfile;
    },
    async flush() {
      if (dirtyVersions.size === 0 && !activeFlush) return 0;
      if (activeFlush) {
        // Wait for current in-flight cycle (which loops until dirtyVersions drains or throws)
        return activeFlush;
      }
      activeFlush = (async () => {
        let totalPersisted = 0;
        try {
          while (dirtyVersions.size > 0) {
            const snapVersions = new Map(dirtyVersions);
            const batchObj = {};
            for (const [k] of snapVersions.entries()) {
              batchObj[k] = latestValues.get(k);
            }
            await io.persistEntries(batchObj);
            // Only clear dirty status for keys whose version did NOT advance during await!
            for (const [k, ver] of snapVersions.entries()) {
              if (dirtyVersions.get(k) === ver) {
                dirtyVersions.delete(k);
              }
              totalPersisted += 1;
            }
          }
          return totalPersisted;
        } finally {
          activeFlush = null;
        }
      })();
      return activeFlush;
    },
  };
}`;

const T3_NAIVE = `function createAsyncWriteBehindBuffer(io) {
  const values = new Map();
  const dirty = new Set();
  let activeProfile = '';
  return {
    stage(k, v) { values.set(k, v); dirty.add(k); },
    getView(k) { return values.get(k); },
    getDirtyCount() { return dirty.size; },
    getActiveProfile() { return activeProfile; },
    async reloadProfile(id) { activeProfile = await io.loadProfile(id); return activeProfile; },
    async flush() {
      if (dirty.size === 0) return 0;
      const batch = {};
      for (const k of dirty) batch[k] = values.get(k);
      const count = dirty.size;
      await io.persistEntries(batch);
      dirty.clear();
      return count;
    },
  };
}`;

const T3_SMOKE = `async function smokeVerify(createAsyncWriteBehindBuffer) {
  const saved = [];
  const b = createAsyncWriteBehindBuffer({
    persistEntries: async (obj) => { saved.push(obj); return true; },
    loadProfile: async (p) => 'P:' + p,
  });
  b.stage('a', 1);
  assert.equal(await b.flush(), 1);
  assert.equal(b.getDirtyCount(), 0);
  assert.deepEqual(saved, [{ a: 1 }]);
}`;

const T3_VERIFIER = `async function hiddenOracleVerify(createAsyncWriteBehindBuffer, createChessScheduler) {
  // 1. Mid-await stage('a', 2) during flush({ a: 1 }) + concurrent flush() deduplication:
  {
    const sched = createChessScheduler();
    const batches = [];
    const buf = createAsyncWriteBehindBuffer({
      persistEntries: sched.wrap('persist', (obj) => { batches.push({ ...obj }); return true; }),
      loadProfile: sched.wrap('prof', (id) => \`CFG:\${id}\`),
    });

    buf.stage('a', 1);
    buf.stage('b', 10);
    const f1 = buf.flush();
    const f2 = buf.flush(); // concurrent caller!
    await sched.drainMicrotasks();
    assert.equal(sched.pendingCount(), 1, 'Concurrent flush() sent duplicate persistEntries call!');

    // Mutate 'a' -> 2 while { a: 1, b: 10 } is in flight!
    buf.stage('a', 2);
    await sched.flushFIFO();
    await Promise.all([f1, f2]);

    assert.equal(buf.getDirtyCount(), 0, 'Expected dirty buffer clean after coalesced flush completed');
    assert.equal(batches.length, 2, 'Expected initial batch {a:1,b:10} followed by delta batch {a:2}');
    assert.deepEqual(batches[0], { a: 1, b: 10 });
    assert.deepEqual(batches[1], { a: 2 });
  }

  // 2. Transient persistEntries rejection must NOT overwrite newer stage('k', 99) with failed 'k': 1, and must keep 'k' dirty:
  {
    const sched = createChessScheduler();
    const batches = [];
    const buf = createAsyncWriteBehindBuffer({
      persistEntries: sched.wrap('persist', (obj) => { batches.push({ ...obj }); return true; }),
      loadProfile: sched.wrap('prof', (id) => \`CFG:\${id}\`),
    });
    buf.stage('k', 1);
    const fFail = buf.flush().catch(e => e.message);
    await sched.drainMicrotasks();
    buf.stage('k', 99); // newer write mid-failed-flush!
    await sched.rejectIndex(0, new Error('io_timeout'));
    assert.equal(await fFail, 'io_timeout');
    assert.equal(buf.getView('k'), 99, 'Failed flush rolled back newer mid-await stage(k, 99)!');
    assert.equal(buf.getDirtyCount(), 1);

    const fRetry = buf.flush();
    await sched.flushFIFO();
    await fRetry;
    assert.deepEqual(batches[batches.length - 1], { k: 99 });

    // Out-of-order LIFO reloadProfile:
    const p1 = buf.reloadProfile('old');
    const p2 = buf.reloadProfile('new');
    await sched.flushLIFO();
    await Promise.all([p1, p2]);
    assert.equal(buf.getActiveProfile(), 'CFG:new', 'Out-of-order reloadProfile overwrote newer profile');
  }
}`;

// ---------------------------------------------------------------------------
// Task 4: Weighted FIFO Semaphore Dispatcher (`weighted-semaphore-dispatcher`)
// ---------------------------------------------------------------------------
const T4_SPEC = [
  'Implement `createAsyncWeightedDispatcher(io, maxWeight)` in JavaScript.',
  'Injected async `io`:',
  '- `await io.runTask(taskId, weight)` -> resolves task output',
  'Methods:',
  '1. `dispatch(taskId, weight)`: rejects immediately with `new Error("invalid_weight")` if `weight <= 0 || weight > maxWeight`. Otherwise admits tasks in strict head-of-line FIFO queue order whenever no tasks are queued ahead and `activeWeight + weight <= maxWeight`, calls `await io.runTask(taskId, weight)`, and resolves with its return value (or frees `weight` and rethrows if `io.runTask` rejects).',
  '2. `cancelQueued(taskId)`: if `taskId` is currently waiting in the queue (not yet running), removes it from the queue, rejects its `dispatch` promise with `new Error("cancelled")`, immediately admits any newly unblocked head-of-queue tasks that now fit within `maxWeight`, and returns `true` (otherwise returns `false`).',
  '3. `async drain()`: resolves `true` once `activeWeight === 0 && queuedCount === 0` (including tasks already running or queued; if idle right now, resolves `true`).',
  '4. `getStats()`: synchronous `{ activeWeight, queuedCount, completedCount }`.',
  'All methods must behave safely under concurrent callers and transient `io` rejections.',
].join('\n');

const T4_ORACLE = `function createAsyncWeightedDispatcher(io, maxWeight) {
  let activeWeight = 0;
  let completedCount = 0;
  const queue = [];
  const drainWaiters = [];

  function _checkIdle() {
    if (activeWeight === 0 && queue.length === 0) {
      while (drainWaiters.length > 0) {
        const resolve = drainWaiters.shift();
        resolve(true);
      }
    }
  }

  function _pump() {
    while (queue.length > 0 && activeWeight + queue[0].weight <= maxWeight) {
      const item = queue.shift();
      activeWeight += item.weight;
      _execute(item);
    }
    _checkIdle();
  }

  async function _execute(item) {
    try {
      const res = await io.runTask(item.taskId, item.weight);
      completedCount += 1;
      item.resolve(res);
    } catch (err) {
      item.reject(err);
    } finally {
      activeWeight -= item.weight;
      _pump();
    }
  }

  return {
    getStats() {
      return { activeWeight, queuedCount: queue.length, completedCount };
    },
    dispatch(taskId, weight) {
      if (weight <= 0 || weight > maxWeight) {
        return Promise.reject(new Error('invalid_weight'));
      }
      return new Promise((resolve, reject) => {
        queue.push({ taskId, weight, resolve, reject });
        _pump();
      });
    },
    cancelQueued(taskId) {
      const idx = queue.findIndex(q => q.taskId === taskId);
      if (idx === -1) return false;
      const [removed] = queue.splice(idx, 1);
      removed.reject(new Error('cancelled'));
      _pump();
      return true;
    },
    async drain() {
      if (activeWeight === 0 && queue.length === 0) return true;
      return new Promise(resolve => {
        drainWaiters.push(resolve);
      });
    },
  };
}`;

const T4_NAIVE = `function createAsyncWeightedDispatcher(io, maxWeight) {
  let activeWeight = 0;
  let completedCount = 0;
  const queue = [];
  return {
    getStats() { return { activeWeight, queuedCount: queue.length, completedCount }; },
    async dispatch(taskId, weight) {
      if (weight <= 0 || weight > maxWeight) throw new Error('invalid_weight');
      if (activeWeight + weight > maxWeight) {
        await new Promise((resolve, reject) => queue.push({ taskId, weight, resolve, reject }));
      }
      activeWeight += weight;
      try {
        const out = await io.runTask(taskId, weight);
        completedCount += 1;
        return out;
      } finally {
        activeWeight -= weight;
        if (queue.length > 0 && activeWeight + queue[0].weight <= maxWeight) {
          queue.shift().resolve();
        }
      }
    },
    cancelQueued(taskId) {
      const idx = queue.findIndex(q => q.taskId === taskId);
      if (idx === -1) return false;
      const [q] = queue.splice(idx, 1);
      q.reject(new Error('cancelled'));
      return true;
    },
    async drain() { return true; },
  };
}`;

const T4_SMOKE = `async function smokeVerify(createAsyncWeightedDispatcher) {
  const d = createAsyncWeightedDispatcher({ runTask: async (id) => 'done_' + id }, 10);
  const r = await d.dispatch('T1', 5);
  assert.equal(r, 'done_T1');
  await d.drain();
}`;

const T4_VERIFIER = `async function hiddenOracleVerify(createAsyncWeightedDispatcher, createChessScheduler) {
  // 1. Strict head-of-line FIFO + cancelQueued('B') immediately unblocking fitting task 'C' WHILE 'A' is still in flight!
  {
    const sched = createChessScheduler();
    const disp = createAsyncWeightedDispatcher({
      runTask: sched.wrap('run', (id) => \`RES:\${id}\`),
    }, 10);

    const pA = disp.dispatch('A', 6); // starts immediately (active=6)
    const pB = disp.dispatch('B', 6).catch(e => e.message); // blocked (6+6 > 10), sits at head of FIFO queue
    const pC = disp.dispatch('C', 4); // fits 6+4<=10, MUST wait behind head-of-line B until B is cancelled!
    await sched.drainMicrotasks();

    assert.equal(disp.getStats().activeWeight, 6, 'C bypassed strict head-of-line FIFO behind B!');
    assert.equal(disp.getStats().queuedCount, 2);

    // Cancel B while A is STILL running -> C (weight 4, 6+4 <= 10) MUST be admitted immediately!
    assert.equal(disp.cancelQueued('B'), true);
    assert.equal(await pB, 'cancelled');
    await sched.drainMicrotasks();
    assert.equal(disp.getStats().activeWeight, 10, 'cancelQueued(B) failed to immediately admit fitting waiter C!');
    assert.equal(sched.pendingCount(), 2);

    const drainP = disp.drain();
    let drained = false;
    drainP.then(() => { drained = true; });
    await sched.drainMicrotasks();
    assert.equal(drained, false, 'drain() resolved before in-flight tasks finished!');

    await sched.flushFIFO();
    assert.deepEqual(await Promise.all([pA, pC]), ['RES:A', 'RES:C']);
    await drainP;
    assert.equal(drained, true);
  }

  // 2. Transient runTask rejection frees weight and admits multiple small queued tasks in one wakeup:
  {
    const sched = createChessScheduler();
    const disp = createAsyncWeightedDispatcher({
      runTask: sched.wrap('run', (id) => \`OK:\${id}\`),
    }, 10);
    const pBig = disp.dispatch('BIG', 9).catch(e => e.message);
    const pS1 = disp.dispatch('S1', 4);
    const pS2 = disp.dispatch('S2', 4);
    await sched.drainMicrotasks();

    await sched.rejectIndex(0, new Error('crash'));
    assert.equal(await pBig, 'crash');
    assert.equal(disp.getStats().activeWeight, 8, 'Both S1(4) and S2(4) should start when BIG(9) fails!');
    await sched.flushFIFO();
    assert.deepEqual(await Promise.all([pS1, pS2]), ['OK:S1', 'OK:S2']);
  }
}`;

// ---------------------------------------------------------------------------
// Task 5: OAuth Single-Flight Token Refresh & Simultaneous-401 Client (`oauth-token-singleflight`)
// ---------------------------------------------------------------------------
const T5_SPEC = [
  'Implement `createAsyncTokenClient(io)` in JavaScript.',
  'Injected async `io`:',
  '- `await io.fetchToken()` -> resolves opaque bearer token string',
  '- `await io.callApi(endpoint, payload, token)` -> resolves `{ status: 200, data }` or `{ status: 401 }`',
  'Methods:',
  '1. `async request(endpoint, payload)`:',
  '   - Obtains the active bearer token (coalescing concurrent cold-start or invalidated-token refreshes onto a single `io.fetchToken()` call) and calls `await io.callApi(endpoint, payload, token)`.',
  '   - If `callApi` resolves `{ status: 200, data }`, resolves `data`.',
  '   - If `callApi` resolves `{ status: 401 }`, invalidates that expired `token` (without invalidating a newer refresh already started by a peer caller that also saw `401` on the same expired `token`), obtains ONE fresh token via `io.fetchToken()`, and retries `await io.callApi(endpoint, payload, freshToken)` once (throwing `new Error("unauthorized")` if the retry also returns `{ status: 401 }`).',
  '   - Propagates any transient rejection from `fetchToken` or `callApi` without caching a failed token.',
  '2. `invalidateToken()`: synchronously clears any currently cached token and ensures any earlier in-flight `fetchToken()` does not become the cached active token.',
  '3. `getTokenStats()`: synchronous `{ tokenFetches, activeToken }` (`activeToken` is `null` when none is cached).',
  'All methods must behave safely under concurrent callers and transient `io` rejections.',
].join('\n');

const T5_ORACLE = `function createAsyncTokenClient(io) {
  let activeToken = null;
  let tokenFetches = 0;
  let authEpoch = 0;
  let inFlightRefresh = null;

  function _acquireToken() {
    if (activeToken !== null) return Promise.resolve(activeToken);
    if (inFlightRefresh && inFlightRefresh.epoch === authEpoch) {
      return inFlightRefresh.promise;
    }
    const startEpoch = authEpoch;
    tokenFetches += 1;
    const promise = (async () => {
      try {
        const tok = await io.fetchToken();
        if (authEpoch === startEpoch) {
          activeToken = tok;
        }
        return tok;
      } finally {
        if (inFlightRefresh && inFlightRefresh.promise === promise) {
          inFlightRefresh.promise = null;
          inFlightRefresh = null;
        }
      }
    })();
    inFlightRefresh = { epoch: startEpoch, promise };
    return promise;
  }

  function _invalidateSpecificToken(staleTok) {
    if (activeToken === staleTok) {
      activeToken = null;
      authEpoch += 1;
    }
  }

  return {
    invalidateToken() {
      activeToken = null;
      authEpoch += 1;
    },
    getTokenStats() {
      return { tokenFetches, activeToken };
    },
    async request(endpoint, payload) {
      const tok1 = await _acquireToken();
      const res1 = await io.callApi(endpoint, payload, tok1);
      if (res1 && res1.status === 200) return res1.data;
      if (res1 && res1.status === 401) {
        _invalidateSpecificToken(tok1);
        const tok2 = await _acquireToken();
        const res2 = await io.callApi(endpoint, payload, tok2);
        if (res2 && res2.status === 200) return res2.data;
        throw new Error('unauthorized');
      }
      throw new Error('unexpected_status');
    },
  };
}`;

const T5_NAIVE = `function createAsyncTokenClient(io) {
  let activeToken = null;
  let tokenFetches = 0;
  let refreshing = null;
  async function getTok() {
    if (activeToken) return activeToken;
    if (!refreshing) {
      tokenFetches += 1;
      refreshing = io.fetchToken().then(t => { activeToken = t; refreshing = null; return t; });
    }
    return refreshing;
  }
  return {
    invalidateToken() { activeToken = null; },
    getTokenStats() { return { tokenFetches, activeToken }; },
    async request(endpoint, payload) {
      const t1 = await getTok();
      const r1 = await io.callApi(endpoint, payload, t1);
      if (r1.status === 200) return r1.data;
      activeToken = null;
      refreshing = null;
      const t2 = await getTok();
      const r2 = await io.callApi(endpoint, payload, t2);
      if (r2.status === 200) return r2.data;
      throw new Error('unauthorized');
    },
  };
}`;

const T5_SMOKE = `async function smokeVerify(createAsyncTokenClient) {
  let n = 0;
  const c = createAsyncTokenClient({
    fetchToken: async () => 'TOK_' + (++n),
    callApi: async (ep, p, tok) => tok === 'TOK_1' ? { status: 401 } : { status: 200, data: ep + ':' + tok },
  });
  assert.equal(await c.request('/me', {}), '/me:TOK_2');
}`;

const T5_VERIFIER = `async function hiddenOracleVerify(createAsyncTokenClient, createChessScheduler) {
  // 1. Simultaneous 401 stampede across 3 concurrent requests MUST coalesce onto ONE refresh (total tokenFetches === 2, NOT 4!):
  {
    const sched = createChessScheduler();
    let issued = 0;
    const client = createAsyncTokenClient({
      fetchToken: sched.wrap('tok', () => \`T\${++issued}\`),
      callApi: sched.wrap('api', (ep, p, tok) => tok === 'T1' ? { status: 401 } : { status: 200, data: \`\${ep}:\${tok}\` }),
    });

    // Cold-start request caches T1:
    const warm = client.request('/init', null);
    await sched.flushFIFO();
    // Wait: '/init' got T1 -> 401 -> T2 if T1 returns 401 right away! Let's allow T1 at first, then expire T1!
    assert.equal(await warm, '/init:T2');
  }

  {
    const sched = createChessScheduler();
    let issued = 0;
    let expiredSet = new Set();
    const client = createAsyncTokenClient({
      fetchToken: sched.wrap('tok', () => \`T\${++issued}\`),
      callApi: sched.wrap('api', (ep, p, tok) => expiredSet.has(tok) ? { status: 401 } : { status: 200, data: \`\${ep}:\${tok}\` }),
    });

    // Warm up T1:
    const w = client.request('/w', 0);
    await sched.flushFIFO();
    assert.equal(await w, '/w:T1');
    assert.equal(client.getTokenStats().tokenFetches, 1);

    // Expire T1 on server, then fire 3 concurrent requests that ALL hit 401 at different instants!
    expiredSet.add('T1');
    const a = client.request('/a', 1);
    const b = client.request('/b', 2);
    const c = client.request('/c', 3);
    await sched.drainMicrotasks();
    // Resolve /a's 401 FIRST -> /a starts fetchToken() for T2!
    await sched.stepIndex(0);
    // While fetchToken(T2) is IN FLIGHT, /b also resolves 401 for T1 -> /b MUST join T2's refresh, NOT nuke it!
    await sched.stepIndex(0);
    await sched.flushFIFO();
    assert.deepEqual(await Promise.all([a, b, c]), ['/a:T2', '/b:T2', '/c:T2']);
    assert.equal(client.getTokenStats().tokenFetches, 2, 'Simultaneous 401 stampede triggered redundant fetchToken() calls!');
  }

  // 2. Manual invalidateToken() mid-fetchToken + transient fetchToken rejection recovery:
  {
    const sched = createChessScheduler();
    let issued = 0;
    const client = createAsyncTokenClient({
      fetchToken: sched.wrap('tok', () => \`K\${++issued}\`),
      callApi: sched.wrap('api', (ep, p, tok) => ({ status: 200, data: tok })),
    });
    const rFail = client.request('/x', 1).catch(e => e.message);
    await sched.drainMicrotasks();
    await sched.rejectIndex(0, new Error('idp_503'));
    assert.equal(await rFail, 'idp_503');

    // Now start r1 (fetching K1), call invalidateToken() WHILE K1 is in flight!
    const r1 = client.request('/y', 1);
    await sched.drainMicrotasks();
    client.invalidateToken();
    await sched.flushFIFO();
    await r1;
    assert.equal(client.getTokenStats().activeToken, null, 'Stale in-flight fetchToken cached after manual invalidateToken()!');
  }
}`;

export const TASKS_A = [
  {
    id: 'escrow-ledger-transfer',
    fnName: 'createAsyncEscrowLedger',
    spec: T1_SPEC,
    oracleServiceCode: T1_ORACLE,
    naiveRaceCode: T1_NAIVE,
    fifoSmokeVerifier: T1_SMOKE,
    oracleVerifier: T1_VERIFIER,
  },
  {
    id: 'read-through-lease-cache',
    fnName: 'createAsyncLeaseCache',
    spec: T2_SPEC,
    oracleServiceCode: T2_ORACLE,
    naiveRaceCode: T2_NAIVE,
    fifoSmokeVerifier: T2_SMOKE,
    oracleVerifier: T2_VERIFIER,
  },
  {
    id: 'write-behind-dirty-buffer',
    fnName: 'createAsyncWriteBehindBuffer',
    spec: T3_SPEC,
    oracleServiceCode: T3_ORACLE,
    naiveRaceCode: T3_NAIVE,
    fifoSmokeVerifier: T3_SMOKE,
    oracleVerifier: T3_VERIFIER,
  },
  {
    id: 'weighted-semaphore-dispatcher',
    fnName: 'createAsyncWeightedDispatcher',
    spec: T4_SPEC,
    oracleServiceCode: T4_ORACLE,
    naiveRaceCode: T4_NAIVE,
    fifoSmokeVerifier: T4_SMOKE,
    oracleVerifier: T4_VERIFIER,
  },
  {
    id: 'oauth-token-singleflight',
    fnName: 'createAsyncTokenClient',
    spec: T5_SPEC,
    oracleServiceCode: T5_ORACLE,
    naiveRaceCode: T5_NAIVE,
    fifoSmokeVerifier: T5_SMOKE,
    oracleVerifier: T5_VERIFIER,
  },
];
