import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TASKS_A } from './tasks-a.mjs';
import { TASKS_B } from './tasks-b.mjs';
import { runTwoSatVerifier } from './verifier.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

export const TASKS = [...TASKS_A, ...TASKS_B];

export const ROUTES = {
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
};

export const ARM_GUIDANCE = {
  direct: '',
  'boolean-constraint-propagation-advice': [
    'Guidance:',
    'Encode pairwise boolean choices and mutual-exclusion constraints as a 2-SAT implication graph and use linear-time strongly connected components to test satisfiability and extract a valid truth assignment without exponential backtracking.',
  ].join('\n'),
  'apt-iterative-implication-scc': [
    'Guidance — Aspvall-Plass-Tarjan (1979) Iterative 2-SAT SCC + Sinz (2005) O(k) Prefix `atMostOne`:',
    '1. Literal & Clause Encoding (`pos(i) = 2 * i`, `neg(i) = 2 * i + 1`, `flip(lit) = lit ^ 1`):',
    '   - Every disjunction `(a OR b)` adds BOTH contrapositive directed edges `flip(a) -> b` and `flip(b) -> a` (`implies(a, b)` is `(flip(a) OR b)`; `force(a)` adds `flip(a) -> a`; `mutex(a, b)` is `(flip(a) OR flip(b))`; `xor(a, b)` is `(a OR b)` and `(flip(a) OR flip(b))`; `equiv(a, b)` is `(flip(a) OR b)` and `(a OR flip(b))`).',
    '2. Linear O(k) Sinz Prefix Chain for `atMostOne([L_0, ..., L_{k-1}])` (`k > 2` — NEVER expand O(k^2) pairs!):',
    '   - Allocate `k - 1` fresh auxiliary variables with positive literals `P_0 .. P_{k-2}`: for `j = 0 .. k - 1`, if `j > 0` add `mutex(L_j, P_{j-1})`; if `j < k - 1` add `implies(L_j, P_j)`; if `0 < j < k - 1` add `implies(P_{j-1}, P_j)`.',
    '3. Stack-Safe Iterative Tarjan SCC & Exact Sink-First Polarity:',
    '   - Store edges in flat `Int32Array` `head / to / next` lists (`V = 2 * totalVars`, including Sinz auxiliaries) and run **iterative** Tarjan SCC with explicit typed-array call and SCC stacks (no recursive `dfs(u)`, avoiding V8 stack overflow on 12,000-literal chains).',
    '   - Tarjan pops sink SCCs first (`comp = 0, 1, ...` in reverse topological order): satisfiable iff `comp[2 * i] !== comp[2 * i + 1]` for all `i < totalVars`, with assignment `val[i] = comp[2 * i] < comp[2 * i + 1]`.',
  ].join('\n'),
};

export function buildTwoSatPrompt(task, arm) {
  const guidance = ARM_GUIDANCE[arm];
  if (guidance === undefined) throw new Error(`Unknown arm: ${arm}`);
  return [
    task.spec,
    guidance ? `\n${guidance}` : '',
    `\nReturn ONLY a single fenced \`\`\`js code block defining \`${task.fnName}\` (plain JavaScript only — no TypeScript types, no \`import\` or \`export\` keywords).`,
  ].join('\n');
}

export function gradeTwoSatSubmission(task, code) {
  return runTwoSatVerifier(code, task.fnName, task.verifierSource, 1500);
}

export function readTrialJson(name, trialId = 'implication-scc-and-atmostone-configuration') {
  return JSON.parse(readFileSync(join(HERE, 'trials', trialId, `${name}.json`), 'utf8'));
}
