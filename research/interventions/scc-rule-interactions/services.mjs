import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { formatRules, findInteractionClusters } from './scc.mjs';

export const ROUTES = {
  'meta/muse-ember-1.1': ['meta/muse-ember-1.1', 'meta', 'Meta', 'minimal'],
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent', 'none'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference', 'low'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral', 'minimal'],
};

export function readTrialJson(name) {
  return JSON.parse(readFileSync(new URL(`./trials/scc-grouping/${name}.json`, import.meta.url), 'utf8'));
}

export function makeSandbox(extra = {}) {
  const sb = {
    Object, Math, Number, String, Boolean, Array, Map, Set, RegExp,
    Error, TypeError, RangeError, JSON, parseInt, parseFloat, isNaN, isFinite,
    Infinity, NaN, Date, console: { log() {}, warn() {}, error() {} },
    ...extra,
  };
  vm.createContext(sb);
  return sb;
}

export function loadModuleFactory(code, sandboxExtra = {}) {
  const sb = makeSandbox(sandboxExtra);
  vm.runInContext(
    `${code}\n;globalThis.__factory = typeof createModule === 'function' ? createModule : null;`,
    sb,
    { timeout: 3000 },
  );
  if (typeof sb.__factory !== 'function') throw new Error('Missing function createModule');
  return sb.__factory;
}

function deepEqual(a, b) {
  if (a === b) return true;
  if (a === undefined || b === undefined) return a === b;
  if (typeof a !== typeof b) return false;
  if (typeof a !== 'object' || a === null || b === null) return a === b;
  try { return JSON.stringify(a) === JSON.stringify(b); } catch { return false; }
}

async function resolveMaybePromise(v) {
  if (v && typeof v.then === 'function') {
    try { return await v; } catch (e) { return { __threw: String(e?.message || e) }; }
  }
  return v;
}

async function compareStep(oracleFn, candidateFn) {
  let or, ca, orThrew = false, caThrew = false;
  try { or = await resolveMaybePromise(oracleFn()); } catch (e) { orThrew = true; or = { __threw: String(e?.message || e) }; }
  try { ca = await resolveMaybePromise(candidateFn()); } catch (e) { caThrew = true; ca = { __threw: String(e?.message || e) }; }
  if (orThrew !== caThrew) return { ok: false, kind: 'throw-mismatch', orThrew, caThrew, or, ca };
  if (orThrew) return { ok: true };
  if (deepEqual(ca, or)) return { ok: true };
  return { ok: false, kind: 'value-mismatch', expected: or, actual: ca };
}

// ---------------------------------------------------------------------------
// Tasks with interacting rules. Each rule has triggers. Rules sharing a
// trigger form an interaction cluster. The buggy code satisfies one rule
// in each cluster but violates another — the partial-satisfaction pattern.
// ---------------------------------------------------------------------------

export const SERVICES = [
  // Task 1: Workflow state store — listener timing vs state visibility
  // Rules interact: listeners must see the NEW state, and state must not
  // be visible before confirmation. Bug: listeners called BEFORE state update.
  {
    id: 'workflow-state-store',
    spec: `Implement createModule() returning a workflow state store with:
- dispatch(command): applies a command function to the current state, returns a Promise.
- getState(): returns the current confirmed state.
- subscribe(listener): registers a listener called with the new state after each confirmed change.`,
    rules: [
      {
        id: 'confirmation-visibility',
        text: 'getState() returns the last confirmed state. While a command is being applied, getState() still returns the previous confirmed state.',
        triggers: ['command-settles', 'getState'],
      },
      {
        id: 'listener-new-state',
        text: 'Listeners are called with the NEW confirmed state, after getState() would return that new state.',
        triggers: ['command-settles', 'listener'],
      },
      {
        id: 'listener-exactly-once',
        text: 'Listeners are called exactly once per confirmed state change. No call if the state did not change.',
        triggers: ['command-settles', 'listener'],
      },
      {
        id: 'pending-isolation',
        text: 'While a command is pending, getState() must not reflect partially-applied changes.',
        triggers: ['command-pending', 'getState'],
      },
    ],
    oracleCode: `function createModule() {
  let confirmedState = { count: 0 };
  const listeners = [];
  return {
    dispatch(command) {
      const result = command({ ...confirmedState });
      return Promise.resolve(result).then((newState) => {
        const changed = JSON.stringify(newState) !== JSON.stringify(confirmedState);
        confirmedState = newState;
        if (changed) {
          for (const l of listeners) l(confirmedState);
        }
      });
    },
    getState() {
      return confirmedState;
    },
    subscribe(listener) {
      listeners.push(listener);
    },
  };
}`,
    buggyCode: `function createModule() {
  let confirmedState = { count: 0 };
  const listeners = [];
  return {
    dispatch(command) {
      const result = command({ ...confirmedState });
      return Promise.resolve(result).then((newState) => {
        const changed = JSON.stringify(newState) !== JSON.stringify(confirmedState);
        // BUG: call listeners BEFORE updating confirmedState.
        // Listeners see the OLD state, violating listener-new-state.
        if (changed) {
          for (const l of listeners) l(confirmedState);
        }
        confirmedState = newState;
      });
    },
    getState() {
      return confirmedState;
    },
    subscribe(listener) {
      listeners.push(listener);
    },
  };
}`,
    steps: [
      // Initial state
      s => s.getState(),
      // Subscribe and dispatch — listener should receive NEW state
      s => {
        let listenerSaw = null;
        s.subscribe((state) => { listenerSaw = { ...state }; });
        return s.dispatch(s => ({ count: 5 })).then(() => listenerSaw);
      },
      // getState after dispatch should match what listener saw
      s => s.getState(),
      // No-op dispatch: listener should NOT be called
      s => {
        let called = 0;
        s.subscribe(() => called++);
        return s.dispatch(s => ({ ...s })).then(() => called);
      },
      // Another change: listener sees the new value
      s => {
        let listenerSaw = null;
        s.subscribe((state) => { listenerSaw = { ...state }; });
        return s.dispatch(s => ({ count: 10 })).then(() => listenerSaw);
      },
    ],
  },

  // Task 2: Cache with TTL and write-invalidation
  // Rules interact: set() on expired key should refresh; get() on expired deletes.
  // Bug: set() refuses to update expired keys (but get() hasn't been called yet).
  {
    id: 'cache-ttl-invalidation',
    spec: `Implement createModule() returning a cache with:
- get(key, now): returns the cached value or undefined. Expired entries are removed.
- set(key, value, now, ttlMs): stores value with expiration at now + ttlMs.
- invalidate(prefix): removes all entries whose key starts with prefix.`,
    rules: [
      {
        id: 'ttl-expiration',
        text: 'An entry is expired when now >= expiresAt. Expired entries are not returned by get().',
        triggers: ['get', 'time-passes'],
      },
      {
        id: 'set-refreshes-ttl',
        text: 'Calling set() on an existing key replaces the value and resets expiration to now + ttlMs, even if the old entry was already expired but not yet accessed.',
        triggers: ['set', 'time-passes'],
      },
      {
        id: 'prefix-invalidation',
        text: 'invalidate(prefix) removes all entries whose key starts with prefix, regardless of expiration status.',
        triggers: ['invalidate', 'set'],
      },
      {
        id: 'invalidation-cascades',
        text: 'After invalidate(prefix), get() for a matching key returns undefined even if not yet expired.',
        triggers: ['invalidate', 'get'],
      },
    ],
    oracleCode: `function createModule() {
  const store = new Map();
  return {
    get(key, now) {
      const entry = store.get(key);
      if (!entry) return undefined;
      if (now >= entry.expiresAt) { store.delete(key); return undefined; }
      return entry.value;
    },
    set(key, value, now, ttlMs) {
      store.set(key, { value, expiresAt: now + ttlMs });
    },
    invalidate(prefix) {
      for (const k of store.keys()) {
        if (k.startsWith(prefix)) store.delete(k);
      }
    },
  };
}`,
    buggyCode: `function createModule() {
  const store = new Map();
  return {
    get(key, now) {
      const entry = store.get(key);
      if (!entry) return undefined;
      if (now >= entry.expiresAt) { store.delete(key); return undefined; }
      return entry.value;
    },
    set(key, value, now, ttlMs) {
      const existing = store.get(key);
      // BUG: refuses to update if existing entry is expired.
      // Violates set-refreshes-ttl: expired-but-not-accessed entries
      // should be refreshable via set().
      if (existing && now >= existing.expiresAt) return;
      store.set(key, { value, expiresAt: now + ttlMs });
    },
    invalidate(prefix) {
      for (const k of store.keys()) {
        if (k.startsWith(prefix)) store.delete(k);
      }
    },
  };
}`,
    steps: [
      // Set and get before expiry
      s => { s.set('user:1', 'alice', 0, 1000); return s.get('user:1', 500); },
      // Let it expire WITHOUT calling get() (so it stays in store)
      // Then set() on the expired key — should refresh
      s => { s.set('user:1', 'bob', 1500, 1000); return s.get('user:1', 1500); },
      // Verify the refresh took: get at t=2000 (within new TTL of 2500)
      s => s.get('user:1', 2000),
      // Verify old TTL doesn't apply: get at t=2600 (past new expiry 2500)
      s => s.get('user:1', 2600),
      // Invalidate prefix
      s => { s.set('user:2', 'carol', 3000, 5000); s.set('post:1', 'hello', 3000, 5000); s.invalidate('user:'); return [s.get('user:2', 3000), s.get('post:1', 3000)]; },
      // Set after invalidate works
      s => { s.set('user:3', 'dave', 4000, 1000); return s.get('user:3', 4000); },
    ],
  },

  // Task 3: Rate limiter with per-user and global quotas
  // Rules interact: atomic consumption across both buckets.
  // Bug: non-atomic — global token consumed even when user bucket rejects.
  {
    id: 'rate-limiter-quota-interaction',
    spec: `Implement createModule() returning a rate limiter with:
- allow(userId, now, isPremium): returns true if the request is allowed.
- getGlobalTokens(): returns the current number of tokens in the global bucket (for monitoring).
- Global bucket: 100 tokens, refills at 10 tokens/second.
- Per-user bucket: 10 tokens (free) or 50 tokens (premium), refills at 2 tokens/second.`,
    rules: [
      {
        id: 'global-quota',
        text: 'Every allowed request consumes 1 token from the global bucket. If global has fewer than 1 token, reject.',
        triggers: ['request', 'token-consumption'],
      },
      {
        id: 'per-user-quota',
        text: 'Every allowed request consumes 1 token from the user personal bucket. If personal has fewer than 1 token, reject.',
        triggers: ['request', 'token-consumption'],
      },
      {
        id: 'atomic-consumption',
        text: 'A request consumes tokens from both buckets atomically. If either bucket rejects, NO tokens are consumed from either bucket.',
        triggers: ['request', 'token-consumption', 'rejection'],
      },
      {
        id: 'premium-separation',
        text: 'Premium and free users have separate personal buckets with different capacities.',
        triggers: ['request', 'user-classification'],
      },
    ],
    oracleCode: `function createModule() {
  const global = { tokens: 100, last: 0 };
  const users = new Map();
  const GLOBAL_CAP = 100, GLOBAL_REFILL = 10 / 1000;
  const FREE_CAP = 10, PREMIUM_CAP = 50, USER_REFILL = 2 / 1000;
  function refill(bucket, cap, rate, now) {
    const elapsed = now - bucket.last;
    if (elapsed > 0) {
      bucket.tokens = Math.min(cap, bucket.tokens + elapsed * rate);
      bucket.last = now;
    }
  }
  return {
    allow(userId, now, isPremium) {
      refill(global, GLOBAL_CAP, GLOBAL_REFILL, now);
      let u = users.get(userId);
      if (!u) {
        u = { tokens: isPremium ? PREMIUM_CAP : FREE_CAP, last: now, premium: isPremium };
        users.set(userId, u);
      }
      const cap = u.premium ? PREMIUM_CAP : FREE_CAP;
      refill(u, cap, USER_REFILL, now);
      if (global.tokens >= 1 && u.tokens >= 1) {
        global.tokens -= 1;
        u.tokens -= 1;
        return true;
      }
      return false;
    },
    getGlobalTokens() { return global.tokens; },
  };
}`,
    buggyCode: `function createModule() {
  const global = { tokens: 100, last: 0 };
  const users = new Map();
  const GLOBAL_CAP = 100, GLOBAL_REFILL = 10 / 1000;
  const FREE_CAP = 10, PREMIUM_CAP = 50, USER_REFILL = 2 / 1000;
  function refill(bucket, cap, rate, now) {
    const elapsed = now - bucket.last;
    if (elapsed > 0) {
      bucket.tokens = Math.min(cap, bucket.tokens + elapsed * rate);
      bucket.last = now;
    }
  }
  return {
    allow(userId, now, isPremium) {
      refill(global, GLOBAL_CAP, GLOBAL_REFILL, now);
      let u = users.get(userId);
      if (!u) {
        u = { tokens: isPremium ? PREMIUM_CAP : FREE_CAP, last: now, premium: isPremium };
        users.set(userId, u);
      }
      const cap = u.premium ? PREMIUM_CAP : FREE_CAP;
      refill(u, cap, USER_REFILL, now);
      // BUG: non-atomic — consumes global first, then checks user.
      // If user bucket is empty, global token is lost (not rolled back).
      if (global.tokens >= 1) {
        global.tokens -= 1;
        if (u.tokens >= 1) {
          u.tokens -= 1;
          return true;
        }
        return false;
      }
      return false;
    },
    getGlobalTokens() { return global.tokens; },
  };
}`,
    steps: [
      // Free user drains personal bucket (10 tokens from personal, 10 from global)
      s => { const r = []; for (let i = 0; i < 10; i++) r.push(s.allow('alice', 0, false)); return r; },
      // 11th request: personal empty. Should reject WITHOUT consuming global.
      s => s.allow('alice', 0, false),
      // Check global bucket level — oracle has 90, buggy has 89 (lost 1 to non-atomic bug)
      s => s.getGlobalTokens(),
      // Another rejected request — buggy loses another global token
      s => s.allow('alice', 0, false),
      s => s.getGlobalTokens(),
      // Premium user works normally
      s => { const r = []; for (let i = 0; i < 5; i++) r.push(s.allow('carol', 1000, true)); return r; },
      s => s.getGlobalTokens(),
    ],
  },

  // Task 4: Event dispatcher with priority and cancellation
  // Rules interact: cancellation should only affect LOWER priority handlers.
  // Bug: cancel() also blocks same-priority handlers that should still run.
  {
    id: 'event-dispatcher-cancellation',
    spec: `Implement createModule() returning an event dispatcher with:
- on(event, handler, priority): registers a handler. Higher priority runs first.
- emit(event, data): calls handlers in priority order. Returns array of results.`,
    rules: [
      {
        id: 'priority-ordering',
        text: 'Handlers are called in descending priority order. Equal priority: registration order.',
        triggers: ['emit', 'ordering'],
      },
      {
        id: 'cancellation',
        text: 'A handler can call cancel() to prevent subsequent LOWER-priority handlers from running. Same-priority handlers that have not yet run are NOT affected.',
        triggers: ['emit', 'cancellation'],
      },
      {
        id: 'cancellation-scope',
        text: 'cancel() only affects the current emit() call. Future emit() calls are not affected.',
        triggers: ['emit', 'cancellation'],
      },
      {
        id: 'result-collection',
        text: 'emit() returns results from all handlers that ran, in call order.',
        triggers: ['emit', 'ordering'],
      },
    ],
    oracleCode: `function createModule() {
  const handlers = new Map();
  return {
    on(event, handler, priority = 0) {
      if (!handlers.has(event)) handlers.set(event, []);
      handlers.get(event).push({ handler, priority, seq: handlers.get(event).length });
    },
    emit(event, data) {
      const list = handlers.get(event) || [];
      const sorted = [...list].sort((a, b) => b.priority - a.priority || a.seq - b.seq);
      const results = [];
      let cancelled = false;
      let cancelPriority = null;
      const cancel = () => { cancelled = true; };
      for (const { handler, priority } of sorted) {
        if (cancelled && cancelPriority !== null && priority < cancelPriority) break;
        if (cancelled && cancelPriority === null) cancelPriority = priority;
        results.push(handler(data, cancel));
        if (cancelled && cancelPriority === null) cancelPriority = priority;
      }
      return results;
    },
  };
}`,
    buggyCode: `function createModule() {
  const handlers = new Map();
  return {
    on(event, handler, priority = 0) {
      if (!handlers.has(event)) handlers.set(event, []);
      handlers.get(event).push({ handler, priority, seq: handlers.get(event).length });
    },
    emit(event, data) {
      const list = handlers.get(event) || [];
      const sorted = [...list].sort((a, b) => b.priority - a.priority || a.seq - b.seq);
      const results = [];
      let cancelled = false;
      const cancel = () => { cancelled = true; };
      for (const { handler } of sorted) {
        // BUG: cancel() blocks ALL subsequent handlers, including same-priority.
        // Should only block LOWER-priority handlers.
        if (cancelled) break;
        results.push(handler(data, cancel));
      }
      return results;
    },
  };
}`,
    steps: [
      // Basic priority ordering
      s => {
        s.on('evt', (d) => 'low', 1);
        s.on('evt', (d) => 'high', 10);
        s.on('evt', (d) => 'mid', 5);
        return s.emit('evt', {});
      },
      // Cancellation blocks lower priority
      s => {
        s.on('evt2', (d, cancel) => { cancel(); return 'first'; }, 10);
        s.on('evt2', (d) => 'second', 5);
        s.on('evt2', (d) => 'third', 1);
        return s.emit('evt2', {});
      },
      // Same-priority handlers should ALL run even after cancel()
      s => {
        s.on('evt3', (d, cancel) => { cancel(); return 'a'; }, 5);
        s.on('evt3', (d) => 'b', 5);
        s.on('evt3', (d) => 'c', 5);
        s.on('evt3', (d) => 'lower', 1);
        return s.emit('evt3', {});
      },
      // Cancellation is per-emit
      s => s.emit('evt2', {}),
      // Equal priority registration order
      s => {
        s.on('evt4', (d) => 'x', 5);
        s.on('evt4', (d) => 'y', 5);
        return s.emit('evt4', {});
      },
    ],
  },
];

// Compute interaction clusters for each service
for (const svc of SERVICES) {
  svc.clusters = findInteractionClusters(svc.rules);
}

// Wire up grade()
for (const svc of SERVICES) {
  svc.grade = (candidateCode) => {
    let oracleFactory, candidateFactory;
    try {
      oracleFactory = loadModuleFactory(svc.oracleCode);
    } catch (e) {
      return { ok: false, kind: 'oracle-load-error', detail: String(e?.message || e) };
    }
    try {
      candidateFactory = loadModuleFactory(candidateCode);
    } catch (e) {
      return { ok: false, kind: 'load-error', detail: String(e?.message || e) };
    }
    let or, ca;
    try { or = oracleFactory(); } catch (e) {
      return { ok: false, kind: 'oracle-init-throw', detail: String(e?.message || e) };
    }
    try { ca = candidateFactory(); } catch (e) {
      return { ok: false, kind: 'init-throw', detail: String(e?.message || e) };
    }
    return (async () => {
      for (let i = 0; i < svc.steps.length; i++) {
        const res = await compareStep(() => svc.steps[i](or), () => svc.steps[i](ca));
        if (!res.ok) return { ok: false, step: i, ...res };
      }
      return { ok: true };
    })();
  };
}

export const SERVICE_BY_ID = new Map(SERVICES.map(s => [s.id, s]));

export const ARM_GUIDANCE = {
  'flat-rules': '',
  'scc-grouped': '',
};

export function buildPrompt(svc, arm) {
  const rulesText = formatRules(svc.rules, svc.clusters, arm === 'scc-grouped' ? 'scc' : 'flat');
  return [
    'Implement the following module according to the specification and rules below.',
    '',
    '## Specification',
    svc.spec,
    '',
    '## Rules',
    rulesText,
    '',
    '## Output',
    'Produce a complete createModule() implementation. Output a single fenced ```js code block. No explanation.',
  ].join('\n');
}

export function extractJsCode(text) {
  const match = text.match(/```(?:js|javascript)?\s*\n([\s\S]*?)```/);
  if (match) return match[1].trim();
  const fnMatch = text.match(/function createModule[\s\S]*?\n}/);
  if (fnMatch) return fnMatch[0];
  return text.trim();
}
