// IIFE-isolated node:vm grader (with strict 350ms timeout on EVERY execution and input-immutability verification)
// and 3-arm prompt builders for allen-half-open-sweep.
import { isDeepStrictEqual } from 'node:util';
import vm from 'node:vm';

export const EVAL_TIMEOUT_MS = 350;

export const ALLEN_SYSTEM_PROMPT =
  'You are implementing a self-contained JavaScript function in Node.js v24. Keep internal planning concise and output ONLY a single fenced ```js ... ``` code block with no prose outside the fence and no import/require statements.';

export function normalizeJsSubmission(raw) {
  let code = String(raw ?? '');
  code = code.replace(/^\s*export\s+default\s+/gm, '');
  code = code.replace(/^\s*export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm, '');
  code = code.replace(/^\s*export\s*\{[^}]*\}\s*;?\s*$/gm, '');
  code = code.replace(/^\s*module\.exports\s*=\s*[^;\n]+;?\s*$/gm, '');
  return code;
}

export function createIntervalVmContext() {
  const noop = () => {};
  return vm.createContext({
    console: { log: noop, warn: noop, error: noop, info: noop, debug: noop },
    structuredClone,
    Int8Array,
    Uint8Array,
    Int16Array,
    Uint16Array,
    Int32Array,
    Uint32Array,
    Float64Array,
    BigInt64Array,
    ArrayBuffer,
    DataView,
    JSON,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    WeakMap,
    WeakSet,
    Date,
    RegExp,
    Symbol,
    BigInt,
    Error,
    TypeError,
    RangeError,
    SyntaxError,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    Infinity,
    NaN,
    undefined,
  });
}

export function gradeIntervalSubmission(task, rawCode, cutoff = false, timeoutMs = EVAL_TIMEOUT_MS) {
  if (cutoff) return { mark: 'C', pass: false, stage: 'cutoff', failedCase: null, reason: 'length_cutoff' };
  if (!rawCode || typeof rawCode !== 'string' || !rawCode.trim()) {
    return { mark: 'I', pass: false, stage: 'compile', failedCase: null, reason: 'missing_js_block' };
  }
  const ctx = createIntervalVmContext();
  const cleaned = normalizeJsSubmission(rawCode);
  let fn;
  try {
    fn = vm.runInContext(
      `(function() {\n${cleaned}\nreturn typeof ${task.fnName} === 'function' ? ${task.fnName} : null;\n})()`,
      ctx,
      { timeout: timeoutMs },
    );
  } catch (err) {
    return {
      mark: 'I',
      pass: false,
      stage: 'compile',
      failedCase: null,
      reason: String(err?.message || err).slice(0, 180),
    };
  }
  if (typeof fn !== 'function') {
    return { mark: 'I', pass: false, stage: 'compile', failedCase: null, reason: `missing_${task.fnName}` };
  }

  ctx.__fn = fn;
  const callScript = new vm.Script(
    '(() => { const copy = structuredClone(__inp); const out = __fn(copy); return [out, copy]; })()',
  );
  const cases = task.getCases();

  for (let i = 0; i < cases.length; i++) {
    const c = cases[i];
    let rawPair;
    try {
      ctx.__inp = c.input;
      rawPair = callScript.runInContext(ctx, { timeout: timeoutMs });
    } catch (err) {
      const msg = String(err?.message || err).slice(0, 180);
      return {
        mark: 'F',
        pass: false,
        stage: /timed out/i.test(msg) ? 'timeout' : 'runtime',
        failedCase: c.name,
        reason: `${c.name}: ${msg}`,
      };
    }

    const [rawOut, postInput] = rawPair;
    if (!isDeepStrictEqual(JSON.parse(JSON.stringify(postInput)), JSON.parse(JSON.stringify(c.input)))) {
      return {
        mark: 'F',
        pass: false,
        stage: 'mutation',
        failedCase: c.name,
        reason: `${c.name}: mutated caller input`,
      };
    }

    let actualNorm;
    try {
      actualNorm = rawOut === undefined ? undefined : JSON.parse(JSON.stringify(rawOut));
    } catch {
      return {
        mark: 'F',
        pass: false,
        stage: 'functional',
        failedCase: c.name,
        reason: `${c.name}: non-serializable output`,
      };
    }
    const expNorm = JSON.parse(JSON.stringify(c.expected));
    if (!isDeepStrictEqual(actualNorm, expNorm)) {
      return {
        mark: 'F',
        pass: false,
        stage: 'boundary_or_split',
        failedCase: c.name,
        reason: `${c.name}: got ${JSON.stringify(actualNorm).slice(0, 90)} vs ${JSON.stringify(expNorm).slice(0, 90)}`,
      };
    }
  }

  return { mark: 'P', pass: true, stage: null, failedCase: null, reason: 'ok' };
}

export function buildIntervalMessages(task, arm) {
  let guidance = '';
  if (arm === 'direct') {
    guidance = '';
  } else if (arm === 'interval-boundary-caution') {
    guidance = `\n## Implementation Reminder
Pay close attention to inclusive vs exclusive interval endpoints, touching vs overlapping boundaries, nested containment splits, empty ranges, and sorting.\n`;
  } else if (arm === 'dijkstra-half-open-sweep') {
    guidance = `\n## Architectural Discipline — 3-Stage Dijkstra Half-Open \`[lo, hi)\` Canonical Sweep
Eliminate mixed-endpoint fencepost bugs and ad-hoc pairwise splitting branches by structuring your implementation in three strict stages:
1. **Stage 1 — Ingress Canonicalization to Half-Open \`[lo, hi)\`:** Before any interval comparison, convert EVERY input span into Dijkstra half-open \`[lo, hi)\` coordinates in one shared atomic integer unit:
   - Inclusive integer span \`[a, b]\` (when \`a <= b\`) maps to \`[a, b + 1)\`; inclusive day \`d\` of width \`U\` maps to \`[d * U, (d + 1) * U)\`; half-open \`[a, b)\` stays \`[a, b)\`. Discard empty spans where \`lo >= hi\` (and evaluate instantaneous point probes \`p\` via \`seg.lo <= p && p < seg.hi\`).
   - Under \`[lo, hi)\`, length is always \`hi - lo\`, two spans overlap **iff** \`Math.max(a.lo, b.lo) < Math.min(a.hi, b.hi)\`, and two spans touch without overlapping **iff** \`a.hi === b.lo || b.hi === a.lo\`.
2. **Stage 2 — Coordinate Compression / Elementary Atomic Sweep:** Collect all relevant finite \`lo\` and \`hi\` boundaries into a deduplicated ascending \`coords\` array. Every elementary cell \`[coords[i], coords[i + 1])\` has **uniform** active membership (\`span.lo <= coords[i] && coords[i + 1] <= span.hi\`), handling multi-hole internal splits, precedence overrides, deduplicated user/set counts, and subtractions uniformly without pairwise case explosion. Coalesce adjacent elementary cells (\`prev.hi === cur.lo\`) whenever their required output attributes match identically.
3. **Stage 3 — Egress Projection:** Project coalesced \`[lo, hi)\` intervals back to the specification's output convention (\`[lo, hi)\` for half-open outputs; \`{ start: lo, end: hi - 1 }\` for inclusive integer outputs) without mutating caller inputs.\n`;
  } else {
    throw new Error('Unknown arm: ' + arm);
  }

  return [
    { role: 'system', content: ALLEN_SYSTEM_PROMPT },
    {
      role: 'user',
      content: `Implement \`function ${task.fnName}(input)\` in plain JavaScript (ES2022, no TypeScript) satisfying the specification below.

## Specification
${task.spec}
${guidance}
Output ONLY a single fenced \`\`\`js ... \`\`\` block defining \`function ${task.fnName}(input)\`.`,
    },
  ];
}
