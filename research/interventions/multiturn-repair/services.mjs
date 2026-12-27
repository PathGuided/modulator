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
  return JSON.parse(readFileSync(new URL(`./trials/raw-check-feedback/${name}.json`, import.meta.url), 'utf8'));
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
  // A broken oracle must stop the check, never count as a candidate pass.
  const expected = await oracleFn();
  let actual;
  try {
    actual = await candidateFn();
  } catch (error) {
    return { ok: false, kind: 'throw-mismatch', expected, actual: { threw: String(error) } };
  }
  if (deepEqual(actual, expected)) return { ok: true };
  return { ok: false, kind: 'value-mismatch', expected, actual };
}

// ---------------------------------------------------------------------------
// Tasks with named checks. Each check maps to a specific test step.
// The grader reports which checks failed, enabling targeted feedback.
// ---------------------------------------------------------------------------

export const SERVICES = [
  {
    id: 'token-bucket-limiter',
    spec: `Implement createModule() returning a rate limiter with:
- allow(key, now): returns true if allowed, false if rate-limited.
- Capacity: 5 tokens. Refill: 1 token per 100ms.
- A request is allowed when tokens >= 1. Each allowed request consumes 1 token.`,
    checks: [
      { id: 'CHK-capacity', desc: 'Fresh bucket has 5 tokens', step: 0 },
      { id: 'CHK-consume', desc: 'Each request consumes 1 token', step: 1 },
      { id: 'CHK-empty-reject', desc: 'Empty bucket rejects requests', step: 2 },
      { id: 'CHK-refill', desc: 'Tokens refill based on elapsed time', step: 3 },
      { id: 'CHK-refill-cap', desc: 'Refill caps at capacity', step: 4 },
    ],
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
      s => s.allow('a', 0),
      s => s.allow('a', 100),
      s => {
        s.allow('b', 0);
        return Array.from({ length: 6 }, () => s.allow('b', 10000));
      },
    ],
    sandboxExtra: {},
  },

  {
    id: 'sliding-window-counter',
    // Each scenario starts its own clock.
    independentSteps: true,
    spec: `Implement createModule() returning a sliding window counter with:
- hit(now): records a hit at time 'now' (ms), returns count in window (now-1000, now].
- Hits at exactly now-1000 are EXPIRED (exclusive left boundary).`,
    checks: [
      { id: 'CHK-basic-count', desc: 'Counts hits in window', step: 0 },
      { id: 'CHK-boundary-exclusive', desc: 'Hit at now-1000 is expired', step: 1 },
      { id: 'CHK-boundary-inclusive', desc: 'Hit at now is counted', step: 2 },
      { id: 'CHK-pruning', desc: 'Old hits are pruned', step: 3 },
      { id: 'CHK-multi-window', desc: 'Correct count across multiple windows', step: 4 },
    ],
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
      s => { s.hit(0); return s.hit(1000); },
      s => { s.hit(500); return s.hit(500); },
      s => { s.hit(0); s.hit(500); return s.hit(2000); },
      s => { const r = []; r.push(s.hit(0)); r.push(s.hit(500)); r.push(s.hit(1000)); r.push(s.hit(1500)); r.push(s.hit(2000)); return r; },
    ],
    sandboxExtra: {},
  },

  {
    id: 'lease-manager',
    spec: `Implement createModule() returning a lease manager with:
- acquire(key, now, ttlMs): grants lease expiring at now+ttlMs. Returns false if unexpired lease exists.
- renew(key, now, ttlMs): extends unexpired lease to now+ttlMs. Returns false if none or expired.
- isHeld(key, now): returns true if now < expiresAt.
- release(key): removes lease.`,
    checks: [
      { id: 'CHK-acquire', desc: 'Acquire grants lease', step: 0 },
      { id: 'CHK-isHeld-valid', desc: 'isHeld true within TTL', step: 1 },
      { id: 'CHK-renew-extends', desc: 'Renew extends from now', step: 2 },
      { id: 'CHK-renew-expired', desc: 'Renew fails on expired lease', step: 3 },
      { id: 'CHK-release', desc: 'Release removes lease', step: 4 },
    ],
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
      s => { s.acquire('a', 0, 1000); s.renew('a', 500, 1000); return s.isHeld('a', 1200); },
      s => { s.acquire('b', 0, 500); return s.renew('b', 1000, 1000); },
      s => { s.acquire('c', 0, 1000); s.release('c'); return s.isHeld('c', 500); },
    ],
    sandboxExtra: {},
  },

  {
    id: 'event-dispatcher',
    spec: `Implement createModule() returning an event dispatcher with:
- on(event, handler, priority): registers handler. Higher priority runs first. Break ties in registration order.
- emit(event, data): calls each handler(data, cancel) in priority order and returns the results array.
- cancel() prevents LOWER-priority handlers for this emit only. Same-priority handlers NOT affected.`,
    checks: [
      { id: 'CHK-priority-order', desc: 'Handlers run in priority order', step: 0 },
      { id: 'CHK-cancel-lower', desc: 'cancel() blocks lower priority', step: 1 },
      { id: 'CHK-cancel-same-priority', desc: 'cancel() does NOT block same priority', step: 2 },
      { id: 'CHK-cancel-scope', desc: 'cancel() only affects current emit', step: 3 },
      { id: 'CHK-equal-priority', desc: 'Equal priority: registration order', step: 4 },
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
        results.push(handler(data, cancel));
        if (cancelled && cancelPriority === null) cancelPriority = priority;
      }
      return results;
    },
  };
}`,
    steps: [
      s => { s.on('e', (d) => 'low', 1); s.on('e', (d) => 'high', 10); s.on('e', (d) => 'mid', 5); return s.emit('e', {}); },
      s => { s.on('e2', (d, c) => { c(); return 'first'; }, 10); s.on('e2', (d) => 'second', 5); s.on('e2', (d) => 'third', 1); return s.emit('e2', {}); },
      s => { s.on('e3', (d, c) => { c(); return 'a'; }, 5); s.on('e3', (d) => 'b', 5); s.on('e3', (d) => 'c', 5); s.on('e3', (d) => 'lower', 1); return s.emit('e3', {}); },
      s => {
        s.on('scope', (data, cancel) => { if (data.stop) cancel(); return 'first'; }, 10);
        s.on('scope', () => 'second', 1);
        s.emit('scope', { stop: true });
        return s.emit('scope', { stop: false });
      },
      s => { s.on('e4', (d) => 'x', 5); s.on('e4', (d) => 'y', 5); return s.emit('e4', {}); },
    ],
    sandboxExtra: {},
  },
];

// Grade: run all steps, return which checks failed
for (const svc of SERVICES) {
  svc.gradeWithChecks = async (candidateCode) => {
    const ungraded = (kind, error) => ({
      ok: false, kind, failedChecks: [], checkResults: [], detail: String(error),
    });
    let factory;
    try {
      factory = loadModuleFactory(candidateCode, svc.sandboxExtra);
    } catch (e) {
      return ungraded('load-error', e);
    }
    let mod, oracleMod;

    // Run oracle to get expected values
    const oracleFactory = loadModuleFactory(svc.oracleCode, svc.sandboxExtra);

    const failedChecks = [];
    const checkResults = [];
    for (let i = 0; i < svc.steps.length; i++) {
      if (i === 0 || svc.independentSteps) {
        try { mod = factory(); } catch (error) { return ungraded('init-throw', error); }
        oracleMod = oracleFactory();
      }
      const res = await compareStep(() => svc.steps[i](oracleMod), () => svc.steps[i](mod));
      const check = svc.checks.find(c => c.step === i);
      if (!res.ok) {
        if (check) failedChecks.push(check.id);
        checkResults.push({ step: i, checkId: check?.id, ok: false, kind: res.kind, expected: res.expected, actual: res.actual });
      } else {
        checkResults.push({ step: i, checkId: check?.id, ok: true });
      }
    }

    return {
      ok: failedChecks.length === 0,
      failedChecks,
      checkResults,
      kind: failedChecks.length > 0 ? 'value-mismatch' : null,
    };
  };

  // Simple grade for pass/fail
  svc.grade = async (candidateCode) => {
    const r = await svc.gradeWithChecks(candidateCode);
    return { ok: r.ok, kind: r.kind, failedChecks: r.failedChecks };
  };
}

export const SERVICE_BY_ID = new Map(SERVICES.map(s => [s.id, s]));

export function buildTurn1Prompt(svc) {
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

export function buildTurn2Prompt(svc, turn1Code, gradeResult, arm) {
  const base = [
    'Your previous implementation failed some acceptance checks. Here is your code and the grader feedback. Produce a corrected version.',
    '',
    '## Specification',
    svc.spec,
    '',
    '## Your Previous Code',
    '```js',
    turn1Code,
    '```',
    '',
  ];

  base.push('## Grader Feedback');
  if (arm === 'no-feedback') {
    base.push('Some checks failed. Review the specification carefully and fix the issues.');
  } else if (['load-error', 'init-throw'].includes(gradeResult.kind)) {
    base.push(`No check results available (${gradeResult.kind}).`);
  } else if (arm === 'raw-check-ids') {
    base.push(`Failed checks: ${gradeResult.failedChecks.join(', ')}`);
    for (const cr of gradeResult.checkResults.filter(r => !r.ok)) {
      base.push(`  - ${cr.checkId}: ${svc.checks.find(c => c.id === cr.checkId)?.desc || 'failed'}`);
    }
  } else if (arm === 'check-with-values') {
    for (const cr of gradeResult.checkResults.filter(r => !r.ok)) {
      base.push(`  - ${cr.checkId}: expected ${JSON.stringify(cr.expected)}, got ${JSON.stringify(cr.actual)}`);
    }
  }

  base.push('');
  base.push('## Output');
  base.push('Produce a complete corrected createModule() implementation. Output a single fenced ```js code block. No explanation.');
  return base.join('\n');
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
  'raw-check-ids': '',
  'check-with-values': '',
};
