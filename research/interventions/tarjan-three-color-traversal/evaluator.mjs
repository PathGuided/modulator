// IIFE-isolated node:vm grader (with strict 350ms timeout on EVERY execution and input-immutability verification)
// and 3-arm prompt builders for tarjan-three-color-traversal.
import { isDeepStrictEqual } from 'node:util';
import vm from 'node:vm';

export const EVAL_TIMEOUT_MS = 350;

export const TARJAN_SYSTEM_PROMPT =
  'You are implementing a self-contained JavaScript function in Node.js v24. Keep internal planning concise and output ONLY a single fenced ```js ... ``` code block with no prose outside the fence and no import/require statements.';

export function normalizeJsSubmission(raw) {
  let code = String(raw ?? '');
  code = code.replace(/^\s*export\s+default\s+/gm, '');
  code = code.replace(/^\s*export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm, '');
  code = code.replace(/^\s*export\s*\{[^}]*\}\s*;?\s*$/gm, '');
  code = code.replace(/^\s*module\.exports\s*=\s*[^;\n]+;?\s*$/gm, '');
  return code;
}

export function createEvalVmContext() {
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

export function gradeTarjanSubmission(task, rawCode, cutoff = false, timeoutMs = EVAL_TIMEOUT_MS) {
  if (cutoff) return { mark: 'C', pass: false, stage: 'cutoff', failedCase: null, reason: 'length_cutoff' };
  if (!rawCode || typeof rawCode !== 'string' || !rawCode.trim()) {
    return { mark: 'I', pass: false, stage: 'compile', failedCase: null, reason: 'missing_js_block' };
  }
  const ctx = createEvalVmContext();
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
      const isTimeout = /timed out/i.test(msg);
      return {
        mark: 'F',
        pass: false,
        stage: isTimeout ? 'timeout' : 'runtime',
        failedCase: c.name,
        reason: `${c.name}: ${msg}`,
      };
    }

    const [rawOut, postInput] = rawPair;
    const origNorm = JSON.parse(JSON.stringify(c.input));
    const postNorm = JSON.parse(JSON.stringify(postInput));
    if (!isDeepStrictEqual(postNorm, origNorm)) {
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
        stage: c.name.startsWith('diamond_scale') ? 'diamond_false_cycle_or_value' : 'functional',
        failedCase: c.name,
        reason: `${c.name}: got ${JSON.stringify(actualNorm).slice(0, 90)} vs ${JSON.stringify(expNorm).slice(0, 90)}`,
      };
    }
  }

  return { mark: 'P', pass: true, stage: null, failedCase: null, reason: 'ok' };
}

export function buildTarjanMessages(task, arm) {
  let guidance = '';
  if (arm === 'direct') {
    guidance = '';
  } else if (arm === 'cycle-safe-recursion-advice') {
    guidance = `\n## Implementation Reminder
Guard carefully against circular references/cycles and redundant work on large shared graphs so traversal stays fast and cycle-safe.\n`;
  } else if (arm === 'tarjan-three-color-postorder') {
    guidance = `\n## Architectural Discipline — Tarjan 3-Color Post-Order Memoization
Structure every recursive hierarchy/dependency traversal using Tarjan's 3-state visitation invariant (\`0 = UNVISITED\`, \`1 = VISITING\`, \`2 = VISITED\`) paired with a post-order \`memo\` table shared across all target queries in the call:
1. **State Maps:** Maintain \`color = new Map()\` (\`0\` default) and \`memo = new Map()\`. Never use a 1-state \`visited\` set (which misclassifies benign multi-parent diamond cross-edges as cycles) and never clone \`new Set(ancestors)\` down recursive calls without \`memo\` (which explodes exponentially \`O(2^D)\` on shared diamond hierarchies).
2. **Entry Check (\`evalNode(u)\`):**
   - Check missing-node existence first.
   - If \`color.get(u) === 1\` (\`VISITING\`), \`u\` is an active ancestor on the current call stack (a true back-edge cycle): return the specification's cycle-error value directly (do NOT throw an uncaught exception that leaves ancestor \`VISITING\` states dirty for subsequent queries).
   - If \`color.get(u) === 2\` (\`VISITED\`), \`u\` is an already-resolved shared diamond/cross-edge: return \`memo.get(u)\` immediately in \`O(1)\` (cloning any nested arrays/objects before mutating locally).
3. **Post-Order Exit:** Set \`color.set(u, 1)\` before recursing on \`u\`'s outgoing edges in exact specification order. Once \`u\`'s result (whether valid aggregate or propagated child error/cycle) is computed, record \`memo.set(u, result)\` and transition \`color.set(u, 2)\` (\`VISITED\`) on every return path so both cyclic stems and deep shared diamonds execute in strict \`O(V + E)\` time.\n`;
  } else {
    throw new Error('Unknown arm: ' + arm);
  }

  return [
    { role: 'system', content: TARJAN_SYSTEM_PROMPT },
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
