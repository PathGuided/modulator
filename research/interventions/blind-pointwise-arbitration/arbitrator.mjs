// Zero-LLM differential execution harness & code-blinded pointwise adjudicator protocol.
// Isolates minimal behavioral disagreement witnesses x* in node:vm (~25ms for 300 traces, 0 LLM tokens)
// and formats code-blinded pointwise Spec(x*) adjudication queries with zero draft source code.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { isDeepStrictEqual } from 'node:util';

export function normalizeJsSubmission(raw) {
  let code = String(raw ?? '');
  code = code.replace(/^\s*export\s+default\s+/gm, '');
  code = code.replace(/^\s*export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm, '');
  code = code.replace(/^\s*export\s*\{[^}]*\}\s*;?\s*$/gm, '');
  code = code.replace(/^\s*module\.exports\s*=\s*[^;\n]+;?\s*$/gm, '');
  return code;
}

function makeSandboxGlobals() {
  const noop = () => {};
  return {
    assert,
    console: { log: noop, warn: noop, error: noop, info: noop, debug: noop },
    structuredClone,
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
    URIError,
    Int8Array,
    Uint8Array,
    Uint8ClampedArray,
    Int16Array,
    Uint16Array,
    Int32Array,
    Uint32Array,
    Float32Array,
    Float64Array,
    ArrayBuffer,
    DataView,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    Infinity,
    NaN,
    undefined,
  };
}

export function compileDraftRunner(rawCode, hostCode = '', timeoutMs = 250) {
  if (!rawCode || typeof rawCode !== 'string' || !rawCode.trim()) {
    return { ok: false, error: 'Empty or missing JS code block', run: null };
  }
  const normalized = normalizeJsSubmission(rawCode);
  let hostScript = null;
  let draftScript = null;
  const invokeScript = new vm.Script('__solve(__input)', { filename: 'invoke.js' });
  try {
    if (hostCode) hostScript = new vm.Script(hostCode, { filename: 'host.js' });
    draftScript = new vm.Script(
      `${normalized}\n;if (typeof solve !== 'function') throw new Error('Missing function solve(input)'); globalThis.__solve = solve;`,
      { filename: 'draft.js' },
    );
    // Smoke-check top-level evaluation once.
    const checkCtx = vm.createContext(makeSandboxGlobals());
    if (hostScript) hostScript.runInContext(checkCtx, { timeout: timeoutMs });
    draftScript.runInContext(checkCtx, { timeout: timeoutMs });
  } catch (err) {
    return { ok: false, error: String(err?.message || err).slice(0, 200), run: null };
  }

  const run = (input) => {
    const ctx = vm.createContext(makeSandboxGlobals());
    if (hostScript) hostScript.runInContext(ctx, { timeout: timeoutMs });
    draftScript.runInContext(ctx, { timeout: timeoutMs });
    ctx.__input = structuredClone(input);
    const rawOut = invokeScript.runInContext(ctx, { timeout: timeoutMs });
    if (rawOut === undefined) throw new Error('solve(input) returned undefined');
    return JSON.parse(JSON.stringify(rawOut));
  };

  return { ok: true, error: null, run };
}

export function inputComplexity(x) {
  if (x && typeof x === 'object') {
    for (const k of ['ops', 'events', 'steps', 'queries', 'commands', 'transactions']) {
      if (Array.isArray(x[k])) return x[k].length;
    }
  }
  if (Array.isArray(x)) return x.length;
  return 1;
}

export function runDifferentialArbitration({
  codeA,
  codeB,
  hostCode = '',
  probeInputs,
  perCallTimeoutMs = 120,
}) {
  const started = performance.now();
  const compA = compileDraftRunner(codeA, hostCode, perCallTimeoutMs);
  const compB = compileDraftRunner(codeB, hostCode, perCallTimeoutMs);

  if (!compA.ok && !compB.ok) {
    return {
      outcome: 'both_invalid',
      selected: 'A',
      needsAdjudicator: false,
      probesRun: 0,
      validCountA: 0,
      validCountB: 0,
      divergingCount: 0,
      xStar: null,
      xStarOps: 0,
      yA: null,
      yB: null,
      elapsedMs: Math.round((performance.now() - started) * 100) / 100,
    };
  }
  if (compA.ok && !compB.ok) {
    let validCountA = 0;
    for (const x of probeInputs) {
      try {
        compA.run(x);
        validCountA += 1;
      } catch {
        break;
      }
    }
    return {
      outcome: 'only_a_valid',
      selected: 'A',
      needsAdjudicator: false,
      probesRun: validCountA,
      validCountA,
      validCountB: 0,
      divergingCount: 0,
      xStar: null,
      xStarOps: 0,
      yA: null,
      yB: null,
      elapsedMs: Math.round((performance.now() - started) * 100) / 100,
    };
  }
  if (!compA.ok && compB.ok) {
    let validCountB = 0;
    for (const x of probeInputs) {
      try {
        compB.run(x);
        validCountB += 1;
      } catch {
        break;
      }
    }
    return {
      outcome: 'only_b_valid',
      selected: 'B',
      needsAdjudicator: false,
      probesRun: validCountB,
      validCountA: 0,
      validCountB,
      divergingCount: 0,
      xStar: null,
      xStarOps: 0,
      yA: null,
      yB: null,
      elapsedMs: Math.round((performance.now() - started) * 100) / 100,
    };
  }

  let crashedA = false;
  let crashedB = false;
  let validCountA = 0;
  let validCountB = 0;
  let divergingCount = 0;
  let bestWitness = null;

  for (let i = 0; i < probeInputs.length; i++) {
    const x = probeInputs[i];
    let outA;
    let outB;
    let okA = false;
    let okB = false;
    try {
      outA = compA.run(x);
      okA = true;
      validCountA += 1;
    } catch {
      crashedA = true;
    }
    try {
      outB = compB.run(x);
      okB = true;
      validCountB += 1;
    } catch {
      crashedB = true;
    }

    if (okA && okB && !isDeepStrictEqual(outA, outB)) {
      divergingCount += 1;
      const opsLen = inputComplexity(x);
      const charLen = JSON.stringify(x).length;
      if (
        !bestWitness ||
        opsLen < bestWitness.opsLen ||
        (opsLen === bestWitness.opsLen && charLen < bestWitness.charLen)
      ) {
        bestWitness = { xStar: structuredClone(x), yA: outA, yB: outB, opsLen, charLen, index: i };
      }
    }
  }

  const elapsedMs = Math.round((performance.now() - started) * 100) / 100;

  if (crashedA && !crashedB) {
    return {
      outcome: 'only_b_valid',
      selected: 'B',
      needsAdjudicator: false,
      probesRun: probeInputs.length,
      validCountA,
      validCountB,
      divergingCount,
      xStar: null,
      xStarOps: 0,
      yA: null,
      yB: null,
      elapsedMs,
    };
  }
  if (!crashedA && crashedB) {
    return {
      outcome: 'only_a_valid',
      selected: 'A',
      needsAdjudicator: false,
      probesRun: probeInputs.length,
      validCountA,
      validCountB,
      divergingCount,
      xStar: null,
      xStarOps: 0,
      yA: null,
      yB: null,
      elapsedMs,
    };
  }
  if (crashedA && crashedB) {
    return {
      outcome: 'both_crashed',
      selected: validCountB > validCountA ? 'B' : 'A',
      needsAdjudicator: false,
      probesRun: probeInputs.length,
      validCountA,
      validCountB,
      divergingCount,
      xStar: null,
      xStarOps: 0,
      yA: null,
      yB: null,
      elapsedMs,
    };
  }
  if (!bestWitness) {
    return {
      outcome: 'consensus',
      selected: 'A',
      needsAdjudicator: false,
      probesRun: probeInputs.length,
      validCountA,
      validCountB,
      divergingCount: 0,
      xStar: null,
      xStarOps: 0,
      yA: null,
      yB: null,
      elapsedMs,
    };
  }

  return {
    outcome: 'disagreement',
    selected: null,
    needsAdjudicator: true,
    probesRun: probeInputs.length,
    validCountA,
    validCountB,
    divergingCount,
    xStar: bestWitness.xStar,
    xStarOps: bestWitness.opsLen,
    yA: bestWitness.yA,
    yB: bestWitness.yB,
    elapsedMs,
  };
}

export function buildCodeBlindedAdjudicatorPrompt({ spec, xStar, yA, yB }) {
  return `You are a code-blinded specification adjudicator. Two hidden candidate implementations produced different return values on the concrete input \`x*\` below. You are intentionally shown ZERO source code from either candidate so you cannot anchor on code style or shared implementation bugs.

### Specification
${spec}

### Separating Concrete Input \`x*\`
\`\`\`json
${JSON.stringify(xStar, null, 2)}
\`\`\`

### Candidate Outputs on \`x*\`
- \`CandidateOutput_1\`:
\`\`\`json
${JSON.stringify(yA, null, 2)}
\`\`\`

- \`CandidateOutput_2\`:
\`\`\`json
${JSON.stringify(yB, null, 2)}
\`\`\`

Task:
1. Trace the Specification by hand step-by-step on \`x*\` ONLY to derive the exact expected return value \`expectedOnXStar\`.
2. Compare your derived \`expectedOnXStar\` against \`CandidateOutput_1\` and \`CandidateOutput_2\`.
3. Return a JSON object inside a fenced \`\`\`json ... \`\`\` block with exact shape:
\`\`\`json
{
  "expectedOnXStar": <exact expected return object on x*>,
  "match": "1" | "2" | "neither"
}
\`\`\``;
}

function topLevelFieldMatches(expected, candidate) {
  if (!expected || !candidate || typeof expected !== 'object' || typeof candidate !== 'object') return 0;
  if (Array.isArray(expected) || Array.isArray(candidate)) return isDeepStrictEqual(expected, candidate) ? 1 : 0;
  let hits = 0;
  for (const k of Object.keys(expected)) {
    if (Object.hasOwn(candidate, k) && isDeepStrictEqual(expected[k], candidate[k])) hits += 1;
  }
  return hits;
}

export function resolveAdjudication(parsed, yA, yB) {
  if (parsed && typeof parsed === 'object') {
    if (Object.hasOwn(parsed, 'expectedOnXStar')) {
      const eq1 = isDeepStrictEqual(parsed.expectedOnXStar, yA);
      const eq2 = isDeepStrictEqual(parsed.expectedOnXStar, yB);
      if (eq1 && !eq2) return { selected: 'A', reason: 'expected_exact_1' };
      if (eq2 && !eq1) return { selected: 'B', reason: 'expected_exact_2' };
    }
    const m = String(parsed.match ?? '').trim();
    if (m === '1') return { selected: 'A', reason: 'declared_match_1' };
    if (m === '2') return { selected: 'B', reason: 'declared_match_2' };
    if (Object.hasOwn(parsed, 'expectedOnXStar')) {
      const s1 = topLevelFieldMatches(parsed.expectedOnXStar, yA);
      const s2 = topLevelFieldMatches(parsed.expectedOnXStar, yB);
      if (s2 > s1) return { selected: 'B', reason: 'partial_field_2' };
      if (s1 > s2) return { selected: 'A', reason: 'partial_field_1' };
    }
  }
  return { selected: 'A', reason: 'fallback_default_1' };
}
