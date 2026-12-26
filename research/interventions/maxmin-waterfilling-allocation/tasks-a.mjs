// Tasks 1-5 for maxmin-waterfilling-allocation (strictly disjoint from Irrigation Canals & Conference Travel Grants calibration domains).

// Shared reference parametric multi-wave water-filling solver injected into oracleCode / verifiers:
export const REFERENCE_WATERFILL_HELPER = `
function solveParametricWaterfill(supplyInt, items, groupCapsObj) {
  // items: [{ id, group, floor, cap, weight, tieWeight, active }]
  // Assumes floor, cap, supplyInt, groupCaps are non-negative integers with 0 <= floor <= cap
  // and (when supplyInt >= sum(floors)) sum_{i in g} floor <= groupCaps[g].
  const n = items.length;
  const activeIdx = [];
  for (let i = 0; i < n; i++) {
    if (items[i].active !== false && items[i].cap > 0) activeIdx.push(i);
  }
  const realX = new Array(n).fill(0);
  if (supplyInt <= 0 || activeIdx.length === 0) {
    return { intX: new Array(n).fill(0), used: 0 };
  }

  const grpRem = {};
  if (groupCapsObj) {
    for (const [g, c] of Object.entries(groupCapsObj)) grpRem[g] = c;
  }

  let totalFloors = 0;
  for (const i of activeIdx) totalFloors += items[i].floor;

  function runContinuousPhase(budget, indRemArr, weightFn) {
    let rem = budget;
    let open = activeIdx.filter(i => indRemArr[i] > 1e-12 && weightFn(i) > 0 && (!groupCapsObj || grpRem[items[i].group] > 1e-12));
    while (rem > 1e-12 && open.length > 0) {
      let sumW = 0;
      const grpW = {};
      for (const i of open) {
        const w = weightFn(i);
        sumW += w;
        if (groupCapsObj) {
          const g = items[i].group;
          grpW[g] = (grpW[g] || 0) + w;
        }
      }
      if (sumW <= 0) break;
      let alpha = rem / sumW;
      for (const i of open) {
        const aInd = indRemArr[i] / weightFn(i);
        if (aInd < alpha) alpha = aInd;
      }
      if (groupCapsObj) {
        for (const [g, gw] of Object.entries(grpW)) {
          if (gw > 0) {
            const aGrp = grpRem[g] / gw;
            if (aGrp < alpha) alpha = aGrp;
          }
        }
      }
      for (const i of open) {
        const inc = alpha * weightFn(i);
        realX[i] += inc;
        indRemArr[i] -= inc;
        if (groupCapsObj) grpRem[items[i].group] -= inc;
        rem -= inc;
      }
      open = open.filter(i => indRemArr[i] > 1e-11 && (!groupCapsObj || grpRem[items[i].group] > 1e-11));
    }
  }

  const indCeil = new Array(n).fill(0);
  if (supplyInt < totalFloors) {
    const floorRem = new Array(n).fill(0);
    for (const i of activeIdx) {
      floorRem[i] = items[i].floor;
      indCeil[i] = items[i].floor;
    }
    runContinuousPhase(supplyInt, floorRem, () => 1);
  } else {
    let rem = supplyInt;
    const surpRem = new Array(n).fill(0);
    for (const i of activeIdx) {
      realX[i] = items[i].floor;
      rem -= items[i].floor;
      if (groupCapsObj) grpRem[items[i].group] -= items[i].floor;
      const effCap = items[i].weight > 0 ? items[i].cap : items[i].floor;
      indCeil[i] = effCap;
      surpRem[i] = effCap - items[i].floor;
    }
    runContinuousPhase(rem, surpRem, i => items[i].weight);
  }

  // Round continuous realX to integers without ever exceeding indCeil[i] or groupCapsObj[g]:
  const intX = new Array(n).fill(0);
  const grpInt = {};
  if (groupCapsObj) for (const g of Object.keys(groupCapsObj)) grpInt[g] = 0;

  let sumReal = 0;
  let sumFloorInt = 0;
  const order = [];
  for (const i of activeIdx) {
    sumReal += realX[i];
    // Snap values within 1e-9 of an integer ceiling cleanly
    const snapped = Math.abs(realX[i] - Math.round(realX[i])) < 1e-9 ? Math.round(realX[i]) : realX[i];
    const fl = Math.min(indCeil[i], Math.floor(snapped));
    intX[i] = fl;
    sumFloorInt += fl;
    if (groupCapsObj) grpInt[items[i].group] += fl;
    order.push({
      i,
      frac: snapped - fl,
      tieWeight: items[i].tieWeight ?? items[i].weight,
      id: items[i].id,
    });
  }
  const targetTotal = Math.round(sumReal);
  let need = targetTotal - sumFloorInt;

  order.sort((a, b) => {
    if (Math.abs(b.frac - a.frac) > 1e-9) return b.frac - a.frac;
    if (b.tieWeight !== a.tieWeight) return b.tieWeight - a.tieWeight;
    return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
  });

  for (const cand of order) {
    if (need <= 0) break;
    const i = cand.i;
    const g = items[i].group;
    if (intX[i] < indCeil[i] && (!groupCapsObj || grpInt[g] < groupCapsObj[g])) {
      intX[i] += 1;
      if (groupCapsObj) grpInt[g] += 1;
      need -= 1;
    }
  }

  return { intX, used: targetTotal - need };
}
`;

export const TASKS_A = [
  // ---------------------------------------------------------------------------
  // Task 1: Cloud GPU Quota Allocator (`cloud-gpu-quota-allocator`)
  // ---------------------------------------------------------------------------
  {
    id: 'cloud-gpu-quota-allocator',
    fnName: 'allocateClusterGpus',
    spec: [
      'Implement `allocateClusterGpus(totalGpus, tenants)` in JavaScript to assign integer GPU counts across cluster tenants.',
      '- `totalGpus`: non-negative integer.',
      '- `tenants`: array of `{ id: string, minReserved: number, maxBurst: number, slaWeight: number, schedulable: boolean }` (`minReserved >= 0` integer, `maxBurst >= 0` integer, `slaWeight >= 0` number).',
      'Requirements:',
      '1. Unschedulable tenants (`schedulable === false`) receive `0`. For schedulable tenants, effective ceiling is `cap_i = maxBurst`, effective reservation is `floor_i = Math.min(minReserved, cap_i)`, and tenants with `slaWeight === 0` cannot receive GPUs above `floor_i`.',
      '2. Conservation: total GPUs assigned equals `Math.min(totalGpus, sum_{schedulable} effCap_i)`, with `idleGpus = totalGpus - sum(assigned)`.',
      '3. Outage Regime (`totalGpus < sum_{schedulable} floor_i`): `slaWeight` is ignored for base rates; GPUs are divided equally across schedulable `floor_i > 0` tenants capped individually at `floor_i` (any uncapped excess from smaller `floor_i` tenants reallocates equally to tenants with larger `floor_i`), rounding remaining integer GPUs to uncapped `< floor_i` tenants by descending fractional part, then larger `slaWeight`, then lexicographically smaller `id`.',
      '4. Normal Burst Regime (`totalGpus >= sum_{schedulable} floor_i`): every schedulable tenant receives at least `floor_i` and at most `effCap_i`, with surplus `totalGpus - sum(floor_i)` shared across `slaWeight > 0` tenants proportionally to `slaWeight` (reallocating any burst-capped tenant\'s excess across uncapped tenants so `(x*_i - floor_i) / slaWeight_i` is equalized among all unconstrained tenants), rounding remaining integer GPUs strictly among `< effCap_i` tenants by descending fractional part, then larger `slaWeight`, then lexicographically smaller `id`.',
      'Return `{ assigned: Record<string, number>, idleGpus: number }`.',
    ].join('\n'),
    oracleCode: `${REFERENCE_WATERFILL_HELPER}
function allocateClusterGpus(totalGpus, tenants) {
  const items = tenants.map(t => {
    const cap = t.schedulable ? t.maxBurst : 0;
    const floor = Math.min(t.minReserved, cap);
    return { id: t.id, floor, cap: t.slaWeight > 0 ? cap : floor, weight: t.slaWeight, tieWeight: t.slaWeight, active: t.schedulable };
  });
  const { intX, used } = solveParametricWaterfill(totalGpus, items, null);
  const assigned = {};
  tenants.forEach((t, idx) => { assigned[t.id] = intX[idx]; });
  return { assigned, idleGpus: Math.max(0, totalGpus - used) };
}`,
    naiveCode: `function allocateClusterGpus(totalGpus, tenants) {
  const assigned = {};
  let sumW = 0, used = 0;
  for (const t of tenants) if (t.schedulable) sumW += t.slaWeight;
  for (const t of tenants) {
    if (!t.schedulable) { assigned[t.id] = 0; continue; }
    const share = Math.min(t.maxBurst, Math.max(t.minReserved, Math.floor(totalGpus * t.slaWeight / (sumW || 1))));
    assigned[t.id] = share;
    used += share;
  }
  return { assigned, idleGpus: totalGpus - used };
}`,
    verifierSource: `((allocateClusterGpus) => {
      const tenants = [
        { id: 'T1', minReserved: 4, maxBurst: 8,  slaWeight: 50, schedulable: true },
        { id: 'T2', minReserved: 4, maxBurst: 14, slaWeight: 40, schedulable: true },
        { id: 'T3', minReserved: 4, maxBurst: 25, slaWeight: 30, schedulable: true },
        { id: 'T4', minReserved: 4, maxBurst: 80, slaWeight: 10, schedulable: true },
        { id: 'T5', minReserved: 4, maxBurst: 90, slaWeight: 10, schedulable: true },
        { id: 'T_ZERO', minReserved: 6, maxBurst: 30, slaWeight: 0, schedulable: true },
        { id: 'T_DOWN', minReserved: 8, maxBurst: 40, slaWeight: 99, schedulable: false },
      ];
      // Floors = 4*5 + 6 = 26. totalGpus = 113 -> surplus = 87 across T1..T5:
      // T1 caps at 8 (+4), T2 caps at 14 (+10), T3 caps at 25 (+21) -> 87 - 35 = 52 split equally between T4(10) and T5(10) -> +26 each -> 30, 30!
      // Test totalGpus = 114 -> T4=31, T5=30!
      const r1 = allocateClusterGpus(114, tenants);
      const sum1 = Object.values(r1.assigned).reduce((a, b) => a + b, 0);
      if (sum1 !== 114 || r1.idleGpus !== 0) throw new Error('[StrandedSupply] sum=' + sum1);
      const exp1 = { T1: 8, T2: 14, T3: 25, T4: 31, T5: 30, T_ZERO: 6, T_DOWN: 0 };
      if (JSON.stringify(r1.assigned) !== JSON.stringify(exp1)) throw new Error('[WaterLevelOrTie] got ' + JSON.stringify(r1.assigned));

      // Outage sub-floor test (totalGpus = 15 < 26) + monotonicity check (15 -> 16):
      const out15 = allocateClusterGpus(15, tenants);
      const out16 = allocateClusterGpus(16, tenants);
      if (Object.values(out15.assigned).reduce((a, b) => a + b, 0) !== 15) throw new Error('[StrandedSupply] outage stranded');
      for (const k of Object.keys(out15.assigned)) {
        if (out16.assigned[k] < out15.assigned[k]) throw new Error('[Monotonicity] decreased on ' + k);
      }
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 2: Multi-Seniority Bankruptcy Creditor Waterfall (`bankruptcy-creditor-waterfall`)
  // ---------------------------------------------------------------------------
  {
    id: 'bankruptcy-creditor-waterfall',
    fnName: 'distributeEstateWaterfall',
    spec: [
      'Implement `distributeEstateWaterfall(estateCents, creditors)` in JavaScript for a multi-seniority bankruptcy liquidation waterfall.',
      '- `estateCents`: non-negative integer.',
      '- `creditors`: array of `{ id: string, seniority: number, protectedFloorCents: number, claimCents: number }` (`seniority` positive integer where `1` is highest seniority paid before `2`, `2` before `3`, etc.; `0 <= protectedFloorCents <= claimCents` integers, `claimCents > 0`).',
      'Requirements:',
      '1. Strict Seniority Priority: a lower-priority class (`seniority = s + 1`) receives `0` cents unless every creditor in class `s` has received their full `claimCents`.',
      '2. Within the partially funded marginal seniority class receiving remaining pool `P` (`0 < P < sum_{c in class} claimCents`):',
      '   - If `P < sum_{c in class} protectedFloorCents`, ration `P` equally across creditors in that class subject to `0 <= payout_i <= protectedFloorCents` (equal shares among those strictly below `protectedFloorCents`, breaking `+1` cent ties by larger `claimCents` and then lexicographically smaller `id`).',
      '   - If `P >= sum_{c in class} protectedFloorCents`, grant each creditor in that class `protectedFloorCents` and distribute `P - sum(protectedFloorCents)` proportionally to `claimCents` subject to `payout_i <= claimCents` (reallocating any fully paid creditor\'s excess across unpaid creditors in the same class so `(x*_i - protectedFloorCents_i) / claimCents_i` is equalized among partially paid creditors above floor; round integer cents without exceeding `claimCents`, breaking ties by larger `claimCents` then smaller `id`).',
      'Return `{ payouts: Record<string, number>, surplusEquityCents: number }` where `surplusEquityCents = Math.max(0, estateCents - sum(allClaims))`.',
    ].join('\n'),
    oracleCode: `${REFERENCE_WATERFILL_HELPER}
function distributeEstateWaterfall(estateCents, creditors) {
  const payouts = {};
  for (const c of creditors) payouts[c.id] = 0;
  let rem = estateCents;
  const tiers = [...new Set(creditors.map(c => c.seniority))].sort((a, b) => a - b);

  for (const s of tiers) {
    if (rem <= 0) break;
    const grp = creditors.filter(c => c.seniority === s);
    const items = grp.map(c => ({
      id: c.id,
      floor: c.protectedFloorCents,
      cap: c.claimCents,
      weight: c.claimCents,
      tieWeight: c.claimCents,
      active: true,
    }));
    const { intX, used } = solveParametricWaterfill(rem, items, null);
    grp.forEach((c, idx) => { payouts[c.id] = intX[idx]; });
    rem -= used;
  }
  return { payouts, surplusEquityCents: Math.max(0, rem) };
}`,
    naiveCode: `function distributeEstateWaterfall(estateCents, creditors) {
  const payouts = {};
  let rem = estateCents;
  for (const c of [...creditors].sort((a, b) => a.seniority - b.seniority)) {
    const p = Math.min(rem, c.claimCents);
    payouts[c.id] = p;
    rem -= p;
  }
  return { payouts, surplusEquityCents: rem };
}`,
    verifierSource: `((distributeEstateWaterfall) => {
      const creds = [
        { id: 'SEN_1', seniority: 1, protectedFloorCents: 100, claimCents: 300 },
        { id: 'MEZ_1', seniority: 2, protectedFloorCents: 80,  claimCents: 100 }, // narrow cap above floor (+20)!
        { id: 'MEZ_2', seniority: 2, protectedFloorCents: 50,  claimCents: 110 }, // medium cap (+60)
        { id: 'MEZ_3', seniority: 2, protectedFloorCents: 50,  claimCents: 400 },
        { id: 'MEZ_4', seniority: 2, protectedFloorCents: 50,  claimCents: 400 },
        { id: 'JUN_1', seniority: 3, protectedFloorCents: 50,  claimCents: 500 },
      ];
      // Estate = 801: SEN_1 gets full 300 -> 501 left for Class 2 (floors sum = 230, surplus = 271):
      // Note weights are claimCents [100, 110, 400, 400]!
      // MEZ_1 max inc = 20 (20/100 = 0.20), MEZ_2 max inc = 60 (60/110 = 0.545), MEZ_3/4 max inc = 350 (0.875)
      // At alpha = 0.20: consumes 0.20 * 1010 = 202 < 271! MEZ_1 saturates at 100! Rem = 69 across [110, 400, 400] (sumW=910):
      // dAlpha = 69 / 910 = 0.075824 -> total alpha = 0.275824 < 0.545!
      // Wait: let's make estate = 995 -> rem for Class 2 = 695 -> surplus = 465:
      // Wave 1 (alpha=0.20): MEZ_1=100, consumes 202, rem=263 across [110, 400, 400] (sumW=910) -> 0.20 + 263/910 = 0.489 < 0.545?
      // Make estate = 1080 -> rem for Class 2 = 780 -> surplus = 550:
      // Wave 1 (alpha=0.20): MEZ_1=100 (inc 20), rem=530.
      // Wave 2 (dAlpha = 0.545454 - 0.20 = 38/110): consumes (38/110)*910 = 314.3636 < 530! MEZ_2 saturates at 110 (inc 60)!
      // Remaining surplus = 550 - 20 - 60 = 470 split equally between MEZ_3(400) and MEZ_4(400) -> +235 each -> 50+235 = 285 each!
      // Test estate = 1081 -> MEZ_3 = 286, MEZ_4 = 285, JUN_1 = 0!
      const r = distributeEstateWaterfall(1081, creds);
      const sum = Object.values(r.payouts).reduce((a, b) => a + b, 0);
      if (sum !== 1081 || r.surplusEquityCents !== 0) throw new Error('[StrandedSupply] sum=' + sum);
      const exp = { SEN_1: 300, MEZ_1: 100, MEZ_2: 110, MEZ_3: 286, MEZ_4: 285, JUN_1: 0 };
      if (JSON.stringify(r.payouts) !== JSON.stringify(exp)) throw new Error('[WaterLevelOrTie] got ' + JSON.stringify(r.payouts));
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 3: Multi-Region Flash-Sale Stock Distributor (`flash-sale-regional-stock`)
  // ---------------------------------------------------------------------------
  {
    id: 'flash-sale-regional-stock',
    fnName: 'allocateFlashSaleInventory',
    spec: [
      'Implement `allocateFlashSaleInventory(warehouseUnits, stores, regionCaps)` in JavaScript to distribute integer product units across retail stores grouped by shipping region.',
      '- `warehouseUnits`: non-negative integer (`warehouseUnits >= sum(displayFloor)`).',
      '- `stores`: array of `{ id: string, region: string, displayFloor: number, shelfCap: number, velocity: number }` (`0 <= displayFloor <= shelfCap` integers, `velocity > 0`; `sum_{i in r} displayFloor <= regionCaps[r]`).',
      '- `regionCaps`: `Record<string, number>` of non-negative integer regional carrier limits.',
      'Requirements:',
      '1. Every store receives at least `displayFloor` and at most `shelfCap`, and total units shipped to each region `r` never exceed `regionCaps[r]`.',
      '2. Total units shipped equals the maximum feasible integer total `<= warehouseUnits` under all store and regional caps, with `remainingWarehouse = warehouseUnits - sum(shipped)`.',
      '3. Surplus above `displayFloor` scales across stores proportionally to `velocity` at a common marginal ratio `(x*_i - displayFloor_i) / velocity_i` among all stores that have reached neither their individual `shelfCap` nor their region\'s aggregate `regionCaps[region]` (stores frozen by an individual or regional cap remain at the exact continuous level where their bottleneck bound became active while unconstrained stores/regions continue growing). Integer shipments round `x*_i` without exceeding any store or regional cap, breaking `+1` ties by descending fractional part, then larger `velocity`, then lexicographically smaller `id`.',
      'Return `{ shipped: Record<string, number>, remainingWarehouse: number }`.',
    ].join('\n'),
    oracleCode: `${REFERENCE_WATERFILL_HELPER}
function allocateFlashSaleInventory(warehouseUnits, stores, regionCaps) {
  const items = stores.map(s => ({
    id: s.id,
    group: s.region,
    floor: s.displayFloor,
    cap: s.shelfCap,
    weight: s.velocity,
    tieWeight: s.velocity,
    active: true,
  }));
  const { intX, used } = solveParametricWaterfill(warehouseUnits, items, regionCaps);
  const shipped = {};
  stores.forEach((s, idx) => { shipped[s.id] = intX[idx]; });
  return { shipped, remainingWarehouse: Math.max(0, warehouseUnits - used) };
}`,
    naiveCode: `function allocateFlashSaleInventory(warehouseUnits, stores, regionCaps) {
  const shipped = {};
  let used = 0;
  for (const s of stores) { shipped[s.id] = s.displayFloor; used += s.displayFloor; }
  return { shipped, remainingWarehouse: warehouseUnits - used };
}`,
    verifierSource: `((allocateFlashSaleInventory) => {
      const stores = [
        { id: 'W1', region: 'WEST', displayFloor: 5, shelfCap: 60, velocity: 3 },
        { id: 'W2', region: 'WEST', displayFloor: 5, shelfCap: 60, velocity: 1 },
        { id: 'E1', region: 'EAST', displayFloor: 5, shelfCap: 29, velocity: 4 },
        { id: 'C1', region: 'CENT', displayFloor: 5, shelfCap: 150, velocity: 1 },
        { id: 'C2', region: 'CENT', displayFloor: 5, shelfCap: 150, velocity: 1 },
      ];
      const regionCaps = { WEST: 70, EAST: 200, CENT: 200 };
      // Floors = 25. Supply = 148 -> rem = 123:
      // Wave 1 (sumW=10): E1 hits shelfCap 29 (+24) at alpha = 24/4 = 6! Consumes 60, rem = 63.
      //   At alpha=6: W1=5+18=23, W2=5+6=11 (WEST=34/70, remGrp=36), E1=29(frozen), C1=11, C2=11.
      // Wave 2 (active W1[3], W2[1], C1[1], C2[1], sumW=6): WEST hits remGrp=36 at dAlpha = 36/4 = 9! Consumes 54, rem = 9.
      //   At +9: W1=23+27=50, W2=11+9=20 (WEST=70, frozen!), C1=20, C2=20.
      // Wave 3 (active C1[1], C2[1], sumW=2): rem=9 -> +4.5 each -> C1=25, C2=24!
      const r = allocateFlashSaleInventory(148, stores, regionCaps);
      const sum = Object.values(r.shipped).reduce((a, b) => a + b, 0);
      if (sum !== 148 || r.remainingWarehouse !== 0) throw new Error('[StrandedSupply] sum=' + sum);
      if (r.shipped.W1 + r.shipped.W2 > 70) throw new Error('[CapOrFloorViolation] WEST exceeded 70');
      const exp = { W1: 50, W2: 20, E1: 29, C1: 25, C2: 24 };
      if (JSON.stringify(r.shipped) !== JSON.stringify(exp)) throw new Error('[WaterLevelOrTie] got ' + JSON.stringify(r.shipped));
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 4: Network QoS Hierarchical Link Bandwidth Shaper (`hierarchical-qos-bandwidth`)
  // ---------------------------------------------------------------------------
  {
    id: 'hierarchical-qos-bandwidth',
    fnName: 'allocateLinkBandwidthKbps',
    spec: [
      'Implement `allocateLinkBandwidthKbps(linkCapacityKbps, flows, tenantPolicerKbps)` in JavaScript for hierarchical network QoS integer Kbps rate allocation.',
      '- `linkCapacityKbps`: non-negative integer (`linkCapacityKbps >= sum_{active} Math.min(cirKbps, pirKbps)`).',
      '- `flows`: array of `{ flowId: string, tenantId: string, cirKbps: number, pirKbps: number, weight: number, active: boolean }` (`cirKbps >= 0`, `pirKbps >= 0` integers, `weight > 0`).',
      '- `tenantPolicerKbps`: `Record<string, number>` of per-tenant aggregate integer Kbps limits (guaranteed `>= sum_{active i in t} Math.min(cirKbps, pirKbps)`).',
      'Requirements:',
      '1. Inactive flows (`active === false`) receive `0`. Active flows have effective floor `floor_i = Math.min(cirKbps, pirKbps)` and individual peak limit `pirKbps`, and total bandwidth across active flows of `tenantId` never exceeds `tenantPolicerKbps[tenantId]`.',
      '2. Total allocated Kbps equals the maximum feasible integer total `<= linkCapacityKbps`, with `spareKbps = linkCapacityKbps - sum(rates)`.',
      '3. Excess bandwidth above `floor_i` scales across active flows proportionally to `weight` among all flows constrained by neither `pirKbps` nor `tenantPolicerKbps[tenantId]`. Integer Kbps rates round the continuous constrained proportional solution without violating any individual or tenant cap, awarding `+1` remainders by descending fractional part, then larger `weight`, then lexicographically smaller `flowId`.',
      'Return `{ rates: Record<string, number>, spareKbps: number }`.',
    ].join('\n'),
    oracleCode: `${REFERENCE_WATERFILL_HELPER}
function allocateLinkBandwidthKbps(linkCapacityKbps, flows, tenantPolicerKbps) {
  const items = flows.map(f => {
    const cap = f.active ? f.pirKbps : 0;
    const floor = Math.min(f.cirKbps, cap);
    return { id: f.flowId, group: f.tenantId, floor, cap, weight: f.weight, tieWeight: f.weight, active: f.active };
  });
  const { intX, used } = solveParametricWaterfill(linkCapacityKbps, items, tenantPolicerKbps);
  const rates = {};
  flows.forEach((f, idx) => { rates[f.flowId] = intX[idx]; });
  return { rates, spareKbps: Math.max(0, linkCapacityKbps - used) };
}`,
    naiveCode: `function allocateLinkBandwidthKbps(linkCapacityKbps, flows) {
  const rates = {};
  for (const f of flows) rates[f.flowId] = f.active ? f.cirKbps : 0;
  return { rates, spareKbps: 0 };
}`,
    verifierSource: `((allocateLinkBandwidthKbps) => {
      const flows = [
        { flowId: 'f1', tenantId: 'A', cirKbps: 20, pirKbps: 100, weight: 2, active: true },
        { flowId: 'f2', tenantId: 'A', cirKbps: 10, pirKbps: 100, weight: 2, active: true },
        { flowId: 'f3', tenantId: 'B', cirKbps: 30, pirKbps: 25,  weight: 5, active: true }, // cir > pir -> clamped at 25!
        { flowId: 'f4', tenantId: 'B', cirKbps: 10, pirKbps: 200, weight: 1, active: true },
        { flowId: 'f5', tenantId: 'C', cirKbps: 10, pirKbps: 200, weight: 1, active: true },
        { flowId: 'f6', tenantId: 'A', cirKbps: 50, pirKbps: 100, weight: 9, active: false },
      ];
      const policers = { A: 90, B: 150, C: 200 };
      // Active floors: f1=20, f2=10, f3=25(already at pir!), f4=10, f5=10 -> sum = 75.
      // Link = 166 -> rem = 91 across f1[2], f2[2], f4[1], f5[1] (sumW=6):
      // Tenant A remGrp = 90 - 30 = 60 (gw=4 -> alpha = 15: f1=20+30=50<=100, f2=10+30=40<=100!).
      // At alpha = 15: consumes 15 * 6 = 90 <= 91! Tenant A hits 90 (frozen!), f4=25, f5=25, rem = 1!
      // Remaining 1 split across f4[1] and f5[1] (0.5 each) -> f4 < f5 -> f4=26, f5=25!
      const r = allocateLinkBandwidthKbps(166, flows, policers);
      const sum = Object.values(r.rates).reduce((a, b) => a + b, 0);
      if (sum !== 166 || r.spareKbps !== 0) throw new Error('[StrandedSupply] sum=' + sum);
      const exp = { f1: 50, f2: 40, f3: 25, f4: 26, f5: 25, f6: 0 };
      if (JSON.stringify(r.rates) !== JSON.stringify(exp)) throw new Error('[WaterLevelOrTie] got ' + JSON.stringify(r.rates));
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 5: Industrial Emissions Abatement Burden Allocator (`emissions-cap-hardship-abatement`)
  // ---------------------------------------------------------------------------
  {
    id: 'emissions-cap-hardship-abatement',
    fnName: 'allocateAbatementTargets',
    spec: [
      'Implement `allocateAbatementTargets(targetReductionTons, plants)` in JavaScript to assign integer CO2 reduction obligations across industrial plants.',
      '- `targetReductionTons`: non-negative integer.',
      '- `plants`: array of `{ id: string, currentTons: number, survivalFloorTons: number, baseCutTons: number, intensityScore: number }` (`currentTons >= survivalFloorTons >= 0` integers, `baseCutTons >= 0` integer, `intensityScore >= 0` number).',
      'Requirements:',
      '1. A plant\'s maximum feasible cut without breaching its survival floor is `maxCut_i = currentTons - survivalFloorTons`, and its mandatory baseline cut is `floorCut_i = Math.min(baseCutTons, maxCut_i)` (if `intensityScore === 0`, effective ceiling is `floorCut_i`).',
      '2. Conservation: total assigned cuts equal `Math.min(targetReductionTons, sum_i effMaxCut_i)`, with `unmetTargetTons = targetReductionTons - sum(cuts)`.',
      '3. If `targetReductionTons < sum_i floorCut_i`, ration cuts equally across plants with `floorCut_i > 0` capped at `floorCut_i` (breaking `+1` ties by larger `intensityScore`, then smaller `id`).',
      '4. If `targetReductionTons >= sum_i floorCut_i`, assign at least `floorCut_i` and share `targetReductionTons - sum(floorCut_i)` proportionally to `intensityScore` up to `effMaxCut_i` (reallocating capped plants\' excess obligations across uncapped plants so `(cut*_i - floorCut_i) / intensityScore_i` is equalized among unconstrained plants), rounding integer tons without exceeding `effMaxCut_i` (ties broken by descending fractional part, larger `intensityScore`, smaller `id`).',
      'Return `{ cuts: Record<string, number>, postAbatementEmissions: Record<string, number>, unmetTargetTons: number }` where `postAbatementEmissions[id] = currentTons - cuts[id]`.',
    ].join('\n'),
    oracleCode: `${REFERENCE_WATERFILL_HELPER}
function allocateAbatementTargets(targetReductionTons, plants) {
  const items = plants.map(p => {
    const maxCut = p.currentTons - p.survivalFloorTons;
    const floor = Math.min(p.baseCutTons, maxCut);
    const cap = p.intensityScore > 0 ? maxCut : floor;
    return { id: p.id, floor, cap, weight: p.intensityScore, tieWeight: p.intensityScore, active: true };
  });
  const { intX, used } = solveParametricWaterfill(targetReductionTons, items, null);
  const cuts = {};
  const postAbatementEmissions = {};
  plants.forEach((p, idx) => {
    cuts[p.id] = intX[idx];
    postAbatementEmissions[p.id] = p.currentTons - intX[idx];
  });
  return { cuts, postAbatementEmissions, unmetTargetTons: Math.max(0, targetReductionTons - used) };
}`,
    naiveCode: `function allocateAbatementTargets(targetReductionTons, plants) {
  const cuts = {}, postAbatementEmissions = {};
  const sumI = plants.reduce((s, p) => s + p.intensityScore, 0) || 1;
  let used = 0;
  for (const p of plants) {
    const c = Math.min(p.currentTons - p.survivalFloorTons, Math.round(targetReductionTons * p.intensityScore / sumI));
    cuts[p.id] = c;
    postAbatementEmissions[p.id] = p.currentTons - c;
    used += c;
  }
  return { cuts, postAbatementEmissions, unmetTargetTons: Math.max(0, targetReductionTons - used) };
}`,
    verifierSource: `((allocateAbatementTargets) => {
      const plants = [
        { id: 'P1', currentTons: 100, survivalFloorTons: 85, baseCutTons: 5, intensityScore: 50 }, // maxCut=15 (+10)
        { id: 'P2', currentTons: 120, survivalFloorTons: 90, baseCutTons: 5, intensityScore: 30 }, // maxCut=30 (+25)
        { id: 'P3', currentTons: 200, survivalFloorTons: 50, baseCutTons: 5, intensityScore: 10 }, // maxCut=150
        { id: 'P4', currentTons: 200, survivalFloorTons: 50, baseCutTons: 5, intensityScore: 10 }, // maxCut=150
      ];
      // Floors = 20. Target = 106 -> surplus = 86: P1 saturates (+10), P2 saturates (+25), remaining 51 split 25.5 / 25.5 -> P3=31, P4=30!
      const r = allocateAbatementTargets(106, plants);
      const sum = Object.values(r.cuts).reduce((a, b) => a + b, 0);
      if (sum !== 106 || r.unmetTargetTons !== 0) throw new Error('[StrandedSupply] sum=' + sum);
      if (r.postAbatementEmissions.P1 < 85 || r.postAbatementEmissions.P2 < 90) throw new Error('[CapOrFloorViolation] breached survival floor');
      const exp = { P1: 15, P2: 30, P3: 31, P4: 30 };
      if (JSON.stringify(r.cuts) !== JSON.stringify(exp)) throw new Error('[WaterLevelOrTie] got ' + JSON.stringify(r.cuts));
      return true;
    })`,
  },
];
