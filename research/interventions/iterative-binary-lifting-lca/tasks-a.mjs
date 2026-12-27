export const TASKS_A = [
  // ---------------------------------------------------------------------------
  // Task 1: Cloud IAM Nested Org-Unit Policy Inheritance & Audit Mask (`iam-org-policy-inheritance-resolver`)
  // ---------------------------------------------------------------------------
  {
    id: 'iam-org-policy-inheritance-resolver',
    fnName: 'createIamOrgPolicyEngine',
    spec: [
      'Implement `createIamOrgPolicyEngine(numUnits, parentChildLinks, allowMasks, denyMasks)` in JavaScript for a cloud IAM organizational hierarchy rooted at unit `0` (`1 <= numUnits <= 28,000`, `parentChildLinks`: array of `numUnits - 1` undirected tree links `[u, v]`, `allowMasks` & `denyMasks`: arrays of `numUnits` 30-bit non-negative integers `0 <= mask < 2^30`).',
      'Expose three methods supporting `40,000+` queries:',
      '- `isAncestorUnit(anc, desc)`: returns `true` iff `anc` lies on the path from root `0` to `desc` (`true` when `anc === desc`).',
      '- `commonGoverningUnit(u, v)`: returns the lowest common ancestor organizational unit of `u` and `v`.',
      '- `effectivePermissionsOnPath(u, v)`: across **every unit `x` on the simple path between `u` and `v` (inclusive of `u`, `v`, and `commonGoverningUnit(u, v)`)**, let `unionAllow` be the bitwise OR of `allowMasks[x]` and `unionDeny` be the bitwise OR of `denyMasks[x]`; return `(unionAllow & (~unionDeny)) & 0x3fffffff`.',
    ].join('\n'),
    oracleCode: `function createIamOrgPolicyEngine(numUnits, parentChildLinks, allowMasks, denyMasks) {
  const N = numUnits;
  const LOG = 16;
  const head = new Int32Array(N).fill(-1);
  const to = new Int32Array(2 * Math.max(0, N - 1));
  const nxt = new Int32Array(2 * Math.max(0, N - 1));
  let ePtr = 0;
  for (let i = 0; i < parentChildLinks.length; i++) {
    const [u, v] = parentChildLinks[i];
    to[ePtr] = v; nxt[ePtr] = head[u]; head[u] = ePtr++;
    to[ePtr] = u; nxt[ePtr] = head[v]; head[v] = ePtr++;
  }

  const depth = new Int32Array(N);
  const up = Array.from({ length: LOG }, () => new Int32Array(N));
  const allowAgg = Array.from({ length: LOG }, () => new Int32Array(N));
  const denyAgg = Array.from({ length: LOG }, () => new Int32Array(N));

  const vis = new Uint8Array(N);
  const q = new Int32Array(N);
  let qh = 0, qt = 0;
  vis[0] = 1;
  up[0][0] = 0;
  q[qt++] = 0;
  while (qh < qt) {
    const u = q[qh++];
    allowAgg[0][u] = allowMasks[u];
    denyAgg[0][u] = denyMasks[u];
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
    const upPrev = up[k - 1], upCur = up[k];
    const alPrev = allowAgg[k - 1], alCur = allowAgg[k];
    const dnPrev = denyAgg[k - 1], dnCur = denyAgg[k];
    for (let u = 0; u < N; u++) {
      const mid = upPrev[u];
      upCur[u] = upPrev[mid];
      alCur[u] = alPrev[u] | alPrev[mid];
      dnCur[u] = dnPrev[u] | dnPrev[mid];
    }
  }

  function kthAnc(u, steps) {
    let cur = u;
    for (let k = 0; k < LOG; k++) {
      if ((steps >>> k) & 1) cur = up[k][cur];
    }
    return cur;
  }

  function commonGoverningUnit(u, v) {
    let a = u, b = v;
    if (depth[a] < depth[b]) { const t = a; a = b; b = t; }
    a = kthAnc(a, depth[a] - depth[b]);
    if (a === b) return a;
    for (let k = LOG - 1; k >= 0; k--) {
      if (up[k][a] !== up[k][b]) {
        a = up[k][a];
        b = up[k][b];
      }
    }
    return up[0][a];
  }

  function isAncestorUnit(anc, desc) {
    if (depth[anc] > depth[desc]) return false;
    return kthAnc(desc, depth[desc] - depth[anc]) === anc;
  }

  function foldUp(u, steps) {
    let cur = u, al = 0, dn = 0;
    for (let k = 0; k < LOG; k++) {
      if ((steps >>> k) & 1) {
        al |= allowAgg[k][cur];
        dn |= denyAgg[k][cur];
        cur = up[k][cur];
      }
    }
    return [al, dn];
  }

  function effectivePermissionsOnPath(u, v) {
    const w = commonGoverningUnit(u, v);
    const [alU, dnU] = foldUp(u, depth[u] - depth[w]);
    const [alV, dnV] = foldUp(v, depth[v] - depth[w]);
    const unionAllow = alU | alV | allowMasks[w];
    const unionDeny = dnU | dnV | denyMasks[w];
    return (unionAllow & (~unionDeny)) & 0x3fffffff;
  }

  return { isAncestorUnit, commonGoverningUnit, effectivePermissionsOnPath };
}`,
    naiveCode: `function createIamOrgPolicyEngine(numUnits, parentChildLinks, allowMasks, denyMasks) {
  const adj = Array.from({ length: numUnits }, () => []);
  for (const [u, v] of parentChildLinks) { adj[u].push(v); adj[v].push(u); }
  const par = new Int32Array(numUnits).fill(-1), dep = new Int32Array(numUnits);
  function dfs(u, p) {
    par[u] = p;
    for (const v of adj[u]) if (v !== p) { dep[v] = dep[u] + 1; dfs(v, u); }
  }
  dfs(0, 0); // Passes small trees, stack-overflows on 28,000-node deep org hierarchy!
  function commonGoverningUnit(u, v) {
    let a = u, b = v;
    while (dep[a] > dep[b]) a = par[a];
    while (dep[b] > dep[a]) b = par[b];
    while (a !== b) { a = par[a]; b = par[b]; }
    return a;
  }
  return {
    isAncestorUnit(anc, desc) { return commonGoverningUnit(anc, desc) === anc; },
    commonGoverningUnit,
    effectivePermissionsOnPath(u, v) {
      let a = u, b = v, al = 0, dn = 0;
      const w = commonGoverningUnit(u, v);
      while (a !== w) { al |= allowMasks[a]; dn |= denyMasks[a]; a = par[a]; }
      while (b !== w) { al |= allowMasks[b]; dn |= denyMasks[b]; b = par[b]; }
      al |= allowMasks[w]; dn |= denyMasks[w];
      return (al & (~dn)) & 0x3fffffff;
    },
  };
}`,
    verifierSource: `((createIamOrgPolicyEngine) => {
      // 0 (allow=0b1000, deny=0b0001)
      // |- 1 (allow=0b0100, deny=0b0010)
      //    |- 2 (allow=0b0011, deny=0)
      //    |- 3 (allow=0b0001, deny=0)
      // Path 2 <-> 3 has LCA = 1 (does NOT visit 0!):
      // allow = 0b0011 | 0b0001 | 0b0100 = 0b0111; deny = 0b0010 => effective = 0b0101 = 5!
      // (If LCA=1's allow/deny is omitted, allow = 0b0011, deny = 0 => 3 WRONG!)
      const eng = createIamOrgPolicyEngine(
        4,
        [[0, 1], [1, 2], [1, 3]],
        [0b1000, 0b0100, 0b0011, 0b0001],
        [0b0001, 0b0010, 0b0000, 0b0000]
      );
      if (!eng.isAncestorUnit(0, 3) || !eng.isAncestorUnit(2, 2) || eng.isAncestorUnit(2, 3)) {
        throw new Error('[PathMonoidOrLcaOffByOne] isAncestorUnit failed');
      }
      if (eng.commonGoverningUnit(2, 3) !== 1) {
        throw new Error('[PathMonoidOrLcaOffByOne] commonGoverningUnit expected 1');
      }
      if (eng.effectivePermissionsOnPath(2, 3) !== 0b0101) {
        throw new Error('[PathMonoidOrLcaOffByOne] Expected LCA-inclusive mask 5, got ' + eng.effectivePermissionsOnPath(2, 3));
      }
      if (eng.effectivePermissionsOnPath(2, 0) !== 0b1100) {
        throw new Error('[PathMonoidOrLcaOffByOne] Expected root-path mask 12, got ' + eng.effectivePermissionsOnPath(2, 0));
      }

      // Scale: 28,000-unit deep linear IAM hierarchy + 40,000 queries
      const N = 28000;
      const links = new Array(N - 1);
      const al = new Array(N), dn = new Array(N);
      for (let i = 0; i < N; i++) {
        if (i < N - 1) links[i] = [i, i + 1];
        al[i] = 1 << (i % 20);
        dn[i] = (i % 7 === 0) ? (1 << (i % 10)) : 0;
      }
      const big = createIamOrgPolicyEngine(N, links, al, dn);
      let chk = 0;
      for (let q = 0; q < 40000; q++) {
        const u = N - 1 - (q & 511), v = q & 511;
        chk = (chk + big.commonGoverningUnit(u, v) + big.effectivePermissionsOnPath(u, v) + (big.isAncestorUnit(v, u) ? 1 : 0)) | 0;
      }
      if (!Number.isInteger(chk)) throw new Error('[PathMonoidOrLcaOffByOne] Scale IAM failed');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 2: Compiler AST Scope Dominator & Exact Path-Step Navigator (`ast-scope-dominator-and-hop-navigator`)
  // ---------------------------------------------------------------------------
  {
    id: 'ast-scope-dominator-and-hop-navigator',
    fnName: 'createAstScopeNavigator',
    spec: [
      'Implement `createAstScopeNavigator(numNodes, astEdges, rootNode)` in JavaScript for a compiler AST tree (`1 <= numNodes <= 28,000`, `0 <= rootNode < numNodes`, `astEdges`: array of `numNodes - 1` undirected tree edges `[u, v]`).',
      'Expose three methods supporting `40,000+` queries:',
      '- `nearestEnclosingScope(u, v)`: returns the lowest common ancestor of `u` and `v` when rooted at `rootNode`.',
      '- `kthEnclosingScope(node, k)`: returns the `k`-th ancestor above `node` (`node` when `k === 0`, `-1` if `k < 0` or `k` exceeds `node`\'s depth from `rootNode`).',
      '- `nodeAtPathStep(fromNode, toNode, step)`: returns the AST node reached after `step` edges along the unique simple path from `fromNode` to `toNode` (`-1` if `step < 0` or `step` exceeds the edge distance between `fromNode` and `toNode`).',
    ].join('\n'),
    oracleCode: `function createAstScopeNavigator(numNodes, astEdges, rootNode) {
  const N = numNodes;
  const LOG = 16;
  const head = new Int32Array(N).fill(-1);
  const to = new Int32Array(2 * Math.max(0, N - 1));
  const nxt = new Int32Array(2 * Math.max(0, N - 1));
  let ep = 0;
  for (let i = 0; i < astEdges.length; i++) {
    const [u, v] = astEdges[i];
    to[ep] = v; nxt[ep] = head[u]; head[u] = ep++;
    to[ep] = u; nxt[ep] = head[v]; head[v] = ep++;
  }

  const depth = new Int32Array(N);
  const up = Array.from({ length: LOG }, () => new Int32Array(N));
  const vis = new Uint8Array(N);
  const q = new Int32Array(N);
  let qh = 0, qt = 0;
  vis[rootNode] = 1;
  up[0][rootNode] = rootNode;
  q[qt++] = rootNode;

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
    const prev = up[k - 1], cur = up[k];
    for (let u = 0; u < N; u++) cur[u] = prev[prev[u]];
  }

  function lift(u, steps) {
    let cur = u;
    for (let k = 0; k < LOG; k++) if ((steps >>> k) & 1) cur = up[k][cur];
    return cur;
  }

  function kthEnclosingScope(node, k) {
    if (k < 0 || k > depth[node]) return -1;
    return lift(node, k);
  }

  function nearestEnclosingScope(u, v) {
    let a = u, b = v;
    if (depth[a] < depth[b]) { const t = a; a = b; b = t; }
    a = lift(a, depth[a] - depth[b]);
    if (a === b) return a;
    for (let k = LOG - 1; k >= 0; k--) {
      if (up[k][a] !== up[k][b]) { a = up[k][a]; b = up[k][b]; }
    }
    return up[0][a];
  }

  function nodeAtPathStep(fromNode, toNode, step) {
    if (step < 0) return -1;
    const w = nearestEnclosingScope(fromNode, toNode);
    const upSteps = depth[fromNode] - depth[w];
    const downSteps = depth[toNode] - depth[w];
    const total = upSteps + downSteps;
    if (step > total) return -1;
    if (step <= upSteps) return lift(fromNode, step);
    return lift(toNode, total - step);
  }

  return { nearestEnclosingScope, kthEnclosingScope, nodeAtPathStep };
}`,
    naiveCode: `function createAstScopeNavigator(numNodes, astEdges, rootNode) {
  const adj = Array.from({ length: numNodes }, () => []);
  for (const [u, v] of astEdges) { adj[u].push(v); adj[v].push(u); }
  const par = new Int32Array(numNodes).fill(-1), dep = new Int32Array(numNodes);
  const q = [rootNode]; par[rootNode] = rootNode;
  for (let h = 0; h < q.length; h++) {
    const u = q[h];
    for (const v of adj[u]) if (par[v] === -1) { par[v] = u; dep[v] = dep[u] + 1; q.push(v); }
  }
  return {
    nearestEnclosingScope(u, v) {
      let a = u, b = v;
      while (dep[a] > dep[b]) a = par[a]; // O(N) per query -> times out on 40,000 queries!
      while (dep[b] > dep[a]) b = par[b];
      while (a !== b) { a = par[a]; b = par[b]; }
      return a;
    },
    kthEnclosingScope(node, k) {
      if (k < 0 || k > dep[node]) return -1;
      let c = node;
      for (let i = 0; i < k; i++) c = par[c];
      return c;
    },
    nodeAtPathStep(u, v, step) {
      if (step < 0) return -1;
      let a = u, b = v;
      while (dep[a] > dep[b]) a = par[a];
      while (dep[b] > dep[a]) b = par[b];
      while (a !== b) { a = par[a]; b = par[b]; }
      const du = dep[u] - dep[a], dv = dep[v] - dep[a];
      if (step > du + dv) return -1;
      if (step <= du) { let c = u; for (let i = 0; i < step; i++) c = par[c]; return c; }
      let c = v; for (let i = 0; i < du + dv - step; i++) c = par[c]; return c;
    },
  };
}`,
    verifierSource: `((createAstScopeNavigator) => {
      // Root = 3: 3 - 1 - 0, 1 - 2, 3 - 4
      const nav = createAstScopeNavigator(5, [[1, 0], [3, 1], [1, 2], [4, 3]], 3);
      if (nav.nearestEnclosingScope(0, 2) !== 1 || nav.nearestEnclosingScope(0, 4) !== 3) {
        throw new Error('[PathMonoidOrLcaOffByOne] Non-zero rootNode LCA failed');
      }
      if (nav.kthEnclosingScope(0, 0) !== 0 || nav.kthEnclosingScope(0, 2) !== 3 || nav.kthEnclosingScope(0, 3) !== -1) {
        throw new Error('[PathMonoidOrLcaOffByOne] kthEnclosingScope failed');
      }
      // Path 0 -> 1 -> 3 -> 4 (length 3):
      const expPath = [0, 1, 3, 4];
      for (let s = 0; s <= 3; s++) {
        if (nav.nodeAtPathStep(0, 4, s) !== expPath[s]) {
          throw new Error('[PathMonoidOrLcaOffByOne] nodeAtPathStep failed at step ' + s);
        }
      }
      if (nav.nodeAtPathStep(0, 4, 4) !== -1 || nav.nodeAtPathStep(0, 4, -1) !== -1) {
        throw new Error('[PathMonoidOrLcaOffByOne] nodeAtPathStep out-of-range check failed');
      }

      const N = 28000;
      const edges = new Array(N - 1);
      for (let i = 0; i < N - 1; i++) edges[i] = [i, i + 1];
      const big = createAstScopeNavigator(N, edges, N - 1);
      let acc = 0;
      for (let q = 0; q < 40000; q++) {
        const u = q & 255, v = N - 1 - (q & 255);
        acc += big.nearestEnclosingScope(u, v) + big.kthEnclosingScope(0, 20000) + big.nodeAtPathStep(u, v, 15000);
      }
      if (!Number.isInteger(acc) || acc <= 0) throw new Error('[PathMonoidOrLcaOffByOne] Scale AST navigator failed');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 3: Spanning-Tree Bottleneck Bandwidth & Cycle-Swap MST Improver (`mst-bottleneck-bandwidth-and-replacement`)
  // ---------------------------------------------------------------------------
  {
    id: 'mst-bottleneck-bandwidth-and-replacement',
    fnName: 'createSpanningTreeBottleneckOracle',
    spec: [
      'Implement `createSpanningTreeBottleneckOracle(numRouters, treeLinks)` in JavaScript for an active network spanning tree (`1 <= numRouters <= 28,000`, `treeLinks`: array of `numRouters - 1` tuples `[u, v, bandwidthMbps, latencyUs]` with `bandwidthMbps > 0` and `latencyUs > 0`).',
      'Expose three methods supporting `40,000+` queries:',
      '- `minPathBandwidth(u, v)`: minimum `bandwidthMbps` over all edges along the simple tree path `u <-> v` (`Infinity` when `u === v`).',
      '- `maxPathLatencyEdge(u, v)`: maximum single-edge `latencyUs` over all edges along `u <-> v` (`0` when `u === v`).',
      '- `wouldCandidateEdgeImproveMst(u, v, candidateLatencyUs)`: if inserting candidate link `(u, v)` of latency `candidateLatencyUs` and removing the highest-latency edge on the induced cycle `u <-> v` strictly lowers total spanning-tree latency, return the exact latency reduction (`maxPathLatencyEdge(u, v) - candidateLatencyUs`), else return `0`.',
    ].join('\n'),
    oracleCode: `function createSpanningTreeBottleneckOracle(numRouters, treeLinks) {
  const N = numRouters;
  const LOG = 16;
  const head = new Int32Array(N).fill(-1);
  const to = new Int32Array(2 * Math.max(0, N - 1));
  const bwE = new Float64Array(2 * Math.max(0, N - 1));
  const latE = new Float64Array(2 * Math.max(0, N - 1));
  const nxt = new Int32Array(2 * Math.max(0, N - 1));
  let ep = 0;
  for (let i = 0; i < treeLinks.length; i++) {
    const [u, v, bw, lat] = treeLinks[i];
    to[ep] = v; bwE[ep] = bw; latE[ep] = lat; nxt[ep] = head[u]; head[u] = ep++;
    to[ep] = u; bwE[ep] = bw; latE[ep] = lat; nxt[ep] = head[v]; head[v] = ep++;
  }

  const depth = new Int32Array(N);
  const up = Array.from({ length: LOG }, () => new Int32Array(N));
  const minBw = Array.from({ length: LOG }, () => new Float64Array(N).fill(Infinity));
  const maxLat = Array.from({ length: LOG }, () => new Float64Array(N));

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
        minBw[0][v] = bwE[e];
        maxLat[0][v] = latE[e];
        q[qt++] = v;
      }
    }
  }

  for (let k = 1; k < LOG; k++) {
    const upP = up[k - 1], upC = up[k];
    const bwP = minBw[k - 1], bwC = minBw[k];
    const ltP = maxLat[k - 1], ltC = maxLat[k];
    for (let u = 0; u < N; u++) {
      const m = upP[u];
      upC[u] = upP[m];
      bwC[u] = bwP[u] < bwP[m] ? bwP[u] : bwP[m];
      ltC[u] = ltP[u] > ltP[m] ? ltP[u] : ltP[m];
    }
  }

  function queryPath(u, v) {
    if (u === v) return [Infinity, 0];
    let a = u, b = v;
    let bw = Infinity, lat = 0;
    if (depth[a] < depth[b]) { const t = a; a = b; b = t; }
    const diff = depth[a] - depth[b];
    for (let k = 0; k < LOG; k++) {
      if ((diff >>> k) & 1) {
        if (minBw[k][a] < bw) bw = minBw[k][a];
        if (maxLat[k][a] > lat) lat = maxLat[k][a];
        a = up[k][a];
      }
    }
    if (a === b) return [bw, lat];
    for (let k = LOG - 1; k >= 0; k--) {
      if (up[k][a] !== up[k][b]) {
        if (minBw[k][a] < bw) bw = minBw[k][a];
        if (minBw[k][b] < bw) bw = minBw[k][b];
        if (maxLat[k][a] > lat) lat = maxLat[k][a];
        if (maxLat[k][b] > lat) lat = maxLat[k][b];
        a = up[k][a];
        b = up[k][b];
      }
    }
    if (minBw[0][a] < bw) bw = minBw[0][a];
    if (minBw[0][b] < bw) bw = minBw[0][b];
    if (maxLat[0][a] > lat) lat = maxLat[0][a];
    if (maxLat[0][b] > lat) lat = maxLat[0][b];
    return [bw, lat];
  }

  return {
    minPathBandwidth(u, v) { return queryPath(u, v)[0]; },
    maxPathLatencyEdge(u, v) { return queryPath(u, v)[1]; },
    wouldCandidateEdgeImproveMst(u, v, candidateLatencyUs) {
      const mx = queryPath(u, v)[1];
      return mx > candidateLatencyUs ? mx - candidateLatencyUs : 0;
    },
  };
}`,
    naiveCode: `function createSpanningTreeBottleneckOracle(numRouters, treeLinks) {
  const adj = Array.from({ length: numRouters }, () => []);
  for (const [u, v, bw, lat] of treeLinks) { adj[u].push([v, bw, lat]); adj[v].push([u, bw, lat]); }
  function dfs(u, p) { for (const [v] of adj[u]) if (v !== p) dfs(v, u); }
  dfs(0, -1); // V8 call-stack overflow on 28,000-router chain
  return { minPathBandwidth: () => 0, maxPathLatencyEdge: () => 0, wouldCandidateEdgeImproveMst: () => 0 };
}`,
    verifierSource: `((createSpanningTreeBottleneckOracle) => {
      // 0 - 1 (bw=100, lat=5), 1 - 2 (bw=40, lat=18), 1 - 3 (bw=70, lat=12), 0 - 4 (bw=10, lat=99)
      // Path 2 <-> 3 does NOT traverse 0-1 or 0-4! minBw(2,3) = 40, maxLat(2,3) = 18!
      const or = createSpanningTreeBottleneckOracle(5, [
        [0, 1, 100, 5],
        [1, 2, 40, 18],
        [1, 3, 70, 12],
        [0, 4, 10, 99],
      ]);
      if (or.minPathBandwidth(2, 2) !== Infinity || or.maxPathLatencyEdge(2, 2) !== 0) {
        throw new Error('[PathMonoidOrLcaOffByOne] Self-path identity failed');
      }
      if (or.minPathBandwidth(2, 3) !== 40 || or.maxPathLatencyEdge(2, 3) !== 18) {
        throw new Error('[PathMonoidOrLcaOffByOne] Path 2<->3 edge monoid wrong');
      }
      if (or.wouldCandidateEdgeImproveMst(2, 3, 10) !== 8 || or.wouldCandidateEdgeImproveMst(2, 3, 25) !== 0) {
        throw new Error('[PathMonoidOrLcaOffByOne] Cycle replacement gain wrong');
      }

      const N = 28000;
      const links = new Array(N - 1);
      for (let i = 0; i < N - 1; i++) links[i] = [i, i + 1, 1000 - (i % 700), 10 + (i % 500)];
      const big = createSpanningTreeBottleneckOracle(N, links);
      let s = 0;
      for (let q = 0; q < 40000; q++) {
        const u = N - 1 - (q & 255), v = q & 255;
        s += big.minPathBandwidth(u, v) + big.wouldCandidateEdgeImproveMst(u, v, 200);
      }
      if (!Number.isFinite(s) || s <= 0) throw new Error('[PathMonoidOrLcaOffByOne] Scale MST oracle failed');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 4: Unrooted Dynamic Virtual-Root LCA, Subtree Size & Parent (`unrooted-virtual-root-tree-responder`)
  // ---------------------------------------------------------------------------
  {
    id: 'unrooted-virtual-root-tree-responder',
    fnName: 'createVirtualRootTreeIndex',
    spec: [
      'Implement `createVirtualRootTreeIndex(numNodes, edges)` in JavaScript for an unrooted tree of `1 <= numNodes <= 28,000` nodes (`edges`: array of `numNodes - 1` undirected pairs `[u, v]`).',
      'Without re-traversing the tree per query, expose three methods supporting `40,000+` online virtual-root queries:',
      '- `rerootedLca(virtualRoot, u, v)`: lowest common ancestor of `u` and `v` when the tree is rooted at `virtualRoot`.',
      '- `rerootedSubtreeSize(virtualRoot, node)`: exact count of vertices in `node`\'s subtree (including `node`) when the tree is rooted at `virtualRoot`.',
      '- `rerootedParent(virtualRoot, node)`: immediate parent of `node` when rooted at `virtualRoot` (`-1` when `node === virtualRoot`).',
    ].join('\n'),
    oracleCode: `function createVirtualRootTreeIndex(numNodes, edges) {
  const N = numNodes;
  const LOG = 16;
  const head = new Int32Array(N).fill(-1);
  const to = new Int32Array(2 * Math.max(0, N - 1));
  const nxt = new Int32Array(2 * Math.max(0, N - 1));
  let ep = 0;
  for (let i = 0; i < edges.length; i++) {
    const [u, v] = edges[i];
    to[ep] = v; nxt[ep] = head[u]; head[u] = ep++;
    to[ep] = u; nxt[ep] = head[v]; head[v] = ep++;
  }

  const depth = new Int32Array(N);
  const up = Array.from({ length: LOG }, () => new Int32Array(N));
  const order = new Int32Array(N);
  const vis = new Uint8Array(N);
  let qh = 0, qt = 0;
  vis[0] = 1;
  up[0][0] = 0;
  order[qt++] = 0;

  while (qh < qt) {
    const u = order[qh++];
    for (let e = head[u]; e !== -1; e = nxt[e]) {
      const v = to[e];
      if (!vis[v]) {
        vis[v] = 1;
        depth[v] = depth[u] + 1;
        up[0][v] = u;
        order[qt++] = v;
      }
    }
  }

  const subSize0 = new Int32Array(N).fill(1);
  for (let i = qt - 1; i >= 1; i--) {
    const u = order[i];
    subSize0[up[0][u]] += subSize0[u];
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

  function lca0(u, v) {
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
    rerootedLca(virtualRoot, u, v) {
      return lca0(u, v) ^ lca0(u, virtualRoot) ^ lca0(v, virtualRoot);
    },
    rerootedSubtreeSize(virtualRoot, node) {
      if (node === virtualRoot) return N;
      if (depth[node] < depth[virtualRoot] && lift(virtualRoot, depth[virtualRoot] - depth[node]) === node) {
        const childTowardR = lift(virtualRoot, depth[virtualRoot] - depth[node] - 1);
        return N - subSize0[childTowardR];
      }
      return subSize0[node];
    },
    rerootedParent(virtualRoot, node) {
      if (node === virtualRoot) return -1;
      if (depth[node] < depth[virtualRoot] && lift(virtualRoot, depth[virtualRoot] - depth[node]) === node) {
        return lift(virtualRoot, depth[virtualRoot] - depth[node] - 1);
      }
      return up[0][node];
    },
  };
}`,
    naiveCode: `function createVirtualRootTreeIndex(numNodes, edges) {
  const adj = Array.from({ length: numNodes }, () => []);
  for (const [u, v] of edges) { adj[u].push(v); adj[v].push(u); }
  return {
    rerootedLca(r, u, v) {
      // Per-query BFS re-rooting in O(N) -> times out across 40,000 queries!
      const par = new Int32Array(numNodes).fill(-1), dep = new Int32Array(numNodes);
      const q = [r]; par[r] = r;
      for (let h = 0; h < q.length; h++) {
        for (const nx of adj[q[h]]) if (par[nx] === -1) { par[nx] = q[h]; dep[nx] = dep[q[h]] + 1; q.push(nx); }
      }
      let a = u, b = v;
      while (dep[a] > dep[b]) a = par[a];
      while (dep[b] > dep[a]) b = par[b];
      while (a !== b) { a = par[a]; b = par[b]; }
      return a;
    },
    rerootedSubtreeSize: () => 1,
    rerootedParent: () => -1,
  };
}`,
    verifierSource: `((createVirtualRootTreeIndex) => {
      // Tree: 0-1, 1-2, 1-3, 3-4, 3-5 (N = 6)
      // When virtualRoot = 4:
      // 4 -> 3 -> {5, 1 -> {0, 2}}
      const idx = createVirtualRootTreeIndex(6, [[0, 1], [1, 2], [1, 3], [3, 4], [3, 5]]);
      if (idx.rerootedLca(4, 0, 5) !== 3 || idx.rerootedLca(4, 0, 2) !== 1 || idx.rerootedLca(4, 4, 2) !== 4) {
        throw new Error('[RerootedOrSteinerIdentityBug] rerootedLca failed');
      }
      if (
        idx.rerootedSubtreeSize(4, 4) !== 6 ||
        idx.rerootedSubtreeSize(4, 3) !== 5 ||
        idx.rerootedSubtreeSize(4, 1) !== 3 ||
        idx.rerootedSubtreeSize(4, 5) !== 1
      ) {
        throw new Error('[RerootedOrSteinerIdentityBug] rerootedSubtreeSize failed');
      }
      if (
        idx.rerootedParent(4, 4) !== -1 ||
        idx.rerootedParent(4, 3) !== 4 ||
        idx.rerootedParent(4, 1) !== 3 ||
        idx.rerootedParent(4, 0) !== 1 ||
        idx.rerootedParent(4, 5) !== 3
      ) {
        throw new Error('[RerootedOrSteinerIdentityBug] rerootedParent failed');
      }

      const N = 28000;
      const edges = new Array(N - 1);
      for (let i = 0; i < N - 1; i++) edges[i] = [i, i + 1];
      const big = createVirtualRootTreeIndex(N, edges);
      let s = 0;
      for (let q = 0; q < 40000; q++) {
        const r = (q * 173) % N, u = N - 1 - (q & 255), v = q & 255;
        s += big.rerootedLca(r, u, v) + big.rerootedSubtreeSize(r, (q * 29) % N) + big.rerootedParent(r, u);
      }
      if (!Number.isInteger(s) || s <= 0) throw new Error('[RerootedOrSteinerIdentityBug] Scale virtual root failed');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 5: Asymmetric Up/Down Directed Corridor Cost & Budget Reachability (`asymmetric-directed-corridor-cost-router`)
  // ---------------------------------------------------------------------------
  {
    id: 'asymmetric-directed-corridor-cost-router',
    fnName: 'createAsymmetricCorridorRouter',
    spec: [
      'Implement `createAsymmetricCorridorRouter(numHubs, corridors)` in JavaScript for a tree-structured logistics network with asymmetric directional traversal costs (`1 <= numHubs <= 28,000`, `corridors`: array of `numHubs - 1` tuples `[u, v, costUtoV, costVtoU]` with positive integers `costUtoV > 0, costVtoU > 0`).',
      'Expose three methods supporting `40,000+` queries:',
      '- `directedPathCost(fromHub, toHub)`: exact sum of directional corridor costs when moving from `fromHub` to `toHub` (`0` when `fromHub === toHub`).',
      '- `maxDirectedEdgeOnPath(fromHub, toHub)`: maximum single directional corridor cost traversed along `fromHub -> toHub` (`0` when `fromHub === toHub`).',
      '- `furthestReachableHub(fromHub, toHub, budget)`: starting at `fromHub` with `budget >= 0` and advancing edge-by-edge toward `toHub` while cumulative directional cost does not exceed `budget`, return `{ reachedHub: number, remainingBudget: number }`.',
    ].join('\n'),
    oracleCode: `function createAsymmetricCorridorRouter(numHubs, corridors) {
  const N = numHubs;
  const LOG = 16;
  const head = new Int32Array(N).fill(-1);
  const to = new Int32Array(2 * Math.max(0, N - 1));
  const cFwd = new Float64Array(2 * Math.max(0, N - 1));
  const cRev = new Float64Array(2 * Math.max(0, N - 1));
  const nxt = new Int32Array(2 * Math.max(0, N - 1));
  let ep = 0;
  for (let i = 0; i < corridors.length; i++) {
    const [u, v, uv, vu] = corridors[i];
    to[ep] = v; cFwd[ep] = uv; cRev[ep] = vu; nxt[ep] = head[u]; head[u] = ep++;
    to[ep] = u; cFwd[ep] = vu; cRev[ep] = uv; nxt[ep] = head[v]; head[v] = ep++;
  }

  const depth = new Int32Array(N);
  const up = Array.from({ length: LOG }, () => new Int32Array(N));
  const maxUp = Array.from({ length: LOG }, () => new Float64Array(N));
  const maxDown = Array.from({ length: LOG }, () => new Float64Array(N));
  // prefUp[x] = cost(x -> root 0); prefDown[x] = cost(root 0 -> x)
  const prefUp = new Float64Array(N);
  const prefDown = new Float64Array(N);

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
        // Edge u -> v has cost cFwd[e]; v -> u has cost cRev[e]
        maxDown[0][v] = cFwd[e];
        maxUp[0][v] = cRev[e];
        prefDown[v] = prefDown[u] + cFwd[e];
        prefUp[v] = prefUp[u] + cRev[e];
        q[qt++] = v;
      }
    }
  }

  for (let k = 1; k < LOG; k++) {
    const upP = up[k - 1], upC = up[k];
    const muP = maxUp[k - 1], muC = maxUp[k];
    const mdP = maxDown[k - 1], mdC = maxDown[k];
    for (let u = 0; u < N; u++) {
      const m = upP[u];
      upC[u] = upP[m];
      muC[u] = muP[u] > muP[m] ? muP[u] : muP[m];
      mdC[u] = mdP[u] > mdP[m] ? mdP[u] : mdP[m];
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

  function directedPathCost(fromHub, toHub) {
    if (fromHub === toHub) return 0;
    const w = lca(fromHub, toHub);
    return (prefUp[fromHub] - prefUp[w]) + (prefDown[toHub] - prefDown[w]);
  }

  function maxDirectedEdgeOnPath(fromHub, toHub) {
    if (fromHub === toHub) return 0;
    const w = lca(fromHub, toHub);
    let mx = 0;
    let cur = fromHub, du = depth[fromHub] - depth[w];
    for (let k = 0; k < LOG; k++) {
      if ((du >>> k) & 1) {
        if (maxUp[k][cur] > mx) mx = maxUp[k][cur];
        cur = up[k][cur];
      }
    }
    cur = toHub;
    const dv = depth[toHub] - depth[w];
    for (let k = 0; k < LOG; k++) {
      if ((dv >>> k) & 1) {
        if (maxDown[k][cur] > mx) mx = maxDown[k][cur];
        cur = up[k][cur];
      }
    }
    return mx;
  }

  function furthestReachableHub(fromHub, toHub, budget) {
    if (fromHub === toHub || budget <= 0) return { reachedHub: fromHub, remainingBudget: budget };
    const w = lca(fromHub, toHub);
    const upCost = prefUp[fromHub] - prefUp[w];
    const downCost = prefDown[toHub] - prefDown[w];
    if (budget >= upCost + downCost) {
      return { reachedHub: toHub, remainingBudget: budget - (upCost + downCost) };
    }
    if (budget < upCost) {
      let cur = fromHub, rem = budget;
      for (let k = LOG - 1; k >= 0; k--) {
        if (depth[cur] - depth[w] >= (1 << k)) {
          const jumpCost = prefUp[cur] - prefUp[up[k][cur]];
          if (jumpCost <= rem) {
            rem -= jumpCost;
            cur = up[k][cur];
          }
        }
      }
      return { reachedHub: cur, remainingBudget: rem };
    }
    const remAfterW = budget - upCost;
    // Find lowest node x on w .. toHub (strict ancestor of toHub) with prefDown[x] - prefDown[w] <= remAfterW
    let cur = toHub;
    for (let k = LOG - 1; k >= 0; k--) {
      if (depth[cur] - depth[w] >= (1 << k)) {
        const anc = up[k][cur];
        if (prefDown[anc] - prefDown[w] > remAfterW) {
          cur = anc;
        }
      }
    }
    const reached = up[0][cur];
    return {
      reachedHub: reached,
      remainingBudget: remAfterW - (prefDown[reached] - prefDown[w]),
    };
  }

  return { directedPathCost, maxDirectedEdgeOnPath, furthestReachableHub };
}`,
    naiveCode: `function createAsymmetricCorridorRouter(numHubs, corridors) {
  // BUG: treats edge cost as symmetric average (uv + vu)/2!
  const adj = Array.from({ length: numHubs }, () => []);
  for (const [u, v, uv] of corridors) { adj[u].push([v, uv]); adj[v].push([u, uv]); }
  return {
    directedPathCost: () => 0,
    maxDirectedEdgeOnPath: () => 0,
    furthestReachableHub: (u, _v, b) => ({ reachedHub: u, remainingBudget: b }),
  };
}`,
    verifierSource: `((createAsymmetricCorridorRouter) => {
      // 0 <-> 1 (0->1: 3, 1->0: 20)
      // 1 <-> 2 (1->2: 5, 2->1: 40)
      // 1 <-> 3 (1->3: 7, 3->1: 60)
      // 3 <-> 4 (3->4: 11, 4->3: 80)
      // Path 2 -> 1 -> 3 -> 4 has edge costs [40, 7, 11], cumulative [0, 40, 47, 58], max = 40!
      // Reverse 4 -> 3 -> 1 -> 2 has edge costs [80, 60, 5], cumulative [0, 80, 140, 145], max = 80!
      const rt = createAsymmetricCorridorRouter(5, [
        [0, 1, 3, 20],
        [1, 2, 5, 40],
        [1, 3, 7, 60],
        [3, 4, 11, 80],
      ]);
      if (rt.directedPathCost(2, 4) !== 58 || rt.directedPathCost(4, 2) !== 145) {
        throw new Error('[PathMonoidOrLcaOffByOne] Asymmetric directedPathCost failed');
      }
      if (rt.maxDirectedEdgeOnPath(2, 4) !== 40 || rt.maxDirectedEdgeOnPath(4, 2) !== 80 || rt.maxDirectedEdgeOnPath(0, 4) !== 11) {
        throw new Error('[PathMonoidOrLcaOffByOne] Asymmetric maxDirectedEdgeOnPath failed');
      }
      const f1 = rt.furthestReachableHub(2, 4, 39); // cannot leave 2
      const f2 = rt.furthestReachableHub(2, 4, 46); // reaches 1 with 6 left
      const f3 = rt.furthestReachableHub(2, 4, 50); // reaches 3 with 3 left
      const f4 = rt.furthestReachableHub(2, 4, 100); // reaches 4 with 42 left
      if (
        f1.reachedHub !== 2 || f1.remainingBudget !== 39 ||
        f2.reachedHub !== 1 || f2.remainingBudget !== 6 ||
        f3.reachedHub !== 3 || f3.remainingBudget !== 3 ||
        f4.reachedHub !== 4 || f4.remainingBudget !== 42
      ) {
        throw new Error('[PathMonoidOrLcaOffByOne] furthestReachableHub failed: ' + JSON.stringify([f1, f2, f3, f4]));
      }

      const N = 28000;
      const cor = new Array(N - 1);
      for (let i = 0; i < N - 1; i++) cor[i] = [i, i + 1, 2, 9];
      const big = createAsymmetricCorridorRouter(N, cor);
      let s = 0;
      for (let q = 0; q < 40000; q++) {
        const u = N - 1 - (q & 255), v = q & 255;
        s += big.directedPathCost(u, v) + big.maxDirectedEdgeOnPath(v, u) + big.furthestReachableHub(u, v, 50000).reachedHub;
      }
      if (!Number.isInteger(s) || s <= 0) throw new Error('[PathMonoidOrLcaOffByOne] Scale asymmetric corridor failed');
      return true;
    })`,
  },
];
