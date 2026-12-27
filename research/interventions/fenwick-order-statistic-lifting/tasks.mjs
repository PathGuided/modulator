import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TASKS_A } from './tasks-a.mjs';
import { TASKS_B } from './tasks-b.mjs';
import { runFenwickVerifier } from './verifier.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

export const TASKS = [...TASKS_A, ...TASKS_B];

export const ROUTES = {
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
};

export const ARM_GUIDANCE = {
  direct: '',
  'logarithmic-prefix-tree-advice': [
    'Guidance:',
    'Maintain O(log M) updates and O(log M) prefix/quantile lookups without O(M) linear scans or sorting per query so 20,000+ interleaved operations run in milliseconds, and handle zero-weight buckets and 1-based vs 0-based boundaries carefully.',
  ].join('\n'),
  'fenwick-1based-bit-lifting': [
    'Guidance — Fenwick 1-Based Binary-Indexed Tree & O(log M) Bit-Lifting Inversion Architecture:',
    '1. Strict 1-Based Coordinate Mapping (`idx1 = coord + 1 in 1 .. M`, Unified `Float64Array(M + 1)`):',
    '   - Allocate `tree = new Float64Array(M + 1)` (`Float64Array` stores exact integers up to 2^53 - 1 and avoids BigInt type mixing) plus `raw = new Float64Array(M + 1)` for point balances.',
    '   - Shift EVERY 0-based bucket, ID, or coordinate-compressed rank `c in 0 .. M - 1` to `idx1 = c + 1` (`1 .. M`). NEVER pass `idx1 <= 0` into `i + (i & -i)` (`0 & -0 === 0` loops forever!).',
    '   - Update in O(log M): `for (let i = idx1; i <= M; i = i + (i & -i)) tree[i] = tree[i] + delta;`',
    '   - Prefix sum in O(log M): `let s = 0; for (let i = idx1; i > 0; i = i - (i & -i)) s = s + tree[i]; return s;`',
    '2. Single-Pass O(log M) Bit-Lifting Inversion (`highBit = 1 << Math.floor(Math.log2(M))`, Never O(M) Scan or O(log^2 M) Binary Search):',
    '   - For 1-based discrete rank / quantile `1 <= rank <= total` (smallest `idx1` with `prefix(idx1) >= rank`), use STRICT `< rank` so 0-count plateau buckets are skipped automatically:',
    '     `let pos = 0, acc = 0; for (let bit = highBit; bit > 0; bit = bit >> 1) { const next = pos + bit; if (next <= M && acc + tree[next] < rank) { pos = next; acc = acc + tree[next]; } } const idx1 = pos + 1;` (0-based bucket is `idx1 - 1`, i.e. `pos`).',
    '   - For continuous half-open `[0, totalWeight)` interval draws (`x = unitU * totalWeight`, `0 <= unitU < 1`, smallest `idx1` with `prefix(idx1) > x`), use NON-STRICT `<= x` (`if (next <= M && acc + tree[next] <= x)`) so exact boundary hits and 0-weight slots are skipped automatically.',
    '   - For offset-relative `k`-th free lookup at `>= startCoord`, add `base = startCoord > 0 ? prefix(startCoord) : 0` and lift for `base + k`.',
    '3. Dual-Tree (`cntTree` + `sumTree`) Partial-Bucket Prefix Slicing (for Trimmed Mean, Rank-Band Mean, and VWAP Sweeps):',
    '   - Update `cntTree` by `deltaCount` and `sumTree` by `deltaCount * bucketValue` together. To sum the lowest `K` units in O(log M), lift `idx1 = liftRank(K)`, compute `prevCnt = prefix(cntTree, idx1 - 1)` and `prevSum = prefix(sumTree, idx1 - 1)`, and return `prevSum + (K - prevCnt) * valueOf(idx1)`.',
  ].join('\n'),
};

export function buildFenwickPrompt(task, arm) {
  const guidance = ARM_GUIDANCE[arm];
  if (guidance === undefined) throw new Error(`Unknown arm: ${arm}`);
  return [
    task.spec,
    guidance ? `\n${guidance}` : '',
    `\nReturn ONLY a single fenced \`\`\`js code block defining \`${task.fnName}\` (plain JavaScript only — no TypeScript types, no \`import\` or \`export\` keywords).`,
  ].join('\n');
}

export function gradeFenwickSubmission(task, code) {
  return runFenwickVerifier(code, task.fnName, task.verifierSource, 450);
}

export function readTrialJson(name, trialId = 'dynamic-quantile-and-prefix-inversion') {
  return JSON.parse(readFileSync(join(HERE, 'trials', trialId, `${name}.json`), 'utf8'));
}
