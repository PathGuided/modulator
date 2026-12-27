import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TASKS_A } from './tasks-a.mjs';
import { TASKS_B } from './tasks-b.mjs';
import { runLcaVerifier } from './verifier.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

export const TASKS = [...TASKS_A, ...TASKS_B];

export const ROUTES = {
  'tencent/hy4.1-flash': ['tencent/hy4.1-flash', 'tencent/fp8', 'Tencent'],
  'deepseek/deepseek-v4.1-flash-1214': ['deepseek/deepseek-v4.1-flash-1214', 'pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistralai/mistral-5-nano', 'mistral/contributor', 'Mistral'],
};

export const ARM_GUIDANCE = {
  direct: '',
  'deep-tree-logarithmic-advice': [
    'Guidance:',
    'Avoid recursive DFS call-stack overflows on 28,000-node deep chain topologies, handle LCA vertex vs edge contributions accurately without off-by-one errors, and answer all 40,000 ancestor, LCA, subtree, and path queries in O(log N) time per query without O(N) parent climbing or per-query re-rooting.',
  ].join('\n'),
  'iterative-bfs-binary-lifting': [
    'Guidance — Stack-Safe Iterative BFS Tree Rooting + Binary-Lifting LCA & Path-Monoid Jump-Table Architecture:',
    '1. Iterative Queue BFS Rooting & Bottom-Up Subtree Sizes (ZERO Recursion Frames!):',
    '   - Never write recursive `function dfs(u, p)` (a 28,000-node linear chain overflows V8\'s ~10,000-frame call stack with `RangeError: Maximum call stack size exceeded`!).',
    '   - Build adjacency lists and traverse iteratively from `root` using `order = new Int32Array(N)`, `vis = new Uint8Array(N)`, `qh = 0, qt = 0` (`order[qt++] = root; vis[root] = 1; up[0][root] = root`). While `qh < qt`, pop `u = order[qh++]` and push each unvisited neighbor `v` setting `vis[v] = 1; depth[v] = depth[u] + 1; up[0][v] = u; order[qt++] = v`.',
    '   - Compute rooted subtree sizes iteratively in reverse BFS order (`subSize0 = new Int32Array(N).fill(1); for (let i = qt - 1; i >= 1; i--) subSize0[up[0][order[i]]] += subSize0[order[i]]`).',
    '2. Binary-Lifting Ancestor & Directed/Undirected Path-Monoid Tables (`LOG = 16` since `2^15 = 32,768 > 28,000`):',
    '   - Allocate `up = Array.from({ length: 16 }, () => new Int32Array(N))`; fill `for (let k = 1; k < 16; k++) for (let u = 0; u < N; u++) up[k][u] = up[k - 1][up[k - 1][u]]`.',
    '   - `lift(u, steps)`: `let cur = u; for (let k = 0; k < 16; k++) if ((steps >>> k) & 1) cur = up[k][cur]; return cur;`.',
    '   - `lca(u, v)`: use mutable `let a = u, b = v; if (depth[a] < depth[b]) { const tmp = a; a = b; b = tmp; } a = lift(a, depth[a] - depth[b]); if (a === b) return a; for (let k = 15; k >= 0; k--) { if (up[k][a] !== up[k][b]) { a = up[k][a]; b = up[k][b]; } } return up[0][a];`.',
    '   - Edge vs Vertex Path Monoids (`w = lca(u, v)`):',
    '     * Invertible edge sums: `(pref[u] - pref[w]) + (pref[v] - pref[w])` (for asymmetric `u -> v` costs, maintain `prefUp[x]` for `x -> root` and `prefDown[x]` for `root -> x`, giving `(prefUp[u] - prefUp[w]) + (prefDown[v] - prefDown[w])`).',
    '     * Vertex XOR along `u <-> v`: `prefXor[u] ^ prefXor[v] ^ vertexTag[w]` (always re-XOR `vertexTag[w]` so the LCA vertex is not canceled!).',
    '     * Non-invertible jump monoids (`min`, `max`, bitwise `|`, modular product, asymmetric `upAgg[k][x]` / `downAgg[k][x]`): fold `depth[u] - depth[w]` jump blocks from `u` and `depth[v] - depth[w]` jump blocks from `v`; for **vertex** min/max/OR queries, explicitly combine `vertexVal[w]` at `w = lca(u, v)`!',
    '     * `stepToward(u, v, step)`: let `du = depth[u] - depth[w]`, `dv = depth[v] - depth[w]`; if `step <= du` return `lift(u, step)`, else return `lift(v, du + dv - step)`. For budget-bounded advance along `u -> w -> v`, binary-lift `k = 15 .. 0` up `u -> w` if `budget < upCost`, else binary-lift `cur` from `v` toward `w` skipping ancestors where `prefDown[anc] - prefDown[w] > budget - upCost` and take `up[0][cur]`.',
    '3. O(log N) Unrooted Virtual-Root, 3-Terminal Steiner, & 4-LCA Two-Path Intersection Identities:',
    '   - `rerootedLca(r, u, v)` (and the 3-terminal Steiner meeting center of `{a, b, c}`) equals `lca(u, v) ^ lca(u, r) ^ lca(v, r)`, with 3-terminal Steiner weight `dist[a] + dist[b] + dist[c] - dist[lca(a, b)] - dist[lca(b, c)] - dist[lca(c, a)]`.',
    '   - When rooted at `r`: if `node === r`, `rerootedSubtreeSize = N` and `rerootedParent = -1`; else if `depth[node] < depth[r] && lift(r, depth[r] - depth[node]) === node` (`node` is strict root-0 ancestor of `r`), let `child = lift(r, depth[r] - depth[node] - 1)`, then `rerootedSubtreeSize = N - subSize0[child]` and `rerootedParent = child`; else `rerootedSubtreeSize = subSize0[node]` and `rerootedParent = up[0][node]`.',
    '   - Two-path vertex intersection `(a <-> b)` vs `(c <-> d)`: let `w1 = lca(a, b)`, `w2 = lca(c, d)`, sort `[lca(a, c), lca(a, d), lca(b, c), lca(b, d)]` by `depth` descending to pick top two `x, y`; if `depth[lca(x, y)] < Math.max(depth[w1], depth[w2])` return `0`, else return `(depth[x] + depth[y] - 2 * depth[lca(x, y)]) + 1`.',
  ].join('\n'),
};

export function buildLcaPrompt(task, arm) {
  const guidance = ARM_GUIDANCE[arm];
  if (guidance === undefined) throw new Error(`Unknown arm: ${arm}`);
  return [
    task.spec,
    guidance ? `\n${guidance}` : '',
    `\nReturn ONLY a single fenced \`\`\`js code block defining \`${task.fnName}\` (plain JavaScript only — no TypeScript types, no \`import\` or \`export\` keywords).`,
  ].join('\n');
}

export function gradeLcaSubmission(task, code) {
  return runLcaVerifier(code, task.fnName, task.verifierSource, 1500);
}

export function readTrialJson(name, trialId = 'stack-safe-deep-tree-lca-and-path-monoids') {
  return JSON.parse(readFileSync(join(HERE, 'trials', trialId, `${name}.json`), 'utf8'));
}
