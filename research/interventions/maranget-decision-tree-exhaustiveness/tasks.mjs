import { readFileSync } from 'node:fs';
import { evaluateExhaustiveMatrix } from './verifier.mjs';
import { TASKS_A } from './tasks-a.mjs';
import { TASKS_B } from './tasks-b.mjs';

export const ROUTES = {
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
};

export const TASKS = [...TASKS_A, ...TASKS_B];

export const BRANCH_COMPLETENESS_ADVICE =
  'Check all combinations of input variants and edge cases carefully so no branch is shadowed, missed, or returns incomplete fields.';

export const MARANGET_SPECIFICITY_TOTALITY_RULE = [
  'Structure multi-axis discriminated-variant dispatch using Maranget pattern-matrix specificity ordering (Maranget 2007) and total SSA phi-join record construction (Cytron et al. 1991):',
  '1. **Total SSA Phi-Join Output Constructor (`makeResult(fields)`):** Define a single `makeResult` constructor at the top of the function that populates every required output key with its canonical default (`0`, `false`, `null`, or `[]`) and computes any cross-cutting invariant output fields directly from the input object in one single place. Route EVERY return path (including early aborts, carve-outs, and post-modifier overrides) through `makeResult(...)`; never return partial ad-hoc object literals or mutate uninitialized `let` variables across nested `if` blocks.',
  '2. **Decreasing-Specificity Guard Lattice (`Rank 4 -> Rank 3 -> Rank 2 -> Rank 1`):** Before coding branches, scan all specification sections for cross-subsystem exceptions ("except when...", "supersedes...", "carve-out"). Order primary clauses strictly from most-constrained multi-axis / sub-payload specializations (`Rank 4` and `Rank 3` overrides) down to `Rank 2` interactions and `Rank 1` base policies so no broad 1-axis or 2-axis wildcard ever precedes and shadows a narrower exception.',
  '3. **Exhaustive Sub-Variant Partition & Explicit Post-Modifier Phase:** Whenever matching a discriminated variant tag (`x.tag === "..."`) with boolean or range sub-fields, partition all sub-field cases exhaustively (`if / else`) with an explicit terminal `throw new Error("Unreachable variant")` guard on primary selection, then apply any post-primary modifiers sequentially in a separate second phase on the constructed `res` object.',
].join('\n');

export function buildMarangetPrompt(task, arm) {
  const lines = [
    `Implement \`${task.fnName}\` in JavaScript satisfying every requirement below.`,
    'Keep internal reasoning concise and emit complete, self-contained standard JavaScript.',
    `Return ONLY a single fenced \`\`\`js ... \`\`\` code block containing \`${task.fnName}\` (no prose before or after).`,
    '',
    '### Specification',
    task.spec,
  ];
  if (arm === 'branch-completeness-advice') {
    lines.push('', '### Completeness Guidance', BRANCH_COMPLETENESS_ADVICE);
  } else if (arm === 'maranget-specificity-totality') {
    lines.push('', '### Maranget Specificity & Phi-Totality Architecture', MARANGET_SPECIFICITY_TOTALITY_RULE);
  } else if (arm !== 'direct') {
    throw new Error(`Unknown arm ${arm}`);
  }
  return lines.join('\n');
}

export function gradeMarangetSubmission(task, code) {
  return evaluateExhaustiveMatrix(
    code,
    task.fnName,
    {
      oracleFnSource: task.oracleCode,
      axes: task.axes,
      requiredKeys: task.requiredKeys,
    },
    500
  );
}

export function readTrialJson(name, trialId = 'pattern-matrix-totality-and-subsumption') {
  return JSON.parse(
    readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8')
  );
}
