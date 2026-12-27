export const ARMS = [
  'direct',
  'redos-backtracking-advice',
  'thompson-nfa-frontier',
];

const ADVICE_BLOCK = `### Engineering Reminder
Handle all wildcard, escape, boundary, and quantifier edge cases accurately and guarantee linear/polynomial worst-case runtime with zero catastrophic backtracking or ReDoS hangs on adversarial repeated inputs.`;

const THOMPSON_BLOCK = `### Ken Thompson (1968) Simultaneous NFA State-Set Frontier Architecture
Structure your matcher using Ken Thompson's finite-state frontier simulation rather than backtracking:
1. **No Backtracking or Host RegExp Compilation:** Do NOT use unmemoized recursive DFS backtracking (\`match(pIdx, sIdx)\`) and do NOT translate user patterns with quantified wildcards/groups into host \`new RegExp(...)\` (whose backtracking engine hangs in $O(2^N)$ time on nested or repeated wildcards).
2. **Explicit Finite NFA State Graph (\`0 .. M - 1\`):** Parse/compile the pattern into a flat array of NFA states, where each state is either:
   - a consuming state testing one input unit (character, segment, or event) and transitioning to outgoing state IDs,
   - an epsilon (\`EPS\`) split/jump state with \`epsOuts: number[]\`, or
   - the final \`ACCEPT\` state.
3. **Cycle-Safe \`epsilonClosure(seeds)\` in $O(M)$:** Maintain a per-closure \`visited\` array/bitset of size \`M\` (or integer \`stamp\` array) when expanding \`EPS\` edges so empty-match cycles (such as \`(a*)*\`, \`**/**\`, \`%%%\`, or empty alternation branches) visit each state at most once and terminate in $O(M)$ without infinite recursion.
4. **Simultaneous Frontier Stepping (\`currStates -> nextStates\`):** Initialize \`currStates = epsilonClosure([startState])\`. Step sequentially across the input \`i = 0 .. N - 1\`: collect all target states reachable by consuming \`input[i]\` from \`currStates\`, deduplicate and expand via \`currStates = epsilonClosure(nextSeeds)\` (returning \`false\` early if \`currStates\` becomes empty), and finally check whether \`ACCEPT\` is in \`currStates\`. This guarantees strict $O(N \\cdot M)$ worst-case time and $O(M)$ space.`;

export function buildMatcherPrompt(task, arm) {
  let guidance = '';
  if (arm === 'redos-backtracking-advice') {
    guidance = `\n\n${ADVICE_BLOCK}`;
  } else if (arm === 'thompson-nfa-frontier') {
    guidance = `\n\n${THOMPSON_BLOCK}`;
  } else if (arm !== 'direct') {
    throw new Error(`Unknown arm: ${arm}`);
  }

  return `Implement the JavaScript pattern matcher specified below.

### Specification
${task.spec}${guidance}

### Output Contract
Return ONLY one fenced \`\`\`js ... \`\`\` code block defining \`${task.entryFn}\` (and any private helper functions). Do not import external packages and do not include prose outside the code fence.`;
}
