import { readFileSync } from 'node:fs';
import { evaluateWaterfillingCandidate } from './verifier.mjs';
import { TASKS_A } from './tasks-a.mjs';
import { TASKS_B } from './tasks-b.mjs';

export const ROUTES = {
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
};

export const TASKS = [...TASKS_A, ...TASKS_B];

export const ALLOCATION_INVARIANTS_ADVICE =
  'Ensure total allocated units equal available supply up to total capacity without stranding unused budget, never exceed any individual or group cap, respect minimum floors, and break remainder ties deterministically.';

export const PROGRESSIVE_WATERFILLING_LOOP_RULE = [
  'Structure constrained allocation using iterative progressive water-filling (Bertsekas & Gallager 1987; Moulin 2003):',
  '1. **Effective Bounds & Two-Regime Floor Initialization:** Clamp inactive/ineligible items to `cap = 0`, set `effFloor_i = Math.min(floor_i, effCap_i)` (locking `weight === 0` items to `effCap_i = effFloor_i` above floor). If available supply `S < sum(effFloor_i)`, run the water-filling loop from `x_i = 0` with unit weights `w_i = 1` and individual ceilings `effFloor_i`; otherwise initialize `x_i = effFloor_i`, deduct `effFloor_i` from `S` and from any group headroom `grpRem[g]`, and run the water-filling loop over remaining headroom `indRem_i = effCap_i - effFloor_i` with weights `w_i`.',
  '2. **Parametric Bottleneck-Ratio Freezing Loop (`<= N + |G|` exact waves):** Never use 1-pass or 2-pass `Math.min(cap, share)` clamping. While `rem > 1e-12` and the active set `U = { i : indRem_i > 1e-11 && w_i > 0 && (!groupCaps || grpRem[g(i)] > 1e-11) }` is non-empty, compute `alpha = Math.min(rem / sum_{i in U} w_i, min_{i in U}(indRem_i / w_i), min_{g}(grpRem[g] / sum_{i in U cap g} w_i))`; advance every `i in U` by `inc = alpha * w_i` (`x_i += inc`, `indRem_i -= inc`, `grpRem[g] -= inc`, `rem -= inc`), filter saturated items/groups out of `U`, and repeat.',
  '3. **Unsaturated-Only Largest-Remainder Integer Rounding:** Snap converged `x_i` within `1e-9` of an integer (`Math.abs(x_i - Math.round(x_i)) < 1e-9 ? Math.round(x_i) : x_i`), take `intX_i = Math.floor(snapped_i)`, and distribute `need = Math.round(sum(x_i)) - sum(intX_i)` single `+1` units strictly among participants satisfying `intX_i < phaseCeil_i` (and `grpIntSum[g] < groupCap[g]` when group caps exist), sorted by `(snapped_i - intX_i)` descending (tolerance `1e-9`), then the specified weight tie-breaker descending, then ID ascending.',
].join('\n');

export function buildWaterfillingPrompt(task, arm) {
  const lines = [
    `Implement \`${task.fnName}\` in JavaScript satisfying every requirement below.`,
    'Keep internal reasoning concise and emit complete, self-contained standard JavaScript.',
    `Return ONLY a single fenced \`\`\`js ... \`\`\` code block containing \`${task.fnName}\` (no prose before or after).`,
    '',
    '### Specification',
    task.spec,
  ];
  if (arm === 'allocation-invariants-advice') {
    lines.push('', '### Allocation Guidance', ALLOCATION_INVARIANTS_ADVICE);
  } else if (arm === 'progressive-waterfilling-loop') {
    lines.push('', '### Progressive Water-Filling Architecture', PROGRESSIVE_WATERFILLING_LOOP_RULE);
  } else if (arm !== 'direct') {
    throw new Error(`Unknown arm ${arm}`);
  }
  return lines.join('\n');
}

export function gradeWaterfillingSubmission(task, code) {
  return evaluateWaterfillingCandidate(code, task.fnName, task.verifierSource, 500);
}

export function readTrialJson(name, trialId = 'progressive-capped-fair-allocation') {
  return JSON.parse(
    readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8')
  );
}
