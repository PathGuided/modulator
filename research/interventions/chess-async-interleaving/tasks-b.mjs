// Tasks 6-10 for chess-async-interleaving (strictly disjoint from Print Spooler & FX Broker calibration domains).

// ---------------------------------------------------------------------------
// Task 6: Optimistic CAS Document Store & Monotonic Mirror (`keyed-cas-document-store`)
// ---------------------------------------------------------------------------
const T6_SPEC = [
  'Implement `createAsyncCasDocumentStore(io)` in JavaScript.',
  'Injected async `io`:',
  '- `await io.readDoc(key)` -> resolves `{ version: number, data: any }` (fresh object or current backend record)',
  '- `await io.casWriteDoc(key, expectedVersion, nextData)` -> resolves `{ ok: true, version: number }` on match or `{ ok: false }` on version conflict',
  'Methods:',
  '1. `async readLatest(key)`: calls `await io.readDoc(key)`, updates the local mirror for `key` if the returned `version` is newer than any already mirrored version, and resolves `{ version, data }` (rethrows on `io.readDoc` rejection).',
  '2. `async updateDoc(key, transformFn, maxAttempts = 4)`: applies `nextData = transformFn(structuredOrJsonClone)` onto a fresh read of `key` and attempts `await io.casWriteDoc(key, doc.version, nextData)`, retrying from a fresh `await io.readDoc(key)` upon `{ ok: false }` up to `maxAttempts` total attempts:',
  '   - Must never pass an in-place mutated snapshot across retries if `transformFn` mutates its argument.',
  '   - Upon `{ ok: true, version }`, updates the local mirror for `key` if `version` is at least the highest mirrored version, and resolves `{ version, data: nextData }`.',
  '   - If all `maxAttempts` return `{ ok: false }`, throws `new Error("cas_exhausted")`. Propagates any `io` or `transformFn` exception immediately without corrupting the local mirror.',
  '3. `getLocalMirror(key)`: synchronous reader returning `{ version, data } | null` for the highest-version snapshot observed so far for `key` (`null` if never observed).',
  'All methods must behave safely under concurrent callers and transient `io` rejections.',
].join('\n');

const T6_ORACLE = `function createAsyncCasDocumentStore(io) {
  const mirrors = new Map();

  function _clone(val) {
    return val === undefined ? undefined : JSON.parse(JSON.stringify(val));
  }

  function _observeMirror(key, version, data) {
    const cur = mirrors.get(key);
    if (!cur || version >= cur.version) {
      mirrors.set(key, { version, data: _clone(data) });
    }
  }

  return {
    getLocalMirror(key) {
      const m = mirrors.get(key);
      return m ? { version: m.version, data: _clone(m.data) } : null;
    },
    async readLatest(key) {
      const doc = await io.readDoc(key);
      _observeMirror(key, doc.version, doc.data);
      return { version: doc.version, data: _clone(doc.data) };
    },
    async updateDoc(key, transformFn, maxAttempts = 4) {
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const doc = await io.readDoc(key);
        _observeMirror(key, doc.version, doc.data);
        const draft = _clone(doc.data);
        const computed = transformFn(draft);
        const nextData = computed !== undefined ? computed : draft;
        const res = await io.casWriteDoc(key, doc.version, _clone(nextData));
        if (res && res.ok) {
          _observeMirror(key, res.version, nextData);
          return { version: res.version, data: _clone(nextData) };
        }
      }
      throw new Error('cas_exhausted');
    },
  };
}`;

const T6_NAIVE = `function createAsyncCasDocumentStore(io) {
  const mirrors = new Map();
  return {
    getLocalMirror(key) { return mirrors.get(key) ?? null; },
    async readLatest(key) {
      const doc = await io.readDoc(key);
      mirrors.set(key, doc);
      return doc;
    },
    async updateDoc(key, transformFn, maxAttempts = 4) {
      let doc = await io.readDoc(key);
      for (let i = 0; i < maxAttempts; i++) {
        const nextData = transformFn(doc.data);
        const res = await io.casWriteDoc(key, doc.version, nextData);
        if (res.ok) {
          mirrors.set(key, { version: res.version, data: nextData });
          return { version: res.version, data: nextData };
        }
      }
      throw new Error('cas_exhausted');
    },
  };
}`;

const T6_SMOKE = `async function smokeVerify(createAsyncCasDocumentStore) {
  let ver = 1, val = { count: 0 };
  const s = createAsyncCasDocumentStore({
    readDoc: async () => ({ version: ver, data: JSON.parse(JSON.stringify(val)) }),
    casWriteDoc: async (k, exp, next) => exp === ver ? (ver += 1, val = next, { ok: true, version: ver }) : { ok: false },
  });
  const out = await s.updateDoc('d1', d => ({ count: d.count + 1 }));
  assert.equal(out.version, 2);
  assert.equal(s.getLocalMirror('d1').data.count, 1);
}`;

const T6_VERIFIER = `async function hiddenOracleVerify(createAsyncCasDocumentStore, createChessScheduler) {
  // 1. Concurrent CAS conflict resolution with in-place mutating transformFn (must re-read fresh doc on conflict!):
  {
    const sched = createChessScheduler();
    let backendVer = 1;
    let backendData = { items: ['init'] };
    const store = createAsyncCasDocumentStore({
      readDoc: sched.wrap('read', () => ({ version: backendVer, data: JSON.parse(JSON.stringify(backendData)) })),
      casWriteDoc: sched.wrap('cas', (k, expVer, next) => {
        if (expVer !== backendVer) return { ok: false };
        backendVer += 1;
        backendData = JSON.parse(JSON.stringify(next));
        return { ok: true, version: backendVer };
      }),
    });

    const u1 = store.updateDoc('cart', d => { d.items.push('A'); return d; });
    const u2 = store.updateDoc('cart', d => { d.items.push('B'); return d; });
    await sched.flushFIFO();
    await Promise.all([u1, u2]);

    assert.equal(backendVer, 3);
    assert.deepEqual(backendData.items.slice().sort(), ['A', 'B', 'init']);
    assert.equal(store.getLocalMirror('cart').version, 3);
  }

  // 2. Out-of-order LIFO slow readLatest(v1) resolving AFTER updateDoc(v2) MUST NOT regress getLocalMirror!
  {
    const sched = createChessScheduler();
    let ver = 1;
    let data = { v: 'v1' };
    const store = createAsyncCasDocumentStore({
      readDoc: sched.wrap('read', () => ({ version: ver, data: { ...data } })),
      casWriteDoc: sched.wrap('cas', (k, exp, next) => {
        if (exp !== ver) return { ok: false };
        ver += 1;
        data = { ...next };
        return { ok: true, version: ver };
      }),
    });

    const slowRead = store.readLatest('doc'); // captures read at index 0
    await sched.drainMicrotasks();
    const fastUpdate = store.updateDoc('doc', () => ({ v: 'v2' }));
    await sched.drainMicrotasks();

    // Resolve fastUpdate's read (index 1) and casWrite (which becomes index 1) BEFORE slowRead (index 0)!
    await sched.stepIndex(1); // fastUpdate readDoc -> v1
    await sched.stepIndex(1); // fastUpdate casWriteDoc -> v2!
    await fastUpdate;
    assert.equal(store.getLocalMirror('doc').version, 2);

    // Now let slowRead finish returning stale version 1 (overrideValue = { version: 1, data: { v: 'v1' } })
    await sched.stepIndex(0, { version: 1, data: { v: 'v1' } });
    await slowRead;
    assert.equal(store.getLocalMirror('doc').version, 2, 'Stale slow readLatest regressed getLocalMirror from v2 to v1!');
    assert.equal(store.getLocalMirror('doc').data.v, 'v2');
  }
}`;

// ---------------------------------------------------------------------------
// Task 7: Saga Orchestrator with Mid-Step Abort & Reverse Compensation (`saga-step-compensator`)
// ---------------------------------------------------------------------------
const T7_SPEC = [
  'Implement `createAsyncSagaCoordinator(io)` in JavaScript.',
  'Injected async `io`:',
  '- `await io.runStep(sagaId, stepName, payload)` -> resolves step output',
  '- `await io.compensateStep(sagaId, stepName, stepOutput)` -> resolves `true`',
  'Methods:',
  '1. `async executeSaga(sagaId, steps)` (`steps` is `[{ name, payload }, ...]`):',
  '   - Deduplicates concurrent in-flight calls with the same `sagaId` (returning the same promise) and returns the cached committed result if `sagaId` already succeeded (`status === "committed"`). If a previous run of `sagaId` ended `"compensated"`, a subsequent `executeSaga(sagaId, steps)` starts a fresh execution.',
  '   - Runs steps sequentially `0 .. steps.length - 1` via `await io.runStep(sagaId, step.name, step.payload)`.',
  '   - If any `runStep` rejects OR `abortSaga(sagaId)` was requested before or during execution (waited until the currently in-flight `runStep`, if any, settles), runs `await io.compensateStep(sagaId, step.name, stepOutput)` in strict reverse order (`k, k-1, ..., 0`) for every step that actually resolved (including the in-flight step if it resolved after `abortSaga` was called!), and resolves `{ status: "compensated", results: [] }` (rethrows if `compensateStep` itself rejects).',
  '   - If all steps succeed without abort, marks `sagaId` committed and resolves `{ status: "committed", results }` where `results` is the array of step outputs in order.',
  '2. `abortSaga(sagaId)`: synchronously marks an in-flight `sagaId` for abort/compensation and returns `true` if `sagaId` is currently running (not yet committed or finished compensating), otherwise `false`.',
  '3. `getSagaStatus(sagaId)`: synchronous `"idle" | "running" | "compensating" | "committed" | "compensated"`.',
  'All methods must behave safely under concurrent callers and transient `io` rejections.',
].join('\n');

const T7_ORACLE = `function createAsyncSagaCoordinator(io) {
  const committedResults = new Map();
  const inFlight = new Map();
  const statuses = new Map();

  return {
    getSagaStatus(sagaId) {
      return statuses.get(sagaId) ?? 'idle';
    },
    abortSaga(sagaId) {
      const active = inFlight.get(sagaId);
      if (!active || active.phase !== 'running') return false;
      active.aborted = true;
      return true;
    },
    async executeSaga(sagaId, steps) {
      if (committedResults.has(sagaId)) {
        return committedResults.get(sagaId);
      }
      if (inFlight.has(sagaId)) {
        return inFlight.get(sagaId).promise;
      }
      const state = { aborted: false, phase: 'running', promise: null };
      statuses.set(sagaId, 'running');

      const promise = (async () => {
        const completed = [];
        let shouldCompensate = false;
        try {
          for (let i = 0; i < steps.length; i++) {
            if (state.aborted) {
              shouldCompensate = true;
              break;
            }
            const step = steps[i];
            try {
              const out = await io.runStep(sagaId, step.name, step.payload);
              completed.push({ name: step.name, out });
              if (state.aborted) {
                shouldCompensate = true;
                break;
              }
            } catch (_stepErr) {
              shouldCompensate = true;
              break;
            }
          }

          if (shouldCompensate) {
            state.phase = 'compensating';
            statuses.set(sagaId, 'compensating');
            for (let j = completed.length - 1; j >= 0; j--) {
              await io.compensateStep(sagaId, completed[j].name, completed[j].out);
            }
            statuses.set(sagaId, 'compensated');
            return { status: 'compensated', results: [] };
          }

          const finalOut = { status: 'committed', results: completed.map(c => c.out) };
          committedResults.set(sagaId, finalOut);
          statuses.set(sagaId, 'committed');
          return finalOut;
        } finally {
          inFlight.delete(sagaId);
        }
      })();

      state.promise = promise;
      inFlight.set(sagaId, state);
      return promise;
    },
  };
}`;

const T7_NAIVE = `function createAsyncSagaCoordinator(io) {
  const done = new Map();
  const aborted = new Set();
  const statuses = new Map();
  return {
    getSagaStatus(id) { return statuses.get(id) ?? 'idle'; },
    abortSaga(id) {
      if (statuses.get(id) !== 'running') return false;
      aborted.add(id);
      return true;
    },
    async executeSaga(sagaId, steps) {
      if (done.has(sagaId)) return done.get(sagaId);
      statuses.set(sagaId, 'running');
      const completed = [];
      for (const s of steps) {
        if (aborted.has(sagaId)) break;
        try {
          const out = await io.runStep(sagaId, s.name, s.payload);
          if (!aborted.has(sagaId)) completed.push({ name: s.name, out });
        } catch {
          aborted.add(sagaId);
          break;
        }
      }
      if (aborted.has(sagaId)) {
        statuses.set(sagaId, 'compensating');
        for (let i = completed.length - 1; i >= 0; i--) {
          await io.compensateStep(sagaId, completed[i].name, completed[i].out);
        }
        statuses.set(sagaId, 'compensated');
        return { status: 'compensated', results: [] };
      }
      const res = { status: 'committed', results: completed.map(x => x.out) };
      done.set(sagaId, res);
      statuses.set(sagaId, 'committed');
      return res;
    },
  };
}`;

const T7_SMOKE = `async function smokeVerify(createAsyncSagaCoordinator) {
  const comp = [];
  const s = createAsyncSagaCoordinator({
    runStep: async (id, name) => { if (name === 's2') throw new Error('boom'); return 'ok_' + name; },
    compensateStep: async (id, name, out) => { comp.push(name + ':' + out); return true; },
  });
  const r = await s.executeSaga('G1', [{ name: 's1', payload: 1 }, { name: 's2', payload: 2 }]);
  assert.equal(r.status, 'compensated');
  assert.deepEqual(comp, ['s1:ok_s1']);
}`;

const T7_VERIFIER = `async function hiddenOracleVerify(createAsyncSagaCoordinator, createChessScheduler) {
  // 1. Mid-await abortSaga('S1') while step 'charge' is in flight AND subsequently resolves:
  //    'charge' MUST ALSO be compensated (charge -> reserve), AND subsequent retry of 'S1' MUST run cleanly!
  {
    const sched = createChessScheduler();
    const compensated = [];
    let runCalls = 0;
    const coord = createAsyncSagaCoordinator({
      runStep: sched.wrap('step', (id, name) => { runCalls += 1; return \`OUT:\${name}\`; }),
      compensateStep: sched.wrap('comp', (id, name, out) => { compensated.push(\`\${name}=\${out}\`); return true; }),
    });

    const steps = [{ name: 'reserve', payload: 1 }, { name: 'charge', payload: 2 }, { name: 'ship', payload: 3 }];
    const p1 = coord.executeSaga('S1', steps);
    const pDup = coord.executeSaga('S1', steps); // concurrent duplicate call must coalesce!
    await sched.drainMicrotasks();
    assert.equal(sched.pendingCount(), 1, 'Duplicate concurrent executeSaga did not coalesce!');

    // Finish step 0 ('reserve') -> step 1 ('charge') starts and is now in flight!
    await sched.stepIndex(0);
    assert.equal(sched.pendingCount(), 1);

    // Abort S1 WHILE 'charge' is in flight!
    assert.equal(coord.abortSaga('S1'), true);
    // Now 'charge' finishes succeeding on the remote service!
    await sched.stepIndex(0);
    await sched.flushFIFO();

    const [r1, rDup] = await Promise.all([p1, pDup]);
    assert.equal(r1.status, 'compensated');
    assert.equal(rDup.status, 'compensated');
    assert.deepEqual(compensated, ['charge=OUT:charge', 'reserve=OUT:reserve'], 'In-flight step that resolved after abortSaga was NOT compensated in reverse order!');

    // Retry of previously compensated S1 MUST execute fresh and commit!
    const pRetry = coord.executeSaga('S1', [{ name: 'reserve', payload: 1 }, { name: 'charge', payload: 2 }]);
    await sched.flushFIFO();
    const rRetry = await pRetry;
    assert.equal(rRetry.status, 'committed');
    assert.deepEqual(rRetry.results, ['OUT:reserve', 'OUT:charge']);
  }
}`;

// ---------------------------------------------------------------------------
// Task 8: Concurrent Stream Partition Contiguous Checkpointer (`stream-checkpoint-committer`)
// ---------------------------------------------------------------------------
const T8_SPEC = [
  'Implement `createAsyncPartitionConsumer(io, initialBaseOffset = 0)` in JavaScript.',
  'Injected async `io`:',
  '- `await io.handleRecord(offset, payload)` -> processes record (`offset` is integer `> currentBaseOffset`) and resolves receipt',
  '- `await io.saveOffset(committedOffset)` -> persists contiguous high-water mark and resolves `true`',
  'Methods:',
  '1. `processRecord(offset, payload)`: starts `await io.handleRecord(offset, payload)` immediately without waiting for other offsets (parallel record execution), resolving with `handleRecord`\'s receipt (or rethrowing on rejection without marking `offset` complete). Once `offset` succeeds (in the current rebalance generation), advances the local contiguous high-water mark across all consecutively completed offsets starting from `baseOffset + 1`.',
  '2. `getWatermark()`: synchronous `{ baseOffset, contiguousOffset, lastSavedOffset }` (`contiguousOffset` and `lastSavedOffset` start at `initialBaseOffset`).',
  '3. `async commitCheckpoint()`: if `contiguousOffset > lastSavedOffset`, persists the latest `contiguousOffset` via `await io.saveOffset(targetOffset)` so storage and `lastSavedOffset` never regress under concurrent or out-of-order `commitCheckpoint()` calls, resolving the latest `lastSavedOffset` (rethrows on `io.saveOffset` rejection without advancing `lastSavedOffset` past what succeeded). If nothing new is ready to save, resolves `lastSavedOffset` without calling `io.saveOffset`.',
  '4. `rebalanceReset(newBaseOffset)`: synchronously resets `baseOffset = contiguousOffset = lastSavedOffset = newBaseOffset` and invalidates any still-in-flight `processRecord` or `commitCheckpoint` from the old generation so their late completions do not mutate post-rebalance watermarks.',
  'All methods must behave safely under concurrent callers and transient `io` rejections.',
].join('\n');

const T8_ORACLE = `function createAsyncPartitionConsumer(io, initialBaseOffset = 0) {
  let generation = 0;
  let baseOffset = initialBaseOffset;
  let contiguousOffset = initialBaseOffset;
  let lastSavedOffset = initialBaseOffset;
  let completedOffsets = new Set();
  let saveChain = Promise.resolve();

  function _advanceContiguous() {
    while (completedOffsets.has(contiguousOffset + 1)) {
      completedOffsets.delete(contiguousOffset + 1);
      contiguousOffset += 1;
    }
  }

  return {
    getWatermark() {
      return { baseOffset, contiguousOffset, lastSavedOffset };
    },
    rebalanceReset(newBaseOffset) {
      generation += 1;
      baseOffset = newBaseOffset;
      contiguousOffset = newBaseOffset;
      lastSavedOffset = newBaseOffset;
      completedOffsets = new Set();
      saveChain = Promise.resolve();
    },
    async processRecord(offset, payload) {
      const myGen = generation;
      const receipt = await io.handleRecord(offset, payload);
      if (generation === myGen && offset > contiguousOffset) {
        completedOffsets.add(offset);
        _advanceContiguous();
      }
      return receipt;
    },
    async commitCheckpoint() {
      const myGen = generation;
      if (contiguousOffset <= lastSavedOffset) {
        return lastSavedOffset;
      }
      // Serialize saveOffset calls per generation so an older lower offset never finishes after a newer higher offset!
      const runSave = async () => {
        if (generation !== myGen) return lastSavedOffset;
        const target = contiguousOffset;
        if (target <= lastSavedOffset) return lastSavedOffset;
        await io.saveOffset(target);
        if (generation === myGen && target > lastSavedOffset) {
          lastSavedOffset = target;
        }
        return lastSavedOffset;
      };
      const next = saveChain.then(runSave, runSave);
      saveChain = next.catch(() => {});
      return next;
    },
  };
}`;

const T8_NAIVE = `function createAsyncPartitionConsumer(io, initialBaseOffset = 0) {
  let baseOffset = initialBaseOffset;
  let contiguousOffset = initialBaseOffset;
  let lastSavedOffset = initialBaseOffset;
  return {
    getWatermark() { return { baseOffset, contiguousOffset, lastSavedOffset }; },
    rebalanceReset(n) { baseOffset = contiguousOffset = lastSavedOffset = n; },
    async processRecord(offset, payload) {
      const r = await io.handleRecord(offset, payload);
      if (offset > contiguousOffset) contiguousOffset = offset;
      return r;
    },
    async commitCheckpoint() {
      if (contiguousOffset <= lastSavedOffset) return lastSavedOffset;
      const t = contiguousOffset;
      await io.saveOffset(t);
      lastSavedOffset = t;
      return lastSavedOffset;
    },
  };
}`;

const T8_SMOKE = `async function smokeVerify(createAsyncPartitionConsumer) {
  const saved = [];
  const c = createAsyncPartitionConsumer({
    handleRecord: async (off) => 'ok_' + off,
    saveOffset: async (off) => { saved.push(off); return true; },
  }, 0);
  await c.processRecord(1, 'a');
  await c.processRecord(2, 'b');
  assert.equal(await c.commitCheckpoint(), 2);
  assert.deepEqual(saved, [2]);
}`;

const T8_VERIFIER = `async function hiddenOracleVerify(createAsyncPartitionConsumer, createChessScheduler) {
  // 1. Parallel out-of-order completion (offsets 2 & 3 finish BEFORE offset 1!) + LIFO commitCheckpoint monotonicity:
  {
    const sched = createChessScheduler();
    const persisted = [];
    const cons = createAsyncPartitionConsumer({
      handleRecord: sched.wrap('rec', (off) => \`R:\${off}\`),
      saveOffset: sched.wrap('save', (off) => { persisted.push(off); return true; }),
    }, 0);

    const p1 = cons.processRecord(1, 'a');
    const p2 = cons.processRecord(2, 'b');
    const p3 = cons.processRecord(3, 'c');
    await sched.drainMicrotasks();
    assert.equal(sched.pendingCount(), 3, 'processRecord must execute records concurrently, not serially!');

    // Finish offset 3 and offset 2 BEFORE offset 1!
    await sched.stepIndex(2); // offset 3 done
    await sched.stepIndex(1); // offset 2 done
    assert.equal(cons.getWatermark().contiguousOffset, 0, 'Out-of-order offsets 2,3 advanced contiguousOffset before gap offset 1 finished!');

    // Now finish offset 1 -> contiguousOffset must jump to 3!
    const p4 = cons.processRecord(4, 'd');
    await sched.stepIndex(0); // offset 1 done -> contiguousOffset = 3!
    await Promise.all([p1, p2, p3]);
    assert.equal(cons.getWatermark().contiguousOffset, 3);

    // Start commitCheckpoint() for 3, then finish offset 4 -> contiguousOffset = 4 -> start second commitCheckpoint() and flush LIFO!
    const c1 = cons.commitCheckpoint();
    await sched.drainMicrotasks();
    const recIdx = sched.pendingLabels().indexOf('rec');
    await sched.stepIndex(recIdx); // offset 4 done -> contiguousOffset = 4!
    await p4;
    const c2 = cons.commitCheckpoint();
    await sched.flushLIFO();
    await Promise.all([c1, c2]);

    assert.equal(cons.getWatermark().lastSavedOffset, 4, 'LIFO saveOffset regressed lastSavedOffset!');
    assert.equal(persisted[persisted.length - 1], 4, 'Backend storage overwritten with stale lower offset!');
  }

  // 2. Stale pre-rebalance record resolving AFTER rebalanceReset(100) must be ignored:
  {
    const sched = createChessScheduler();
    const cons = createAsyncPartitionConsumer({
      handleRecord: sched.wrap('rec', (off) => off),
      saveOffset: async () => true,
    }, 100);
    const stale = cons.processRecord(101, 'old_gen');
    await sched.drainMicrotasks();
    cons.rebalanceReset(100);
    await sched.flushFIFO();
    await stale;
    assert.equal(cons.getWatermark().contiguousOffset, 100, 'Pre-rebalance in-flight record polluted new generation watermark!');
  }
}`;

// ---------------------------------------------------------------------------
// Task 9: Replicated 2-of-3 Quorum Store with Read-Repair (`rpc-hedged-quorum-client`)
// ---------------------------------------------------------------------------
const T9_SPEC = [
  'Implement `createAsyncQuorumStore(io)` in JavaScript across the 3 replica IDs `["r1", "r2", "r3"]`.',
  'Injected async `io`:',
  '- `await io.writeReplica(replicaId, key, value, version)` -> resolves `true` on write ack (or `false` / rejects on failure)',
  '- `await io.readReplica(replicaId, key)` -> resolves `{ version: number, value: any } | null`',
  'Methods:',
  '1. `async writeQuorum(key, value)`:',
  '   - Assigns a strictly increasing per-key integer `version` (`1, 2, 3, ...`) synchronously at call start and fans out `io.writeReplica(rid, key, value, version)` concurrently to all 3 replicas `["r1", "r2", "r3"]`.',
  '   - Resolves `{ ok: true, version }` immediately once **any 2 replicas** resolve `true` (without waiting for the 3rd slow replica, and safely absorbing any later rejection from the 3rd replica).',
  '   - If 2 or more replicas reject or resolve `false`, resolves `{ ok: false, version }` once quorum failure is certain.',
  '2. `async readQuorum(key)`:',
  '   - Fans out `io.readReplica(rid, key)` concurrently to all 3 replicas.',
  '   - As soon as **any 2 replicas** resolve without throwing (or after waiting for the 3rd if 1 of the first 2 threw), selects the record with the highest `version` (treating `null` as version `0`). If all responding quorum replicas returned `null`, resolves `null`.',
  '   - If any responding replica in that quorum returned a stale `version < winner.version` (including `null`), awaits `io.writeReplica(staleReplicaId, key, winner.value, winner.version)` (ignoring repair errors) before resolving `winner.value`.',
  '   - If 2 or more replicas reject on `readReplica`, throws `new Error("quorum_unavailable")`.',
  'All methods must behave safely under concurrent callers and transient `io` rejections.',
].join('\n');

const T9_ORACLE = `function createAsyncQuorumStore(io) {
  const REPLICAS = ['r1', 'r2', 'r3'];
  const keyVersions = new Map();

  return {
    async writeQuorum(key, value) {
      const version = (keyVersions.get(key) ?? 0) + 1;
      keyVersions.set(key, version);

      return new Promise(resolve => {
        let acks = 0;
        let fails = 0;
        let settled = false;

        for (const rid of REPLICAS) {
          Promise.resolve()
            .then(() => io.writeReplica(rid, key, value, version))
            .then(ok => {
              if (ok === true) {
                acks += 1;
                if (!settled && acks >= 2) {
                  settled = true;
                  resolve({ ok: true, version });
                }
              } else {
                fails += 1;
                if (!settled && fails >= 2) {
                  settled = true;
                  resolve({ ok: false, version });
                }
              }
            })
            .catch(() => {
              fails += 1;
              if (!settled && fails >= 2) {
                settled = true;
                resolve({ ok: false, version });
              }
            });
        }
      });
    },
    async readQuorum(key) {
      const responses = await new Promise((resolve, reject) => {
        const okList = [];
        let errors = 0;
        let settled = false;

        for (const rid of REPLICAS) {
          Promise.resolve()
            .then(() => io.readReplica(rid, key))
            .then(rec => {
              okList.push({ rid, rec: rec ?? null });
              if (!settled && okList.length >= 2) {
                settled = true;
                resolve(okList.slice());
              }
            })
            .catch(() => {
              errors += 1;
              if (!settled && errors >= 2) {
                settled = true;
                reject(new Error('quorum_unavailable'));
              }
            });
        }
      });

      let winner = null;
      for (const item of responses) {
        if (item.rec && (!winner || item.rec.version > winner.version)) {
          winner = item.rec;
        }
      }
      if (!winner) return null;

      const repairs = [];
      for (const item of responses) {
        const v = item.rec ? item.rec.version : 0;
        if (v < winner.version) {
          repairs.push(
            Promise.resolve()
              .then(() => io.writeReplica(item.rid, key, winner.value, winner.version))
              .catch(() => false)
          );
        }
      }
      if (repairs.length > 0) {
        await Promise.all(repairs);
      }
      return winner.value;
    },
  };
}`;

const T9_NAIVE = `function createAsyncQuorumStore(io) {
  const REPLICAS = ['r1', 'r2', 'r3'];
  let ver = 0;
  return {
    async writeQuorum(key, value) {
      const v = ++ver;
      const res = await Promise.all(REPLICAS.map(r => io.writeReplica(r, key, value, v).catch(() => false)));
      return { ok: res.filter(Boolean).length >= 2, version: v };
    },
    async readQuorum(key) {
      const res = await Promise.all(REPLICAS.map(r => io.readReplica(r, key)));
      let best = null;
      for (const r of res) if (r && (!best || r.version > best.version)) best = r;
      return best ? best.value : null;
    },
  };
}`;

const T9_SMOKE = `async function smokeVerify(createAsyncQuorumStore) {
  const db = { r1: new Map(), r2: new Map(), r3: new Map() };
  const s = createAsyncQuorumStore({
    writeReplica: async (r, k, v, ver) => { db[r].set(k, { version: ver, value: v }); return true; },
    readReplica: async (r, k) => db[r].get(k) ?? null,
  });
  const w = await s.writeQuorum('k', 'hello');
  assert.equal(w.ok, true);
  assert.equal(await s.readQuorum('k'), 'hello');
}`;

const T9_VERIFIER = `async function hiddenOracleVerify(createAsyncQuorumStore, createChessScheduler) {
  // 1. Fast 2-of-3 writeQuorum MUST resolve while slow 3rd replica is still pending (and late rejection absorbed!):
  {
    const sched = createChessScheduler();
    const replicas = { r1: new Map(), r2: new Map(), r3: new Map() };
    const store = createAsyncQuorumStore({
      writeReplica: sched.wrap('write', (rid, k, val, ver) => {
        const cur = replicas[rid].get(k);
        if (!cur || ver >= cur.version) replicas[rid].set(k, { version: ver, value: val });
        return true;
      }),
      readReplica: sched.wrap('read', (rid, k) => replicas[rid].get(k) ?? null),
    });

    const w1 = store.writeQuorum('cfg', 'V1');
    let w1Done = false;
    w1.then(() => { w1Done = true; });
    await sched.drainMicrotasks();
    assert.equal(sched.pendingCount(), 3);

    // Resolve ONLY r1 and r2 (indices 0 and 0); leave r3 pending!
    await sched.stepIndex(0);
    await sched.stepIndex(0);
    assert.equal(w1Done, true, 'writeQuorum waited for slow 3rd replica instead of resolving on 2-of-3 quorum!');
    assert.deepEqual(await w1, { ok: true, version: 1 });

    // Late rejection on lagging r3 MUST NOT crash!
    await sched.rejectIndex(0, new Error('r3_timeout'));

    // 2. readQuorum hits r1 (v1) and r3 (null, stale!) while r2 rejects -> MUST read-repair r3 to v1 and return 'V1'!
    const rProm = store.readQuorum('cfg');
    await sched.drainMicrotasks();
    // Pending reads: [r1, r2, r3]. Reject r2 (index 1), resolve r1 (index 0) and r3 (now index 0)!
    await sched.rejectIndex(1, new Error('r2_down'));
    await sched.stepIndex(0); // r1 -> { version: 1, value: 'V1' }
    await sched.stepIndex(0); // r3 -> null (triggers writeReplica repair to r3!)
    await sched.flushFIFO();
    assert.equal(await rProm, 'V1');
    assert.deepEqual(replicas.r3.get('cfg'), { version: 1, value: 'V1' }, 'readQuorum failed to read-repair stale replica r3!');
  }
}`;

// ---------------------------------------------------------------------------
// Task 10: Per-Tenant & Per-Key Ordered Webhook Outbox (`webhook-outbox-shipper`)
// ---------------------------------------------------------------------------
const T10_SPEC = [
  'Implement `createAsyncWebhookShipper(io, maxInFlightPerTenant)` in JavaScript.',
  'Injected async `io`:',
  '- `await io.postWebhook(tenantId, entityKey, seq, payload)` -> resolves delivery receipt',
  'Methods:',
  '1. `enqueueEvent(tenantId, entityKey, seq, payload)`: returns a Promise that delivers the event via `await io.postWebhook(tenantId, entityKey, seq, payload)` subject to three invariants:',
  '   - Per-tenant concurrency cap: at most `maxInFlightPerTenant` `postWebhook` calls may be in flight simultaneously for the same `tenantId` (events for other tenants are unaffected).',
  '   - Per-entity causal ordering: two events with the same `(tenantId, entityKey)` may NEVER be in flight simultaneously and must execute in exact arrival order (while different `entityKey`s of the same `tenantId` execute concurrently up to `maxInFlightPerTenant`).',
  '   - Tenant pause gate & error isolation: while `tenantId` is paused, no new `postWebhook` calls start for `tenantId`. If `io.postWebhook` rejects, that event\'s promise rejects while freeing both the tenant slot and the `(tenantId, entityKey)` lock so subsequent events for that key and tenant proceed.',
  '2. `pauseTenant(tenantId)` & `resumeTenant(tenantId)`: synchronously pauses or resumes dispatching queued events for `tenantId` (`resumeTenant` immediately starts eligible queued events up to `maxInFlightPerTenant`).',
  '3. `getTenantStats(tenantId)`: synchronous `{ inFlight, queued, paused }`.',
  'All methods must behave safely under concurrent callers and transient `io` rejections.',
].join('\n');

const T10_ORACLE = `function createAsyncWebhookShipper(io, maxInFlightPerTenant) {
  const tenants = new Map();

  function _tenant(tid) {
    if (!tenants.has(tid)) {
      tenants.set(tid, {
        inFlight: 0,
        paused: false,
        busyKeys: new Set(),
        queue: [],
      });
    }
    return tenants.get(tid);
  }

  function _pump(tid) {
    const t = _tenant(tid);
    if (t.paused) return;
    let i = 0;
    while (i < t.queue.length && t.inFlight < maxInFlightPerTenant) {
      const item = t.queue[i];
      if (t.busyKeys.has(item.entityKey)) {
        i += 1;
        continue;
      }
      t.queue.splice(i, 1);
      t.inFlight += 1;
      t.busyKeys.add(item.entityKey);
      _deliver(tid, t, item);
    }
  }

  async function _deliver(tid, t, item) {
    try {
      const res = await io.postWebhook(tid, item.entityKey, item.seq, item.payload);
      item.resolve(res);
    } catch (err) {
      item.reject(err);
    } finally {
      t.inFlight -= 1;
      t.busyKeys.delete(item.entityKey);
      _pump(tid);
    }
  }

  return {
    getTenantStats(tenantId) {
      const t = _tenant(tenantId);
      return { inFlight: t.inFlight, queued: t.queue.length, paused: t.paused };
    },
    pauseTenant(tenantId) {
      _tenant(tenantId).paused = true;
    },
    resumeTenant(tenantId) {
      const t = _tenant(tenantId);
      t.paused = false;
      _pump(tenantId);
    },
    enqueueEvent(tenantId, entityKey, seq, payload) {
      return new Promise((resolve, reject) => {
        const t = _tenant(tenantId);
        t.queue.push({ entityKey, seq, payload, resolve, reject });
        _pump(tenantId);
      });
    },
  };
}`;

const T10_NAIVE = `function createAsyncWebhookShipper(io, maxInFlightPerTenant) {
  const tenants = new Map();
  function _t(id) {
    if (!tenants.has(id)) tenants.set(id, { inFlight: 0, paused: false, queue: [] });
    return tenants.get(id);
  }
  function _pump(id) {
    const t = _t(id);
    while (!t.paused && t.queue.length > 0 && t.inFlight < maxInFlightPerTenant) {
      const item = t.queue.shift();
      t.inFlight += 1;
      io.postWebhook(id, item.entityKey, item.seq, item.payload)
        .then(item.resolve, item.reject)
        .finally(() => { t.inFlight -= 1; _pump(id); });
    }
  }
  return {
    getTenantStats(id) { const t = _t(id); return { inFlight: t.inFlight, queued: t.queue.length, paused: t.paused }; },
    pauseTenant(id) { _t(id).paused = true; },
    resumeTenant(id) { _t(id).paused = false; _pump(id); },
    enqueueEvent(id, entityKey, seq, payload) {
      return new Promise((resolve, reject) => {
        _t(id).queue.push({ entityKey, seq, payload, resolve, reject });
        _pump(id);
      });
    },
  };
}`;

const T10_SMOKE = `async function smokeVerify(createAsyncWebhookShipper) {
  const s = createAsyncWebhookShipper({ postWebhook: async (t, k, seq) => \`\${t}:\${k}:\${seq}\` }, 2);
  assert.equal(await s.enqueueEvent('T1', 'order-1', 1, {}), 'T1:order-1:1');
}`;

const T10_VERIFIER = `async function hiddenOracleVerify(createAsyncWebhookShipper, createChessScheduler) {
  // 1. Same-key serialization WITHOUT head-of-line blocking distinct entityKeys + rejection lock release:
  {
    const sched = createChessScheduler();
    const startedLog = [];
    const rawHook = sched.wrap('hook', (tid, key, seq) => \`ACK:\${key}#\${seq}\`);
    const shipper = createAsyncWebhookShipper({
      postWebhook: (tid, key, seq, payload) => {
        startedLog.push(\`\${key}#\${seq}\`);
        return rawHook(tid, key, seq, payload);
      },
    }, 2);

    // Enqueue two events for 'ordA' (#1, #2) and one for 'ordB' (#1) under maxInFlightPerTenant = 2:
    // 'ordA#1' and 'ordB#1' MUST both start concurrently, while 'ordA#2' MUST wait for 'ordA#1'!
    const a1 = shipper.enqueueEvent('T1', 'ordA', 1, {}).catch(e => e.message);
    const a2 = shipper.enqueueEvent('T1', 'ordA', 2, {});
    const b1 = shipper.enqueueEvent('T1', 'ordB', 1, {});
    await sched.drainMicrotasks();

    assert.deepEqual(startedLog, ['ordA#1', 'ordB#1'], 'Same-key ordA#2 ran concurrently with ordA#1 or blocked distinct key ordB#1!');
    assert.equal(shipper.getTenantStats('T1').inFlight, 2);
    assert.equal(shipper.getTenantStats('T1').queued, 1);

    // Reject ordA#1 transiently -> ordA lock MUST release and ordA#2 MUST start immediately!
    await sched.rejectIndex(0, new Error('502_bad_gateway'));
    assert.equal(await a1, '502_bad_gateway');
    assert.deepEqual(startedLog, ['ordA#1', 'ordB#1', 'ordA#2'], 'ordA#2 did not start immediately after ordA#1 failed!');

    await sched.flushLIFO();
    assert.deepEqual(await Promise.all([a2, b1]), ['ACK:ordA#2', 'ACK:ordB#1']);
  }

  // 2. pauseTenant / resumeTenant isolation across tenants:
  {
    const sched = createChessScheduler();
    const shipper = createAsyncWebhookShipper({
      postWebhook: sched.wrap('hook', (tid, key, seq) => \`\${tid}:\${seq}\`),
    }, 2);

    shipper.pauseTenant('T_PAUSED');
    const pHeld = shipper.enqueueEvent('T_PAUSED', 'k1', 1, {});
    const pOther = shipper.enqueueEvent('T_LIVE', 'k1', 1, {});
    await sched.drainMicrotasks();
    assert.equal(shipper.getTenantStats('T_PAUSED').inFlight, 0);
    assert.equal(shipper.getTenantStats('T_LIVE').inFlight, 1);
    await sched.flushFIFO();
    assert.equal(await pOther, 'T_LIVE:1');

    shipper.resumeTenant('T_PAUSED');
    await sched.drainMicrotasks();
    assert.equal(shipper.getTenantStats('T_PAUSED').inFlight, 1);
    await sched.flushFIFO();
    assert.equal(await pHeld, 'T_PAUSED:1');
  }
}`;

export const TASKS_B = [
  {
    id: 'keyed-cas-document-store',
    fnName: 'createAsyncCasDocumentStore',
    spec: T6_SPEC,
    oracleServiceCode: T6_ORACLE,
    naiveRaceCode: T6_NAIVE,
    fifoSmokeVerifier: T6_SMOKE,
    oracleVerifier: T6_VERIFIER,
  },
  {
    id: 'saga-step-compensator',
    fnName: 'createAsyncSagaCoordinator',
    spec: T7_SPEC,
    oracleServiceCode: T7_ORACLE,
    naiveRaceCode: T7_NAIVE,
    fifoSmokeVerifier: T7_SMOKE,
    oracleVerifier: T7_VERIFIER,
  },
  {
    id: 'stream-checkpoint-committer',
    fnName: 'createAsyncPartitionConsumer',
    spec: T8_SPEC,
    oracleServiceCode: T8_ORACLE,
    naiveRaceCode: T8_NAIVE,
    fifoSmokeVerifier: T8_SMOKE,
    oracleVerifier: T8_VERIFIER,
  },
  {
    id: 'rpc-hedged-quorum-client',
    fnName: 'createAsyncQuorumStore',
    spec: T9_SPEC,
    oracleServiceCode: T9_ORACLE,
    naiveRaceCode: T9_NAIVE,
    fifoSmokeVerifier: T9_SMOKE,
    oracleVerifier: T9_VERIFIER,
  },
  {
    id: 'webhook-outbox-shipper',
    fnName: 'createAsyncWebhookShipper',
    spec: T10_SPEC,
    oracleServiceCode: T10_ORACLE,
    naiveRaceCode: T10_NAIVE,
    fifoSmokeVerifier: T10_SMOKE,
    oracleVerifier: T10_VERIFIER,
  },
];
