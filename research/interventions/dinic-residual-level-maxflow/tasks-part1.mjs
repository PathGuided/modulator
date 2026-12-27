// Tasks 1-5 and shared Dinic / orthogonal mutant / single-realm probe factory for dinic-residual-level-maxflow.

export function fnExpr(fn) {
  const s = fn.toString().trim();
  if (/^(?:async\s+)?function\b|^\(|^[A-Za-z0-9_$]+\s*=>/.test(s)) return s;
  return 'function ' + s;
}

export const SHARED_DINIC_ENGINE_SRC = `
function __makeDinicEngine(n, opts = {}) {
  const noReverse = Boolean(opts.noReverse);
  const brokenDuality = Boolean(opts.brokenDuality);
  const slowOnLarge = Boolean(opts.slowOnLarge);
  const adj = Array.from({ length: n }, () => []);
  const to = [];
  const cap = [];

  function addEdge(u, v, c) {
    const id = to.length;
    to.push(v); cap.push(c);
    to.push(u); cap.push(0);
    adj[u].push(id);
    adj[v].push(id ^ 1);
    return id;
  }
  function setCap(id, c) { cap[id] = c; }
  function getCap(id) { return cap[id]; }

  function maxFlow(s, t) {
    if (slowOnLarge && n >= 140) {
      throw new Error('simulated_unpruned_dfs_blowup');
    }
    const level = new Int32Array(n);
    const ptr = new Int32Array(n);
    const q = new Int32Array(n);
    let flow = 0;
    while (true) {
      level.fill(-1);
      level[s] = 0;
      let qh = 0, qt = 0;
      q[qt++] = s;
      while (qh < qt) {
        const u = q[qh++];
        const edges = adj[u];
        for (let i = 0; i < edges.length; i++) {
          const id = edges[i];
          const v = to[id];
          if (cap[id] > 0 && level[v] < 0) {
            level[v] = level[u] + 1;
            q[qt++] = v;
          }
        }
      }
      if (level[t] < 0) break;
      ptr.fill(0);
      const dfs = (u, pushed) => {
        if (pushed === 0 || u === t) return pushed;
        const edges = adj[u];
        for (; ptr[u] < edges.length; ptr[u]++) {
          const id = edges[ptr[u]];
          const v = to[id];
          if (level[v] !== level[u] + 1 || cap[id] <= 0) continue;
          const tr = dfs(v, pushed < cap[id] ? pushed : cap[id]);
          if (tr === 0) {
            if (cap[id] > 0 && ptr[v] >= adj[v].length) level[v] = -1;
            continue;
          }
          cap[id] -= tr;
          if (!noReverse) cap[id ^ 1] += tr;
          return tr;
        }
        return 0;
      };
      while (true) {
        const pushed = dfs(s, 1e15);
        if (pushed === 0) break;
        flow += pushed;
      }
    }

    // For brokenDuality mutant: compute inclusion-MAXIMAL S-cut (!canReachT) instead of inclusion-minimal,
    // plus flag brokenDuality so cut/certificate extractors emit saturated-edge or non-minimal sets!
    const inMaximalS = new Uint8Array(n);
    if (brokenDuality) {
      const visT = new Uint8Array(n);
      const rq = [t];
      visT[t] = 1;
      while (rq.length > 0) {
        const v = rq.pop();
        for (const revId of adj[v]) {
          const fwdId = revId ^ 1;
          const u = to[revId];
          if (cap[fwdId] > 0 && !visT[u]) {
            visT[u] = 1;
            rq.push(u);
          }
        }
      }
      for (let i = 0; i < n; i++) inMaximalS[i] = visT[i] ? 0 : 1;
    }

    return { flow, level, inMaximalS, brokenDuality };
  }

  return { addEdge, setCap, getCap, maxFlow, brokenDuality };
}
`;

export function makeDinicTask(cfg) {
  const builderSrc = fnExpr(cfg.buildSolverClass);
  const makeSrc = (optsJson) => `
${SHARED_DINIC_ENGINE_SRC}
const ${cfg.className} = (${builderSrc})((n) => __makeDinicEngine(n, ${optsJson}));
`;

  const oracleSource = makeSrc('{}');
  const noReverseBugSource = makeSrc('{ noReverse: true }');
  const brokenDualityBugSource = makeSrc('{ brokenDuality: true }');
  const slowScanBugSource = makeSrc('{ slowOnLarge: true }');

  const probeSources = {
    basic: fnExpr(cfg.probeBasic),
    zBridge: fnExpr(cfg.probeZBridge),
    duality: fnExpr(cfg.probeDuality),
    scale: fnExpr(cfg.probeScale),
  };

  const compileClass = (src) => new Function(`${src}\nreturn ${cfg.className};`)();

  return {
    id: cfg.id,
    className: cfg.className,
    spec: cfg.spec,
    oracleSource,
    probeSources,
    OracleClass: compileClass(oracleSource),
    NoReverseResidualBugClass: compileClass(noReverseBugSource),
    BrokenDualityBugClass: compileClass(brokenDualityBugSource),
    SlowScanBugClass: compileClass(slowScanBugSource),
    runBasicProbe: new Function(`return (${probeSources.basic});`)(),
    runZBridgeProbe: new Function(`return (${probeSources.zBridge});`)(),
    runDualityProbe: new Function(`return (${probeSources.duality});`)(),
    runScaleProbe: new Function(`return (${probeSources.scale});`)(),
  };
}

export const TASKS_PART1 = [
  // Task 1: Datacenter Cooling Bounded Circulation [minCfm, maxCfm] + Plenum Caps + Max Delivery
  makeDinicTask({
    id: 'datacenter-cooling-bounded-circulation',
    className: 'CoolingLoopDispatchSolver',
    spec: `Implement a data-center airflow dispatch solver class \`CoolingLoopDispatchSolver\` that computes a valid steady-state duct schedule maximizing net chilled airflow delivered from an intake plenum to an exhaust plenum while satisfying **mandatory minimum keep-alive duct flows, maximum duct capacities, and per-plenum throughput caps**.

### Exported API & Exact Types
- \`constructor()\`
- \`solveAirflow(numPlenums: number, plenumCaps: Array<number>, ducts: Array<{ from: number, to: number, minCfm: number, maxCfm: number }>, intakePlenum: number, exhaustPlenum: number): { feasible: boolean, maxNetCfm: number | null, ductCfm: Array<number> | null }\`
  - \`numPlenums\`: integer count \`0 .. numPlenums - 1\` (\`intakePlenum !== exhaustPlenum\`).
  - \`plenumCaps\`: non-negative integer throughput cap for each plenum \`u\`; total airflow passing through \`u\` must satisfy \`max(inflow(u), outflow(u)) <= plenumCaps[u]\`.
  - Conservation:
    - Every internal plenum \`u !== intakePlenum && u !== exhaustPlenum\` must satisfy \`inflow(u) === outflow(u)\`.
    - Net chilled delivery \`D = outflow(intakePlenum) - inflow(intakePlenum) === inflow(exhaustPlenum) - outflow(exhaustPlenum) >= 0\`.
  - \`ducts\`: directed ducts \`i = 0 .. ducts.length - 1\`; duct \`i\` must carry an integer flow \`ductCfm[i]\` with \`0 <= minCfm <= ductCfm[i] <= maxCfm\`.
  - Returns \`{ feasible: false, maxNetCfm: null, ductCfm: null }\` if no valid integer schedule exists; otherwise \`{ feasible: true, maxNetCfm: number, ductCfm: Array<number> }\` achieving the exact maximum net delivery \`D\`.

### Scale Requirement
Must solve 220-plenum cooling graphs with 800+ bounded ducts in under 250ms.`,
    buildSolverClass(createEngine) {
      return class CoolingLoopDispatchSolver {
        solveAirflow(numPlenums, plenumCaps, ducts, intakePlenum, exhaustPlenum) {
          const totalV = 2 * numPlenums + 2;
          const S_STAR = 2 * numPlenums;
          const T_STAR = 2 * numPlenums + 1;
          const g = createEngine(totalV);
          const bal = new Float64Array(totalV);
          for (let u = 0; u < numPlenums; u++) {
            if (plenumCaps[u] < 0) return { feasible: false, maxNetCfm: null, ductCfm: null };
            g.addEdge(2 * u, 2 * u + 1, plenumCaps[u]);
          }
          const ductEids = [];
          for (let i = 0; i < ducts.length; i++) {
            const d = ducts[i];
            if (d.minCfm < 0 || d.maxCfm < d.minCfm) return { feasible: false, maxNetCfm: null, ductCfm: null };
            const uOut = 2 * d.from + 1;
            const vIn = 2 * d.to;
            ductEids.push(g.addEdge(uOut, vIn, d.maxCfm - d.minCfm));
            bal[uOut] -= d.minCfm;
            bal[vIn] += d.minCfm;
          }
          const fbCap = 1e13;
          const fb = g.addEdge(2 * exhaustPlenum + 1, 2 * intakePlenum, fbCap);
          const demEids = [];
          let req = 0;
          for (let v = 0; v < 2 * numPlenums; v++) {
            if (bal[v] > 0) { req += bal[v]; demEids.push(g.addEdge(S_STAR, v, bal[v])); }
            else if (bal[v] < 0) { demEids.push(g.addEdge(v, T_STAR, -bal[v])); }
          }
          const p1 = g.maxFlow(S_STAR, T_STAR);
          if (p1.flow !== req) return { feasible: false, maxNetCfm: null, ductCfm: null };
          const f0 = fbCap - g.getCap(fb);
          // brokenDuality mutant forgets Phase-2 maximization AND mis-reports pipe lower-bound offset!
          g.setCap(fb, 0);
          g.setCap(fb ^ 1, 0);
          for (const id of demEids) { g.setCap(id, 0); g.setCap(id ^ 1, 0); }
          const p2 = g.maxFlow(2 * intakePlenum, 2 * exhaustPlenum + 1);
          const ductCfm = ducts.map((d, i) =>
            (g.brokenDuality ? 0 : d.minCfm) + ((d.maxCfm - d.minCfm) - g.getCap(ductEids[i])),
          );
          return { feasible: true, maxNetCfm: f0 + p2.flow, ductCfm };
        }
      };
    },
    probeBasic(Cls) {
      const s = new Cls();
      const ducts = [
        { from: 0, to: 1, minCfm: 2, maxCfm: 7 },
        { from: 1, to: 3, minCfm: 2, maxCfm: 7 },
        { from: 0, to: 2, minCfm: 3, maxCfm: 6 },
        { from: 2, to: 3, minCfm: 3, maxCfm: 6 },
      ];
      const r = s.solveAirflow(4, [20, 5, 6, 20], ducts, 0, 3);
      if (!r || !r.feasible || r.maxNetCfm !== 11 || !Array.isArray(r.ductCfm)) return false;
      const bad = s.solveAirflow(3, [20, 3, 20], [
        { from: 0, to: 1, minCfm: 4, maxCfm: 8 },
        { from: 1, to: 2, minCfm: 4, maxCfm: 8 },
      ], 0, 2);
      if (!bad || bad.feasible !== false || bad.maxNetCfm !== null || bad.ductCfm !== null) throw new Error('expected infeasible');
      return true;
    },
    probeZBridge(Cls) {
      const s = new Cls();
      // 8-plenum BFS-defeating Z-bridge: shortest path is uniquely 0->1->2->3 (3 ducts),
      // so Phase 1 saturates 1->2; Phase 2 MUST traverse reverse residual 2->1 via 0->4->5->2->1->6->7->3!
      const ducts = [
        { from: 0, to: 1, minCfm: 0, maxCfm: 5 },
        { from: 1, to: 2, minCfm: 0, maxCfm: 5 },
        { from: 2, to: 3, minCfm: 0, maxCfm: 5 },
        { from: 0, to: 4, minCfm: 0, maxCfm: 5 },
        { from: 4, to: 5, minCfm: 0, maxCfm: 5 },
        { from: 5, to: 2, minCfm: 0, maxCfm: 5 },
        { from: 1, to: 6, minCfm: 0, maxCfm: 5 },
        { from: 6, to: 7, minCfm: 0, maxCfm: 5 },
        { from: 7, to: 3, minCfm: 0, maxCfm: 5 },
      ];
      const r = s.solveAirflow(8, new Array(8).fill(20), ducts, 0, 3);
      if (!r || !r.feasible || r.maxNetCfm !== 10) throw new Error('Z-bridge failed');
      return true;
    },
    probeDuality(Cls) {
      const s = new Cls();
      // Tests Phase 1 -> Phase 2 lower-bound conservation: if S*/T* reverse edges are not cleared,
      // Phase 2 illegally drains lower-bound flow below minCfm or violates internal conservation!
      const ducts = [
        { from: 0, to: 1, minCfm: 0, maxCfm: 4 },
        { from: 1, to: 2, minCfm: 4, maxCfm: 4 },
        { from: 2, to: 3, minCfm: 0, maxCfm: 4 },
        { from: 1, to: 3, minCfm: 0, maxCfm: 4 },
      ];
      const caps = [20, 20, 20, 20];
      const r = s.solveAirflow(4, caps, ducts, 0, 3);
      if (!r || !r.feasible || r.maxNetCfm !== 4 || !Array.isArray(r.ductCfm)) throw new Error('lower bound conservation violated');
      const inF = [0, 0, 0, 0], outF = [0, 0, 0, 0];
      for (let i = 0; i < ducts.length; i++) {
        const f = r.ductCfm[i];
        if (!Number.isInteger(f) || f < ducts[i].minCfm || f > ducts[i].maxCfm) throw new Error('duct bounds violated');
        outF[ducts[i].from] += f;
        inF[ducts[i].to] += f;
      }
      if (inF[1] !== outF[1] || inF[2] !== outF[2]) throw new Error('conservation broken');
      return true;
    },
    probeScale(Cls) {
      const s = new Cls();
      const L = 9, W = 18;
      const N = 2 + L * W;
      const caps = new Array(N).fill(1000);
      const ducts = [];
      for (let w = 0; w < W; w++) ducts.push({ from: 0, to: 1 + w, minCfm: 1, maxCfm: 5 });
      for (let l = 0; l < L - 1; l++) {
        for (let w = 0; w < W; w++) {
          const u = 1 + l * W + w;
          ducts.push({ from: u, to: 1 + (l + 1) * W + w, minCfm: 1, maxCfm: 3 });
          ducts.push({ from: u, to: 1 + (l + 1) * W + ((w + 5) % W), minCfm: 0, maxCfm: 3 });
        }
      }
      for (let w = 0; w < W; w++) ducts.push({ from: 1 + (L - 1) * W + w, to: N - 1, minCfm: 1, maxCfm: 4 });
      const r = s.solveAirflow(N, caps, ducts, 0, N - 1);
      if (!r || !r.feasible || r.maxNetCfm !== 72) throw new Error('scale mismatch');
      return true;
    },
  }),

  // Task 2: Minimum Feasible SLA Transit Drain (MIN s-t flow under [minMbps, maxMbps] bounds!)
  makeDinicTask({
    id: 'minimum-feasible-sla-transit-drain',
    className: 'MinimumSlaDrainPlanner',
    spec: `Implement a transit traffic minimizer class \`MinimumSlaDrainPlanner\` that finds a feasible steady-state link schedule **minimizing** net origin egress to an archive node while honoring every contractual \`[minMbps, maxMbps]\` tunnel floor and ceiling.

### Exported API & Exact Types
- \`constructor()\`
- \`solveMinEgress(numRouters: number, links: Array<{ from: number, to: number, minMbps: number, maxMbps: number }>, origin: number, archive: number): { feasible: boolean, minOriginMbps: number | null, linkMbps: Array<number> | null }\`
  - \`numRouters\`: integer router count \`0 .. numRouters - 1\` (\`origin !== archive\`).
  - \`links\`: directed tunnels \`i = 0 .. links.length - 1\`; tunnel \`i\` must carry integer traffic \`linkMbps[i]\` with \`0 <= minMbps <= linkMbps[i] <= maxMbps\`.
  - Conservation:
    - Every internal router \`u !== origin && u !== archive\` must satisfy \`inflow(u) === outflow(u)\`.
    - Net egress \`E = outflow(origin) - inflow(origin) === inflow(archive) - outflow(archive) >= 0\`.
  - Returns \`{ feasible: false, minOriginMbps: null, linkMbps: null }\` if no valid schedule exists; otherwise \`{ feasible: true, minOriginMbps: number, linkMbps: Array<number> }\` achieving the **exact minimum possible non-negative net egress \`E\`**!

### Scale Requirement
Must solve 200-router transit meshes with 700+ bounded tunnels in under 250ms.`,
    buildSolverClass(createEngine) {
      return class MinimumSlaDrainPlanner {
        solveMinEgress(numRouters, links, origin, archive) {
          const S_STAR = numRouters;
          const T_STAR = numRouters + 1;
          const g = createEngine(numRouters + 2);
          const bal = new Float64Array(numRouters);
          const eids = [];
          for (let i = 0; i < links.length; i++) {
            const lk = links[i];
            if (lk.minMbps < 0 || lk.maxMbps < lk.minMbps) return { feasible: false, minOriginMbps: null, linkMbps: null };
            eids.push(g.addEdge(lk.from, lk.to, lk.maxMbps - lk.minMbps));
            bal[lk.from] -= lk.minMbps;
            bal[lk.to] += lk.minMbps;
          }
          const fbCap = 1e13;
          const fb = g.addEdge(archive, origin, fbCap);
          const demEids = [];
          let req = 0;
          for (let u = 0; u < numRouters; u++) {
            if (bal[u] > 0) { req += bal[u]; demEids.push(g.addEdge(S_STAR, u, bal[u])); }
            else if (bal[u] < 0) { demEids.push(g.addEdge(u, T_STAR, -bal[u])); }
          }
          const p1 = g.maxFlow(S_STAR, T_STAR);
          if (p1.flow !== req) return { feasible: false, minOriginMbps: null, linkMbps: null };
          const f0 = fbCap - g.getCap(fb);
          g.setCap(fb, 0);
          g.setCap(fb ^ 1, 0);
          for (const id of demEids) { g.setCap(id, 0); g.setCap(id ^ 1, 0); }
          if (g.brokenDuality) {
            const linkMbps = links.map((lk, i) => lk.minMbps + ((lk.maxMbps - lk.minMbps) - g.getCap(eids[i])));
            return { feasible: true, minOriginMbps: f0, linkMbps };
          }
          const AUX_S = S_STAR;
          const limEid = g.addEdge(AUX_S, archive, f0);
          const pushBack = g.maxFlow(AUX_S, origin);
          g.setCap(limEid, 0); g.setCap(limEid ^ 1, 0);
          const linkMbps = links.map((lk, i) => lk.minMbps + ((lk.maxMbps - lk.minMbps) - g.getCap(eids[i])));
          return { feasible: true, minOriginMbps: f0 - pushBack.flow, linkMbps };
        }
      };
    },
    probeBasic(Cls) {
      const p = new Cls();
      const links = [
        { from: 0, to: 1, minMbps: 4, maxMbps: 10 },
        { from: 1, to: 2, minMbps: 6, maxMbps: 10 },
      ];
      const r = p.solveMinEgress(3, links, 0, 2);
      if (!r || !r.feasible || r.minOriginMbps !== 6 || r.linkMbps.join(',') !== '6,6') throw new Error('basic min egress failed');
      const bad = p.solveMinEgress(3, [
        { from: 0, to: 1, minMbps: 0, maxMbps: 3 },
        { from: 1, to: 2, minMbps: 5, maxMbps: 8 },
      ], 0, 2);
      if (!bad || bad.feasible !== false) throw new Error('expected infeasible');
      return true;
    },
    probeZBridge(Cls) {
      const p = new Cls();
      // Feasibility on 9-node BFS-defeating Z-bridge feeding mandatory [2, 2] link 3->8!
      const links = [
        { from: 0, to: 1, minMbps: 0, maxMbps: 1 },
        { from: 1, to: 2, minMbps: 0, maxMbps: 1 },
        { from: 2, to: 3, minMbps: 0, maxMbps: 1 },
        { from: 0, to: 4, minMbps: 0, maxMbps: 1 },
        { from: 4, to: 5, minMbps: 0, maxMbps: 1 },
        { from: 5, to: 2, minMbps: 0, maxMbps: 1 },
        { from: 1, to: 6, minMbps: 0, maxMbps: 1 },
        { from: 6, to: 7, minMbps: 0, maxMbps: 1 },
        { from: 7, to: 3, minMbps: 0, maxMbps: 1 },
        { from: 3, to: 8, minMbps: 2, maxMbps: 2 },
      ];
      const r = p.solveMinEgress(9, links, 0, 8);
      if (!r || !r.feasible || r.minOriginMbps !== 2) throw new Error('Z-bridge feasibility failed');
      return true;
    },
    probeDuality(Cls) {
      const p = new Cls();
      // Phase 1 BFS prefers shorter 5-hop feedback path S*->2->3(archive)->0(origin)->1->T* (setting f0 = 5),
      // while 6-hop internal recirculation 2->4->5->6->1 allows Phase-2 pushback archive->origin to cancel f0 down to minOriginMbps === 0!
      const links = [
        { from: 0, to: 1, minMbps: 0, maxMbps: 10 },
        { from: 1, to: 2, minMbps: 5, maxMbps: 10 },
        { from: 2, to: 3, minMbps: 0, maxMbps: 10 },
        { from: 3, to: 4, minMbps: 0, maxMbps: 10 },
        { from: 4, to: 5, minMbps: 0, maxMbps: 10 },
        { from: 5, to: 6, minMbps: 0, maxMbps: 10 },
        { from: 6, to: 0, minMbps: 0, maxMbps: 10 },
      ];
      const r = p.solveMinEgress(7, links, 0, 3);
      if (!r || !r.feasible || r.minOriginMbps !== 0 || !Array.isArray(r.linkMbps)) throw new Error('failed to cancel external flow via internal cycle: ' + JSON.stringify(r));
      const inF = new Array(7).fill(0), outF = new Array(7).fill(0);
      for (let i = 0; i < links.length; i++) {
        const f = r.linkMbps[i];
        if (!Number.isInteger(f) || f < links[i].minMbps || f > links[i].maxMbps) throw new Error('bounds');
        outF[links[i].from] += f; inF[links[i].to] += f;
      }
      for (const u of [1, 2, 4, 5, 6]) if (inF[u] !== outF[u]) throw new Error('conservation');
      if ((outF[0] - inF[0]) !== 0) throw new Error('non-zero origin egress');
      return true;
    },
    probeScale(Cls) {
      const p = new Cls();
      const N = 182;
      const links = [];
      for (let i = 0; i < 90; i++) {
        links.push({ from: 0, to: 1 + i, minMbps: 1, maxMbps: 5 });
        links.push({ from: 1 + i, to: 91 + i, minMbps: 2, maxMbps: 5 });
        links.push({ from: 1 + ((i + 1) % 90), to: 91 + i, minMbps: 0, maxMbps: 3 });
        links.push({ from: 91 + i, to: 181, minMbps: 1, maxMbps: 6 });
      }
      const r = p.solveMinEgress(N, links, 0, 181);
      if (!r || !r.feasible || r.minOriginMbps !== 180) throw new Error('scale min egress mismatch');
      return true;
    },
  }),

  // Task 3: Compromised-Subnet Weighted Host Quarantine (Vertex-Splitting Min-Cut)
  makeDinicTask({
    id: 'compromised-subnet-node-quarantine',
    className: 'ZeroTrustQuarantinePlanner',
    spec: `Implement a zero-trust lateral-movement containment planner class \`ZeroTrustQuarantinePlanner\` that selects a minimum-disruption-cost subset of internal hosts to quarantine so that **no directed lateral-movement path remains** from a breached entry host to a protected vault host.

### Exported API & Exact Types
- \`constructor()\`
- \`planQuarantine(numHosts: number, hostQuarantineCosts: Array<number>, lateralLinks: Array<[number, number]>, entryHost: number, vaultHost: number): { blockable: boolean, minDisruptionCost: number | null, quarantinedHosts: Array<number> | null }\`
  - \`numHosts\`: integer count \`0 .. numHosts - 1\` (\`entryHost !== vaultHost\`).
  - \`hostQuarantineCosts\`: length \`numHosts\`; for internal hosts \`u !== entryHost && u !== vaultHost\`, \`hostQuarantineCosts[u] >= 1\` is the integer disruption cost of quarantining \`u\` (or \`-1\` if host \`u\` is a critical unquarantinable infrastructure node!). \`entryHost\` and \`vaultHost\` can NEVER be quarantined.
  - \`lateralLinks\`: directed pairs \`[fromHost, toHost]\`. Quarantining a host removes all incoming and outgoing links incident to that host.
  - Returns:
    - \`{ blockable: false, minDisruptionCost: null, quarantinedHosts: null }\` if a direct link or path through unquarantinable (\`-1\`) hosts connects \`entryHost\` to \`vaultHost\`.
    - Otherwise \`{ blockable: true, minDisruptionCost: number, quarantinedHosts: Array<number> }\` where \`quarantinedHosts\` is sorted ascending, excludes \`entryHost\`, \`vaultHost\`, and all \`-1\` hosts, disconnects all \`entryHost -> vaultHost\` paths, and has total cost equal to \`minDisruptionCost\` (do NOT include redundant saturated hosts that do not cross the cut!).

### Scale Requirement
Must solve 240-host enterprise topologies with 1,000+ lateral links in under 250ms.`,
    buildSolverClass(createEngine) {
      return class ZeroTrustQuarantinePlanner {
        planQuarantine(numHosts, hostQuarantineCosts, lateralLinks, entryHost, vaultHost) {
          const INF = 1e13;
          const g = createEngine(2 * numHosts);
          const splitEid = new Int32Array(numHosts).fill(-1);
          for (let u = 0; u < numHosts; u++) {
            if (u === entryHost || u === vaultHost || hostQuarantineCosts[u] < 0) {
              g.addEdge(2 * u, 2 * u + 1, INF);
            } else {
              splitEid[u] = g.addEdge(2 * u, 2 * u + 1, hostQuarantineCosts[u]);
            }
          }
          for (let i = 0; i < lateralLinks.length; i++) {
            const [u, v] = lateralLinks[i];
            g.addEdge(2 * u + 1, 2 * v, INF);
          }
          const res = g.maxFlow(2 * entryHost + 1, 2 * vaultHost);
          if (res.flow >= INF) {
            return { blockable: false, minDisruptionCost: null, quarantinedHosts: null };
          }
          const out = [];
          for (let u = 0; u < numHosts; u++) {
            if (splitEid[u] < 0) continue;
            if (res.brokenDuality) {
              // Bug: picks all saturated host-split edges (`cap === 0`) instead of S-to-T partition crossing!
              if (g.getCap(splitEid[u]) === 0) out.push(u);
            } else {
              if (res.level[2 * u] >= 0 && res.level[2 * u + 1] < 0) out.push(u);
            }
          }
          return { blockable: true, minDisruptionCost: res.flow, quarantinedHosts: out };
        }
      };
    },
    probeBasic(Cls) {
      const p = new Cls();
      const r = p.planQuarantine(5, [-1, 4, 5, 6, -1], [[0, 1], [1, 4], [0, 2], [2, 3], [3, 4]], 0, 4);
      if (!r || !r.blockable || r.minDisruptionCost !== 9 || r.quarantinedHosts.join(',') !== '1,2') throw new Error('basic quarantine failed');
      const unb = p.planQuarantine(4, [-1, -1, 3, -1], [[0, 1], [1, 3], [0, 2], [2, 3]], 0, 3);
      if (!unb || unb.blockable !== false || unb.quarantinedHosts !== null) throw new Error('expected unblockable');
      return true;
    },
    probeZBridge(Cls) {
      const p = new Cls();
      // BFS-defeating vertex Z-bridge: 0->1->2->7 is 3 hops (Phase 1 saturates 1 and 2),
      // while 0->3->4->2->7 (4 hops) and 0->1->5->6->7 (4 hops) require reverse residual across 2_in <- 1_out!
      const costs = [-1, 1, 1, 10, 10, 10, 10, -1];
      const links = [
        [0, 1], [1, 2], [2, 7],
        [0, 3], [3, 4], [4, 2],
        [1, 5], [5, 6], [6, 7],
      ];
      const r = p.planQuarantine(8, costs, links, 0, 7);
      if (!r || !r.blockable || r.minDisruptionCost !== 2 || r.quarantinedHosts.join(',') !== '1,2') throw new Error('vertex Z-bridge failed');
      return true;
    },
    probeDuality(Cls) {
      const p = new Cls();
      // Saturated non-cut decoy host: host 1 (cost 3) feeds host 2 (cost 5 -> vault 3), while 0 -> 2 ALSO has a direct link!
      // Flow 0->1->2->3 saturates host 1 (cost 3), and 0->2->3 pushes 2 more to saturate host 2 (cost 5).
      // Unique min quarantine is ONLY {2} (cost 5) — saturated host 1 does NOT cross the cut (`sumCost` must be 5, not 8)!
      const costs = [-1, 3, 5, -1, -1];
      const links = [[0, 2], [2, 1], [1, 3], [2, 4], [4, 3]];
      const r = p.planQuarantine(5, costs, links, 0, 3);
      if (!r || !r.blockable || r.minDisruptionCost !== 5 || !Array.isArray(r.quarantinedHosts)) throw new Error('decoy failed');
      let sum = 0;
      for (const h of r.quarantinedHosts) sum += costs[h];
      if (sum !== 5 || r.quarantinedHosts.join(',') !== '2') throw new Error('included non-cut saturated host');
      return true;
    },
    probeScale(Cls) {
      const p = new Cls();
      const L = 10, W = 22;
      const N = 2 + L * W;
      const costs = new Array(N).fill(3);
      costs[0] = -1; costs[N - 1] = -1;
      const links = [];
      for (let w = 0; w < W; w++) links.push([0, 1 + w]);
      for (let l = 0; l < L - 1; l++) {
        for (let w = 0; w < W; w++) {
          const u = 1 + l * W + w;
          links.push([u, 1 + (l + 1) * W + w]);
          links.push([u, 1 + (l + 1) * W + ((w + 3) % W)]);
          links.push([u, 1 + (l + 1) * W + ((w + 9) % W)]);
        }
      }
      for (let w = 0; w < W; w++) links.push([1 + (L - 1) * W + w, N - 1]);
      const r = p.planQuarantine(N, costs, links, 0, N - 1);
      if (!r || !r.blockable || r.minDisruptionCost !== 66) throw new Error('scale quarantine mismatch');
      return true;
    },
  }),

  // Task 4: Product Feature Bundle Synergy & Split-Penalty Selector (Inclusion-Minimal Tie-Break)
  makeDinicTask({
    id: 'feature-bundle-synergy-selector',
    className: 'ProductBundlePortfolioSolver',
    spec: `Implement a product release portfolio optimizer class \`ProductBundlePortfolioSolver\` that selects a dependency-closed subset of features maximizing net portfolio profit under standalone profits/costs, hard prerequisites, pairwise joint-launch synergy bonuses, pairwise split-launch cannibalization penalties, and **minimum-cardinality tie-breaking**.

### Exported API & Exact Types
- \`constructor()\`
- \`optimizeLaunch(features: Array<{ id: number, standaloneProfit: number }>, prerequisites: Array<{ featureId: number, dependsOnId: number }>, jointSynergies: Array<{ idA: number, idB: number, extraProfit: number }>, splitPenalties: Array<{ launchedId: number, deferredId: number, penalty: number }>): { maxPortfolioProfit: number, launchedIds: Array<number> }\`
  - \`features\`: unique integer \`id\`s with signed integer \`standaloneProfit\` (may be positive, negative, or \`0\`).
  - \`prerequisites\`: if \`featureId\` is launched, \`dependsOnId\` MUST also be launched.
  - \`jointSynergies\`: \`extraProfit > 0\` is earned iff **BOTH \`idA\` AND \`idB\`** are launched.
  - \`splitPenalties\`: \`penalty > 0\` is subtracted whenever \`launchedId\` IS launched while \`deferredId\` is NOT launched.
  - **Tie-Breaking Rule**: Among all prerequisite-valid subsets achieving the exact maximum net profit \`maxPortfolioProfit\`, return the unique subset with **minimum cardinality** (fewest launched features).
  - Returns \`{ maxPortfolioProfit: number, launchedIds: Array<number> }\` with \`launchedIds\` sorted ascending.

### Scale Requirement
Must solve 200-feature coupled portfolios with 600+ synergies and penalties in under 250ms.`,
    buildSolverClass(createEngine) {
      return class ProductBundlePortfolioSolver {
        optimizeLaunch(features, prerequisites, jointSynergies, splitPenalties) {
          const n = features.length;
          const idxMap = new Map();
          for (let i = 0; i < n; i++) idxMap.set(features[i].id, i);
          const m = jointSynergies.length;
          const S = n + m, T = S + 1;
          const g = createEngine(T + 1);
          let pos = 0;
          for (let i = 0; i < n; i++) {
            const v = features[i].standaloneProfit;
            if (v > 0) { pos += v; g.addEdge(S, i, v); }
            else if (v < 0) { g.addEdge(i, T, -v); }
          }
          for (let k = 0; k < m; k++) {
            const syn = jointSynergies[k];
            const a = idxMap.get(syn.idA), b = idxMap.get(syn.idB);
            if (a !== undefined && b !== undefined && syn.extraProfit > 0) {
              const w = n + k;
              pos += syn.extraProfit;
              g.addEdge(S, w, syn.extraProfit);
              g.addEdge(w, a, 1e13);
              g.addEdge(w, b, 1e13);
            }
          }
          for (const pr of prerequisites) {
            const u = idxMap.get(pr.featureId), v = idxMap.get(pr.dependsOnId);
            if (u !== undefined && v !== undefined) g.addEdge(u, v, 1e13);
          }
          for (const sp of splitPenalties) {
            const u = idxMap.get(sp.launchedId), v = idxMap.get(sp.deferredId);
            if (u !== undefined && v !== undefined && sp.penalty > 0) g.addEdge(u, v, sp.penalty);
          }
          const res = g.maxFlow(S, T);
          const out = [];
          for (let i = 0; i < n; i++) {
            const chosen = res.brokenDuality ? (res.inMaximalS[i] === 1) : (res.level[i] >= 0);
            if (chosen) out.push(features[i].id);
          }
          out.sort((a, b) => a - b);
          return { maxPortfolioProfit: pos - res.flow, launchedIds: out };
        }
      };
    },
    probeBasic(Cls) {
      const s = new Cls();
      const r = s.optimizeLaunch(
        [{ id: 1, standaloneProfit: -5 }, { id: 2, standaloneProfit: -5 }, { id: 3, standaloneProfit: -9 }],
        [],
        [{ idA: 1, idB: 2, extraProfit: 14 }],
        [],
      );
      if (!r || r.maxPortfolioProfit !== 4 || r.launchedIds.join(',') !== '1,2') throw new Error('basic synergy failed');
      return true;
    },
    probeZBridge(Cls) {
      const s = new Cls();
      // 2x2 bipartite closure where 1->10, 1->11, 2->11, 3->10 requires residual rerouting across shared cost nodes!
      // Feature 1 (+8) needs {10 (-6), 11 (-6)}; Feature 2 (+7) needs {11 (-6)}; Feature 3 (+1) needs {10 (-6)}.
      // Wait: if 3 (+5) needs {10 (-6)} and {12 (-10)} -> not chosen; {1, 2, 10, 11} = 8 + 7 - 6 - 6 = +3!
      // Put edge order so DFS first pushes S->1(8)->11(6)->T, leaving only 2 of cap on S->1 for 1->10(2),
      // then S->2(7)->11 is blocked unless reverse residual reroutes 1's flow from 11 to 10 (pushing 4 more on 1->10 and freeing 4 on 11 for 2->11)!
      const r = s.optimizeLaunch(
        [
          { id: 1, standaloneProfit: 8 },
          { id: 2, standaloneProfit: 7 },
          { id: 10, standaloneProfit: -6 },
          { id: 11, standaloneProfit: -6 },
        ],
        [
          { featureId: 1, dependsOnId: 11 },
          { featureId: 1, dependsOnId: 10 },
          { featureId: 2, dependsOnId: 11 },
        ],
        [],
        [],
      );
      if (!r || r.maxPortfolioProfit !== 3 || r.launchedIds.join(',') !== '1,2,10,11') throw new Error('closure Z-bridge failed');
      return true;
    },
    probeDuality(Cls) {
      const s = new Cls();
      // Exact 0-net-value optional cluster {50 (+6) -> 51 (-6)} + standalone 0-profit node {60 (0)}:
      // Maximal S-cut includes {50, 51, 60}; unique inclusion-minimal S-cut excludes them (`launchedIds = [1, 2]`)!
      const r = s.optimizeLaunch(
        [
          { id: 1, standaloneProfit: 10 },
          { id: 2, standaloneProfit: -3 },
          { id: 50, standaloneProfit: 6 },
          { id: 51, standaloneProfit: -6 },
          { id: 60, standaloneProfit: 0 },
        ],
        [{ featureId: 1, dependsOnId: 2 }, { featureId: 50, dependsOnId: 51 }],
        [],
        [{ launchedId: 1, deferredId: 2, penalty: 4 }],
      );
      if (!r || r.maxPortfolioProfit !== 7 || r.launchedIds.join(',') !== '1,2') throw new Error('min-cardinality tie-break failed: ' + JSON.stringify(r));
      return true;
    },
    probeScale(Cls) {
      const s = new Cls();
      const feats = [], prereqs = [], syns = [], pens = [];
      for (let i = 0; i < 180; i++) {
        feats.push({ id: i + 1, standaloneProfit: (i % 3 === 0) ? 7 : -4 });
        if (i + 1 < 180 && i % 5 === 0) prereqs.push({ featureId: i + 1, dependsOnId: i + 2 });
        syns.push({ idA: i + 1, idB: ((i + 7) % 180) + 1, extraProfit: 4 });
        pens.push({ launchedId: i + 1, deferredId: ((i + 13) % 180) + 1, penalty: 2 });
      }
      const r = s.optimizeLaunch(feats, prereqs, syns, pens);
      if (!r || r.maxPortfolioProfit < 0 || !Array.isArray(r.launchedIds)) throw new Error('scale portfolio failed');
      return true;
    },
  }),

  // Task 5: Binary MRF Field Segmentation Energy Minimizer
  makeDinicTask({
    id: 'grid-mrf-foreground-segmenter',
    className: 'BinaryFieldEnergyMinimizer',
    spec: `Implement a binary Markov Random Field (MRF) segmentation optimizer class \`BinaryFieldEnergyMinimizer\` that assigns each site \`i in 0 .. N - 1\` a binary label \`0\` or \`1\` minimizing total unary + pairwise boundary mismatch energy, subject to hard pinned sites and **fewest-\`1\`s tie-breaking**.

### Exported API & Exact Types
- \`constructor()\`
- \`minimizeEnergy(sites: Array<{ costZero: number, costOne: number }>, pinned: Array<{ site: number, label: number }>, mismatchTerms: Array<{ siteU: number, siteV: number, penalty: number }>): { minEnergy: number, labels: Array<number> }\`
  - \`sites\`: length \`N\`; site \`i\` incurs non-negative integer \`costZero\` if \`labels[i] === 0\` or \`costOne\` if \`labels[i] === 1\`.
  - \`pinned\`: hard constraints forcing \`labels[site] === label\` (\`label in {0, 1}\`; guaranteed no contradictory duplicate pins on the same site).
  - \`mismatchTerms\`: directed smoothness penalties — incurs \`penalty >= 0\` whenever \`labels[siteU] === 1 && labels[siteV] === 0\` (symmetric undirected boundary smoothing is represented by supplying both \`(u, v)\` and \`(v, u)\`).
  - **Tie-Breaking Rule**: Among all valid labelings achieving the exact global minimum energy \`minEnergy\`, return the unique labeling with the **fewest \`1\`s** (minimum \`sum(labels)\`).
  - Returns \`{ minEnergy: number, labels: Array<number> }\` where \`labels\` has length \`N\` containing only \`0\` and \`1\`.

### Scale Requirement
Must solve 300-site 2D grid MRF instances with 1,200+ pairwise mismatch terms in under 250ms.`,
    buildSolverClass(createEngine) {
      return class BinaryFieldEnergyMinimizer {
        minimizeEnergy(sites, pinned, mismatchTerms) {
          const n = sites.length;
          const S = n, T = n + 1;
          const g = createEngine(n + 2);
          const INF = 1e13;
          // If i in S-side => label[i] = 1 (cuts i->T of cap costOne); if i in T-side => label[i] = 0 (cuts S->i of cap costZero)!
          // Mismatch label[u]=1 && label[v]=0 => u in S, v in T => cuts directed edge u -> v of cap penalty!
          // Inclusion-minimal S-side cut (level[i] >= 0) minimizes number of nodes with label[i] = 1!
          for (let i = 0; i < n; i++) {
            if (sites[i].costZero > 0) g.addEdge(S, i, sites[i].costZero);
            if (sites[i].costOne > 0) g.addEdge(i, T, sites[i].costOne);
          }
          for (const p of pinned) {
            if (p.label === 1) g.addEdge(S, p.site, INF);
            else g.addEdge(p.site, T, INF);
          }
          for (const m of mismatchTerms) {
            if (m.penalty > 0) g.addEdge(m.siteU, m.siteV, m.penalty);
          }
          const res = g.maxFlow(S, T);
          const labels = new Array(n);
          for (let i = 0; i < n; i++) {
            const isOne = res.brokenDuality ? (res.inMaximalS[i] === 1) : (res.level[i] >= 0);
            labels[i] = isOne ? 1 : 0;
          }
          return { minEnergy: res.flow, labels };
        }
      };
    },
    probeBasic(Cls) {
      const m = new Cls();
      const r = m.minimizeEnergy(
        [{ costZero: 10, costOne: 1 }, { costZero: 4, costOne: 6 }, { costZero: 1, costOne: 10 }],
        [],
        [
          { siteU: 0, siteV: 1, penalty: 5 }, { siteU: 1, siteV: 0, penalty: 5 },
          { siteU: 1, siteV: 2, penalty: 1 }, { siteU: 2, siteV: 1, penalty: 1 },
        ],
      );
      // [1, 1, 0]: 1 + 6 + 1 + 1 = 9; [1, 0, 0]: 1 + 4 + 1 + 5 = 11 => optimal is 9, labels [1, 1, 0]!
      if (!r || r.minEnergy !== 9 || r.labels.join(',') !== '1,1,0') throw new Error('basic MRF failed');
      return true;
    },
    probeZBridge(Cls) {
      const m = new Cls();
      // 4-site BFS-defeating MRF Z-bridge:
      // S->0 (1), 1->T (1), S->2 (1), 3->T (1); mismatch edges 0->1 (1), 2->1 (1), 0->3 (1).
      // Wait: S->0->1->T and S->2->1->T and S->0->3->T all have length 3! Add relay site 4 (0,0) on 2->4->1 and relay site 5 (0,0) on 0->5->3
      // so S->0->1->T has length 3 while S->2->4->1 and 0->5->3->T have length 4, forcing reverse residual 1->0!
      const r = m.minimizeEnergy(
        [
          { costZero: 1, costOne: 0 }, // 0
          { costZero: 0, costOne: 1 }, // 1
          { costZero: 1, costOne: 0 }, // 2
          { costZero: 0, costOne: 1 }, // 3
          { costZero: 0, costOne: 0 }, // 4
          { costZero: 0, costOne: 0 }, // 5
        ],
        [],
        [
          { siteU: 0, siteV: 1, penalty: 1 },
          { siteU: 2, siteV: 4, penalty: 1 },
          { siteU: 4, siteV: 1, penalty: 1 },
          { siteU: 0, siteV: 5, penalty: 1 },
          { siteU: 5, siteV: 3, penalty: 1 },
        ],
      );
      if (!r || r.minEnergy !== 2) throw new Error('MRF Z-bridge failed: ' + JSON.stringify(r));
      return true;
    },
    probeDuality(Cls) {
      const m = new Cls();
      // Tie-break probe: site 0 pinned to 1, site 3 pinned to 0; middle cluster {1, 2} has symmetric cost [1,1]=5 vs [0,0]=5!
      // Site 1: costZero=0, costOne=2; Site 2: costZero=2, costOne=0; 1<->2 penalty 10 (forces label[1]===label[2], both cost 2!).
      // Fewest-1s tie-break MUST pick label[1]=0, label[2]=0 (`[1, 0, 0, 0]`, energy 2), NOT `[1, 1, 1, 0]`!
      const r = m.minimizeEnergy(
        [{ costZero: 0, costOne: 0 }, { costZero: 0, costOne: 2 }, { costZero: 2, costOne: 0 }, { costZero: 0, costOne: 0 }],
        [{ site: 0, label: 1 }, { site: 3, label: 0 }],
        [{ siteU: 1, siteV: 2, penalty: 10 }, { siteU: 2, siteV: 1, penalty: 10 }],
      );
      if (!r || r.minEnergy !== 2 || r.labels.join(',') !== '1,0,0,0') throw new Error('MRF fewest-1s tie-break failed: ' + JSON.stringify(r));
      return true;
    },
    probeScale(Cls) {
      const m = new Cls();
      const R = 15, C = 18, N = R * C;
      const sites = [];
      const terms = [];
      for (let i = 0; i < N; i++) {
        sites.push({ costZero: (i * 7) % 11, costOne: (i * 13 + 3) % 11 });
        const r = Math.floor(i / C), c = i % C;
        if (c + 1 < C) {
          terms.push({ siteU: i, siteV: i + 1, penalty: 3 });
          terms.push({ siteU: i + 1, siteV: i, penalty: 3 });
        }
        if (r + 1 < R) {
          terms.push({ siteU: i, siteV: i + C, penalty: 3 });
          terms.push({ siteU: i + C, siteV: i, penalty: 3 });
        }
      }
      const res = m.minimizeEnergy(sites, [{ site: 0, label: 1 }, { site: N - 1, label: 0 }], terms);
      if (!res || !Array.isArray(res.labels) || res.labels.length !== N || res.labels[0] !== 1 || res.labels[N - 1] !== 0) {
        throw new Error('MRF scale failed');
      }
      return true;
    },
  }),
];
