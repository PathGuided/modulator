import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TASKS_A } from './tasks-a.mjs';
import { TASKS_B } from './tasks-b.mjs';
import { runPrattVerifier } from './verifier.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

export const TASKS = [...TASKS_A, ...TASKS_B];

export const ROUTES = {
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
};

export const ARM_GUIDANCE = {
  direct: '',
  'constraint-feasibility-advice': [
    'Guidance:',
    'Handle coupled minimum and maximum relative bounds, equalities, pinned anchors, and disconnected variable groups accurately—accept feasible two-way bounded windows while detecting unsatisfiable contradictory cycles without infinite loops.',
  ].join('\n'),
  'pratt-supersource-bellman-potentials': [
    'Guidance — Pratt Difference-Constraint Potential Graph & Super-Source Bellman-Ford Architecture:',
    '1. Canonicalize Every Constraint to `x[v] - x[u] <= w` as Directed Edge `u -> v` of Weight `w` (Never Run Topological Sort):',
    '   - Two-way bounded windows `[minDiff, maxDiff]` and equalities intentionally create non-negative cycles (`maxDiff - minDiff >= 0`); never reject graphs via DAG / topological-sort cycle checks.',
    '   - Upper difference `x[v] - x[u] <= maxDiff` -> add edge `u -> v` with weight `maxDiff` (for FX multiplicative bounds `minR <= exp(p[v] - p[u]) <= maxR`, take `Math.log` first).',
    '   - Lower difference `x[v] - x[u] >= minDiff` -> rewrite as `x[u] - x[v] <= -minDiff` and add edge `v -> u` with weight `-minDiff`.',
    '   - Equality `x[v] - x[u] === offset` -> add BOTH `u -> v` (`+offset`) and `v -> u` (`-offset`).',
    '   - Introduce virtual reference vertex `REF = N` representing `0`: encode `x[v] <= hi` as `REF -> v` (`+hi`), `x[v] >= lo` (including `x[v] >= 0`) as `v -> REF` (`-lo`), and pinned `x[anchor] === 0` as both `REF -> anchor (0)` and `anchor -> REF (0)`.',
    '2. Stage A — Universal Super-Source Negative-Cycle Check & Exact Witness Extraction:',
    '   - Initialize `pot = new Float64Array(V)` (`V = N + 1` or `N`) to `0` for EVERY vertex (`pot.fill(0)` — never `+Infinity`, so disconnected components are checked simultaneously!) and `pred = new Int32Array(V).fill(-1)`.',
    '   - Run `V` relaxation sweeps (`0 .. V - 1`): whenever `pot[u] + w < pot[v] - 1e-10`, update `pot[v] = pot[u] + w`, `pred[v] = u`, and record `lastRelaxed = v`.',
    '   - If `lastRelaxed !== -1` on the final sweep (`sweep === V - 1`), the system is INFEASIBLE: step `cur = pred[cur]` backward `V` times from `lastRelaxed` to guarantee `cur` lies strictly inside a negative cycle, then walk `pred` until a vertex repeats (omitting virtual `REF`) to return the exact distinct witness IDs.',
    '3. Stage B — Exact Anchored, Component-Shifted, Earliest, and Latest Potentials:',
    '   - Feasible anchored assignment: find undirected connected components; shift every vertex `v` in `REF`\'s undirected component by `-pot[REF]` (`x[v] = pot[v] - pot[REF]`, guaranteeing `x[REF] = 0` and finite values even for nodes with only outgoing edges to `REF`), and shift each disconnected component to its specified baseline (e.g. `min === 0` or lexicographic first `=== 0`).',
    '   - Componentwise MAXIMUM (latest) values relative to anchor `R`: run `V - 1` shortest-path sweeps from `dMax[R] = 0` (`+Infinity` elsewhere) along forward `<=` edges `(u -> v, w)` (`latest[v] = dMax[v]`).',
    '   - Componentwise MINIMUM (earliest) values relative to anchor `R` (or `REF` with `x[i] >= 0`): run `V - 1` shortest-path sweeps from `dRev[R] = 0` (`+Infinity` elsewhere) along REVERSED `<=` edges (`if (dRev[v] + w < dRev[u] - 1e-10) dRev[u] = dRev[v] + w`), then negate `earliest[v] = -dRev[v]`.',
  ].join('\n'),
};

export function buildPrattPrompt(task, arm) {
  const guidance = ARM_GUIDANCE[arm];
  if (guidance === undefined) throw new Error(`Unknown arm: ${arm}`);
  return [
    task.spec,
    guidance ? `\n${guidance}` : '',
    `\nReturn ONLY a single fenced \`\`\`js code block defining \`${task.fnName}\` (plain JavaScript only — no TypeScript types, no \`import\` or \`export\` keywords).`,
  ].join('\n');
}

export function gradePrattSubmission(task, code) {
  return runPrattVerifier(code, task.fnName, task.verifierSource, 400);
}

export function readTrialJson(name, trialId = 'difference-constraint-cycles-and-potentials') {
  return JSON.parse(readFileSync(join(HERE, 'trials', trialId, `${name}.json`), 'utf8'));
}
