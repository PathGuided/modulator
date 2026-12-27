import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TASKS_A } from './tasks-a.mjs';
import { TASKS_B } from './tasks-b.mjs';
import { runGotohVerifier } from './verifier.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

export const TASKS = [...TASKS_A, ...TASKS_B];

export const ROUTES = {
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
};

export const ARM_GUIDANCE = {
  direct: '',
  'affine-gap-dp-advice': [
    'Guidance:',
    'Maintain separate match, deletion, and insertion dynamic-programming states so affine gap opening and gap extension penalties are scored and traced back accurately in O(N * M) time without quadratic gap-length scans.',
  ].join('\n'),
  'gotoh-three-matrix-state-machine': [
    'Guidance — Gotoh (1982) Multi-State Affine-Gap DP & State-Locked Traceback:',
    '1. Separate State Matrices (`M`, `D`, `I`) in Flat Typed Arrays:',
    '   - Never collapse into one `dp` matrix with a `prevOp` flag (violates Bellman optimality when an inferior gap-ending score extends cheaper than opening a fresh gap).',
    '   - Allocate flat `Float64Array` tables (`-Infinity` for maximization, `+Infinity` for minimization) for `matM` (pair aligned), `matD` (in A-deletion run), and `matI` (in B-insertion run)—plus one parallel state per extra concave/flat piece when piecewise—and `Uint8Array` predecessor-state tables (`fromM`, `fromD`, `fromI`). For banded `|i - j| <= K`, index `(N + 1) * (2 * K + 1)` via `i * (2 * K + 1) + (j - i + K)`.',
    '2. Exact Boundaries & Adjacent-Indel Transitions (contiguous run cost `open + L * extend`):',
    '   - Base: `matM[0] = 0`; row 0 (`j >= 1`): `matI = -(open + j * extend)` (`fromI = j === 1 ? 0 : 2`; `matM = 0` only if leading B-overhang is free); col 0 (`i >= 1`): `matD = -(open + i * extend)` (`fromD = i === 1 ? 0 : 1`; `matM = 0` only if leading A-overhang is free).',
    '   - Step `(i, j)`: `matD` optimizes over `matD[up] - extend`, `matM[up] - open - extend`, AND `matI[up] - open - extend` (adjacent `I -> D`); `matI` optimizes over `matI[left] - extend`, `matM[left] - open - extend`, AND `matD[left] - open - extend` (adjacent `D -> I`); `matM` adds pair score to best of `matM[diag]`, `matD[diag]`, `matI[diag]` (or `0` for local start).',
    '3. State-Locked Traceback (`let i = endI, j = endJ, st = bestEndState`):',
    '   - Never re-take `argmax(matM, matD, matI)` per step: follow `st` strictly (`st` in `D` -> emit deletion, `st = fromD[idx], i--`; `st` in `I` -> emit insertion, `st = fromI[idx], j--`; `st` in `M` -> emit pair, `st = fromM[idx], i--, j--`) and reverse.',
  ].join('\n'),
};

export function buildGotohPrompt(task, arm) {
  const guidance = ARM_GUIDANCE[arm];
  if (guidance === undefined) throw new Error(`Unknown arm: ${arm}`);
  return [
    task.spec,
    guidance ? `\n${guidance}` : '',
    `\nReturn ONLY a single fenced \`\`\`js code block defining \`${task.fnName}\` (plain JavaScript only — no TypeScript types, no \`import\` or \`export\` keywords).`,
  ].join('\n');
}

export function gradeGotohSubmission(task, code) {
  return runGotohVerifier(code, task.fnName, task.verifierSource, 1500);
}

export function readTrialJson(name, trialId = 'three-state-affine-gap-sequence-alignment') {
  return JSON.parse(readFileSync(join(HERE, 'trials', trialId, `${name}.json`), 'utf8'));
}
