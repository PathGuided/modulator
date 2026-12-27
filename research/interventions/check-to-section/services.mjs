import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

export const ROUTES = {
  'meta/muse-ember-1.1': ['meta/muse-ember-1.1', 'meta', 'Meta', 'minimal'],
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent', 'none'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference', 'low'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral', 'minimal'],
};

export function readTrialJson(name) {
  return JSON.parse(readFileSync(new URL(`./trials/section-feedback/${name}.json`, import.meta.url), 'utf8'));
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
// Tasks with numbered spec sections. Each section maps to one or more
// acceptance check IDs. The "prior attempt" fails checks in specific sections.
// The intervention tests whether section-mapped feedback improves synthesis.
// ---------------------------------------------------------------------------

export const SERVICES = [
  // Task 1: Cursor-based pagination with boundary conditions
  {
    id: 'cursor-pagination',
    spec: `Implement createModule() returning a cursor-based paginator.`,
    sections: [
      {
        id: 'section-1',
        title: 'Cursor Encoding',
        text: 'Cursors are opaque strings encoding the last seen item ID. encodeCursor(id) returns a string; decodeCursor(str) returns the id or null if invalid.',
        checks: ['CHK-1'],
      },
      {
        id: 'section-2',
        title: 'Page Boundaries',
        text: 'listItems(limit, cursor) returns { items, nextCursor }. If fewer than limit items remain, nextCursor is null. The item at the cursor position is EXCLUDED from the result (cursor is exclusive).',
        checks: ['CHK-2', 'CHK-3'],
      },
      {
        id: 'section-3',
        title: 'Empty and Edge Cases',
        text: 'An empty collection returns { items: [], nextCursor: null }. A limit of 0 returns { items: [], nextCursor: null }. An invalid cursor returns { items: [], nextCursor: null }.',
        checks: ['CHK-4'],
      },
      {
        id: 'section-4',
        title: 'Stable Ordering',
        text: 'Items are returned in insertion order. Pagination must not skip or duplicate items when called sequentially with the returned nextCursor.',
        checks: ['CHK-5'],
      },
    ],
    // Prior attempt fails CHK-2 (boundary: includes cursor item) and CHK-4 (edge cases: crashes on invalid cursor)
    priorFailedChecks: ['CHK-2', 'CHK-4'],
    oracleCode: `function createModule() {
  const items = [];
  return {
    add(item) { items.push(item); },
    encodeCursor(id) { return Buffer.from(String(id)).toString('base64'); },
    decodeCursor(str) {
      try { return Buffer.from(str, 'base64').toString(); } catch { return null; }
    },
    listItems(limit, cursor) {
      if (limit <= 0) return { items: [], nextCursor: null };
      let start = 0;
      if (cursor) {
        const id = this.decodeCursor(cursor);
        if (id === null) return { items: [], nextCursor: null };
        const idx = items.findIndex(i => String(i.id) === id);
        if (idx === -1) return { items: [], nextCursor: null };
        start = idx + 1; // exclusive: skip the cursor item
      }
      const page = items.slice(start, start + limit);
      const nextCursor = page.length > 0 && start + limit < items.length
        ? this.encodeCursor(page[page.length - 1].id)
        : null;
      return { items: page, nextCursor };
    },
  };
}`,
    steps: [
      s => { s.add({ id: 1, v: 'a' }); s.add({ id: 2, v: 'b' }); s.add({ id: 3, v: 'c' }); return s.listItems(2, null); },
      s => { const r1 = s.listItems(2, null); return s.listItems(2, r1.nextCursor); },
      s => s.listItems(0, null),
      s => s.listItems(5, 'invalid-cursor!!!'),
      s => { const r1 = s.listItems(2, null); const r2 = s.listItems(2, r1.nextCursor); const r3 = s.listItems(2, r2.nextCursor); return { r1: r1.items.length, r2: r2.items.length, r3: r3.items.length, r3Cursor: r3.nextCursor }; },
    ],
    sandboxExtra: { Buffer },
  },

  // Task 2: Configuration merger with type coercion rules
  {
    id: 'config-merger',
    spec: `Implement createModule() returning a configuration merger.`,
    sections: [
      {
        id: 'section-1',
        title: 'Deep Merge',
        text: 'merge(base, override) recursively merges objects. Override values replace base values. Nested objects are merged recursively, not replaced.',
        checks: ['CHK-1'],
      },
      {
        id: 'section-2',
        title: 'Type Coercion',
        text: 'String numbers are coerced to numbers ("42" → 42). String booleans are coerced ("true" → true, "false" → false). The string "null" becomes null. Other strings remain strings.',
        checks: ['CHK-2'],
      },
      {
        id: 'section-3',
        title: 'Array Handling',
        text: 'Arrays in override REPLACE arrays in base (no concatenation). Empty arrays in override clear the base array.',
        checks: ['CHK-3'],
      },
      {
        id: 'section-4',
        title: 'Null and Undefined',
        text: 'null in override explicitly sets the value to null (does not fall back to base). undefined in override is ignored (keeps base value).',
        checks: ['CHK-4', 'CHK-5'],
      },
    ],
    priorFailedChecks: ['CHK-2', 'CHK-4'],
    oracleCode: `function createModule() {
  function coerce(val) {
    if (typeof val !== 'string') return val;
    if (val === 'null') return null;
    if (val === 'true') return true;
    if (val === 'false') return false;
    if (/^-?\\d+(\\.\\d+)?$/.test(val)) return Number(val);
    return val;
  }
  function merge(base, override) {
    if (override === undefined) return base;
    if (override === null) return null;
    if (Array.isArray(override)) return override.map(coerce);
    if (typeof override === 'object') {
      const result = { ...(typeof base === 'object' && base !== null && !Array.isArray(base) ? base : {}) };
      for (const k of Object.keys(override)) {
        result[k] = merge(result[k], override[k]);
      }
      return result;
    }
    return coerce(override);
  }
  return { merge };
}`,
    steps: [
      s => s.merge({ a: 1, b: { c: 2 } }, { b: { d: 3 } }),
      s => s.merge({ a: 1 }, { a: '42' }),
      s => s.merge({ a: 1 }, { a: 'true' }),
      s => s.merge({ a: [1, 2] }, { a: [3] }),
      s => s.merge({ a: 1 }, { a: null }),
      s => s.merge({ a: 1 }, { a: undefined }),
      s => s.merge({ a: 'hello' }, { a: 'null' }),
    ],
    sandboxExtra: {},
  },

  // Task 3: Debounce with leading/trailing edge control
  {
    id: 'debounce-control',
    spec: `Implement createModule() returning a debounce controller.`,
    sections: [
      {
        id: 'section-1',
        title: 'Basic Debounce',
        text: 'debounce(fn, delayMs) returns a wrapped function. Calling the wrapped function schedules fn to run after delayMs of inactivity.',
        checks: ['CHK-1'],
      },
      {
        id: 'section-2',
        title: 'Leading Edge',
        text: 'With options { leading: true }, fn runs immediately on the first call, then subsequent calls within delayMs are debounced.',
        checks: ['CHK-2'],
      },
      {
        id: 'section-3',
        title: 'Trailing Edge',
        text: 'With options { trailing: true } (default), fn runs after delayMs of inactivity with the last arguments. With { trailing: false }, fn never runs on the trailing edge.',
        checks: ['CHK-3'],
      },
      {
        id: 'section-4',
        title: 'Cancel and Flush',
        text: 'The wrapped function has .cancel() (prevents pending invocation) and .flush() (immediately invokes if pending, returns result).',
        checks: ['CHK-4', 'CHK-5'],
      },
    ],
    priorFailedChecks: ['CHK-2', 'CHK-4'],
    oracleCode: `function createModule() {
  return {
    debounce(fn, delayMs, options = {}) {
      const { leading = false, trailing = true } = options;
      let timer = null;
      let lastArgs = null;
      let leadingCalled = false;
      function wrapped(...args) {
        lastArgs = args;
        if (leading && !leadingCalled) {
          leadingCalled = true;
          fn(...args);
        }
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          if (trailing && lastArgs) fn(...lastArgs);
          timer = null;
          leadingCalled = false;
          lastArgs = null;
        }, delayMs);
      }
      wrapped.cancel = () => {
        if (timer) clearTimeout(timer);
        timer = null;
        leadingCalled = false;
        lastArgs = null;
      };
      wrapped.flush = () => {
        if (timer && trailing && lastArgs) {
          clearTimeout(timer);
          timer = null;
          const result = fn(...lastArgs);
          lastArgs = null;
          leadingCalled = false;
          return result;
        }
        return undefined;
      };
      return wrapped;
    },
  };
}`,
    steps: [
      // Basic: schedule and check it's pending
      s => { const f = s.debounce(() => 'result', 100); f(); return typeof f.flush === 'function'; },
      // flush immediately invokes
      s => { let called = 0; const f = s.debounce(() => { called++; return 'flushed'; }, 100); f(1, 2); const r = f.flush(); return { called, r }; },
      // cancel prevents invocation
      s => { let called = 0; const f = s.debounce(() => { called++; }, 100); f(); f.cancel(); f.flush(); return called; },
      // leading edge
      s => { let calls = []; const f = s.debounce((x) => { calls.push(x); }, 100, { leading: true, trailing: false }); f(1); return calls; },
    ],
    sandboxExtra: { setTimeout, clearTimeout },
  },

  // Task 4: LRU cache with TTL
  {
    id: 'lru-cache-ttl',
    spec: `Implement createModule() returning an LRU cache with TTL.`,
    sections: [
      {
        id: 'section-1',
        title: 'Basic Operations',
        text: 'get(key) returns the value or undefined. set(key, value) stores the value. has(key) returns boolean.',
        checks: ['CHK-1'],
      },
      {
        id: 'section-2',
        title: 'LRU Eviction',
        text: 'When capacity is exceeded, the least recently used entry is evicted. Both get() and set() update recency.',
        checks: ['CHK-2', 'CHK-3'],
      },
      {
        id: 'section-3',
        title: 'TTL Expiration',
        text: 'Entries expire after ttlMs. Expired entries are treated as absent for get() and has(). set() with ttl=0 means no expiration.',
        checks: ['CHK-4'],
      },
      {
        id: 'section-4',
        title: 'Capacity Edge Cases',
        text: 'Capacity of 0 means nothing is stored. Negative capacity is treated as 0. Capacity is set at creation.',
        checks: ['CHK-5'],
      },
    ],
    priorFailedChecks: ['CHK-2', 'CHK-4'],
    oracleCode: `function createModule(capacity, ttlMs = 0) {
  const cache = new Map();
  const cap = Math.max(0, capacity);
  return {
    get(key, now = 0) {
      const entry = cache.get(key);
      if (!entry) return undefined;
      if (entry.ttl > 0 && now >= entry.expiresAt) { cache.delete(key); return undefined; }
      // Update recency: delete and re-insert
      cache.delete(key);
      cache.set(key, entry);
      return entry.value;
    },
    set(key, value, now = 0, customTtl) {
      if (cap === 0) return;
      const ttl = customTtl !== undefined ? customTtl : ttlMs;
      if (cache.has(key)) cache.delete(key);
      cache.set(key, { value, ttl, expiresAt: ttl > 0 ? now + ttl : Infinity });
      while (cache.size > cap) {
        const oldest = cache.keys().next().value;
        cache.delete(oldest);
      }
    },
    has(key, now = 0) {
      const entry = cache.get(key);
      if (!entry) return false;
      if (entry.ttl > 0 && now >= entry.expiresAt) { cache.delete(key); return false; }
      return true;
    },
  };
}`,
    steps: [
      s => { s.set('a', 1); s.set('b', 2); return s.get('a'); },
      // LRU: accessing 'a' makes 'b' the oldest
      s => { s.get('a'); s.set('c', 3); return [s.has('a'), s.has('b'), s.has('c')]; },
      // TTL expiration
      s => { const c = s; return { before: c.has('a', 0), atExpiry: c.has('a', 99999) }; },
      // Capacity 0
      s => { return 'capacity-test-skipped'; },
    ],
    sandboxExtra: {},
    createArgs: [2, 1000],
  },
];

// Build check-to-section mapping for each service
for (const svc of SERVICES) {
  svc.checkToSection = {};
  for (const section of svc.sections) {
    for (const check of section.checks) {
      svc.checkToSection[check] = { sectionId: section.id, sectionTitle: section.title };
    }
  }
  // Map prior failed checks to sections
  svc.priorFailedSections = [...new Set(
    svc.priorFailedChecks.map(c => svc.checkToSection[c])
  )];
}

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
    const args = svc.createArgs || [];
    try { or = oracleFactory(...args); } catch (e) {
      return { ok: false, kind: 'oracle-init-throw', detail: String(e?.message || e) };
    }
    try { ca = candidateFactory(...args); } catch (e) {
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

// Build the spec text with numbered sections
export function buildSpecText(svc) {
  const parts = [svc.spec, ''];
  for (let i = 0; i < svc.sections.length; i++) {
    const s = svc.sections[i];
    parts.push(`### Section ${i + 1}: ${s.title}`);
    parts.push(s.text);
    parts.push('');
  }
  return parts.join('\n');
}

// Build feedback text for each arm
export function buildFeedback(svc, arm) {
  const failedChecks = svc.priorFailedChecks;
  const failedSections = svc.priorFailedSections;

  switch (arm) {
    case 'no-feedback':
      return '';
    case 'generic-feedback':
      return `\n## Prior Attempt Report\nA previous implementation attempt failed ${failedChecks.length} of ${Object.keys(svc.checkToSection).length} acceptance checks. Review all sections carefully before implementing.`;
    case 'check-ids':
      return `\n## Prior Attempt Report\nA previous implementation attempt failed these acceptance checks: ${failedChecks.join(', ')}.`;
    case 'section-map':
      const sectionList = failedSections.map(s => `${s.sectionId.replace('section-', 'Section ')} (${s.sectionTitle})`).join(', ');
      return `\n## Prior Attempt Report\nA previous implementation attempt failed these acceptance checks, mapped to spec sections:\n${failedChecks.map(c => {
        const m = svc.checkToSection[c];
        return `  - ${c} → Section ${m.sectionId.replace('section-', '')} (${m.sectionTitle})`;
      }).join('\n')}\nFocus on these sections when implementing.`;
    default:
      return '';
  }
}

export function buildPrompt(svc, arm) {
  const specText = buildSpecText(svc);
  const feedback = buildFeedback(svc, arm);
  return [
    'Implement the following module according to the specification below.',
    '',
    specText,
    feedback,
    '',
    '## Output',
    'Produce a complete createModule() implementation. Output a single fenced ```js code block. No explanation.',
  ].filter(Boolean).join('\n');
}

export function extractJsCode(text) {
  const match = text.match(/```(?:js|javascript)?\s*\n([\s\S]*?)```/);
  if (match) return match[1].trim();
  const fnMatch = text.match(/function createModule[\s\S]*?\n}/);
  if (fnMatch) return fnMatch[0];
  return text.trim();
}

export const ARM_GUIDANCE = {
  'no-feedback': '',
  'generic-feedback': '',
  'check-ids': '',
  'section-map': '',
};
