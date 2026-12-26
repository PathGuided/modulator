import { readFileSync } from 'node:fs';
import { evaluateLemireCandidate } from './verifier.mjs';
import { TASKS_A } from './tasks-a.mjs';
import { TASKS_B } from './tasks-b.mjs';

export const ROUTES = {
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
};

export const TASKS = [...TASKS_A, ...TASKS_B];

export const SLIDING_WINDOW_EFFICIENCY_ADVICE =
  'Maintain amortized O(1) per-element updates without O(N*W) rescanning so continuous streams and grids run in milliseconds, and handle duplicate extrema and exact window boundary expiration carefully.';

export const LEMIRE_CURSOR_MONOTONIC_DEQUE_RULE = [
  'Structure sliding-window extrema, prefix-sum, and bounded-hop DP filters using a Cursor-Indexed Monotonic Dominance Deque (Lemire 2006):',
  '1. **Append-Only Array With Integer Head Cursor (`q = []`, `qHead = 0` — Never `q.shift()`):** Represent every monotonic deque as a plain append-only array `q = []` paired with a scalar integer `qHead = 0`. Never call `q.shift()` or `q.splice(0, ...)` (which shifts `O(W)` elements in V8 and degrades large descending windows to `O(N * W)`). Check non-empty via `qHead < q.length`, read the front extremum in `O(1)` at `q[qHead]`, advance the front via `qHead = qHead + 1`, and prune the back via `q.pop()`.',
  '2. **Coordinate-Tagged Entries & Tie-Superseding Tail Dominance:** Store `{ coord, val }` entries tagged with their exact index or timestamp `coord` (never evict by value equality, which prematurely deletes a later duplicate peak!). On each step: (a) evict expired front entries `while (qHead < q.length && isExpired(q[qHead].coord, currentBound)) { qHead = qHead + 1; }` (using `< T - W` for closed `[T - W, T]` windows and `<= T - W` for half-open `(T - W, T]` windows, and returning `null` on idle clock checks when `qHead >= q.length`); (b) when an eligible candidate `(enterCoord, enterVal)` enters the window\'s right boundary (immediately at `i`, or delayed at `enterCoord = i - minLag` for `[i - maxLag, i - minLag]` / strictly-preceding `[i - L, i - 1]` windows), pop dominated tail entries `while (q.length > qHead && dominates(enterVal, q[q.length - 1].val)) { q.pop(); }` using `>=` for max-deques and `<=` for min-deques when newer equal values supersede older ones, then `q.push({ coord: enterCoord, val: enterVal })`.',
  '3. **Separable 2D & Circular Prefix Reductions:** For 2D `R x C` sliding `winRows x winCols` extrema, run the 1D cursor-deque across each row to form `rowMax`/`rowMin` (`R x (C - winCols + 1)`), then run the 1D cursor-deque down each column (`O(R * C)` total). For signed subarray sums of bounded length `<= W` (unrolling circular rings to `n + W` elements), maintain an increasing cursor-deque over prefix sums `P[0..m]` to query `min P[s]` or drain `P[r] - P[q[qHead]] >= target` in amortized `O(1)` per index.',
].join('\n');

export function buildLemirePrompt(task, arm) {
  const lines = [
    `Implement \`${task.fnName}\` in JavaScript satisfying every requirement below.`,
    'Keep internal reasoning concise and emit complete, self-contained standard JavaScript.',
    `Return ONLY a single fenced \`\`\`js ... \`\`\` code block containing \`${task.fnName}\` (no prose before or after).`,
    '',
    '### Specification',
    task.spec,
  ];
  if (arm === 'sliding-window-efficiency-advice') {
    lines.push('', '### Efficiency Guidance', SLIDING_WINDOW_EFFICIENCY_ADVICE);
  } else if (arm === 'lemire-cursor-monotonic-deque') {
    lines.push('', '### Monotonic Deque Architecture', LEMIRE_CURSOR_MONOTONIC_DEQUE_RULE);
  } else if (arm !== 'direct') {
    throw new Error(`Unknown arm ${arm}`);
  }
  return lines.join('\n');
}

export function gradeLemireSubmission(task, code) {
  return evaluateLemireCandidate(code, task.fnName, task.verifierSource, 350);
}

export function readTrialJson(name, trialId = 'amortized-sliding-window-extrema') {
  return JSON.parse(
    readFileSync(new URL(`./trials/${trialId}/${name}.json`, import.meta.url), 'utf8')
  );
}
