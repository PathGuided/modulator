import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

export const STUDY_DIR = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_TRIAL_ID = 'dictionary-automaton-and-chunk-streaming';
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
  'You are implementing a self-contained JavaScript module in Node.js v24. Keep any internal thinking brief (< 3,500 tokens) and output ONLY a single fenced ```js ... ``` code block defining the requested class, with no prose outside the fence and no external imports.';

export const ADVICE_ADDENDUM = `## Multi-Pattern Streaming Implementation Note
Before writing code, check these multi-pattern streaming hazards:
- Avoid O(K * N) per-pattern string scans or naive regular-expression alternations that degrade across thousands of long shared-prefix dictionary patterns on 50,000-character streams.
- Report or account for all overlapping, prefix, suffix, and nested internal substring matches accurately according to the specification.
- Preserve exact match behavior and global stream offsets across arbitrary 1-character / 1-byte or multi-character chunk splits without dropping cross-boundary matches or double-counting.`;

function outputClosureGuidance(traversal) {
  return `## Aho-Corasick Failure & Output-Closure Automaton Architecture (Aho & Corasick 1975)
Structure your compiled dictionary and chunked stream cursor around an explicit **Aho-Corasick Trie with BFS Failure Links and Dictionary-Suffix Output Closure**:

1. **Prefix Trie Construction:**
   - Insert every normalized non-empty dictionary pattern into an explicit trie rooted at state \`0\` (e.g. \`nodes[u].next\` as a \`Map\` or fixed byte table, \`nodes[u].ownOutputs\` storing the pattern metadata terminating at \`u\`, plus \`nodes[u].depth\`).

2. **BFS Level-Order \`fail\` and \`dictLink\` (Output-Suffix) Closure:**
   - Initialize \`fail[0] = 0\`, \`dictLink[0] = 0\`, and enqueue every direct child \`c\` of root \`0\` with \`fail[c] = 0\` and \`dictLink[c] = 0\`.
   - Process the BFS queue in strict breadth-first order: on popping state \`u\`, for each outgoing transition \`(sym, v)\` of \`u\`:
     - Walk \`f = fail[u]\` via \`f = fail[f]\` while \`f !== 0 && !hasNext(f, sym)\`, then set \`fail[v] = hasNext(f, sym) ? getNext(f, sym) : 0\`.
     - Set **\`dictLink[v] = nodes[fail[v]].ownOutputs.length > 0 ? fail[v] : dictLink[fail[v]]\`** (or materialize \`outputs[v] = [...ownOutputs[v], ...outputs[fail[v]]]\`).
     - *Why \`dictLink\` is mandatory:* when scanning \`"abcde"\` against \`["abcdef", "bcd"]\`, the automaton steps \`0 -> a -> b -> c -> d -> e\` along \`"abcdef"\` without taking a failure transition at \`'d'\`; walking \`dictLink\` at \`'d'\` is what surfaces the internal substring match \`"bcd"\` in O(1) per match!

3. **Persistent Chunk-Invariant Stream Cursor \`(state, globalOffset)\`:**
   - Across arbitrary \`pushChunk\` splits, persist \`this.state\` and \`this.globalOffset\` on the instance (never split or re-scan old chunks from scratch):
   - For each incoming character/byte \`sym\`: advance \`while (state !== 0 && !hasNext(state, sym)) state = fail[state]; if (hasNext(state, sym)) state = getNext(state, sym); globalOffset++;\`, then traverse ${traversal} to visit every pattern ending at \`globalOffset\` in strict \`O(N + sum(|P|) + matches)\` time.
   - For deferred right-boundary or leftmost-longest tasks, keep only the minimal pending lookahead buffer alongside the automaton state and flush deterministically at stream end.`;
}

export const AHO_CORASICK_ADDENDUM = outputClosureGuidance(
  `\`for (let hit = ownOutputs[state].length ? state : dictLink[state]; hit !== 0; hit = dictLink[hit])\``,
);

// Replay only. The first alternative loops forever on a terminal state.
const TRIAL_ADDENDUM = outputClosureGuidance(
  `\`for (let hit = state; hit !== 0; hit = (hit === state ? (ownOutputs[state].length ? state : dictLink[state]) : dictLink[hit]))\` (or iterate \`for (let hit = ownOutputs[state].length ? state : dictLink[state]; hit !== 0; hit = dictLink[hit])\`)`,
);

export function readTrialJson(name, trialId = DEFAULT_TRIAL_ID) {
  const file = join(STUDY_DIR, 'trials', trialId, `${name}.json`);
  return JSON.parse(readFileSync(file, 'utf8'));
}

export function buildAhoCorasickPrompt(task, arm, { replayTrial = false } = {}) {
  const base = `${task.spec}\n\nOutput ONLY a single fenced \`\`\`js ... \`\`\` code block defining \`class ${task.className}\`.`;
  if (arm === 'direct') return base;
  if (arm === 'multipattern-streaming-advice') {
    return `${task.spec}\n\n${ADVICE_ADDENDUM}\n\nOutput ONLY a single fenced \`\`\`js ... \`\`\` code block defining \`class ${task.className}\`.`;
  }
  if (arm === 'aho-corasick-output-closure') {
    return `${task.spec}\n\n${replayTrial ? TRIAL_ADDENDUM : AHO_CORASICK_ADDENDUM}\n\nOutput ONLY a single fenced \`\`\`js ... \`\`\` code block defining \`class ${task.className}\`.`;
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

export function gradeAhoCorasickSubmission(task, rawCode, cutoff = false, { replayTrial = false } = {}) {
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
      { timeout: 300 },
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
  vm.runInContext(DEEP_EQUAL_HELPER, ctx, { timeout: 100 });

  const gates = [
    {
      name: 'gate1_overlap_closure',
      code: task.gate1Script,
      timeout: 300,
      kind: 'missing_output_closure_or_overlap',
    },
    {
      name: 'gate2_chunk_streaming',
      code: task.gate2Script,
      timeout: 300,
      kind: 'chunk_boundary_split_hazard',
    },
    {
      name: 'gate3_scale_2500x50000',
      code: replayTrial ? (task.trialGate3Script ?? task.gate3Script) : task.gate3Script,
      timeout: 350,
      kind: 'scale_timeout_or_quadratic_blowup',
    },
  ];

  let gatesPassed = 0;
  for (const g of gates) {
    try {
      const outcome = vm.runInContext(`(() => {\n${g.code}\n})()`, ctx, { timeout: g.timeout });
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
        failureKind:
          g.name === 'gate3_scale_2500x50000'
            ? 'scale_timeout_or_quadratic_blowup'
            : isTimeout
              ? 'infinite_loop_or_runtime_crash'
              : g.kind,
        detail: `${g.name} threw: ${msg.slice(0, 140)}`,
      };
    }
  }

  return {
    pass: true,
    mark: 'P',
    gatesPassed: 3,
    failureKind: null,
    detail: 'ok',
  };
}
