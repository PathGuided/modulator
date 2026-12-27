import { readFileSync } from 'node:fs';
import { evaluateNumericalCandidate } from './verifier.mjs';
import { TASKS_A } from './tasks-a.mjs';
import { TASKS_B } from './tasks-b.mjs';

export const ROUTES = {
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
};

export const TASKS = [...TASKS_A, ...TASKS_B];

export const NUMERICAL_STABILITY_ADVICE =
  'Guard carefully against IEEE-754 floating-point overflow, underflow, catastrophic cancellation, NaN/Infinity, and precision loss on extreme magnitudes or large constant offsets.';

export const KAHAN_WELFORD_LSE_CONDITIONING_RULE = [
  'Apply these four IEEE-754 numerical conditioning transforms across every calculation (Kahan 1965; Welford 1962; Higham 2002):',
  '1. **Welford / Chan / Pébay Centered Recurrences:** Never compute variance, covariance, or EWMA variance via uncentered `sumSq - n * mean^2` or `E[X^2] - mu^2`. Update centered deviations `delta = x - mean; mean += delta / n; M2 += delta * (x - mean)` (for weighted streams: `r = w / nextW; meanX += r * dx; meanY += r * dy; Cxy += w * dx * (y - meanY)`; for EWMA: `diff = x - mean; incr = alpha * diff; mean += incr; variance = Math.max(0, (1 - alpha) * (variance + diff * incr))`), combine parallel chunks via `delta = meanB - meanA` (`M2 += other.M2 + delta * delta * (nA * nB / (nA + nB))`, guarding `nA === 0` or `nB === 0`), and clamp tiny negative roundoff `Math.max(0, var)` only after centered accumulation.',
  '2. **Neumaier Compensated Summation:** Accumulate running sums, inner products, and residuals with Neumaier compensation (`t = sum + x; comp += Math.abs(sum) >= Math.abs(x) ? (sum - t) + x : (x - t) + sum; sum = t; total = sum + comp`, folding `-targetRhs` into the compensated accumulator for residuals) so mixed-order `|x| >> |sum|` and `|sum| >> |x|` terms never lose low-order bits.',
  '3. **Max-Shifted Log-Sum-Exp & Log-Domain Divergences:** Never evaluate raw `Math.exp(z)` or `Math.log(q_i)` directly on probabilities that can underflow `Float64`. Find `m = max` over active finite log-weights (handling `m === -Infinity` cleanly), compute `lse = m + Math.log(sum(Math.exp(z_i - m)))`, `p_i = Math.exp(z_i - lse)`, and evaluate cross-entropy / KL / binary cross-entropy directly from log-probabilities `logP_i = zP_i - lseP`, `logQ_i = zQ_i - lseQ`, and `Math.max(z, 0) - z * label + Math.log1p(Math.exp(-Math.abs(z)))` (skipping `p_i === 0` terms so `0 * (-Infinity)` never yields `NaN`).',
  '4. **Scale-Normalized & Cancellation-Free Primitives:** Pre-scale vectors and quadratic coefficients by `maxAbs = max_i |v_i|` before squaring (`norm = maxAbs * sqrt(sum((v_i / maxAbs)^2))`, `logNorm = Math.log(maxAbs) + Math.log(unitNorm)`, `(u/maxU) . (v/maxV)`), use `Math.log1p` and `Math.expm1` for small rates (`Math.expm1(steps * Math.log1p(r))`, and for `ln(1 - exp(-x))` use `x <= Math.LN2 ? Math.log(-Math.expm1(-x)) : Math.log1p(-Math.exp(-x))`), and solve quadratics via the Citardauq formula `q = -0.5 * (b + (b >= 0 ? sqrtD : -sqrtD)); r1 = q / a; r2 = c / q`.',
].join('\n');

export function buildNumericalPrompt(task, arm) {
  const lines = [
    `Implement ${task.exports.map(e => `\`${e}\``).join(' and ')} in JavaScript satisfying every requirement below.`,
    'Keep internal reasoning concise and emit complete, self-contained standard JavaScript.',
    'Return ONLY a single fenced ```js ... ``` code block (no prose before or after).',
    '',
    '### Specification',
    task.spec,
  ];
  if (arm === 'numerical-stability-advice') {
    lines.push('', '### Numerical Guidance', NUMERICAL_STABILITY_ADVICE);
  } else if (arm === 'kahan-welford-lse-conditioning') {
    lines.push('', '### IEEE-754 Numerical Conditioning Basis', KAHAN_WELFORD_LSE_CONDITIONING_RULE);
  } else if (arm !== 'direct') {
    throw new Error(`Unknown arm ${arm}`);
  }
  return lines.join('\n');
}

export function gradeNumericalSubmission(task, code) {
  return evaluateNumericalCandidate(code, task.exports, task.verifierSource, 800);
}

export function readTrialJson(name, trialId = 'ieee754-numerical-conditioning') {
  return JSON.parse(
    readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8')
  );
}
