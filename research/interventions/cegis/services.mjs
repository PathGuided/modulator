import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

export const ROUTES = {
  'meta/muse-ember-1.1': ['meta/muse-ember-1.1', 'meta', 'Meta', 'minimal'],
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent', 'none'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference', 'low'],
};

export function readTrialJson(name) {
  return JSON.parse(readFileSync(new URL(`./trials/cegis-loop/${name}.json`, import.meta.url), 'utf8'));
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

// Delta-debugging for array inputs
export function ddminArray(testFn, input) {
  if (!testFn(input)) return null;
  let current = [...input];
  let n = 2;
  while (current.length >= 2) {
    const chunkSize = Math.ceil(current.length / n);
    let reduced = false;
    for (let start = 0; start < current.length; start += chunkSize) {
      const candidate = [...current.slice(0, start), ...current.slice(start + chunkSize)];
      if (candidate.length > 0 && testFn(candidate)) {
        current = candidate; n = Math.max(2, n - 1); reduced = true; break;
      }
    }
    if (!reduced) {
      if (n >= current.length) break;
      n = Math.min(current.length, n * 2);
    }
  }
  return current;
}

// ---------------------------------------------------------------------------
// Tasks from #472 that naturally fail on Turn 1, with counterexample generation.
// Each test case has: input args, expected output, and a minimizable input.
// ---------------------------------------------------------------------------

export const SERVICES = [
  {
    id: 'sliding-window-counter',
    spec: `Implement createModule() returning a sliding window counter with:
- hit(now): records a hit at time 'now' (ms), returns count in window (now-1000, now].
- Hits at exactly now-1000 are EXPIRED (exclusive left boundary).`,
    functionName: 'hit',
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
    // Stateful: sequence of hit() calls, check count after each
    testSequence: [0, 500, 1000, 1000, 1500, 2000, 2500, 3000],
    inputType: 'stateful-sequence',
    sandboxExtra: {},
  },

  {
    id: 'event-dispatcher',
    spec: `Implement createModule() returning an event dispatcher with:
- on(event, handler, priority): registers handler. Higher priority runs first.
- emit(event, data): calls handlers in priority order, returns results array.
- cancel() prevents LOWER-priority handlers. Same-priority handlers NOT affected.`,
    functionName: 'emit',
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
    // Test scenarios: each is a setup + emit, with expected result
    testScenarios: [
      {
        name: 'priority-order',
        setup: (m) => { m.on('e', () => 'low', 1); m.on('e', () => 'high', 10); m.on('e', () => 'mid', 5); },
        emit: (m) => m.emit('e', {}),
      },
      {
        name: 'cancel-lower',
        setup: (m) => { m.on('e', (d, c) => { c(); return 'first'; }, 10); m.on('e', () => 'second', 5); m.on('e', () => 'third', 1); },
        emit: (m) => m.emit('e', {}),
      },
      {
        name: 'cancel-same-priority',
        setup: (m) => { m.on('e', (d, c) => { c(); return 'a'; }, 5); m.on('e', () => 'b', 5); m.on('e', () => 'c', 5); m.on('e', () => 'lower', 1); },
        emit: (m) => m.emit('e', {}),
      },
      {
        name: 'equal-priority-order',
        setup: (m) => { m.on('e', () => 'x', 5); m.on('e', () => 'y', 5); m.on('e', () => 'z', 5); },
        emit: (m) => m.emit('e', {}),
      },
    ],
    inputType: 'stateful-scenario',
    sandboxExtra: {},
  },

  {
    id: 'lease-manager',
    spec: `Implement createModule() with acquire(key,now,ttl), renew(key,now,ttl), isHeld(key,now), release(key). Renew extends from NOW. isHeld checks now < expiresAt.`,
    functionName: 'lease',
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
    testScenarios: [
      {
        name: 'renew-extends-from-now',
        ops: [['acquire', 'a', 0, 1000], ['renew', 'a', 500, 1000], ['isHeld', 'a', 1200]],
      },
      {
        name: 'renew-expired-fails',
        ops: [['acquire', 'b', 0, 500], ['renew', 'b', 1000, 1000]],
      },
      {
        name: 'isHeld-at-boundary',
        ops: [['acquire', 'c', 0, 1000], ['isHeld', 'c', 1000]],
      },
      {
        name: 'release-then-acquire',
        ops: [['acquire', 'd', 0, 1000], ['release', 'd'], ['acquire', 'd', 500, 1000]],
      },
    ],
    inputType: 'stateful-scenario',
    sandboxExtra: {},
  },

  {
    id: 'token-bucket',
    spec: `Implement createModule() with allow(key, now). Capacity: 5 tokens. Refill: 1 token per 100ms. Allowed when tokens >= 1.`,
    functionName: 'allow',
    oracleCode: `function createModule() {
  const buckets = new Map();
  const CAP = 5, RATE = 1 / 100;
  return {
    allow(key, now) {
      let b = buckets.get(key);
      if (!b) { b = { tokens: CAP, last: now }; buckets.set(key, b); }
      const elapsed = now - b.last;
      if (elapsed > 0) { b.tokens = Math.min(CAP, b.tokens + elapsed * RATE); b.last = now; }
      if (b.tokens >= 1) { b.tokens -= 1; return true; }
      return false;
    },
  };
}`,
    testSequence: [0, 0, 0, 0, 0, 0, 100, 100, 250, 500],
    inputType: 'stateful-sequence',
    sandboxExtra: {},
  },
];

// Find counterexamples by comparing candidate vs oracle on all test cases
for (const svc of SERVICES) {
  svc.findCounterexamples = async (candidateCode) => {
    let factory, oracleFactory;
    try {
      factory = loadModuleFactory(candidateCode, svc.sandboxExtra);
      oracleFactory = loadModuleFactory(svc.oracleCode, svc.sandboxExtra);
    } catch (e) {
      return { ok: false, kind: 'load-error', counterexamples: [], detail: String(e) };
    }

    const counterexamples = [];

    if (svc.inputType === 'stateful-sequence') {
      // Run sequence on both, compare after each step
      const candMod = factory();
      const oracMod = oracleFactory();
      for (let i = 0; i < svc.testSequence.length; i++) {
        const now = svc.testSequence[i];
        let candResult, oracResult;
        try { candResult = candMod[svc.functionName](now); } catch (e) { candResult = { __threw: String(e) }; }
        try { oracResult = oracMod[svc.functionName](now); } catch (e) { oracResult = { __threw: String(e) }; }
        if (!deepEqual(candResult, oracResult)) {
          counterexamples.push({
            step: i,
            input: now,
            history: svc.testSequence.slice(0, i + 1),
            expected: oracResult,
            actual: candResult,
          });
        }
      }
    } else if (svc.inputType === 'stateful-scenario') {
      for (const scenario of svc.testScenarios) {
        const candMod = factory();
        const oracMod = oracleFactory();
        let candResult, oracResult;
        try {
          if (scenario.setup) scenario.setup(candMod);
          if (scenario.setup) scenario.setup(oracMod);
          candResult = scenario.emit ? scenario.emit(candMod) : null;
          oracResult = scenario.emit ? scenario.emit(oracMod) : null;
        } catch (e) {
          candResult = { __threw: String(e) };
        }
        try {
          if (scenario.ops) {
            for (const [method, ...args] of scenario.ops) {
              candResult = candMod[method](...args);
              oracResult = oracMod[method](...args);
            }
          }
        } catch (e) {
          candResult = { __threw: String(e) };
        }
        if (!deepEqual(candResult, oracResult)) {
          counterexamples.push({
            scenario: scenario.name,
            ops: scenario.ops || null,
            expected: oracResult,
            actual: candResult,
          });
        }
      }
    }

    return { ok: counterexamples.length === 0, counterexamples, totalTests: svc.testScenarios?.length || svc.testSequence?.length || 0 };
  };

  svc.grade = async (candidateCode) => {
    const r = await svc.findCounterexamples(candidateCode);
    return { ok: r.ok, kind: r.ok ? null : 'value-mismatch', counterexamples: r.counterexamples };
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

export function buildCEGISPrompt(svc, currentCode, counterexamples, iteration) {
  const parts = [
    `Your implementation failed verification (iteration ${iteration}). Specific counterexamples:`,
    '',
    '## Specification',
    svc.spec,
    '',
    '## Your Current Code',
    '```js',
    currentCode,
    '```',
    '',
    '## Counterexamples',
  ];

  for (const ce of counterexamples) {
    if (ce.scenario) {
      parts.push(`- Scenario "${ce.scenario}": expected ${JSON.stringify(ce.expected)}, got ${JSON.stringify(ce.actual)}`);
    } else if (ce.ops) {
      parts.push(`- Operations ${JSON.stringify(ce.ops)}: expected ${JSON.stringify(ce.expected)}, got ${JSON.stringify(ce.actual)}`);
    } else {
      parts.push(`- At step ${ce.step} (input=${ce.input}, history=${JSON.stringify(ce.history)}): expected ${JSON.stringify(ce.expected)}, got ${JSON.stringify(ce.actual)}`);
    }
  }

  parts.push('');
  parts.push('Fix the implementation so ALL counterexamples produce the expected output.');
  parts.push('Output a complete corrected createModule() in a single fenced ```js code block.');
  return parts.join('\n');
}

export function buildGenericPrompt(svc, currentCode, ceCount, iteration) {
  return [
    `Your implementation failed verification (iteration ${iteration}). ${ceCount} test(s) failed.`,
    '',
    '## Specification',
    svc.spec,
    '',
    '## Your Current Code',
    '```js',
    currentCode,
    '```',
    '',
    'Review the specification carefully and fix the issues.',
    'Output a complete corrected createModule() in a single fenced ```js code block.',
  ].join('\n');
}

export function extractJsCode(text) {
  const match = text.match(/```(?:js|javascript)?\s*\n([\s\S]*?)```/);
  if (match) return match[1].trim();
  const fnMatch = text.match(/function createModule[\s\S]*?\n}/);
  if (fnMatch) return fnMatch[0];
  return text.trim();
}

export const ARM_GUIDANCE = {
  'generic-feedback': '',
  'cegis-counterexample': '',
};
