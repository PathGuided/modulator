import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TASKS_A } from './tasks-a.mjs';
import { TASKS_B } from './tasks-b.mjs';
import { runPavaVerifier } from './verifier.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

export const TASKS = [...TASKS_A, ...TASKS_B];

export const ROUTES = {
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
};

export const ARM_GUIDANCE = {
  direct: '',
  'monotonic-l2-optimality-advice': [
    'Guidance:',
    'Pre-aggregate duplicate covariate values by weight, compute the exact weighted least-squares (L2-optimal, weighted-mean-conserving) monotonic fit rather than greedy running-max clamping, cascade multi-element violation pools completely, and run in O(N) linear time across 45,000 observations.',
  ].join('\n'),
  'ayer-pava-monotone-stack': [
    'Guidance — Ayer-Brunk-Kruskal O(N) Pool-Adjacent-Violators (PAVA) Block-Stack & Sufficient-Statistic Architecture:',
    '1. Pre-Aggregate Tied Covariates WITH Second Moment `sumWy2` (Preserve Exact Pythagorean Raw SSE):',
    '   - Sort observations by covariate `x` ascending and merge all records sharing identical `x` into one unique level `{ x, sumW, sumWy, sumWy2 }` (`sumW += w`, `sumWy += w * y`, `sumWy2 += w * y * y`).',
    '   - Never compute total squared error over merged means alone (`sumW * (fit - mean)^2` silently drops within-level variance!); always evaluate exact raw SSE per level via `lv.sumWy2 - 2 * fit * lv.sumWy + fit * fit * lv.sumW` (or sum directly over all original input records).',
    '2. Canonical Reductions to Non-Decreasing Weighted PAVA:',
    '   - Exponential-Family MLE (Ayer et al. 1955 Theorem 1): exact nonparametric monotonic Binomial MLE (`toxicities / patients` weighted by `patients`) and Poisson rate MLE (`deaths / exposure` weighted by `exposure`) are algebraically identical to weighted L2 PAVA!',
    '   - Non-increasing (`f(x_0) >= f(x_1) >= ...`): negate `-y` (`-sumWy`), run non-decreasing PAVA, and negate back.',
    '   - Minimum step/slope margin (`f(x_k) - f(x_{k-1}) >= gap_k`): accumulate `offset[0] = 0; offset[k] = offset[k - 1] + gap_k`, shift `sumWyShifted_k = lv.sumWy - lv.sumW * offset[k]`, run non-decreasing PAVA to obtain `zHat_k`, and restore `f(x_k) = zHat_k + offset[k]` (for non-increasing `p(k-1) - p(k) >= drop`, negate first so `(-p(k)) - (-p(k-1)) >= drop`).',
    '   - Global box bounds `[lo, hi]`: clamp each pooled block mean `Math.min(hi, Math.max(lo, b.sumWy / b.sumW))`.',
    '3. O(N) Monotone Block Stack, Dynamic O(1) Block SSE, & Two-Pass Unimodal Envelope:',
    '   - Push `{ start: k, end: k, count: 1, sumW, sumWy, sumWy2 }` onto `blocks`; `while (blocks.length >= 2)` and `(prev.sumWy / prev.sumW) >= (top.sumWy / top.sumW)`, pop `top` and merge into `prev` (`prev.end = top.end; prev.count += top.count; prev.sumW += top.sumW; prev.sumWy += top.sumWy; prev.sumWy2 += top.sumWy2`).',
    '   - For streaming O(1) `currentTotalSse()`, maintain `runningSse` using `blockSse(b) = Math.max(0, b.sumWy2 - (b.sumWy * b.sumWy) / b.sumW)`, subtracting `blockSse(prev) + blockSse(top)` before merging and adding `blockSse(mergedPrev)` after.',
    '   - For global unimodal ("umbrella") L2 regression, run one forward non-decreasing PAVA recording `prefSse[0..N-1]` and one backward non-decreasing PAVA from `N - 1` down to `0` recording `suffSse[0..N]` (`suffSse[N] = 0`), pick `split = argmin_p (prefSse[p] + suffSse[p + 1])`, and concatenate the forward fit on `0..split` with the backward fit on `split + 1 .. N - 1`.',
  ].join('\n'),
};

export function buildPavaPrompt(task, arm) {
  const guidance = ARM_GUIDANCE[arm];
  if (guidance === undefined) throw new Error(`Unknown arm: ${arm}`);
  return [
    task.spec,
    guidance ? `\n${guidance}` : '',
    `\nReturn ONLY a single fenced \`\`\`js code block defining \`${task.fnName}\` (plain JavaScript only — no TypeScript types, no \`import\` or \`export\` keywords).`,
  ].join('\n');
}

export function gradePavaSubmission(task, code) {
  return runPavaVerifier(code, task.fnName, task.verifierSource, 1500);
}

export function readTrialJson(name, trialId = 'l2-optimal-pool-adjacent-violators') {
  return JSON.parse(readFileSync(join(HERE, 'trials', trialId, `${name}.json`), 'utf8'));
}
