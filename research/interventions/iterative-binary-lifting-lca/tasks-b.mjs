export const TASKS_B = [
  // ---------------------------------------------------------------------------
  // Task 6: Git Commit Tree Merge-Base, Ahead/Behind & Symmetric Churn (`git-commit-tree-merge-base-and-ahead-behind`)
  // ---------------------------------------------------------------------------
  {
    id: 'git-commit-tree-merge-base-and-ahead-behind',
    fnName: 'createCommitHistoryIndex',
    spec: [
      'Implement `createCommitHistoryIndex(numCommits, parentOf, diffChurn)` in JavaScript for a single-parent Git repository commit tree (`1 <= numCommits <= 28,000`; exactly one root commit `root` has `parentOf[root] === -1` and `diffChurn[root] === 0`; every other commit `c` has `0 <= parentOf[c] < numCommits` — **not necessarily topologically ordered by index** — and `diffChurn[c] >= 0` lines changed between `parentOf[c]` and `c`).',
      'Expose three methods supporting `40,000+` queries:',
      '- `mergeBase(commitA, commitB)`: lowest common ancestor commit of `commitA` and `commitB`.',
      '- `aheadBehind(commitA, commitB)`: returns `{ ahead, behind, symmetricChurn }` where `ahead` is the number of commits reachable from `commitA` after `mb = mergeBase(commitA, commitB)`, `behind` is the number of commits reachable from `commitB` after `mb`, and `symmetricChurn` is the sum of `diffChurn` over those `ahead + behind` commits (**excluding `diffChurn[mb]` itself**).',
      '- `firstParentSkip(commit, steps)`: returns the `steps`-th ancestor of `commit` (`-1` if `steps < 0` or `steps` exceeds `commit`\'s depth from the root commit).',
    ].join('\n'),
    oracleCode: `function createCommitHistoryIndex(numCommits, parentOf, diffChurn) {
  const N = numCommits;
  const LOG = 16;
  const head = new Int32Array(N).fill(-1);
  const nxt = new Int32Array(N);
  let root = 0;
  for (let c = 0; c < N; c++) {
    const p = parentOf[c];
    if (p === -1) {
      root = c;
    } else {
      nxt[c] = head[p];
      head[p] = c;
    }
  }

  const depth = new Int32Array(N);
  const prefChurn = new Float64Array(N);
  const up = Array.from({ length: LOG }, () => new Int32Array(N));
  const q = new Int32Array(N);
  let qh = 0, qt = 0;
  up[0][root] = root;
  prefChurn[root] = 0;
  q[qt++] = root;

  while (qh < qt) {
    const u = q[qh++];
    for (let v = head[u]; v !== -1; v = nxt[v]) {
      depth[v] = depth[u] + 1;
      up[0][v] = u;
      prefChurn[v] = prefChurn[u] + diffChurn[v];
      q[qt++] = v;
    }
  }

  for (let k = 1; k < LOG; k++) {
    const p = up[k - 1], c = up[k];
    for (let u = 0; u < N; u++) c[u] = p[p[u]];
  }

  function lift(u, steps) {
    let cur = u;
    for (let k = 0; k < LOG; k++) if ((steps >>> k) & 1) cur = up[k][cur];
    return cur;
  }

  function mergeBase(commitA, commitB) {
    let a = commitA, b = commitB;
    if (depth[a] < depth[b]) { const t = a; a = b; b = t; }
    a = lift(a, depth[a] - depth[b]);
    if (a === b) return a;
    for (let k = LOG - 1; k >= 0; k--) {
      if (up[k][a] !== up[k][b]) { a = up[k][a]; b = up[k][b]; }
    }
    return up[0][a];
  }

  function aheadBehind(commitA, commitB) {
    const mb = mergeBase(commitA, commitB);
    return {
      ahead: depth[commitA] - depth[mb],
      behind: depth[commitB] - depth[mb],
      symmetricChurn: (prefChurn[commitA] - prefChurn[mb]) + (prefChurn[commitB] - prefChurn[mb]),
    };
  }

  function firstParentSkip(commit, steps) {
    if (steps < 0 || steps > depth[commit]) return -1;
    return lift(commit, steps);
  }

  return { mergeBase, aheadBehind, firstParentSkip };
}`,
    naiveCode: `function createCommitHistoryIndex(numCommits, parentOf, diffChurn) {
  // BUG: assumes parentOf[c] < c in single pass! Fails when commit IDs are non-topological!
  const depth = new Int32Array(numCommits);
  for (let c = 0; c < numCommits; c++) {
    if (parentOf[c] !== -1) depth[c] = depth[parentOf[c]] + 1;
  }
  return {
    mergeBase: () => 0,
    aheadBehind: (a, b) => ({ ahead: depth[a], behind: depth[b], symmetricChurn: diffChurn[a] + diffChurn[b] }),
    firstParentSkip: () => -1,
  };
}`,
    verifierSource: `((createCommitHistoryIndex) => {
      // Non-topological IDs: root is commit 3!
      // 3 (root, churn=0) -> 4 (churn=100) -> { 1 (churn=25) -> 0 (churn=15), 2 (churn=60) }
      // mergeBase(0, 2) = 4! ahead(0, 2) = 2 (commits 1, 0 -> churn 40), behind(0, 2) = 1 (commit 2 -> churn 60) => symmetricChurn = 100 (NOT 200!)
      const git = createCommitHistoryIndex(
        5,
        [1, 4, 4, -1, 3],
        [15, 25, 60, 0, 100]
      );
      if (git.mergeBase(0, 2) !== 4) {
        throw new Error('[PathMonoidOrLcaOffByOne] Non-topological mergeBase expected 4, got ' + git.mergeBase(0, 2));
      }
      const ab = git.aheadBehind(0, 2);
      if (ab.ahead !== 2 || ab.behind !== 1 || ab.symmetricChurn !== 100) {
        throw new Error('[PathMonoidOrLcaOffByOne] aheadBehind off-by-one on mergeBase churn: ' + JSON.stringify(ab));
      }
      if (git.firstParentSkip(0, 3) !== 3 || git.firstParentSkip(0, 4) !== -1) {
        throw new Error('[PathMonoidOrLcaOffByOne] firstParentSkip failed');
      }

      // Scale: 28,000-commit reversed-index chain (root = N - 1, parentOf[i] = i + 1)!
      const N = 28000;
      const par = new Array(N), ch = new Array(N);
      for (let i = 0; i < N - 1; i++) { par[i] = i + 1; ch[i] = (i % 50) + 1; }
      par[N - 1] = -1; ch[N - 1] = 0;
      const big = createCommitHistoryIndex(N, par, ch);
      let s = 0;
      for (let q = 0; q < 40000; q++) {
        const a = q & 255, b = (q * 97) % N;
        const r = big.aheadBehind(a, b);
        s += r.ahead + r.behind + r.symmetricChurn + big.firstParentSkip(0, 25000);
      }
      if (!Number.isFinite(s) || s <= 0) throw new Error('[PathMonoidOrLcaOffByOne] Scale commit history failed');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 7: 3-Terminal Steiner Hub & Two-Path Vertex Intersection Oracle (`steiner-three-terminal-hub-and-intersection`)
  // ---------------------------------------------------------------------------
  {
    id: 'steiner-three-terminal-hub-and-intersection',
    fnName: 'createTreePathGeometryOracle',
    spec: [
      'Implement `createTreePathGeometryOracle(numVertices, weightedEdges)` in JavaScript for a weighted tree (`1 <= numVertices <= 28,000`, `weightedEdges`: array of `numVertices - 1` tuples `[u, v, weight]` with `weight > 0`).',
      'Expose two methods supporting `40,000+` queries:',
      '- `threeTerminalSteiner(a, b, c)`: returns `{ centerVertex: number, steinerWeight: number }` where `centerVertex` is the unique vertex belonging to all three simple paths `(a <-> b)`, `(b <-> c)`, and `(c <-> a)`, and `steinerWeight` is the total edge weight of the minimal connected subtree spanning `{a, b, c}`.',
      '- `sharedVertexCountOnPaths(a, b, c, d)`: returns the exact number of vertices common to simple path `(a <-> b)` and simple path `(c <-> d)` (`0` when the two paths are vertex-disjoint).',
    ].join('\n'),
    oracleCode: `function createTreePathGeometryOracle(numVertices, weightedEdges) {
  const N = numVertices;
  const LOG = 16;
  const head = new Int32Array(N).fill(-1);
  const to = new Int32Array(2 * Math.max(0, N - 1));
  const wt = new Float64Array(2 * Math.max(0, N - 1));
  const nxt = new Int32Array(2 * Math.max(0, N - 1));
  let ep = 0;
  for (let i = 0; i < weightedEdges.length; i++) {
    const [u, v, w] = weightedEdges[i];
    to[ep] = v; wt[ep] = w; nxt[ep] = head[u]; head[u] = ep++;
    to[ep] = u; wt[ep] = w; nxt[ep] = head[v]; head[v] = ep++;
  }

  const depth = new Int32Array(N);
  const distW = new Float64Array(N);
  const up = Array.from({ length: LOG }, () => new Int32Array(N));
  const vis = new Uint8Array(N);
  const q = new Int32Array(N);
  let qh = 0, qt = 0;
  vis[0] = 1;
  up[0][0] = 0;
  q[qt++] = 0;

  while (qh < qt) {
    const u = q[qh++];
    for (let e = head[u]; e !== -1; e = nxt[e]) {
      const v = to[e];
      if (!vis[v]) {
        vis[v] = 1;
        depth[v] = depth[u] + 1;
        distW[v] = distW[u] + wt[e];
        up[0][v] = u;
        q[qt++] = v;
      }
    }
  }

  for (let k = 1; k < LOG; k++) {
    const p = up[k - 1], c = up[k];
    for (let u = 0; u < N; u++) c[u] = p[p[u]];
  }

  function lift(u, steps) {
    let cur = u;
    for (let k = 0; k < LOG; k++) if ((steps >>> k) & 1) cur = up[k][cur];
    return cur;
  }

  function lca(u, v) {
    let a = u, b = v;
    if (depth[a] < depth[b]) { const t = a; a = b; b = t; }
    a = lift(a, depth[a] - depth[b]);
    if (a === b) return a;
    for (let k = LOG - 1; k >= 0; k--) {
      if (up[k][a] !== up[k][b]) { a = up[k][a]; b = up[k][b]; }
    }
    return up[0][a];
  }

  function hopDist(u, v) {
    const w = lca(u, v);
    return depth[u] + depth[v] - 2 * depth[w];
  }

  return {
    threeTerminalSteiner(a, b, c) {
      const lab = lca(a, b), lbc = lca(b, c), lca_ = lca(c, a);
      const centerVertex = lab ^ lbc ^ lca_;
      const steinerWeight = distW[a] + distW[b] + distW[c] - distW[lab] - distW[lbc] - distW[lca_];
      return { centerVertex, steinerWeight };
    },
    sharedVertexCountOnPaths(a, b, c, d) {
      const w1 = lca(a, b), w2 = lca(c, d);
      const cands = [lca(a, c), lca(a, d), lca(b, c), lca(b, d)];
      cands.sort((x, y) => depth[y] - depth[x]);
      const x = cands[0], y = cands[1];
      const wxy = lca(x, y);
      const floorDepth = depth[w1] > depth[w2] ? depth[w1] : depth[w2];
      if (depth[wxy] < floorDepth) return 0;
      return hopDist(x, y) + 1;
    },
  };
}`,
    naiveCode: `function createTreePathGeometryOracle(numVertices, weightedEdges) {
  const adj = Array.from({ length: numVertices }, () => []);
  for (const [u, v, w] of weightedEdges) { adj[u].push([v, w]); adj[v].push([u, w]); }
  function dfs(u, p) { for (const [v] of adj[u]) if (v !== p) dfs(v, u); }
  dfs(0, -1); // V8 stack overflow on 28,000-vertex chain
  return {
    threeTerminalSteiner: () => ({ centerVertex: 0, steinerWeight: 0 }),
    sharedVertexCountOnPaths: () => 0,
  };
}`,
    verifierSource: `((createTreePathGeometryOracle) => {
      // Tree: 0-1(5), 1-2(7), 1-3(11), 2-4(13), 2-5(17), 3-6(19) (N=7)
      const g = createTreePathGeometryOracle(7, [
        [0, 1, 5],
        [1, 2, 7],
        [1, 3, 11],
        [2, 4, 13],
        [2, 5, 17],
        [3, 6, 19],
      ]);
      // Steiner({4, 5, 6}): paths meet at 2! Edges: 2-4(13) + 2-5(17) + 2-1(7) + 1-3(11) + 3-6(19) = 67!
      const st = g.threeTerminalSteiner(4, 5, 6);
      if (st.centerVertex !== 2 || st.steinerWeight !== 67) {
        throw new Error('[RerootedOrSteinerIdentityBug] Expected Steiner {2, 67}, got ' + JSON.stringify(st));
      }
      // Two-path intersections:
      // P1 = (4 <-> 6) = [4, 2, 1, 3, 6], P2 = (5 <-> 0) = [5, 2, 1, 0] -> shared [2, 1] = 2 vertices!
      // Disjoint: P1 = (4 <-> 5) = [4, 2, 5], P2 = (0 <-> 6) = [0, 1, 3, 6] -> 0 vertices!
      // Single-point touch: P1 = (4 <-> 5) = [4, 2, 5], P2 = (2 <-> 6) = [2, 1, 3, 6] -> 1 vertex ({2})!
      if (
        g.sharedVertexCountOnPaths(4, 6, 5, 0) !== 2 ||
        g.sharedVertexCountOnPaths(4, 5, 0, 6) !== 0 ||
        g.sharedVertexCountOnPaths(4, 5, 2, 6) !== 1
      ) {
        throw new Error('[RerootedOrSteinerIdentityBug] sharedVertexCountOnPaths failed');
      }

      const N = 28000;
      const edges = new Array(N - 1);
      for (let i = 0; i < N - 1; i++) edges[i] = [i, i + 1, 2];
      const big = createTreePathGeometryOracle(N, edges);
      let s = 0;
      for (let q = 0; q < 40000; q++) {
        const a = q & 255, b = N - 1 - (q & 255), c = (q * 73) % N, d = (q * 139) % N;
        s += big.threeTerminalSteiner(a, b, c).steinerWeight + big.sharedVertexCountOnPaths(a, b, c, d);
      }
      if (!Number.isFinite(s) || s <= 0) throw new Error('[RerootedOrSteinerIdentityBug] Scale geometry oracle failed');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 8: Filesystem Relative-Path Up/Down Compiler & Depth Ancestor (`filesystem-relative-path-up-down-compiler`)
  // ---------------------------------------------------------------------------
  {
    id: 'filesystem-relative-path-up-down-compiler',
    fnName: 'createDirectoryTreeResolver',
    spec: [
      'Implement `createDirectoryTreeResolver(numDirs, dirLinks)` in JavaScript for a virtual filesystem tree rooted at directory `0` (`/`) (`1 <= numDirs <= 28,000`, `dirLinks`: array of `numDirs - 1` undirected tree links `[u, v]`).',
      'Expose two methods supporting `40,000+` queries:',
      '- `compileRelativeJump(fromDir, toDir)`: returns `{ upCount: number, downCount: number, commonBaseDir: number, firstHopDir: number }` where `commonBaseDir` is the lowest common ancestor directory of `fromDir` and `toDir`, `upCount` is the number of `..` parent transitions from `fromDir` to `commonBaseDir`, `downCount` is the number of child transitions from `commonBaseDir` to `toDir`, and `firstHopDir` is `fromDir` when `fromDir === toDir`, else the immediate adjacent directory entered on the very first step from `fromDir` toward `toDir`.',
      '- `ancestorAtExactDepth(dir, targetDepth)`: returns the ancestor of `dir` whose root depth from `0` equals `targetDepth` (`-1` if `targetDepth < 0` or `targetDepth` exceeds `dir`\'s root depth).',
    ].join('\n'),
    oracleCode: `function createDirectoryTreeResolver(numDirs, dirLinks) {
  const N = numDirs;
  const LOG = 16;
  const head = new Int32Array(N).fill(-1);
  const to = new Int32Array(2 * Math.max(0, N - 1));
  const nxt = new Int32Array(2 * Math.max(0, N - 1));
  let ep = 0;
  for (let i = 0; i < dirLinks.length; i++) {
    const [u, v] = dirLinks[i];
    to[ep] = v; nxt[ep] = head[u]; head[u] = ep++;
    to[ep] = u; nxt[ep] = head[v]; head[v] = ep++;
  }

  const depth = new Int32Array(N);
  const up = Array.from({ length: LOG }, () => new Int32Array(N));
  const vis = new Uint8Array(N);
  const q = new Int32Array(N);
  let qh = 0, qt = 0;
  vis[0] = 1;
  up[0][0] = 0;
  q[qt++] = 0;

  while (qh < qt) {
    const u = q[qh++];
    for (let e = head[u]; e !== -1; e = nxt[e]) {
      const v = to[e];
      if (!vis[v]) {
        vis[v] = 1;
        depth[v] = depth[u] + 1;
        up[0][v] = u;
        q[qt++] = v;
      }
    }
  }

  for (let k = 1; k < LOG; k++) {
    const p = up[k - 1], c = up[k];
    for (let u = 0; u < N; u++) c[u] = p[p[u]];
  }

  function lift(u, steps) {
    let cur = u;
    for (let k = 0; k < LOG; k++) if ((steps >>> k) & 1) cur = up[k][cur];
    return cur;
  }

  function lca(u, v) {
    let a = u, b = v;
    if (depth[a] < depth[b]) { const t = a; a = b; b = t; }
    a = lift(a, depth[a] - depth[b]);
    if (a === b) return a;
    for (let k = LOG - 1; k >= 0; k--) {
      if (up[k][a] !== up[k][b]) { a = up[k][a]; b = up[k][b]; }
    }
    return up[0][a];
  }

  return {
    compileRelativeJump(fromDir, toDir) {
      if (fromDir === toDir) {
        return { upCount: 0, downCount: 0, commonBaseDir: fromDir, firstHopDir: fromDir };
      }
      const w = lca(fromDir, toDir);
      const upCount = depth[fromDir] - depth[w];
      const downCount = depth[toDir] - depth[w];
      const firstHopDir = upCount > 0 ? up[0][fromDir] : lift(toDir, downCount - 1);
      return { upCount, downCount, commonBaseDir: w, firstHopDir };
    },
    ancestorAtExactDepth(dir, targetDepth) {
      if (targetDepth < 0 || targetDepth > depth[dir]) return -1;
      return lift(dir, depth[dir] - targetDepth);
    },
  };
}`,
    naiveCode: `function createDirectoryTreeResolver(numDirs, dirLinks) {
  const adj = Array.from({ length: numDirs }, () => []);
  for (const [u, v] of dirLinks) { adj[u].push(v); adj[v].push(u); }
  const par = new Int32Array(numDirs).fill(-1), dep = new Int32Array(numDirs);
  const q = [0]; par[0] = 0;
  for (let h = 0; h < q.length; h++) {
    for (const v of adj[q[h]]) if (par[v] === -1) { par[v] = q[h]; dep[v] = dep[q[h]] + 1; q.push(v); }
  }
  return {
    compileRelativeJump(a, b) {
      let x = a, y = b;
      while (dep[x] > dep[y]) x = par[x]; // O(N) per query -> timeout!
      while (dep[y] > dep[x]) y = par[y];
      while (x !== y) { x = par[x]; y = par[y]; }
      return { upCount: dep[a] - dep[x], downCount: dep[b] - dep[x], commonBaseDir: x, firstHopDir: par[a] };
    },
    ancestorAtExactDepth: () => -1,
  };
}`,
    verifierSource: `((createDirectoryTreeResolver) => {
      // 0 - 1 - 2 - 3, 1 - 4
      const fs = createDirectoryTreeResolver(5, [[0, 1], [1, 2], [2, 3], [1, 4]]);
      // Downward jump 1 -> 3: upCount=0, downCount=2, commonBase=1, firstHopDir=2!
      const jDown = fs.compileRelativeJump(1, 3);
      if (jDown.upCount !== 0 || jDown.downCount !== 2 || jDown.commonBaseDir !== 1 || jDown.firstHopDir !== 2) {
        throw new Error('[PathMonoidOrLcaOffByOne] Downward firstHopDir expected 2, got ' + JSON.stringify(jDown));
      }
      // Cross jump 3 -> 4: upCount=2, downCount=1, commonBase=1, firstHopDir=2!
      const jCross = fs.compileRelativeJump(3, 4);
      if (jCross.upCount !== 2 || jCross.downCount !== 1 || jCross.commonBaseDir !== 1 || jCross.firstHopDir !== 2) {
        throw new Error('[PathMonoidOrLcaOffByOne] Cross jump failed: ' + JSON.stringify(jCross));
      }
      if (fs.ancestorAtExactDepth(3, 1) !== 1 || fs.ancestorAtExactDepth(3, 0) !== 0 || fs.ancestorAtExactDepth(3, 4) !== -1) {
        throw new Error('[PathMonoidOrLcaOffByOne] ancestorAtExactDepth failed');
      }

      const N = 28000;
      const links = new Array(N - 1);
      for (let i = 0; i < N - 1; i++) links[i] = [i, i + 1];
      const big = createDirectoryTreeResolver(N, links);
      let s = 0;
      for (let q = 0; q < 40000; q++) {
        const a = q & 255, b = N - 1 - (q & 255);
        s += big.compileRelativeJump(a, b).firstHopDir + big.ancestorAtExactDepth(N - 1, q % N);
      }
      if (!Number.isInteger(s) || s <= 0) throw new Error('[PathMonoidOrLcaOffByOne] Scale directory resolver failed');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 9: Radial Power Grid Impedance, Vertex-Bottleneck Capacity & Fault Breaker (`radial-power-grid-impedance-and-breaker`)
  // ---------------------------------------------------------------------------
  {
    id: 'radial-power-grid-impedance-and-breaker',
    fnName: 'createRadialFeederGrid',
    spec: [
      'Implement `createRadialFeederGrid(numBuses, busCapacityAmps, feederLines)` in JavaScript for a radial electrical distribution tree rooted at primary substation `0` (`1 <= numBuses <= 28,000`, `busCapacityAmps`: array of `numBuses` positive numbers, `feederLines`: array of `numBuses - 1` tuples `[u, v, impedanceMilliOhm]` with `impedanceMilliOhm > 0`).',
      'Expose three methods supporting `40,000+` queries:',
      '- `pathImpedance(busA, busB)`: exact sum of `impedanceMilliOhm` along the simple path `busA <-> busB` (`0` when `busA === busB`).',
      '- `bottleneckBusCapacity(busA, busB)`: minimum `busCapacityAmps[x]` across **every bus `x` visited on the simple path `busA <-> busB` (including `busA`, `busB`, and their lowest common ancestor bus)**.',
      '- `highestIsolatorWithinImpedance(faultBus, maxImpedance)`: climbing from `faultBus` toward substation `0`, return the highest ancestor bus `anc` satisfying `pathImpedance(faultBus, anc) <= maxImpedance`.',
    ].join('\n'),
    oracleCode: `function createRadialFeederGrid(numBuses, busCapacityAmps, feederLines) {
  const N = numBuses;
  const LOG = 16;
  const head = new Int32Array(N).fill(-1);
  const to = new Int32Array(2 * Math.max(0, N - 1));
  const imp = new Float64Array(2 * Math.max(0, N - 1));
  const nxt = new Int32Array(2 * Math.max(0, N - 1));
  let ep = 0;
  for (let i = 0; i < feederLines.length; i++) {
    const [u, v, z] = feederLines[i];
    to[ep] = v; imp[ep] = z; nxt[ep] = head[u]; head[u] = ep++;
    to[ep] = u; imp[ep] = z; nxt[ep] = head[v]; head[v] = ep++;
  }

  const depth = new Int32Array(N);
  const prefZ = new Float64Array(N);
  const up = Array.from({ length: LOG }, () => new Int32Array(N));
  const minCap = Array.from({ length: LOG }, () => new Float64Array(N));

  const vis = new Uint8Array(N);
  const q = new Int32Array(N);
  let qh = 0, qt = 0;
  vis[0] = 1;
  up[0][0] = 0;
  q[qt++] = 0;

  while (qh < qt) {
    const u = q[qh++];
    minCap[0][u] = busCapacityAmps[u];
    for (let e = head[u]; e !== -1; e = nxt[e]) {
      const v = to[e];
      if (!vis[v]) {
        vis[v] = 1;
        depth[v] = depth[u] + 1;
        prefZ[v] = prefZ[u] + imp[e];
        up[0][v] = u;
        q[qt++] = v;
      }
    }
  }

  for (let k = 1; k < LOG; k++) {
    const upP = up[k - 1], upC = up[k];
    const mcP = minCap[k - 1], mcC = minCap[k];
    for (let u = 0; u < N; u++) {
      const m = upP[u];
      upC[u] = upP[m];
      mcC[u] = mcP[u] < mcP[m] ? mcP[u] : mcP[m];
    }
  }

  function lift(u, steps) {
    let cur = u;
    for (let k = 0; k < LOG; k++) if ((steps >>> k) & 1) cur = up[k][cur];
    return cur;
  }

  function lca(u, v) {
    let a = u, b = v;
    if (depth[a] < depth[b]) { const t = a; a = b; b = t; }
    a = lift(a, depth[a] - depth[b]);
    if (a === b) return a;
    for (let k = LOG - 1; k >= 0; k--) {
      if (up[k][a] !== up[k][b]) { a = up[k][a]; b = up[k][b]; }
    }
    return up[0][a];
  }

  function foldCap(u, steps) {
    let cur = u, mn = Infinity;
    for (let k = 0; k < LOG; k++) {
      if ((steps >>> k) & 1) {
        if (minCap[k][cur] < mn) mn = minCap[k][cur];
        cur = up[k][cur];
      }
    }
    return mn;
  }

  return {
    pathImpedance(busA, busB) {
      const w = lca(busA, busB);
      return prefZ[busA] + prefZ[busB] - 2 * prefZ[w];
    },
    bottleneckBusCapacity(busA, busB) {
      const w = lca(busA, busB);
      const mA = foldCap(busA, depth[busA] - depth[w]);
      const mB = foldCap(busB, depth[busB] - depth[w]);
      const mW = busCapacityAmps[w];
      return Math.min(mA, mB, mW);
    },
    highestIsolatorWithinImpedance(faultBus, maxImpedance) {
      let cur = faultBus, rem = maxImpedance;
      for (let k = LOG - 1; k >= 0; k--) {
        const anc = up[k][cur];
        const dz = prefZ[cur] - prefZ[anc];
        if (dz <= rem) {
          rem -= dz;
          cur = anc;
        }
      }
      return cur;
    },
  };
}`,
    naiveCode: `function createRadialFeederGrid(numBuses, busCapacityAmps, feederLines) {
  const adj = Array.from({ length: numBuses }, () => []);
  for (const [u, v, z] of feederLines) { adj[u].push([v, z]); adj[v].push([u, z]); }
  function dfs(u, p) { for (const [v] of adj[u]) if (v !== p) dfs(v, u); }
  dfs(0, -1); // V8 stack overflow on 28,000-bus radial feeder!
  return { pathImpedance: () => 0, bottleneckBusCapacity: () => 0, highestIsolatorWithinImpedance: () => 0 };
}`,
    verifierSource: `((createRadialFeederGrid) => {
      // 0(cap=500) - 1(cap=80!) - 2(cap=300), 1 - 3(cap=250)
      // Path 2 <-> 3 has bottleneck at LCA vertex 1 (cap = 80)!
      // (If vertex 1 is omitted at LCA join, returns min(300, 250) = 250 WRONG!)
      const grid = createRadialFeederGrid(
        4,
        [500, 80, 300, 250],
        [[0, 1, 15], [1, 2, 20], [1, 3, 25]]
      );
      if (grid.pathImpedance(2, 3) !== 45) {
        throw new Error('[PathMonoidOrLcaOffByOne] pathImpedance expected 45');
      }
      if (grid.bottleneckBusCapacity(2, 3) !== 80 || grid.bottleneckBusCapacity(2, 2) !== 300) {
        throw new Error('[PathMonoidOrLcaOffByOne] bottleneckBusCapacity omitted LCA vertex capacity: got ' + grid.bottleneckBusCapacity(2, 3));
      }
      if (grid.highestIsolatorWithinImpedance(2, 19) !== 2 || grid.highestIsolatorWithinImpedance(2, 20) !== 1 || grid.highestIsolatorWithinImpedance(2, 50) !== 0) {
        throw new Error('[PathMonoidOrLcaOffByOne] highestIsolatorWithinImpedance failed');
      }

      const N = 28000;
      const caps = new Array(N), lines = new Array(N - 1);
      for (let i = 0; i < N; i++) {
        caps[i] = 100 + (i % 400);
        if (i < N - 1) lines[i] = [i, i + 1, 5];
      }
      const big = createRadialFeederGrid(N, caps, lines);
      let s = 0;
      for (let q = 0; q < 40000; q++) {
        const a = N - 1 - (q & 255), b = q & 255;
        s += big.pathImpedance(a, b) + big.bottleneckBusCapacity(a, b) + big.highestIsolatorWithinImpedance(a, 50000);
      }
      if (!Number.isFinite(s) || s <= 0) throw new Error('[PathMonoidOrLcaOffByOne] Scale radial grid failed');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 10: BOM Assembly Path Tag XOR & Modular Quantity Multiplier (`bom-assembly-path-multiplier-and-xor-checksum`)
  // ---------------------------------------------------------------------------
  {
    id: 'bom-assembly-path-multiplier-and-xor-checksum',
    fnName: 'createAssemblyHierarchyOracle',
    spec: [
      'Implement `createAssemblyHierarchyOracle(numParts, partTags, assemblyLinks)` in JavaScript for a manufacturing Bill-of-Materials tree rooted at top assembly `0` (`1 <= numParts <= 28,000`, `partTags`: array of `numParts` 30-bit non-negative integers, `assemblyLinks`: array of `numParts - 1` undirected tuples `[u, v, qtyMultiplier]` where the edge connecting parent `p` to child `c` in the tree rooted at `0` means `1` unit of `p` requires `qtyMultiplier` integer units of `c`, `1 <= qtyMultiplier <= 100,000`).',
      'Expose two methods supporting `40,000+` queries:',
      '- `pathAuditTagXor(partA, partB)`: bitwise XOR (`^`) of `partTags[x]` across **every part `x` on the simple path `partA <-> partB` (inclusive of `partA`, `partB`, and their lowest common ancestor)**.',
      '- `cumulativeQuantityMod(ancestorPart, descendantPart)`: if `ancestorPart` is an ancestor of `descendantPart` in the root-`0` BOM tree, return the product of `qtyMultiplier` along `ancestorPart -> descendantPart` modulo `1_000_000_007` (`1` when `ancestorPart === descendantPart`), else return `0`.',
    ].join('\n'),
    oracleCode: `function createAssemblyHierarchyOracle(numParts, partTags, assemblyLinks) {
  const N = numParts;
  const LOG = 16;
  const MOD = 1000000007n;
  const head = new Int32Array(N).fill(-1);
  const to = new Int32Array(2 * Math.max(0, N - 1));
  const mult = new Int32Array(2 * Math.max(0, N - 1));
  const nxt = new Int32Array(2 * Math.max(0, N - 1));
  let ep = 0;
  for (let i = 0; i < assemblyLinks.length; i++) {
    const [u, v, m] = assemblyLinks[i];
    to[ep] = v; mult[ep] = m; nxt[ep] = head[u]; head[u] = ep++;
    to[ep] = u; mult[ep] = m; nxt[ep] = head[v]; head[v] = ep++;
  }

  const depth = new Int32Array(N);
  const prefXor = new Int32Array(N);
  const up = Array.from({ length: LOG }, () => new Int32Array(N));
  const prodUp = Array.from({ length: LOG }, () => new Int32Array(N).fill(1));

  const vis = new Uint8Array(N);
  const q = new Int32Array(N);
  let qh = 0, qt = 0;
  vis[0] = 1;
  up[0][0] = 0;
  prefXor[0] = partTags[0];
  q[qt++] = 0;

  while (qh < qt) {
    const u = q[qh++];
    for (let e = head[u]; e !== -1; e = nxt[e]) {
      const v = to[e];
      if (!vis[v]) {
        vis[v] = 1;
        depth[v] = depth[u] + 1;
        up[0][v] = u;
        prodUp[0][v] = mult[e];
        prefXor[v] = prefXor[u] ^ partTags[v];
        q[qt++] = v;
      }
    }
  }

  for (let k = 1; k < LOG; k++) {
    const upP = up[k - 1], upC = up[k];
    const prP = prodUp[k - 1], prC = prodUp[k];
    for (let u = 0; u < N; u++) {
      const m = upP[u];
      upC[u] = upP[m];
      prC[u] = Number((BigInt(prP[u]) * BigInt(prP[m])) % MOD);
    }
  }

  function lift(u, steps) {
    let cur = u;
    for (let k = 0; k < LOG; k++) if ((steps >>> k) & 1) cur = up[k][cur];
    return cur;
  }

  function lca(u, v) {
    let a = u, b = v;
    if (depth[a] < depth[b]) { const t = a; a = b; b = t; }
    a = lift(a, depth[a] - depth[b]);
    if (a === b) return a;
    for (let k = LOG - 1; k >= 0; k--) {
      if (up[k][a] !== up[k][b]) { a = up[k][a]; b = up[k][b]; }
    }
    return up[0][a];
  }

  return {
    pathAuditTagXor(partA, partB) {
      const w = lca(partA, partB);
      return prefXor[partA] ^ prefXor[partB] ^ partTags[w];
    },
    cumulativeQuantityMod(ancestorPart, descendantPart) {
      if (depth[ancestorPart] > depth[descendantPart]) return 0;
      const steps = depth[descendantPart] - depth[ancestorPart];
      let cur = descendantPart;
      let acc = 1n;
      for (let k = 0; k < LOG; k++) {
        if ((steps >>> k) & 1) {
          acc = (acc * BigInt(prodUp[k][cur])) % MOD;
          cur = up[k][cur];
        }
      }
      return cur === ancestorPart ? Number(acc) : 0;
    },
  };
}`,
    naiveCode: `function createAssemblyHierarchyOracle(numParts, partTags, assemblyLinks) {
  const adj = Array.from({ length: numParts }, () => []);
  for (const [u, v, m] of assemblyLinks) { adj[u].push([v, m]); adj[v].push([u, m]); }
  const par = new Int32Array(numParts).fill(-1), px = new Int32Array(numParts);
  const q = [0]; par[0] = 0; px[0] = partTags[0];
  for (let h = 0; h < q.length; h++) {
    for (const [v] of adj[q[h]]) if (par[v] === -1) { par[v] = q[h]; px[v] = px[q[h]] ^ partTags[v]; q.push(v); }
  }
  return {
    // BUG: forgets ^ partTags[lca], canceling LCA's tag to 0!
    pathAuditTagXor: (a, b) => px[a] ^ px[b],
    cumulativeQuantityMod: () => 0,
  };
}`,
    verifierSource: `((createAssemblyHierarchyOracle) => {
      // 0(tag=5) - 1(tag=12, qty=3) - 2(tag=9, qty=7), 1 - 3(tag=20, qty=11)
      // Path 2 <-> 3: 9 ^ 12 ^ 20 = 21! (Without ^ tag[1], 9 ^ 20 = 29 WRONG!)
      // Qty 0 -> 2: 3 * 7 = 21; Qty 2 -> 3 (not ancestor!): 0; Qty 2 -> 2: 1!
      const bom = createAssemblyHierarchyOracle(
        4,
        [5, 12, 9, 20],
        [[0, 1, 3], [1, 2, 7], [3, 1, 11]]
      );
      if (bom.pathAuditTagXor(2, 3) !== (9 ^ 12 ^ 20) || bom.pathAuditTagXor(2, 2) !== 9) {
        throw new Error('[PathMonoidOrLcaOffByOne] pathAuditTagXor omitted LCA vertex tag: got ' + bom.pathAuditTagXor(2, 3));
      }
      if (
        bom.cumulativeQuantityMod(0, 2) !== 21 ||
        bom.cumulativeQuantityMod(1, 3) !== 11 ||
        bom.cumulativeQuantityMod(2, 3) !== 0 ||
        bom.cumulativeQuantityMod(2, 2) !== 1
      ) {
        throw new Error('[PathMonoidOrLcaOffByOne] cumulativeQuantityMod failed');
      }

      const N = 28000;
      const tags = new Array(N), links = new Array(N - 1);
      for (let i = 0; i < N; i++) {
        tags[i] = (i * 2654435761) & 0x3fffffff;
        if (i < N - 1) links[i] = [i, i + 1, 99991];
      }
      const big = createAssemblyHierarchyOracle(N, tags, links);
      let s = 0;
      for (let q = 0; q < 40000; q++) {
        const a = q & 255, b = N - 1 - (q & 255);
        s = (s + big.pathAuditTagXor(a, b) + big.cumulativeQuantityMod(a, b)) % 1000000007;
      }
      if (!Number.isInteger(s) || s <= 0) throw new Error('[PathMonoidOrLcaOffByOne] Scale BOM oracle failed');
      return true;
    })`,
  },
];
