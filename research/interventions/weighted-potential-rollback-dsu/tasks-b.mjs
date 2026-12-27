export const TASKS_B = [
  // ---------------------------------------------------------------------------
  // Task 6: Hindley-Milner Type Equivalence, Rank-Shift & Tag Monoid Unifier (`hindley-milner-type-unifier-monoid-undo`)
  // ---------------------------------------------------------------------------
  {
    id: 'hindley-milner-type-unifier-monoid-undo',
    fnName: 'createTypeClassUnifier',
    spec: [
      'Implement `createTypeClassUnifier(initialNodes)` in JavaScript for backtracking polymorphic type inference (`initialNodes`: array of `N <= 35,000` objects `{ kindTag: number | null, complexity: number }`, `complexity >= 1` integer).',
      'Expose five methods capable of sustaining `45,000+` interleaved unifications, constructor bindings, queries, and rollbacks:',
      '- `unifyTypes(u, v, levelShift)`: asserts `level[v] - level[u] === levelShift` AND unifies the equivalence classes of `u` and `v`. Rejection rules (increment `typeErrors` and return `false` without mutating any equivalence class):',
      '  * `u` and `v` are already in the same equivalence class with `level[v] - level[u] !== levelShift`; OR',
      '  * `u` and `v` are in different equivalence classes whose active `kindTag`s are BOTH non-null and unequal (`tagU !== tagV`).',
      '  Otherwise merge the classes (adopting whichever `kindTag` is non-null, or `null` if both are `null`, and summing `complexity`) and return `true`.',
      '- `bindConcreteTag(u, tag)`: `tag >= 0` integer. If `u`\'s equivalence class currently has a non-null `kindTag !== tag`, increment `typeErrors` and return `false`; otherwise set the class\'s `kindTag = tag` and return `true`.',
      '- `inspectClass(u)`: read-only query returning `{ classSize: number, kindTag: number | null, totalComplexity: number }`.',
      '- `relativeLevel(u, v)`: read-only query returning `level[v] - level[u]` if unified, or `null` if not unified.',
      '- `typeErrors()` / `checkpoint()` / `rollback(cp)`: `typeErrors()` returns active error count; `checkpoint()` and `rollback(cp)` save and restore exact classes, `kindTag`s, `totalComplexity`, `level` offsets, and `typeErrors()`.',
    ].join('\n'),
    oracleCode: `function createTypeClassUnifier(initialNodes) {
  const N = initialNodes.length;
  const parent = new Int32Array(N);
  const size = new Int32Array(N);
  const pot = new Float64Array(N);
  const compCost = new Float64Array(N);
  const compTag = new Array(N);

  for (let i = 0; i < N; i++) {
    parent[i] = i;
    size[i] = 1;
    compCost[i] = initialNodes[i].complexity;
    compTag[i] = initialNodes[i].kindTag;
  }

  let errs = 0;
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
    unifyTypes(u, v, levelShift) {
      let [ru, pu] = find(u);
      let [rv, pv] = find(v);
      if (ru === rv) {
        if (pbMinusPa(pv, pu) !== levelShift) {
          errs = errs + 1;
          return false;
        }
        return true;
      }
      const tu = compTag[ru], tv = compTag[rv];
      if (tu !== null && tv !== null && tu !== tv) {
        errs = errs + 1;
        return false;
      }
      const mergedTag = tu !== null ? tu : tv;
      if (size[ru] >= size[rv]) {
        undo.push([0, rv, ru, size[ru], compCost[ru], compTag[ru]]);
        parent[rv] = ru;
        pot[rv] = pu + levelShift - pv;
        size[ru] = size[ru] + size[rv];
        compCost[ru] = compCost[ru] + compCost[rv];
        compTag[ru] = mergedTag;
      } else {
        undo.push([0, ru, rv, size[rv], compCost[rv], compTag[rv]]);
        parent[ru] = rv;
        pot[ru] = pv - levelShift - pu;
        size[rv] = size[rv] + size[ru];
        compCost[rv] = compCost[rv] + compCost[ru];
        compTag[rv] = mergedTag;
      }
      return true;
    },
    bindConcreteTag(u, tag) {
      const [ru] = find(u);
      const cur = compTag[ru];
      if (cur !== null && cur !== tag) {
        errs = errs + 1;
        return false;
      }
      if (cur === tag) return true;
      undo.push([1, ru, cur]);
      compTag[ru] = tag;
      return true;
    },
    inspectClass(u) {
      const [ru] = find(u);
      return { classSize: size[ru], kindTag: compTag[ru], totalComplexity: compCost[ru] };
    },
    relativeLevel(u, v) {
      const [ru, pu] = find(u);
      const [rv, pv] = find(v);
      if (ru !== rv) return null;
      return pv - pu;
    },
    typeErrors() { return errs; },
    checkpoint() {
      const id = snaps.length;
      snaps.push([undo.length, errs]);
      return id;
    },
    rollback(cp) {
      const [len, prevErrs] = snaps[cp];
      snaps.length = cp + 1;
      while (undo.length > len) {
        const rec = undo.pop();
        if (rec[0] === 0) {
          const [, child, par, prevSz, prevCost, prevTag] = rec;
          parent[child] = child;
          pot[child] = 0;
          size[par] = prevSz;
          compCost[par] = prevCost;
          compTag[par] = prevTag;
        } else {
          compTag[rec[1]] = rec[2];
        }
      }
      errs = prevErrs;
    },
  };
  function pbMinusPa(pv, pu) { return pv - pu; }
}`,
    naiveCode: `function createTypeClassUnifier(initialNodes) {
  const N = initialNodes.length;
  const parent = new Int32Array(N);
  const pot = new Float64Array(N);
  const cost = initialNodes.map(x => x.complexity);
  const tag = initialNodes.map(x => x.kindTag);
  for (let i = 0; i < N; i++) parent[i] = i;
  let errs = 0;
  const undo = [], snaps = [];
  function find(x) {
    if (parent[x] === x) return [x, 0];
    const [r, p] = find(parent[x]);
    parent[x] = r; pot[x] += p;
    return [r, pot[x]];
  }
  return {
    unifyTypes(u, v, s) {
      const [ru, pu] = find(u), [rv, pv] = find(v);
      if (ru === rv) { if (pv - pu !== s) { errs++; return false; } return true; }
      if (tag[ru] !== null && tag[rv] !== null && tag[ru] !== tag[rv]) { errs++; return false; }
      undo.push([rv, ru, cost[ru], tag[ru]]);
      parent[rv] = ru; pot[rv] = pu + s - pv; cost[ru] += cost[rv]; tag[ru] = tag[ru] ?? tag[rv];
      return true;
    },
    bindConcreteTag(u, t) { const [r] = find(u); if (tag[r] !== null && tag[r] !== t) { errs++; return false; } tag[r] = t; return true; },
    inspectClass(u) { const [r] = find(u); return { classSize: 1, kindTag: tag[r], totalComplexity: cost[r] }; },
    relativeLevel(u, v) { const [ru, pu] = find(u), [rv, pv] = find(v); return ru !== rv ? null : pv - pu; },
    typeErrors() { return errs; },
    checkpoint() { snaps.push([undo.length, errs]); return snaps.length - 1; },
    rollback(cp) { const [l, e] = snaps[cp]; while (undo.length > l) { const [c, p, co, tg] = undo.pop(); parent[c] = c; pot[c] = 0; cost[p] = co; tag[p] = tg; } errs = e; },
  };
}`,
    verifierSource: `((createTypeClassUnifier) => {
      const u = createTypeClassUnifier([
        { kindTag: null, complexity: 10 },
        { kindTag: null, complexity: 20 },
        { kindTag: 7, complexity: 30 },
        { kindTag: null, complexity: 40 },
        { kindTag: 9, complexity: 50 },
      ]);
      u.unifyTypes(0, 1, 2);
      u.unifyTypes(2, 3, -1);
      const cp1 = u.checkpoint();
      u.unifyTypes(1, 3, 5); // level3 - level1 = 5 => (level2 - 1) - (level0 + 2) = 5 => level2 - level0 = 8!
      if (u.relativeLevel(1, 3) !== 5 ||
          u.relativeLevel(0, 2) !== 8 || u.inspectClass(0).kindTag !== 7 || u.inspectClass(0).totalComplexity !== 100) {
        throw new Error('[NonRootPotentialSpliceBug] Type unify splice or monoid failed');
      }
      const cp2 = u.checkpoint();
      if (u.unifyTypes(0, 4, 0) !== false || u.typeErrors() !== 1) {
        throw new Error('[ComponentAggregateOrConflictRollbackBug] Tag clash 7 vs 9 must fail');
      }
      u.rollback(cp2);
      u.rollback(cp1);
      if (u.relativeLevel(0, 1) !== 2 || u.relativeLevel(2, 3) !== -1 ||
          u.inspectClass(0).kindTag !== null || u.inspectClass(0).totalComplexity !== 30 || u.relativeLevel(0, 3) !== null) {
        throw new Error('[PathCompressionRollbackCorruption] Type unifier rollback corrupted');
      }
      const cp3 = u.checkpoint();
      u.bindConcreteTag(1, 42);
      if (u.inspectClass(0).kindTag !== 42) throw new Error('[ComponentAggregateOrConflictRollbackBug] bindConcreteTag failed');
      u.rollback(cp3);
      if (u.inspectClass(0).kindTag !== null) throw new Error('[ComponentAggregateOrConflictRollbackBug] bindConcreteTag not rolled back');

      const N = 35000, Q = 45000;
      const nodes = Array.from({ length: N }, () => ({ kindTag: null, complexity: 1 }));
      const big = createTypeClassUnifier(nodes);
      for (let i = 0; i < N - 1; i++) big.unifyTypes(i + 1, i, 1);
      let s = 0;
      for (let q = 0; q < Q; q++) s += big.relativeLevel(q & 511, N - 1) + big.inspectClass(q & 511).totalComplexity;
      if (s <= 0) throw new Error('[NonRootPotentialSpliceBug] Scale type unifier failed');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 7: Modulo-M Phase-Ring Oscillator Synchronizer (`modular-phase-ring-synchronizer`)
  // ---------------------------------------------------------------------------
  {
    id: 'modular-phase-ring-synchronizer',
    fnName: 'createModularPhaseSync',
    spec: [
      'Implement `createModularPhaseSync(numOscillators, modulusM)` in JavaScript managing cyclic phase constraints modulo `modulusM` (`modulusM >= 2` integer) across 0-based oscillators `0 .. numOscillators - 1` (`numOscillators <= 35,000`).',
      'Expose six methods capable of handling `45,000+` interleaved phase locks, queries, and nested rollbacks:',
      '- `lockPhaseOffset(oscA, oscB, deltaTicks)`: `deltaTicks` may be any signed integer (negative, zero, or `>= modulusM`), asserting `((phase[oscB] - phase[oscA]) % modulusM + modulusM) % modulusM === ((deltaTicks % modulusM) + modulusM) % modulusM`. If already connected with an incompatible modular phase difference, increment `phaseConflicts` without mutating phases and return `false`; otherwise record and return `true`.',
      '- `queryPhaseOffset(oscA, oscB)`: read-only query returning the canonical non-negative residue in `0 .. modulusM - 1` for `(phase[oscB] - phase[oscA]) mod modulusM` if connected, or `null` if disconnected.',
      '- `componentCount()` / `phaseConflicts()` / `checkpoint()` / `rollback(cp)`: track active component count and conflict count, saving and restoring full state across nested checkpoints.',
    ].join('\n'),
    oracleCode: `function createModularPhaseSync(numOscillators, modulusM) {
  const M = modulusM;
  const parent = new Int32Array(numOscillators);
  const size = new Int32Array(numOscillators);
  const pot = new Int32Array(numOscillators);
  for (let i = 0; i < numOscillators; i++) { parent[i] = i; size[i] = 1; }

  let comps = numOscillators;
  let conflicts = 0;
  const undo = [];
  const snaps = [];

  function mod(z) {
    const r = z % M;
    return r < 0 ? r + M : r;
  }

  function find(x) {
    let c = x, acc = 0;
    while (parent[c] !== c) {
      acc = mod(acc + pot[c]);
      c = parent[c];
    }
    return [c, acc];
  }

  return {
    lockPhaseOffset(oscA, oscB, deltaTicks) {
      const w = mod(deltaTicks);
      let [ra, pa] = find(oscA);
      let [rb, pb] = find(oscB);
      if (ra === rb) {
        if (mod(pb - pa) !== w) {
          conflicts = conflicts + 1;
          return false;
        }
        return true;
      }
      if (size[ra] >= size[rb]) {
        undo.push([rb, ra, size[ra]]);
        parent[rb] = ra;
        pot[rb] = mod(pa + w - pb);
        size[ra] = size[ra] + size[rb];
      } else {
        undo.push([ra, rb, size[rb]]);
        parent[ra] = rb;
        pot[ra] = mod(pb - w - pa);
        size[rb] = size[rb] + size[ra];
      }
      comps = comps - 1;
      return true;
    },
    queryPhaseOffset(oscA, oscB) {
      const [ra, pa] = find(oscA);
      const [rb, pb] = find(oscB);
      if (ra !== rb) return null;
      return mod(pb - pa);
    },
    componentCount() { return comps; },
    phaseConflicts() { return conflicts; },
    checkpoint() {
      const id = snaps.length;
      snaps.push([undo.length, comps, conflicts]);
      return id;
    },
    rollback(cp) {
      const [len, prevComps, prevConf] = snaps[cp];
      snaps.length = cp + 1;
      while (undo.length > len) {
        const [child, par, prevSz] = undo.pop();
        parent[child] = child;
        pot[child] = 0;
        size[par] = prevSz;
      }
      comps = prevComps;
      conflicts = prevConf;
    },
  };
}`,
    naiveCode: `function createModularPhaseSync(numOscillators, modulusM) {
  const parent = new Int32Array(numOscillators);
  const pot = new Int32Array(numOscillators);
  for (let i = 0; i < numOscillators; i++) parent[i] = i;
  let comps = numOscillators, conflicts = 0;
  const undo = [], snaps = [];
  function find(x) {
    let c = x, acc = 0;
    while (parent[c] !== c) { acc = (acc + pot[c]) % modulusM; c = parent[c]; }
    return [c, acc]; // BUG: JS % leaves negative remainders + no union-by-size!
  }
  return {
    lockPhaseOffset(a, b, d) {
      const [ra, pa] = find(a), [rb, pb] = find(b);
      if (ra === rb) { if ((pb - pa) % modulusM !== d % modulusM) { conflicts++; return false; } return true; }
      undo.push(rb); parent[rb] = ra; pot[rb] = (pa + d - pb) % modulusM; comps--; return true;
    },
    queryPhaseOffset(a, b) { const [ra, pa] = find(a), [rb, pb] = find(b); return ra !== rb ? null : (pb - pa) % modulusM; },
    componentCount() { return comps; },
    phaseConflicts() { return conflicts; },
    checkpoint() { snaps.push([undo.length, comps, conflicts]); return snaps.length - 1; },
    rollback(cp) { const [l, c, cf] = snaps[cp]; while (undo.length > l) { const ch = undo.pop(); parent[ch] = ch; pot[ch] = 0; } comps = c; conflicts = cf; },
  };
}`,
    verifierSource: `((createModularPhaseSync) => {
      const sync = createModularPhaseSync(8, 360);
      sync.lockPhaseOffset(0, 1, -70); // 290
      sync.lockPhaseOffset(2, 3, 200);
      const cp1 = sync.checkpoint();
      sync.lockPhaseOffset(1, 3, 180); // p3 - p1 = 180 => (p2+200) - (p0+290) = 180 => p2 - p0 = 270!
      if (sync.queryPhaseOffset(1, 3) !== 180 ||
          sync.queryPhaseOffset(0, 2) !== 270 || sync.queryPhaseOffset(2, 0) !== 90) {
        throw new Error('[NonRootPotentialSpliceBug] Modular phase splice expected 270 & 90, got ' + sync.queryPhaseOffset(0, 2));
      }
      // Wrapping consistency check: 0 -> 2 is 270 === -90 (mod 360)!
      if (sync.lockPhaseOffset(0, 2, -90) !== true || sync.phaseConflicts() !== 0) {
        throw new Error('[NonRootPotentialSpliceBug] Equivalent negative mod residue falsely rejected');
      }
      sync.rollback(cp1);
      if (sync.queryPhaseOffset(0, 1) !== 290 || sync.queryPhaseOffset(2, 3) !== 200 ||
          sync.queryPhaseOffset(0, 3) !== null || sync.componentCount() !== 6) {
        throw new Error('[PathCompressionRollbackCorruption] Modular phase rollback corrupted');
      }

      const N = 35000, Q = 45000;
      const big = createModularPhaseSync(N, 3600);
      for (let i = 0; i < N - 1; i++) big.lockPhaseOffset(i + 1, i, -17);
      let s = 0;
      for (let q = 0; q < Q; q++) s += big.queryPhaseOffset(q & 511, N - 1);
      if (!Number.isInteger(s) || s <= 0) throw new Error('[NonRootPotentialSpliceBug] Scale modular failed');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 8: Speculative VLAN Fabric Tier & Capacity-Cap Planner (`vlan-bridge-capacity-speculative-planner`)
  // ---------------------------------------------------------------------------
  {
    id: 'vlan-bridge-capacity-speculative-planner',
    fnName: 'createVlanBridgePlanner',
    spec: [
      'Implement `createVlanBridgePlanner(switchLoads, maxFabricLoad)` in JavaScript (`switchLoads`: array of `N <= 35,000` positive numbers, each `<= maxFabricLoad`).',
      'Expose five methods capable of sustaining `45,000+` interleaved bridge proposals, queries, and nested rollbacks:',
      '- `proposeBridge(u, v, deltaTier)`: proposes bridging switch `u` and switch `v` with relative hierarchy tier `tier[v] - tier[u] === deltaTier` (signed integer):',
      '  * If `u` and `v` are ALREADY in the same fabric: if `tier[v] - tier[u] !== deltaTier`, increment `rejectedCount` and return `{ accepted: false, reason: "TIER_CONFLICT" }`; otherwise return `{ accepted: true, reason: "REDUNDANT_OK" }`.',
      '  * If `u` and `v` are in DIFFERENT fabrics: if `fabricLoad(u) + fabricLoad(v) > maxFabricLoad`, increment `rejectedCount` without merging and return `{ accepted: false, reason: "LOAD_CAP_EXCEEDED" }`; otherwise merge the fabrics, sum their loads, splice `deltaTier`, and return `{ accepted: true, reason: "BRIDGED" }`.',
      '- `queryFabricRelation(u, v)`: read-only query returning `{ sameFabric: true, deltaTier: tier[v] - tier[u], combinedLoad: fabricLoad(u) }` if in the same fabric, or `{ sameFabric: false, deltaTier: null, combinedLoad: fabricLoad(u) + fabricLoad(v) }` if in different fabrics.',
      '- `rejectedCount()` / `checkpoint()` / `rollback(cp)`: save and restore exact fabric partitions, loads, tier potentials, and `rejectedCount()`.',
    ].join('\n'),
    oracleCode: `function createVlanBridgePlanner(switchLoads, maxFabricLoad) {
  const N = switchLoads.length;
  const parent = new Int32Array(N);
  const size = new Int32Array(N);
  const pot = new Int32Array(N);
  const load = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    parent[i] = i;
    size[i] = 1;
    load[i] = switchLoads[i];
  }

  let rejected = 0;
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
    proposeBridge(u, v, deltaTier) {
      let [ru, pu] = find(u);
      let [rv, pv] = find(v);
      if (ru === rv) {
        if (pv - pu !== deltaTier) {
          rejected = rejected + 1;
          return { accepted: false, reason: 'TIER_CONFLICT' };
        }
        return { accepted: true, reason: 'REDUNDANT_OK' };
      }
      if (load[ru] + load[rv] > maxFabricLoad) {
        rejected = rejected + 1;
        return { accepted: false, reason: 'LOAD_CAP_EXCEEDED' };
      }
      if (size[ru] >= size[rv]) {
        undo.push([rv, ru, size[ru], load[ru]]);
        parent[rv] = ru;
        pot[rv] = pu + deltaTier - pv;
        size[ru] = size[ru] + size[rv];
        load[ru] = load[ru] + load[rv];
      } else {
        undo.push([ru, rv, size[rv], load[rv]]);
        parent[ru] = rv;
        pot[ru] = pv - deltaTier - pu;
        size[rv] = size[rv] + size[ru];
        load[rv] = load[rv] + load[ru];
      }
      return { accepted: true, reason: 'BRIDGED' };
    },
    queryFabricRelation(u, v) {
      const [ru, pu] = find(u);
      const [rv, pv] = find(v);
      if (ru === rv) {
        return { sameFabric: true, deltaTier: pv - pu, combinedLoad: load[ru] };
      }
      return { sameFabric: false, deltaTier: null, combinedLoad: load[ru] + load[rv] };
    },
    rejectedCount() { return rejected; },
    checkpoint() {
      const id = snaps.length;
      snaps.push([undo.length, rejected]);
      return id;
    },
    rollback(cp) {
      const [len, prevRej] = snaps[cp];
      snaps.length = cp + 1;
      while (undo.length > len) {
        const [child, par, prevSz, prevLd] = undo.pop();
        parent[child] = child;
        pot[child] = 0;
        size[par] = prevSz;
        load[par] = prevLd;
      }
      rejected = prevRej;
    },
  };
}`,
    naiveCode: `function createVlanBridgePlanner(switchLoads, maxFabricLoad) {
  const N = switchLoads.length;
  const parent = new Int32Array(N);
  const pot = new Int32Array(N);
  const load = Float64Array.from(switchLoads);
  for (let i = 0; i < N; i++) parent[i] = i;
  let rejected = 0;
  const undo = [], snaps = [];
  function find(x) {
    if (parent[x] === x) return [x, 0];
    const [r, p] = find(parent[x]);
    parent[x] = r; pot[x] += p;
    return [r, pot[x]];
  }
  return {
    proposeBridge(u, v, d) {
      const [ru, pu] = find(u), [rv, pv] = find(v);
      if (ru === rv) return pv - pu === d ? { accepted: true, reason: 'REDUNDANT_OK' } : (rejected++, { accepted: false, reason: 'TIER_CONFLICT' });
      if (load[ru] + load[rv] > maxFabricLoad) { rejected++; return { accepted: false, reason: 'LOAD_CAP_EXCEEDED' }; }
      undo.push([rv, ru, load[ru]]); parent[rv] = ru; pot[rv] = pu + d - pv; load[ru] += load[rv];
      return { accepted: true, reason: 'BRIDGED' };
    },
    queryFabricRelation(u, v) {
      const [ru, pu] = find(u), [rv, pv] = find(v);
      return ru === rv ? { sameFabric: true, deltaTier: pv - pu, combinedLoad: load[ru] } : { sameFabric: false, deltaTier: null, combinedLoad: load[ru] + load[rv] };
    },
    rejectedCount() { return rejected; },
    checkpoint() { snaps.push([undo.length, rejected]); return snaps.length - 1; },
    rollback(cp) { const [l, r] = snaps[cp]; while (undo.length > l) { const [c, p, ld] = undo.pop(); parent[c] = c; pot[c] = 0; load[p] = ld; } rejected = r; },
  };
}`,
    verifierSource: `((createVlanBridgePlanner) => {
      const p = createVlanBridgePlanner([30, 20, 40, 25, 60], 120);
      p.proposeBridge(0, 1, 1); // load 50
      p.proposeBridge(2, 3, -1); // load 65
      const cp1 = p.checkpoint();
      // 50 + 65 = 115 <= 120 -> BRIDGED!
      if (p.proposeBridge(1, 3, 2).reason !== 'BRIDGED') throw new Error('[NonRootPotentialSpliceBug] Expected BRIDGED');
      if (p.queryFabricRelation(1, 3).deltaTier !== 2 ||
          p.queryFabricRelation(0, 2).deltaTier !== 4 || p.queryFabricRelation(0, 3).combinedLoad !== 115) {
        throw new Error('[NonRootPotentialSpliceBug] VLAN deltaTier expected 4, got ' + JSON.stringify(p.queryFabricRelation(0, 2)));
      }
      // Bridging node 4 (load 60) exceeds 115 + 60 = 175 > 120!
      if (p.proposeBridge(2, 4, 1).reason !== 'LOAD_CAP_EXCEEDED' || p.rejectedCount() !== 1) {
        throw new Error('[ComponentAggregateOrConflictRollbackBug] Load cap check failed');
      }
      p.rollback(cp1);
      if (p.queryFabricRelation(0, 1).deltaTier !== 1 || p.queryFabricRelation(2, 3).deltaTier !== -1 ||
          p.queryFabricRelation(0, 3).sameFabric !== false || p.rejectedCount() !== 0 || p.queryFabricRelation(0, 1).combinedLoad !== 50) {
        throw new Error('[PathCompressionRollbackCorruption] VLAN rollback corrupted');
      }

      const N = 35000, Q = 45000;
      const big = createVlanBridgePlanner(new Array(N).fill(1), 100000);
      for (let i = 0; i < N - 1; i++) big.proposeBridge(i + 1, i, 1);
      let s = 0;
      for (let q = 0; q < Q; q++) s += big.queryFabricRelation(q & 511, N - 1).deltaTier;
      if (!Number.isInteger(s) || s >= 0) throw new Error('[NonRootPotentialSpliceBug] Scale VLAN failed');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 9: Clearinghouse Relative-Spread & Component Range-Span Sandbox (`ledger-net-transfer-conservation-sandbox`)
  // ---------------------------------------------------------------------------
  {
    id: 'ledger-net-transfer-conservation-sandbox',
    fnName: 'createRelativeBalanceSandbox',
    spec: [
      'Implement `createRelativeBalanceSandbox(numAccounts)` in JavaScript tracking relative balance equations across 0-based clearing accounts `0 .. numAccounts - 1` (`numAccounts <= 35,000`).',
      'Expose five methods capable of sustaining `45,000+` interleaved spread assertions, span queries, and nested rollbacks in O(log N) per operation:',
      '- `assertRelativeSpread(acctU, acctV, spreadCents)`: asserts `bal[acctV] - bal[acctU] === spreadCents` (signed safe integer). If already connected with a different spread, increment `conflictCount` without mutating state and return `false`; otherwise record and return `true`.',
      '- `querySpread(acctU, acctV)`: read-only query returning `bal[acctV] - bal[acctU]` if connected, or `null` if disconnected.',
      '- `componentRangeSpan(acct)`: read-only O(log N) query returning `max_{x in comp(acct)} bal[x] - min_{x in comp(acct)} bal[x]` (`0` for a singleton component!).',
      '- `conflictCount()` / `checkpoint()` / `rollback(cp)`: save and restore exact components, spreads, `componentRangeSpan`, and `conflictCount()`.',
    ].join('\n'),
    oracleCode: `function createRelativeBalanceSandbox(numAccounts) {
  const parent = new Int32Array(numAccounts);
  const size = new Int32Array(numAccounts);
  const pot = new Float64Array(numAccounts);
  const minRel = new Float64Array(numAccounts);
  const maxRel = new Float64Array(numAccounts);
  for (let i = 0; i < numAccounts; i++) { parent[i] = i; size[i] = 1; }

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
    assertRelativeSpread(acctU, acctV, spreadCents) {
      let [ru, pu] = find(acctU);
      let [rv, pv] = find(acctV);
      if (ru === rbSame(rv)) {
        if (pv - pu !== spreadCents) {
          conflicts = conflicts + 1;
          return false;
        }
        return true;
      }
      if (size[ru] >= size[rv]) {
        const edge = pu + spreadCents - pv;
        undo.push([rv, ru, size[ru], minRel[ru], maxRel[ru]]);
        parent[rv] = ru;
        pot[rv] = edge;
        size[ru] = size[ru] + size[rv];
        const candMin = minRel[rv] + edge;
        const candMax = maxRel[rv] + edge;
        if (candMin < minRel[ru]) minRel[ru] = candMin;
        if (candMax > maxRel[ru]) maxRel[ru] = candMax;
      } else {
        const edge = pv - spreadCents - pu;
        undo.push([ru, rv, size[rv], minRel[rv], maxRel[rv]]);
        parent[ru] = rv;
        pot[ru] = edge;
        size[rv] = size[rv] + size[ru];
        const candMin = minRel[ru] + edge;
        const candMax = maxRel[ru] + edge;
        if (candMin < minRel[rv]) minRel[rv] = candMin;
        if (candMax > maxRel[rv]) maxRel[rv] = candMax;
      }
      return true;
    },
    querySpread(acctU, acctV) {
      const [ru, pu] = find(acctU);
      const [rv, pv] = find(acctV);
      if (ru !== rv) return null;
      return pv - pu;
    },
    componentRangeSpan(acct) {
      const [r] = find(acct);
      return maxRel[r] - minRel[r];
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
        const [child, par, prevSz, prevLo, prevHi] = undo.pop();
        parent[child] = child;
        pot[child] = 0;
        size[par] = prevSz;
        minRel[par] = prevLo;
        maxRel[par] = prevHi;
      }
      conflicts = prevConf;
    },
  };
  function rbSame(x) { return x; }
}`,
    naiveCode: `function createRelativeBalanceSandbox(numAccounts) {
  const parent = new Int32Array(numAccounts);
  const pot = new Float64Array(numAccounts);
  for (let i = 0; i < numAccounts; i++) parent[i] = i;
  let conflicts = 0;
  const undo = [], snaps = [];
  function find(x) {
    let c = x, acc = 0;
    while (parent[c] !== c) { acc += pot[c]; c = parent[c]; }
    return [c, acc];
  }
  return {
    assertRelativeSpread(u, v, w) {
      const [ru, pu] = find(u), [rv, pv] = find(v);
      if (ru === rv) { if (pv - pu !== w) { conflicts++; return false; } return true; }
      undo.push(rv); parent[rv] = ru; pot[rv] = pu + w - pv; return true;
    },
    querySpread(u, v) { const [ru, pu] = find(u), [rv, pv] = find(v); return ru !== rv ? null : pv - pa(pu); },
    componentRangeSpan(a) {
      const [ra] = find(a);
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < numAccounts; i++) { const [r, p] = find(i); if (r === ra) { if (p < lo) lo = p; if (p > hi) hi = p; } }
      return hi - lo;
    },
    conflictCount() { return conflicts; },
    checkpoint() { snaps.push([undo.length, conflicts]); return snaps.length - 1; },
    rollback(cp) { const [l, c] = snaps[cp]; while (undo.length > l) { const ch = undo.pop(); parent[ch] = ch; pot[ch] = 0; } conflicts = c; },
  };
  function pa(x) { return x; }
}`,
    verifierSource: `((createRelativeBalanceSandbox) => {
      const sb = createRelativeBalanceSandbox(8);
      if (sb.componentRangeSpan(0) !== 0) throw new Error('[ComponentAggregateOrConflictRollbackBug] Singleton span must be 0');
      sb.assertRelativeSpread(0, 1, 100);  // {0:0, 1:100} -> span 100
      sb.assertRelativeSpread(2, 3, -250); // {2:0, 3:-250} -> span 250
      const cp1 = sb.checkpoint();
      sb.assertRelativeSpread(1, 3, -50);  // bal3 - bal1 = -50 => bal1=100, bal3=50, bal2=300, bal0=0 -> [0..300] => span 300!
      if (sb.querySpread(1, 3) !== -50 ||
          sb.querySpread(0, 2) !== 300 || sb.componentRangeSpan(3) !== 300) {
        throw new Error('[ComponentAggregateOrConflictRollbackBug] Merged span expected 300, got ' + sb.componentRangeSpan(3));
      }
      sb.rollback(cp1);
      if (sb.querySpread(0, 1) !== 100 || sb.querySpread(2, 3) !== -250 ||
          sb.componentRangeSpan(0) !== 100 || sb.componentRangeSpan(2) !== 250 || sb.querySpread(0, 3) !== null) {
        throw new Error('[PathCompressionRollbackCorruption] Span rollback failed');
      }

      const N = 35000, Q = 45000;
      const big = createRelativeBalanceSandbox(N);
      for (let i = 0; i < N - 1; i++) big.assertRelativeSpread(i + 1, i, 5);
      let s = 0;
      for (let q = 0; q < Q; q++) s += big.componentRangeSpan(q & 511) + big.querySpread(q & 511, N - 1);
      if (!Number.isFinite(s) || s <= 0) throw new Error('[NonRootPotentialSpliceBug] Scale balance span failed');
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 10: Security Compartment Clearance-Step & Enclave Headcount Auditor (`security-clearance-lattice-offset-auditor`)
  // ---------------------------------------------------------------------------
  {
    id: 'security-clearance-lattice-offset-auditor',
    fnName: 'createClearanceDifferentialAuditor',
    spec: [
      'Implement `createClearanceDifferentialAuditor(deptHeadcounts)` in JavaScript (`deptHeadcounts`: array of `N <= 35,000` positive integer headcounts for compartments `0 .. N - 1`).',
      'Expose six methods capable of handling `45,000+` interleaved links, audits, and nested rollbacks:',
      '- `linkCompartments(compA, compB, clearanceStep)`: asserts `clearance[compB] - clearance[compA] === clearanceStep` (signed integer). If already in the same enclave with a different clearance difference, increment `violationCount` without merging and return `false`; otherwise merge/record (summing enclave headcounts) and return `true`.',
      '- `clearanceDiff(compA, compB)`: read-only query returning `clearance[compB] - clearance[compA]` if in the same enclave, or `null` if separate.',
      '- `enclaveHeadcount(comp)`: read-only query returning the sum of `deptHeadcounts` across `comp`\'s current enclave.',
      '- `violationCount()` / `checkpoint()` / `rollback(cp)`: save and restore exact enclaves, clearance differentials, `enclaveHeadcount`, and `violationCount()`.',
    ].join('\n'),
    oracleCode: `function createClearanceDifferentialAuditor(deptHeadcounts) {
  const N = deptHeadcounts.length;
  const parent = new Int32Array(N);
  const size = new Int32Array(N);
  const pot = new Int32Array(N);
  const head = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    parent[i] = i;
    size[i] = 1;
    head[i] = deptHeadcounts[i];
  }

  let violations = 0;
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
    linkCompartments(compA, compB, clearanceStep) {
      let [ra, pa] = find(compA);
      let [rb, pb] = find(compB);
      if (ra === rb) {
        if (pb - pa !== clearanceStep) {
          violations = violations + 1;
          return false;
        }
        return true;
      }
      if (size[ra] >= size[rb]) {
        undo.push([rb, ra, size[ra], head[ra]]);
        parent[rb] = ra;
        pot[rb] = pa + clearanceStep - pb;
        size[ra] = size[ra] + size[rb];
        head[ra] = head[ra] + head[rb];
      } else {
        undo.push([ra, rb, size[rb], head[rb]]);
        parent[ra] = rb;
        pot[ra] = pb - clearanceStep - pa;
        size[rb] = size[rb] + size[ra];
        head[rb] = head[rb] + head[ra];
      }
      return true;
    },
    clearanceDiff(compA, compB) {
      const [ra, pa] = find(compA);
      const [rb, pb] = find(compB);
      if (ra !== rb) return null;
      return pb - pa;
    },
    enclaveHeadcount(comp) {
      const [r] = find(comp);
      return head[r];
    },
    violationCount() { return violations; },
    checkpoint() {
      const id = snaps.length;
      snaps.push([undo.length, violations]);
      return id;
    },
    rollback(cp) {
      const [len, prevV] = snaps[cp];
      snaps.length = cp + 1;
      while (undo.length > len) {
        const [child, par, prevSz, prevHd] = undo.pop();
        parent[child] = child;
        pot[child] = 0;
        size[par] = prevSz;
        head[par] = prevHd;
      }
      violations = prevV;
    },
  };
}`,
    naiveCode: `function createClearanceDifferentialAuditor(deptHeadcounts) {
  const N = deptHeadcounts.length;
  const parent = new Int32Array(N);
  const pot = new Int32Array(N);
  const head = Float64Array.from(deptHeadcounts);
  for (let i = 0; i < N; i++) parent[i] = i;
  let violations = 0;
  const undo = [], snaps = [];
  function find(x) {
    if (parent[x] === x) return [x, 0];
    const [r, p] = find(parent[x]);
    parent[x] = r; pot[x] += p;
    return [r, pot[x]];
  }
  return {
    linkCompartments(a, b, s) {
      const [ra, pa] = find(a), [rb, pb] = find(b);
      if (ra === rb) { if (pb - pa !== s) { violations++; return false; } return true; }
      undo.push([rb, ra, head[ra]]); parent[rb] = ra; pot[rb] = pa + s - pb; head[ra] += head[rb];
      return true;
    },
    clearanceDiff(a, b) { const [ra, pa] = find(a), [rb, pb] = find(b); return ra !== rb ? null : pb - pa; },
    enclaveHeadcount(c) { return head[find(c)[0]]; },
    violationCount() { return violations; },
    checkpoint() { snaps.push([undo.length, violations]); return snaps.length - 1; },
    rollback(cp) { const [l, v] = snaps[cp]; while (undo.length > l) { const [c, p, h] = undo.pop(); parent[c] = c; pot[c] = 0; head[p] = h; } violations = v; },
  };
}`,
    verifierSource: `((createClearanceDifferentialAuditor) => {
      const aud = createClearanceDifferentialAuditor([12, 8, 15, 25, 40]);
      aud.linkCompartments(0, 1, 2); // head 20
      aud.linkCompartments(2, 3, -1); // head 40
      const cp1 = aud.checkpoint();
      aud.linkCompartments(1, 3, 3); // c3 - c1 = 3 => (c2-1) - (c0+2) = 3 => c2 - c0 = 6! head 60
      if (aud.clearanceDiff(1, 3) !== 3 ||
          aud.clearanceDiff(0, 2) !== 6 || aud.enclaveHeadcount(3) !== 60) {
        throw new Error('[NonRootPotentialSpliceBug] Clearance splice or headcount wrong');
      }
      const cp2 = aud.checkpoint();
      if (aud.linkCompartments(0, 2, 5) !== false || aud.violationCount() !== 1) {
        throw new Error('[ComponentAggregateOrConflictRollbackBug] Violation missed');
      }
      aud.rollback(cp2);
      aud.rollback(cp1);
      if (aud.clearanceDiff(0, 1) !== 2 || aud.clearanceDiff(2, 3) !== -1 ||
          aud.clearanceDiff(0, 3) !== null || aud.enclaveHeadcount(0) !== 20 || aud.violationCount() !== 0) {
        throw new Error('[PathCompressionRollbackCorruption] Clearance rollback leaked');
      }

      const N = 35000, Q = 45000;
      const big = createClearanceDifferentialAuditor(new Array(N).fill(2));
      for (let i = 0; i < N - 1; i++) big.linkCompartments(i + 1, i, 1);
      let s = 0;
      for (let q = 0; q < Q; q++) s += big.clearanceDiff(q & 511, N - 1) + big.enclaveHeadcount(q & 511);
      if (s <= 0) throw new Error('[NonRootPotentialSpliceBug] Scale clearance failed');
      return true;
    })`,
  },
];
