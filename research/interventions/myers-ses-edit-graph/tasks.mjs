import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TASKS_A } from './tasks-a.mjs';
import { TASKS_B } from './tasks-b.mjs';
import { runMyersVerifier } from './verifier.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

export const TASKS = [...TASKS_A, ...TASKS_B];

export const ROUTES = {
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
};

export const ARM_GUIDANCE = {
  direct: '',
  'minimal-diff-scale-advice': [
    'Guidance:',
    'Guarantee exact minimal edit distance (Shortest Edit Script, not greedy lookahead approximations) and fast low-memory execution on 8,000-element sequences with small-to-moderate edit counts without allocating quadratic N*M DP matrices.',
  ].join('\n'),
  'myers-diagonal-snake-ses': [
    'Guidance — Eugene Myers (1986) O((N + M) * D) Diagonal Snake Frontier & Snapshot Backtracking Kernel:',
    '1. Trim Common Prefix & Suffix First (O(N), Zero Matrix Allocation):',
    '   - Advance `pre = 0` while `pre < n && pre < m && eq(a[pre], b[pre])`, then shrink `n, m` while `n > pre && m > pre && eq(a[n - 1], b[m - 1])`. Set `N = n - pre, M = m - pre, sufLen = a.length - n`.',
    '   - Let `limit = maxEdits !== undefined ? Math.min(N + M, maxEdits) : (N + M)`. If `Math.abs(N - M) > limit`, abort immediately (`withinBudget: false`). If `N === 0 && M === 0`, all `a.length` elements are `KEEP` (`editDistance = 0`).',
    '2. Forward Diagonal Frontier `k = x - y` (`O((N + M) * D)` Time, `O(D^2)` Trace Memory):',
    '   - Allocate `off = limit + 1` and `V = new Int32Array(2 * off + 3)` (initially all `0`).',
    '   - For `d = 0; d <= limit; d++`:',
    '     * BEFORE mutating `V` at wave `d`, save the narrow `2 * d + 3` active band `trace.push(V.slice(off - d - 1, off + d + 2))` (inside `snap = trace[d]`, diagonal `diag` is at index `diag + d + 1`).',
    '     * For `k = -d; k <= d; k += 2`:',
    '       - Choose downward (`INSERT` from `k + 1`) vs rightward (`DELETE` from `k - 1`): `let x = (k === -d || (k !== d && V[off + k - 1] < V[off + k + 1])) ? V[off + k + 1] : V[off + k - 1] + 1; let y = x - k;`',
    '       - Extend diagonal snake: `while (x < N && y < M && eq(a[pre + x], b[pre + y])) { x = x + 1; y = y + 1; }`',
    '       - Set `V[off + k] = x`. If `x >= N && y >= M`, record `finalD = d` and break out of both loops.',
    '3. Exact Off-by-One-Free Backtracking (`d = finalD` down to `1`, then `d = 0` snake):',
    '   - Start at `x = N, y = M` and `midRev = []`. For `d = finalD; d >= 1; d--`:',
    '     * `const k = x - y, snap = trace[d];`',
    '     * `const down = (k === -d || (k !== d && snap[(k - 1) + d + 1] < snap[(k + 1) + d + 1]));`',
    '     * `const prevK = down ? k + 1 : k - 1, prevX = snap[prevK + d + 1], prevY = prevX - prevK;`',
    '     * Unwind diagonal `KEEP`s: `while (x > prevX && y > prevY) { x = x - 1; y = y - 1; midRev.push([KEEP, pre + x, pre + y]); }`',
    '     * Emit the single edit at wave `d`: `if (down) { y = y - 1; midRev.push([INSERT, pre + x, pre + y]); } else { x = x - 1; midRev.push([DELETE, pre + x, pre + y]); }`',
    '   - After the `d >= 1` loop, unwind the `d = 0` initial snake `while (x > 0 && y > 0) { x = x - 1; y = y - 1; midRev.push([KEEP, pre + x, pre + y]); }`, call `midRev.reverse()`, and bracket with the `pre` leading `KEEP`s and `sufLen` trailing `KEEP`s.',
  ].join('\n'),
};

export function buildMyersPrompt(task, arm) {
  const guidance = ARM_GUIDANCE[arm];
  if (guidance === undefined) throw new Error(`Unknown arm: ${arm}`);
  return [
    task.spec,
    guidance ? `\n${guidance}` : '',
    `\nReturn ONLY a single fenced \`\`\`js code block defining \`${task.fnName}\` (plain JavaScript only — no TypeScript types, no \`import\` or \`export\` keywords).`,
  ].join('\n');
}

export function gradeMyersSubmission(task, code) {
  return runMyersVerifier(code, task.fnName, task.verifierSource, 1500);
}

export function readTrialJson(name, trialId = 'linear-space-diagonal-myers-diff') {
  return JSON.parse(readFileSync(join(HERE, 'trials', trialId, `${name}.json`), 'utf8'));
}
