import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

export const STUDY_DIR = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_TRIAL_ID = 'operator-precedence-and-associativity-parsing';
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

export const ADVICE_ADDENDUM = `## Operator Precedence & Associativity Implementation Note
Before writing code, check these syntactic parsing hazards:
- Enforce every precedence tier in the exact specified order, paying particular attention to prefix unary operators versus tighter exponentiation and postfix member/index/call chains, while still permitting prefix unary operators on the right-hand operand of binary/exponentiation operators.
- Fold left-associative operators left-to-right, right-associative operators and nested conditional ternaries right-to-left, and honor parenthesized sub-expressions up to deep nesting.
- Reject unparenthesized non-associative operator chains, forbidden unparenthesized mixed operators, empty/incomplete expressions, unclosed delimiters, and trailing unconsumed tokens by throwing an Error.`;

export const PRATT_TDOP_ADDENDUM = `## Vaughan Pratt Asymmetric Binding-Power TDOP Architecture (Pratt, POPL 1973)
Instead of writing a 10-function mutually-recursive \`parseTier1() -> parseTier2() -> ...\` descent cascade, structure your parser around **one single \`parseExpr(minBp = 0)\` Top-Down Operator Precedence loop** emitting the task's exact required output representation (S-expression string or declared AST object schema—never substitute undeclared AST field names):

1. **Greedy Longest-Match Tokenizer + Explicit \`(expr, rawOp)\` Parenthesis Tracking:**
   - Lex multi-character operators longest-first before single-character tokens, appending an \`EOF\` sentinel.
   - Track whether an expression was immediately wrapped in \`( ... )\` (e.g., store or tag raw top-level operator kind and clear/wrap that tag when returning from \`( parseExpr(0) )\`) so non-associative and forbidden-mix checks reject unparenthesized \`a < b < c\` or \`a || b ?? c\` while allowing \`(a < b) == c\` and \`(a || b) ?? c\`!

2. **Prefix / Null-Denotation (\`nud\`):**
   - Consume the leading token \`tok\`:
     - Atom (number/identifier): return the task's atom representation.
     - \`'(\`\`: parse inner via \`parseExpr(0)\`, assert and consume closing \`')'\` (clearing any unparenthesized operator tag so explicit parentheses allow outer chaining).
     - Prefix unary operator with binding power \`prefixRbp\`: parse operand via \`parseExpr(prefixRbp)\`.
     - **Crucial Prefix vs. Power/Postfix Rule:** Set \`prefixRbp\` **strictly lower** than postfix \`lBp\` and tighter exponentiation \`lBp\` (e.g. \`postfixLbp = 160\`, \`power = (lBp: 140, rBp: 139)\`, \`prefixRbp = 130\`).
       - On \`-2 ** 2\` at \`minBp = 0\`: \`nud('-')\` calls \`parseExpr(130)\`; inside that call, \`**\` has \`lBp = 140 > 130\`, so the loop consumes \`** 2\` first, returning \`-(2 ** 2)\`!
       - On \`2 ** -3\`: \`**\`'s \`led\` calls \`parseExpr(139)\`; \`parseExpr(139)\` ALWAYS begins with \`nud\`, which consumes \`'-'\` and calls \`parseExpr(130)\`, naturally parsing \`2 ** (-3)\` with zero special cases!

3. **Infix / Postfix Left-Denotation Loop (\`while (peekLbp() > minBp)\`):**
   - **Left-associative binary tier \`P\`:** \`(lBp = P, rBp = P)\` -> \`rhs = parseExpr(P)\` (since \`P > P\` is false, same-tier ops stop and fold left: \`(a - b) - c\`).
   - **Right-associative binary tier \`P\`:** \`(lBp = P, rBp = P - 1)\` -> \`rhs = parseExpr(P - 1)\` (since \`P > P - 1\` is true, same-tier ops recurse right: \`a ** (b ** c)\`).
   - **Postfix operators (\`.ident\`, \`[expr]\`, \`(args)\`, postfix unary):** high \`lBp = P_post\`; when \`P_post > minBp\`, consume suffix tokens directly and update \`lhs\`.
   - **Right-associative ternary \`?\` at tier \`P_tern\`:** when \`P_tern > minBp\`, consume \`'?'\`, parse \`thenExpr = parseExpr(0)\`, assert/consume \`':'\`, and parse \`elseExpr = parseExpr(P_tern - 1)\`.
   - **Non-associative tier \`P_non\` & Forbidden Unparenthesized Mixes:** use \`(lBp = P_non, rBp = P_non - 1)\` (or check the next token!) and immediately throw \`SyntaxError\` if \`lhs\` or \`rhs\` is an **unparenthesized** node from the same non-associative tier or from a mutually-forbidden operator group (e.g. \`&&\`/\`||\` mixed directly with \`??\`).
   - At the outer entry point, call \`const root = parseExpr(0)\` and assert \`peek().type === 'EOF'\` so trailing junk always throws!`;

export function readTrialJson(name, trialId = DEFAULT_TRIAL_ID) {
  const file = join(STUDY_DIR, 'trials', trialId, `${name}.json`);
  return JSON.parse(readFileSync(file, 'utf8'));
}

export function buildPrattPrompt(task, arm) {
  const base = `${task.spec}\n\nOutput ONLY a single fenced \`\`\`js ... \`\`\` plain JavaScript code block defining \`class ${task.className}\`.`;
  if (arm === 'direct') return base;
  if (arm === 'precedence-associativity-advice') {
    return `${task.spec}\n\n${ADVICE_ADDENDUM}\n\nOutput ONLY a single fenced \`\`\`js ... \`\`\` plain JavaScript code block defining \`class ${task.className}\`.`;
  }
  if (arm === 'pratt-asymmetric-bp-loop') {
    return `${task.spec}\n\n${PRATT_TDOP_ADDENDUM}\n\nOutput ONLY a single fenced \`\`\`js ... \`\`\` plain JavaScript code block defining \`class ${task.className}\`.`;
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

const DEEP_EQUAL_HELPER = `
function __deepEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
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
`;

export function gradePrattSubmission(task, rawCode, cutoff = false) {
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
  vm.runInContext(DEEP_EQUAL_HELPER, ctx, { timeout: 200 });

  const gates = [
    {
      name: 'gate1_unary_vs_power_and_postfix',
      code: task.gate1Script,
      kind: 'unary_power_or_postfix_inversion',
    },
    {
      name: 'gate2_associativity_and_nested_ternary',
      code: task.gate2Script,
      kind: 'associativity_or_ternary_fold_hazard',
    },
    {
      name: 'gate3_nonassoc_and_forbidden_mix_rejection',
      code: task.gate3Script,
      kind: 'nonassoc_or_forbidden_mix_accepted',
    },
    {
      name: 'gate4_malformed_and_trailing_rejection',
      code: task.gate4Script,
      kind: 'malformed_syntax_or_trailing_token_leak',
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
