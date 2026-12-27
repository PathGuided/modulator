import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

export const ROUTES = {
  'meta/muse-ember-1.1': ['meta/muse-ember-1.1', 'meta', 'Meta', 'minimal'],
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent', 'none'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference', 'low'],
};

export function readTrialJson(name) {
  return JSON.parse(readFileSync(new URL(`./trials/unit-decomposition/${name}.json`, import.meta.url), 'utf8'));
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

// ---------------------------------------------------------------------------
// Tasks with decomposable specs. Each has:
// - fullSpec: the complete specification (for monolithic arm)
// - units: array of { name, spec, contract } for compositional arm
// - oracleCode: reference implementation
// - testScenarios: verification tests
// ---------------------------------------------------------------------------

export const SERVICES = [
  {
    id: 'event-dispatcher-compositional',
    fullSpec: `Implement createModule() returning an event dispatcher with:
- on(event, handler, priority): registers handler. Higher priority runs first. Equal priority: registration order.
- emit(event, data): calls handlers in priority order, returns results array.
- A handler can call cancel() to prevent LOWER-priority handlers from running. Same-priority handlers are NOT affected by cancel(). cancel() only affects the current emit() call.`,
    units: [
      {
        name: 'priority-ordering',
        spec: `Implement createModule() returning an event dispatcher with:
- on(event, handler, priority): registers handler. Higher priority runs first. Equal priority: registration order.
- emit(event, data): calls handlers in priority order, returns results array.
Do NOT implement cancellation — just priority ordering.`,
        contract: 'Handlers are called in descending priority order. Equal priority: registration order.',
      },
      {
        name: 'cancellation',
        spec: `Implement createModule() returning an event dispatcher with:
- on(event, handler, priority): registers handler.
- emit(event, data): calls handlers. A handler can call cancel() to stop subsequent handlers.
Do NOT implement priority ordering — just basic cancellation (cancel stops all subsequent handlers).`,
        contract: 'cancel() prevents subsequent handlers from running in the current emit().',
      },
    ],
    compositionContract: 'When combining priority-ordering and cancellation: cancel() must block LOWER-priority handlers only. Same-priority handlers that have not yet run must still execute. cancel() only affects the current emit() call.',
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
    testScenarios: [
      { name: 'priority-order', setup: (m) => { m.on('e', () => 'low', 1); m.on('e', () => 'high', 10); m.on('e', () => 'mid', 5); }, emit: (m) => m.emit('e', {}) },
      { name: 'cancel-lower', setup: (m) => { m.on('e', (d, c) => { c(); return 'first'; }, 10); m.on('e', () => 'second', 5); m.on('e', () => 'third', 1); }, emit: (m) => m.emit('e', {}) },
      { name: 'cancel-same-priority', setup: (m) => { m.on('e', (d, c) => { c(); return 'a'; }, 5); m.on('e', () => 'b', 5); m.on('e', () => 'c', 5); m.on('e', () => 'lower', 1); }, emit: (m) => m.emit('e', {}) },
      { name: 'cancel-per-emit', setup: (m) => { m.on('e', (d, c) => { c(); return 'a'; }, 10); m.on('e', () => 'b', 5); }, emit: (m) => [m.emit('e', {}), m.emit('e', {})] },
    ],
    sandboxExtra: {},
  },

  {
    id: 'lease-manager-compositional',
    fullSpec: `Implement createModule() returning a lease manager with:
- acquire(key, now, ttlMs): grants lease expiring at now+ttlMs. Returns false if unexpired lease exists.
- renew(key, now, ttlMs): extends unexpired lease to now+ttlMs. Returns false if none or expired.
- isHeld(key, now): returns true if now < expiresAt.
- release(key): removes lease.`,
    units: [
      {
        name: 'basic-lease',
        spec: `Implement createModule() returning a lease manager with:
- acquire(key, now, ttlMs): grants lease expiring at now+ttlMs. Returns false if unexpired lease exists.
- isHeld(key, now): returns true if now < expiresAt.
- release(key): removes lease.
Do NOT implement renew — just acquire, isHeld, release.`,
        contract: 'acquire grants a lease, isHeld checks expiration, release removes.',
      },
      {
        name: 'renewal',
        spec: `Implement createModule() returning a lease manager with:
- acquire(key, now, ttlMs): grants lease.
- renew(key, now, ttlMs): extends lease to now+ttlMs. Returns false if no lease or expired.
Do NOT implement isHeld or release — just acquire and renew.`,
        contract: 'renew extends an unexpired lease from the current time.',
      },
    ],
    compositionContract: 'When combining basic-lease and renewal: renew() must check expiration using the SAME expiresAt that isHeld() checks. After renew(), isHeld() must reflect the new expiration. renew() on an expired lease must fail.',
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
    isHeld: (key, now) => { const e = leases.get(key); return !!e && now < e.expiresAt; },
    release: (key) => leases.delete(key),
  };
}`,
    testScenarios: [
      { name: 'acquire-and-check', ops: [['acquire', 'a', 0, 1000], ['isHeld', 'a', 500]] },
      { name: 'renew-extends', ops: [['acquire', 'a', 0, 1000], ['renew', 'a', 500, 1000], ['isHeld', 'a', 1200]] },
      { name: 'renew-expired-fails', ops: [['acquire', 'b', 0, 500], ['renew', 'b', 1000, 1000]] },
      { name: 'release-then-reacquire', ops: [['acquire', 'c', 0, 1000], ['release', 'c'], ['acquire', 'c', 500, 1000]] },
    ],
    sandboxExtra: {},
  },
];

// Grade: run all test scenarios, compare candidate vs oracle
for (const svc of SERVICES) {
  svc.grade = async (candidateCode) => {
    let factory, oracleFactory;
    try {
      factory = loadModuleFactory(candidateCode, svc.sandboxExtra);
      oracleFactory = loadModuleFactory(svc.oracleCode, svc.sandboxExtra);
    } catch (e) {
      return { ok: false, kind: 'load-error', detail: String(e) };
    }

    const failures = [];
    for (const scenario of svc.testScenarios) {
      const candMod = factory();
      const oracMod = oracleFactory();
      let candResult, oracResult;
      try {
        if (scenario.setup) { scenario.setup(candMod); scenario.setup(oracMod); }
        if (scenario.emit) { candResult = scenario.emit(candMod); oracResult = scenario.emit(oracMod); }
        if (scenario.ops) {
          for (const [method, ...args] of scenario.ops) {
            candResult = candMod[method](...args);
            oracResult = oracMod[method](...args);
          }
        }
      } catch (e) {
        candResult = { __threw: String(e) };
        try {
          if (scenario.setup) scenario.setup(oracMod);
          if (scenario.emit) oracResult = scenario.emit(oracMod);
          if (scenario.ops) { for (const [method, ...args] of scenario.ops) oracResult = oracMod[method](...args); }
        } catch (e2) { oracResult = { __threw: String(e2) }; }
      }
      if (!deepEqual(candResult, oracResult)) {
        failures.push({ scenario: scenario.name, expected: oracResult, actual: candResult });
      }
    }

    return { ok: failures.length === 0, kind: failures.length > 0 ? 'value-mismatch' : null, failures };
  };
}

export const SERVICE_BY_ID = new Map(SERVICES.map(s => [s.id, s]));

export function buildMonolithicPrompt(svc) {
  return [
    'Implement the following module according to the specification.',
    '',
    '## Specification',
    svc.fullSpec,
    '',
    '## Output',
    'Produce a complete createModule() implementation. Output a single fenced ```js code block. No explanation.',
  ].join('\n');
}

export function buildUnitPrompt(svc, unit) {
  return [
    `Implement the following module unit: ${unit.name}`,
    '',
    '## Specification',
    unit.spec,
    '',
    '## Contract',
    unit.contract,
    '',
    '## Output',
    'Produce a complete createModule() implementation for THIS UNIT ONLY. Output a single fenced ```js code block. No explanation.',
  ].join('\n');
}

export function buildCompositionPrompt(svc, unitCodes) {
  const parts = [
    'Combine the following module units into a single createModule() implementation.',
    '',
    '## Full Specification',
    svc.fullSpec,
    '',
    '## Composition Contract',
    svc.compositionContract,
    '',
  ];
  for (let i = 0; i < svc.units.length; i++) {
    parts.push(`## Unit ${i + 1}: ${svc.units[i].name}`);
    parts.push('```js');
    parts.push(unitCodes[i]);
    parts.push('```');
    parts.push('');
  }
  parts.push('## Output');
  parts.push('Produce a single combined createModule() that satisfies the full specification and composition contract. Output a single fenced ```js code block.');
  return parts.join('\n');
}

export function extractJsCode(text) {
  const match = text.match(/```(?:js|javascript)?\s*\n([\s\S]*?)```/);
  if (match) return match[1].trim();
  const fnMatch = text.match(/function createModule[\s\S]*?\n}/);
  if (fnMatch) return fnMatch[0];
  return text.trim();
}

export const ARM_GUIDANCE = {
  'monolithic': '',
  'compositional': '',
};
