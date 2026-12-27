// Arm prompt builders for dinic-residual-level-maxflow (Ford & Fulkerson 1956; Dinic 1970; Picard 1976).

export const ARM_NAMES = [
  'direct',
  'flow-conservation-mincut-advice',
  'dinic-xor-residual-mincut',
];

const ADVICE_BLOCK = `### Allocation, Conservation & Bottleneck Guidance
Ensure global optimality rather than greedy local assignments that trap shared intermediate capacity: enforce strict conservation and lower/upper capacity bounds across every node and link, handle coupled synergies, prerequisites, and tie-breaking rules accurately, extract mathematically valid bottleneck or infeasibility certificates, and maintain fast execution on graphs with hundreds of nodes.`;

const DINIC_BLOCK = `### Ford-Fulkerson / Dinic Paired Residual Graph & Min-Cut Duality Architecture
Reduce constrained routing, matching, selection, partition, and bounded-flow problems to a **Paired \`id ^ 1\` Residual Network solved by Dinic's Level-Graph Blocking Flow**:
1. **Paired Even/Odd Residual Storage & Dinic \`ptr[u]\` Engine**: Store directed edges in flat arrays \`to = [], cap = []\` in consecutive pairs: \`addEdge(u, v, c)\` appends forward \`id = to.length\` (\`cap = c\`) and reverse \`id ^ 1\` (\`cap = 0\`), pushing \`id\` to \`adj[u]\` and \`id ^ 1\` to \`adj[v]\`. Loop BFS from \`S\` over \`cap[id] > 0\` using a head-indexed queue \`(q, qh, qt)\` to build \`level\`. While \`level[T] >= 0\`, reset \`ptr.fill(0)\` once per BFS phase and run \`dfs(u, pushed)\` advancing \`for (; ptr[u] < adj[u].length; ptr[u]++)\` over \`level[v] === level[u] + 1 && cap[id] > 0\`, updating \`cap[id] -= tr; cap[id ^ 1] += tr\` (and pruning \`if (tr === 0) level[v] = -1\`).
2. **Inclusion-Minimal \`S\`-Cut, Closure & Witness Duality (\`inS(u) = level[u] >= 0\`)**: After Dinic terminates (\`level[T] < 0\`), \`level[u] >= 0\` is the **unique inclusion-minimal \`S\`-side minimum cut** (automatically giving minimum-cardinality / fewest-\`1\`s tie-breaking and exact Hall deficient-demand or rival-elimination subsets!). For selection/MRF/closure: wire \`S -> i\` (\`gain > 0\` or \`costZero\`), \`i -> T\` (\`-gain > 0\` or \`costOne\`), \`i -> j (INF)\` for \`i => j\`, \`i -> j (penalty)\` for split \`i=1, j=0\`, and auxiliary node \`w\` (\`S -> w (bonus); w -> a (INF); w -> b (INF)\`) for joint \`a=1 && b=1\` bonus (\`maxGain = totalPositive - maxFlow(S, T)\`).
3. **Node Capacities & Two-Phase \`[lo, hi]\` Bounded Flow**: Split capped nodes as \`u_in -> u_out (nodeCap)\`. For edge bounds \`[lo, hi]\`, add residual edge \`u -> v (hi - lo)\` and accumulate \`bal[v] += lo; bal[u] -= lo\`; for \`s -> t\` flow add feedback \`fb = addEdge(t, s, INF)\`; wire \`S* -> v (bal > 0)\` and \`u -> T* (-bal > 0)\`. Phase 1 checks \`maxFlow(S*, T*) === sumPosBal\` with initial feasible flow \`f0 = cap[fb ^ 1]\`. Then **zero both \`eid\` and \`eid ^ 1\`** on \`fb\` and all \`S*/T*\` demand edges; Phase 2 gives \`maxFlow = f0 + dinic(s, t)\` or \`minFlow = f0 - dinic(t, s)\`, with actual edge flow \`lo + cap[pipeEid ^ 1]\`.`;

export function buildDinicPrompt(task, arm) {
  const footer = `Return ONLY a single fenced \`\`\`js\`\`\` code block defining \`class ${task.className}\` (plus any private helper functions inside the block). Do not use external packages.`;
  if (arm === 'direct') {
    return `${task.spec}\n\n${footer}`;
  }
  if (arm === 'flow-conservation-mincut-advice') {
    return `${task.spec}\n\n${ADVICE_BLOCK}\n\n${footer}`;
  }
  if (arm === 'dinic-xor-residual-mincut') {
    return `${task.spec}\n\n${DINIC_BLOCK}\n\n${footer}`;
  }
  throw new Error(`Unknown arm: ${arm}`);
}
