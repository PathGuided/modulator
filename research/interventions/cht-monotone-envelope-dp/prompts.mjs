export const ARMS = [
  'direct',
  'global-dp-linear-scale-advice',
  'cht-crossmul-lower-envelope',
];

const ADVICE_BLOCK = `
### Global Optimality & Linear-Scale Performance Reminder
Guarantee the exact globally optimal minimum total cost (not greedy local approximations) while running in O(N) or O(N log N) time on 25,000 elements without O(N^2) nested DP loops.`;

const CHT_ENVELOPE_BLOCK = `
### Monotone Lower-Envelope Convex Hull Trick (CHT) Architecture
Solve the recurrence in O(N) time (or O(N log N) if initial sorting is required) without O(N^2) inner DP loops or greedy approximations by applying **Algebraic Affine Separation + Division-Free BigInt Cross-Multiplied Lower-Envelope Deque**:

1. **Step 1 — Algebraic Affine Factoring & Monotonicity**:
   - Precompute prefix sums (or sort and prune dominated 2D pairs first when unordered) and expand all cross-terms so each transition separates into an affine line evaluated at query point \`x_i\`:
     \`dp[i] = fixedTerm(i) + min_{valid j} (m_j * x_i + b_j)\`
     (for example, \`(A_i - P_j)^2 = A_i^2 + (-2 * P_j) * A_i + P_j^2\`; weighted distance \`sum_{k=j}^{i-1} w_k * (x_i - p_k) = (x_i * W_i - WP_i) + (-W_j) * x_i + WP_j\`; or backward future-shift \`(S + T_i - T_j) * (W_N - W_j) = (S - T_j) * (W_N - W_j) + T_i * (W_N - W_j)\`).
   - Arrange the loop direction and signs so inserted slopes \`m_j\` are **monotonically non-increasing** (\`m_prev >= m_new\`) and query coordinates \`x_i\` are **monotonically non-decreasing** (\`x_prev <= x_new\`).

2. **Step 2 — Homogeneous \`BigInt\` Arithmetic (Never Mix \`BigInt\` and \`Number\`)**:
   - Convert all integer inputs, scalar costs, and prefix-sum arrays to \`BigInt\` (\`0n\`, \`1n\`, \`2n\`, \`BigInt(val)\`) at function entry so \`dp\`, slopes \`m\`, intercepts \`b\`, and queries \`x\` are **100% \`BigInt\` throughout**. This prevents both \`> 2^53\` intersection overflow and \`TypeError: Cannot mix BigInt and other types\`.
   - Keep array indices (\`i\`, \`j\`, \`head\`, and any reconstructed index list) as standard JS \`Number\`, and convert the final minimum cost back via \`Number(ans)\` only at the \`return\` statement.

3. **Step 3 — Colinear-Safe Division-Free Hull Deque (Never Call \`Array.shift()\`)**:
   - Store hull lines \`{ m, b, idx }\` in an append-only array \`const hull = []\` with read cursor \`let head = 0\`:
   - **Insert \`addLine(m, b, idx)\`** (with non-increasing \`m\`):
     - *Equal-slope pre-check* (prevents zero-delta colinear glitches without \`0 / 0\` division):
       \`if (hull.length > head && hull[hull.length - 1].m === m) { if (b >= hull[hull.length - 1].b) return; hull.pop(); }\`
     - *Cross-multiplied dominance pop* (for \`L1 = hull[hull.length - 2]\`, \`L2 = hull[hull.length - 1]\` with \`L1.m > L2.m > m\`):
       \`while (hull.length - head >= 2) { const L1 = hull[hull.length - 2], L2 = hull[hull.length - 1]; if ((L2.b - L1.b) * (L2.m - m) >= (b - L2.b) * (L1.m - L2.m)) hull.pop(); else break; }\`
     - \`hull.push({ m, b, idx });\`
   - **Query \`query(x)\`** (with non-decreasing \`x\`):
     - Advance \`while (head + 1 < hull.length && hull[head + 1].m * x + hull[head + 1].b <= hull[head].m * x + hull[head].b) head = head + 1;\`
     - Optimal line is \`hull[head]\` (value \`hull[head].m * x + hull[head].b\`, transition index \`hull[head].idx\`) in amortized O(1).`;

export function buildChtEnvelopePrompt(task, arm) {
  if (!ARMS.includes(arm)) {
    throw new Error(`Unknown arm: ${arm}`);
  }
  let guidance = '';
  if (arm === 'global-dp-linear-scale-advice') guidance = ADVICE_BLOCK;
  if (arm === 'cht-crossmul-lower-envelope') guidance = CHT_ENVELOPE_BLOCK;

  return `You are implementing a pure-JavaScript global dynamic-programming optimizer in a clean sandbox (no external packages or Node built-ins required).

### Problem Specification
${task.spec}${guidance}

### Output Contract
- Define \`function ${task.entryFn}(...)\` matching the exact signature and return format in the specification.
- Return ONLY a single fenced \`\`\`js ... \`\`\` code block containing your complete implementation (no prose outside the code block).`;
}
