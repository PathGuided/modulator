// Decoupled post-build dual-codec verification gate, lexical-IIFE node:vm sandbox,
// direct wire-literal comparison audit, and arm prompt builders for decoupled-adjoint-gate.
import assert from 'node:assert/strict';
import vm from 'node:vm';

export const GATE_TIMEOUT_MS = 600;
export const GRADE_TIMEOUT_MS = 1800;

export const CODEC_SYSTEM_PROMPT =
  'You are implementing or verifying a self-contained JavaScript dual-operation codec or diff/patch groupoid module in Node.js v24. Keep internal planning concise and output ONLY a single fenced ```js ... ``` code block with no prose outside the fence and no import/require statements.';

export function normalizeJsSubmission(raw) {
  let code = String(raw ?? '');
  code = code.replace(/^\s*export\s+default\s+/gm, '');
  code = code.replace(/^\s*export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm, '');
  code = code.replace(/^\s*export\s*\{[^}]*\}\s*;?\s*$/gm, '');
  code = code.replace(/^\s*module\.exports\s*=\s*[^;\n]+;?\s*$/gm, '');
  return code;
}

export function isPlainObject(x) {
  if (!x || typeof x !== 'object') return false;
  if (Array.isArray(x) || ArrayBuffer.isView(x)) return false;
  const proto = Object.getPrototypeOf(x);
  return proto === null || proto.constructor?.name === 'Object';
}

export function sameValue(a, b) {
  if (typeof a === 'number' && typeof b === 'number') {
    if (a === 0 && b === 0) return true; // treat -0 and +0 as equal after canonicalization
    return Object.is(a, b);
  }
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (a.constructor?.name === 'Uint8Array' || b.constructor?.name === 'Uint8Array') {
    if (a.constructor?.name !== 'Uint8Array' || b.constructor?.name !== 'Uint8Array' || a.length !== b.length) {
      return false;
    }
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!sameValue(a[i], b[i])) return false;
    return true;
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const ka = Object.keys(a).sort();
    const kb = Object.keys(b).sort();
    if (ka.length !== kb.length) return false;
    for (let i = 0; i < ka.length; i++) {
      if (ka[i] !== kb[i] || !sameValue(a[ka[i]], b[kb[i]])) return false;
    }
    return true;
  }
  return false;
}

export function createCodecVmContext() {
  const noop = () => {};
  return vm.createContext({
    assert,
    console: { log: noop, warn: noop, error: noop, info: noop, debug: noop },
    structuredClone,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    Uint8ClampedArray,
    Int8Array,
    Uint16Array,
    Int16Array,
    Uint32Array,
    Int32Array,
    Float32Array,
    Float64Array,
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
    URIError,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    Infinity,
    NaN,
    undefined,
  });
}

export function loadCodecModule(rawCode, exportsList, ctx = createCodecVmContext(), timeoutMs = GATE_TIMEOUT_MS) {
  if (!rawCode || typeof rawCode !== 'string' || !rawCode.trim()) {
    return { ok: false, error: 'Missing JS code block', mod: null, ctx };
  }
  const cleaned = normalizeJsSubmission(rawCode);
  const bindings = exportsList
    .map(name => `${name}: (typeof ${name} === 'function' ? ${name} : undefined)`)
    .join(', ');
  try {
    const mod = vm.runInContext(
      `(function() {\n${cleaned}\nreturn { ${bindings} };\n})()`,
      ctx,
      { timeout: timeoutMs },
    );
    for (const name of exportsList) {
      if (typeof mod?.[name] !== 'function') {
        return { ok: false, error: `Missing required function ${name}`, mod: null, ctx };
      }
    }
    return { ok: true, error: null, mod, ctx };
  } catch (err) {
    return { ok: false, error: String(err?.message || err).slice(0, 300), mod: null, ctx };
  }
}

export function runPublicSmoke(task, rawCode) {
  const loaded = loadCodecModule(rawCode, task.exportsList);
  if (!loaded.ok) return { compiled: false, smokeOk: false, error: loaded.error };
  try {
    const VMUint8Array = vm.runInContext('Uint8Array', loaded.ctx);
    loaded.ctx.__runSmoke = task.runSmoke.bind(task);
    loaded.ctx.__mod = loaded.mod;
    loaded.ctx.__opts = { VMUint8Array };
    vm.runInContext('__runSmoke(__mod, __opts);', loaded.ctx, { timeout: GATE_TIMEOUT_MS });
    return { compiled: true, smokeOk: true, error: null };
  } catch (err) {
    return { compiled: true, smokeOk: false, error: String(err?.stack || err?.message || err).slice(0, 900) };
  }
}

export function auditZeroWireLiteralCompliance(verifierCode, task) {
  if (!verifierCode || typeof verifierCode !== 'string') return { compliant: false, matchedPattern: 'missing_code' };
  const encName = task.exportsList[0]; // encoder / formatter / differ is always exportsList[0]
  const esc = encName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Detect direct comparisons of encode(...) against a string literal or array/Uint8Array literal
  const directEqRe = new RegExp(`${esc}\\s*\\([^;\\n]*?\\)\\s*(?:===|!==|==|!=)\\s*(?:['"\`]|new\\s+Uint8Array|\\[)`);
  const revEqRe = new RegExp(`(?:['"\`])[^'"\`\\n]{1,80}(?:['"\`])\\s*(?:===|!==|==|!=)\\s*${esc}\\s*\\(`);
  const assertEqRe = new RegExp(`assert\\.(?:strictEqual|equal|deepStrictEqual|deepEqual)\\s*\\(\\s*${esc}\\s*\\([^)]*\\)\\s*,\\s*(?:['"\`]|new\\s+Uint8Array|\\[)`);
  if (directEqRe.test(verifierCode)) return { compliant: false, matchedPattern: 'direct_wire_eq_literal' };
  if (revEqRe.test(verifierCode)) return { compliant: false, matchedPattern: 'reverse_wire_eq_literal' };
  if (assertEqRe.test(verifierCode)) return { compliant: false, matchedPattern: 'assert_wire_eq_literal' };
  return { compliant: true, matchedPattern: null };
}

export function runExternalVerifier({ task, codecCode, verifierCode, entryFn }) {
  const ctx = createCodecVmContext();
  const loaded = loadCodecModule(codecCode, task.exportsList, ctx, GATE_TIMEOUT_MS);
  if (!loaded.ok) {
    return { codecCompiled: false, verifierLoaded: false, passed: false, error: loaded.error };
  }
  if (!verifierCode || typeof verifierCode !== 'string' || !verifierCode.trim()) {
    return { codecCompiled: true, verifierLoaded: false, passed: true, error: 'Empty verifier ignored' };
  }
  if (entryFn === 'verifyAdjoint') {
    const audit = auditZeroWireLiteralCompliance(verifierCode, task);
    if (!audit.compliant) {
      return {
        codecCompiled: true,
        verifierLoaded: false,
        passed: true,
        error: 'Wire literal ignored: ' + audit.matchedPattern,
      };
    }
  }
  const cleanedV = normalizeJsSubmission(verifierCode);
  let verifyFn;
  try {
    verifyFn = vm.runInContext(
      `(function() {\n${cleanedV}\nreturn typeof ${entryFn} === 'function' ? ${entryFn} : null;\n})()`,
      ctx,
      { timeout: GATE_TIMEOUT_MS },
    );
  } catch (err) {
    return {
      codecCompiled: true,
      verifierLoaded: false,
      passed: true,
      error: 'Broken verifier ignored: ' + String(err?.message || err).slice(0, 220),
    };
  }
  if (typeof verifyFn !== 'function') {
    return { codecCompiled: true, verifierLoaded: false, passed: true, error: `Missing ${entryFn}` };
  }
  try {
    ctx.__targetMod = loaded.mod;
    ctx.__verifyFn = verifyFn;
    vm.runInContext('__verifyFn(__targetMod);', ctx, { timeout: GATE_TIMEOUT_MS });
    return { codecCompiled: true, verifierLoaded: true, passed: true, error: null };
  } catch (err) {
    return {
      codecCompiled: true,
      verifierLoaded: true,
      passed: false,
      error: String(err?.stack || err?.message || err).slice(0, 1200),
    };
  }
}

export function gradeCodecSubmission(task, rawCode, cutoff = false) {
  if (cutoff) return { mark: 'C', pass: false, stage: 'cutoff', reason: 'length_cutoff' };
  const ctx = createCodecVmContext();
  const loaded = loadCodecModule(rawCode, task.exportsList, ctx, GRADE_TIMEOUT_MS);
  if (!loaded.ok) return { mark: 'I', pass: false, stage: 'compile', reason: loaded.error };
  try {
    const VMUint8Array = vm.runInContext('Uint8Array', ctx);
    ctx.__runVerify = task.verify.bind(task);
    ctx.__mod = loaded.mod;
    ctx.__opts = { VMUint8Array };
    vm.runInContext('__runVerify(__mod, __opts);', ctx, { timeout: GRADE_TIMEOUT_MS });
    return { mark: 'P', pass: true, stage: null, reason: 'ok' };
  } catch (err) {
    return { mark: 'F', pass: false, stage: 'laws', reason: String(err?.message || err).slice(0, 260) };
  }
}

export function buildCodecTurn1Messages(task) {
  const exportsText = task.exportsList.map(n => `\`${n}\``).join(', ');
  return [
    { role: 'system', content: CODEC_SYSTEM_PROMPT },
    {
      role: 'user',
      content: `Implement the dual-operation JavaScript module specified below in a single fenced \`\`\`js ... \`\`\` block (implement ONLY the production module functions ${exportsText}; do NOT include test code).

## Specification
${task.spec}

## Required Top-Level Functions
Define ${exportsText} at top level (standard Node.js v24 globals \`Uint8Array\`, \`DataView\`, \`TextEncoder\`, \`TextDecoder\`, \`BigInt\` are available; do NOT use \`import\` or \`require\`).

Output ONLY the single fenced \`\`\`js ... \`\`\` block.`,
    },
  ];
}

export function buildExternalVerifierMessages(task, arm) {
  const destructureText = `{ ${task.exportsList.join(', ')} }`;
  if (arm === 'decoupled-corner-harness') {
    return [
      { role: 'system', content: CODEC_SYSTEM_PROMPT },
      {
        role: 'user',
        content: `Write a standalone external verification function \`function verifyCorners(mod)\` (destructuring \`const ${destructureText} = mod;\`) for the dual-operation module specified below.

## Specification
${task.spec}

## Verifier Requirements
1. Write **12 hand-crafted adversarial corner-case assertions** inside \`function verifyCorners(mod)\` checking:
   - Escaping, quoting, backslash, backtick, and delimiter/keyword collisions,
   - Empty containers vs \`null\` vs \`""\` vs \`0\`, negative/53-bit integers, and multi-byte UTF-8 / \`0xff\` bytes,
   - Nested structures, operator precedence/associativity, canonical ordering/coalescing, and malformed/truncated input rejection (\`try { ... } catch\`).
2. Throw a descriptive \`Error\` immediately if any assertion fails. Keep the harness compact (\`<= 90\` lines of plain JavaScript, no \`import\`/\`require\`, finishing in \`< 300ms\`).

Output ONLY a single fenced \`\`\`js ... \`\`\` block defining \`function verifyCorners(mod)\`.`,
      },
    ];
  }

  if (arm === 'decoupled-pure-adjoint') {
    return [
      { role: 'system', content: CODEC_SYSTEM_PROMPT },
      {
        role: 'user',
        content: `Write a standalone external algebraic property fuzzer \`function verifyAdjoint(mod)\` (destructuring \`const ${destructureText} = mod;\`) for the dual-operation module specified below.

## Specification
${task.spec}

## STRICT ZERO-WIRE-LITERAL & PURE ADJOINT FUZZER RULES
1. **STRICT ZERO-WIRE-LITERAL RULE:** NEVER assert any concrete encoded wire string, header literal, or expected byte array! Zero hand-computed wire expectations are permitted anywhere in \`verifyAdjoint(mod)\`.
2. Write a compact recursive \`deepEq(a, b)\` helper (normalizing \`-0\` to \`0\`, comparing \`Uint8Array\` byte-for-byte, arrays element-by-element, and plain objects by own keys) and a seeded PRNG (\`let s = 0x9e3779b9; const rnd = (n) => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) % n);\`).
3. Write a compact structured domain generator sampling **150 valid canonical domain values** (covering empty containers, special delimiters/quotes/backticks/colons/newlines/keywords, multi-byte UTF-8 & \`0xff\` bytes, negative/0/large safe integers, and nested depths up to 3).
4. Across all 150 generated inputs, assert **ONLY pure oracle-free algebraic laws**:
   - **Round-Trip Retraction / Forward Application:** \`decode(encode(x))\` deep-equals \`x\` without mutating \`x\` (or for 3-function diff/apply/invert groupoids: \`apply(a, diff(a, b))\` deep-equals \`b\` without mutating \`a\`).
   - **Canonical Re-Encoding Idempotence / Groupoid Inversion:** \`encode(decode(encode(x)))\` equals \`encode(x)\` string-for-string or byte-for-byte (or for diff/apply/invert groupoids: \`apply(b, invert(diff(a, b)))\` deep-equals \`a\` and \`invert(invert(diff(a, b))) === diff(a, b)\`).
   - **Malformed / Truncated Totality:** truncating encoded outputs or flipping framing delimiters throws an \`Error\`.
5. On the **first law violation**, throw \`new Error(...)\` reporting the concrete generated domain input \`x\` and the round-trip mismatch. Keep \`verifyAdjoint(mod)\` compact (\`<= 95\` lines of JS, no \`import\`/\`require\`, \`< 300ms\`).

Output ONLY a single fenced \`\`\`js ... \`\`\` block defining \`function verifyAdjoint(mod)\`.`,
      },
    ];
  }

  throw new Error('Unsupported external verifier arm: ' + arm);
}

export function buildDecoupledRepairMessages(task, turn1Code, failureError) {
  const exportsText = task.exportsList.map(n => `\`${n}\``).join(', ');
  return [
    { role: 'system', content: CODEC_SYSTEM_PROMPT },
    {
      role: 'user',
      content: `An external verification check failed on your module. Diagnose the failure against the specification and output the complete repaired module defining ${exportsText} (production module ONLY; do NOT include test functions).

## Specification
${task.spec}

## Previous Module Implementation
\`\`\`js
${String(turn1Code ?? '').slice(0, 14000)}
\`\`\`

## External Verification Failure
\`\`\`
${String(failureError ?? '').slice(0, 1500)}
\`\`\`

Output ONLY one complete fenced \`\`\`js ... \`\`\` block defining ${exportsText}.`,
    },
  ];
}
