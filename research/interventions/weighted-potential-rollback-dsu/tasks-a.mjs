export const TASKS_A = [
  // ---------------------------------------------------------------------------
  // Task 1: Speculative Bipartite / 2-Coloring Conflict & Backtracking Solver (`bipartite-2sat-speculative-brancher`)
  // ---------------------------------------------------------------------------
  {
    id: 'bipartite-2sat-speculative-brancher',
    fnName: 'createBipartiteConflictSolver',
    spec: [
      'Implement `createBipartiteConflictSolver(numVars)` in JavaScript managing binary parity constraints (`SAME` vs `DIFFERENT`) across 0-based variables `0 .. numVars - 1` (`numVars <= 35,000`).',
      'Expose six methods capable of processing `45,000+` interleaved assertions, queries, and nested checkpoint rollbacks:',
      '- `assertRelation(u, v, mustDiffer)`: `mustDiffer` is boolean (`false` means `color[u] === color[v]`, `true` means `color[u] !== color[v]`). If `u` and `v` are already connected with the opposite parity, increment `rejectedCount` (without merging or corrupting existing relations) and return `false`; otherwise record the constraint and return `true`.',
      '- `queryRelation(u, v)`: read-only query returning `"SAME"`, `"DIFFERENT"`, or `"UNCONSTRAINED"` (must never mutate unlogged state or corrupt active checkpoints).',
      '- `componentCount()`: returns the current number of connected variable components.',
      '- `rejectedAssertions()`: returns the current `rejectedCount` of contradictory assertions.',
      '- `checkpoint()`: returns an integer checkpoint handle capturing current state.',
      '- `rollback(cp)`: restores exact component memberships, parities, `componentCount()`, and `rejectedAssertions()` to checkpoint `cp` (supporting nested rollbacks).',
    ].join('\n'),
    oracleCode: `function createBipartiteConflictSolver(numVars) {
  const parent = new Int32Array(numVars);
  const size = new Int32Array(numVars);
  const parity = new Uint8Array(numVars);
  for (let i = 0; i < numVars; i++) { parent[i] = i; size[i] = 1; }

  let comps = numVars;
  let rejected = 0;
  const undo = [];
  const snaps = [];

  function find(x) {
    let c = x, p = 0;
    while (parent[c] !== c) {
      p = p ^ parity[c];
      c = parent[c];
    }
    return [c, p];
  }

  return {
    assertRelation(u, v, mustDiffer) {
      const bit = mustDiffer ? 1 : 0;
      let [ru, pu] = find(u);
      let [rv, pv] = find(v);
      if (ru === rv) {
        if ((pu ^ pv) !== bit) {
          rejected = rejected + 1;
          return false;
        }
        return true;
      }
      if (size[ru] < size[rv]) {
        const tr = ru; ru = rv; rv = tr;
        const tp = pu; pu = pv; pv = tp;
      }
      undo.push([rv, ru, size[ru]]);
      parent[rv] = ru;
      parity[rv] = pu ^ pv ^ bit;
      size[ru] = size[ru] + size[rv];
      comps = comps - 1;
      return true;
    },
    queryRelation(u, v) {
      const [ru, pu] = find(u);
      const [rv, pv] = find(v);
      if (ru !== rv) return 'UNCONSTRAINED';
      return (pu ^ pv) === 1 ? 'DIFFERENT' : 'SAME';
    },
    componentCount() { return comps; },
    rejectedAssertions() { return rejected; },
    checkpoint() {
      const id = snaps.length;
      snaps.push([undo.length, comps, rejected]);
      return id;
    },
    rollback(cp) {
      const [targetLen, prevComps, prevRej] = snaps[cp];
      snaps.length = cp + 1;
      while (undo.length > targetLen) {
        const [child, par, prevSz] = undo.pop();
        parent[child] = child;
        parity[child] = 0;
        size[par] = prevSz;
      }
      comps = prevComps;
      rejected = prevRej;
    },
  };
}`,
    naiveCode: `function createBipartiteConflictSolver(numVars) {
  const parent = new Int32Array(numVars);
  const parity = new Uint8Array(numVars);
  for (let i = 0; i < numVars; i++) parent[i] = i;
  let comps = numVars, rejected = 0;
  const undo = [], snaps = [];
  function find(x) {
    if (parent[x] === x) return [x, 0];
    const [r, p] = find(parent[x]);
    parent[x] = r; // BUG: destructive path compression corrupts rollback!
    parity[x] ^= p;
    return [r, parity[x]];
  }
  return {
    assertRelation(u, v, d) {
      const b = d ? 1 : 0;
      const [ru, pu] = find(u), [rv, pv] = find(v);
      if (ru === rv) { if ((pu ^ pv) !== b) { rejected++; return false; } return true; }
      undo.push(rv); parent[rv] = ru; parity[rv] = pu ^ pv ^ b; comps--; return true;
    },
    queryRelation(u, v) {
      const [ru, pu] = find(u), [rv, pv] = find(v);
      return ru !== rv ? 'UNCONSTRAINED' : ((pu ^ pv) ? 'DIFFERENT' : 'SAME');
    },
    componentCount() { return comps; },
    rejectedAssertions() { return rejected; },
    checkpoint() { snaps.push([undo.length, comps, rejected]); return snaps.length - 1; },
    rollback(cp) {
      const [len, c, r] = snaps[cp];
      while (undo.length > len) { const ch = undo.pop(); parent[ch] = ch; parity[ch] = 0; }
      comps = c; rejected = r;
    },
  };
}`,
    verifierSource: `((createBipartiteConflictSolver) => {
      const s = createBipartiteConflictSolver(8);
      s.assertRelation(0, 1, true);
      s.assertRelation(2, 3, true);
      const cp1 = s.checkpoint();
      s.assertRelation(1, 3, true); // 0!=1, 2!=3, 1!=3 => 0!=2 ('DIFFERENT'), 0==3 ('SAME')!
      if (s.queryRelation(1, 3) !== 'DIFFERENT' ||
          s.queryRelation(0, 2) !== 'DIFFERENT' || s.queryRelation(0, 3) !== 'SAME' || s.componentCount() !== 5) {
        throw new Error('[NonRootPotentialSpliceBug] Non-root bipartite splice failed');
      }
      const cp2 = s.checkpoint();
      if (s.assertRelation(0, 2, false) !== false || s.rejectedAssertions() !== 1) {
        throw new Error('[ComponentAggregateOrConflictRollbackBug] Odd-cycle rejection failed');
      }
      s.rollback(cp2);
      if (s.rejectedAssertions() !== 0) {
        throw new Error('[ComponentAggregateOrConflictRollbackBug] rejectedAssertions not restored on rollback');
      }
      s.rollback(cp1);
      if (s.queryRelation(0, 1) !== 'DIFFERENT' || s.queryRelation(2, 3) !== 'DIFFERENT' ||
          s.queryRelation(0, 3) !== 'UNCONSTRAINED' || s.componentCount() !== 6) {
        throw new Error('[PathCompressionRollbackCorruption] Path compression leaked across rollback');
      }

      // Scale gate: N = 35,000, Q = 45,000 adversarial deep-leaf queries!
      const N = 35000, Q = 45000;
      const big = createBipartiteConflictSolver(N);
      for (let i = 0; i < N - 1; i++) big.assertRelation(i + 1, i, (i & 1) === 0);
      let cnt = 0;
      for (let q = 0; q < Q; q++) {
        if (big.queryRelation(q & 511, N - 1) === 'DIFFERENT') cnt++;
      }
      if (cnt <= 0) throw new Error('[NonRootPotentialSpliceBug] Scale parity failed');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 2: Exact Integer Clock-Skew Savepoint Calibrator (`clock-skew-offset-savepoint-calibrator`)
  // ---------------------------------------------------------------------------
  {
    id: 'clock-skew-offset-savepoint-calibrator',
    fnName: 'createClockOffsetReconciler',
    spec: [
      'Implement `createClockOffsetReconciler(numClocks)` in JavaScript managing exact integer microsecond clock offsets across 0-based clocks `0 .. numClocks - 1` (`numClocks <= 35,000`).',
      'Expose six methods capable of handling `45,000+` interleaved links, offset queries, and nested rollbacks:',
      '- `linkClocks(clockA, clockB, offsetUs)`: asserts `ts[clockB] - ts[clockA] === offsetUs` (signed safe integer). If `clockA` and `clockB` are already connected with a different implied offset, increment `conflictCount` without modifying potentials and return `false`; otherwise record the link and return `true`.',
      '- `relativeOffset(clockA, clockB)`: read-only query returning `ts[clockB] - ts[clockA]` if connected, or `null` if disconnected.',
      '- `clusterSize(clock)`: returns the number of clocks currently connected to `clock`.',
      '- `conflictCount()`: returns active contradictory link count.',
      '- `checkpoint()` / `rollback(cp)`: saves and restores exact cluster memberships, offsets, `clusterSize`, and `conflictCount()` across nested checkpoints.',
    ].join('\n'),
    oracleCode: `function createClockOffsetReconciler(numClocks) {
  const parent = new Int32Array(numClocks);
  const size = new Int32Array(numClocks);
  const pot = new Float64Array(numClocks);
  for (let i = 0; i < numClocks; i++) { parent[i] = i; size[i] = 1; }

  let conflicts = 0;
  const undo = [];
  const snaps = [];

  function find(x) {
    let c = x, acc = 0;
    while (parent[c] !== c) {
      acc = acc + pot[c];
      c = parent[c];
    }
    return [c, acc];
  }

  return {
    linkClocks(clockA, clockB, offsetUs) {
      let [ra, pa] = find(clockA);
      let [rb, pb] = find(clockB);
      if (ra === rb) {
        if (pb - pa !== offsetUs) {
          conflicts = conflicts + 1;
          return false;
        }
        return true;
      }
      if (size[ra] >= size[rb]) {
        undo.push([rb, ra, size[ra]]);
        parent[rb] = ra;
        pot[rb] = pa + offsetUs - pb;
        size[ra] = size[ra] + size[rb];
      } else {
        undo.push([ra, rb, size[rb]]);
        parent[ra] = rb;
        pot[ra] = pb - offsetUs - pa;
        size[rb] = size[rb] + size[ra];
      }
      return true;
    },
    relativeOffset(clockA, clockB) {
      const [ra, pa] = find(clockA);
      const [rb, pb] = find(clockB);
      if (ra !== rb) return null;
      return pb - pa;
    },
    clusterSize(clock) {
      const [r] = find(clock);
      return size[r];
    },
    conflictCount() { return conflicts; },
    checkpoint() {
      const id = snaps.length;
      snaps.push([undo.length, conflicts]);
      return id;
    },
    rollback(cp) {
      const [len, prevConf] = snaps[cp];
      snaps.length = cp + 1;
      while (undo.length > len) {
        const [child, par, prevSz] = undo.pop();
        parent[child] = child;
        pot[child] = 0;
        size[par] = prevSz;
      }
      conflicts = prevConf;
    },
  };
}`,
    naiveCode: `function createClockOffsetReconciler(numClocks) {
  const parent = new Int32Array(numClocks);
  const size = new Int32Array(numClocks).fill(1);
  const pot = new Float64Array(numClocks);
  for (let i = 0; i < numClocks; i++) parent[i] = i;
  let conflicts = 0;
  const undo = [], snaps = [];
  function find(x) {
    let c = x, acc = 0;
    while (parent[c] !== c) { acc += pot[c]; c = parent[c]; }
    return [c, acc];
  }
  return {
    linkClocks(a, b, w) {
      const [ra, pa] = find(a), [rb, pb] = find(b);
      if (ra === rb) { if (pb - pa !== w) { conflicts++; return false; } return true; }
      undo.push([rb, ra, size[ra]]);
      parent[rb] = ra; pot[rb] = w; // BUG: ignores pa and pb on non-root splice + no union-by-size!
      size[ra] += size[rb];
      return true;
    },
    relativeOffset(a, b) { const [ra, pa] = find(a), [rb, pb] = find(b); return ra !== rb ? null : pb - pa; },
    clusterSize(c) { return size[find(c)[0]]; },
    conflictCount() { return conflicts; },
    checkpoint() { snaps.push([undo.length, conflicts]); return snaps.length - 1; },
    rollback(cp) {
      const [l, c] = snaps[cp];
      while (undo.length > l) { const [ch, p, sz] = undo.pop(); parent[ch] = ch; pot[ch] = 0; size[p] = sz; }
      conflicts = c;
    },
  };
}`,
    verifierSource: `((createClockOffsetReconciler) => {
      const rec = createClockOffsetReconciler(10);
      rec.linkClocks(0, 1, 150);
      rec.linkClocks(2, 3, -40);
      const cp1 = rec.checkpoint();
      rec.linkClocks(1, 3, 500); // (ts2 - 40) - (ts0 + 150) = 500 => ts2 - ts0 = 690!
      if (rec.relativeOffset(1, 3) !== 500 ||
          rec.relativeOffset(0, 2) !== 690 || rec.relativeOffset(2, 0) !== -690 || rec.clusterSize(3) !== 4) {
        throw new Error('[NonRootPotentialSpliceBug] Expected 0->2 offset 690, got ' + rec.relativeOffset(0, 2));
      }
      if (rec.relativeOffset(0, 3) !== 650) throw new Error('[NonRootPotentialSpliceBug] Expected 650');
      const cp2 = rec.checkpoint();
      if (rec.linkClocks(0, 2, 700) !== false || rec.conflictCount() !== 1) {
        throw new Error('[ComponentAggregateOrConflictRollbackBug] Conflict detection failed');
      }
      rec.rollback(cp2);
      if (rec.conflictCount() !== 0) throw new Error('[ComponentAggregateOrConflictRollbackBug] conflictCount rollback failed');
      rec.rollback(cp1);
      if (rec.relativeOffset(0, 1) !== 150 || rec.relativeOffset(2, 3) !== -40 ||
          rec.relativeOffset(0, 3) !== null || rec.clusterSize(0) !== 2) {
        throw new Error('[PathCompressionRollbackCorruption] Rollback cp1 leaked state');
      }

      const N = 35000, Q = 45000;
      const big = createClockOffsetReconciler(N);
      for (let i = 0; i < N - 1; i++) big.linkClocks(i + 1, i, 3);
      let s = 0;
      for (let q = 0; q < Q; q++) s += big.relativeOffset(q & 511, N - 1);
      if (!Number.isFinite(s)) throw new Error('[NonRootPotentialSpliceBug] Scale failed');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 3: Mechanical Signed Gear-Train Angular-Velocity Ratio Backtracker (`signed-gear-train-ratio-backtracker`)
  // ---------------------------------------------------------------------------
  {
    id: 'signed-gear-train-ratio-backtracker',
    fnName: 'createGearTrainVerifier',
    spec: [
      'Implement `createGearTrainVerifier(numGears)` in JavaScript verifying non-zero signed angular-velocity ratios across 0-based gears `0 .. numGears - 1` (`numGears <= 35,000`).',
      'Expose five methods capable of sustaining `45,000+` interleaved gear meshes, queries, and rollbacks:',
      '- `meshGears(gearU, gearV, teethU, teethV, coupling)`: `teethU, teethV >= 1` integers; `coupling` is `"EXTERNAL"` (`omega[gearV] / omega[gearU] === -(teethU / teethV)`, reversing spin direction) or `"BELT"` (`omega[gearV] / omega[gearU] === +(teethU / teethV)`, preserving spin direction). All gears rotate at non-zero speed, so if `gearU` and `gearV` are already connected and their existing ratio differs from the new ratio in sign or by relative error `> 1e-7`, increment `jamCount` without merging and return `false`; otherwise record the mesh and return `true`.',
      '- `velocityRatio(gearU, gearV)`: read-only query returning `omega[gearV] / omega[gearU]` (signed float) if connected, or `null` if disconnected.',
      '- `jamAttempts()`: returns active `jamCount`.',
      '- `checkpoint()` / `rollback(cp)`: saves and restores exact gear-train connectivity, signed velocity ratios, and `jamAttempts()` across nested checkpoints.',
    ].join('\n'),
    oracleCode: `function createGearTrainVerifier(numGears) {
  const parent = new Int32Array(numGears);
  const size = new Int32Array(numGears);
  const logMag = new Float64Array(numGears);
  const signBit = new Uint8Array(numGears);
  for (let i = 0; i < numGears; i++) { parent[i] = i; size[i] = 1; }

  let jams = 0;
  const undo = [];
  const snaps = [];

  function find(x) {
    let c = x, lm = 0, sb = 0;
    while (parent[c] !== c) {
      lm = lm + logMag[c];
      sb = sb ^ signBit[c];
      c = parent[c];
    }
    return [c, lm, sb];
  }

  return {
    meshGears(gearU, gearV, teethU, teethV, coupling) {
      const wLog = Math.log(teethU / teethV);
      const wSign = coupling === 'EXTERNAL' ? 1 : 0;
      let [ru, lu, su] = find(gearU);
      let [rv, lv, sv] = find(gearV);
      if (ru === rv) {
        if ((su ^ sv) !== wSign || Math.abs((lv - lu) - wLog) > 1e-7) {
          jams = jams + 1;
          return false;
        }
        return true;
      }
      if (size[ru] >= size[rv]) {
        undo.push([rv, ru, size[ru]]);
        parent[rv] = ru;
        logMag[rv] = lu + wLog - lv;
        signBit[rv] = su ^ sv ^ wSign;
        size[ru] = size[ru] + size[rv];
      } else {
        undo.push([raSwap(ru), rv, size[rv]]);
        parent[ru] = rv;
        logMag[ru] = lv - wLog - lu;
        signBit[ru] = su ^ sv ^ wSign;
        size[rv] = size[rv] + size[ru];
      }
      return true;
    },
    velocityRatio(gearU, gearV) {
      const [ru, lu, su] = find(gearU);
      const [rv, lv, sv] = find(gearV);
      if (ru !== rv) return null;
      const mag = Math.exp(lv - lu);
      return (su ^ sv) === 1 ? -mag : mag;
    },
    jamAttempts() { return jams; },
    checkpoint() {
      const id = snaps.length;
      snaps.push([undo.length, jams]);
      return id;
    },
    rollback(cp) {
      const [len, prevJams] = snaps[cp];
      snaps.length = cp + 1;
      while (undo.length > len) {
        const [child, par, prevSz] = undo.pop();
        parent[child] = child;
        logMag[child] = 0;
        signBit[child] = 0;
        size[par] = prevSz;
      }
      jams = prevJams;
    },
  };
  function raSwap(x) { return x; }
}`,
    naiveCode: `function createGearTrainVerifier(numGears) {
  const parent = new Int32Array(numGears);
  const ratio = new Float64Array(numGears).fill(1);
  for (let i = 0; i < numGears; i++) parent[i] = i;
  let jams = 0;
  const undo = [], snaps = [];
  function find(x) {
    if (parent[x] === x) return [x, 1];
    const [r, p] = find(parent[x]);
    parent[x] = r; ratio[x] *= p;
    return [r, ratio[x]];
  }
  return {
    meshGears(u, v, tu, tv, c) {
      const r = (c === 'EXTERNAL' ? -1 : 1) * (tu / tv);
      const [ru, pu] = find(u), [rv, pv] = find(v);
      if (ru === rv) { if (Math.abs(pv / pu - r) > 1e-6) { jams++; return false; } return true; }
      undo.push(rv); parent[rv] = ru; ratio[rv] = (pu * r) / pv; return true;
    },
    velocityRatio(u, v) { const [ru, pu] = find(u), [rv, pv] = find(v); return ru !== rv ? null : pv / pu; },
    jamAttempts() { return jams; },
    checkpoint() { snaps.push([undo.length, jams]); return snaps.length - 1; },
    rollback(cp) { const [l, j] = snaps[cp]; while (undo.length > l) { const ch = undo.pop(); parent[ch] = ch; ratio[ch] = 1; } jams = j; },
  };
}`,
    verifierSource: `((createGearTrainVerifier) => {
      const g = createGearTrainVerifier(8);
      // 0 -> 1 EXTERNAL 20:40 => w1/w0 = -0.5; 2 -> 3 BELT 30:10 => w3/w2 = +3.0
      g.meshGears(0, 1, 20, 40, 'EXTERNAL');
      g.meshGears(2, 3, 30, 10, 'BELT');
      const cp1 = g.checkpoint();
      // Mesh non-roots 1 -> 3 EXTERNAL 60:20 => w3/w1 = -3.0 => (3*w2)/(-0.5*w0) = -3 => w2/w0 = +0.5!
      g.meshGears(1, 3, 60, 20, 'EXTERNAL');
      if (!(Math.abs(g.velocityRatio(1, 3) + 3) <= 1e-7) ||
          Math.abs(g.velocityRatio(0, 2) - 0.5) > 1e-7 || Math.abs(g.velocityRatio(0, 3) - 1.5) > 1e-7) {
        throw new Error('[NonRootPotentialSpliceBug] Gear non-root ratio wrong: ' + g.velocityRatio(0, 2));
      }
      // Odd 3-gear external 1:1 triangle jams (-1 * -1 * -1 = -1 != +1)!
      const cp2 = g.checkpoint();
      g.meshGears(4, 5, 15, 15, 'EXTERNAL');
      g.meshGears(5, 6, 15, 15, 'EXTERNAL');
      if (g.meshGears(6, 4, 15, 15, 'EXTERNAL') !== false || g.jamAttempts() !== 1) {
        throw new Error('[ComponentAggregateOrConflictRollbackBug] 3-gear external triangle must jam');
      }
      g.rollback(cp2);
      if (g.jamAttempts() !== 0) throw new Error('[ComponentAggregateOrConflictRollbackBug] jamAttempts rollback failed');
      g.rollback(cp1);
      if (!(Math.abs(g.velocityRatio(0, 1) + 0.5) <= 1e-7) || !(Math.abs(g.velocityRatio(2, 3) - 3) <= 1e-7) ||
          g.velocityRatio(0, 3) !== null) {
        throw new Error('[PathCompressionRollbackCorruption] Gear rollback leaked path compression');
      }

      const N = 35000, Q = 45000;
      const big = createGearTrainVerifier(N);
      for (let i = 0; i < N - 1; i++) big.meshGears(i + 1, i, 20, 20, (i & 1) ? 'EXTERNAL' : 'BELT');
      let acc = 0;
      for (let q = 0; q < Q; q++) acc += big.velocityRatio(q & 511, N - 1);
      if (!Number.isFinite(acc)) throw new Error('[NonRootPotentialSpliceBug] Scale gear ratio NaN/Inf');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 4: Pegged Multi-Currency FX Cross-Rate & Deal Sandbox (`fx-peg-parity-deal-sandbox`)
  // ---------------------------------------------------------------------------
  {
    id: 'fx-peg-parity-deal-sandbox',
    fnName: 'createFxPegSandbox',
    spec: [
      'Implement `createFxPegSandbox(numCurrencies)` in JavaScript managing speculative fixed-exchange-rate pegs across 0-based currencies `0 .. numCurrencies - 1` (`numCurrencies <= 35,000`).',
      'Expose six methods capable of handling `45,000+` interleaved pegs, cross-rate queries, and nested rollbacks:',
      '- `pinPegRate(baseId, quoteId, rate)`: `rate > 0` finite float asserting `rate(baseId -> quoteId) === val[quoteId] / val[baseId] === rate`. If already connected and the implied cross rate differs from `rate` by relative error `Math.abs(implied - rate) / rate > 1e-7`, increment `arbitrageConflicts` without merging and return `false`; otherwise record the peg and return `true`.',
      '- `impliedCrossRate(baseId, quoteId)`: read-only query returning `val[quoteId] / val[baseId]` if connected (`1` when `baseId === quoteId`), or `null` if disconnected.',
      '- `islandCount()`: returns current number of disconnected currency bloc components.',
      '- `arbitrageConflicts()`: returns active conflict count.',
      '- `checkpoint()` / `rollback(cp)`: saves and restores exact bloc connectivity, cross rates, `islandCount()`, and `arbitrageConflicts()`.',
    ].join('\n'),
    oracleCode: `function createFxPegSandbox(numCurrencies) {
  const parent = new Int32Array(numCurrencies);
  const size = new Int32Array(numCurrencies);
  const logPot = new Float64Array(numCurrencies);
  for (let i = 0; i < numCurrencies; i++) { parent[i] = i; size[i] = 1; }

  let islands = numCurrencies;
  let conflicts = 0;
  const undo = [];
  const snaps = [];

  function find(x) {
    let c = x, acc = 0;
    while (parent[c] !== c) {
      acc = acc + logPot[c];
      c = parent[c];
    }
    return [c, acc];
  }

  return {
    pinPegRate(baseId, quoteId, rate) {
      const w = Math.log(rate);
      let [rb, pb] = find(baseId);
      let [rq, pq] = find(quoteId);
      if (rb === rq) {
        const implied = Math.exp(pq - pb);
        if (Math.abs(implied - rate) / rate > 1e-7) {
          conflicts = conflicts + 1;
          return false;
        }
        return true;
      }
      if (size[rb] >= size[rq]) {
        undo.push([rq, rb, size[rb]]);
        parent[rq] = rb;
        logPot[rq] = pb + w - pq;
        size[rb] = size[rb] + size[rq];
      } else {
        undo.push([rb, rq, size[rq]]);
        parent[rb] = rq;
        logPot[rb] = pq - w - pb;
        size[rq] = size[rq] + size[rb];
      }
      islands = islands - 1;
      return true;
    },
    impliedCrossRate(baseId, quoteId) {
      const [rb, pb] = find(baseId);
      const [rq, pq] = find(quoteId);
      if (rb !== rq) return null;
      return Math.exp(pq - pb);
    },
    islandCount() { return islands; },
    arbitrageConflicts() { return conflicts; },
    checkpoint() {
      const id = snaps.length;
      snaps.push([undo.length, islands, conflicts]);
      return id;
    },
    rollback(cp) {
      const [len, prevIsl, prevConf] = snaps[cp];
      snaps.length = cp + 1;
      while (undo.length > len) {
        const [child, par, prevSz] = undo.pop();
        parent[child] = child;
        logPot[child] = 0;
        size[par] = prevSz;
      }
      islands = prevIsl;
      conflicts = prevConf;
    },
  };
}`,
    naiveCode: `function createFxPegSandbox(numCurrencies) {
  const parent = new Int32Array(numCurrencies);
  const lp = new Float64Array(numCurrencies);
  for (let i = 0; i < numCurrencies; i++) parent[i] = i;
  let islands = numCurrencies, conflicts = 0;
  const undo = [], snaps = [];
  function find(x) {
    let c = x, acc = 0;
    while (parent[c] !== c) { acc += lp[c]; c = parent[c]; }
    return [c, acc];
  }
  return {
    pinPegRate(b, q, r) {
      const w = Math.log(r);
      const [rb, pb] = find(b), [rq, pq] = find(q);
      if (rb === rq) { if (Math.abs(Math.exp(pq - pb) - r) / r > 1e-7) { conflicts++; return false; } return true; }
      undo.push(rq); parent[rq] = rb; lp[rq] = pb + w - pq; islands--; // BUG: no union-by-size -> O(N) chain timeout!
      return true;
    },
    impliedCrossRate(b, q) { const [rb, pb] = find(b), [rq, pq] = find(q); return rb !== rq ? null : Math.exp(pq - pb); },
    islandCount() { return islands; },
    arbitrageConflicts() { return conflicts; },
    checkpoint() { snaps.push([undo.length, islands, conflicts]); return snaps.length - 1; },
    rollback(cp) { const [l, i, c] = snaps[cp]; while (undo.length > l) { const ch = undo.pop(); parent[ch] = ch; lp[ch] = 0; } islands = i; conflicts = c; },
  };
}`,
    verifierSource: `((createFxPegSandbox) => {
      const fx = createFxPegSandbox(6);
      fx.pinPegRate(0, 1, 2.0);
      fx.pinPegRate(2, 3, 4.0);
      const cp1 = fx.checkpoint();
      fx.pinPegRate(1, 3, 10.0); // (4*v2) / (2*v0) = 10 => v2/v0 = 5.0!
      if (!(Math.abs(fx.impliedCrossRate(1, 3) - 10) <= 1e-7) ||
          Math.abs(fx.impliedCrossRate(0, 2) - 5.0) > 1e-7 || Math.abs(fx.impliedCrossRate(0, 3) - 20.0) > 1e-7 || fx.islandCount() !== 3) {
        throw new Error('[NonRootPotentialSpliceBug] FX non-root cross rate failed');
      }
      const cp2 = fx.checkpoint();
      if (fx.pinPegRate(0, 2, 5.5) !== false || fx.arbitrageConflicts() !== 1) {
        throw new Error('[ComponentAggregateOrConflictRollbackBug] FX arbitrage conflict missed');
      }
      fx.rollback(cp2);
      fx.rollback(cp1);
      if (!(Math.abs(fx.impliedCrossRate(0, 1) - 2) <= 1e-7) || !(Math.abs(fx.impliedCrossRate(2, 3) - 4) <= 1e-7) ||
          fx.impliedCrossRate(0, 3) !== null || fx.islandCount() !== 4 || fx.arbitrageConflicts() !== 0) {
        throw new Error('[PathCompressionRollbackCorruption] FX rollback leaked state');
      }

      const N = 35000, Q = 45000;
      const big = createFxPegSandbox(N);
      for (let i = 0; i < N - 1; i++) big.pinPegRate(i + 1, i, 1.0001);
      let s = 0;
      for (let q = 0; q < Q; q++) s += big.impliedCrossRate(q & 511, N - 1);
      if (!Number.isFinite(s)) throw new Error('[NonRootPotentialSpliceBug] Scale FX failed');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 5: Incremental 30-Bit GF(2) XOR Linear-System Backtracker (`gf2-bitmask-xor-system-backtracker`)
  // ---------------------------------------------------------------------------
  {
    id: 'gf2-bitmask-xor-system-backtracker',
    fnName: 'createXorEquationSolver',
    spec: [
      'Implement `createXorEquationSolver(numVars)` in JavaScript solving incremental 30-bit unsigned bitwise XOR equations across 0-based variables `0 .. numVars - 1` (`numVars <= 35,000`).',
      'Expose six methods capable of handling `45,000+` interleaved equations, deductions, and nested checkpoint rollbacks:',
      '- `assertXor(u, v, mask30)`: `0 <= mask30 < 1073741824` (`2^30`) integer asserting `(X[u] ^ X[v]) === mask30`. If `u` and `v` are already linked with a different XOR value, increment `contradictions` without mutating basis state and return `false`; otherwise record the equation and return `true`.',
      '- `deduceXor(u, v)`: read-only query returning the exact deduced integer `(X[u] ^ X[v])` (`0 <= val < 2^30`) if `X[u] ^ X[v]` is uniquely determined by active equations (`0` when `u === v`), or `null` if undetermined.',
      '- `freeDegreesOfFreedom()`: returns the number of free `GF(2)` variable degrees of freedom (equal to the current number of connected components).',
      '- `contradictions()`: returns active contradiction count.',
      '- `checkpoint()` / `rollback(cp)`: saves and restores exact equivalence classes, XOR potentials, `freeDegreesOfFreedom()`, and `contradictions()`.',
    ].join('\n'),
    oracleCode: `function createXorEquationSolver(numVars) {
  const parent = new Int32Array(numVars);
  const size = new Int32Array(numVars);
  const xorPot = new Int32Array(numVars);
  for (let i = 0; i < numVars; i++) { parent[i] = i; size[i] = 1; }

  let dof = numVars;
  let contra = 0;
  const undo = [];
  const snaps = [];

  function find(x) {
    let c = x, acc = 0;
    while (parent[c] !== c) {
      acc = acc ^ xorPot[c];
      c = parent[c];
    }
    return [c, acc];
  }

  return {
    assertXor(u, v, mask30) {
      let [ru, pu] = find(u);
      let [rv, pv] = find(v);
      if (ru === rv) {
        if ((pu ^ pv) !== mask30) {
          contra = contra + 1;
          return false;
        }
        return true;
      }
      if (size[ru] < size[rv]) {
        const tr = ru; ru = rv; rv = tr;
      }
      undo.push([rv, ru, size[ru]]);
      parent[rv] = ru;
      xorPot[rv] = pu ^ pv ^ mask30;
      size[ru] = size[ru] + size[rv];
      dof = dof - 1;
      return true;
    },
    deduceXor(u, v) {
      const [ru, pu] = find(u);
      const [rv, pv] = find(v);
      if (ru !== rv) return null;
      return pu ^ pv;
    },
    freeDegreesOfFreedom() { return dof; },
    contradictions() { return contra; },
    checkpoint() {
      const id = snaps.length;
      snaps.push([undo.length, dof, contra]);
      return id;
    },
    rollback(cp) {
      const [len, prevDof, prevCon] = snaps[cp];
      snaps.length = cp + 1;
      while (undo.length > len) {
        const [child, par, prevSz] = undo.pop();
        parent[child] = child;
        xorPot[child] = 0;
        size[par] = prevSz;
      }
      dof = prevDof;
      contra = prevCon;
    },
  };
}`,
    naiveCode: `function createXorEquationSolver(numVars) {
  const parent = new Int32Array(numVars);
  const xp = new Int32Array(numVars);
  for (let i = 0; i < numVars; i++) parent[i] = i;
  let dof = numVars, contra = 0;
  const undo = [], snaps = [];
  function find(x) {
    if (parent[x] === x) return [x, 0];
    const [r, p] = find(parent[x]);
    parent[x] = r; xp[x] ^= p;
    return [r, xp[x]];
  }
  return {
    assertXor(u, v, m) {
      const [ru, pu] = find(u), [rv, pv] = find(v);
      if (ru === rv) { if ((pu ^ pv) !== m) { contra++; return false; } return true; }
      undo.push(rv); parent[rv] = ru; xp[rv] = pu ^ pv ^ m; dof--; return true;
    },
    deduceXor(u, v) { const [ru, pu] = find(u), [rv, pv] = find(v); return ru !== rv ? null : (pu ^ pv); },
    freeDegreesOfFreedom() { return dof; },
    contradictions() { return contra; },
    checkpoint() { snaps.push([undo.length, dof, contra]); return snaps.length - 1; },
    rollback(cp) { const [l, d, c] = snaps[cp]; while (undo.length > l) { const ch = undo.pop(); parent[ch] = ch; xp[ch] = 0; } dof = d; contra = c; },
  };
}`,
    verifierSource: `((createXorEquationSolver) => {
      const solver = createXorEquationSolver(8);
      solver.assertXor(0, 1, 0x123456);
      solver.assertXor(2, 3, 0x055555);
      const cp1 = solver.checkpoint();
      solver.assertXor(1, 3, 0x300001);
      const exp02 = 0x123456 ^ 0x055555 ^ 0x300001;
      if (solver.deduceXor(1, 3) !== 0x300001 ||
          solver.deduceXor(0, 2) !== exp02 || solver.deduceXor(0, 3) !== (0x123456 ^ 0x300001) || solver.freeDegreesOfFreedom() !== 5) {
        throw new Error('[NonRootPotentialSpliceBug] GF(2) XOR deduction wrong');
      }
      if (solver.assertXor(0, 0, 1) !== false || solver.contradictions() !== 1) {
        throw new Error('[ComponentAggregateOrConflictRollbackBug] Self-XOR 1 must contradict');
      }
      solver.rollback(cp1);
      if (solver.deduceXor(0, 1) !== 0x123456 || solver.deduceXor(2, 3) !== 0x055555 ||
          solver.deduceXor(0, 3) !== null || solver.contradictions() !== 0 || solver.freeDegreesOfFreedom() !== 6) {
        throw new Error('[PathCompressionRollbackCorruption] XOR rollback corrupted');
      }

      const N = 35000, Q = 45000;
      const big = createXorEquationSolver(N);
      for (let i = 0; i < N - 1; i++) big.assertXor(i + 1, i, (i * 2654435761) & 0x3fffffff);
      let chk = 0;
      for (let q = 0; q < Q; q++) chk ^= big.deduceXor(q & 511, N - 1);
      if (!Number.isInteger(chk)) throw new Error('[NonRootPotentialSpliceBug] Scale XOR failed');
      return true;
    })`,
  },
];
