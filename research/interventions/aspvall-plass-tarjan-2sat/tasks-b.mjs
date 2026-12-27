const SOLVER_CORE = `
  function makeTwoSat(baseVars) {
    let totalVars = baseVars;
    const uArr = [];
    const vArr = [];
    function addOr(a, b) {
      uArr.push(a ^ 1, b ^ 1);
      vArr.push(b, a);
    }
    function addImplies(a, b) {
      addOr(a ^ 1, b);
    }
    function addForce(a) {
      uArr.push(a ^ 1);
      vArr.push(a);
    }
    function addAtMostOne(lits) {
      const k = lits.length;
      if (k <= 1) return;
      if (k === 2) {
        addOr(lits[0] ^ 1, lits[1] ^ 1);
        return;
      }
      let prevP = -1;
      for (let j = 0; j < k; j++) {
        const lj = lits[j];
        if (j > 0) addOr(lj ^ 1, prevP ^ 1);
        if (j < k - 1) {
          const pj = 2 * (totalVars++);
          addOr(lj ^ 1, pj);
          if (prevP !== -1) addOr(prevP ^ 1, pj);
          prevP = pj;
        }
      }
    }
    function solve() {
      const V = 2 * totalVars;
      const E = uArr.length;
      const head = new Int32Array(V).fill(-1);
      const to = new Int32Array(E);
      const nxt = new Int32Array(E);
      for (let e = 0; e < E; e++) {
        const u = uArr[e];
        to[e] = vArr[e];
        nxt[e] = head[u];
        head[u] = e;
      }
      const dfn = new Int32Array(V);
      const low = new Int32Array(V);
      const comp = new Int32Array(V).fill(-1);
      const inSt = new Uint8Array(V);
      const st = new Int32Array(V);
      const cNode = new Int32Array(V);
      const cEdge = new Int32Array(V);
      let timer = 0, stTop = 0, sccCnt = 0;
      for (let s = 0; s < V; s++) {
        if (dfn[s] !== 0) continue;
        let sp = 0;
        cNode[0] = s;
        cEdge[0] = head[s];
        dfn[s] = low[s] = ++timer;
        st[stTop++] = s;
        inSt[s] = 1;
        while (sp >= 0) {
          const u = cNode[sp];
          const e = cEdge[sp];
          if (e !== -1) {
            cEdge[sp] = nxt[e];
            const w = to[e];
            if (dfn[w] === 0) {
              sp++;
              cNode[sp] = w;
              cEdge[sp] = head[w];
              dfn[w] = low[w] = ++timer;
              st[stTop++] = w;
              inSt[w] = 1;
            } else if (inSt[w] && dfn[w] < low[u]) {
              low[u] = dfn[w];
            }
          } else {
            if (low[u] === dfn[u]) {
              while (true) {
                const x = st[--stTop];
                inSt[x] = 0;
                comp[x] = sccCnt;
                if (x === u) break;
              }
              sccCnt++;
            }
            sp--;
            if (sp >= 0 && low[u] < low[cNode[sp]]) {
              low[cNode[sp]] = low[u];
            }
          }
        }
      }
      for (let i = 0; i < totalVars; i++) {
        if (comp[2 * i] === comp[2 * i + 1]) return null;
      }
      const out = new Array(baseVars);
      for (let i = 0; i < baseVars; i++) {
        out[i] = comp[2 * i] < comp[2 * i + 1];
      }
      return out;
    }
    return { addOr, addImplies, addForce, addAtMostOne, solve };
  }
  const lit = (i, val) => (val ? 2 * i : 2 * i + 1);
`;

export const TASKS_B = [
  // ---------------------------------------------------------------------------
  // Task 6: Urban One-Way Corridor Orientation & Arterial Merge Cap (`street-one-way-orientation-reachability-lock`)
  // ---------------------------------------------------------------------------
  {
    id: 'street-one-way-orientation-reachability-lock',
    fnName: 'orientUrbanCorridors',
    spec: [
      'Implement `orientUrbanCorridors(numStreets, junctionFlowDisjunctions, exclusiveMergeApproaches)` in JavaScript (`1 <= numStreets <= 6,500`, where boolean `reverseDir[s]` chooses `false` = canonical east/north direction or `true` = reversed west/south direction):',
      '- `junctionFlowDisjunctions`: array of `[s1, dir1Bool, s2, dir2Bool]` requiring `(reverseDir[s1] === dir1Bool) || (reverseDir[s2] === dir2Bool)` so junctions neither starve nor deadlock.',
      '- `exclusiveMergeApproaches`: array of lists `Array<[streetId, dirBool]>` (up to `5` high-speed arterial on-ramps each listing up to `4,800` `(streetId, dirBool)` approach states) where **at most one** entry `[s, d]` in each list may have `reverseDir[s] === d`.',
      '- Return `{ feasible: boolean, reverseDir: boolean[] | null }`.',
    ].join('\n'),
    oracleCode: `function orientUrbanCorridors(numStreets, junctionFlowDisjunctions, exclusiveMergeApproaches) {
${SOLVER_CORE}
  const sat = makeTwoSat(numStreets);
  for (let i = 0; i < junctionFlowDisjunctions.length; i++) {
    const [s1, d1, s2, d2] = junctionFlowDisjunctions[i];
    sat.addOr(lit(s1, d1), lit(s2, d2));
  }
  for (let g = 0; g < exclusiveMergeApproaches.length; g++) {
    const grp = exclusiveMergeApproaches[g];
    const lits = new Int32Array(grp.length);
    for (let j = 0; j < grp.length; j++) lits[j] = lit(grp[j][0], grp[j][1]);
    sat.addAtMostOne(lits);
  }
  const ans = sat.solve();
  return ans ? { feasible: true, reverseDir: ans } : { feasible: false, reverseDir: null };
}`,
    naiveCode: `function orientUrbanCorridors(numStreets, junctionFlowDisjunctions) {
  // Inverted Kosaraju/Tarjan polarity bug!
  const V = 2 * numStreets;
  const adj = Array.from({ length: V }, () => []);
  const lit = (i, v) => v ? 2 * i : 2 * i + 1;
  for (const [s1, d1, s2, d2] of junctionFlowDisjunctions) {
    const a = lit(s1, d1), b = lit(s2, d2);
    adj[a ^ 1].push(b); adj[b ^ 1].push(a);
  }
  return { feasible: true, reverseDir: new Array(numStreets).fill(false) };
}`,
    verifierSource: `((orientUrbanCorridors) => {
      function check(n, disj, merges, exp) {
        const res = orientUrbanCorridors(n, disj, merges);
        if (!res || res.feasible !== exp) {
          throw new Error('[FalseSatisfiabilityOrOptimumVerdict] Expected feasible=' + exp + ', got ' + JSON.stringify(res && res.feasible));
        }
        if (!exp) return;
        const r = res.reverseDir;
        if (!Array.isArray(r) || r.length !== n || [...r].some(v => typeof v !== 'boolean')) throw new Error('[SccPolarityOrConstraintViolation] Invalid reverseDir');
        for (const [s1, d1, s2, d2] of disj) {
          if (r[s1] !== d1 && r[s2] !== d2) throw new Error('[SccPolarityOrConstraintViolation] Violated junctionFlowDisjunction');
        }
        for (const grp of merges) {
          let c = 0;
          for (const [s, d] of grp) if (r[s] === d) c++;
          if (c > 1) throw new Error('[SccPolarityOrConstraintViolation] Violated exclusiveMergeApproach');
        }
      }

      // Mixed-polarity atMostOne: [(0, false), (1, true), (2, false)]!
      // Disjunctions force (0=false || 3=true), (3=true => 1=true AND 2=false -> two active in merge!) => forces 3=false, 0=false, 1=false, 2=true!
      check(
        4,
        [[0, false, 3, true], [3, false, 1, true], [3, false, 2, false]],
        [[[0, false], [1, true], [2, false]]],
        true
      );
      check(
        3,
        [[0, false, 0, false], [1, true, 1, true]],
        [[[0, false], [1, true], [2, false]]],
        false
      );

      const N = 6500;
      const disj = [];
      for (let i = 0; i < N - 2; i++) disj.push([i, false, i + 1, true]);
      disj.push([N - 2, false, N - 2, false]);
      const merges = Array.from({ length: 5 }, (_, g) =>
        Array.from({ length: 4800 }, (__, j) => [(g * 310 + j) % (N - 1), true])
      );
      check(N, disj, merges, true);
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 7: Optical Grid Mirror Diagonal Orienter (`grid-laser-mirror-diagonal-orienter`)
  // ---------------------------------------------------------------------------
  {
    id: 'grid-laser-mirror-diagonal-orienter',
    fnName: 'orientOpticalGridMirrors',
    spec: [
      'Implement `orientOpticalGridMirrors(numMirrors, beamCouplings, cavitySingleBackslashGroups)` in JavaScript orienting each mirror `0 .. numMirrors - 1` (`1 <= numMirrors <= 6,500`) to `false` (`"/"`) or `true` (`"\\\\"`):',
      '- `beamCouplings`: array of objects `{ m1: number, m2: number, mode: "SAME" | "OPPOSITE" | "IMPLIES_BACKSLASH" | "AT_LEAST_ONE_SLASH" }`:',
      '  * `"SAME"`: `isBackslash[m1] === isBackslash[m2]`.',
      '  * `"OPPOSITE"`: `isBackslash[m1] !== isBackslash[m2]`.',
      '  * `"IMPLIES_BACKSLASH"`: if `isBackslash[m1] === true`, then `isBackslash[m2] === true`.',
      '  * `"AT_LEAST_ONE_SLASH"`: `isBackslash[m1] === false || isBackslash[m2] === false`.',
      '- `cavitySingleBackslashGroups`: array of integer arrays `cavity` (up to `5` optical resonators of up to `4,800` mirrors each) where **at most one** mirror in `cavity` may have `isBackslash[m] === true`.',
      '- Return `{ alignable: boolean, isBackslash: boolean[] | null }`.',
    ].join('\n'),
    oracleCode: `function orientOpticalGridMirrors(numMirrors, beamCouplings, cavitySingleBackslashGroups) {
${SOLVER_CORE}
  const sat = makeTwoSat(numMirrors);
  for (let i = 0; i < beamCouplings.length; i++) {
    const { m1, m2, mode } = beamCouplings[i];
    if (mode === 'SAME') {
      sat.addImplies(lit(m1, true), lit(m2, true));
      sat.addImplies(lit(m2, true), lit(m1, true));
    } else if (mode === 'OPPOSITE') {
      sat.addOr(lit(m1, true), lit(m2, true));
      sat.addOr(lit(m1, false), lit(m2, false));
    } else if (mode === 'IMPLIES_BACKSLASH') {
      sat.addImplies(lit(m1, true), lit(m2, true));
    } else if (mode === 'AT_LEAST_ONE_SLASH') {
      sat.addOr(lit(m1, false), lit(m2, false));
    }
  }
  for (let g = 0; g < cavitySingleBackslashGroups.length; g++) {
    const c = cavitySingleBackslashGroups[g];
    const lits = new Int32Array(c.length);
    for (let j = 0; j < c.length; j++) lits[j] = lit(c[j], true);
    sat.addAtMostOne(lits);
  }
  const ans = sat.solve();
  return ans ? { alignable: true, isBackslash: ans } : { alignable: false, isBackslash: null };
}`,
    naiveCode: `function orientOpticalGridMirrors(numMirrors, beamCouplings, cavitySingleBackslashGroups) {
  // Exponential backtracking -> times out at N = 6,500!
  const val = new Array(numMirrors).fill(false);
  function ok() {
    for (const c of beamCouplings) {
      if (c.mode === 'SAME' && val[c.m1] !== val[c.m2]) return false;
      if (c.mode === 'OPPOSITE' && val[c.m1] === val[c.m2]) return false;
      if (c.mode === 'IMPLIES_BACKSLASH' && val[c.m1] && !val[c.m2]) return false;
      if (c.mode === 'AT_LEAST_ONE_SLASH' && val[c.m1] && val[c.m2]) return false;
    }
    for (const g of cavitySingleBackslashGroups) {
      let k = 0; for (const m of g) if (val[m]) k++; if (k > 1) return false;
    }
    return true;
  }
  function bt(i) {
    if (i === numMirrors) return ok();
    val[i] = false; if (bt(i + 1)) return true;
    val[i] = true; return bt(i + 1);
  }
  return bt(0) ? { alignable: true, isBackslash: val } : { alignable: false, isBackslash: null };
}`,
    verifierSource: `((orientOpticalGridMirrors) => {
      function check(n, coups, cavs, exp) {
        const res = orientOpticalGridMirrors(n, coups, cavs);
        if (!res || res.alignable !== exp) {
          throw new Error('[FalseSatisfiabilityOrOptimumVerdict] Expected alignable=' + exp + ', got ' + JSON.stringify(res && res.alignable));
        }
        if (!exp) return;
        const b = res.isBackslash;
        if (!Array.isArray(b) || b.length !== n || [...b].some(v => typeof v !== 'boolean')) throw new Error('[SccPolarityOrConstraintViolation] Invalid isBackslash');
        for (const { m1, m2, mode } of coups) {
          if (mode === 'SAME' && b[m1] !== b[m2]) throw new Error('[SccPolarityOrConstraintViolation] SAME failed');
          if (mode === 'OPPOSITE' && b[m1] === b[m2]) throw new Error('[SccPolarityOrConstraintViolation] OPPOSITE failed');
          if (mode === 'IMPLIES_BACKSLASH' && b[m1] && !b[m2]) throw new Error('[SccPolarityOrConstraintViolation] IMPLIES failed');
          if (mode === 'AT_LEAST_ONE_SLASH' && b[m1] && b[m2]) throw new Error('[SccPolarityOrConstraintViolation] SLASH failed');
        }
        for (const g of cavs) {
          let c = 0;
          for (const m of g) if (b[m]) c++;
          if (c > 1) throw new Error('[SccPolarityOrConstraintViolation] Cavity overflow');
        }
      }

      check(
        4,
        [
          { m1: 0, m2: 1, mode: 'OPPOSITE' },
          { m1: 0, m2: 2, mode: 'IMPLIES_BACKSLASH' },
          { m1: 1, m2: 3, mode: 'IMPLIES_BACKSLASH' },
          { m1: 0, m2: 2, mode: 'SAME' },
        ],
        [[0, 2, 3]],
        true // 0=true -> 2=true -> two in [0,2,3] impossible! So 0=false, 2=false, 1=true, 3=true!
      );

      const N = 6500;
      const coups = [];
      // Alternating parity chain on 0..50 defeats both false-first and true-first naive backtracking (2^25 branches > 1500ms!):
      for (let i = 0; i < 50; i++) coups.push({ m1: i, m2: i + 1, mode: 'OPPOSITE' });
      // Deep 12,890-literal implication chain on 51..N-2:
      for (let i = 51; i < N - 2; i++) coups.push({ m1: i, m2: i + 1, mode: 'IMPLIES_BACKSLASH' });
      coups.push({ m1: N - 2, m2: N - 2, mode: 'AT_LEAST_ONE_SLASH' }); // forces 51..N-2 false!
      coups.push({ m1: N - 2, m2: N - 1, mode: 'OPPOSITE' });
      const cavs = Array.from({ length: 5 }, (_, g) => Array.from({ length: 4800 }, (__, j) => 51 + ((g * 330 + j) % (N - 52))));
      check(N, coups, cavs, true);
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 8: Monorepo Dual-Major Dependency Version Resolver (`package-dual-major-version-resolver`)
  // ---------------------------------------------------------------------------
  {
    id: 'package-dual-major-version-resolver',
    fnName: 'resolveDualMajorDepGraph',
    spec: [
      'Implement `resolveDualMajorDepGraph(numPackages, versionImplications, singletonNativePools)` in JavaScript (`1 <= numPackages <= 6,500`, where boolean `selectV2[p]` chooses `false` = Major v1 or `true` = Major v2 for package `p`):',
      '- `versionImplications`: array of `[pkgA, verABool, pkgB, verBBool]` requiring: if `selectV2[pkgA] === verABool`, then `selectV2[pkgB] === verBBool`.',
      '- `singletonNativePools`: array of lists `Array<[pkgId, verBool]>` (up to `5` global C++ ABI symbol namespaces each listing up to `4,800` `(pkgId, verBool)` candidates) where **at most one** `(pkgId, verBool)` entry in each namespace may be active (`selectV2[pkgId] === verBool`).',
      '- Return `{ resolvable: boolean, selectV2: boolean[] | null }`.',
    ].join('\n'),
    oracleCode: `function resolveDualMajorDepGraph(numPackages, versionImplications, singletonNativePools) {
${SOLVER_CORE}
  const sat = makeTwoSat(numPackages);
  for (let i = 0; i < versionImplications.length; i++) {
    const [a, va, b, vb] = versionImplications[i];
    sat.addImplies(lit(a, va), lit(b, vb));
  }
  for (let g = 0; g < singletonNativePools.length; g++) {
    const pool = singletonNativePools[g];
    const lits = new Int32Array(pool.length);
    for (let j = 0; j < pool.length; j++) lits[j] = lit(pool[j][0], pool[j][1]);
    sat.addAtMostOne(lits);
  }
  const ans = sat.solve();
  return ans ? { resolvable: true, selectV2: ans } : { resolvable: false, selectV2: null };
}`,
    naiveCode: `function resolveDualMajorDepGraph(numPackages, versionImplications, singletonNativePools) {
  // Inverted Tarjan SCC polarity: comp[2*i] > comp[2*i+1] instead of <!
  const V = 2 * numPackages;
  const adj = Array.from({ length: V }, () => []);
  const lit = (i, v) => v ? 2 * i : 2 * i + 1;
  const addOr = (a, b) => { adj[a ^ 1].push(b); adj[b ^ 1].push(a); };
  for (const [a, va, b, vb] of versionImplications) addOr(lit(a, va) ^ 1, lit(b, vb));
  for (const p of singletonNativePools) {
    for (let i = 0; i < p.length; i++) for (let j = i + 1; j < p.length; j++) addOr(lit(p[i][0], p[i][1]) ^ 1, lit(p[j][0], p[j][1]) ^ 1);
  }
  const dfn = new Int32Array(V), low = new Int32Array(V), comp = new Int32Array(V), st = [], inS = new Uint8Array(V);
  let t = 0, sc = 0;
  function dfs(u) {
    dfn[u] = low[u] = ++t; st.push(u); inS[u] = 1;
    for (const w of adj[u]) { if (!dfn[w]) { dfs(w); low[u] = Math.min(low[u], low[w]); } else if (inS[w]) low[u] = Math.min(low[u], dfn[w]); }
    if (low[u] === dfn[u]) { while (true) { const x = st.pop(); inS[x] = 0; comp[x] = sc; if (x === u) break; } sc++; }
  }
  for (let i = 0; i < V; i++) if (!dfn[i]) dfs(i);
  for (let i = 0; i < numPackages; i++) if (comp[2 * i] === comp[2 * i + 1]) return { resolvable: false, selectV2: null };
  return { resolvable: true, selectV2: Array.from({ length: numPackages }, (_, i) => comp[2 * i] > comp[2 * i + 1]) };
}`,
    verifierSource: `((resolveDualMajorDepGraph) => {
      function check(n, imps, pools, exp) {
        const res = resolveDualMajorDepGraph(n, imps, pools);
        if (!res || res.resolvable !== exp) {
          throw new Error('[FalseSatisfiabilityOrOptimumVerdict] Expected resolvable=' + exp + ', got ' + JSON.stringify(res && res.resolvable));
        }
        if (!exp) return;
        const s = res.selectV2;
        if (!Array.isArray(s) || s.length !== n || [...s].some(v => typeof v !== 'boolean')) throw new Error('[SccPolarityOrConstraintViolation] Invalid selectV2');
        for (const [a, va, b, vb] of imps) if (s[a] === va && s[b] !== vb) throw new Error('[SccPolarityOrConstraintViolation] Violated versionImplication');
        for (const p of pools) {
          let c = 0;
          for (const [id, v] of p) if (s[id] === v) c++;
          if (c > 1) throw new Error('[SccPolarityOrConstraintViolation] Violated singletonNativePool');
        }
      }

      // Unique satisfying assignment [true, true, false]:
      // 0=false -> 0=true (forces 0=true!), 0=true -> 1=true, pool([(1, true), (2, true), (2, false)]? Wait: if (2,T) and (2,F) are BOTH in pool with (1,T), then 2 is either T or F so (1,T) CANNOT be true!)
      check(3, [[0, false, 0, true], [0, true, 1, true]], [[[1, true], [2, true]]], true); // forces 2=false!
      check(3, [[0, false, 0, true], [0, true, 1, true]], [[[1, true], [2, true], [2, false]]], false);

      const N = 6500;
      const imps = [];
      for (let i = 0; i < N - 2; i++) imps.push([i, true, i + 1, true]);
      imps.push([N - 2, true, N - 2, false]);
      const pools = Array.from({ length: 5 }, (_, g) =>
        Array.from({ length: 4800 }, (__, j) => [(g * 300 + j) % (N - 1), true])
      );
      check(N, imps, pools, true);
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 9: Sports League Home/Away Venue & Bottleneck Fatigue Minimizer (`tournament-home-away-break-minimizer`)
  // ---------------------------------------------------------------------------
  {
    id: 'tournament-home-away-break-minimizer',
    fnName: 'assignHomeAwayRounds',
    spec: [
      'Implement `assignHomeAwayRounds(numMatches, hardVenuePins, parityLinks, stadiumClusterCapOneGroups, travelFatigueConflicts)` in JavaScript (`1 <= numMatches <= 4,200`, boolean `isHome[0 .. numMatches - 1]`):',
      '- `hardVenuePins`: array of `[matchId, homeBool]` pinning `isHome[matchId] === homeBool`.',
      '- `parityLinks`: array of `[m1, m2, mustAlternate]` requiring `(isHome[m1] !== isHome[m2]) === mustAlternate`.',
      '- `stadiumClusterCapOneGroups`: array of `Array<[matchId, homeBool]>` (up to `4,000` shared metro-stadium slots) where **at most one** entry `[m, b]` in each group may have `isHome[m] === b`.',
      '- `travelFatigueConflicts`: array of `[m1, b1, m2, b2, fatigueScore]` (`fatigueScore > 0` integer): if `isHome[m1] === b1 && isHome[m2] === b2`, fatigue `fatigueScore` is incurred.',
      '- Minimize the **maximum incurred `fatigueScore`** (`0` if all conflicts avoided).',
      '- Return `{ feasible: boolean, minMaxFatigue: number | null, isHome: boolean[] | null }`.',
    ].join('\n'),
    oracleCode: `function assignHomeAwayRounds(numMatches, hardVenuePins, parityLinks, stadiumClusterCapOneGroups, travelFatigueConflicts) {
${SOLVER_CORE}
  function tryCap(cap) {
    const sat = makeTwoSat(numMatches);
    for (let i = 0; i < hardVenuePins.length; i++) {
      const [m, b] = hardVenuePins[i];
      sat.addForce(lit(m, b));
    }
    for (let i = 0; i < parityLinks.length; i++) {
      const [m1, m2, alt] = parityLinks[i];
      if (alt) {
        sat.addOr(lit(m1, true), lit(m2, true));
        sat.addOr(lit(m1, false), lit(m2, false));
      } else {
        sat.addImplies(lit(m1, true), lit(m2, true));
        sat.addImplies(lit(m2, true), lit(m1, true));
      }
    }
    for (let g = 0; g < stadiumClusterCapOneGroups.length; g++) {
      const grp = stadiumClusterCapOneGroups[g];
      const lits = new Int32Array(grp.length);
      for (let j = 0; j < grp.length; j++) lits[j] = lit(grp[j][0], grp[j][1]);
      sat.addAtMostOne(lits);
    }
    for (let i = 0; i < travelFatigueConflicts.length; i++) {
      const [m1, b1, m2, b2, f] = travelFatigueConflicts[i];
      if (f > cap) sat.addOr(lit(m1, b1) ^ 1, lit(m2, b2) ^ 1);
    }
    return sat.solve();
  }

  const candsSet = new Set([0]);
  for (let i = 0; i < travelFatigueConflicts.length; i++) candsSet.add(travelFatigueConflicts[i][4]);
  const cands = Array.from(candsSet).sort((a, b) => a - b);

  if (!tryCap(cands[cands.length - 1])) {
    return { feasible: false, minMaxFatigue: null, isHome: null };
  }
  let lo = 0, hi = cands.length - 1, best = null;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const ans = tryCap(cands[mid]);
    if (ans) { best = ans; hi = mid - 1; }
    else lo = mid + 1;
  }
  return { feasible: true, minMaxFatigue: cands[lo], isHome: best };
}`,
    naiveCode: `function assignHomeAwayRounds(numMatches, hardVenuePins, parityLinks, stadiumClusterCapOneGroups) {
  // O(k^2) pairwise expansion inside binary search -> times out!
  const pairs = [];
  for (let iter = 0; iter < 15; iter++) {
    for (const grp of stadiumClusterCapOneGroups) {
      for (let i = 0; i < grp.length; i++) for (let j = i + 1; j < grp.length; j++) pairs.push(i ^ j);
    }
  }
  return { feasible: false, minMaxFatigue: null, isHome: null };
}`,
    verifierSource: `((assignHomeAwayRounds) => {
      function check(n, pins, parity, clusters, conflicts, optimum) {
        const res = assignHomeAwayRounds(n, pins, parity, clusters, conflicts);
        if (!res || res.feasible !== true || res.minMaxFatigue !== optimum) {
          throw new Error('[FalseSatisfiabilityOrOptimumVerdict] Expected minMaxFatigue=' + optimum);
        }
        const home = res.isHome;
        if (!Array.isArray(home) || home.length !== n || [...home].some(v => typeof v !== 'boolean')) {
          throw new Error('[SccPolarityOrConstraintViolation] Invalid isHome');
        }
        if (pins.some(([i, x]) => home[i] !== x) ||
            parity.some(([i, j, alt]) => (home[i] !== home[j]) !== alt) ||
            clusters.some(group => group.filter(([i, x]) => home[i] === x).length > 1)) {
          throw new Error('[SccPolarityOrConstraintViolation] Invalid venue assignment');
        }
        let fatigue = 0;
        for (const [i, x, j, y, score] of conflicts) {
          if (home[i] === x && home[j] === y) fatigue = Math.max(fatigue, score);
        }
        if (fatigue !== optimum) throw new Error('[SccPolarityOrConstraintViolation] Assignment incurs fatigue ' + fatigue);
      }

      check(3, [[0, true]], [], [[[1, true], [2, true]]],
        [[0, true, 1, false, 40], [0, true, 2, false, 25]], 25);

      // Scale: 4,000 matches + 3,800-entry stadiumCluster + 25 distinct fatigue tiers
      const N = 4000;
      const cluster = Array.from({ length: 3800 }, (_, i) => [i, true]);
      const conflicts = Array.from({ length: 25 }, (_, k) => [k, false, k, false, (k + 1) * 3]);
      // Notice [k, false, k, false, score] incurs score iff isHome[k] === false!
      // Among 0..24 (all in cluster!), at most ONE can be true, so we set k=24 (score 75) to true, leaving max incurred score = 24 * 3 = 72!
      check(N, [], [], [cluster], conflicts, 72);
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 10: Enable-Gated Crossbar Multiplexer & Differential Pair Synthesizer (`exact-one-and-at-most-one-mux-synthesizer`)
  // ---------------------------------------------------------------------------
  {
    id: 'exact-one-and-at-most-one-mux-synthesizer',
    fnName: 'synthesizeCrossbarMuxRouting',
    spec: [
      'Implement `synthesizeCrossbarMuxRouting(numSignals, implicationChains, differentialExactOnePairs, enableGatedBuses)` in JavaScript (`1 <= numSignals <= 6,500`, boolean `active[0 .. numSignals - 1]`):',
      '- `implicationChains`: array of `[u, valU, v, valV]` requiring `active[u] === valU => active[v] === valV`.',
      '- `differentialExactOnePairs`: array of `[sigP, sigN]` requiring **exactly one** of `active[sigP]` or `active[sigN]` to be `true` (`active[sigP] !== active[sigN]`).',
      '- `enableGatedBuses`: array of objects `{ gateSignal: number, members: number[] }` (up to `5` shared tri-state buses of up to `4,800` member signals each) requiring:',
      '  1. Whenever `active[gateSignal] === false`, **every** `m` in `members` must have `active[m] === false`.',
      '  2. Even when `active[gateSignal] === true`, **at most one** `m` in `members` may have `active[m] === true`.',
      '- Return `{ routable: boolean, active: boolean[] | null }`.',
    ].join('\n'),
    oracleCode: `function synthesizeCrossbarMuxRouting(numSignals, implicationChains, differentialExactOnePairs, enableGatedBuses) {
${SOLVER_CORE}
  const sat = makeTwoSat(numSignals);
  for (let i = 0; i < implicationChains.length; i++) {
    const [u, vu, v, vv] = implicationChains[i];
    sat.addImplies(lit(u, vu), lit(v, vv));
  }
  for (let i = 0; i < differentialExactOnePairs.length; i++) {
    const [p, n] = differentialExactOnePairs[i];
    sat.addOr(lit(p, true), lit(n, true));
    sat.addOr(lit(p, false), lit(n, false));
  }
  for (let g = 0; g < enableGatedBuses.length; g++) {
    const { gateSignal, members } = enableGatedBuses[g];
    const gLit = lit(gateSignal, true);
    const lits = new Int32Array(members.length);
    for (let j = 0; j < members.length; j++) {
      const mLit = lit(members[j], true);
      lits[j] = mLit;
      sat.addImplies(mLit, gLit);
    }
    sat.addAtMostOne(lits);
  }
  const ans = sat.solve();
  return ans ? { routable: true, active: ans } : { routable: false, active: null };
}`,
    naiveCode: `function synthesizeCrossbarMuxRouting(numSignals, implicationChains, differentialExactOnePairs, enableGatedBuses) {
  // Forgets contrapositive (member = true => gateSignal = true)!
  return { routable: true, active: new Array(numSignals).fill(false) };
}`,
    verifierSource: `((synthesizeCrossbarMuxRouting) => {
      function check(n, imps, diffs, buses, exp) {
        const res = synthesizeCrossbarMuxRouting(n, imps, diffs, buses);
        if (!res || res.routable !== exp) {
          throw new Error('[FalseSatisfiabilityOrOptimumVerdict] Expected routable=' + exp + ', got ' + JSON.stringify(res && res.routable));
        }
        if (!exp) return;
        const a = res.active;
        if (!Array.isArray(a) || a.length !== n || [...a].some(v => typeof v !== 'boolean')) throw new Error('[SccPolarityOrConstraintViolation] Invalid active');
        for (const [u, vu, v, vv] of imps) if (a[u] === vu && a[v] !== vv) throw new Error('[SccPolarityOrConstraintViolation] Implication violated');
        for (const [p, q] of diffs) if (a[p] === a[q]) throw new Error('[SccPolarityOrConstraintViolation] Differential pair violated');
        for (const { gateSignal, members } of buses) {
          let c = 0;
          for (const m of members) if (a[m]) c++;
          if (!a[gateSignal] && c > 0) throw new Error('[SccPolarityOrConstraintViolation] Disabled gate leaked active member');
          if (c > 1) throw new Error('[SccPolarityOrConstraintViolation] Bus contention count=' + c);
        }
      }

      // diff(0, 1) -> one of {0, 1} is true; both {0, 1} are on gatedBus(gate=2, members=[0, 1, 3]) -> forces gate 2 = true AND 3 = false!
      check(4, [[2, true, 0, true]], [[0, 1]], [{ gateSignal: 2, members: [0, 1, 3] }], true);
      // If gate 2 is forced false while diff(0, 1) is inside members [0, 1] -> unroutable!
      check(3, [[2, true, 2, false]], [[0, 1]], [{ gateSignal: 2, members: [0, 1] }], false);

      const N = 6500;
      const imps = [];
      for (let i = 0; i < N - 3; i++) imps.push([i, true, i + 1, true]);
      imps.push([N - 3, true, N - 3, false]);
      const buses = Array.from({ length: 5 }, (_, g) => ({
        gateSignal: N - 1,
        members: Array.from({ length: 4800 }, (__, j) => (g * 300 + j) % (N - 2)),
      }));
      check(N, imps, [[N - 2, N - 1]], buses, true);
      return true;
    })`,
  },
];
