export const ARMS = [
  'direct',
  'incremental-liveness-safety-advice',
  'dijkstra-tricolor-ephemeron-barrier',
];

const ADVICE_BLOCK = `### Engineering Reminder
Never free any object reachable from current roots even when references move or new objects are allocated mid-collection, reclaim all unreachable cycles, and keep ephemeron values alive if and only if their keys are reachable.`;

const DIJKSTRA_BLOCK = `### Dijkstra (1978) Tri-Color Write-Barrier & Hayes (1997) Ephemeron Fixed-Point Architecture
Implement incremental garbage collection using explicit tri-color state (\`WHITE = 0\`, \`GREY = 1\`, \`BLACK = 2\`) and ephemeron fixed-point draining:
1. **Phases & Bounded Slice Loop (\`IDLE -> MARK -> SWEEP -> IDLE\`):**
   - When a step begins in \`IDLE\`, reset all currently resident nodes to \`WHITE\`, clear \`greyQueue = []\`, shade every current root \`GREY\` (helper \`shadeGrey(id)\`: ONLY if node exists and \`node.color === WHITE\`, set \`node.color = GREY\` and \`greyQueue.push(id)\` — never re-push \`GREY\` or \`BLACK\` nodes, preventing cyclic infinite loops!), and enter \`MARK\`.
   - Consume at most \`workBudget\` steps across \`MARK\` and \`SWEEP\` per slice: popping 1 node from \`greyQueue\` (setting \`node.color = BLACK\` and calling \`shadeGrey(child)\` on its strong outgoing edges) counts as 1 step; inspecting 1 node in \`sweepList\` during \`SWEEP\` counts as 1 step.
2. **Mid-Cycle Allocation Rule (Allocate \`BLACK\` When \`phase !== 'IDLE'\`):**
   - Whenever a new node is allocated while \`phase === 'MARK'\` or \`phase === 'SWEEP'\`, initialize its \`color = BLACK\` (and \`WHITE\` when \`phase === 'IDLE'\`). This guarantees an in-progress \`SWEEP\` never prematurely destroys a brand-new node, while the next cycle resets all survivors to \`WHITE\`.
3. **Dijkstra Insertion Write Barrier (Preventing Black-to-White Lost Objects):**
   - Whenever the mutator adds a root \`r\` OR adds a strong edge \`u -> v\` while \`phase === 'MARK'\`: if the target node (\`r\` or \`v\`) is currently \`WHITE\`, immediately call \`shadeGrey(targetId)\`! (If an ephemeron \`(k -> v)\` is registered during \`MARK\` and \`k\` is already \`GREY\` or \`BLACK\` [and container map, if any, is \`GREY\`/\`BLACK\`], also \`shadeGrey(v)\`). This preserves Dijkstra's invariant that no \`BLACK\` node ever hides an unqueued \`WHITE\` descendant when another \`GREY -> WHITE\` edge is deleted.
4. **Hayes Ephemeron Fixed-Point Drain (Before Entering \`SWEEP\`):**
   - Do NOT treat ephemeron \`(key -> val)\` entries as strong roots (which leaks \`key\` whenever \`val\` points back to \`key\`). Instead, whenever \`greyQueue\` becomes empty during \`MARK\`, scan active ephemerons: for every ephemeron whose \`key\` is \`BLACK\` (and container object, if applicable, is \`BLACK\`) while \`val\` is \`WHITE\`, call \`shadeGrey(val)\`.
   - If at least one \`val\` was shaded \`GREY\`, stay in \`MARK\` and keep draining \`greyQueue\` (which may transitively mark another ephemeron's \`key\` \`BLACK\` — fixed-point closure!). Only when \`greyQueue\` is empty AND a pass over ephemerons shades **zero** new \`WHITE\` values: remove ephemeron entries whose \`key\` (or container) is still \`WHITE\`, snapshot \`sweepList = Array.from(nodes.keys())\`, \`sweepIdx = 0\`, and transition to \`SWEEP\` (deleting \`WHITE\` nodes — and scrubbing any dangling root/edge entries to deleted IDs — while resetting surviving \`BLACK\` nodes to \`WHITE\`).`;

export function buildTricolorGcPrompt(task, arm) {
  let guidance = '';
  if (arm === 'incremental-liveness-safety-advice') {
    guidance = `\n\n${ADVICE_BLOCK}`;
  } else if (arm === 'dijkstra-tricolor-ephemeron-barrier') {
    guidance = `\n\n${DIJKSTRA_BLOCK}`;
  } else if (arm !== 'direct') {
    throw new Error(`Unknown arm: ${arm}`);
  }

  return `Implement the JavaScript incremental garbage collector specified below.

### Specification
${task.spec}${guidance}

### Output Contract
Return ONLY one fenced \`\`\`js ... \`\`\` code block defining \`${task.entryFn}\` (and any private helper functions). Do not import external packages and do not include prose outside the code fence.`;
}
