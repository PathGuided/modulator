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

export const TASKS_PART2 = [
  // 6. Datacenter Spine-Leaf Maintenance Internal-Switch-Disjoint Planner
  {
    id: 'datacenter-spine-leaf-maintenance-router',
    className: 'SpineLeafFailoverPlanner',
    spec: `Implement \`class SpineLeafFailoverPlanner\` in plain JavaScript to compute two **internal-switch-disjoint** directed fabric paths from \`sourceSwitch\` to \`targetSwitch\` while avoiding switches under maintenance drain:

## API & Disjointness Contract
- \`constructor()\`: zero-argument constructor.
- \`computeSwitchDisjointPair(switchCount, links, drainingSwitches, sourceSwitch, targetSwitch)\`:
  - \`switchCount\`: integer \`2 <= switchCount <= 3500\` (switches \`0 .. switchCount - 1\`).
  - \`links\`: array of directed fabric links \`{ srcSwitch: number, dstSwitch: number, hopCost: number }\` (\`hopCost >= 1\`).
  - \`drainingSwitches\`: \`number[]\` of intermediate switch IDs undergoing maintenance that MUST NOT appear as intermediate switches in either path.
  - \`sourceSwitch, targetSwitch\`: distinct switch IDs (never in \`drainingSwitches\`).
  - Returns \`null\` if two internal-switch-disjoint directed paths avoiding \`drainingSwitches\` do not exist.
  - Otherwise returns \`{ activeRoute: number[], standbyRoute: number[], totalHopCost: number }\` using distinct \`links\` entries, sharing **zero intermediate switches**, and achieving exact global minimum \`totalHopCost\`.`,
    oracleSource: `class SpineLeafFailoverPlanner {
  computeSwitchDisjointPair(n, links, draining, sourceSwitch, targetSwitch) {
    ${SHARED_SUURBALLE_CORE}
    const drain = new Set(draining || []);
    const S = 2 * sourceSwitch + 1, T = 2 * targetSwitch;
    const arcs = [];
    for (let v = 0; v < n; v++) {
      if (v !== sourceSwitch && v !== targetSwitch && !drain.has(v)) {
        arcs.push({ u: 2 * v, v: 2 * v + 1, w: 0 });
      }
    }
    for (const l of links) arcs.push({ u: 2 * l.srcSwitch + 1, v: 2 * l.dstSwitch, w: l.hopCost });
    const r = _suurballeCore(2 * n, arcs, S, T);
    if (!r) return null;
    const collapse = (arr) => {
      const out = [sourceSwitch];
      for (const x of arr) { const v = x >> 1; if (out[out.length - 1] !== v) out.push(v); }
      return out;
    };
    return { activeRoute: collapse(r.pA.nodes), standbyRoute: collapse(r.pB.nodes), totalHopCost: r.cost };
  }
}`,
    naiveDecoySource: `class SpineLeafFailoverPlanner {
  computeSwitchDisjointPair(n, links, draining, sourceSwitch, targetSwitch) {
    ${SHARED_SUURBALLE_CORE}
    const drain = new Set(draining || []);
    const S = 2 * sourceSwitch + 1, T = 2 * targetSwitch;
    const arcs = [];
    for (let v = 0; v < n; v++) {
      if (v !== sourceSwitch && v !== targetSwitch && !drain.has(v)) arcs.push({ u: 2 * v, v: 2 * v + 1, w: 0 });
    }
    for (const l of links) arcs.push({ u: 2 * l.srcSwitch + 1, v: 2 * l.dstSwitch, w: l.hopCost });
    const r = _greedyTwoPass(2 * n, arcs, S, T);
    if (!r) return null;
    const collapse = (arr) => {
      const out = [sourceSwitch];
      for (const x of arr) { const v = x >> 1; if (out[out.length - 1] !== v) out.push(v); }
      return out;
    };
    return { activeRoute: collapse(r.pA.nodes), standbyRoute: collapse(r.pB.nodes), totalHopCost: r.cost };
  }
}`,
    gate1Script: `
      const pl = new __CandidateClass();
      const links = [
        { srcSwitch: 0, dstSwitch: 1, hopCost: 1 }, { srcSwitch: 1, dstSwitch: 4, hopCost: 1 }, // 1 draining!
        { srcSwitch: 0, dstSwitch: 2, hopCost: 3 }, { srcSwitch: 2, dstSwitch: 4, hopCost: 4 },
        { srcSwitch: 0, dstSwitch: 3, hopCost: 5 }, { srcSwitch: 3, dstSwitch: 4, hopCost: 6 }
      ];
      const r1 = pl.computeSwitchDisjointPair(5, links, [1], 0, 4);
      if (!r1) return 'g1_null';
      const v1 = __verifyNodeDisjoint(5, links, 'srcSwitch', 'dstSwitch', 'hopCost', true, null, [1], [0], [4], r1.activeRoute, r1.standbyRoute, r1.totalHopCost, 18);
      if (v1 !== 'ok') return v1;
      if (pl.computeSwitchDisjointPair(5, links, [1, 2], 0, 4) !== null) return 'drain_cut_leak';
      return 'ok';
    `,
    gate2Script: `
      const pl = new __CandidateClass();
      const links = [
        { srcSwitch: 0, dstSwitch: 1, hopCost: 1 }, { srcSwitch: 1, dstSwitch: 4, hopCost: 1 }, // 1 draining!
        { srcSwitch: 0, dstSwitch: 2, hopCost: 2 }, { srcSwitch: 2, dstSwitch: 3, hopCost: 1 },
        { srcSwitch: 3, dstSwitch: 4, hopCost: 2 }, { srcSwitch: 0, dstSwitch: 3, hopCost: 8 },
        { srcSwitch: 2, dstSwitch: 4, hopCost: 8 }
      ];
      const r = pl.computeSwitchDisjointPair(5, links, [1], 0, 4);
      if (!r) return 'spine_trap_null';
      return __verifyNodeDisjoint(5, links, 'srcSwitch', 'dstSwitch', 'hopCost', true, null, [1], [0], [4], r.activeRoute, r.standbyRoute, r.totalHopCost, 20);
    `,
    gate3Script: `
      const pl = new __CandidateClass();
      const links = [
        { srcSwitch: 0, dstSwitch: 1, hopCost: 2 }, { srcSwitch: 1, dstSwitch: 2, hopCost: 1 },
        { srcSwitch: 2, dstSwitch: 3, hopCost: 1 }, { srcSwitch: 3, dstSwitch: 4, hopCost: 2 },
        { srcSwitch: 0, dstSwitch: 2, hopCost: 5 }, { srcSwitch: 1, dstSwitch: 3, hopCost: 3 },
        { srcSwitch: 2, dstSwitch: 5, hopCost: 2 }, { srcSwitch: 5, dstSwitch: 4, hopCost: 4 },
        { srcSwitch: 0, dstSwitch: 6, hopCost: 20 }, { srcSwitch: 6, dstSwitch: 4, hopCost: 20 }
      ];
      const r = pl.computeSwitchDisjointPair(7, links, [], 0, 4);
      if (!r) return 'g3_null';
      return __verifyNodeDisjoint(7, links, 'srcSwitch', 'dstSwitch', 'hopCost', true, null, [], [0], [4], r.activeRoute, r.standbyRoute, r.totalHopCost, 18);
    `,
    gate4Script: `
      const pl = new __CandidateClass();
      const B = 550;
      const links = [{ srcSwitch: 0, dstSwitch: 1, hopCost: 1 }, { srcSwitch: 0, dstSwitch: 2, hopCost: 5 }];
      for (let b = 0; b < B; b++) {
        const u = 1 + 2 * b, v = 2 + 2 * b, nu = 3 + 2 * b, nv = 4 + 2 * b;
        links.push({ srcSwitch: u, dstSwitch: v, hopCost: 1 });
        links.push({ srcSwitch: v, dstSwitch: nu, hopCost: 1 });
        links.push({ srcSwitch: u, dstSwitch: nu, hopCost: 4 });
        links.push({ srcSwitch: v, dstSwitch: nv, hopCost: 4 });
      }
      const T = 3 + 2 * B;
      links.push({ srcSwitch: 1 + 2 * B, dstSwitch: T, hopCost: 5 });
      links.push({ srcSwitch: 2 + 2 * B, dstSwitch: T, hopCost: 1 });
      const r = pl.computeSwitchDisjointPair(T + 1, links, [], 0, T);
      if (!r) return 'scale_null';
      return __verifyNodeDisjoint(T + 1, links, 'srcSwitch', 'dstSwitch', 'hopCost', true, null, [], [0], [T], r.activeRoute, r.standbyRoute, r.totalHopCost, 8 * B + 12);
    `,
  },

  // 7. Undirected HVDC Power Grid Line-Disjoint Corridor Planner
  {
    id: 'hvdc-grid-substation-redundancy-planner',
    className: 'GridSubstationPairPlanner',
    spec: `Implement \`class GridSubstationPairPlanner\` in plain JavaScript to find two **line-disjoint (edge-disjoint)** undirected power transmission corridors between \`generatorSub\` and \`loadSub\` minimizing combined transmission resistive loss:

## API & Disjointness Contract
- \`constructor()\`: zero-argument constructor.
- \`findEdgeDisjointCorridors(substationCount, lines, generatorSub, loadSub)\`:
  - \`substationCount\`: integer \`2 <= substationCount <= 4000\` (substations \`0 .. substationCount - 1\`).
  - \`lines\`: array of undirected transmission lines \`{ subA: number, subB: number, lossMw: number }\` (\`lossMw >= 1\`, \`subA !== subB\`; parallel circuits between the same two substations appear as separate entries and may be used once each).
  - \`generatorSub, loadSub\`: distinct substation IDs.
  - Returns \`null\` if two line-disjoint paths between \`generatorSub\` and \`loadSub\` do not exist.
  - Otherwise returns \`{ corridorA: number[], corridorB: number[], totalLossMw: number }\` where both corridors are simple substation sequences from \`generatorSub\` to \`loadSub\` using **distinct entries in \`lines\`** (intermediate substations may act as shared busbars) and achieving the exact global minimum \`totalLossMw\`.`,
    oracleSource: `class GridSubstationPairPlanner {
  findEdgeDisjointCorridors(n, lines, generatorSub, loadSub) {
    ${SHARED_SUURBALLE_CORE}
    const arcs = [];
    lines.forEach((l, idx) => {
      if ((l.subA === generatorSub && l.subB === loadSub) || (l.subA === loadSub && l.subB === generatorSub)) {
        arcs.push({ u: generatorSub, v: loadSub, w: l.lossMw, phys: idx });
      } else {
        arcs.push({ u: l.subA, v: l.subB, w: l.lossMw, phys: idx });
        arcs.push({ u: l.subB, v: l.subA, w: l.lossMw, phys: idx });
      }
    });
    const r = _suurballeCore(n, arcs, generatorSub, loadSub);
    if (!r) return null;
    return { corridorA: r.pA.nodes, corridorB: r.pB.nodes, totalLossMw: r.cost };
  }
}`,
    naiveDecoySource: `class GridSubstationPairPlanner {
  findEdgeDisjointCorridors(n, lines, generatorSub, loadSub) {
    ${SHARED_SUURBALLE_CORE}
    const arcs = [];
    lines.forEach((l, idx) => {
      if ((l.subA === generatorSub && l.subB === loadSub) || (l.subA === loadSub && l.subB === generatorSub)) {
        arcs.push({ u: generatorSub, v: loadSub, w: l.lossMw, phys: idx });
      } else {
        arcs.push({ u: l.subA, v: l.subB, w: l.lossMw, phys: idx });
        arcs.push({ u: l.subB, v: l.subA, w: l.lossMw, phys: idx });
      }
    });
    const r = _greedyTwoPass(n, arcs, generatorSub, loadSub);
    if (!r) return null;
    return { corridorA: r.pA.nodes, corridorB: r.pB.nodes, totalLossMw: r.cost };
  }
}`,
    gate1Script: `
      const pl = new __CandidateClass();
      // Parallel lines + shared busbar substation 1 allowed!
      const lines = [
        { subA: 0, subB: 1, lossMw: 3 }, { subA: 0, subB: 1, lossMw: 4 },
        { subA: 1, subB: 2, lossMw: 2 }, { subA: 1, subB: 2, lossMw: 5 }
      ];
      const r1 = pl.findEdgeDisjointCorridors(3, lines, 0, 2);
      if (!r1) return 'g1_null';
      const v1 = __verifyUndirectedEdgeDisjoint(3, lines, 'subA', 'subB', 'lossMw', 0, 2, r1.corridorA, r1.corridorB, r1.totalLossMw, 14);
      if (v1 !== 'ok') return v1;
      // Single bridge line 1-2 -> null
      const cut = [{ subA: 0, subB: 1, lossMw: 2 }, { subA: 0, subB: 1, lossMw: 3 }, { subA: 1, subB: 2, lossMw: 1 }];
      if (pl.findEdgeDisjointCorridors(3, cut, 0, 2) !== null) return 'bridge_cut_leak';
      return 'ok';
    `,
    gate2Script: `
      const pl = new __CandidateClass();
      // Undirected Wheatstone bridge trap: 0-1(1), 1-2(1), 2-3(1), 0-2(5), 1-3(5).
      //Wait: in UNDIRECTED edge-disjoint Wheatstone, if greedy picks 0-1-2-3 (cost 3), remaining edges ARE 0-2(5) and 2-1? NO, 1-2 is deleted! Remaining edges are 0-2(5) and 1-3(5) which ARE DISCONNECTED!
      const lines = [
        { subA: 0, subB: 1, lossMw: 1 },
        { subA: 1, subB: 2, lossMw: 1 },
        { subA: 2, subB: 3, lossMw: 1 },
        { subA: 0, subB: 2, lossMw: 5 },
        { subA: 1, subB: 3, lossMw: 5 }
      ];
      const r = pl.findEdgeDisjointCorridors(4, lines, 0, 3);
      if (!r) return 'wheatstone_false_null';
      return __verifyUndirectedEdgeDisjoint(4, lines, 'subA', 'subB', 'lossMw', 0, 3, r.corridorA, r.corridorB, r.totalLossMw, 12);
    `,
    gate3Script: `
      const pl = new __CandidateClass();
      // Undirected double-Wheatstone with decoy 0-5(30):
      // 0-1(1), 1-2(1), 2-3(1), 0-2(5), 1-3(5), plus 3-4(1), 4-5(1)? Even cleaner: chain two Wheatstones at shared busbar 3!
      // Block A (0..3): 0-1(1), 1-2(1), 2-3(1), 0-2(5), 1-3(5) -> optimal 2-flow = 12
      // Block B (3..6): 3-4(1), 4-5(1), 5-6(1), 3-5(5), 4-6(5) -> optimal 2-flow = 12
      // Plus decoy direct line 0-6(35). Greedy picks 0-1-2-3-4-5-6 (cost 6) + decoy 0-6 (cost 35) = 41 vs optimal 24!
      const lines = [
        { subA: 0, subB: 1, lossMw: 1 }, { subA: 1, subB: 2, lossMw: 1 }, { subA: 2, subB: 3, lossMw: 1 },
        { subA: 0, subB: 2, lossMw: 5 }, { subA: 1, subB: 3, lossMw: 5 },
        { subA: 3, subB: 4, lossMw: 1 }, { subA: 4, subB: 5, lossMw: 1 }, { subA: 5, subB: 6, lossMw: 1 },
        { subA: 3, subB: 5, lossMw: 5 }, { subA: 4, subB: 6, lossMw: 5 },
        { subA: 0, subB: 6, lossMw: 35 }
      ];
      const r = pl.findEdgeDisjointCorridors(7, lines, 0, 6);
      if (!r) return 'g3_null';
      return __verifyUndirectedEdgeDisjoint(7, lines, 'subA', 'subB', 'lossMw', 0, 6, r.corridorA, r.corridorB, r.totalLossMw, 24);
    `,
    gate4Script: `
      const pl = new __CandidateClass();
      const B = 800;
      const lines = [];
      for (let b = 0; b < B; b++) {
        const s = 3 * b;
        lines.push({ subA: s, subB: s + 1, lossMw: 1 });
        lines.push({ subA: s + 1, subB: s + 2, lossMw: 1 });
        lines.push({ subA: s + 2, subB: s + 3, lossMw: 1 });
        lines.push({ subA: s, subB: s + 2, lossMw: 5 });
        lines.push({ subA: s + 1, subB: s + 3, lossMw: 5 });
        lines.push({ subA: s, subB: s + 3, lossMw: 25 });
      }
      const r = pl.findEdgeDisjointCorridors(3 * B + 1, lines, 0, 3 * B);
      if (!r) return 'scale_null';
      return __verifyUndirectedEdgeDisjoint(3 * B + 1, lines, 'subA', 'subB', 'lossMw', 0, 3 * B, r.corridorA, r.corridorB, r.totalLossMw, 12 * B);
    `,
  },

  // 8. Dual-Ingress to Dual-Egress Border Gateway Vertex-Disjoint Pairing Router
  {
    id: 'dual-ingress-egress-gateway-pair',
    className: 'BorderGatewayPairRouter',
    spec: `Implement \`class BorderGatewayPairRouter\` in plain JavaScript to connect **two distinct ingress gateways \`[inA, inB]\`** one-to-one to **two distinct egress gateways \`[outA, outB]\`** via **completely vertex-disjoint** directed paths minimizing combined RTT:

## API & Pairing Contract
- \`constructor()\`: zero-argument constructor.
- \`routeGatewayPair(routerCount, links, ingressPair, egressPair)\`:
  - \`routerCount\`: integer \`4 <= routerCount <= 3500\` (routers \`0 .. routerCount - 1\`).
  - \`links\`: array of directed WAN links \`{ from: number, to: number, rttMs: number }\` (\`rttMs >= 1\`).
  - \`ingressPair\`: \`[inA, inB]\`; \`egressPair\`: \`[outA, outB]\` (all 4 gateway IDs are pairwise distinct).
  - Returns \`null\` if no two completely vertex-disjoint directed paths exist connecting \`{inA, inB}\` one-to-one to \`{outA, outB}\`.
  - Otherwise returns \`{ routeFromInA: number[], routeFromInB: number[], totalRttMs: number }\` where:
    1. \`routeFromInA[0] === inA\`, \`routeFromInB[0] === inB\`, and their final routers are \`{outA, outB}\` in **either matching** (\`(outA, outB)\` or \`(outB, outA)\`).
    2. \`routeFromInA\` and \`routeFromInB\` share **ZERO routers** anywhere (completely vertex-disjoint).
    3. \`totalRttMs\` achieves the exact global minimum combined RTT over both possible endpoint matchings and all vertex-disjoint paths.`,
    oracleSource: `class BorderGatewayPairRouter {
  routeGatewayPair(n, links, ingressPair, egressPair) {
    ${SHARED_SUURBALLE_CORE}
    const [inA, inB] = ingressPair;
    const [outA, outB] = egressPair;
    const S = 2 * n, T = 2 * n + 1;
    const arcs = [];
    for (let v = 0; v < n; v++) arcs.push({ u: 2 * v, v: 2 * v + 1, w: 0 });
    arcs.push({ u: S, v: 2 * inA, w: 0 });
    arcs.push({ u: S, v: 2 * inB, w: 0 });
    arcs.push({ u: 2 * outA + 1, v: T, w: 0 });
    arcs.push({ u: 2 * outB + 1, v: T, w: 0 });
    for (const l of links) arcs.push({ u: 2 * l.from + 1, v: 2 * l.to, w: l.rttMs });
    const r = _suurballeCore(2 * n + 2, arcs, S, T);
    if (!r) return null;
    const collapse = (arr) => {
      const out = [];
      for (const x of arr) {
        if (x >= 2 * n) continue;
        const v = x >> 1;
        if (out.length === 0 || out[out.length - 1] !== v) out.push(v);
      }
      return out;
    };
    const p1 = collapse(r.pA.nodes), p2 = collapse(r.pB.nodes);
    return {
      routeFromInA: p1[0] === inA ? p1 : p2,
      routeFromInB: p1[0] === inB ? p1 : p2,
      totalRttMs: r.cost,
    };
  }
}`,
    naiveDecoySource: `class BorderGatewayPairRouter {
  routeGatewayPair(n, links, ingressPair, egressPair) {
    ${SHARED_SUURBALLE_CORE}
    const [inA, inB] = ingressPair;
    const [outA, outB] = egressPair;
    const S = 2 * n, T = 2 * n + 1;
    const arcs = [];
    for (let v = 0; v < n; v++) arcs.push({ u: 2 * v, v: 2 * v + 1, w: 0 });
    arcs.push({ u: S, v: 2 * inA, w: 0 });
    arcs.push({ u: S, v: 2 * inB, w: 0 });
    arcs.push({ u: 2 * outA + 1, v: T, w: 0 });
    arcs.push({ u: 2 * outB + 1, v: T, w: 0 });
    for (const l of links) arcs.push({ u: 2 * l.from + 1, v: 2 * l.to, w: l.rttMs });
    const r = _greedyTwoPass(2 * n + 2, arcs, S, T);
    if (!r) return null;
    const collapse = (arr) => {
      const out = [];
      for (const x of arr) {
        if (x >= 2 * n) continue;
        const v = x >> 1;
        if (out.length === 0 || out[out.length - 1] !== v) out.push(v);
      }
      return out;
    };
    const p1 = collapse(r.pA.nodes), p2 = collapse(r.pB.nodes);
    return {
      routeFromInA: p1[0] === inA ? p1 : p2,
      routeFromInB: p1[0] === inB ? p1 : p2,
      totalRttMs: r.cost,
    };
  }
}`,
    gate1Script: `
      const rtr = new __CandidateClass();
      const l1 = [{ from: 0, to: 3, rttMs: 4 }, { from: 1, to: 2, rttMs: 5 }];
      const r1 = rtr.routeGatewayPair(4, l1, [0, 1], [2, 3]);
      if (!r1 || r1.routeFromInA[0] !== 0 || r1.routeFromInB[0] !== 1) return 'g1_cross';
      const v1 = __verifyNodeDisjoint(4, l1, 'from', 'to', 'rttMs', true, null, [], [0, 1], [2, 3], r1.routeFromInA, r1.routeFromInB, r1.totalRttMs, 9);
      if (v1 !== 'ok') return v1;
      const neck = [
        { from: 0, to: 2, rttMs: 1 }, { from: 1, to: 2, rttMs: 1 },
        { from: 2, to: 3, rttMs: 1 }, { from: 2, to: 4, rttMs: 1 }
      ];
      if (rtr.routeGatewayPair(5, neck, [0, 1], [3, 4]) !== null) return 'shared_hub_leak';
      return 'ok';
    `,
    gate2Script: `
      const rtr = new __CandidateClass();
      // Greedy picks inA(0)->2(1)->3(1)->outB(5)(1) = 3, disconnecting inB(1)->2(2) and outA(4)<-3(2)!
      // Optimal vertex-disjoint: 0->3(6)->4(2) = 8 and 1->2(2)->5(6) = 8 -> total 16!
      const links = [
        { from: 0, to: 2, rttMs: 1 }, { from: 2, to: 3, rttMs: 1 }, { from: 3, to: 5, rttMs: 1 },
        { from: 1, to: 2, rttMs: 2 }, { from: 2, to: 5, rttMs: 6 },
        { from: 0, to: 3, rttMs: 6 }, { from: 3, to: 4, rttMs: 2 }
      ];
      const r = rtr.routeGatewayPair(6, links, [0, 1], [4, 5]);
      if (!r || r.routeFromInA[0] !== 0 || r.routeFromInB[0] !== 1) return 'gw_trap_null';
      return __verifyNodeDisjoint(6, links, 'from', 'to', 'rttMs', true, null, [], [0, 1], [4, 5], r.routeFromInA, r.routeFromInB, r.totalRttMs, 16);
    `,
    gate3Script: `
      const rtr = new __CandidateClass();
      // Greedy picks 0->4 (cost 2) leaving 1->5 (cost 30) = 32, whereas cross-matching 0->5 (cost 5) + 1->4 (cost 6) = 11!
      const links = [
        { from: 0, to: 4, rttMs: 2 }, { from: 1, to: 5, rttMs: 30 },
        { from: 0, to: 2, rttMs: 2 }, { from: 2, to: 5, rttMs: 3 },
        { from: 1, to: 3, rttMs: 3 }, { from: 3, to: 4, rttMs: 3 }
      ];
      const r = rtr.routeGatewayPair(6, links, [0, 1], [4, 5]);
      if (!r || r.routeFromInA[0] !== 0 || r.routeFromInB[0] !== 1) return 'g3_bad';
      return __verifyNodeDisjoint(6, links, 'from', 'to', 'rttMs', true, null, [], [0, 1], [4, 5], r.routeFromInA, r.routeFromInB, r.totalRttMs, 11);
    `,
    gate4Script: `
      const rtr = new __CandidateClass();
      const B = 550;
      // inA=0, inB=1 -> B stages -> outA=2*B, outB=2*B+1
      const links = [];
      for (let b = 0; b < B; b++) {
        const u = 2 * b, v = 2 * b + 1, nu = 2 * b + 2, nv = 2 * b + 3;
        links.push({ from: u, to: v, rttMs: 1 });
        links.push({ from: v, to: nu, rttMs: 1 });
        links.push({ from: u, to: nu, rttMs: 4 });
        links.push({ from: v, to: nv, rttMs: 4 });
      }
      const outA = 2 * B, outB = 2 * B + 1;
      const r = rtr.routeGatewayPair(2 * B + 2, links, [0, 1], [outA, outB]);
      if (!r || r.routeFromInA[0] !== 0 || r.routeFromInB[0] !== 1) return 'scale_bad';
      return __verifyNodeDisjoint(2 * B + 2, links, 'from', 'to', 'rttMs', true, null, [], [0, 1], [outA, outB], r.routeFromInA, r.routeFromInB, r.totalRttMs, 8 * B);
    `,
  },

  // 9. SD-WAN Mixed Unidirectional + Bidirectional Link-Disjoint Overlay Selector
  {
    id: 'sdwan-asymmetric-tunnel-diversity',
    className: 'SdWanTunnelPairSelector',
    spec: `Implement \`class SdWanTunnelPairSelector\` in plain JavaScript to select two **link-disjoint** SD-WAN overlay tunnels from \`branchSite\` to \`cloudSite\` across a hybrid topology of unidirectional and bidirectional physical circuits:

## API & Hybrid Circuit Contract
- \`constructor()\`: zero-argument constructor.
- \`computeLinkDisjointTunnels(siteCount, circuits, branchSite, cloudSite)\`:
  - \`siteCount\`: integer \`2 <= siteCount <= 4000\` (sites \`0 .. siteCount - 1\`).
  - \`circuits\`: array of \`{ u: number, v: number, jitterScore: number, mode: "uni" | "bi" }\` (\`jitterScore >= 1\`, \`u !== v\`):
    - \`mode === "uni"\`: directed circuit usable only \`u -> v\`.
    - \`mode === "bi"\`: undirected circuit usable either \`u -> v\` OR \`v -> u\`, at most once in total across both tunnels.
  - \`branchSite, cloudSite\`: distinct site IDs.
  - Returns \`null\` if two circuit-disjoint paths from \`branchSite\` to \`cloudSite\` do not exist.
  - Otherwise returns \`{ tunnelA: number[], tunnelB: number[], totalJitterScore: number }\` using **distinct circuit entries** (sites may be shared) with the exact global minimum \`totalJitterScore\`.`,
    oracleSource: `class SdWanTunnelPairSelector {
  computeLinkDisjointTunnels(n, circuits, branchSite, cloudSite) {
    ${SHARED_SUURBALLE_CORE}
    const arcs = [];
    circuits.forEach((c, idx) => {
      if (c.mode === 'uni') {
        arcs.push({ u: c.u, v: c.v, w: c.jitterScore, phys: idx });
      } else if ((c.u === branchSite && c.v === cloudSite) || (c.u === cloudSite && c.v === branchSite)) {
        arcs.push({ u: branchSite, v: cloudSite, w: c.jitterScore, phys: idx });
      } else {
        arcs.push({ u: c.u, v: c.v, w: c.jitterScore, phys: idx });
        arcs.push({ u: c.v, v: c.u, w: c.jitterScore, phys: idx });
      }
    });
    const r = _suurballeCore(n, arcs, branchSite, cloudSite);
    if (!r) return null;
    return { tunnelA: r.pA.nodes, tunnelB: r.pB.nodes, totalJitterScore: r.cost };
  }
}`,
    naiveDecoySource: `class SdWanTunnelPairSelector {
  computeLinkDisjointTunnels(n, circuits, branchSite, cloudSite) {
    ${SHARED_SUURBALLE_CORE}
    const arcs = [];
    circuits.forEach((c, idx) => {
      if (c.mode === 'uni') arcs.push({ u: c.u, v: c.v, w: c.jitterScore, phys: idx });
      else if ((c.u === branchSite && c.v === cloudSite) || (c.u === cloudSite && c.v === branchSite)) {
        arcs.push({ u: branchSite, v: cloudSite, w: c.jitterScore, phys: idx });
      } else {
        arcs.push({ u: c.u, v: c.v, w: c.jitterScore, phys: idx });
        arcs.push({ u: c.v, v: c.u, w: c.jitterScore, phys: idx });
      }
    });
    const r = _greedyTwoPass(n, arcs, branchSite, cloudSite);
    if (!r) return null;
    return { tunnelA: r.pA.nodes, tunnelB: r.pB.nodes, totalJitterScore: r.cost };
  }
}`,
    gate1Script: `
      const sel = new __CandidateClass();
      const c1 = [
        { u: 1, v: 0, jitterScore: 1, mode: 'uni' }, // wrong direction!
        { u: 2, v: 0, jitterScore: 4, mode: 'bi' },  // usable 0 -> 2!
        { u: 2, v: 3, jitterScore: 3, mode: 'uni' },
        { u: 0, v: 3, jitterScore: 6, mode: 'bi' }
      ];
      const r1 = sel.computeLinkDisjointTunnels(4, c1, 0, 3);
      if (!r1) return 'g1_null';
      const v1 = __verifyHybridLinkDisjoint(4, c1, 0, 3, r1.tunnelA, r1.tunnelB, r1.totalJitterScore, 13);
      if (v1 !== 'ok') return v1;
      // Verify single bi direct link 0-3 cannot be used twice
      if (sel.computeLinkDisjointTunnels(2, [{ u: 0, v: 1, jitterScore: 2, mode: 'bi' }], 0, 1) !== null) return 'bi_reused';
      return 'ok';
    `,
    gate2Script: `
      const sel = new __CandidateClass();
      const c = [
        { u: 0, v: 1, jitterScore: 1, mode: 'uni' },
        { u: 2, v: 1, jitterScore: 1, mode: 'bi' }, // greedy uses 1->2!
        { u: 2, v: 3, jitterScore: 1, mode: 'uni' },
        { u: 0, v: 2, jitterScore: 5, mode: 'uni' },
        { u: 1, v: 3, jitterScore: 5, mode: 'uni' }
      ];
      const r = sel.computeLinkDisjointTunnels(4, c, 0, 3);
      if (!r) return 'sdwan_trap_null';
      return __verifyHybridLinkDisjoint(4, c, 0, 3, r.tunnelA, r.tunnelB, r.totalJitterScore, 12);
    `,
    gate3Script: `
      const sel = new __CandidateClass();
      const c = [
        { u: 0, v: 1, jitterScore: 1, mode: 'uni' },
        { u: 1, v: 2, jitterScore: 1, mode: 'bi' },
        { u: 2, v: 3, jitterScore: 1, mode: 'uni' },
        { u: 0, v: 2, jitterScore: 3, mode: 'uni' },
        { u: 1, v: 3, jitterScore: 3, mode: 'uni' },
        { u: 0, v: 3, jitterScore: 20, mode: 'uni' }
      ];
      const r = sel.computeLinkDisjointTunnels(4, c, 0, 3);
      if (!r) return 'g3_null';
      return __verifyHybridLinkDisjoint(4, c, 0, 3, r.tunnelA, r.tunnelB, r.totalJitterScore, 8);
    `,
    gate4Script: `
      const sel = new __CandidateClass();
      const B = 800;
      const c = [];
      for (let b = 0; b < B; b++) {
        const s = 3 * b;
        c.push({ u: s, v: s + 1, jitterScore: 1, mode: 'uni' });
        c.push({ u: s + 2, v: s + 1, jitterScore: 1, mode: 'bi' });
        c.push({ u: s + 2, v: s + 3, jitterScore: 1, mode: 'uni' });
        c.push({ u: s, v: s + 2, jitterScore: 4, mode: 'uni' });
        c.push({ u: s + 1, v: s + 3, jitterScore: 4, mode: 'uni' });
        c.push({ u: s, v: s + 3, jitterScore: 20, mode: 'bi' });
      }
      const r = sel.computeLinkDisjointTunnels(3 * B + 1, c, 0, 3 * B);
      if (!r) return 'scale_null';
      return __verifyHybridLinkDisjoint(3 * B + 1, c, 0, 3 * B, r.tunnelA, r.tunnelB, r.totalJitterScore, 10 * B);
    `,
  },

  // 10. Autonomous Warehouse AGV Internal-Junction-Disjoint Aisle Planner
  {
    id: 'autonomous-agv-aisle-corridor-pair',
    className: 'WarehouseAislePairRouter',
    spec: `Implement \`class WarehouseAislePairRouter\` in plain JavaScript to dispatch two emergency warehouse AGVs simultaneously from \`depot\` to \`dock\` along **internal-junction-disjoint** directed aisle routes minimizing total travel + internal intersection turn delay:

## API & Disjointness Contract
- \`constructor()\`: zero-argument constructor.
- \`routeDisjointAgvPair(junctionCount, junctionDelaySec, aisles, depot, dock)\`:
  - \`junctionCount\`: integer \`2 <= junctionCount <= 3500\` (junctions \`0 .. junctionCount - 1\`).
  - \`junctionDelaySec\`: \`number[]\` of length \`junctionCount\` (\`junctionDelaySec[j] >= 0\`), incurred **only at intermediate junctions** (\`j !== depot\` and \`j !== dock\`) traversed by an AGV.
  - \`aisles\`: array of directed one-way aisles \`{ from: number, to: number, travelSec: number }\` (\`travelSec >= 1\`).
  - \`depot, dock\`: distinct junction IDs.
  - Returns \`null\` if two internal-junction-disjoint directed paths from \`depot\` to \`dock\` do not exist.
  - Otherwise returns \`{ agv1Path: number[], agv2Path: number[], totalSec: number }\` using distinct \`aisles\` entries, sharing **zero intermediate junctions**, and achieving exact global minimum \`totalSec\`.`,
    oracleSource: `class WarehouseAislePairRouter {
  routeDisjointAgvPair(n, junctionDelaySec, aisles, depot, dock) {
    ${SHARED_SUURBALLE_CORE}
    const S = 2 * depot + 1, T = 2 * dock;
    const arcs = [];
    for (let j = 0; j < n; j++) {
      if (j !== depot && j !== dock) arcs.push({ u: 2 * j, v: 2 * j + 1, w: junctionDelaySec[j] });
    }
    for (const a of aisles) arcs.push({ u: 2 * a.from + 1, v: 2 * a.to, w: a.travelSec });
    const r = _suurballeCore(2 * n, arcs, S, T);
    if (!r) return null;
    const collapse = (arr) => {
      const out = [depot];
      for (const x of arr) { const v = x >> 1; if (out[out.length - 1] !== v) out.push(v); }
      return out;
    };
    return { agv1Path: collapse(r.pA.nodes), agv2Path: collapse(r.pB.nodes), totalSec: r.cost };
  }
}`,
    naiveDecoySource: `class WarehouseAislePairRouter {
  routeDisjointAgvPair(n, junctionDelaySec, aisles, depot, dock) {
    ${SHARED_SUURBALLE_CORE}
    const S = 2 * depot + 1, T = 2 * dock;
    const arcs = [];
    for (let j = 0; j < n; j++) {
      if (j !== depot && j !== dock) arcs.push({ u: 2 * j, v: 2 * j + 1, w: junctionDelaySec[j] });
    }
    for (const a of aisles) arcs.push({ u: 2 * a.from + 1, v: 2 * a.to, w: a.travelSec });
    const r = _greedyTwoPass(2 * n, arcs, S, T);
    if (!r) return null;
    const collapse = (arr) => {
      const out = [depot];
      for (const x of arr) { const v = x >> 1; if (out[out.length - 1] !== v) out.push(v); }
      return out;
    };
    return { agv1Path: collapse(r.pA.nodes), agv2Path: collapse(r.pB.nodes), totalSec: r.cost };
  }
}`,
    gate1Script: `
      const rtr = new __CandidateClass();
      const del = [100, 3, 5, 100];
      const aisles = [
        { from: 0, to: 3, travelSec: 8 },
        { from: 0, to: 1, travelSec: 2 }, { from: 1, to: 3, travelSec: 3 },
        { from: 0, to: 2, travelSec: 4 }, { from: 2, to: 3, travelSec: 4 }
      ];
      // Best two paths: 0->1->3 (2+3+3=8) and 0->3 (8) -> total 16!
      const r1 = rtr.routeDisjointAgvPair(4, del, aisles, 0, 3);
      if (!r1) return 'g1_null';
      return __verifyNodeDisjoint(4, aisles, 'from', 'to', 'travelSec', true, del, [], [0], [3], r1.agv1Path, r1.agv2Path, r1.totalSec, 16);
    `,
    gate2Script: `
      const rtr = new __CandidateClass();
      const del = [50, 1, 1, 50];
      const aisles = [
        { from: 0, to: 1, travelSec: 1 }, { from: 1, to: 2, travelSec: 1 }, { from: 2, to: 3, travelSec: 1 },
        { from: 0, to: 2, travelSec: 5 }, { from: 1, to: 3, travelSec: 5 }
      ];
      const r = rtr.routeDisjointAgvPair(4, del, aisles, 0, 3);
      if (!r) return 'agv_trap_null';
      return __verifyNodeDisjoint(4, aisles, 'from', 'to', 'travelSec', true, del, [], [0], [3], r.agv1Path, r.agv2Path, r.totalSec, 14);
    `,
    gate3Script: `
      const rtr = new __CandidateClass();
      const del = [0, 0, 0, 0, 0, 10, 0];
      // Notice junction 5 has high turn delay 10!
      // Greedy P1 = 0->1(1)->2(1)->3(1)->4(1) = 4, blocking 1,2,3 -> forces 0->6(15)->4(15) = 30 -> total 34!
      // Optimal: 0->1(1)->3(3)->4(1) = 5 and 0->2(4)->5(1 + delay 10)->4(1) = 16 -> total 21!
      const aisles = [
        { from: 0, to: 1, travelSec: 1 }, { from: 1, to: 2, travelSec: 1 },
        { from: 2, to: 3, travelSec: 1 }, { from: 3, to: 4, travelSec: 1 },
        { from: 0, to: 2, travelSec: 4 }, { from: 1, to: 3, travelSec: 3 },
        { from: 2, to: 5, travelSec: 1 }, { from: 5, to: 4, travelSec: 1 },
        { from: 0, to: 6, travelSec: 15 }, { from: 6, to: 4, travelSec: 15 }
      ];
      const r = rtr.routeDisjointAgvPair(7, del, aisles, 0, 4);
      if (!r) return 'g3_null';
      return __verifyNodeDisjoint(7, aisles, 'from', 'to', 'travelSec', true, del, [], [0], [4], r.agv1Path, r.agv2Path, r.totalSec, 21);
    `,
    gate4Script: `
      const rtr = new __CandidateClass();
      const B = 550;
      const T = 3 + 2 * B;
      const del = Array(T + 1).fill(2);
      del[0] = 77; del[T] = 77;
      const aisles = [{ from: 0, to: 1, travelSec: 1 }, { from: 0, to: 2, travelSec: 5 }];
      for (let b = 0; b < B; b++) {
        const u = 1 + 2 * b, v = 2 + 2 * b, nu = 3 + 2 * b, nv = 4 + 2 * b;
        aisles.push({ from: u, to: v, travelSec: 1 });
        aisles.push({ from: v, to: nu, travelSec: 1 });
        aisles.push({ from: u, to: nu, travelSec: 4 });
        aisles.push({ from: v, to: nv, travelSec: 4 });
      }
      aisles.push({ from: 1 + 2 * B, to: T, travelSec: 5 });
      aisles.push({ from: 2 + 2 * B, to: T, travelSec: 1 });
      const expected = (8 * B + 12) + 4 * (B + 1);
      const r = rtr.routeDisjointAgvPair(T + 1, del, aisles, 0, T);
      if (!r) return 'scale_null';
      return __verifyNodeDisjoint(T + 1, aisles, 'from', 'to', 'travelSec', true, del, [], [0], [T], r.agv1Path, r.agv2Path, r.totalSec, expected);
    `,
  },
];
