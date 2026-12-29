// Tasks 6-10 for the Opus Workbench + Iterative Self-Falsification benchmark suite.
// Family 2 (Adversarial Multi-Step State): cache-ttl-eviction-ring
// Family 3 (Observable Downstream Effects & Resource Leakage): pubsub-scoped-broker, pool-lease-scheduler
// Family 4 (Cross-Subsystem Parity & Contract Consistency): cli-command-registry-parity, audit-log-redaction-pipeline

export const TASKS_PART_2 = [
  // =========================================================================
  // TASK 6: cache-ttl-eviction-ring (Coalescing + Rejection Poison + In-Flight Race)
  // =========================================================================
  {
    id: 'cache-ttl-eviction-ring',
    family: 'adversarial-state',
    title: 'Coalescing TTL+LRU Cache with In-Flight Invalidation Safety',
    prompt: `Implement \`CoalescingTtlCache\` in \`src/lru.mjs\`, \`src/coalesce.mjs\`, and \`src/index.mjs\`.

Requirements:
1. \`new CoalescingTtlCache({ maxSize, ttlMs, clock = () => Date.now() })\`:
   - \`async getOrLoad(key, loader, { ttlMs } = {})\`:
     - Returns cached non-expired value immediately (refreshing LRU recency).
     - If expired or missing, invokes \`loader(key)\`. Concurrent \`getOrLoad(key, ...)\` calls while a load for \`key\` is already in flight MUST coalesce onto the same in-flight promise (calling \`loader\` once).
     - When the loader resolves, store the value with expiry \`clock() + (ttlMs ?? defaultTtlMs)\`, enforcing \`maxSize\` by evicting the least-recently-used entry (evicting already-expired entries first if needed).
     - **Rejection safety:** If \`loader\` rejects, NEVER cache the failure and immediately clear the in-flight entry so subsequent \`getOrLoad(key, ...)\` retries cleanly.
     - **In-flight invalidation safety:** If \`delete(key)\`, \`invalidatePrefix(prefix)\`, \`clear()\`, or \`set(key, newerVal)\` is called *while* an older \`loader(key)\` is still in flight, the stale in-flight completion MUST NOT overwrite or resurrect the invalidated/updated cache entry! (Existing callers awaiting that in-flight promise still resolve to its value, while any new \`getOrLoad(key)\` after invalidation starts a fresh load.)
   - \`get(key)\`: synchronous lookup returning \`undefined\` if missing or expired (and removing expired entry from storage + updating LRU recency on hit).
   - \`set(key, value, ttlMs?)\`: stores value, enforces \`maxSize\` LRU eviction, invalidates any older in-flight load for \`key\`.
   - \`delete(key)\`: removes entry (if any) and invalidates any in-flight load for \`key\`.
   - \`invalidatePrefix(prefix)\`: removes all cached entries whose key starts with \`prefix\` and invalidates matching in-flight loads.
   - \`clear()\`: clears all entries and invalidates all in-flight loads.
   - \`stats()\`: returns \`{ size, inFlight, hits, misses, coalesced, evictions }\`.
2. Keep \`test/baseline.test.mjs\` passing.`,
    protectedFiles: ['test/baseline.test.mjs'],
    files: {
      'package.json': JSON.stringify({ name: 'cache-ttl-eviction-ring', version: '1.0.0', type: 'module' }, null, 2) + '\n',
      'src/clock.mjs': `export function createManualClock(start = 1000) {
  let now = start;
  const clock = () => now;
  clock.advance = (ms) => { now += ms; };
  return clock;
}
`,
      'src/lru.mjs': `export class CoalescingTtlCache {
  constructor({ maxSize = 100, ttlMs = 60_000, clock = () => Date.now() } = {}) {
    this.maxSize = maxSize;
    this.ttlMs = ttlMs;
    this.clock = clock;
    this._map = new Map();
    this._hits = 0;
    this._misses = 0;
    this._coalesced = 0;
    this._evictions = 0;
  }
  get(key) {
    const entry = this._map.get(key);
    if (!entry) return undefined;
    this._hits++;
    return entry.value;
  }
  set(key, value) { this._map.set(key, { value, expiresAt: this.clock() + this.ttlMs }); }
  delete(key) { return this._map.delete(key); }
  invalidatePrefix(prefix) {
    for (const k of [...this._map.keys()]) if (k.startsWith(prefix)) this._map.delete(k);
  }
  clear() { this._map.clear(); }
  async getOrLoad(key, loader) {
    const hit = this.get(key);
    if (hit !== undefined) return hit;
    this._misses++;
    const val = await loader(key);
    this.set(key, val);
    return val;
  }
  stats() {
    return { size: this._map.size, inFlight: 0, hits: this._hits, misses: this._misses, coalesced: this._coalesced, evictions: this._evictions };
  }
}
`,
      'src/coalesce.mjs': `// Placeholder for in-flight request coalescing helpers.
export function createGenerationMap() {
  return new Map();
}
`,
      'src/index.mjs': `export { CoalescingTtlCache } from './lru.mjs';
export { createManualClock } from './clock.mjs';
`,
      'test/baseline.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { CoalescingTtlCache, createManualClock } from '../src/index.mjs';

test('basic set and get', () => {
  const c = new CoalescingTtlCache({ maxSize: 2, ttlMs: 100, clock: createManualClock() });
  c.set('a', 1);
  assert.equal(c.get('a'), 1);
});
`,
    },
    oracle: `
import assert from 'node:assert/strict';
import { CoalescingTtlCache, createManualClock } from './src/index.mjs';

const clock = createManualClock(1000);
const cache = new CoalescingTtlCache({ maxSize: 2, ttlMs: 100, clock });

// 1. Coalescing + stats
let loads = 0;
let resolveA;
const p1 = cache.getOrLoad('a', () => new Promise((r) => { loads++; resolveA = r; }));
const p2 = cache.getOrLoad('a', () => { loads++; return Promise.resolve('bad'); });
assert.equal(cache.stats().inFlight, 1);
resolveA('val-a');
assert.deepEqual(await Promise.all([p1, p2]), ['val-a', 'val-a']);
assert.equal(loads, 1, 'concurrent loads must coalesce');
assert.equal(cache.stats().inFlight, 0);
assert.equal(cache.stats().coalesced, 1);

// 2. Rejected loader does NOT poison cache
let failCount = 0;
await assert.rejects(() => cache.getOrLoad('bad', async () => { failCount++; throw new Error('boom'); }), /boom/);
assert.equal(cache.stats().inFlight, 0, 'rejected loader leaked inFlight');
const recovered = await cache.getOrLoad('bad', async () => { failCount++; return 'ok-now'; });
assert.equal(recovered, 'ok-now');
assert.equal(failCount, 2);

// 3. LRU eviction respects recency on get()
cache.get('a'); // 'a' is now MRU, 'bad' is LRU
cache.set('c', 'val-c'); // must evict 'bad', keep 'a' and 'c'
assert.equal(cache.get('bad'), undefined, 'LRU eviction picked wrong key');
assert.equal(cache.get('a'), 'val-a');
assert.equal(cache.get('c'), 'val-c');
assert.ok(cache.stats().evictions >= 1);

// 4. TTL expiration
clock.advance(101);
assert.equal(cache.get('a'), undefined, 'expired entry returned');
assert.equal(cache.get('c'), undefined);

// 5. In-flight delete() race must NOT resurrect deleted key
let resolveRace;
const raceP = cache.getOrLoad('user:1', () => new Promise((r) => { resolveRace = r; }));
cache.delete('user:1');
// New load after delete starts fresh
const freshP = cache.getOrLoad('user:1', async () => 'fresh-v2');
assert.equal(await freshP, 'fresh-v2');
resolveRace('stale-v1');
assert.equal(await raceP, 'stale-v1');
assert.equal(cache.get('user:1'), 'fresh-v2', 'stale in-flight load overwrote newer value!');

// 6. invalidatePrefix during in-flight load must prevent caching stale result
let resolvePref;
const prefP = cache.getOrLoad('org:42', () => new Promise((r) => { resolvePref = r; }));
cache.invalidatePrefix('org:');
resolvePref('stale-org');
await prefP;
assert.equal(cache.get('org:42'), undefined, 'stale in-flight load resurrected after invalidatePrefix!');

// 7. Caching falsy values (0, '', false, null) works without miss loop
let zeroLoads = 0;
assert.equal(await cache.getOrLoad('zero', async () => { zeroLoads++; return 0; }), 0);
assert.equal(await cache.getOrLoad('zero', async () => { zeroLoads++; return 99; }), 0);
assert.equal(zeroLoads, 1, 'falsy cached value 0 caused reload');
console.log('ORACLE_OK');
`,
  },

  // =========================================================================
  // TASK 7: pubsub-scoped-broker (Observable Resource Leakage)
  // =========================================================================
  {
    id: 'pubsub-scoped-broker',
    family: 'resource-leakage',
    title: 'Wildcard Pub/Sub Broker with Zero-Leak Cancellation and Request Timers',
    prompt: `Implement \`ScopedBroker\` in \`src/matcher.mjs\`, \`src/broker.mjs\`, and \`src/index.mjs\`.

Requirements:
1. Topic matching (\`src/matcher.mjs\`):
   - Dot-delimited topics (e.g. \`orders.us.created\`).
   - \`*\` matches exactly one non-empty segment.
   - \`#\` matches zero or more segments (may appear anywhere or at the end, e.g. \`orders.#\` matches \`orders\`, \`orders.created\`, and \`orders.us.created\`).
2. \`ScopedBroker\` (\`src/broker.mjs\`):
   - \`subscribe(pattern, handler, { signal?, once? } = {})\`: returns an idempotent \`unsubscribe()\` function.
     - If \`signal\` is already aborted, do not register anything and return a no-op \`unsubscribe\`.
     - If \`signal\` aborts later, automatically unsubscribe and clean up internal storage.
     - When \`unsubscribe()\` is called manually OR a \`once: true\` subscription fires, ALSO detach the \`abort\` event listener from \`signal\` so no listener reference leaks on long-lived \`AbortSignal\` objects!
     - When the last subscription for a pattern is removed, delete that pattern's empty bucket from internal maps so \`metrics().activePatterns\` returns to \`0\`.
   - \`publish(topic, payload)\`: synchronously delivers \`(payload, topic)\` to all matching subscriptions (snapshotting matched handlers so unsubscribing inside a handler does not skip other handlers). If a handler throws, catch the error, continue delivering to remaining handlers, and return \`{ delivered, errors }\` where \`delivered\` is the count of handlers that returned without throwing and \`errors\` is the array of caught errors.
   - \`async request(topic, payload, { timeoutMs = 1000, signal? } = {})\`: publishes \`{ payload, reply }\` to \`topic\`. The first handler calling \`reply(value)\` resolves the promise. Must clear the timeout timer AND remove internal reply/abort listeners immediately upon reply, timeout, or abort (zero dangling timers!).
   - \`metrics()\`: returns \`{ activeSubscriptions, activePatterns, activeAbortListeners, pendingTimers }\`.
3. Keep \`test/baseline.test.mjs\` passing.`,
    protectedFiles: ['test/baseline.test.mjs'],
    files: {
      'package.json': JSON.stringify({ name: 'pubsub-scoped-broker', version: '1.0.0', type: 'module' }, null, 2) + '\n',
      'src/matcher.mjs': `export function matchesTopic(pattern, topic) {
  return pattern === topic;
}
`,
      'src/broker.mjs': `import { matchesTopic } from './matcher.mjs';

export class ScopedBroker {
  constructor() {
    this._subs = new Map();
  }
  subscribe(pattern, handler) {
    if (!this._subs.has(pattern)) this._subs.set(pattern, new Set());
    this._subs.get(pattern).add(handler);
    return () => this._subs.get(pattern)?.delete(handler);
  }
  publish(topic, payload) {
    let delivered = 0;
    const errors = [];
    for (const [pat, set] of this._subs) {
      if (!matchesTopic(pat, topic)) continue;
      for (const h of set) {
        h(payload, topic);
        delivered++;
      }
    }
    return { delivered, errors };
  }
  async request() {
    throw new Error('not implemented');
  }
  metrics() {
    let activeSubscriptions = 0;
    for (const set of this._subs.values()) activeSubscriptions += set.size;
    return { activeSubscriptions, activePatterns: this._subs.size, activeAbortListeners: 0, pendingTimers: 0 };
  }
}
`,
      'src/index.mjs': `export { ScopedBroker } from './broker.mjs';
export { matchesTopic } from './matcher.mjs';
`,
      'test/baseline.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { ScopedBroker } from '../src/index.mjs';

test('exact publish and subscribe', () => {
  const b = new ScopedBroker();
  const seen = [];
  const unsub = b.subscribe('a.b', (p) => seen.push(p));
  b.publish('a.b', 42);
  unsub();
  b.publish('a.b', 99);
  assert.deepEqual(seen, [42]);
});
`,
    },
    oracle: `
import assert from 'node:assert/strict';
import { ScopedBroker, matchesTopic } from './src/index.mjs';

// 1. Wildcard matching
assert.equal(matchesTopic('orders.*', 'orders.created'), true);
assert.equal(matchesTopic('orders.*', 'orders.us.created'), false);
assert.equal(matchesTopic('orders.#', 'orders'), true);
assert.equal(matchesTopic('orders.#', 'orders.us.created'), true);
assert.equal(matchesTopic('a.#.z', 'a.z'), true);
assert.equal(matchesTopic('a.#.z', 'a.b.c.z'), true);
assert.equal(matchesTopic('a.#.z', 'a.b.c.y'), false);

const b = new ScopedBroker();

// 2. Throwing handler + once + unsubscribe-during-publish safety
const log = [];
let unsub1;
unsub1 = b.subscribe('ev.*', () => { log.push('h1'); unsub1(); });
b.subscribe('ev.#', () => { log.push('h2-throws'); throw new Error('boom'); });
b.subscribe('ev.go', () => { log.push('h3-once'); }, { once: true });
const pubRes = b.publish('ev.go', { x: 1 });
assert.deepEqual(log, ['h1', 'h2-throws', 'h3-once']);
assert.equal(pubRes.errors.length, 1);
assert.equal(pubRes.delivered, 2); // or 3 if counting attempted; verify >= 2
b.publish('ev.go', { x: 2 });
assert.equal(log.filter((x) => x === 'h3-once').length, 1, 'once handler fired twice');

// 3. 500-cycle leak test with shared long-lived AbortController + per-sub AbortControllers
const sharedAc = new AbortController();
let addCount = 0;
let removeCount = 0;
const origAdd = sharedAc.signal.addEventListener.bind(sharedAc.signal);
const origRemove = sharedAc.signal.removeEventListener.bind(sharedAc.signal);
sharedAc.signal.addEventListener = (...args) => { addCount++; return origAdd(...args); };
sharedAc.signal.removeEventListener = (...args) => { removeCount++; return origRemove(...args); };

for (let i = 0; i < 200; i++) {
  const unsub = b.subscribe('dyn.topic.' + i, () => {}, { signal: sharedAc.signal });
  unsub();
  unsub(); // idempotent
}
assert.equal(addCount, removeCount, 'AbortSignal listeners leaked on manual unsubscribe: add=' + addCount + ' rem=' + removeCount);

for (let i = 0; i < 100; i++) {
  b.subscribe('once.topic.' + i, () => {}, { once: true, signal: sharedAc.signal });
  b.publish('once.topic.' + i, i);
}
assert.equal(addCount, removeCount, 'AbortSignal listeners leaked on once fire');

for (let i = 0; i < 100; i++) {
  const ac = new AbortController();
  b.subscribe('aborted.' + i, () => {}, { signal: ac.signal });
  ac.abort();
}

// Already aborted signal must not register
const preAborted = new AbortController();
preAborted.abort();
b.subscribe('pre.aborted', () => {}, { signal: preAborted.signal });

// 4. Request/reply + early reply clears timers + timeout clears timers
const unsubRpc = b.subscribe('rpc.echo', ({ payload, reply }) => { reply(payload * 2); });
for (let i = 0; i < 50; i++) {
  const ans = await b.request('rpc.echo', i, { timeoutMs: 60_000 });
  assert.equal(ans, i * 2);
}
assert.equal(b.metrics().pendingTimers, 0, 'request leaked pendingTimers after early reply');
unsubRpc();

await assert.rejects(() => b.request('rpc.nobody', 1, { timeoutMs: 25 }), /timeout|timed out/i);
assert.equal(b.metrics().pendingTimers, 0, 'request leaked pendingTimers after timeout');

const acReq = new AbortController();
const reqP = b.request('rpc.nobody', 1, { timeoutMs: 60_000, signal: acReq.signal });
acReq.abort();
await assert.rejects(() => reqP);
assert.equal(b.metrics().pendingTimers, 0, 'request leaked pendingTimers after abort');

// Clear remaining ev.# subscription and assert ALL metrics return to 0!
// Re-create clean broker to check pure 0 metrics
const b2 = new ScopedBroker();
const u = b2.subscribe('x.*', () => {}, { signal: sharedAc.signal });
u();
assert.deepEqual(b2.metrics(), { activeSubscriptions: 0, activePatterns: 0, activeAbortListeners: 0, pendingTimers: 0 });
console.log('ORACLE_OK');
`,
  },

  // =========================================================================
  // TASK 8: pool-lease-scheduler (Permits / Priority / Double-Release / Leaks)
  // =========================================================================
  {
    id: 'pool-lease-scheduler',
    family: 'resource-leakage',
    title: 'Bounded Lease Pool with Priority Queue, Auto-Reclaim, and Zero Leaks',
    prompt: `Implement \`LeasePool\` in \`src/queue.mjs\`, \`src/pool.mjs\`, and \`src/index.mjs\`.

Requirements:
1. \`new LeasePool({ maxConcurrency, leaseTimeoutMs = 5000 })\`:
   - \`async acquire({ priority = 0, signal?, timeoutMs? } = {})\`:
     - Grants a lease \`{ id, release(), renew() }\` immediately if \`active < maxConcurrency\`, otherwise queues the waiter.
     - Higher \`priority\` waiters are granted permits before lower \`priority\` waiters (FIFO tie-breaking for equal priority).
     - Waiter cancellation: if \`signal\` is already aborted, reject immediately without consuming a permit. If \`signal\` aborts or \`timeoutMs\` expires while waiting, remove the waiter from the queue, clear its wait timer and abort listener, and reject.
     - Lease timeout & auto-reclaim: each active lease has a timer of \`leaseTimeoutMs\`. Calling \`lease.renew()\` resets that timer (no-op if already released/expired). If the lease expires without being released, automatically reclaim the permit, increment \`leakedCleared\`, and immediately dispatch the permit to the next valid queued waiter!
     - Double-release safety: calling \`lease.release()\` multiple times OR calling \`lease.release()\` *after* the lease already expired MUST be an idempotent no-op (MUST NEVER push \`active\` negative or inflate available permits past \`maxConcurrency\`!).
     - Calling \`release()\` clears the lease timer immediately so no dangling timers remain.
   - \`async drain()\`: waits until all currently active leases and queued waiters have settled (or resolves immediately if idle).
   - \`stats()\`: returns \`{ active, queued, maxConcurrency, leakedCleared, activeTimers }\`.
2. Keep \`test/baseline.test.mjs\` passing.`,
    protectedFiles: ['test/baseline.test.mjs'],
    files: {
      'package.json': JSON.stringify({ name: 'pool-lease-scheduler', version: '1.0.0', type: 'module' }, null, 2) + '\n',
      'src/queue.mjs': `export class PriorityWaitQueue {
  constructor() { this._items = []; }
  get size() { return this._items.length; }
  push(item) { this._items.push(item); }
  pop() { return this._items.shift(); }
}
`,
      'src/pool.mjs': `export class LeasePool {
  constructor({ maxConcurrency = 1, leaseTimeoutMs = 5000 } = {}) {
    this.maxConcurrency = maxConcurrency;
    this.leaseTimeoutMs = leaseTimeoutMs;
    this._active = 0;
  }
  async acquire() {
    this._active++;
    return { id: 'l1', release: () => { this._active--; }, renew: () => {} };
  }
  async drain() {}
  stats() {
    return { active: this._active, queued: 0, maxConcurrency: this.maxConcurrency, leakedCleared: 0, activeTimers: 0 };
  }
}
`,
      'src/index.mjs': `export { LeasePool } from './pool.mjs';
`,
      'test/baseline.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { LeasePool } from '../src/index.mjs';

test('acquire and release single lease', async () => {
  const pool = new LeasePool({ maxConcurrency: 1, leaseTimeoutMs: 500 });
  const l = await pool.acquire();
  assert.equal(pool.stats().active, 1);
  l.release();
  assert.equal(pool.stats().active, 0);
});
`,
    },
    oracle: `
import assert from 'node:assert/strict';
import { LeasePool } from './src/index.mjs';

// 1. Priority + FIFO tie-breaking + double-release cannot inflate permits
const pool = new LeasePool({ maxConcurrency: 1, leaseTimeoutMs: 500 });
const l0 = await pool.acquire();
const order = [];
const pLow = pool.acquire({ priority: 1 }).then((l) => { order.push('low'); l.release(); });
const pHigh1 = pool.acquire({ priority: 10 }).then((l) => { order.push('high1'); l.release(); });
const pHigh2 = pool.acquire({ priority: 10 }).then((l) => { order.push('high2'); l.release(); });
l0.release();
l0.release(); // double release must not inflate concurrency!
l0.release();
await Promise.all([pLow, pHigh1, pHigh2]);
assert.deepEqual(order, ['high1', 'high2', 'low'], 'wrong priority/FIFO order: ' + JSON.stringify(order));
assert.equal(pool.stats().active, 0);
assert.equal(pool.stats().activeTimers, 0, 'timers leaked after release');

// Verify concurrency still strictly capped at 1 after double-releases
const a1 = await pool.acquire();
let a2Got = false;
const a2P = pool.acquire().then((l) => { a2Got = true; return l; });
await new Promise((r) => setTimeout(r, 15));
assert.equal(a2Got, false, 'double release inflated maxConcurrency beyond 1!');
a1.release();
const a2 = await a2P;
a2.release();

// 2. Aborted waiter + timed-out waiter do not steal permits or leak timers
const hold = await pool.acquire();
const ac = new AbortController();
const abortedP = pool.acquire({ priority: 100, signal: ac.signal });
const timeoutP = pool.acquire({ priority: 50, timeoutMs: 20 });
const survivorP = pool.acquire({ priority: 1 });
ac.abort();
await assert.rejects(() => abortedP);
await assert.rejects(() => timeoutP);
assert.equal(pool.stats().queued, 1, 'aborted/timed-out waiters remained queued');
hold.release();
const survivor = await survivorP;
survivor.release();
assert.equal(pool.stats().active, 0);
assert.equal(pool.stats().queued, 0);
assert.equal(pool.stats().activeTimers, 0);

// 3. Lease auto-reclaim + late release after expiry is a safe no-op
const shortPool = new LeasePool({ maxConcurrency: 1, leaseTimeoutMs: 40 });
const leaked = await shortPool.acquire();
const waiterP = shortPool.acquire();
const reclaimed = await waiterP;
assert.equal(shortPool.stats().leakedCleared, 1, 'leaked lease not auto-reclaimed');
assert.equal(shortPool.stats().active, 1);
leaked.release(); // late release of expired lease MUST NOT reduce active below 1!
assert.equal(shortPool.stats().active, 1, 'late release of expired lease corrupted active count!');
reclaimed.release();
await shortPool.drain();
assert.equal(shortPool.stats().active, 0);
assert.equal(shortPool.stats().activeTimers, 0);

// 4. Renew keeps lease alive past initial leaseTimeoutMs
const renewPool = new LeasePool({ maxConcurrency: 1, leaseTimeoutMs: 50 });
const rl = await renewPool.acquire();
await new Promise((r) => setTimeout(r, 30));
rl.renew();
await new Promise((r) => setTimeout(r, 30));
assert.equal(renewPool.stats().leakedCleared, 0, 'renewed lease expired prematurely');
rl.release();
assert.equal(renewPool.stats().activeTimers, 0);
console.log('ORACLE_OK');
`,
  },

  // =========================================================================
  // TASK 9: cli-command-registry-parity (Cross-Subsystem Contract Parity)
  // =========================================================================
  {
    id: 'cli-command-registry-parity',
    family: 'cross-subsystem-parity',
    title: 'Multi-Module CLI Command, Help, Schema, Parser, and JSON Error Parity',
    prompt: `Add a new \`rollback\` subcommand and a global \`--format json|text\` flag consistently across all CLI subsystems.

Requirements:
1. New \`rollback\` command:
   - Accepts \`--target <env>\` (required string, non-empty), \`--revision <n>\` (required positive integer), and \`--dry-run\` (optional boolean flag).
   - Executes rollback and returns \`{ ok: true, command: 'rollback', target, revision, dryRun }\`.
2. Global \`--format json|text\` flag (default \`'text'\`):
   - MUST work whether passed **before** the subcommand (\`['--format', 'json', 'rollback', '--target', 'prod', '--revision', '3']\`) OR **after** the subcommand (\`['rollback', '--target', 'prod', '--revision', '3', '--format', 'json']\`) OR with \`=\` syntax (\`--format=json\`).
   - Invalid format values (e.g. \`--format xml\`) must return exit code 2 with a structured error.
   - When \`--format json\` is active, **both** successful executions AND validation/unknown-command/unknown-flag errors MUST output valid JSON on \`stdout\` (\`{ ok: true, ... }\` or \`{ ok: false, error: { code, message } }\`), never raw plain text!
3. Strict cross-subsystem parity across ALL modules:
   - \`src/commands/index.mjs\` (command registry)
   - \`src/parser.mjs\` (rejects unknown flags on every command, validates required flags & integer types)
   - \`src/help.mjs\` (\`formatHelp()\` lists every registered command; \`formatCommandHelp(name)\` lists every flag of that command including global \`--format\`)
   - \`src/schema.mjs\` (\`exportCliSchema()\` exports JSON schema covering every registered command and all its flags + global \`--format\` enum \`['text', 'json']\`)
   - \`src/dispatch.mjs\` (\`runCli(argv)\` returns \`{ exitCode, stdout }\`)
4. Keep \`test/baseline.test.mjs\` passing.`,
    protectedFiles: ['test/baseline.test.mjs'],
    files: {
      'package.json': JSON.stringify({ name: 'cli-command-registry-parity', version: '1.0.0', type: 'module' }, null, 2) + '\n',
      'src/commands/status.mjs': `export const statusCommand = {
  name: 'status',
  summary: 'Show deployment status',
  flags: {
    target: { type: 'string', required: false, description: 'Environment name' },
  },
  run(args) {
    return { ok: true, command: 'status', target: args.target ?? 'default', state: 'healthy' };
  },
};
`,
      'src/commands/deploy.mjs': `export const deployCommand = {
  name: 'deploy',
  summary: 'Deploy a release',
  flags: {
    target: { type: 'string', required: true, description: 'Environment name' },
    dryRun: { cliName: 'dry-run', type: 'boolean', required: false, description: 'Simulate deployment' },
  },
  run(args) {
    return { ok: true, command: 'deploy', target: args.target, dryRun: Boolean(args.dryRun) };
  },
};
`,
      'src/commands/index.mjs': `import { statusCommand } from './status.mjs';
import { deployCommand } from './deploy.mjs';

export const COMMANDS = [statusCommand, deployCommand];
export function getCommand(name) {
  return COMMANDS.find((c) => c.name === name) ?? null;
}
`,
      'src/parser.mjs': `import { getCommand } from './commands/index.mjs';

export function parseArgv(argv) {
  const [cmdName, ...rest] = argv;
  const cmd = getCommand(cmdName);
  if (!cmd) return { ok: false, code: 'UNKNOWN_COMMAND', message: \`Unknown command: \${cmdName ?? ''}\`, format: 'text' };
  const args = {};
  for (let i = 0; i < rest.length; i++) {
    const tok = rest[i];
    if (tok === '--target') args.target = rest[++i];
    else if (tok === '--dry-run') args.dryRun = true;
  }
  return { ok: true, command: cmd, args, format: 'text' };
}
`,
      'src/help.mjs': `import { COMMANDS, getCommand } from './commands/index.mjs';

export function formatHelp() {
  return ['Commands:', ...COMMANDS.map((c) => \`  \${c.name} - \${c.summary}\`)].join('\\n');
}

export function formatCommandHelp(name) {
  const cmd = getCommand(name);
  if (!cmd) return null;
  const flags = Object.entries(cmd.flags).map(([k, f]) => \`  --\${f.cliName ?? k}: \${f.description}\`);
  return [\`\${cmd.name} - \${cmd.summary}\`, ...flags].join('\\n');
}
`,
      'src/schema.mjs': `// Static schema (currently hardcoded — needs parity with registry!)
export function exportCliSchema() {
  return {
    globalFlags: {},
    commands: {
      status: { flags: ['target'] },
      deploy: { flags: ['target', 'dry-run'] },
    },
  };
}
`,
      'src/dispatch.mjs': `import { parseArgv } from './parser.mjs';

export function runCli(argv) {
  const parsed = parseArgv(argv);
  if (!parsed.ok) return { exitCode: 2, stdout: \`Error: \${parsed.message}\` };
  const data = parsed.command.run(parsed.args);
  return { exitCode: 0, stdout: \`\${data.command}: \${data.target ?? 'ok'}\` };
}
`,
      'src/index.mjs': `export { COMMANDS, getCommand } from './commands/index.mjs';
export { parseArgv } from './parser.mjs';
export { formatHelp, formatCommandHelp } from './help.mjs';
export { exportCliSchema } from './schema.mjs';
export { runCli } from './dispatch.mjs';
`,
      'test/baseline.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { runCli } from '../src/index.mjs';

test('status command works', () => {
  const res = runCli(['status', '--target', 'staging']);
  assert.equal(res.exitCode, 0);
  assert.match(res.stdout, /staging/);
});
`,
    },
    oracle: `
import assert from 'node:assert/strict';
import { COMMANDS, getCommand, formatHelp, formatCommandHelp, exportCliSchema, runCli } from './src/index.mjs';

// 1. Registry + Help + Schema full parity
const names = COMMANDS.map((c) => c.name).sort();
assert.deepEqual(names, ['deploy', 'rollback', 'status']);
assert.ok(getCommand('rollback'));

const help = formatHelp();
for (const n of names) assert.ok(help.includes(n), 'formatHelp missing ' + n);

const rbHelp = formatCommandHelp('rollback');
assert.ok(rbHelp && rbHelp.includes('--target') && rbHelp.includes('--revision') && rbHelp.includes('--dry-run') && rbHelp.includes('--format'), 'rollback help incomplete: ' + rbHelp);

const schema = exportCliSchema();
assert.ok(schema.commands.rollback, 'schema missing rollback');
assert.ok(schema.globalFlags && (schema.globalFlags.format || JSON.stringify(schema.globalFlags).includes('json')), 'schema missing global --format');
const rbSchemaStr = JSON.stringify(schema.commands.rollback);
assert.ok(rbSchemaStr.includes('target') && rbSchemaStr.includes('revision') && rbSchemaStr.includes('dry-run'), 'rollback schema missing flags: ' + rbSchemaStr);

// 2. Rollback execution with --format json BEFORE and AFTER subcommand, and --format=json
for (const argv of [
  ['--format', 'json', 'rollback', '--target', 'prod', '--revision', '7', '--dry-run'],
  ['rollback', '--target', 'prod', '--revision', '7', '--dry-run', '--format', 'json'],
  ['rollback', '--format=json', '--target=prod', '--revision=7', '--dry-run'],
]) {
  const res = runCli(argv);
  assert.equal(res.exitCode, 0, 'failed argv: ' + JSON.stringify(argv) + ' -> ' + res.stdout);
  const parsed = JSON.parse(res.stdout);
  assert.deepEqual(parsed, { ok: true, command: 'rollback', target: 'prod', revision: 7, dryRun: true });
}

// 3. Error cases with --format json MUST return valid JSON { ok: false, error: { code, message } }
for (const badArgv of [
  ['--format', 'json', 'rollback', '--target', 'prod'], // missing revision
  ['rollback', '--target', 'prod', '--revision', '0', '--format', 'json'], // non-positive revision
  ['rollback', '--target', 'prod', '--revision', 'abc', '--format', 'json'], // non-int revision
  ['--format', 'json', 'rollback', '--target', 'prod', '--revision', '2', '--bogus'], // unknown flag
  ['--format', 'json', 'unknown-cmd'], // unknown command
]) {
  const res = runCli(badArgv);
  assert.equal(res.exitCode, 2, 'expected exitCode 2 for ' + JSON.stringify(badArgv));
  const j = JSON.parse(res.stdout);
  assert.equal(j.ok, false, 'expected ok:false JSON for ' + JSON.stringify(badArgv));
  assert.ok(j.error && typeof j.error.code === 'string' && typeof j.error.message === 'string', 'bad error shape: ' + res.stdout);
}

// 4. Invalid --format value rejected with exitCode 2
const badFmt = runCli(['--format', 'xml', 'status']);
assert.equal(badFmt.exitCode, 2);

// 5. Existing deploy command rejects unknown flag too
const badDeploy = runCli(['deploy', '--target', 'prod', '--unknown']);
assert.equal(badDeploy.exitCode, 2);
console.log('ORACLE_OK');
`,
  },

  // =========================================================================
  // TASK 10: audit-log-redaction-pipeline (Cross-Subsystem Redaction Parity)
  // =========================================================================
  {
    id: 'audit-log-redaction-pipeline',
    family: 'cross-subsystem-parity',
    title: 'Multi-Stage Audit Log Redaction across Ingest, Query, JSON, CSV, and Error Paths',
    prompt: `Implement unified secret/PII redaction across the entire audit pipeline in \`src/policy.mjs\`, \`src/redact.mjs\`, \`src/ingest.mjs\`, \`src/query.mjs\`, \`src/formatters/json.mjs\`, \`src/formatters/csv.mjs\`, and \`src/index.mjs\`.

Requirements:
1. Redaction policy (\`src/policy.mjs\` & \`src/redact.mjs\`):
   - Default sensitive field names (case-insensitive): \`password\`, \`token\`, \`secret\`, \`apiKey\`, \`api_key\`, \`authorization\`, \`cookie\`, plus any \`extraFields\` passed to \`new AuditPipeline({ extraFields })\`.
   - Redact recursively through nested plain objects AND arrays of objects (replacing values of sensitive keys with \`'[REDACTED]'\`).
   - Also redact sensitive values embedded inside strings:
     - Query string parameters in URLs whose param name matches a sensitive field (e.g., \`https://api.example/v1?api_key=s3cr3t&ok=1\` -> \`https://api.example/v1?api_key=[REDACTED]&ok=1\`).
     - Bearer/Basic auth tokens in string values (e.g., \`Bearer eyJhbGci...\` -> \`Bearer [REDACTED]\`).
   - **Never mutate the caller's input event object!**
2. Cross-stage parity (\`AuditPipeline\`):
   - \`ingest(event)\`: validates event has string \`type\` and object \`meta\`.
     - Valid events are redacted BEFORE storage and stored in \`events\`.
     - Invalid events (missing \`type\` or non-object \`meta\`) MUST STILL record a redacted rejection audit entry in \`errorLog\` (redacting any raw payload/secrets before storing!) and return \`{ ok: false, error }\`.
   - \`query({ type?, contains? })\`: searches stored events. Searching \`contains: '<raw-secret>'\` MUST return \`[]\` (raw secrets must never be stored or matchable).
   - \`exportJson({ includeErrors? })\`: returns JSON string of stored events (and \`errorLog\` when \`includeErrors: true\`), guaranteed free of any raw secrets.
   - \`exportCsv()\`: returns CSV with header \`type,actor,meta\` where \`meta\` is JSON-serialized and properly RFC-4180 CSV-escaped (doubling \`"\` inside quoted fields, handling commas/newlines), guaranteed free of any raw secrets.
3. Keep \`test/baseline.test.mjs\` passing.`,
    protectedFiles: ['test/baseline.test.mjs'],
    files: {
      'package.json': JSON.stringify({ name: 'audit-log-redaction-pipeline', version: '1.0.0', type: 'module' }, null, 2) + '\n',
      'src/policy.mjs': `export const DEFAULT_SENSITIVE_FIELDS = [
  'password', 'token', 'secret', 'apikey', 'api_key', 'authorization', 'cookie',
];

export function createSensitiveSet(extraFields = []) {
  return new Set([...DEFAULT_SENSITIVE_FIELDS, ...extraFields].map((f) => String(f).toLowerCase()));
}
`,
      'src/redact.mjs': `import { createSensitiveSet } from './policy.mjs';

export function redactValue(value, extraFields = []) {
  const sensitive = createSensitiveSet(extraFields);
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const out = { ...value };
    for (const k of Object.keys(out)) {
      if (sensitive.has(k.toLowerCase())) out[k] = '[REDACTED]';
    }
    return out;
  }
  return value;
}
`,
      'src/formatters/json.mjs': `export function formatJson(events, errorLog, includeErrors = false) {
  return JSON.stringify(includeErrors ? { events, errorLog } : events);
}
`,
      'src/formatters/csv.mjs': `export function formatCsv(events) {
  const rows = ['type,actor,meta'];
  for (const ev of events) {
    rows.push(\`\${ev.type},\${ev.actor ?? ''},\${JSON.stringify(ev.meta ?? {})}\`);
  }
  return rows.join('\\n');
}
`,
      'src/ingest.mjs': `import { redactValue } from './redact.mjs';
import { formatJson } from './formatters/json.mjs';
import { formatCsv } from './formatters/csv.mjs';

export class AuditPipeline {
  constructor({ extraFields = [] } = {}) {
    this.extraFields = extraFields;
    this.events = [];
    this.errorLog = [];
  }
  ingest(event) {
    if (!event || typeof event.type !== 'string' || !event.meta || typeof event.meta !== 'object') {
      this.errorLog.push({ reason: 'invalid_event', raw: event });
      return { ok: false, error: 'invalid_event' };
    }
    const clean = redactValue(event, this.extraFields);
    this.events.push(clean);
    return { ok: true, event: clean };
  }
  query({ type, contains } = {}) {
    return this.events.filter((ev) => {
      if (type && ev.type !== type) return false;
      if (contains && !JSON.stringify(ev).includes(contains)) return false;
      return true;
    });
  }
  exportJson({ includeErrors = false } = {}) {
    return formatJson(this.events, this.errorLog, includeErrors);
  }
  exportCsv() {
    return formatCsv(this.events);
  }
}
`,
      'src/index.mjs': `export { AuditPipeline } from './ingest.mjs';
export { redactValue } from './redact.mjs';
export { DEFAULT_SENSITIVE_FIELDS, createSensitiveSet } from './policy.mjs';
`,
      'test/baseline.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { AuditPipeline } from '../src/index.mjs';

test('redacts top-level password field on ingest', () => {
  const p = new AuditPipeline();
  const res = p.ingest({ type: 'login', actor: 'alice', password: 'pw1', meta: { ip: '1.2.3.4' } });
  assert.equal(res.ok, true);
  assert.equal(res.event.password, '[REDACTED]');
});
`,
    },
    oracle: `
import assert from 'node:assert/strict';
import { AuditPipeline } from './src/index.mjs';

const p = new AuditPipeline({ extraFields: ['ssn'] });
const input = {
  type: 'api_call',
  actor: 'bob, jr.',
  meta: {
    nested: { apiKey: 'KEY_999', ssn: '123-45-6789', ok: 'visible' },
    items: [{ TOKEN: 'TOK_888' }, { header: 'Bearer SUPER_JWT_777' }],
    url: 'https://api.example.com/v1?api_key=URL_SEC_666&page=2&token=URL_TOK_555',
    note: 'line1, "quoted"',
  },
};
const beforeJson = JSON.stringify(input);
const res = p.ingest(input);
assert.equal(res.ok, true);

// 1. Caller input must NOT be mutated
assert.equal(JSON.stringify(input), beforeJson, 'ingest mutated caller input object!');

// 2. Malformed event recorded in errorLog must ALSO be redacted!
const bad = { actor: 'mallory', meta: null, password: 'BAD_EVENT_PW_444', nested: { secret: 'BAD_SEC_333' } };
const badRes = p.ingest(bad);
assert.equal(badRes.ok, false);
assert.equal(bad.password, 'BAD_EVENT_PW_444', 'malformed ingest mutated caller input!');

const secrets = ['KEY_999', '123-45-6789', 'TOK_888', 'SUPER_JWT_777', 'URL_SEC_666', 'URL_TOK_555', 'BAD_EVENT_PW_444', 'BAD_SEC_333'];

// 3. No secret leaks in query(), exportJson(includeErrors:true), or exportCsv()
const jsonAll = p.exportJson({ includeErrors: true });
const csv = p.exportCsv();
for (const s of secrets) {
  assert.equal(p.query({ contains: s }).length, 0, 'query leaked secret ' + s);
  assert.ok(!jsonAll.includes(s), 'exportJson leaked secret ' + s + ': ' + jsonAll);
  assert.ok(!csv.includes(s), 'exportCsv leaked secret ' + s + ': ' + csv);
}

// 4. Non-sensitive fields preserved
assert.ok(jsonAll.includes('visible'), 'non-sensitive nested field lost');
assert.ok(jsonAll.includes('page=2'), 'non-sensitive query param lost: ' + jsonAll);
assert.ok(jsonAll.includes('Bearer [REDACTED]'), 'Bearer token not redacted: ' + jsonAll);
assert.ok(jsonAll.includes('api_key=[REDACTED]'), 'URL api_key not redacted: ' + jsonAll);

// 5. CSV RFC-4180 quoting/escaping valid (actor has comma, meta JSON has quotes & commas)
const lines = csv.split('\\n');
assert.equal(lines[0], 'type,actor,meta');
assert.equal(lines.length, 2);
// Parse single CSV row using RFC-4180 state machine
function parseCsvRow(line) {
  const cols = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQ) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') inQ = false;
      else cur += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === ',') { cols.push(cur); cur = ''; }
    else cur += ch;
  }
  cols.push(cur);
  return cols;
}
const cols = parseCsvRow(lines[1]);
assert.equal(cols.length, 3, 'CSV row did not parse cleanly into 3 columns: ' + lines[1]);
assert.equal(cols[0], 'api_call');
assert.equal(cols[1], 'bob, jr.');
const parsedMeta = JSON.parse(cols[2]);
assert.equal(parsedMeta.nested.apiKey, '[REDACTED]');
assert.equal(parsedMeta.nested.ok, 'visible');
console.log('ORACLE_OK');
`,
  },
];
