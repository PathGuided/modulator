import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

export const ROUTES = {
  'meta/muse-ember-1.1': ['meta/muse-ember-1.1', 'meta', 'Meta', 'minimal', 9.36],
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent', 'none', 4.66],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference', 'low', 6.10],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral', 'minimal', 7.93],
};

// Cost per 1B tokens (for cost modeling)
export const COST_PER_1B = {
  'tencent/hy4.1-flash': 4.66,
  'deepseek/deepseek-v4.1-flash-1214': 6.10,
  'mistralai/mistral-5-nano': 7.93,
  'meta/muse-ember-1.1': 9.36,
};

export function readTrialJson(name) {
  return JSON.parse(readFileSync(new URL(`./trials/hysteresis-escalation/${name}.json`, import.meta.url), 'utf8'));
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
// Tasks of varying difficulty for escalation policy testing.
// Easy: hy4.1 succeeds reliably. Medium: hy4.1 sometimes fails, deepseek solves.
// Hard: only ember reliably solves.
// ---------------------------------------------------------------------------

export const SERVICES = [
  // EASY: Simple string manipulation
  {
    id: 'easy-string-reverse-words',
    difficulty: 'easy',
    spec: `Implement createModule() returning an object with:
- reverseWords(str): reverses the order of words in a string. Words are separated by single spaces. Leading/trailing spaces are trimmed. Multiple consecutive spaces are treated as one.`,
    oracleCode: `function createModule() {
  return {
    reverseWords(str) {
      return str.trim().split(/\\s+/).reverse().join(' ');
    },
  };
}`,
    steps: [
      s => s.reverseWords('hello world'),
      s => s.reverseWords('  foo   bar  baz  '),
      s => s.reverseWords(''),
      s => s.reverseWords('single'),
    ],
    sandboxExtra: {},
  },

  // EASY: Simple array operation
  {
    id: 'easy-array-chunk',
    difficulty: 'easy',
    spec: `Implement createModule() returning an object with:
- chunk(arr, size): splits arr into subarrays of length size. The last chunk may be shorter.`,
    oracleCode: `function createModule() {
  return {
    chunk(arr, size) {
      if (size <= 0) return [];
      const result = [];
      for (let i = 0; i < arr.length; i += size) {
        result.push(arr.slice(i, i + size));
      }
      return result;
    },
  };
}`,
    steps: [
      s => s.chunk([1, 2, 3, 4, 5], 2),
      s => s.chunk([1, 2, 3], 5),
      s => s.chunk([], 3),
      s => s.chunk([1, 2, 3, 4, 5, 6, 7], 3),
    ],
    sandboxExtra: {},
  },

  // MEDIUM: Token bucket with boundary condition
  {
    id: 'medium-token-bucket-boundary',
    difficulty: 'medium',
    spec: `Implement createModule() returning a rate limiter with:
- allow(key, now): returns true if allowed.
- Capacity: 5 tokens. Refill: 1 token per 100ms.
- A request is allowed when tokens >= 1. Each allowed request consumes 1 token.
- Tokens refill based on elapsed time since last call.`,
    oracleCode: `function createModule() {
  const buckets = new Map();
  const CAP = 5, RATE = 1 / 100;
  return {
    allow(key, now) {
      let b = buckets.get(key);
      if (!b) { b = { tokens: CAP, last: now }; buckets.set(key, b); }
      const elapsed = now - b.last;
      if (elapsed > 0) {
        b.tokens = Math.min(CAP, b.tokens + elapsed * RATE);
        b.last = now;
      }
      if (b.tokens >= 1) { b.tokens -= 1; return true; }
      return false;
    },
  };
}`,
    steps: [
      s => { const r = []; for (let i = 0; i < 5; i++) r.push(s.allow('a', 0)); return r; },
      s => s.allow('a', 0),
      s => s.allow('a', 100),
      s => s.allow('a', 100),
      s => s.allow('a', 250),
      s => { const r = []; for (let i = 0; i < 5; i++) r.push(s.allow('b', 1000)); return r; },
    ],
    sandboxExtra: {},
  },

  // MEDIUM: Sliding window with boundary
  {
    id: 'medium-sliding-window-boundary',
    difficulty: 'medium',
    spec: `Implement createModule() returning a sliding window counter with:
- hit(now): records a hit at time 'now' (ms) and returns count in window (now-1000, now].
- Hits at exactly now-1000 are EXPIRED (exclusive left boundary).`,
    oracleCode: `function createModule() {
  const hits = [];
  const WINDOW = 1000;
  return {
    hit(now) {
      hits.push(now);
      const cutoff = now - WINDOW;
      const valid = hits.filter(t => t > cutoff);
      hits.length = 0;
      hits.push(...valid);
      return valid.length;
    },
  };
}`,
    steps: [
      s => s.hit(0),
      s => s.hit(500),
      s => s.hit(1000),
      s => s.hit(1500),
      s => s.hit(2000),
      s => s.hit(2500),
    ],
    sandboxExtra: {},
  },

  // HARD: Lease manager with interacting renewal rules
  {
    id: 'hard-lease-renewal-interaction',
    difficulty: 'hard',
    spec: `Implement createModule() returning a lease manager with:
- acquire(key, now, ttlMs): grants lease expiring at now+ttlMs. Returns false if unexpired lease exists.
- renew(key, now, ttlMs): extends unexpired lease to now+ttlMs. Returns false if none or expired.
- isHeld(key, now): returns true if now < expiresAt.
- release(key): removes lease.`,
    oracleCode: `function createModule() {
  const leases = new Map();
  return {
    acquire(key, now, ttlMs) {
      const e = leases.get(key);
      if (e && now < e.expiresAt) return false;
      leases.set(key, { expiresAt: now + ttlMs });
      return true;
    },
    renew(key, now, ttlMs) {
      const e = leases.get(key);
      if (!e || now >= e.expiresAt) return false;
      leases.set(key, { expiresAt: now + ttlMs });
      return true;
    },
    isHeld(key, now) {
      const e = leases.get(key);
      return !!e && now < e.expiresAt;
    },
    release(key) { leases.delete(key); },
  };
}`,
    steps: [
      s => s.acquire('a', 0, 1000),
      s => s.isHeld('a', 500),
      s => s.renew('a', 500, 1000),
      s => s.isHeld('a', 1200),
      s => s.isHeld('a', 1600),
      s => s.renew('a', 1600, 1000),
      s => s.acquire('a', 2000, 500),
      s => s.isHeld('a', 2400),
      s => s.isHeld('a', 2600),
      s => { s.release('a'); return s.isHeld('a', 2400); },
    ],
    sandboxExtra: {},
  },

  // HARD: Event dispatcher with cancellation and priority interaction
  {
    id: 'hard-event-dispatcher-cancellation',
    difficulty: 'hard',
    spec: `Implement createModule() returning an event dispatcher with:
- on(event, handler, priority): registers handler. Higher priority runs first.
- emit(event, data): calls handlers in priority order. Returns array of results.
- A handler can call cancel() to prevent LOWER-priority handlers from running. Same-priority handlers are NOT affected.`,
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
        results.push(handler(data, cancel));
        if (cancelled && cancelPriority === null) cancelPriority = priority;
      }
      return results;
    },
  };
}`,
    steps: [
      s => {
        s.on('e', (d) => 'low', 1);
        s.on('e', (d) => 'high', 10);
        s.on('e', (d) => 'mid', 5);
        return s.emit('e', {});
      },
      s => {
        s.on('e2', (d, cancel) => { cancel(); return 'first'; }, 10);
        s.on('e2', (d) => 'second', 5);
        s.on('e2', (d) => 'third', 1);
        return s.emit('e2', {});
      },
      s => {
        s.on('e3', (d, cancel) => { cancel(); return 'a'; }, 5);
        s.on('e3', (d) => 'b', 5);
        s.on('e3', (d) => 'c', 5);
        s.on('e3', (d) => 'lower', 1);
        return s.emit('e3', {});
      },
      s => s.emit('e2', {}),
    ],
    sandboxExtra: {},
  },
];

// Wire up grade()
for (const svc of SERVICES) {
  svc.grade = (candidateCode) => {
    let oracleFactory, candidateFactory;
    try {
      oracleFactory = loadModuleFactory(svc.oracleCode, svc.sandboxExtra);
    } catch (e) {
      return { ok: false, kind: 'oracle-load-error', detail: String(e?.message || e) };
    }
    try {
      candidateFactory = loadModuleFactory(candidateCode, svc.sandboxExtra);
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

export function buildPrompt(svc) {
  return [
    'Implement the following module according to the specification.',
    '',
    '## Specification',
    svc.spec,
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

// ---------------------------------------------------------------------------
// Escalation policies (Schmitt-trigger hysteresis)
// ---------------------------------------------------------------------------

export const MODELS = ['tencent/hy4.1-flash', 'deepseek/deepseek-v4.1-flash-1214', 'meta/muse-ember-1.1'];

export const POLICIES = {
  'fixed-cheap': {
    description: 'Always use the cheapest model (hy4.1-flash) for all attempts.',
    selectModel: (attempt, history) => 'tencent/hy4.1-flash',
  },
  'immediate-escalate': {
    description: 'Escalate to the next tier on every failure. hy4.1 → deepseek → ember.',
    selectModel: (attempt, history) => {
      const failures = history.filter(h => !h.pass).length;
      return MODELS[Math.min(failures, MODELS.length - 1)];
    },
  },
  'hysteresis': {
    description: 'Schmitt-trigger: escalate after 2 consecutive failures, de-escalate after 1 success. Prevents oscillation.',
    selectModel: (attempt, history) => {
      if (history.length === 0) return MODELS[0];
      const last = history[history.length - 1];
      const currentTier = MODELS.indexOf(last.model);
      
      if (last.pass) {
        // Success: de-escalate one tier (lower threshold = 1 success)
        return MODELS[Math.max(0, currentTier - 1)];
      }
      
      // Failure: check consecutive failures at current tier
      let consecutiveFailures = 0;
      for (let i = history.length - 1; i >= 0; i--) {
        if (!history[i].pass && history[i].model === last.model) {
          consecutiveFailures++;
        } else {
          break;
        }
      }
      
      // Upper threshold = 2 consecutive failures → escalate
      if (consecutiveFailures >= 2) {
        return MODELS[Math.min(currentTier + 1, MODELS.length - 1)];
      }
      
      // Stay at current tier
      return last.model;
    },
  },
};

export const ARM_GUIDANCE = {
  'fixed-cheap': '',
  'immediate-escalate': '',
  'hysteresis': '',
};
