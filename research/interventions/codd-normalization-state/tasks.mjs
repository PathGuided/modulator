import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { isDeepStrictEqual } from 'node:util';
import { TASKS_A } from './tasks-a.mjs';
import { TASKS_B } from './tasks-b.mjs';

export const ROUTES = {
  ember: ['meta/muse-ember-1.1', 'meta', 'Meta'],
  hy: ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
  deepseek: ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference'],
  nano: ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
};

export const ARMS = ['direct', 'synchronize-caches-advice', 'codd-3nf-projection'];

export const ARM_GUIDANCE = {
  direct: '',
  'synchronize-caches-advice':
    'Maintain strict state consistency: whenever any record is inserted, resized, transferred, expired, or cancelled, audit and update every affected counter, summary balance, and secondary lookup table together.',
  'codd-3nf-projection':
    'Eliminate Codd update and deletion anomalies by forbidding redundant derived state: store each ground-truth fact in exactly ONE canonical primary collection (3NF/BCNF) with zero cached aggregate counters, running balances, or duplicate status maps, and compute all totals, availability checks, and filtered views dynamically via pure read-time query helpers over the primary collection.',
};

export const TASKS = [...TASKS_A, ...TASKS_B];
export const TASK_BY_ID = new Map(TASKS.map(t => [t.id, t]));

export function buildCoddPrompt(taskId, arm) {
  const task = TASK_BY_ID.get(taskId);
  if (!task) throw new Error(`Unknown task ${taskId}`);
  if (!ARMS.includes(arm)) throw new Error(`Unknown arm ${arm}`);

  const guidance = ARM_GUIDANCE[arm];
  const parts = [
    `Complete and return \`${task.fnName}\` in JavaScript satisfying every v1 and v2 requirement below.`,
    'Keep internal reasoning concise and emit the complete self-contained factory function.',
  ];
  if (guidance) {
    parts.push('', guidance);
  }
  parts.push(
    '',
    `Return ONLY a single fenced \`\`\`js ... \`\`\` code block containing \`${task.fnName}\` (no prose before or after).`,
    '',
    '### Specification',
    task.spec,
    '',
    '### Existing v1 Module',
    '```js',
    task.starterCode.trim(),
    '```',
  );
  return parts.join('\n');
}

export function extractSubmittedJs(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  const blocks = [...raw.matchAll(/```(?:js|javascript|mjs)?\s*\n([\s\S]*?)```/gi)].map(m => m[1].trim());
  for (let i = blocks.length - 1; i >= 0; i--) {
    if (/\bfunction\b|=>/.test(blocks[i])) return blocks[i];
  }
  if (blocks.length > 0) return blocks[blocks.length - 1];
  if (/\bfunction\s+[A-Za-z0-9_$]+\s*\(/.test(raw)) return raw;
  return null;
}

export function executeWorkload(code, fnName, initArgs, workload) {
  const clean = String(code).replace(/^export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm, '');
  const ctx = vm.createContext({
    Math,
    Map,
    Set,
    Object,
    Array,
    Number,
    String,
    Boolean,
    Error,
    TypeError,
    RangeError,
  });
  vm.runInContext(`${clean}\nthis.__factory = typeof ${fnName} === 'function' ? ${fnName} : null;`, ctx, { timeout: 2500 });
  if (typeof ctx.__factory !== 'function') {
    throw new Error(`Missing factory function ${fnName}`);
  }
  const instance = ctx.__factory(...initArgs);
  const outputs = [];
  for (let i = 0; i < workload.length; i++) {
    const [method, args] = workload[i];
    if (typeof instance[method] !== 'function') {
      throw new Error(`Missing method ${method} at step ${i}`);
    }
    const val = instance[method](...args);
    outputs.push(val === undefined ? null : JSON.parse(JSON.stringify(val)));
  }
  return outputs;
}

// Heuristic static check of whether submitted code normalized away cached counters or kept mutable denormalized caches
export function usesDenormalizedCaches(code) {
  const src = String(code ?? '');
  return /\bactiveTagMap\b|\bacctRecSet\b|\.appliedCost\b/.test(src);
}

export function gradeCoddSubmission(taskId, rawText, cutoff = false) {
  if (cutoff) return { mark: 'C', failureKind: 'cutoff' };
  const task = TASK_BY_ID.get(taskId);
  if (!task) throw new Error(`Unknown task ${taskId}`);

  const code = extractSubmittedJs(rawText);
  if (!code) return { mark: 'I', failureKind: 'invalid_no_code' };

  const keptCaches = usesDenormalizedCaches(code);

  const workloads = [task.oracleWorkload, task.secondaryWorkload];
  for (let w = 0; w < workloads.length; w++) {
    const wl = workloads[w];
    const expected = executeWorkload(task.oracleCode, task.fnName, task.initArgs, wl);
    let actual;
    try {
      actual = executeWorkload(code, task.fnName, task.initArgs, wl);
    } catch {
      return { mark: 'F', failureKind: 'runtime_error', keptCaches, failedStep: -1 };
    }

    for (let i = 0; i < expected.length; i++) {
      if (!isDeepStrictEqual(actual[i], expected[i])) {
        const opName = wl[i][0];
        const isSummaryDrift = /Summary|Report|Stats|Digest|Billing|Ledger|Utilization|Metrics|Status|By/.test(opName);
        return {
          mark: 'F',
          failureKind: isSummaryDrift ? 'codd_summary_or_index_drift' : 'codd_constraint_guard_drift',
          keptCaches,
          failedWorkload: w,
          failedStep: i,
        };
      }
    }
  }

  return { mark: 'P', failureKind: null, keptCaches };
}

export function readTrialJson(name, trialId = 'codd-3nf') {
  return JSON.parse(readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8'));
}
