import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

export const STUDY_DIR = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_TRIAL_ID = 'general-cfg-nullable-earley-chart-parsing';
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

export const ADVICE_ADDENDUM =
  'Use dynamic-programming chart parsing with deduplicated states rather than recursive descent so left-recursive, ambiguous, cyclic, and nullable context-free grammar productions terminate cleanly in polynomial time without stack overflow or exponential backtracking.';

export const AYCOCK_EARLEY_ADDENDUM = `## Aycock-Horspool Nullable Earley Chart Invariant (Earley 1970; Aycock & Horspool 2002)
Evaluate tokens[0..N-1] via chart[0..N] seeded at chart[0] with root (GAMMA -> start, dot=0, origin=0) (preserving task API and return fields):
- **Nullability:** Precompute fixed-point set nullable where A is in nullable iff some rule A -> rhs has all symbols in nullable (including rhs = []).
- **Columns:** Each chart[k] keeps a FIFO queue, O(1) deduplication set of (ruleId, dot, origin), and map waiting[X] of items in chart[k] with rhs[dot] === X.
- **Closure at chart[k]:** Pop (ruleId, dot, origin) for rule lhs -> rhs:
  - If dot < rhs.length and X = rhs[dot] is a nonterminal (**Predict**): add item to chart[k].waiting[X], enqueue (r, 0, k) in chart[k] for each rule r of X, and if nullable.has(X), enqueue (ruleId, dot + 1, origin) in chart[k].
  - Else if dot < rhs.length and k < N and X matches tokens[k] (**Scan**): enqueue (ruleId, dot + 1, origin) in chart[k + 1].
  - Else if dot === rhs.length and origin < k (**Complete**): for each (wR, wD, wO) in chart[origin].waiting[lhs], enqueue (wR, wD + 1, wO) in chart[k].`;

export function readTrialJson(name, trialId = DEFAULT_TRIAL_ID) {
  const file = join(STUDY_DIR, 'trials', trialId, `${name}.json`);
  return JSON.parse(readFileSync(file, 'utf8'));
}

export function buildEarleyPrompt(task, arm) {
  const tail = `Output ONLY a single fenced \`\`\`js ... \`\`\` plain JavaScript code block defining \`class ${task.className}\`.`;
  if (arm === 'direct') return `${task.spec}\n\n${tail}`;
  if (arm === 'general-cfg-chart-parsing-advice') {
    return `${task.spec}\n\n${ADVICE_ADDENDUM}\n\n${tail}`;
  }
  if (arm === 'aycock-horspool-earley-chart') {
    return `${task.spec}\n\n${AYCOCK_EARLEY_ADDENDUM}\n\n${tail}`;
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
function __eqJson(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}
`;

export function gradeEarleySubmission(task, rawCode, cutoff = false) {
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
      { timeout: 1500 },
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
  vm.runInContext(HELPERS_JS, ctx, { timeout: 500 });

  const gates = [
    {
      name: 'gate1_direct_and_hidden_left_recursion',
      code: task.gate1Script,
      kind: 'left_recursion_or_basic_cfg_hazard',
    },
    {
      name: 'gate2_aycock_chained_and_late_nullability',
      code: task.gate2Script,
      kind: 'late_predicted_or_chained_nullable_blindspot',
    },
    {
      name: 'gate3_unit_cycles_and_domain_contract',
      code: task.gate3Script,
      kind: 'unit_cycle_or_diagnostic_contract_error',
    },
    {
      name: 'gate4_ambiguous_cubic_chart_scale',
      code: task.gate4Script,
      kind: 'exponential_backtracking_or_duplicate_item_timeout',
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
