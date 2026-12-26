// Tasks 6-10 for maxmin-waterfilling-allocation (strictly disjoint from Irrigation Canals & Conference Travel Grants calibration domains).
import { REFERENCE_WATERFILL_HELPER } from './tasks-a.mjs';

export const TASKS_B = [
  // ---------------------------------------------------------------------------
  // Task 6: Municipal Tax-Rebate Pool Distributor (`tax-rebate-pool-distributor`)
  // ---------------------------------------------------------------------------
  {
    id: 'tax-rebate-pool-distributor',
    fnName: 'distributeSurplusRebates',
    spec: [
      'Implement `distributeSurplusRebates(poolDollars, households, bracketCaps)` in JavaScript to distribute integer rebate dollars across eligible households grouped by tax bracket.',
      '- `poolDollars`: non-negative integer (`poolDollars >= sum_{eligible} Math.min(baseFloor, householdCap)`).',
      '- `households`: array of `{ id: string, bracket: string, baseFloor: number, householdCap: number, shareWeight: number, eligible: boolean }` (`baseFloor >= 0`, `householdCap >= 0` integers, `shareWeight > 0`).',
      '- `bracketCaps`: `Record<string, number>` of integer aggregate bracket limits (`>= sum_{eligible i in b} Math.min(baseFloor, householdCap)`).',
      'Requirements:',
      '1. Ineligible households (`eligible === false`) receive `0`. Eligible households receive at least `floor_i = Math.min(baseFloor, householdCap)` and at most `householdCap`, and total rebates in bracket `b` never exceed `bracketCaps[b]`.',
      '2. Total dollars distributed equals the maximum feasible integer total `<= poolDollars`, with `carryoverDollars = poolDollars - sum(rebates)`.',
      '3. Surplus above `floor_i` grows across eligible households proportionally to `shareWeight` at a common marginal ratio among all households capped by neither `householdCap` nor `bracketCaps[bracket]`, rounding to integers without violating any household or bracket cap (breaking `+1` ties by descending fractional part, larger `shareWeight`, lexicographically smaller `id`).',
      'Return `{ rebates: Record<string, number>, carryoverDollars: number }`.',
    ].join('\n'),
    oracleCode: `${REFERENCE_WATERFILL_HELPER}
function distributeSurplusRebates(poolDollars, households, bracketCaps) {
  const items = households.map(h => {
    const cap = h.eligible ? h.householdCap : 0;
    const floor = Math.min(h.baseFloor, cap);
    return { id: h.id, group: h.bracket, floor, cap, weight: h.shareWeight, tieWeight: h.shareWeight, active: h.eligible };
  });
  const { intX, used } = solveParametricWaterfill(poolDollars, items, bracketCaps);
  const rebates = {};
  households.forEach((h, idx) => { rebates[h.id] = intX[idx]; });
  return { rebates, carryoverDollars: Math.max(0, poolDollars - used) };
}`,
    naiveCode: `function distributeSurplusRebates(poolDollars, households) {
  const rebates = {};
  for (const h of households) rebates[h.id] = h.eligible ? h.baseFloor : 0;
  return { rebates, carryoverDollars: 0 };
}`,
    verifierSource: `((distributeSurplusRebates) => {
      const hh = [
        { id: 'H1', bracket: 'TIER_HI', baseFloor: 20, householdCap: 100, shareWeight: 4, eligible: true },
        { id: 'H2', bracket: 'TIER_HI', baseFloor: 20, householdCap: 100, shareWeight: 1, eligible: true },
        { id: 'H3', bracket: 'TIER_MD', baseFloor: 30, householdCap: 50,  shareWeight: 5, eligible: true },
        { id: 'H4', bracket: 'TIER_LO', baseFloor: 40, householdCap: 300, shareWeight: 1, eligible: true },
        { id: 'H5', bracket: 'TIER_LO', baseFloor: 40, householdCap: 300, shareWeight: 1, eligible: true },
        { id: 'H6', bracket: 'TIER_LO', baseFloor: 40, householdCap: 300, shareWeight: 9, eligible: false },
      ];
      const bCaps = { TIER_HI: 90, TIER_MD: 200, TIER_LO: 500 };
      // Floors = 20+20+30+40+40 = 150. Pool = 251 -> rem = 101:
      // Wave 1 (sumW=12): H3 hits 50 (+20) at alpha = 20/5 = 4! Consumes 48, rem = 53.
      //   At alpha=4: H1=20+16=36, H2=20+4=24 (TIER_HI=60/90, remGrp=30), H3=50(frozen), H4=44, H5=44.
      // Wave 2 (active H1[4], H2[1], H4[1], H5[1], sumW=7): TIER_HI hits remGrp=30 at dAlpha = 30/5 = 6! Consumes 42, rem = 11.
      //   At +6: H1=36+24=60, H2=24+6=30 (TIER_HI=90, frozen!), H4=50, H5=50.
      // Wave 3 (active H4[1], H5[1], sumW=2): rem=11 -> +5.5 each -> H4=56, H5=55!
      const r = distributeSurplusRebates(251, hh, bCaps);
      const sum = Object.values(r.rebates).reduce((a, b) => a + b, 0);
      if (sum !== 251 || r.carryoverDollars !== 0) throw new Error('[StrandedSupply] sum=' + sum);
      const exp = { H1: 60, H2: 30, H3: 50, H4: 56, H5: 55, H6: 0 };
      if (JSON.stringify(r.rebates) !== JSON.stringify(exp)) throw new Error('[WaterLevelOrTie] got ' + JSON.stringify(r.rebates));
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 7: Three-Phase Solar Microgrid Battery Inverter Dispatcher (`microgrid-inverter-dispatch`)
  // ---------------------------------------------------------------------------
  {
    id: 'microgrid-inverter-dispatch',
    fnName: 'dispatchBatteryDischargeWatts',
    spec: [
      'Implement `dispatchBatteryDischargeWatts(loadDemandWatts, batteries, phaseBreakerWatts)` in JavaScript to dispatch integer discharge watts across grid batteries connected to AC phases (`"L1" | "L2" | "L3"`).',
      '- `loadDemandWatts`: non-negative integer (`loadDemandWatts >= sum_{online} Math.min(keepAliveWatts, maxInverterWatts)`).',
      '- `batteries`: array of `{ id: string, phase: string, keepAliveWatts: number, maxInverterWatts: number, socWeight: number, online: boolean }` (`keepAliveWatts >= 0`, `maxInverterWatts >= 0` integers, `socWeight > 0`).',
      '- `phaseBreakerWatts`: `Record<string, number>` of integer per-phase AC breaker limits (`>= sum_{online i in p} Math.min(keepAliveWatts, maxInverterWatts)`).',
      'Requirements:',
      '1. Offline batteries (`online === false`) output `0`. Online batteries output between `floor_i = Math.min(keepAliveWatts, maxInverterWatts)` and `maxInverterWatts`, and total watts on each `phase` never exceed `phaseBreakerWatts[phase]`.',
      '2. Total dispatched watts equal the maximum feasible integer total `<= loadDemandWatts`, with `gridImportWatts = loadDemandWatts - sum(dispatched)`.',
      '3. Above `floor_i`, load shares proportionally to `socWeight` across all online batteries unconstrained by `maxInverterWatts` and `phaseBreakerWatts[phase]`, rounding to integer watts without violating any inverter or phase limit (ties broken by descending fractional part, larger `socWeight`, lexicographically smaller `id`).',
      'Return `{ dispatched: Record<string, number>, gridImportWatts: number }`.',
    ].join('\n'),
    oracleCode: `${REFERENCE_WATERFILL_HELPER}
function dispatchBatteryDischargeWatts(loadDemandWatts, batteries, phaseBreakerWatts) {
  const items = batteries.map(b => {
    const cap = b.online ? b.maxInverterWatts : 0;
    const floor = Math.min(b.keepAliveWatts, cap);
    return { id: b.id, group: b.phase, floor, cap, weight: b.socWeight, tieWeight: b.socWeight, active: b.online };
  });
  const { intX, used } = solveParametricWaterfill(loadDemandWatts, items, phaseBreakerWatts);
  const dispatched = {};
  batteries.forEach((b, idx) => { dispatched[b.id] = intX[idx]; });
  return { dispatched, gridImportWatts: Math.max(0, loadDemandWatts - used) };
}`,
    naiveCode: `function dispatchBatteryDischargeWatts(loadDemandWatts, batteries) {
  const dispatched = {};
  for (const b of batteries) dispatched[b.id] = 0;
  return { dispatched, gridImportWatts: loadDemandWatts };
}`,
    verifierSource: `((dispatchBatteryDischargeWatts) => {
      const bats = [
        { id: 'B1', phase: 'L1', keepAliveWatts: 100, maxInverterWatts: 900, socWeight: 3, online: true },
        { id: 'B2', phase: 'L1', keepAliveWatts: 100, maxInverterWatts: 900, socWeight: 1, online: true },
        { id: 'B3', phase: 'L2', keepAliveWatts: 100, maxInverterWatts: 300, socWeight: 4, online: true },
        { id: 'B4', phase: 'L3', keepAliveWatts: 100, maxInverterWatts: 2000, socWeight: 1, online: true },
        { id: 'B5', phase: 'L3', keepAliveWatts: 100, maxInverterWatts: 2000, socWeight: 1, online: true },
      ];
      const breakers = { L1: 1000, L2: 1500, L3: 3000 };
      // Floors = 500. Load = 1901 -> rem = 1401:
      // Wave 1 (sumW=10): B3 hits 300 (+200) at alpha = 50! Consumes 500, rem = 901.
      //   At alpha=50: B1=250, B2=150 (L1=400/1000, remGrp=600), B3=300(frozen), B4=150, B5=150.
      // Wave 2 (active B1[3], B2[1], B4[1], B5[1], sumW=6): L1 hits remGrp=600 at dAlpha = 600/4 = 150! Consumes 900, rem = 1!
      //   At +150: B1=250+450=700, B2=150+150=300 (L1=1000, frozen!), B4=300, B5=300.
      // Wave 3: rem = 1 -> B4=301, B5=300!
      const r = dispatchBatteryDischargeWatts(1901, bats, breakers);
      const sum = Object.values(r.dispatched).reduce((a, b) => a + b, 0);
      if (sum !== 1901 || r.gridImportWatts !== 0) throw new Error('[StrandedSupply] sum=' + sum);
      const exp = { B1: 700, B2: 300, B3: 300, B4: 301, B5: 300 };
      if (JSON.stringify(r.dispatched) !== JSON.stringify(exp)) throw new Error('[WaterLevelOrTie] got ' + JSON.stringify(r.dispatched));
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 8: API Gateway Unused-Headroom Burst Redistributor (`api-burst-headroom-redistributor`)
  // ---------------------------------------------------------------------------
  {
    id: 'api-burst-headroom-redistributor',
    fnName: 'reallocateApiRateLimits',
    spec: [
      'Implement `reallocateApiRateLimits(globalRpsBudget, services)` in JavaScript to dynamically redistribute unused API gateway RPS reservations from quiet services to bursting services.',
      '- `globalRpsBudget`: non-negative integer.',
      '- `services`: array of `{ id: string, reservedRps: number, maxBurstRps: number, currentDemandRps: number, tierWeight: number }` (`reservedRps >= 0`, `maxBurstRps >= 0`, `currentDemandRps >= 0` integers, `tierWeight > 0`).',
      'Requirements:',
      '1. No service should ever be allocated more RPS than it actually wants or is permitted: each service\'s effective ceiling is `effCap_i = Math.min(maxBurstRps, currentDemandRps)`, and its effective protected reservation is `effFloor_i = Math.min(reservedRps, effCap_i)` (so quiet services with `currentDemandRps < reservedRps` only lock `currentDemandRps`, freeing their unused reservation for bursting services!).',
      '2. Total granted RPS equals `Math.min(globalRpsBudget, sum_i effCap_i)`, with `unclaimedRps = globalRpsBudget - sum(granted)`.',
      '3. If `globalRpsBudget < sum_i effFloor_i`, ration `globalRpsBudget` equally across `effFloor_i > 0` services capped at `effFloor_i` (breaking `+1` ties by larger `tierWeight`, then smaller `id`).',
      '4. If `globalRpsBudget >= sum_i effFloor_i`, grant each service at least `effFloor_i` and share `globalRpsBudget - sum(effFloor_i)` proportionally to `tierWeight` up to `effCap_i` (equalizing `(x*_i - effFloor_i) / tierWeight_i` across services with `effFloor_i < x*_i < effCap_i`), rounding to integer RPS without exceeding `effCap_i` (breaking `+1` ties by descending fractional part, larger `tierWeight`, lexicographically smaller `id`).',
      'Return `{ granted: Record<string, number>, unclaimedRps: number }`.',
    ].join('\n'),
    oracleCode: `${REFERENCE_WATERFILL_HELPER}
function reallocateApiRateLimits(globalRpsBudget, services) {
  const items = services.map(s => {
    const cap = Math.min(s.maxBurstRps, s.currentDemandRps);
    const floor = Math.min(s.reservedRps, cap);
    return { id: s.id, floor, cap, weight: s.tierWeight, tieWeight: s.tierWeight, active: true };
  });
  const { intX, used } = solveParametricWaterfill(globalRpsBudget, items, null);
  const granted = {};
  services.forEach((s, idx) => { granted[s.id] = intX[idx]; });
  return { granted, unclaimedRps: Math.max(0, globalRpsBudget - used) };
}`,
    naiveCode: `function reallocateApiRateLimits(globalRpsBudget, services) {
  const granted = {};
  let used = 0;
  for (const s of services) {
    const g = Math.min(s.maxBurstRps, s.reservedRps);
    granted[s.id] = g;
    used += g;
  }
  return { granted, unclaimedRps: globalRpsBudget - used };
}`,
    verifierSource: `((reallocateApiRateLimits) => {
      const svcs = [
        { id: 'quiet_auth', reservedRps: 200, maxBurstRps: 400, currentDemandRps: 30,  tierWeight: 5 }, // effCap=30, effFloor=30 (frees 170!)
        { id: 'burst_s1',   reservedRps: 50,  maxBurstRps: 80,  currentDemandRps: 500, tierWeight: 4 }, // effCap=80, effFloor=50 (+30)
        { id: 'burst_s2',   reservedRps: 50,  maxBurstRps: 110, currentDemandRps: 500, tierWeight: 3 }, // effCap=110, effFloor=50 (+60)
        { id: 'burst_s3',   reservedRps: 50,  maxBurstRps: 400, currentDemandRps: 300, tierWeight: 1 }, // effCap=300, effFloor=50
        { id: 'burst_s4',   reservedRps: 50,  maxBurstRps: 400, currentDemandRps: 300, tierWeight: 1 }, // effCap=300, effFloor=50
      ];
      // effFloors = 30 + 50*4 = 230. Budget = 401 -> surplus = 171:
      // quiet_auth already at effCap 30! burst_s1 saturates at +30, burst_s2 saturates at +60 -> remaining 81 split 40.5 / 40.5 -> s3=91, s4=90!
      const r = reallocateApiRateLimits(401, svcs);
      const sum = Object.values(r.granted).reduce((a, b) => a + b, 0);
      if (sum !== 401 || r.unclaimedRps !== 0) throw new Error('[StrandedSupply] sum=' + sum);
      const exp = { quiet_auth: 30, burst_s1: 80, burst_s2: 110, burst_s3: 91, burst_s4: 90 };
      if (JSON.stringify(r.granted) !== JSON.stringify(exp)) throw new Error('[WaterLevelOrTie] got ' + JSON.stringify(r.granted));
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 9: Clinical Vaccine Cold-Chain Hub & Clinic Allocator (`vaccine-coldchain-regional-doses`)
  // ---------------------------------------------------------------------------
  {
    id: 'vaccine-coldchain-regional-doses',
    fnName: 'allocateVaccineVials',
    spec: [
      'Implement `allocateVaccineVials(totalVials, clinics, coldChainHubCaps)` in JavaScript to distribute integer vaccine vials across clinics served by regional cold-chain transport hubs.',
      '- `totalVials`: non-negative integer.',
      '- `clinics`: array of `{ id: string, hubId: string, baselineVials: number, freezerCap: number, riskScore: number }` (`0 <= baselineVials <= freezerCap` integers, `riskScore > 0`; `sum_{i in h} baselineVials <= coldChainHubCaps[h]`).',
      '- `coldChainHubCaps`: `Record<string, number>` of integer hub transport limits.',
      'Requirements:',
      '1. Each clinic receives `0 <= x_i <= freezerCap`, and total vials routed through `hubId` never exceed `coldChainHubCaps[hubId]`. Total vials allocated equals the maximum feasible integer total `<= totalVials`, with `reserveStock = totalVials - sum(vials)`.',
      '2. Emergency Shortage (`totalVials < sum_i baselineVials`): ignore `riskScore` for continuous growth and ration `totalVials` equally (`weight = 1`) across clinics subject to `0 <= x_i <= baselineVials` (note: because `sum_{i in h} baselineVials <= coldChainHubCaps[h]`, hub caps never bind below `baselineVials`), breaking `+1` ties by larger `riskScore` and then lexicographically smaller `id`.',
      '3. Standard Distribution (`totalVials >= sum_i baselineVials`): every clinic receives at least `baselineVials`, and surplus above `baselineVials` scales proportionally to `riskScore` across clinics constrained by neither `freezerCap` nor `coldChainHubCaps[hubId]`, rounding to integer vials without exceeding any clinic or hub cap (breaking `+1` ties by descending fractional part, larger `riskScore`, lexicographically smaller `id`).',
      'Return `{ vials: Record<string, number>, reserveStock: number }`.',
    ].join('\n'),
    oracleCode: `${REFERENCE_WATERFILL_HELPER}
function allocateVaccineVials(totalVials, clinics, coldChainHubCaps) {
  const items = clinics.map(c => ({
    id: c.id,
    group: c.hubId,
    floor: c.baselineVials,
    cap: c.freezerCap,
    weight: c.riskScore,
    tieWeight: c.riskScore,
    active: true,
  }));
  const { intX, used } = solveParametricWaterfill(totalVials, items, coldChainHubCaps);
  const vials = {};
  clinics.forEach((c, idx) => { vials[c.id] = intX[idx]; });
  return { vials, reserveStock: Math.max(0, totalVials - used) };
}`,
    naiveCode: `function allocateVaccineVials(totalVials, clinics) {
  const vials = {};
  for (const c of clinics) vials[c.id] = c.baselineVials;
  return { vials, reserveStock: 0 };
}`,
    verifierSource: `((allocateVaccineVials) => {
      const clinics = [
        { id: 'C1', hubId: 'NORTH', baselineVials: 10, freezerCap: 100, riskScore: 3 },
        { id: 'C2', hubId: 'NORTH', baselineVials: 10, freezerCap: 100, riskScore: 1 },
        { id: 'C3', hubId: 'SOUTH', baselineVials: 10, freezerCap: 34,  riskScore: 4 },
        { id: 'C4', hubId: 'RURAL', baselineVials: 4,  freezerCap: 120, riskScore: 2 },
        { id: 'C5', hubId: 'RURAL', baselineVials: 10, freezerCap: 120, riskScore: 2 },
      ];
      const hubs = { NORTH: 80, SOUTH: 150, RURAL: 200 };
      // Emergency shortage test (totalVials = 31 < sum baselines = 44):
      // C4 caps at baseline 4 (rem = 27 across C1,C2,C3,C5 -> 6.75 each -> floors 6*4=24 + 3 remainders by riskScore C3(4), C1(3), C5(2) > C2(1) -> C3=7, C1=7, C5=7, C2=6!)
      const shortRes = allocateVaccineVials(31, clinics, hubs);
      const expShort = { C1: 7, C2: 6, C3: 7, C4: 4, C5: 7 };
      if (JSON.stringify(shortRes.vials) !== JSON.stringify(expShort)) throw new Error('[WaterLevelOrTie] shortage got ' + JSON.stringify(shortRes.vials));

      // Surplus multi-wave hub+freezer test (baselines = 44, totalVials = 181 -> rem = 137):
      // Wave 1 (sumW=12): C3 hits freezer 34 (+24) at alpha = 24/4 = 6! Consumes 72, rem = 65.
      //   At alpha=6: C1=28, C2=16 (NORTH=44/80, remGrp=36), C3=34(frozen), C4=16, C5=22.
      // Wave 2 (active C1[3], C2[1], C4[2], C5[2], sumW=8): NORTH hits remGrp=36 at dAlpha = 36/4 = 9! Consumes 72 > 65!!
      //   Aha: 65 < 72, so test totalVials = 193 (rem = 149 -> after wave 1 rem = 77 >= 72!):
      //   At +9 (consumes 72, rem=5): C1=28+27=55, C2=16+9=25 (NORTH=80, frozen!), C4=16+18=34, C5=22+18=40.
      //   Wave 3 (active C4[2], C5[2], sumW=4): rem=5 -> +2.5 each -> C4=37, C5=42!
      const surpRes = allocateVaccineVials(193, clinics, hubs);
      const expSurp = { C1: 55, C2: 25, C3: 34, C4: 37, C5: 42 };
      if (JSON.stringify(surpRes.vials) !== JSON.stringify(expSurp) || surpRes.reserveStock !== 0) {
        throw new Error('[WaterLevelOrTie] surplus got ' + JSON.stringify(surpRes));
      }
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 10: Oversold Airfreight Cargo Bay Load Balancer (`airfreight-pallet-load-balancer`)
  // ---------------------------------------------------------------------------
  {
    id: 'airfreight-pallet-load-balancer',
    fnName: 'allocateCargoHoldKg',
    spec: [
      'Implement `allocateCargoHoldKg(availablePayloadKg, bookings, bayMaxKg)` in JavaScript to assign integer kilograms of uplifted airfreight across cargo bays (`"FWD" | "MID" | "AFT"`).',
      '- `availablePayloadKg`: non-negative integer (`availablePayloadKg >= sum_{cleared} Math.min(guaranteedKg, tenderedKg)`).',
      '- `bookings`: array of `{ bookingId: string, bay: string, guaranteedKg: number, tenderedKg: number, yieldWeight: number, customsCleared: boolean }` (`guaranteedKg >= 0`, `tenderedKg >= 0` integers, `yieldWeight > 0`).',
      '- `bayMaxKg`: `Record<string, number>` of integer structural bay weight limits (`>= sum_{cleared i in bay} Math.min(guaranteedKg, tenderedKg)`).',
      'Requirements:',
      '1. Uncleared bookings (`customsCleared === false`) uplift `0` kg. Cleared bookings uplift between `floor_i = Math.min(guaranteedKg, tenderedKg)` and `tenderedKg`, and total uplifted weight in each `bay` never exceeds `bayMaxKg[bay]`.',
      '2. Total uplifted kg equals the maximum feasible integer total `<= availablePayloadKg`, with `unusedPayloadKg = availablePayloadKg - sum(upliftedKg)`.',
      '3. Above `floor_i`, payload shares proportionally to `yieldWeight` across all cleared bookings capped by neither `tenderedKg` nor `bayMaxKg[bay]`, rounding to integer kg without violating any booking or bay limit (breaking `+1` ties by descending fractional part, larger `yieldWeight`, lexicographically smaller `bookingId`).',
      'Return `{ upliftedKg: Record<string, number>, unusedPayloadKg: number }`.',
    ].join('\n'),
    oracleCode: `${REFERENCE_WATERFILL_HELPER}
function allocateCargoHoldKg(availablePayloadKg, bookings, bayMaxKg) {
  const items = bookings.map(b => {
    const cap = b.customsCleared ? b.tenderedKg : 0;
    const floor = Math.min(b.guaranteedKg, cap);
    return { id: b.bookingId, group: b.bay, floor, cap, weight: b.yieldWeight, tieWeight: b.yieldWeight, active: b.customsCleared };
  });
  const { intX, used } = solveParametricWaterfill(availablePayloadKg, items, bayMaxKg);
  const upliftedKg = {};
  bookings.forEach((b, idx) => { upliftedKg[b.bookingId] = intX[idx]; });
  return { upliftedKg, unusedPayloadKg: Math.max(0, availablePayloadKg - used) };
}`,
    naiveCode: `function allocateCargoHoldKg(availablePayloadKg, bookings) {
  const upliftedKg = {};
  for (const b of bookings) upliftedKg[b.bookingId] = 0;
  return { upliftedKg, unusedPayloadKg: availablePayloadKg };
}`,
    verifierSource: `((allocateCargoHoldKg) => {
      const bks = [
        { bookingId: 'AWB1', bay: 'FWD', guaranteedKg: 100, tenderedKg: 800, yieldWeight: 3, customsCleared: true },
        { bookingId: 'AWB2', bay: 'FWD', guaranteedKg: 100, tenderedKg: 800, yieldWeight: 1, customsCleared: true },
        { bookingId: 'AWB3', bay: 'MID', guaranteedKg: 100, tenderedKg: 260, yieldWeight: 4, customsCleared: true },
        { bookingId: 'AWB4', bay: 'AFT', guaranteedKg: 100, tenderedKg: 1500, yieldWeight: 1, customsCleared: true },
        { bookingId: 'AWB5', bay: 'AFT', guaranteedKg: 100, tenderedKg: 1500, yieldWeight: 1, customsCleared: true },
        { bookingId: 'AWB_HOLD', bay: 'FWD', guaranteedKg: 300, tenderedKg: 900, yieldWeight: 10, customsCleared: false },
      ];
      const bays = { FWD: 800, MID: 1200, AFT: 2000 };
      // Floors = 500. Payload = 1601 -> rem = 1101:
      // Wave 1 (sumW=10): AWB3 hits 260 (+160) at alpha = 40! Consumes 400, rem = 701.
      //   At alpha=40: AWB1=220, AWB2=140 (FWD=360/800, remGrp=440), AWB3=260(frozen), AWB4=140, AWB5=140.
      // Wave 2 (active AWB1[3], AWB2[1], AWB4[1], AWB5[1], sumW=6): FWD hits remGrp=440 at dAlpha = 110! Consumes 660, rem = 41.
      //   At +110: AWB1=220+330=550, AWB2=140+110=250 (FWD=800, frozen!), AWB4=250, AWB5=250.
      // Wave 3: rem = 41 -> +20.5 each -> AWB4=271, AWB5=270!
      const r = allocateCargoHoldKg(1601, bks, bays);
      const sum = Object.values(r.upliftedKg).reduce((a, b) => a + b, 0);
      if (sum !== 1601 || r.unusedPayloadKg !== 0) throw new Error('[StrandedSupply] sum=' + sum);
      const exp = { AWB1: 550, AWB2: 250, AWB3: 260, AWB4: 271, AWB5: 270, AWB_HOLD: 0 };
      if (JSON.stringify(r.upliftedKg) !== JSON.stringify(exp)) throw new Error('[WaterLevelOrTie] got ' + JSON.stringify(r.upliftedKg));
      return true;
    })`,
  },
];
