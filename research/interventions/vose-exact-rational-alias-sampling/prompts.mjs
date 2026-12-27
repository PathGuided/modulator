export const ARMS = [
  'direct',
  'constant-time-alias-sampling-advice',
  'vose-scaled-integer-conservation',
];

const ADVICE_BLOCK = `
### Constant-Time Alias Table Stability Reminder
Precompute a linear-time Walker-Vose two-outcome alias table for constant-time categorical draws, and guard worklist partitioning and draining against floating-point rounding drift, zero-weight buckets, and extreme multi-order-of-magnitude weight skew.`;

const VOSE_SCALED_INTEGER_BLOCK = `
### Scaled-Integer Vose Mass-Conservation Invariant
Construct the two-outcome alias table in exact integer arithmetic without floating-point worklist drift:

1. **Active Filtering & Ingress \`BigInt\` Scaling**:
   - Exclude zero-weight or disabled items up front so dead items occupy zero slots and can never be drawn; let \`K\` be the active positive-weight count (returning \`null\` when \`K === 0\`).
   - Lift active weights to \`BigInt\`, compute total \`W = sum(w_i)\`, and scale each active weight by \`K\`: \`s_i = BigInt(w_i) * BigInt(K)\`, conserving total scaled mass identically at \`BigInt(K) * W\` with zero division and zero \`> 2^53\` overflow.
2. **Exact Pigeonhole Worklist Drain**:
   - Partition slot indices \`0 .. K - 1\` into \`small\` (\`s_i < W\`) and \`large\` (\`s_i >= W\`).
   - While both are non-empty, pop \`l\` from \`small\` and \`g\` from \`large\`, record \`thresh[l] = s_l\` and \`alias[l] = g\`, update \`s_g = (s_g + s_l) - W\`, and push \`g\` to \`small\` if \`s_g < W\` else \`large\`. By exact integer conservation \`sum(s) === K * W\`, \`large\` never empties early; every remaining \`g\` in \`large\` gets \`thresh[g] = W\` and \`alias[g] = g\`.
3. **Egress Type Projection & O(1) Draw**:
   - Project internal \`BigInt\` thresholds (\`Number(thresh[i]) / Number(W)\`) and item IDs (\`Number\` or string) back to the contract's exact public return schema at egress, selecting slot \`Math.floor(uSlot * K)\` and testing \`uCoin < slotProb\` in O(1).`;

export function buildVoseAliasPrompt(task, arm) {
  if (!ARMS.includes(arm)) {
    throw new Error(`Unknown arm: ${arm}`);
  }
  let guidance = '';
  if (arm === 'constant-time-alias-sampling-advice') guidance = ADVICE_BLOCK;
  if (arm === 'vose-scaled-integer-conservation') guidance = VOSE_SCALED_INTEGER_BLOCK;

  return `You are implementing a pure-JavaScript discrete probability and weighted-routing module in a clean sandbox (no external packages or Node built-ins required).

### Problem Specification
${task.spec}${guidance}

### Output Contract
- Define \`function ${task.entryFn}(...)\` matching the exact signature and return contract in the specification.
- Return ONLY a single fenced \`\`\`js ... \`\`\` code block containing your complete implementation (no prose outside the code block).`;
}
