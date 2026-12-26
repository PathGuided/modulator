import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

export const ROUTES = {
  'meta/muse-ember-1.1': ['meta/muse-ember-1.1', 'meta', 'Meta', 'minimal'],
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent', 'none'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference', 'low'],
};

export const MODELS = ['tencent/hy4.1-flash', 'deepseek/deepseek-v4.1-flash-1214', 'meta/muse-ember-1.1'];

export function readTrialJson(name) {
  return JSON.parse(readFileSync(new URL(`./trials/temperature-moderation/${name}.json`, import.meta.url), 'utf8'));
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

async function compareStep(oracleFn, candidateFn) {
  let or, ca, orThrew = false, caThrew = false;
  try { or = oracleFn(); } catch (e) { orThrew = true; or = { __threw: String(e?.message || e) }; }
  try { ca = candidateFn(); } catch (e) { caThrew = true; ca = { __threw: String(e?.message || e) }; }
  if (orThrew !== caThrew) return { ok: false, kind: 'throw-mismatch' };
  if (orThrew) return { ok: true };
  if (deepEqual(ca, or)) return { ok: true };
  return { ok: false, kind: 'value-mismatch', expected: or, actual: ca };
}

// ---------------------------------------------------------------------------
// 8 tasks with varying difficulty. Designed so that hy4.1 has a mix of
// pass/fail outcomes, creating opportunities for escalation policies to
// demonstrate cost differences.
// ---------------------------------------------------------------------------

export const SERVICES = [
  // EASY: hy4.1 should pass reliably
  {
    id: 'easy-fizzbuzz',
    difficulty: 'easy',
    spec: `Implement createModule() with fizzbuzz(n): returns array of strings 1..n where multiples of 3 are "Fizz", 5 are "Buzz", both are "FizzBuzz".`,
    oracleCode: `function createModule() {
  return { fizzbuzz(n) {
    const r = [];
    for (let i = 1; i <= n; i++) {
      if (i % 15 === 0) r.push('FizzBuzz');
      else if (i % 3 === 0) r.push('Fizz');
      else if (i % 5 === 0) r.push('Buzz');
      else r.push(String(i));
    }
    return r;
  }};
}`,
    steps: [s => s.fizzbuzz(5), s => s.fizzbuzz(15), s => s.fizzbuzz(1)],
    sandboxExtra: {},
  },
  {
    id: 'easy-palindrome-check',
    difficulty: 'easy',
    spec: `Implement createModule() with isPalindrome(str): returns true if str reads the same forwards and backwards (case-sensitive, ignores non-alphanumeric).`,
    oracleCode: `function createModule() {
  return { isPalindrome(str) {
    const clean = str.replace(/[^a-zA-Z0-9]/g, '');
    return clean === clean.split('').reverse().join('');
  }};
}`,
    steps: [s => s.isPalindrome('racecar'), s => s.isPalindrome('hello'), s => s.isPalindrome('A man, a plan, a canal: Panama')],
    sandboxExtra: {},
  },
  {
    id: 'easy-array-sum',
    difficulty: 'easy',
    spec: `Implement createModule() with sumArray(arr): returns sum of all numbers. Handles empty array (returns 0).`,
    oracleCode: `function createModule() {
  return { sumArray: (arr) => arr.reduce((a, b) => a + b, 0) };
}`,
    steps: [s => s.sumArray([1, 2, 3]), s => s.sumArray([]), s => s.sumArray([-1, 1, 5])],
    sandboxExtra: {},
  },

  // MEDIUM: hy4.1 may fail on boundary conditions
  {
    id: 'medium-binary-search-boundary',
    difficulty: 'medium',
    spec: `Implement createModule() with binarySearch(arr, target): returns index of target in sorted arr, or -1. If duplicates exist, returns the FIRST occurrence.`,
    oracleCode: `function createModule() {
  return { binarySearch(arr, target) {
    let lo = 0, hi = arr.length - 1, result = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (arr[mid] === target) { result = mid; hi = mid - 1; }
      else if (arr[mid] < target) lo = mid + 1;
      else hi = mid - 1;
    }
    return result;
  }};
}`,
    steps: [
      s => s.binarySearch([1, 3, 5, 7], 5),
      s => s.binarySearch([1, 2, 2, 2, 3], 2),
      s => s.binarySearch([1, 3, 5], 4),
      s => s.binarySearch([], 1),
    ],
    sandboxExtra: {},
  },
  {
    id: 'medium-debounce-boundary',
    difficulty: 'medium',
    spec: `Implement createModule() with debounce(fn, ms): returns wrapped fn. Calling wrapped schedules fn after ms of inactivity. Has .cancel() and .flush() methods. flush() immediately invokes if pending.`,
    oracleCode: `function createModule() {
  return { debounce(fn, ms) {
    let timer = null, lastArgs = null;
    function wrapped(...args) {
      lastArgs = args;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { fn(...lastArgs); timer = null; lastArgs = null; }, ms);
    }
    wrapped.cancel = () => { if (timer) clearTimeout(timer); timer = null; lastArgs = null; };
    wrapped.flush = () => {
      if (timer && lastArgs) { clearTimeout(timer); timer = null; const r = fn(...lastArgs); lastArgs = null; return r; }
      return undefined;
    };
    return wrapped;
  }};
}`,
    steps: [
      s => { const f = s.debounce((x) => x * 2, 100); f(5); return f.flush(); },
      s => { let called = 0; const f = s.debounce(() => called++, 100); f(); f.cancel(); f.flush(); return called; },
      s => { const f = s.debounce((x) => x, 100); return typeof f.cancel === 'function' && typeof f.flush === 'function'; },
    ],
    sandboxExtra: { setTimeout, clearTimeout },
  },
  {
    id: 'medium-lru-cache',
    difficulty: 'medium',
    spec: `Implement createModule(capacity) with get(key) and set(key, value). LRU eviction: when capacity exceeded, evict least recently used. Both get and set update recency.`,
    oracleCode: `function createModule(capacity) {
  const cache = new Map();
  return {
    get(key) {
      if (!cache.has(key)) return undefined;
      const v = cache.get(key);
      cache.delete(key); cache.set(key, v);
      return v;
    },
    set(key, value) {
      if (cache.has(key)) cache.delete(key);
      cache.set(key, value);
      while (cache.size > capacity) cache.delete(cache.keys().next().value);
    },
    has: (key) => cache.has(key),
  };
}`,
    steps: [
      s => { s.set('a', 1); s.set('b', 2); return s.get('a'); },
      s => { s.get('a'); s.set('c', 3); return [s.has('a'), s.has('b'), s.has('c')]; },
      s => { s.set('d', 4); return [s.has('a'), s.has('c'), s.has('d')]; },
    ],
    sandboxExtra: {},
    createArgs: [2],
  },

  // HARD: interacting rules that are easy to get partially wrong
  {
    id: 'hard-lease-renewal',
    difficulty: 'hard',
    spec: `Implement createModule() with acquire(key,now,ttl), renew(key,now,ttl), isHeld(key,now), release(key). Renew extends from NOW (not from creation). isHeld checks now < expiresAt. Renew on expired lease returns false.`,
    oracleCode: `function createModule() {
  const leases = new Map();
  return {
    acquire(key, now, ttl) {
      const e = leases.get(key);
      if (e && now < e.expiresAt) return false;
      leases.set(key, { expiresAt: now + ttl });
      return true;
    },
    renew(key, now, ttl) {
      const e = leases.get(key);
      if (!e || now >= e.expiresAt) return false;
      leases.set(key, { expiresAt: now + ttl });
      return true;
    },
    isHeld: (key, now) => { const e = leases.get(key); return !!e && now < e.expiresAt; },
    release: (key) => leases.delete(key),
  };
}`,
    steps: [
      s => s.acquire('a', 0, 1000),
      s => s.renew('a', 500, 1000),
      s => s.isHeld('a', 1200),
      s => s.isHeld('a', 1600),
      s => s.renew('a', 1600, 1000),
    ],
    sandboxExtra: {},
  },
  {
    id: 'hard-event-cancel-priority',
    difficulty: 'hard',
    spec: `Implement createModule() with on(event, handler, priority) and emit(event, data). Higher priority first. cancel() blocks LOWER priority only — same-priority handlers still run. cancel() is per-emit.`,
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
      let cancelled = false, cancelPriority = null;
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
      s => { s.on('e', (d,c) => { c(); return 'a'; }, 5); s.on('e', (d) => 'b', 5); s.on('e', (d) => 'c', 1); return s.emit('e', {}); },
      s => { s.on('e2', (d) => 'x', 10); s.on('e2', (d) => 'y', 5); return s.emit('e2', {}); },
      s => s.emit('e', {}),
    ],
    sandboxExtra: {},
  },
];

for (const svc of SERVICES) {
  svc.grade = async (candidateCode) => {
    let factory;
    try { factory = loadModuleFactory(candidateCode, svc.sandboxExtra); }
    catch (e) { return { ok: false, kind: 'load-error', detail: String(e) }; }
    let mod;
    const args = svc.createArgs || [];
    try { mod = factory(...args); }
    catch (e) { return { ok: false, kind: 'init-throw', detail: String(e) }; }
    const oracleFactory = loadModuleFactory(svc.oracleCode, svc.sandboxExtra);
    const oracleMod = oracleFactory(...args);
    for (let i = 0; i < svc.steps.length; i++) {
      const res = await compareStep(() => svc.steps[i](oracleMod), () => svc.steps[i](mod));
      if (!res.ok) return { ok: false, step: i, ...res };
    }
    return { ok: true };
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

export const POLICIES = {
  'immediate-escalate': {
    selectModel: (attempt, history) => {
      const failures = history.filter(h => !h.pass).length;
      return MODELS[Math.min(failures, MODELS.length - 1)];
    },
  },
  'hysteresis': {
    selectModel: (attempt, history) => {
      if (history.length === 0) return MODELS[0];
      const last = history[history.length - 1];
      const currentTier = MODELS.indexOf(last.model);
      if (last.pass) return MODELS[Math.max(0, currentTier - 1)];
      let consecutiveFailures = 0;
      for (let i = history.length - 1; i >= 0; i--) {
        if (!history[i].pass && history[i].model === last.model) consecutiveFailures++;
        else break;
      }
      if (consecutiveFailures >= 2) return MODELS[Math.min(currentTier + 1, MODELS.length - 1)];
      return last.model;
    },
  },
};

export const ARM_GUIDANCE = {
  'immediate-escalate': '',
  'hysteresis': '',
};
