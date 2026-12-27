const SHARED_SUURBALLE_CORE = `
class _MinHeap {
  constructor() { this.a = []; }
  get size() { return this.a.length; }
  push(d, u) {
    const a = this.a;
    a.push([d, u]);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p][0] <= a[i][0]) break;
      const t = a[p]; a[p] = a[i]; a[i] = t;
      i = p;
    }
  }
  pop() {
    const a = this.a;
    const top = a[0];
    const last = a.pop();
    if (a.length > 0) {
      a[0] = last;
      let i = 0;
      while (true) {
        let l = 2 * i + 1, r = l + 1, s = i;
        if (l < a.length && a[l][0] < a[s][0]) s = l;
        if (r < a.length && a[r][0] < a[s][0]) s = r;
        if (s === i) break;
        const t = a[s]; a[s] = a[i]; a[i] = t;
        i = s;
      }
    }
    return top;
  }
}

function _suurballeCore(N, arcs, S, T) {
  const adj = Array.from({ length: N }, () => []);
  for (let id = 0; id < arcs.length; id++) {
    adj[arcs[id].u].push([arcs[id].v, arcs[id].w, id]);
  }
  const d = new Float64Array(N).fill(Infinity);
  const parV = new Int32Array(N).fill(-1);
  const parE = new Int32Array(N).fill(-1);
  d[S] = 0;
  const pq = new _MinHeap();
  pq.push(0, S);
  while (pq.size > 0) {
    const [dist, u] = pq.pop();
    if (dist > d[u]) continue;
    for (const [v, w, id] of adj[u]) {
      const nd = dist + w;
      if (nd < d[v]) {
        d[v] = nd;
        parV[v] = u;
        parE[v] = id;
        pq.push(nd, v);
      }
    }
  }
  if (!Number.isFinite(d[T])) return null;
  const inP1 = new Uint8Array(arcs.length);
  for (let cur = T; cur !== S; cur = parV[cur]) inP1[parE[cur]] = 1;

  const radj = Array.from({ length: N }, () => []);
  for (let id = 0; id < arcs.length; id++) {
    const { u, v, w } = arcs[id];
    if (!Number.isFinite(d[u]) || !Number.isFinite(d[v])) continue;
    if (inP1[id]) {
      radj[v].push([u, 0, id, 1]);
    } else {
      const rw = Math.max(0, w + d[u] - d[v]);
      radj[u].push([v, rw, id, 0]);
    }
  }
  const d2 = new Float64Array(N).fill(Infinity);
  const p2V = new Int32Array(N).fill(-1);
  const p2E = new Int32Array(N).fill(-1);
  const p2Rev = new Uint8Array(N);
  d2[S] = 0;
  const pq2 = new _MinHeap();
  pq2.push(0, S);
  while (pq2.size > 0) {
    const [dist, u] = pq2.pop();
    if (dist > d2[u]) continue;
    if (u === T) break;
    for (const [v, rw, id, rev] of radj[u]) {
      const nd = dist + rw;
      if (nd < d2[v]) {
        d2[v] = nd;
        p2V[v] = u;
        p2E[v] = id;
        p2Rev[v] = rev;
        pq2.push(nd, v);
      }
    }
  }
  if (!Number.isFinite(d2[T])) return null;
  const active = new Uint8Array(arcs.length);
  for (let id = 0; id < arcs.length; id++) if (inP1[id]) active[id] = 1;
  for (let cur = T; cur !== S; cur = p2V[cur]) {
    const id = p2E[cur];
    if (p2Rev[cur]) active[id] = 0;
    else active[id] = 1;
  }
  // Cancel opposite directions of the same undirected physical link if both activated
  const byPhys = new Map();
  for (let id = 0; id < arcs.length; id++) {
    if (!active[id] || arcs[id].phys == null || arcs[id].phys < 0) continue;
    const p = arcs[id].phys;
    if (byPhys.has(p)) {
      active[byPhys.get(p)] = 0;
      active[id] = 0;
      byPhys.delete(p);
    } else {
      byPhys.set(p, id);
    }
  }
  const extract = () => {
    const fadj = Array.from({ length: N }, () => []);
    for (let id = 0; id < arcs.length; id++) if (active[id]) fadj[arcs[id].u].push([arcs[id].v, id]);
    const q = [S], pv = new Int32Array(N).fill(-1), pe = new Int32Array(N).fill(-1), vis = new Uint8Array(N);
    vis[S] = 1;
    for (let qi = 0; qi < q.length; qi++) {
      const u = q[qi];
      if (u === T) break;
      for (const [v, id] of fadj[u]) {
        if (!vis[v]) { vis[v] = 1; pv[v] = u; pe[v] = id; q.push(v); }
      }
    }
    const nodes = [], eIds = [];
    for (let cur = T; cur !== S; cur = pv[cur]) {
      nodes.push(cur);
      eIds.push(pe[cur]);
      active[pe[cur]] = 0;
    }
    nodes.push(S);
    nodes.reverse();
    eIds.reverse();
    return { nodes, eIds };
  };
  const pA = extract();
  const pB = extract();
  let cost = 0;
  for (const id of pA.eIds) cost += arcs[id].w;
  for (const id of pB.eIds) cost += arcs[id].w;
  return { pA, pB, cost };
}

function _greedyTwoPass(N, arcs, S, T) {
  const run1 = (ban) => {
    const d = new Float64Array(N).fill(Infinity), pv = new Int32Array(N).fill(-1), pe = new Int32Array(N).fill(-1);
    const used = new Uint8Array(N);
    d[S] = 0;
    for (let step = 0; step < N; step++) {
      let u = -1;
      for (let i = 0; i < N; i++) if (!used[i] && (u === -1 || d[i] < d[u])) u = i;
      if (u === -1 || !Number.isFinite(d[u])) break;
      used[u] = 1;
      for (let id = 0; id < arcs.length; id++) {
        if (ban.has(id) || arcs[id].u !== u) continue;
        if (d[u] + arcs[id].w < d[arcs[id].v]) {
          d[arcs[id].v] = d[u] + arcs[id].w;
          pv[arcs[id].v] = u;
          pe[arcs[id].v] = id;
        }
      }
    }
    if (!Number.isFinite(d[T])) return null;
    const nodes = [], eIds = [];
    for (let cur = T; cur !== S; cur = pv[cur]) { nodes.push(cur); eIds.push(pe[cur]); }
    nodes.push(S); nodes.reverse(); eIds.reverse();
    return { nodes, eIds, cost: d[T] };
  };
  const first = run1(new Set());
  if (!first) return null;
  const ban = new Set(first.eIds);
  for (const id of first.eIds) {
    if (arcs[id].phys != null && arcs[id].phys >= 0) {
      arcs.forEach((a, k) => { if (a.phys === arcs[id].phys) ban.add(k); });
    }
  }
  const second = run1(ban);
  if (!second) return null;
  return { pA: first, pB: second, cost: first.cost + second.cost };
}
`;

export const TASKS_PART1 = [
  // 1. Optical DWDM Span-Disjoint Lightpath Router
  {
    id: 'optical-dwdm-span-diversity-router',
    className: 'OpticalDwdmPairRouter',
    spec: `Implement \`class OpticalDwdmPairRouter\` in plain JavaScript to provision an active + protection **edge-disjoint** directed DWDM lightpath pair with minimum total propagation delay:

## API & Disjointness Contract
- \`constructor()\`: zero-argument constructor.
- \`computeEdgeDisjointLightpaths(nodeCount, spans, ingress, egress)\`:
  - \`nodeCount\`: integer \`2 <= nodeCount <= 4000\` (ROADM nodes \`0 .. nodeCount - 1\`).
  - \`spans\`: array of directed fiber spans \`{ from: number, to: number, spanDelayUs: number }\` (\`spanDelayUs >= 1\`; parallel fiber spans between the same ROADM pair may exist as distinct entries).
  - \`ingress, egress\`: distinct ROADM IDs (\`ingress !== egress\`).
  - Returns \`null\` if two edge-disjoint directed paths from \`ingress\` to \`egress\` do not exist.
  - Otherwise returns \`{ activePath: number[], protectionPath: number[], totalDelayUs: number }\` where:
    1. \`activePath\` and \`protectionPath\` are valid simple directed node sequences from \`ingress\` to \`egress\`.
    2. No individual span entry in \`spans\` is used by both paths (intermediate ROADM nodes may be shared).
    3. \`totalDelayUs\` equals the exact global minimum combined \`spanDelayUs\` across all edge-disjoint pairs (order of \`activePath\` vs \`protectionPath\` does not matter).`,
    oracleSource: `class OpticalDwdmPairRouter {
  computeEdgeDisjointLightpaths(n, spans, ingress, egress) {
    ${SHARED_SUURBALLE_CORE}
    const arcs = spans.map((s) => ({ u: s.from, v: s.to, w: s.spanDelayUs }));
    const r = _suurballeCore(n, arcs, ingress, egress);
    if (!r) return null;
    return { activePath: r.pA.nodes, protectionPath: r.pB.nodes, totalDelayUs: r.cost };
  }
}`,
    naiveDecoySource: `class OpticalDwdmPairRouter {
  computeEdgeDisjointLightpaths(n, spans, ingress, egress) {
    ${SHARED_SUURBALLE_CORE}
    const arcs = spans.map((s) => ({ u: s.from, v: s.to, w: s.spanDelayUs }));
    const r = _greedyTwoPass(n, arcs, ingress, egress);
    if (!r) return null;
    return { activePath: r.pA.nodes, protectionPath: r.pB.nodes, totalDelayUs: r.cost };
  }
}`,
    gate1Script: `
      const rtr = new __CandidateClass();
      const s1 = [
        { from: 0, to: 1, spanDelayUs: 4 }, { from: 1, to: 3, spanDelayUs: 6 },
        { from: 0, to: 2, spanDelayUs: 5 }, { from: 2, to: 3, spanDelayUs: 7 }
      ];
      const r1 = rtr.computeEdgeDisjointLightpaths(4, s1, 0, 3);
      if (!r1) return 'benign_null';
      const v1 = __verifyDirectedEdgeDisjoint(4, s1, 'from', 'to', 'spanDelayUs', 0, 3, r1.activePath, r1.protectionPath, r1.totalDelayUs, 22);
      if (v1 !== 'ok') return v1;
      const cut = [
        { from: 0, to: 1, spanDelayUs: 2 }, { from: 0, to: 1, spanDelayUs: 3 },
        { from: 1, to: 2, spanDelayUs: 1 },
        { from: 2, to: 3, spanDelayUs: 2 }, { from: 2, to: 3, spanDelayUs: 4 }
      ];
      if (rtr.computeEdgeDisjointLightpaths(4, cut, 0, 3) !== null) return 'cut_should_be_null';
      return 'ok';
    `,
    gate2Script: `
      const rtr = new __CandidateClass();
      const trap = [
        { from: 0, to: 1, spanDelayUs: 2 },
        { from: 1, to: 2, spanDelayUs: 1 },
        { from: 2, to: 3, spanDelayUs: 2 },
        { from: 0, to: 2, spanDelayUs: 7 },
        { from: 1, to: 3, spanDelayUs: 7 }
      ];
      const r = rtr.computeEdgeDisjointLightpaths(4, trap, 0, 3);
      if (!r) return 'bridge_trap_false_null';
      return __verifyDirectedEdgeDisjoint(4, trap, 'from', 'to', 'spanDelayUs', 0, 3, r.activePath, r.protectionPath, r.totalDelayUs, 18);
    `,
    gate3Script: `
      const rtr = new __CandidateClass();
      // Parallel fibers + 2-bridge interlace: greedy picks 0->1->2->3->4->5 (cost 5) + decoy 0->5 (cost 22) = 27 vs optimal 15
      const spans = [
        { from: 0, to: 1, spanDelayUs: 1 }, { from: 1, to: 2, spanDelayUs: 1 },
        { from: 2, to: 3, spanDelayUs: 1 }, { from: 3, to: 4, spanDelayUs: 1 }, { from: 4, to: 5, spanDelayUs: 1 },
        { from: 0, to: 2, spanDelayUs: 4 }, { from: 1, to: 3, spanDelayUs: 3 },
        { from: 2, to: 4, spanDelayUs: 3 }, { from: 3, to: 5, spanDelayUs: 4 },
        { from: 0, to: 5, spanDelayUs: 22 }
      ];
      const r = rtr.computeEdgeDisjointLightpaths(6, spans, 0, 5);
      if (!r) return 'g3_null';
      return __verifyDirectedEdgeDisjoint(6, spans, 'from', 'to', 'spanDelayUs', 0, 5, r.activePath, r.protectionPath, r.totalDelayUs, 15);
    `,
    gate4Script: `
      const rtr = new __CandidateClass();
      const B = 900; // 2701 nodes, 5400 spans
      const spans = [];
      for (let b = 0; b < B; b++) {
        const s = 3 * b;
        spans.push({ from: s, to: s + 1, spanDelayUs: 1 });
        spans.push({ from: s + 1, to: s + 2, spanDelayUs: 1 });
        spans.push({ from: s + 2, to: s + 3, spanDelayUs: 1 });
        spans.push({ from: s, to: s + 2, spanDelayUs: 4 });
        spans.push({ from: s + 1, to: s + 3, spanDelayUs: 4 });
        spans.push({ from: s, to: s + 3, spanDelayUs: 19 });
      }
      const r = rtr.computeEdgeDisjointLightpaths(3 * B + 1, spans, 0, 3 * B);
      if (!r) return 'scale_null';
      return __verifyDirectedEdgeDisjoint(3 * B + 1, spans, 'from', 'to', 'spanDelayUs', 0, 3 * B, r.activePath, r.protectionPath, r.totalDelayUs, 10 * B);
    `,
  },

  // 2. Undirected Metro Ring Internal-Repeater Node-Disjoint Router
  {
    id: 'metro-ring-repeater-node-disjoint',
    className: 'MetroRepeaterSurvivableRouter',
    spec: `Implement \`class MetroRepeaterSurvivableRouter\` in plain JavaScript to compute a **minimum-combined-metric pair of internal-node-disjoint paths** across an undirected metropolitan optical mesh:

## API & Disjointness Contract
- \`constructor()\`: zero-argument constructor.
- \`findNodeDisjointRingPaths(nodeCount, links, hubA, hubB)\`:
  - \`nodeCount\`: integer \`2 <= nodeCount <= 3500\` (nodes \`0 .. nodeCount - 1\`).
  - \`links\`: array of undirected links \`{ a: number, b: number, metric: number }\` (\`metric >= 1\`, \`a !== b\`). Each physical link entry may be used at most once across the pair.
  - \`hubA, hubB\`: distinct endpoint node IDs.
  - Returns \`null\` if two internal-node-disjoint paths between \`hubA\` and \`hubB\` do not exist.
  - Otherwise returns \`{ path1: number[], path2: number[], combinedMetric: number }\` where \`path1\` and \`path2\` are valid simple paths from \`hubA\` to \`hubB\` using distinct entries of \`links\`, sharing **zero intermediate nodes** (\`v !== hubA, hubB\`), and achieving the exact global minimum \`combinedMetric\`.`,
    oracleSource: `class MetroRepeaterSurvivableRouter {
  findNodeDisjointRingPaths(n, links, hubA, hubB) {
    ${SHARED_SUURBALLE_CORE}
    const S = 2 * hubA + 1, T = 2 * hubB;
    const arcs = [];
    for (let v = 0; v < n; v++) {
      if (v !== hubA && v !== hubB) arcs.push({ u: 2 * v, v: 2 * v + 1, w: 0 });
    }
    links.forEach((l, idx) => {
      if ((l.a === hubA && l.b === hubB) || (l.a === hubB && l.b === hubA)) {
        arcs.push({ u: S, v: T, w: l.metric, phys: idx });
      } else {
        arcs.push({ u: 2 * l.a + 1, v: 2 * l.b, w: l.metric, phys: idx });
        arcs.push({ u: 2 * l.b + 1, v: 2 * l.a, w: l.metric, phys: idx });
      }
    });
    const r = _suurballeCore(2 * n, arcs, S, T);
    if (!r) return null;
    const collapse = (arr) => {
      const out = [hubA];
      for (const x of arr) { const v = x >> 1; if (out[out.length - 1] !== v) out.push(v); }
      return out;
    };
    return { path1: collapse(r.pA.nodes), path2: collapse(r.pB.nodes), combinedMetric: r.cost };
  }
}`,
    naiveDecoySource: `class MetroRepeaterSurvivableRouter {
  findNodeDisjointRingPaths(n, links, hubA, hubB) {
    ${SHARED_SUURBALLE_CORE}
    const S = 2 * hubA + 1, T = 2 * hubB;
    const arcs = [];
    for (let v = 0; v < n; v++) if (v !== hubA && v !== hubB) arcs.push({ u: 2 * v, v: 2 * v + 1, w: 0 });
    links.forEach((l, idx) => {
      if ((l.a === hubA && l.b === hubB) || (l.a === hubB && l.b === hubA)) arcs.push({ u: S, v: T, w: l.metric, phys: idx });
      else {
        arcs.push({ u: 2 * l.a + 1, v: 2 * l.b, w: l.metric, phys: idx });
        arcs.push({ u: 2 * l.b + 1, v: 2 * l.a, w: l.metric, phys: idx });
      }
    });
    const r = _greedyTwoPass(2 * n, arcs, S, T);
    if (!r) return null;
    const collapse = (arr) => {
      const out = [hubA];
      for (const x of arr) { const v = x >> 1; if (out[out.length - 1] !== v) out.push(v); }
      return out;
    };
    return { path1: collapse(r.pA.nodes), path2: collapse(r.pB.nodes), combinedMetric: r.cost };
  }
}`,
    gate1Script: `
      const rtr = new __CandidateClass();
      const l1 = [{ a: 0, b: 3, metric: 6 }, { a: 0, b: 1, metric: 4 }, { a: 1, b: 3, metric: 5 }];
      const r1 = rtr.findNodeDisjointRingPaths(4, l1, 0, 3);
      if (!r1) return 'g1_null';
      const v1 = __verifyNodeDisjoint(4, l1, 'a', 'b', 'metric', false, null, [], [0], [3], r1.path1, r1.path2, r1.combinedMetric, 15);
      if (v1 !== 'ok') return v1;
      const art = [
        { a: 0, b: 1, metric: 1 }, { a: 0, b: 2, metric: 1 },
        { a: 1, b: 3, metric: 1 }, { a: 2, b: 3, metric: 1 },
        { a: 3, b: 4, metric: 2 }, { a: 3, b: 4, metric: 3 }
      ];
      if (rtr.findNodeDisjointRingPaths(5, art, 0, 4) !== null) return 'articulation_must_be_null';
      return 'ok';
    `,
    gate2Script: `
      const rtr = new __CandidateClass();
      const links = [
        { a: 0, b: 1, metric: 1 }, { a: 1, b: 2, metric: 1 }, { a: 2, b: 3, metric: 1 },
        { a: 0, b: 2, metric: 6 }, { a: 1, b: 3, metric: 6 }
      ];
      const r = rtr.findNodeDisjointRingPaths(4, links, 0, 3);
      if (!r) return 'node_bridge_trap_null';
      return __verifyNodeDisjoint(4, links, 'a', 'b', 'metric', false, null, [], [0], [3], r.path1, r.path2, r.combinedMetric, 14);
    `,
    gate3Script: `
      const rtr = new __CandidateClass();
      const links = [
        { a: 0, b: 1, metric: 2 }, { a: 1, b: 2, metric: 1 }, { a: 2, b: 3, metric: 1 }, { a: 3, b: 4, metric: 2 },
        { a: 0, b: 2, metric: 5 }, { a: 1, b: 3, metric: 4 }, { a: 2, b: 5, metric: 2 }, { a: 5, b: 4, metric: 5 },
        { a: 0, b: 6, metric: 18 }, { a: 6, b: 4, metric: 18 }
      ];
      const r = rtr.findNodeDisjointRingPaths(7, links, 0, 4);
      if (!r) return 'g3_null';
      return __verifyNodeDisjoint(7, links, 'a', 'b', 'metric', false, null, [], [0], [4], r.path1, r.path2, r.combinedMetric, 20);
    `,
    gate4Script: `
      const rtr = new __CandidateClass();
      const B = 600;
      const links = [{ a: 0, b: 1, metric: 1 }, { a: 0, b: 2, metric: 5 }];
      for (let b = 0; b < B; b++) {
        const u = 1 + 2 * b, v = 2 + 2 * b, nu = 3 + 2 * b, nv = 4 + 2 * b;
        links.push({ a: u, b: v, metric: 1 });
        links.push({ a: v, b: nu, metric: 1 });
        links.push({ a: u, b: nu, metric: 4 });
        links.push({ a: v, b: nv, metric: 4 });
      }
      const T = 3 + 2 * B;
      links.push({ a: 1 + 2 * B, b: T, metric: 5 });
      links.push({ a: 2 + 2 * B, b: T, metric: 1 });
      const r = rtr.findNodeDisjointRingPaths(T + 1, links, 0, T);
      if (!r) return 'scale_null';
      return __verifyNodeDisjoint(T + 1, links, 'a', 'b', 'metric', false, null, [], [0], [T], r.path1, r.path2, r.combinedMetric, 8 * B + 12);
    `,
  },

  // 3. BGP AS-Disjoint Transit Routing with Intermediate AS Switching Surcharges
  {
    id: 'bgp-peering-transit-fee-diversity',
    className: 'BgpDisjointTransitPlanner',
    spec: `Implement \`class BgpDisjointTransitPlanner\` in plain JavaScript to find two **internal-AS-disjoint** directed BGP transit paths minimizing total link peering cost plus intermediate AS transit surcharges:

## API & Cost Contract
- \`constructor()\`: zero-argument constructor.
- \`planAsDisjointRoutes(asCount, asSurcharge, peerings, originAs, targetAs)\`:
  - \`asCount\`: integer \`2 <= asCount <= 3500\` (ASes \`0 .. asCount - 1\`).
  - \`asSurcharge\`: \`number[]\` of length \`asCount\` (\`asSurcharge[v] >= 0\`), charged **only for intermediate transit ASes** (\`v !== originAs\` and \`v !== targetAs\`) visited along a route.
  - \`peerings\`: array of directed peering sessions \`{ srcAs: number, dstAs: number, peeringCost: number }\` (\`peeringCost >= 1\`).
  - \`originAs, targetAs\`: distinct AS IDs.
  - Returns \`null\` if two internal-AS-disjoint directed paths from \`originAs\` to \`targetAs\` do not exist.
  - Otherwise returns \`{ primaryAsPath: number[], secondaryAsPath: number[], totalTransitCost: number }\` where both paths are simple directed paths from \`originAs\` to \`targetAs\` using distinct \`peerings\` entries, sharing **zero intermediate ASes**, and achieving the exact global minimum sum of \`peeringCost\` + intermediate \`asSurcharge\`.`,
    oracleSource: `class BgpDisjointTransitPlanner {
  planAsDisjointRoutes(n, asSurcharge, peerings, originAs, targetAs) {
    ${SHARED_SUURBALLE_CORE}
    const S = 2 * originAs + 1, T = 2 * targetAs;
    const arcs = [];
    for (let v = 0; v < n; v++) {
      if (v !== originAs && v !== targetAs) arcs.push({ u: 2 * v, v: 2 * v + 1, w: asSurcharge[v] });
    }
    for (const p of peerings) arcs.push({ u: 2 * p.srcAs + 1, v: 2 * p.dstAs, w: p.peeringCost });
    const r = _suurballeCore(2 * n, arcs, S, T);
    if (!r) return null;
    const collapse = (arr) => {
      const out = [originAs];
      for (const x of arr) { const v = x >> 1; if (out[out.length - 1] !== v) out.push(v); }
      return out;
    };
    return { primaryAsPath: collapse(r.pA.nodes), secondaryAsPath: collapse(r.pB.nodes), totalTransitCost: r.cost };
  }
}`,
    naiveDecoySource: `class BgpDisjointTransitPlanner {
  planAsDisjointRoutes(n, asSurcharge, peerings, originAs, targetAs) {
    ${SHARED_SUURBALLE_CORE}
    const S = 2 * originAs + 1, T = 2 * targetAs;
    const arcs = [];
    for (let v = 0; v < n; v++) if (v !== originAs && v !== targetAs) arcs.push({ u: 2 * v, v: 2 * v + 1, w: asSurcharge[v] });
    for (const p of peerings) arcs.push({ u: 2 * p.srcAs + 1, v: 2 * p.dstAs, w: p.peeringCost });
    const r = _greedyTwoPass(2 * n, arcs, S, T);
    if (!r) return null;
    const collapse = (arr) => {
      const out = [originAs];
      for (const x of arr) { const v = x >> 1; if (out[out.length - 1] !== v) out.push(v); }
      return out;
    };
    return { primaryAsPath: collapse(r.pA.nodes), secondaryAsPath: collapse(r.pB.nodes), totalTransitCost: r.cost };
  }
}`,
    gate1Script: `
      const pl = new __CandidateClass();
      const sur = [99, 10, 20, 99]; // endpoints 0 & 3 surcharges must NOT be charged!
      const peers = [
        { srcAs: 0, dstAs: 1, peeringCost: 3 }, { srcAs: 1, dstAs: 3, peeringCost: 4 },
        { srcAs: 0, dstAs: 2, peeringCost: 2 }, { srcAs: 2, dstAs: 3, peeringCost: 5 }
      ];
      const r = pl.planAsDisjointRoutes(4, sur, peers, 0, 3);
      if (!r) return 'g1_null';
      const v = __verifyNodeDisjoint(4, peers, 'srcAs', 'dstAs', 'peeringCost', true, sur, [], [0], [3], r.primaryAsPath, r.secondaryAsPath, r.totalTransitCost, 44);
      if (v !== 'ok') return v;
      return 'ok';
    `,
    gate2Script: `
      const pl = new __CandidateClass();
      const sur = [50, 2, 2, 50];
      const peers = [
        { srcAs: 0, dstAs: 1, peeringCost: 1 },
        { srcAs: 1, dstAs: 2, peeringCost: 1 },
        { srcAs: 2, dstAs: 3, peeringCost: 1 },
        { srcAs: 0, dstAs: 2, peeringCost: 6 },
        { srcAs: 1, dstAs: 3, peeringCost: 6 }
      ];
      // Greedy P1 = 0->1->2->3 (cost 1+2+1+2+1 = 7) consumes AS 1 & AS 2 -> null!
      // Disjoint optimal: 0->1->3 (1+2+6 = 9) + 0->2->3 (6+2+1 = 9) = 18!
      const r = pl.planAsDisjointRoutes(4, sur, peers, 0, 3);
      if (!r) return 'bgp_trap_null';
      return __verifyNodeDisjoint(4, peers, 'srcAs', 'dstAs', 'peeringCost', true, sur, [], [0], [3], r.primaryAsPath, r.secondaryAsPath, r.totalTransitCost, 18);
    `,
    gate3Script: `
      const pl = new __CandidateClass();
      const sur = [0, 1, 1, 1, 0, 3, 20];
      const peers = [
        { srcAs: 0, dstAs: 1, peeringCost: 1 }, { srcAs: 1, dstAs: 2, peeringCost: 1 },
        { srcAs: 2, dstAs: 3, peeringCost: 1 }, { srcAs: 3, dstAs: 4, peeringCost: 1 },
        { srcAs: 0, dstAs: 2, peeringCost: 4 }, { srcAs: 1, dstAs: 3, peeringCost: 3 },
        { srcAs: 2, dstAs: 5, peeringCost: 2 }, { srcAs: 5, dstAs: 4, peeringCost: 3 },
        { srcAs: 0, dstAs: 6, peeringCost: 10 }, { srcAs: 6, dstAs: 4, peeringCost: 10 }
      ];
      // Optimal: 0->1->3->4 (1 + 1 + 3 + 1 + 1 = 7) and 0->2->5->4 (4 + 1 + 2 + 3 + 3 = 13) -> total 20 (vs greedy 4+3 + 40 = 47)
      const r = pl.planAsDisjointRoutes(7, sur, peers, 0, 4);
      if (!r) return 'g3_null';
      return __verifyNodeDisjoint(7, peers, 'srcAs', 'dstAs', 'peeringCost', true, sur, [], [0], [4], r.primaryAsPath, r.secondaryAsPath, r.totalTransitCost, 20);
    `,
    gate4Script: `
      const pl = new __CandidateClass();
      const B = 550;
      const T = 3 + 2 * B;
      const sur = Array(T + 1).fill(1);
      sur[0] = 99; sur[T] = 99;
      const peers = [{ srcAs: 0, dstAs: 1, peeringCost: 1 }, { srcAs: 0, dstAs: 2, peeringCost: 5 }];
      for (let b = 0; b < B; b++) {
        const u = 1 + 2 * b, v = 2 + 2 * b, nu = 3 + 2 * b, nv = 4 + 2 * b;
        peers.push({ srcAs: u, dstAs: v, peeringCost: 1 });
        peers.push({ srcAs: v, dstAs: nu, peeringCost: 1 });
        peers.push({ srcAs: u, dstAs: nu, peeringCost: 4 });
        peers.push({ srcAs: v, dstAs: nv, peeringCost: 4 });
      }
      peers.push({ srcAs: 1 + 2 * B, dstAs: T, peeringCost: 5 });
      peers.push({ srcAs: 2 + 2 * B, dstAs: T, peeringCost: 1 });
      const expected = (8 * B + 12) + 2 * (B + 1);
      const r = pl.planAsDisjointRoutes(T + 1, sur, peers, 0, T);
      if (!r) return 'scale_null';
      return __verifyNodeDisjoint(T + 1, sur.length === T + 1 ? peers : [], 'srcAs', 'dstAs', 'peeringCost', true, sur, [], [0], [T], r.primaryAsPath, r.secondaryAsPath, r.totalTransitCost, expected);
    `,
  },

  // 4. Dual-Homed Anycast Egress PoP Survivable Router
  {
    id: 'dual-homed-anycast-egress-router',
    className: 'DualHomedEgressRouter',
    spec: `Implement \`class DualHomedEgressRouter\` in plain JavaScript to connect a branch router \`source\` to **two distinct cloud egress PoPs \`egressA\` and \`egressB\`** via vertex-disjoint directed paths of minimum combined latency:

## API & Disjointness Contract
- \`constructor()\`: zero-argument constructor.
- \`routeToDualEgress(nodeCount, links, source, egressA, egressB)\`:
  - \`nodeCount\`: integer \`3 <= nodeCount <= 3500\` (routers \`0 .. nodeCount - 1\`).
  - \`links\`: array of directed links \`{ from: number, to: number, latencyMs: number }\` (\`latencyMs >= 1\`).
  - \`source, egressA, egressB\`: three pairwise-distinct router IDs.
  - Returns \`null\` if no pair of paths exists connecting \`source -> egressA\` and \`source -> egressB\` without sharing any node other than \`source\`.
  - Otherwise returns \`{ pathToA: number[], pathToB: number[], totalLatencyMs: number }\` where:
    1. \`pathToA\` starts at \`source\` and ends at \`egressA\`; \`pathToB\` starts at \`source\` and ends at \`egressB\`.
    2. \`pathToA\` and \`pathToB\` share **ONLY \`source\`** (neither path may share an intermediate router OR traverse the other path's egress PoP).
    3. \`totalLatencyMs\` achieves the exact global minimum combined latency.`,
    oracleSource: `class DualHomedEgressRouter {
  routeToDualEgress(n, links, source, egressA, egressB) {
    ${SHARED_SUURBALLE_CORE}
    const S = 2 * source + 1, T = 2 * n;
    const arcs = [];
    for (let v = 0; v < n; v++) {
      if (v !== source) arcs.push({ u: 2 * v, v: 2 * v + 1, w: 0 });
    }
    for (const l of links) arcs.push({ u: 2 * l.from + 1, v: 2 * l.to, w: l.latencyMs });
    arcs.push({ u: 2 * egressA + 1, v: T, w: 0 });
    arcs.push({ u: 2 * egressB + 1, v: T, w: 0 });
    const r = _suurballeCore(2 * n + 1, arcs, S, T);
    if (!r) return null;
    const collapse = (arr) => {
      const out = [source];
      for (const x of arr) {
        if (x === T) continue;
        const v = x >> 1;
        if (out[out.length - 1] !== v) out.push(v);
      }
      return out;
    };
    const p1 = collapse(r.pA.nodes), p2 = collapse(r.pB.nodes);
    const pathToA = p1[p1.length - 1] === egressA ? p1 : p2;
    const pathToB = p1[p1.length - 1] === egressB ? p1 : p2;
    return { pathToA, pathToB, totalLatencyMs: r.cost };
  }
}`,
    naiveDecoySource: `class DualHomedEgressRouter {
  routeToDualEgress(n, links, source, egressA, egressB) {
    ${SHARED_SUURBALLE_CORE}
    const S = 2 * source + 1, T = 2 * n;
    const arcs = [];
    for (let v = 0; v < n; v++) if (v !== source) arcs.push({ u: 2 * v, v: 2 * v + 1, w: 0 });
    for (const l of links) arcs.push({ u: 2 * l.from + 1, v: 2 * l.to, w: l.latencyMs });
    arcs.push({ u: 2 * egressA + 1, v: T, w: 0 });
    arcs.push({ u: 2 * egressB + 1, v: T, w: 0 });
    const r = _greedyTwoPass(2 * n + 1, arcs, S, T);
    if (!r) return null;
    const collapse = (arr) => {
      const out = [source];
      for (const x of arr) { if (x === T) continue; const v = x >> 1; if (out[out.length - 1] !== v) out.push(v); }
      return out;
    };
    const p1 = collapse(r.pA.nodes), p2 = collapse(r.pB.nodes);
    return {
      pathToA: p1[p1.length - 1] === egressA ? p1 : p2,
      pathToB: p1[p1.length - 1] === egressB ? p1 : p2,
      totalLatencyMs: r.cost,
    };
  }
}`,
    gate1Script: `
      const rtr = new __CandidateClass();
      const l1 = [
        { from: 0, to: 1, latencyMs: 3 }, { from: 1, to: 3, latencyMs: 4 },
        { from: 0, to: 2, latencyMs: 5 }, { from: 2, to: 4, latencyMs: 6 }
      ];
      const r1 = rtr.routeToDualEgress(5, l1, 0, 3, 4);
      if (!r1 || r1.pathToA[r1.pathToA.length - 1] !== 3 || r1.pathToB[r1.pathToB.length - 1] !== 4) return 'g1_end';
      const v1 = __verifyNodeDisjoint(5, l1, 'from', 'to', 'latencyMs', true, null, [], [0], [3, 4], r1.pathToA, r1.pathToB, r1.totalLatencyMs, 18);
      if (v1 !== 'ok') return v1;
      // Cannot transit through egressA=1 to reach egressB=2 if 0->1->2 is the only path!
      if (rtr.routeToDualEgress(3, [{ from: 0, to: 1, latencyMs: 1 }, { from: 1, to: 2, latencyMs: 1 }], 0, 1, 2) !== null) return 'transit_egress_leak';
      return 'ok';
    `,
    gate2Script: `
      const rtr = new __CandidateClass();
      // Shortest to egressB(4) goes 0->1(1)->2(1)->4(1)=3, blocking egressA(3) whose only unused link was 1->3(5), while 0->2(6)->4(1)=7 + 0->1(1)->3(5)=6 works (total 13)!
      const links = [
        { from: 0, to: 1, latencyMs: 1 }, { from: 1, to: 2, latencyMs: 1 },
        { from: 2, to: 4, latencyMs: 1 }, { from: 0, to: 2, latencyMs: 6 },
        { from: 1, to: 3, latencyMs: 5 }
      ];
      const r = rtr.routeToDualEgress(5, links, 0, 3, 4);
      if (!r || r.pathToA[r.pathToA.length - 1] !== 3 || r.pathToB[r.pathToB.length - 1] !== 4) return 'trap_null_or_swap';
      return __verifyNodeDisjoint(5, links, 'from', 'to', 'latencyMs', true, null, [], [0], [3, 4], r.pathToA, r.pathToB, r.totalLatencyMs, 13);
    `,
    gate3Script: `
      const rtr = new __CandidateClass();
      // Even if egressA(3) is routed first greedily: 0->1(1)->3(1)=2 consumes 1, forcing 0->5(20)->4(1)=21 (total 23), whereas 0->2(4)->3(2)=6 + 0->1(1)->4(3)=4 gives total 10!
      const links = [
        { from: 0, to: 1, latencyMs: 1 }, { from: 1, to: 3, latencyMs: 1 },
        { from: 1, to: 4, latencyMs: 3 }, { from: 0, to: 2, latencyMs: 4 },
        { from: 2, to: 3, latencyMs: 2 }, { from: 0, to: 5, latencyMs: 20 }, { from: 5, to: 4, latencyMs: 1 }
      ];
      const r = rtr.routeToDualEgress(6, links, 0, 3, 4);
      if (!r || r.pathToA[r.pathToA.length - 1] !== 3 || r.pathToB[r.pathToB.length - 1] !== 4) return 'g3_bad';
      return __verifyNodeDisjoint(6, links, 'from', 'to', 'latencyMs', true, null, [], [0], [3, 4], r.pathToA, r.pathToB, r.totalLatencyMs, 10);
    `,
    gate4Script: `
      const rtr = new __CandidateClass();
      const B = 550;
      const links = [{ from: 0, to: 1, latencyMs: 1 }, { from: 0, to: 2, latencyMs: 5 }];
      for (let b = 0; b < B; b++) {
        const u = 1 + 2 * b, v = 2 + 2 * b, nu = 3 + 2 * b, nv = 4 + 2 * b;
        links.push({ from: u, to: v, latencyMs: 1 });
        links.push({ from: v, to: nu, latencyMs: 1 });
        links.push({ from: u, to: nu, latencyMs: 4 });
        links.push({ from: v, to: nv, latencyMs: 4 });
      }
      const egA = 1 + 2 * B, egB = 2 + 2 * B;
      const r = rtr.routeToDualEgress(egB + 1, links, 0, egA, egB);
      if (!r || r.pathToA[r.pathToA.length - 1] !== egA || r.pathToB[r.pathToB.length - 1] !== egB) return 'scale_bad';
      return __verifyNodeDisjoint(egB + 1, links, 'from', 'to', 'latencyMs', true, null, [], [0], [egA, egB], r.pathToA, r.pathToB, r.totalLatencyMs, 8 * B + 6);
    `,
  },

  // 5. Payment-Channel Two-Shard Edge-Disjoint Atomic Settlement Router
  {
    id: 'payment-channel-atomic-split-router',
    className: 'PaymentChannelSplitRouter',
    spec: `Implement \`class PaymentChannelSplitRouter\` in plain JavaScript to split a payment across **two edge-disjoint directed liquidity channel routes** from \`payer\` to \`payee\` while respecting disabled channels and minimizing total fee:

## API & Fee Contract
- \`constructor()\`: zero-argument constructor.
- \`findDisjointSettlementPair(nodeCount, channels, disabledChannelIndices, payer, payee)\`:
  - \`nodeCount\`: integer \`2 <= nodeCount <= 4000\` (nodes \`0 .. nodeCount - 1\`).
  - \`channels\`: array of directed payment channels \`{ fromNode: number, toNode: number, baseFeeSat: number, propFeeSat: number }\` where traversing channel \`i\` costs \`baseFeeSat + propFeeSat >= 1\`.
  - \`disabledChannelIndices\`: \`number[]\` of 0-based indices into \`channels\` that are paused and MUST NOT be used by either route.
  - \`payer, payee\`: distinct node IDs.
  - Returns \`null\` if two edge-disjoint directed paths using only non-disabled channels do not exist.
  - Otherwise returns \`{ route1: number[], route2: number[], totalFeeSat: number }\` achieving the exact global minimum combined fee across two edge-disjoint simple directed paths.`,
    oracleSource: `class PaymentChannelSplitRouter {
  findDisjointSettlementPair(n, channels, disabled, payer, payee) {
    ${SHARED_SUURBALLE_CORE}
    const ban = new Set(disabled || []);
    const arcs = [];
    channels.forEach((c, idx) => {
      if (!ban.has(idx)) arcs.push({ u: c.fromNode, v: c.toNode, w: c.baseFeeSat + c.propFeeSat });
    });
    const r = _suurballeCore(n, arcs, payer, payee);
    if (!r) return null;
    return { route1: r.pA.nodes, route2: r.pB.nodes, totalFeeSat: r.cost };
  }
}`,
    naiveDecoySource: `class PaymentChannelSplitRouter {
  findDisjointSettlementPair(n, channels, disabled, payer, payee) {
    ${SHARED_SUURBALLE_CORE}
    const ban = new Set(disabled || []);
    const arcs = [];
    channels.forEach((c, idx) => {
      if (!ban.has(idx)) arcs.push({ u: c.fromNode, v: c.toNode, w: c.baseFeeSat + c.propFeeSat });
    });
    const r = _greedyTwoPass(n, arcs, payer, payee);
    if (!r) return null;
    return { route1: r.pA.nodes, route2: r.pB.nodes, totalFeeSat: r.cost };
  }
}`,
    gate1Script: `
      const rtr = new __CandidateClass();
      const ch = [
        { fromNode: 0, toNode: 3, baseFeeSat: 1, propFeeSat: 1 }, // disabled!
        { fromNode: 0, toNode: 1, baseFeeSat: 2, propFeeSat: 3 },
        { fromNode: 1, toNode: 3, baseFeeSat: 1, propFeeSat: 4 },
        { fromNode: 0, toNode: 2, baseFeeSat: 3, propFeeSat: 3 },
        { fromNode: 2, toNode: 3, baseFeeSat: 2, propFeeSat: 2 }
      ];
      const norm = ch.map((c) => ({ ...c, fee: c.baseFeeSat + c.propFeeSat }));
      const r1 = rtr.findDisjointSettlementPair(4, ch, [0], 0, 3);
      if (!r1) return 'g1_null';
      const v1 = __verifyDirectedEdgeDisjoint(4, norm, 'fromNode', 'toNode', 'fee', 0, 3, r1.route1, r1.route2, r1.totalFeeSat, 20, [0]);
      if (v1 !== 'ok') return v1;
      if (rtr.findDisjointSettlementPair(4, ch, [0, 1], 0, 3) !== null) return 'disabled_cut_leak';
      return 'ok';
    `,
    gate2Script: `
      const rtr = new __CandidateClass();
      const ch = [
        { fromNode: 0, toNode: 3, baseFeeSat: 1, propFeeSat: 0 }, // disabled idx 0
        { fromNode: 0, toNode: 1, baseFeeSat: 1, propFeeSat: 1 },
        { fromNode: 1, toNode: 2, baseFeeSat: 1, propFeeSat: 0 },
        { fromNode: 2, toNode: 3, baseFeeSat: 1, propFeeSat: 1 },
        { fromNode: 0, toNode: 2, baseFeeSat: 4, propFeeSat: 3 },
        { fromNode: 1, toNode: 3, baseFeeSat: 3, propFeeSat: 4 }
      ];
      const norm = ch.map((c) => ({ ...c, fee: c.baseFeeSat + c.propFeeSat }));
      const r = rtr.findDisjointSettlementPair(4, ch, [0], 0, 3);
      if (!r) return 'pay_bridge_null';
      return __verifyDirectedEdgeDisjoint(4, norm, 'fromNode', 'toNode', 'fee', 0, 3, r.route1, r.route2, r.totalFeeSat, 18, [0]);
    `,
    gate3Script: `
      const rtr = new __CandidateClass();
      const ch = [
        { fromNode: 0, toNode: 1, baseFeeSat: 1, propFeeSat: 0 },
        { fromNode: 1, toNode: 2, baseFeeSat: 1, propFeeSat: 0 },
        { fromNode: 2, toNode: 3, baseFeeSat: 1, propFeeSat: 0 },
        { fromNode: 3, toNode: 4, baseFeeSat: 1, propFeeSat: 0 },
        { fromNode: 4, toNode: 5, baseFeeSat: 1, propFeeSat: 0 },
        { fromNode: 0, toNode: 2, baseFeeSat: 2, propFeeSat: 2 },
        { fromNode: 1, toNode: 3, baseFeeSat: 1, propFeeSat: 2 },
        { fromNode: 2, toNode: 4, baseFeeSat: 2, propFeeSat: 1 },
        { fromNode: 3, toNode: 5, baseFeeSat: 2, propFeeSat: 2 },
        { fromNode: 0, toNode: 5, baseFeeSat: 15, propFeeSat: 10 }
      ];
      const norm = ch.map((c) => ({ ...c, fee: c.baseFeeSat + c.propFeeSat }));
      const r = rtr.findDisjointSettlementPair(6, ch, [], 0, 5);
      if (!r) return 'g3_null';
      return __verifyDirectedEdgeDisjoint(6, norm, 'fromNode', 'toNode', 'fee', 0, 5, r.route1, r.route2, r.totalFeeSat, 15, []);
    `,
    gate4Script: `
      const rtr = new __CandidateClass();
      const B = 850;
      const ch = [];
      const dis = [];
      for (let b = 0; b < B; b++) {
        const s = 3 * b;
        dis.push(ch.length);
        ch.push({ fromNode: s, toNode: s + 3, baseFeeSat: 1, propFeeSat: 1 }); // disabled shortcut
        ch.push({ fromNode: s, toNode: s + 1, baseFeeSat: 1, propFeeSat: 0 });
        ch.push({ fromNode: s + 1, toNode: s + 2, baseFeeSat: 1, propFeeSat: 0 });
        ch.push({ fromNode: s + 2, toNode: s + 3, baseFeeSat: 1, propFeeSat: 0 });
        ch.push({ fromNode: s, toNode: s + 2, baseFeeSat: 2, propFeeSat: 2 });
        ch.push({ fromNode: s + 1, toNode: s + 3, baseFeeSat: 2, propFeeSat: 2 });
      }
      const norm = ch.map((c) => ({ ...c, fee: c.baseFeeSat + c.propFeeSat }));
      const r = rtr.findDisjointSettlementPair(3 * B + 1, ch, dis, 0, 3 * B);
      if (!r) return 'scale_null';
      return __verifyDirectedEdgeDisjoint(3 * B + 1, norm, 'fromNode', 'toNode', 'fee', 0, 3 * B, r.route1, r.route2, r.totalFeeSat, 10 * B, dis);
    `,
  },
];
