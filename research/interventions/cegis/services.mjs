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
// Stateful fixtures for offline checks. Only run trusted code here.
// A VM context does not isolate untrusted code from the host.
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
- on(event, handler, priority): registers handler. Higher priority runs first. Ties use registration order.
- emit(event, data): calls handler(data, cancel) in priority order, returns results array.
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
    spec: `Implement createModule() with acquire(key,now,ttl), renew(key,now,ttl), isHeld(key,now), release(key). acquire succeeds only on a free key. renew succeeds only on a held key. Both set expiry to now + ttl on success and return a success boolean. isHeld checks now < expiresAt. release returns whether a stored entry was deleted.`,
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
    spec: `Implement createModule() with allow(key, now). Each key starts full with capacity 5. Refill continuously at 1 token per 100ms. Consume one token and return true when tokens >= 1, otherwise return false.`,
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
    sequenceArgs: now => ['bucket', now],
    testSequence: [0, 0, 0, 0, 0, 0, 100, 100, 250, 500],
    inputType: 'stateful-sequence',
    sandboxExtra: {},
  },
];

function attempt(run) {
  try { return run(); }
  catch (error) { return { __threw: String(error) }; }
}

function runScenario(mod, scenario) {
  if (scenario.ops) return scenario.ops.map(([method, ...args]) => mod[method](...args));
  scenario.setup(mod);
  return scenario.emit(mod);
}

for (const svc of SERVICES) {
  svc.findCounterexamples = async (candidateCode) => {
    const counterexamples = [];
    const oracleFactory = loadModuleFactory(svc.oracleCode, svc.sandboxExtra);
    let factory;
    try {
      factory = loadModuleFactory(candidateCode, svc.sandboxExtra);
    } catch (error) {
      return { ok: false, kind: 'load-error', counterexamples, detail: String(error) };
    }

    if (svc.testSequence) {
      const oracle = oracleFactory();
      let candidate;
      try { candidate = factory(); }
      catch (error) {
        return { ok: false, kind: 'init-error', counterexamples, detail: String(error) };
      }
      const history = [];
      for (const [step, now] of svc.testSequence.entries()) {
        const input = svc.sequenceArgs ? svc.sequenceArgs(now) : [now];
        history.push(input);
        const expected = oracle[svc.functionName](...input);
        const actual = attempt(() => candidate[svc.functionName](...input));
        if (!deepEqual(actual, expected)) {
          counterexamples.push({ step, input, history: history.slice(), expected, actual });
        }
      }
    } else {
      for (const scenario of svc.testScenarios) {
        const expected = runScenario(oracleFactory(), scenario);
        const actual = attempt(() => runScenario(factory(), scenario));
        if (!deepEqual(actual, expected)) {
          counterexamples.push({ scenario: scenario.name, ops: scenario.ops, expected, actual });
        }
      }
    }

    return { ok: counterexamples.length === 0, counterexamples, totalTests: (svc.testScenarios ?? svc.testSequence).length };
  };

  svc.grade = async (candidateCode) => {
    const r = await svc.findCounterexamples(candidateCode);
    return { ...r, kind: r.ok ? null : r.kind ?? 'value-mismatch' };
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
      const ops = ce.ops ? ` operations ${JSON.stringify(ce.ops)}` : '';
      parts.push(`- Scenario "${ce.scenario}"${ops}: expected ${JSON.stringify(ce.expected)}, got ${JSON.stringify(ce.actual)}`);
    } else if (ce.ops) {
      parts.push(`- Operations ${JSON.stringify(ce.ops)}: expected ${JSON.stringify(ce.expected)}, got ${JSON.stringify(ce.actual)}`);
    } else {
      parts.push(`- At step ${ce.step} (input=${JSON.stringify(ce.input)}, history=${JSON.stringify(ce.history)}): expected ${JSON.stringify(ce.expected)}, got ${JSON.stringify(ce.actual)}`);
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
