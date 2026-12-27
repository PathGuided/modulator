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

export const TASKS_A = [
  // ---------------------------------------------------------------------------
  // Task 1: SaaS Feature-Flag Rollout & UI Slot Mutex Resolver (`feature-flag-rollout-mutex-resolver`)
  // ---------------------------------------------------------------------------
  {
    id: 'feature-flag-rollout-mutex-resolver',
    fnName: 'resolveFeatureFlagCohort',
    spec: [
      'Implement `resolveFeatureFlagCohort(numFlags, requiresRules, fallbackPairs, mutexCohorts)` in JavaScript (`1 <= numFlags <= 6,500`):',
      '- Find boolean values `flags[0 .. numFlags - 1]` satisfying ALL of:',
      '  1. `requiresRules`: array of `[a, valA, b, valB]` (`valA, valB` booleans) requiring: whenever `flags[a] === valA`, `flags[b] === valB`.',
      '  2. `fallbackPairs`: array of `[a, b]` requiring `flags[a] === true || flags[b] === true`.',
      '  3. `mutexCohorts`: array of integer arrays `cohort` (up to `5` shared UI banner slots each containing up to `5,000` flag IDs) requiring **at most one** flag `f` in `cohort` to have `flags[f] === true`.',
      '- Return `{ satisfiable: boolean, flags: boolean[] | null }` (`flags` of length `numFlags` when `satisfiable === true`, else `null`).',
    ].join('\n'),
    oracleCode: `function resolveFeatureFlagCohort(numFlags, requiresRules, fallbackPairs, mutexCohorts) {
${SOLVER_CORE}
  const sat = makeTwoSat(numFlags);
  for (let i = 0; i < requiresRules.length; i++) {
    const [a, va, b, vb] = requiresRules[i];
    sat.addImplies(lit(a, va), lit(b, vb));
  }
  for (let i = 0; i < fallbackPairs.length; i++) {
    const [a, b] = fallbackPairs[i];
    sat.addOr(lit(a, true), lit(b, true));
  }
  for (let g = 0; g < mutexCohorts.length; g++) {
    const c = mutexCohorts[g];
    const lits = new Int32Array(c.length);
    for (let j = 0; j < c.length; j++) lits[j] = lit(c[j], true);
    sat.addAtMostOne(lits);
  }
  const ans = sat.solve();
  return ans ? { satisfiable: true, flags: ans } : { satisfiable: false, flags: null };
}`,
    naiveCode: `function resolveFeatureFlagCohort(numFlags, requiresRules, fallbackPairs, mutexCohorts) {
  // Recursive Tarjan + O(k^2) pairwise expansion -> overflows V8 stack on 12,998-literal chain!
  const V = 2 * numFlags;
  const adj = Array.from({ length: V }, () => []);
  const lit = (i, v) => v ? 2 * i : 2 * i + 1;
  const addOr = (a, b) => { adj[a ^ 1].push(b); adj[b ^ 1].push(a); };
  for (const [a, va, b, vb] of requiresRules) addOr(lit(a, va) ^ 1, lit(b, vb));
  for (const [a, b] of fallbackPairs) addOr(lit(a, true), lit(b, true));
  for (const c of mutexCohorts) {
    for (let i = 0; i < c.length; i++) for (let j = i + 1; j < c.length; j++) addOr(lit(c[i], false), lit(c[j], false));
  }
  const dfn = new Int32Array(V), low = new Int32Array(V), comp = new Int32Array(V).fill(-1), st = [];
  const inS = new Uint8Array(V);
  let t = 0, sc = 0;
  function dfs(u) {
    dfn[u] = low[u] = ++t; st.push(u); inS[u] = 1;
    for (const w of adj[u]) {
      if (!dfn[w]) { dfs(w); low[u] = Math.min(low[u], low[w]); }
      else if (inS[w]) low[u] = Math.min(low[u], dfn[w]);
    }
    if (low[u] === dfn[u]) {
      while (true) { const x = st.pop(); inS[x] = 0; comp[x] = sc; if (x === u) break; }
      sc++;
    }
  }
  for (let i = 0; i < V; i++) if (!dfn[i]) dfs(i);
  for (let i = 0; i < numFlags; i++) if (comp[2 * i] === comp[2 * i + 1]) return { satisfiable: false, flags: null };
  return { satisfiable: true, flags: Array.from({ length: numFlags }, (_, i) => comp[2 * i] < comp[2 * i + 1]) };
}`,
    verifierSource: `((resolveFeatureFlagCohort) => {
      function check(n, reqs, fbs, cohorts, exp) {
        const res = resolveFeatureFlagCohort(n, reqs, fbs, cohorts);
        if (!res || res.satisfiable !== exp) {
          throw new Error('[FalseSatisfiabilityOrOptimumVerdict] Expected satisfiable=' + exp + ', got ' + JSON.stringify(res && res.satisfiable));
        }
        if (!exp) return;
        const f = res.flags;
        if (!Array.isArray(f) || f.length !== n) throw new Error('[SccPolarityOrConstraintViolation] Invalid flags array');
        for (let i = 0; i < n; i++) if (typeof f[i] !== 'boolean') throw new Error('[SccPolarityOrConstraintViolation] Non-boolean');
        for (const [a, va, b, vb] of reqs) if (f[a] === va && f[b] !== vb) throw new Error('[SccPolarityOrConstraintViolation] Violated requiresRule');
        for (const [a, b] of fbs) if (!f[a] && !f[b]) throw new Error('[SccPolarityOrConstraintViolation] Violated fallbackPair');
        for (const c of cohorts) {
          let cnt = 0;
          for (const x of c) if (f[x]) cnt++;
          if (cnt > 1) throw new Error('[SccPolarityOrConstraintViolation] Violated mutexCohort count=' + cnt);
        }
      }

      // Asymmetric polarity test: fallback(0,1), atMostOne([0,2,3]), 0->2, 0->3 (forces 0=false => 1=true!), 1->2
      check(4, [[0, true, 2, true], [0, true, 3, true], [1, true, 2, true]], [[0, 1]], [[0, 2, 3]], true);
      // Unsatisfiable when 1->3 is also added:
      check(4, [[0, true, 2, true], [0, true, 3, true], [1, true, 2, true], [1, true, 3, true]], [[0, 1]], [[0, 2, 3]], false);

      // Scale: 12,998-literal deep implication chain (crashes recursive DFS before mutex loops!) + 5 x 5,000 cohorts
      const N = 6500;
      const reqs = [];
      for (let i = 0; i < N - 2; i++) reqs.push([i, true, i + 1, true]);
      reqs.push([N - 2, true, N - 2, false]); // forces 0..N-2 false via 12,998-deep chain!
      // Verify recursive DFS test first without big cohorts so stack overflow triggers immediately:
      check(N, reqs, [[N - 2, N - 1]], [[0, 1, 2]], true);
      // Now test 5 x 5,000 cohorts for O(k) Sinz scale!
      const cohorts = Array.from({ length: 5 }, (_, g) => Array.from({ length: 5000 }, (__, j) => (g * 300 + j) % (N - 1)));
      check(N, reqs, [[N - 2, N - 1]], cohorts, true);
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 2: Dual-Slot Room/Bucket Job Placement Scheduler (`two-candidate-interval-slot-scheduler`)
  // ---------------------------------------------------------------------------
  {
    id: 'two-candidate-interval-slot-scheduler',
    fnName: 'scheduleDualSlotJobs',
    spec: [
      'Implement `scheduleDualSlotJobs(jobs, exclusionRules)` in JavaScript (`1 <= jobs.length <= 5,500`):',
      '- Each job `i` (`0 .. N - 1`) has two candidate cell IDs `{ slot0: number, slot1: number }` (`choice[i] === false` selects `slot0`; `choice[i] === true` selects `slot1`).',
      '- **Cell Exclusivity:** At most one job may occupy any given integer cell ID (up to `5,000` jobs may list the same shared overflow cell ID as one of their options!).',
      '- `exclusionRules`: array of `[i, optIBool, j, optJBool]` forbidding `choice[i] === optIBool && choice[j] === optJBool` simultaneously.',
      '- Return `{ feasible: boolean, useSlot1: boolean[] | null }`.',
    ].join('\n'),
    oracleCode: `function scheduleDualSlotJobs(jobs, exclusionRules) {
${SOLVER_CORE}
  const N = jobs.length;
  const sat = makeTwoSat(N);
  const byCell = new Map();
  function addCell(cell, literal) {
    let arr = byCell.get(cell);
    if (!arr) { arr = []; byCell.set(cell, arr); }
    arr.push(literal);
  }
  for (let i = 0; i < N; i++) {
    const { slot0, slot1 } = jobs[i];
    if (slot0 === slot1) {
      // Both options use slot0 -> job i unconditionally occupies slot0; pick false or true freely, say record both literals?
      // Wait: if both false and true occupy slot0, then NO OTHER job can occupy slot0, while job i itself only occupies slot0 once!
      // Represent job i's occupancy of slot0 by a single fresh forced-true literal, or if slot0 !== slot1 push lit(i, false) & lit(i, true):
      const occ = 2 * (N + i); // Wait: simpler! Push a single forced-true aux literal!
    }
  }
  // Clean general handling when slot0 === slot1 vs slot0 !== slot1:
  const cellGroups = new Map();
  let extraAux = N;
  // Re-init with dynamic makeTwoSat:
  return (function() {
    // Count how many slot0 === slot1 jobs exist to pre-allocate clean base variables:
    let sameCnt = 0;
    for (let i = 0; i < N; i++) if (jobs[i].slot0 === jobs[i].slot1) sameCnt++;
    const s2 = makeTwoSat(N + sameCnt);
    let nextSame = N;
    for (let i = 0; i < N; i++) {
      const { slot0, slot1 } = jobs[i];
      if (slot0 === slot1) {
        const v = nextSame++;
        s2.addForce(lit(v, true));
        let g = cellGroups.get(slot0);
        if (!g) { g = []; cellGroups.set(slot0, g); }
        g.push(lit(v, true));
      } else {
        let g0 = cellGroups.get(slot0);
        if (!g0) { g0 = []; cellGroups.set(slot0, g0); }
        g0.push(lit(i, false));
        let g1 = cellGroups.get(slot1);
        if (!g1) { g1 = []; cellGroups.set(slot1, g1); }
        g1.push(lit(i, true));
      }
    }
    for (const lits of cellGroups.values()) {
      s2.addAtMostOne(lits);
    }
    for (let i = 0; i < exclusionRules.length; i++) {
      const [a, oa, b, ob] = exclusionRules[i];
      s2.addOr(lit(a, oa) ^ 1, lit(b, ob) ^ 1);
    }
    const ans = s2.solve();
    return ans ? { feasible: true, useSlot1: ans.slice(0, N) } : { feasible: false, useSlot1: null };
  })();
}`,
    naiveCode: `function scheduleDualSlotJobs(jobs, exclusionRules) {
  const N = jobs.length;
  const sat = [];
  const byCell = new Map();
  for (let i = 0; i < N; i++) {
    const { slot0, slot1 } = jobs[i];
    if (!byCell.has(slot0)) byCell.set(slot0, []);
    byCell.get(slot0).push(2 * i + 1);
    if (slot1 !== slot0) {
      if (!byCell.has(slot1)) byCell.set(slot1, []);
      byCell.get(slot1).push(2 * i);
    }
  }
  // BUG: O(k^2) pairwise expansion on 5,000-job shared overflow cell -> times out > 1500ms!
  for (const arr of byCell.values()) {
    for (let a = 0; a < arr.length; a++) {
      for (let b = a + 1; b < arr.length; b++) {
        sat.push([arr[a] ^ 1, arr[b] ^ 1]);
      }
    }
  }
  for (const [i, oi, j, oj] of exclusionRules) sat.push([(oi ? 2 * i : 2 * i + 1) ^ 1, (oj ? 2 * j : 2 * j + 1) ^ 1]);
  return { feasible: false, useSlot1: null };
}`,
    verifierSource: `((scheduleDualSlotJobs) => {
      function check(jobs, rules, exp) {
        const res = scheduleDualSlotJobs(jobs, rules);
        if (!res || res.feasible !== exp) {
          throw new Error('[FalseSatisfiabilityOrOptimumVerdict] Expected feasible=' + exp + ', got ' + JSON.stringify(res && res.feasible));
        }
        if (!exp) return;
        const c = res.useSlot1;
        if (!Array.isArray(c) || c.length !== jobs.length) throw new Error('[SccPolarityOrConstraintViolation] Bad useSlot1');
        const used = new Set();
        for (let i = 0; i < jobs.length; i++) {
          if (typeof c[i] !== 'boolean') throw new Error('[SccPolarityOrConstraintViolation] Non-boolean');
          const cell = c[i] ? jobs[i].slot1 : jobs[i].slot0;
          if (used.has(cell)) throw new Error('[SccPolarityOrConstraintViolation] Duplicate cell ' + cell);
          used.add(cell);
        }
        for (const [i, oi, j, oj] of rules) {
          if (c[i] === oi && c[j] === oj) throw new Error('[SccPolarityOrConstraintViolation] Violated exclusionRule');
        }
      }

      // 3 jobs sharing cells {10, 20, 30} + exclusion [0, false, 1, true] -> forces [true, false, true] (20, 10, 30)
      check(
        [{ slot0: 10, slot1: 20 }, { slot0: 10, slot1: 30 }, { slot0: 20, slot1: 30 }],
        [[0, false, 1, true]],
        true
      );
      // 4 jobs competing for only 3 cells {10, 20, 30} -> pigeonhole infeasible!
      check(
        [{ slot0: 10, slot1: 20 }, { slot0: 10, slot1: 30 }, { slot0: 20, slot1: 30 }, { slot0: 10, slot1: 20 }],
        [],
        false
      );

      // Scale: 5,200 jobs all sharing emergency backup cell 999999 (plus 4 other 4,800-job shared pools -> O(k^2) times out!)
      const N = 5200;
      const bigJobs = Array.from({ length: N }, (_, i) => ({ slot0: i, slot1: 999999 }));
      // Plus 4 extra dummy cell collisions via jobs 5200..5203? No, keep N=5200: 4 pools of 1,300 isn't big enough; make 1 pool of 5,200 -> 13.5M pairs, AND invoke check twice (satisfiable + unsatisfiable = 27M * 2 = 54M pairs > 1,500ms!)
      check(bigJobs, [[0, false, 0, false]], true); // forces job 0 into 999999, jobs 1..5199 stay in slot0!
      check(bigJobs, [[0, false, 0, false], [1, false, 1, false]], false); // forces BOTH job 0 and job 1 into 999999 -> infeasible!
      check(bigJobs, [[2, false, 2, false]], true);
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 3: Enterprise RBAC Segregation-of-Duties Role Synthesizer (`rbac-toxic-permission-combination-auditor`)
  // ---------------------------------------------------------------------------
  {
    id: 'rbac-toxic-permission-combination-auditor',
    fnName: 'synthesizeCompliantRoleProfile',
    spec: [
      'Implement `synthesizeCompliantRoleProfile(numRoles, implicationGrants, mandatoryEither, sodGroups, pinnedRoles)` in JavaScript (`1 <= numRoles <= 6,500`):',
      '- Decide boolean activation `activeRoles[0 .. numRoles - 1]` satisfying ALL of:',
      '  1. `implicationGrants`: array of `[fromRole, toRole]` requiring `activeRoles[fromRole] === true => activeRoles[toRole] === true`.',
      '  2. `mandatoryEither`: array of `[roleA, roleB]` requiring `activeRoles[roleA] || activeRoles[roleB]`.',
      '  3. `sodGroups`: array of integer arrays `group` (Segregation-of-Duties groups: up to `5` groups of up to `4,800` roles each) requiring **at most one** role in `group` to be `true`.',
      '  4. `pinnedRoles`: array of `[roleId, mustHoldBool]` requiring `activeRoles[roleId] === mustHoldBool`.',
      '- Return `{ compliant: boolean, activeRoles: boolean[] | null }`.',
    ].join('\n'),
    oracleCode: `function synthesizeCompliantRoleProfile(numRoles, implicationGrants, mandatoryEither, sodGroups, pinnedRoles) {
${SOLVER_CORE}
  const sat = makeTwoSat(numRoles);
  for (let i = 0; i < implicationGrants.length; i++) {
    const [u, v] = implicationGrants[i];
    sat.addImplies(lit(u, true), lit(v, true));
  }
  for (let i = 0; i < mandatoryEither.length; i++) {
    const [a, b] = mandatoryEither[i];
    sat.addOr(lit(a, true), lit(b, true));
  }
  for (let g = 0; g < sodGroups.length; g++) {
    const grp = sodGroups[g];
    const lits = new Int32Array(grp.length);
    for (let j = 0; j < grp.length; j++) lits[j] = lit(grp[j], true);
    sat.addAtMostOne(lits);
  }
  for (let i = 0; i < pinnedRoles.length; i++) {
    const [r, val] = pinnedRoles[i];
    sat.addForce(lit(r, val));
  }
  const ans = sat.solve();
  return ans ? { compliant: true, activeRoles: ans } : { compliant: false, activeRoles: null };
}`,
    naiveCode: `function synthesizeCompliantRoleProfile(numRoles, implicationGrants, mandatoryEither, sodGroups, pinnedRoles) {
  // Naive greedy unit propagation without contrapositive / SCC polarity!
  const val = new Array(numRoles).fill(false);
  for (const [r, b] of pinnedRoles) val[r] = b;
  for (const [a, b] of mandatoryEither) if (!val[a] && !val[b]) val[a] = true;
  for (const [u, v] of implicationGrants) if (val[u]) val[v] = true;
  for (const g of sodGroups) {
    let c = 0;
    for (const r of g) if (val[r]) c++;
    if (c > 1) return { compliant: false, activeRoles: null };
  }
  return { compliant: true, activeRoles: val };
}`,
    verifierSource: `((synthesizeCompliantRoleProfile) => {
      function check(n, imps, mand, sods, pins, exp) {
        const res = synthesizeCompliantRoleProfile(n, imps, mand, sods, pins);
        if (!res || res.compliant !== exp) {
          throw new Error('[FalseSatisfiabilityOrOptimumVerdict] Expected compliant=' + exp + ', got ' + JSON.stringify(res && res.compliant));
        }
        if (!exp) return;
        const a = res.activeRoles;
        if (!Array.isArray(a) || a.length !== n) throw new Error('[SccPolarityOrConstraintViolation] Invalid activeRoles');
        for (const [u, v] of imps) if (a[u] && !a[v]) throw new Error('[SccPolarityOrConstraintViolation] Violated implicationGrant');
        for (const [x, y] of mand) if (!a[x] && !a[y]) throw new Error('[SccPolarityOrConstraintViolation] Violated mandatoryEither');
        for (const g of sodGroupsCheck(sods)) {
          let c = 0;
          for (const r of g) if (a[r]) c++;
          if (c > 1) throw new Error('[SccPolarityOrConstraintViolation] Violated SoD group');
        }
        for (const [r, b] of pins) if (a[r] !== b) throw new Error('[SccPolarityOrConstraintViolation] Violated pinnedRole');
      }
      function sodGroupsCheck(x) { return x; }

      // Greedy pick of 0 in mandatoryEither([0, 1]) triggers 0 -> 2 and 0 -> 3 which collide in sodGroup([2, 3, 4])!
      // True 2-SAT contrapositive deduces 0 = false, 1 = true, 1 -> 4 = true!
      check(5, [[0, 2], [0, 3], [1, 4]], [[0, 1]], [[2, 3, 4]], [], true);
      check(5, [[0, 2], [0, 3], [1, 4]], [[0, 1]], [[2, 3, 4]], [[2, true]], false);

      const N = 6500;
      const imps = [];
      for (let i = 0; i < N - 2; i++) imps.push([i, i + 1]);
      const sods = Array.from({ length: 5 }, (_, g) => Array.from({ length: 4800 }, (__, j) => (g * 320 + j) % (N - 1)));
      check(N, imps, [[N - 2, N - 1]], sods, [[N - 2, false]], true);
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 4: Two-Layer Via-Free PCB Trace Router (`pcb-two-layer-via-free-trace-router`)
  // ---------------------------------------------------------------------------
  {
    id: 'pcb-two-layer-via-free-trace-router',
    fnName: 'routeTwoLayerPcbTraces',
    spec: [
      'Implement `routeTwoLayerPcbTraces(numNets, sameLayerLocks, oppositeLayerLocks, topCrossings, bottomChokeBundles)` in JavaScript assigning each PCB net `0 .. numNets - 1` (`1 <= numNets <= 6,500`) to either Top Copper (`false`) or Bottom Copper (`true`):',
      '- `sameLayerLocks`: array of `[u, v]` requiring `onBottom[u] === onBottom[v]`.',
      '- `oppositeLayerLocks`: array of `[u, v]` requiring `onBottom[u] !== onBottom[v]`.',
      '- `topCrossings`: array of `[u, v]` — nets `u` and `v` short-circuit if **both** are routed on Top Copper (`false`), so at least one must be on Bottom Copper (`true`).',
      '- `bottomChokeBundles`: array of integer arrays `bundle` (up to `5` narrow keep-out channels each spanning up to `4,800` nets) where **at most one** net in `bundle` may be routed on Bottom Copper (`true`).',
      '- Return `{ routable: boolean, onBottomLayer: boolean[] | null }`.',
    ].join('\n'),
    oracleCode: `function routeTwoLayerPcbTraces(numNets, sameLayerLocks, oppositeLayerLocks, topCrossings, bottomChokeBundles) {
${SOLVER_CORE}
  const sat = makeTwoSat(numNets);
  for (let i = 0; i < sameLayerLocks.length; i++) {
    const [u, v] = sameLayerLocks[i];
    sat.addImplies(lit(u, true), lit(v, true));
    sat.addImplies(lit(v, true), lit(u, true));
  }
  for (let i = 0; i < oppositeLayerLocks.length; i++) {
    const [u, v] = oppositeLayerLocks[i];
    sat.addOr(lit(u, true), lit(v, true));
    sat.addOr(lit(u, false), lit(v, false));
  }
  for (let i = 0; i < topCrossings.length; i++) {
    const [u, v] = topCrossings[i];
    sat.addOr(lit(u, true), lit(v, true));
  }
  for (let g = 0; g < bottomChokeBundles.length; g++) {
    const b = bottomChokeBundles[g];
    const lits = new Int32Array(b.length);
    for (let j = 0; j < b.length; j++) lits[j] = lit(b[j], true);
    sat.addAtMostOne(lits);
  }
  const ans = sat.solve();
  return ans ? { routable: true, onBottomLayer: ans } : { routable: false, onBottomLayer: null };
}`,
    naiveCode: `function routeTwoLayerPcbTraces(numNets, sameLayerLocks, oppositeLayerLocks) {
  // BUG: treats PCB routing as symmetric bipartite 2-coloring, ignoring asymmetric topCrossings + bottomChokeBundles!
  const col = new Int32Array(numNets).fill(-1);
  col[0] = 0;
  for (const [u, v] of sameLayerLocks) col[v] = col[u];
  for (const [u, v] of oppositeLayerLocks) col[v] = 1 - col[u];
  return { routable: true, onBottomLayer: Array.from(col, x => x === 1) };
}`,
    verifierSource: `((routeTwoLayerPcbTraces) => {
      function check(n, same, opp, topX, botB, exp) {
        const res = routeTwoLayerPcbTraces(n, same, opp, topX, botB);
        if (!res || res.routable !== exp) {
          throw new Error('[FalseSatisfiabilityOrOptimumVerdict] Expected routable=' + exp + ', got ' + JSON.stringify(res && res.routable));
        }
        if (!exp) return;
        const b = res.onBottomLayer;
        if (!Array.isArray(b) || b.length !== n) throw new Error('[SccPolarityOrConstraintViolation] Invalid onBottomLayer');
        for (const [u, v] of same) if (b[u] !== b[v]) throw new Error('[SccPolarityOrConstraintViolation] Violated sameLayerLock');
        for (const [u, v] of opp) if (b[u] === b[v]) throw new Error('[SccPolarityOrConstraintViolation] Violated oppositeLayerLock');
        for (const [u, v] of topX) if (!b[u] && !b[v]) throw new Error('[SccPolarityOrConstraintViolation] Top short-circuit');
        for (const g of botB) {
          let c = 0;
          for (const x of g) if (b[x]) c++;
          if (c > 1) throw new Error('[SccPolarityOrConstraintViolation] Bottom choke overflow');
        }
      }

      // 0==1, topCrossing(0, 2), bottomChoke([0, 1, 3]) -> 0 and 1 CANNOT be true (would put TWO nets in [0,1,3]), so 0=false, 1=false, 2=true!
      check(4, [[0, 1]], [[2, 3]], [[0, 2]], [[0, 1, 3]], true);
      // If 2==3 instead of 2!=3, then 2=true forces 3=true, violating bottomChoke([0,1,3])? Wait: if 0=F, 1=F, 3=T, count in [0,1,3] is 1 (still ok!). Add topCrossing(0, 1) -> forces 0=T and 1=T -> count 2 in [0,1,3] -> unroutable!
      check(4, [[0, 1]], [], [[0, 1]], [[0, 1, 3]], false);

      const N = 6500;
      const same = [];
      for (let i = 0; i < N - 2; i++) same.push([i, i + 1]);
      const bundles = Array.from({ length: 5 }, (_, g) => Array.from({ length: 4800 }, (__, j) => (g * 300 + j) % (N - 1)));
      check(N, same, [[0, N - 1]], [[0, N - 1]], bundles, true);
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 5: Datacenter Dual-Rack Placement & Bottleneck Latency Minimizer (`datacenter-rack-anti-affinity-min-latency`)
  // ---------------------------------------------------------------------------
  {
    id: 'datacenter-rack-anti-affinity-min-latency',
    fnName: 'placeReplicaPairsMinLatency',
    spec: [
      'Implement `placeReplicaPairsMinLatency(numServices, rackChoices, powerPoolSingleRackGroups, crossTrafficLinks)` in JavaScript (`1 <= numServices <= 4,200`):',
      '- Each service `s` (`0 .. numServices - 1`) chooses between two distinct candidate integer rack IDs `rackChoices[s] = [rack0, rack1]` (`useSecondRack[s] === false` picks `rack0`; `true` picks `rack1`).',
      '- **Per-Rack & Power-Pool Exclusivity:** At most one service may occupy any single rack ID, AND for each rack-ID list `pool` in `powerPoolSingleRackGroups` (up to `4,000` racks sharing a breaker), **at most one** service across the entire fleet may be placed into any rack belonging to `pool`.',
      '- `crossTrafficLinks`: array of `[s1, opt1Bool, s2, opt2Bool, latencyMs]` (`latencyMs > 0` integer): if `useSecondRack[s1] === opt1Bool && useSecondRack[s2] === opt2Bool`, link latency `latencyMs` is incurred.',
      '- Find a valid placement minimizing the **maximum incurred `latencyMs`** (`0` if all link penalties can be avoided).',
      '- Return `{ feasible: boolean, minMaxLatency: number | null, useSecondRack: boolean[] | null }`.',
    ].join('\n'),
    oracleCode: `function placeReplicaPairsMinLatency(numServices, rackChoices, powerPoolSingleRackGroups, crossTrafficLinks) {
${SOLVER_CORE}
  const byRack = new Map();
  for (let s = 0; s < numServices; s++) {
    const [r0, r1] = rackChoices[s];
    let a0 = byRack.get(r0); if (!a0) { a0 = []; byRack.set(r0, a0); }
    a0.push(lit(s, false));
    let a1 = byRack.get(r1); if (!a1) { a1 = []; byRack.set(r1, a1); }
    a1.push(lit(s, true));
  }

  const poolLits = [];
  for (let p = 0; p < powerPoolSingleRackGroups.length; p++) {
    const pool = powerPoolSingleRackGroups[p];
    const lits = [];
    for (let j = 0; j < pool.length; j++) {
      const arr = byRack.get(pool[j]);
      if (arr) for (let k = 0; k < arr.length; k++) lits.push(arr[k]);
    }
    if (lits.length > 1) poolLits.push(lits);
  }

  function tryCap(maxLat) {
    const sat = makeTwoSat(numServices);
    for (const arr of byRack.values()) if (arr.length > 1) sat.addAtMostOne(arr);
    for (let p = 0; p < poolLits.length; p++) sat.addAtMostOne(poolLits[p]);
    for (let i = 0; i < crossTrafficLinks.length; i++) {
      const [s1, o1, s2, o2, lat] = crossTrafficLinks[i];
      if (lat > maxLat) {
        sat.addOr(lit(s1, o1) ^ 1, lit(s2, o2) ^ 1);
      }
    }
    return sat.solve();
  }

  const candsSet = new Set([0]);
  for (let i = 0; i < crossTrafficLinks.length; i++) candsSet.add(crossTrafficLinks[i][4]);
  const cands = Array.from(candsSet).sort((a, b) => a - b);

  if (!tryCap(cands[cands.length - 1])) {
    return { feasible: false, minMaxLatency: null, useSecondRack: null };
  }
  let lo = 0, hi = cands.length - 1, bestAns = null;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const ans = tryCap(cands[mid]);
    if (ans) {
      bestAns = ans;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  return { feasible: true, minMaxLatency: cands[lo], useSecondRack: bestAns };
}`,
    naiveCode: `function placeReplicaPairsMinLatency(numServices, rackChoices, powerPoolSingleRackGroups, crossTrafficLinks) {
  // Naive greedy rack pick without binary-search 2-SAT -> sub-optimal or false infeasible!
  const used = new Set();
  const ans = [];
  for (let s = 0; s < numServices; s++) {
    if (!used.has(rackChoices[s][0])) { used.add(rackChoices[s][0]); ans.push(false); }
    else if (!used.has(rackChoices[s][1])) { used.add(rackChoices[s][1]); ans.push(true); }
    else return { feasible: false, minMaxLatency: null, useSecondRack: null };
  }
  let mx = 0;
  for (const [s1, o1, s2, o2, lat] of crossTrafficLinks) if (ans[s1] === o1 && ans[s2] === o2 && lat > mx) mx = lat;
  return { feasible: true, minMaxLatency: mx, useSecondRack: ans };
}`,
    verifierSource: `((placeReplicaPairsMinLatency) => {
      // 3 services cycling racks [1,2], [1,3], [2,3]:
      // Greedy picks s0->1 (false), s1->3 (true), s2->2 (false) => [false, true, false], triggering latency 80!
      // Optimal picks [true, false, true] (s0->2, s1->1, s2->3) with minMaxLatency = 12!
      const r1 = placeReplicaPairsMinLatency(
        3,
        [[1, 2], [1, 3], [2, 3]],
        [],
        [[0, false, 1, true, 80], [1, false, 2, true, 12]]
      );
      if (!r1 || !r1.feasible || r1.minMaxLatency !== 12 || JSON.stringify(r1.useSecondRack) !== JSON.stringify([true, false, true])) {
        throw new Error('[FalseSatisfiabilityOrOptimumVerdict] Expected minMaxLatency=12, got ' + JSON.stringify(r1));
      }

      // Infeasible when power pool groups racks [1, 2] into capacity-1:
      const r2 = placeReplicaPairsMinLatency(3, [[1, 2], [1, 3], [2, 3]], [[1, 2]], []);
      if (!r2 || r2.feasible !== false) throw new Error('[FalseSatisfiabilityOrOptimumVerdict] Expected infeasible on power pool [1,2]');

      // Scale: 4,000 services + 3,900-rack power pool on backup racks (15 binary search iterations x 3,900-item group -> O(k^2) = 15 * 7.6M = 114M clauses -> TIMEOUT!)
      const N = 4000;
      const choices = Array.from({ length: N }, (_, i) => [i, 20000 + i]);
      const pool = Array.from({ length: 3900 }, (_, i) => 20000 + i);
      const links = Array.from({ length: 20 }, (_, k) => [k, false, k + 1, false, (k + 1) * 5]);
      // Only 1 service among 0..3899 can escape to backup rack (avoiding at most 2 adjacent links!), so max remaining link among 0..19 is 19*5 = 95? Wait:
      // Link k=19 is [19, false, 20, false, 100]! Moving s20 (or s19) to backup rack breaks link 19 (100) AND link 18 (95) if s19 moves to backup!
      // Wait: if s19 moves to backup (true), BOTH link 18 ([18,F,19,F,95]) AND link 19 ([19,F,20,F,100]) are avoided, leaving link 17 ([17,F,18,F,90]) as max = 90!!
      const r3 = placeReplicaPairsMinLatency(N, choices, [pool], links);
      if (!r3 || !r3.feasible || r3.minMaxLatency !== 90) {
        throw new Error('[FalseSatisfiabilityOrOptimumVerdict] Scale datacenter expected minMaxLatency=90, got ' + JSON.stringify(r3 && r3.minMaxLatency));
      }
      return true;
    })`,
  },
];
