import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

export const STUDY_DIR = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_TRIAL_ID = 'length-limited-kraft-canonical-prefix-codes';
export const TRIAL_DIR = join(STUDY_DIR, 'trials', DEFAULT_TRIAL_ID);

export const ROUTES = {
  'tencent/hy4.1-flash': ['Tencent HY 4.1 Flash (No-Think)', 'tencent/fp8', 'Tencent'],
  'deepseek/deepseek-v4.1-flash-1214': [
    'DeepSeek V4.1 Flash (No-Think)',
    'pareto-inference/fp8',
    'Pareto Inference',
  ],
  'mistralai/mistral-5-nano': ['Mistral 5 Nano (Minimal)', 'mistral/contributor', 'Mistral'],
};

export const SYSTEM_PROMPT =
  'You are implementing a self-contained plain JavaScript (ES2024, NO TypeScript type annotations) module in Node.js v24. Keep any internal thinking brief (< 3,000 tokens) and output ONLY a single fenced ```js ... ``` code block defining the requested class, with no prose outside the fence and no external imports.';

export const ADVICE_ADDENDUM = `## Length-Limited Canonical Prefix Coding Implementation Note
Before writing code, check these lossless prefix-coding hazards:
- Handle empty inputs (0 active symbols), single-symbol inputs (1 active symbol must receive length 1, never 0), and alphabets exceeding 2^maxBits cleanly.
- Never naively clamp deep Huffman lengths via Math.min(len, maxBits) without rebalancing Kraft's inequality sum(2^-L_i) <= 1, or skewed Fibonacci distributions will produce colliding non-prefix-free codewords while still keeping frequent symbols short.
- Reconstruct canonical codewords deterministically from code lengths alone in the specified (length, symbol) order, validate Kraft's inequality on decode, and read strictly the exact bit count so final-byte zero padding never decodes into extra symbols.`;

export const KRAFT_CANONICAL_ADDENDUM = `## Huffman + Kraft-Redistributed Length-Limited Canonical Prefix Architecture (Huffman 1952; Kraft 1949; Schwartz & Kallick 1964)
Implement your length-limited canonical prefix codec using this exact **4-Step Kraft-Conserving Architecture** (preserving every method name, parameter signature, symbol ordering, and return object schema declared in the task specification):

1. **Degenerate Guards & Initial Huffman Tree Depths:**
   - Collect active symbols with \`freq > 0\` (\`n = active.length\`).
   - If \`n === 0\`, return empty lengths / \`0\` bits.
   - Throw an \`Error\` if \`!(maxBits >= 1)\` or \`n > (1 << maxBits)\`.
   - If \`n === 1\`, assign that single symbol length \`L = 1\` (**never \`0\`**!).
   - For \`n >= 2\`, build a standard Huffman merge tree over the \`n\` active frequencies to obtain initial symbol bit depths \`L[i] >= 1\`.

2. **Exact Integer Kraft-Conserving \`maxBits\` Debt Redistribution:**
   - Work in exact scaled integers against Kraft budget \`B = 1 << maxBits\`:
     \`\`\`js
     const B = 1 << maxBits;
     let K = 0;
     for (let i = 0; i < n; i++) {
       if (L[i] > maxBits) L[i] = maxBits;
       K += 1 << (maxBits - L[i]);
     }
     // Phase A (Repair Kraft overflow K > B): lengthen lowest-frequency symbols with largest L[i] < maxBits
     const ascByFreq = active.map((_, i) => i).sort((a, b) => active[a].freq - active[b].freq);
     while (K > B) {
       let pick = -1;
       for (const i of ascByFreq) {
         if (L[i] < maxBits && (pick === -1 || L[i] > L[pick])) pick = i;
       }
       L[pick]++;                     // lengthening L -> L+1 halves its Kraft weight:
       K -= 1 << (maxBits - L[pick]); // exact reduction = 2^(maxBits - L_new)
     }
     // Phase B (Reclaim slack K < B): shorten highest-frequency symbols where 2^(maxBits - L[i]) <= B - K
     const descByFreq = ascByFreq.slice().reverse();
     let improved = true;
     while (K < B && improved) {
       improved = false;
       for (const i of descByFreq) {
         if (L[i] > 1) {
           const cost = 1 << (maxBits - L[i]);
           if (K + cost <= B) {
             L[i]--;
             K += cost;
             improved = true;
             break;
           }
         }
       }
     }
     \`\`\`
   - Because \`n <= B\`, Phase A is mathematically guaranteed to terminate with \`1 <= L[i] <= maxBits\` and \`K <= B\`, and Phase B saturates \`K === B\` while keeping frequent symbols short!

3. **Schwartz-Kallick Canonical Codebook (from \`lengths\` alone on both Encode & Decode):**
   - Validate \`1 <= L <= maxBits\` for every active entry in \`lengths\` and validate \`sum(1 << (maxBits_or_maxL - L)) <= (1 << maxBits_or_maxL)\` (throwing an \`Error\` if Kraft's inequality \`sum(2^-L) > 1\` is violated!).
   - Sort active symbols by \`(len ascending, taskSymbolOrder ascending)\`, then assign integer codes:
     \`\`\`js
     let code = 0, prevLen = sorted[0].len;
     for (const entry of sorted) {
       code <<= (entry.len - prevLen);
       entry.code = code; // entry.len-bit MSB-first codeword
       code++;
       prevLen = entry.len;
     }
     \`\`\`

4. **Exact \`bitCount\` MSB-First Bit Packing & Decoding:**
   - Pack each symbol's \`len\` bits from MSB (\`(code >> (len - 1)) & 1\`) down to LSB (\`code & 1\`) into bytes from bit \`7\` down to bit \`0\` (\`bytes[bitPos >> 3] |= bit << (7 - (bitPos & 7))\`), and on decode read **strictly \`0 <= bitPos < bitCount\`** (throwing an \`Error\` if \`bitCount\` ends mid-codeword or an unmatched prefix occurs), so trailing zero-padding bits in the final byte are never over-read!`;

export function readTrialJson(name, trialId = DEFAULT_TRIAL_ID) {
  const file = join(STUDY_DIR, 'trials', trialId, `${name}.json`);
  return JSON.parse(readFileSync(file, 'utf8'));
}

export function buildKraftPrompt(task, arm) {
  const base = `${task.spec}\n\nOutput ONLY a single fenced \`\`\`js ... \`\`\` plain JavaScript code block defining \`class ${task.className}\`.`;
  if (arm === 'direct') return base;
  if (arm === 'prefix-code-edge-case-advice') {
    return `${task.spec}\n\n${ADVICE_ADDENDUM}\n\nOutput ONLY a single fenced \`\`\`js ... \`\`\` plain JavaScript code block defining \`class ${task.className}\`.`;
  }
  if (arm === 'schwartz-kallick-kraft-redistribution') {
    return `${task.spec}\n\n${KRAFT_CANONICAL_ADDENDUM}\n\nOutput ONLY a single fenced \`\`\`js ... \`\`\` plain JavaScript code block defining \`class ${task.className}\`.`;
  }
  throw new Error(`Unknown arm: ${arm}`);
}

export function normalizeSubmissionJs(raw) {
  let code = String(raw ?? '');
  code = code.replace(
    /^\s*(?:const|let|var)\s+\w+\s*=\s*require\(['"](?:node:)?assert(?:\/strict)?['"]\)\s*;?\s*$/gm,
    '',
  );
  code = code.replace(
    /^\s*import\s+[^;\n]+from\s+['"](?:node:)?assert(?:\/strict)?['"]\s*;?\s*$/gm,
    '',
  );
  code = code.replace(/^\s*export\s+default\s+/gm, '');
  code = code.replace(
    /^\s*export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm,
    '',
  );
  code = code.replace(/^\s*export\s*\{[^}]*\}\s*;?\s*$/gm, '');
  return code;
}

function makeSandbox() {
  const noop = () => {};
  const mod = { exports: {} };
  return vm.createContext({
    assert,
    module: mod,
    exports: mod.exports,
    console: { log: noop, warn: noop, error: noop },
    structuredClone,
  });
}

const HELPERS_JS = `
function __deepEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (a instanceof Uint8Array && b instanceof Uint8Array) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!__deepEqual(a[i], b[i])) return false;
    return true;
  }
  const ka = Object.keys(a).sort();
  const kb = Object.keys(b).sort();
  if (ka.length !== kb.length) return false;
  for (let i = 0; i < ka.length; i++) {
    if (ka[i] !== kb[i] || !__deepEqual(a[ka[i]], b[kb[i]])) return false;
  }
  return true;
}

function __fibWeights(n) {
  const f = [1, 1];
  while (f.length < n) f.push(f[f.length - 1] + f[f.length - 2]);
  return f;
}

function __refCanonicalDecode(entriesSorted, bytes, bitCount) {
  if (bitCount === 0) return [];
  const map = new Map();
  let code = 0, prevL = entriesSorted[0].len;
  for (const e of entriesSorted) {
    code <<= (e.len - prevL);
    map.set(e.len + ':' + code, e.sym);
    code++;
    prevL = e.len;
  }
  const out = [];
  let cur = 0, curL = 0;
  for (let b = 0; b < bitCount; b++) {
    const bit = (bytes[b >> 3] >> (7 - (b & 7))) & 1;
    cur = (cur << 1) | bit;
    curL++;
    const key = curL + ':' + cur;
    if (map.has(key)) {
      out.push(map.get(key));
      cur = 0;
      curL = 0;
    }
  }
  if (curL !== 0) throw new Error('Trailing incomplete bits');
  return out;
}
`;

export function gradeKraftSubmission(task, rawCode, cutoff = false) {
  if (cutoff) {
    return {
      pass: false,
      mark: 'C',
      gatesPassed: 0,
      failureKind: 'length_cutoff',
      detail: 'max_tokens cutoff',
    };
  }
  if (!rawCode || !String(rawCode).trim()) {
    return {
      pass: false,
      mark: 'I',
      gatesPassed: 0,
      failureKind: 'empty_or_missing_fence',
      detail: 'empty code block',
    };
  }

  const ctx = makeSandbox();
  const cleaned = normalizeSubmissionJs(rawCode);
  let Cls;
  try {
    Cls = vm.runInContext(
      `(function(){\n${cleaned}\nreturn typeof ${task.className} === 'function' ? ${task.className} : (module.exports?.${task.className} || module.exports);\n})()`,
      ctx,
      { timeout: 1000 },
    );
  } catch (err) {
    return {
      pass: false,
      mark: 'I',
      gatesPassed: 0,
      failureKind: 'compile_or_syntax_error',
      detail: String(err?.message || err).slice(0, 140),
    };
  }

  if (typeof Cls !== 'function') {
    return {
      pass: false,
      mark: 'I',
      gatesPassed: 0,
      failureKind: 'missing_exported_class',
      detail: `Expected class ${task.className}`,
    };
  }

  ctx.__CandidateClass = Cls;
  vm.runInContext(HELPERS_JS, ctx, { timeout: 200 });

  const gates = [
    {
      name: 'gate1_degenerate_empty_and_single_symbol',
      code: task.gate1Script,
      kind: 'degenerate_empty_or_single_symbol_hazard',
    },
    {
      name: 'gate2_fibonacci_kraft_length_limit',
      code: task.gate2Script,
      kind: 'kraft_overflow_or_length_limit_violation',
    },
    {
      name: 'gate3_independent_schwartz_kallick_wire_interoperability',
      code: task.gate3Script,
      kind: 'non_canonical_codebook_or_header_mismatch',
    },
    {
      name: 'gate4_final_byte_padding_and_compression_efficiency',
      code: task.gate4Script,
      kind: 'padding_overread_or_suboptimal_coding',
    },
  ];

  let gatesPassed = 0;
  for (const g of gates) {
    try {
      const outcome = vm.runInContext(`(() => {\n${g.code}\n})()`, ctx, { timeout: 1500 });
      if (outcome !== 'ok') {
        return {
          pass: false,
          mark: 'F',
          gatesPassed,
          failureKind: g.kind,
          detail: `${g.name}: ${String(outcome).slice(0, 140)}`,
        };
      }
      gatesPassed++;
    } catch (err) {
      const msg = String(err?.message || err);
      const isTimeout = /timed out/i.test(msg);
      return {
        pass: false,
        mark: 'F',
        gatesPassed,
        failureKind: isTimeout ? 'infinite_loop_or_timeout' : g.kind,
        detail: `${g.name} threw: ${msg.slice(0, 140)}`,
      };
    }
  }

  return {
    pass: true,
    mark: 'P',
    gatesPassed: 4,
    failureKind: null,
    detail: 'ok',
  };
}
