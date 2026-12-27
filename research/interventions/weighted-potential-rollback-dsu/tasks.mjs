import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TASKS_A } from './tasks-a.mjs';
import { TASKS_B } from './tasks-b.mjs';
import { runDsuVerifier } from './verifier.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

export const TASKS = [...TASKS_A, ...TASKS_B];

export const ROUTES = {
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
};

export const ARM_GUIDANCE = {
  direct: '',
  'rollback-equivalence-advice': [
    'Guidance:',
    'Maintain O(log N) updates and queries across 45,000 operations, compose transitive relative offsets/parities accurately when merging non-root elements, and ensure queries never mutate unlogged state that would corrupt nested checkpoint rollbacks.',
  ].join('\n'),
  'tarjan-rank-potential-undo-dsu': [
    'Guidance — Tarjan Non-Compressing Union-by-Size + Group-Potential Undo-Stack DSU Architecture:',
    '1. Strictly Read-Only `find(x)` (NEVER Path-Compress Under `rollback`!):',
    '   - Store `parent = new Int32Array(N)`, `size = new Int32Array(N).fill(1)`, and per-edge potential `pot` (`val[x]` relative to `val[parent[x]]`, identity `0` for additive/log/XOR/mod).',
    '   - Walk `let cur = x, acc = identity; while (parent[cur] !== cur) { acc = combine(acc, pot[cur]); cur = parent[cur]; } return [cur, acc];` without mutating `parent` or `pot`! Path compression (`parent[x] = root`) silently mutates tree edges during read queries without logging to `undoStack`, permanently corrupting subsequent `rollback(cp)` calls.',
    '2. Union-by-Size (`<= 15` Hops) + Exact Non-Root Potential Splice Equation:',
    '   - Use `let [ru, pu] = find(u); let [rv, pv] = find(v);` (`let`, never `const`, so swapping never throws!). Here `pu = val[u] - val[ru]` and `pv = val[v] - val[rv]` (for multiplicative ratios `val[v]/val[u] = r`, store `Math.log(Math.abs(r))` plus a sign parity bit `0|1`).',
    '   - If `ru === rv`: check whether `pv - pu` (or `(pu ^ pv)`, or `((pb - pa) % M + M) % M`) matches the asserted relation; if inconsistent, increment the conflict counter WITHOUT mutating the DSU and return `false`.',
    '   - If `ru !== rv` (and any pre-merge tag/capacity guard passes): attach the smaller tree under the larger tree by `size`:',
    '     * If `size[ru] >= size[rv]` (`rv` becomes child of `ru`): `pot[rv] = pu + w - pv` (for XOR: `pu ^ pv ^ w`; for mod M: `((pa + w - pb) % M + M) % M`; if tracking component `[minRel, maxRel]`, update `minRel[ru] = Math.min(minRel[ru], minRel[rv] + pot[rv])` and `maxRel[ru] = Math.max(maxRel[ru], maxRel[rv] + pot[rv])`).',
    '     * If `size[ru] < size[rv]` (`ru` becomes child of `rv`): `pot[ru] = pv - w - pu` (inverting `w` because `ru` attaches under `rv`!).',
    '3. Complete O(1) Undo Trail + Scalar Snapshot Checkpoints:',
    '   - Before mutating `parent[child]`, push `[child, par, prevSizePar, ...prevAggregatesPar]` onto `undoStack` (and log any in-place root tag binding `[tagBindMarker, root, prevTag]`).',
    '   - In `checkpoint()`, push `[undoStack.length, componentCount, conflictCount]` into a `checkpoints` array and return its integer index `cp`; in `rollback(cp)`, pop `undoStack` back to `targetLen` (restoring `parent[child] = child`, `pot[child] = identity`, `size[par] = prevSizePar`, and prior aggregates) AND restore `componentCount` and `conflictCount` from `checkpoints[cp]`.',
  ].join('\n'),
};

export function buildDsuPrompt(task, arm) {
  const guidance = ARM_GUIDANCE[arm];
  if (guidance === undefined) throw new Error(`Unknown arm: ${arm}`);
  return [
    task.spec,
    guidance ? `\n${guidance}` : '',
    `\nReturn ONLY a single fenced \`\`\`js code block defining \`${task.fnName}\` (plain JavaScript only — no TypeScript types, no \`import\` or \`export\` keywords).`,
  ].join('\n');
}

export function gradeDsuSubmission(task, code) {
  return runDsuVerifier(code, task.fnName, task.verifierSource, 1500);
}

export function readTrialJson(name, trialId = 'abelian-potential-and-checkpoint-rollback-dsu') {
  return JSON.parse(readFileSync(join(HERE, 'trials', trialId, `${name}.json`), 'utf8'));
}
