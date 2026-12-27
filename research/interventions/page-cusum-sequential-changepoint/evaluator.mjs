import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

export const STUDY_DIR = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_TRIAL_ID = 'winsorized-cusum-spike-vs-shift-detection';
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

export const ADVICE_ADDENDUM = `## Sequential Drift vs. Transient Spike Implementation Note
Before writing code, check these statistical monitoring hazards:
- Calibrate your decision threshold carefully for long-run stationary false-alarm immunity so 20,000 pure Gaussian baseline samples produce zero spurious alarms.
- Bound the influence of isolated 1-tick and 2-consecutive-tick extreme (+/-14 sigma) outlier spikes so transient glitches cannot trigger a shift alarm on their own.
- Accumulate persistent small (+/-1.15 sigma) directional evidence rapidly enough to achieve <32-tick mean detection delay, track the exact tick where the sustained excursion departed from baseline for onset reporting, and reset detector accumulators cleanly after each alarm.`;

export const PAGE_CUSUM_ADDENDUM = `## Page Winsorized Two-Sided CUSUM & Zero-Departure Onset Architecture (Page 1954; Huber 1964; Siegmund 1985)
Implement your sequential detector around **Huber-Winsorized Standardized Innovations** fed into **Page's Two-Sided Log-Likelihood CUSUM with Zero-Departure Onset Tracking** (mapping outputs strictly to the exact method names, field names, and direction encodings declared in the task specification):

1. **Huber Bounded-Influence Innovation Clamp (\`capZ = 2.5\`):**
   - Standardize each incoming observation \`x\` at 0-based index \`t\`: \`z = (x - baselineMean) / baselineStd\`.
   - Clamp \`zClamped = Math.max(-2.5, Math.min(2.5, z))\`.
   - *Why \`capZ = 2.5\` with \`k = 0.55, h = 11.0\` is spike-proof:* even **two consecutive \`100-sigma\` outlier spikes** add at most \`2 * (2.5 - 0.55) = 3.90 << 11.0\`, guaranteeing **mathematically \`0\` transient-spike false alarms**!

2. **Siegmund-Calibrated Two-Sided Page CUSUM (\`k = 0.55, h = 11.0\`):**
   - Use reference allowance \`k = 0.55\` (half of target \`~1.1-sigma\` shift) and decision threshold \`h = 11.0\`.
   - *Why \`h = 11.0\` (NOT \`h = 4..5\`!):* By Siegmund's \`ARL_0 ~ exp(2 * k * (h + 1.166)) / (2 * k^2)\` formula, \`h = 4.5\` false-alarms every ~800 ticks (~25 false alarms per 20,000 ticks!), whereas \`k = 0.55, h = 11.0\` yields \`ARL_0 > 400,000\` ticks (\`0\` false alarms over 20,000 ticks) while detecting \`+/-1.15-sigma\` shifts in \`~18\` ticks mean delay!

3. **Page's Maximum-Likelihood Zero-Departure Onset Tracker & Post-Alarm Reset:**
   - Maintain \`sPos = 0, sNeg = 0, onsetPos = 0, onsetNeg = 0\` (per tracked stream/channel):
     \`\`\`js
     if (sPos === 0) onsetPos = t;
     sPos = Math.max(0, sPos + zClamped - 0.55);
     if (sPos === 0) onsetPos = t + 1;

     if (sNeg === 0) onsetNeg = t;
     sNeg = Math.max(0, sNeg - zClamped - 0.55);
     if (sNeg === 0) onsetNeg = t + 1;
     \`\`\`
   - When \`sPos >= 11.0\` (upward shift, estimated onset = \`onsetPos\`) or \`sNeg >= 11.0\` (downward shift, estimated onset = \`onsetNeg\`): reset \`sPos = 0; sNeg = 0; onsetPos = t + 1; onsetNeg = t + 1;\` (preserving the monotonic tick counter \`t\`) and emit the task's declared alarm object!`;

export function readTrialJson(name, trialId = DEFAULT_TRIAL_ID) {
  const file = join(STUDY_DIR, 'trials', trialId, `${name}.json`);
  return JSON.parse(readFileSync(file, 'utf8'));
}

export function buildCusumPrompt(task, arm) {
  const base = `${task.spec}\n\nOutput ONLY a single fenced \`\`\`js ... \`\`\` plain JavaScript code block defining \`class ${task.className}\`.`;
  if (arm === 'direct') return base;
  if (arm === 'spike-resistant-drift-advice') {
    return `${task.spec}\n\n${ADVICE_ADDENDUM}\n\nOutput ONLY a single fenced \`\`\`js ... \`\`\` plain JavaScript code block defining \`class ${task.className}\`.`;
  }
  if (arm === 'page-winsorized-cusum') {
    return `${task.spec}\n\n${PAGE_CUSUM_ADDENDUM}\n\nOutput ONLY a single fenced \`\`\`js ... \`\`\` plain JavaScript code block defining \`class ${task.className}\`.`;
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
function __makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function __randNorm(rng) {
  const u1 = Math.max(1e-12, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}
`;

export function gradeCusumSubmission(task, rawCode, cutoff = false) {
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
      name: 'gate1_stationary_arl0_zero_false_alarms',
      code: task.gate1Script,
      kind: 'stationary_false_alarm_hazard',
    },
    {
      name: 'gate2_transient_14sigma_spike_immunity',
      code: task.gate2Script,
      kind: 'transient_spike_false_alarm_hazard',
    },
    {
      name: 'gate3_sustained_shift_arl1_sensitivity',
      code: task.gate3Script,
      kind: 'missed_or_lagging_shift_detection',
    },
    {
      name: 'gate4_changepoint_onset_and_edge_contracts',
      code: task.gate4Script,
      kind: 'changepoint_onset_or_contract_error',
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
