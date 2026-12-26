import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

export const STUDY_DIR = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_TRIAL_ID = 'hybrid-logical-clock-skew-and-causality';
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

export const ADVICE_ADDENDUM = `## Clock Skew & Causal Consistency Implementation Note
Before writing code, check these distributed time hazards:
- Preserve strict happens-before ordering across ahead peer clocks (+350ms skew) and sudden local NTP backward clock steps (-500ms) so causal replies and updates always supersede earlier events.
- Do not let high-rate same-millisecond bursts (thousands of events at the same physical millisecond) artificially inflate physical millisecond timestamps into the future or break physical as-of snapshots, windows, and TTLs.
- Reject incoming remote events or batches whose physical clock exceeds the allowed drift limit before mutating any local clock or replica state.`;

export const KULKARNI_HLC_ADDENDUM = `## Kulkarni 4-Case Hybrid Logical Clock (HLC) Invariant (Kulkarni et al., OPODIS 2014)
Model every causal-physical timestamp around an explicit **Hybrid Logical Clock 3-tuple \`(pt, lc, nodeId)\`** (mapped to the task's exact wire stamp field names if specified, or \`{ pt, lc, nodeId }\` on internal replicated packets), ordered lexicographically by \`(pt, lc, nodeId)\`:

1. **Separate Physical Ceiling \`pt\` from Logical Sub-Millisecond Counter \`lc\`:**
   - Initialize \`this.pt = -1\` and \`this.lc = 0\`. Never add \`+1\` to the physical millisecond ceiling \`pt\`! \`pt\` tracks only \`max(seenValidPhysicalClocks)\`, so even 4,000 events in 1 physical millisecond keep \`pt === nowMs\` (zero artificial future drift!).

2. **Local Event Update at Physical Reading \`nowMs\`:**
   \`\`\`js
   const prevPt = this.pt;
   const nextPt = Math.max(prevPt, nowMs);
   this.lc = nextPt === prevPt ? this.lc + 1 : 0;
   this.pt = nextPt;
   // Emit stamp (this.pt, this.lc, this.nodeId)
   \`\`\`

3. **Remote Event / Batch Receive \`(mPt, mLc)\` at Physical Reading \`nowMs\`:**
   - **Pre-Mutation Drift Shield:** First validate \`if (mPt - nowMs > this.maxDriftMs) throw new Error(...)\` (for a batch, validate EVERY item in the batch before mutating \`this.pt\`, \`this.lc\`, or store state!).
   - **Exact 4-Case Kulkarni \`(pt, lc)\` Partition:**
     \`\`\`js
     const prevPt = this.pt;
     const nextPt = Math.max(prevPt, mPt, nowMs);
     if (nextPt === prevPt && nextPt === mPt) {
       this.lc = Math.max(this.lc, mLc) + 1; // Case 1: 2-way or 3-way tie at ceiling
     } else if (nextPt === prevPt) {
       this.lc = this.lc + 1;                // Case 2: local ceiling leads (do NOT copy stale mLc)
     } else if (nextPt === mPt) {
       this.lc = mLc + 1;                    // Case 3: ahead peer leads (do NOT leak stale local lc)
     } else {
       this.lc = 0;                          // Case 4: nowMs strictly exceeds both prevPt and mPt
     }
     this.pt = nextPt;
     \`\`\`

4. **Consistent Physical Snapshots, Windows & TTLs:**
   - Evaluate physical cutoffs (\`asOf\`, \`[loMs, hiMs]\`, compaction, TTL expiry, scheduled activation) strictly against the event's \`pt\` field, while ordering events and resolving Last-Writer-Wins state lexicographically by \`(pt, lc, nodeId)\`. Because \`cause -> effect\` implies \`pt(cause) <= pt(effect)\`, every physical \`pt <= cutoffMs\` snapshot is automatically a causally consistent prefix!`;

export function readTrialJson(name, trialId = DEFAULT_TRIAL_ID) {
  const file = join(STUDY_DIR, 'trials', trialId, `${name}.json`);
  return JSON.parse(readFileSync(file, 'utf8'));
}

export function buildKulkarniHlcPrompt(task, arm) {
  const base = `${task.spec}\n\nOutput ONLY a single fenced \`\`\`js ... \`\`\` code block defining \`class ${task.className}\`.`;
  if (arm === 'direct') return base;
  if (arm === 'clock-skew-causality-advice') {
    return `${task.spec}\n\n${ADVICE_ADDENDUM}\n\nOutput ONLY a single fenced \`\`\`js ... \`\`\` code block defining \`class ${task.className}\`.`;
  }
  if (arm === 'kulkarni-hlc-four-case') {
    return `${task.spec}\n\n${KULKARNI_HLC_ADDENDUM}\n\nOutput ONLY a single fenced \`\`\`js ... \`\`\` code block defining \`class ${task.className}\`.`;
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

export function gradeKulkarniHlcSubmission(task, rawCode, cutoff = false) {
  if (cutoff) {
    return {
      pass: false,
      mark: 'C',
      probesPassed: 0,
      failureKind: 'length_cutoff',
      detail: 'max_tokens cutoff',
    };
  }
  if (!rawCode || !String(rawCode).trim()) {
    return {
      pass: false,
      mark: 'I',
      probesPassed: 0,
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
      probesPassed: 0,
      failureKind: 'compile_or_syntax_error',
      detail: String(err?.message || err).slice(0, 140),
    };
  }

  if (typeof Cls !== 'function') {
    return {
      pass: false,
      mark: 'I',
      probesPassed: 0,
      failureKind: 'missing_exported_class',
      detail: `Expected class ${task.className}`,
    };
  }

  ctx.__CandidateClass = Cls;
  vm.runInContext(DEEP_EQUAL_HELPER, ctx, { timeout: 100 });

  const probes = [
    {
      name: 'probe1_burst_no_physical_runaway',
      code: task.probe1Script,
      kind: 'physical_time_runaway_hazard',
    },
    {
      name: 'probe2_skew_and_ntp_causality',
      code: task.probe2Script,
      kind: 'causal_monotonicity_or_ahead_peer_hazard',
    },
    {
      name: 'probe3_four_case_tie_and_epoch_isolation',
      code: task.probe3Script,
      kind: 'four_case_lc_tie_or_epoch_leak_hazard',
    },
    {
      name: 'probe4_rogue_future_drift_shield',
      code: task.probe4Script,
      kind: 'unbounded_future_drift_hazard',
    },
  ];

  let probesPassed = 0;
  for (const p of probes) {
    try {
      const outcome = vm.runInContext(`(() => {\n${p.code}\n})()`, ctx, { timeout: 400 });
      if (outcome !== 'ok') {
        return {
          pass: false,
          mark: 'F',
          probesPassed,
          failureKind: p.kind,
          detail: `${p.name}: ${String(outcome).slice(0, 140)}`,
        };
      }
      probesPassed++;
    } catch (err) {
      const msg = String(err?.message || err);
      const isTimeout = /timed out/i.test(msg);
      return {
        pass: false,
        mark: 'F',
        probesPassed,
        failureKind: isTimeout ? 'timeout_or_runtime_crash' : p.kind,
        detail: `${p.name} threw: ${msg.slice(0, 140)}`,
      };
    }
  }

  return {
    pass: true,
    mark: 'P',
    probesPassed: 4,
    failureKind: null,
    detail: 'ok',
  };
}
