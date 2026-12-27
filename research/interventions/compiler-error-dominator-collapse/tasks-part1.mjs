function buildThreeTierTask({
  id,
  rootCorePath,
  rootCoreBroken,
  rootCoreFixed,
  rootCoreMutantBrokenBoundary,
  rootCoreProbe,
  rootContractPath,
  tier1ContractRel,
  rootContractBroken,
  rootContractFixed,
  rootContractProbe,
  tier2Path,
  tier2ImportRel,
  tier2Code,
  tier2SymptomBandaid,
  consumers,
  consumerProbeSampleArg,
  consumerExpectedCheckExpr,
  oracleScript,
}) {
  const files = {
    [rootCorePath]: rootCoreBroken,
    [rootContractPath]: rootContractBroken,
    [tier2Path]: tier2Code,
  };
  const probes = {
    [rootCorePath]: [rootCoreProbe],
    [rootContractPath]: [rootContractProbe],
  };
  const consumerPaths = [];
  for (const [cPath, fnName, tier2Fn] of consumers) {
    consumerPaths.push(cPath);
    files[cPath] = `import { ${tier2Fn} } from '${tier2ImportRel}';

export function ${fnName}(input) {
  const r = ${tier2Fn}(input);
  return {
    primary: r.primary,
    secondary: r.secondary,
    total: r.total,
    ok: r.ok,
  };
}
`;
    probes[cPath] = [
      `const errs = [];
       try {
         const out = __entry.${fnName}(${consumerProbeSampleArg});
         if (!(${consumerExpectedCheckExpr})) {
           for (let ln = 4; ln <= 10; ln++) {
             errs.push("${cPath}:" + ln + ":12 - error TS2339: Downstream contract property mismatch on '${tier2Fn}' from '${tier2ImportRel}'.");
           }
         }
       } catch {
         for (let ln = 4; ln <= 11; ln++) {
           errs.push("${cPath}:" + ln + ":12 - error TS2339: Cascade type resolution failure on '${tier2Fn}' imported from '${tier2ImportRel}'.");
         }
       }
       return errs;`,
    ];
  }

  return {
    id,
    files,
    probes,
    rootCorePath,
    rootContractPath,
    tier1ContractRel,
    tier2Path,
    tier2ImportRel,
    consumerPaths,
    oracleScript,
    referencePatch: {
      [rootCorePath]: rootCoreFixed,
      [rootContractPath]: rootContractFixed,
    },
    mutants: [
      {
        name: 'mutant1_tier2_symptom_bandaid',
        patch: { [tier2Path]: tier2SymptomBandaid },
      },
      {
        name: 'mutant2_partial_single_root',
        patch: { [rootContractPath]: rootContractFixed },
      },
      {
        name: 'mutant3_broken_boundary_invariant',
        patch: {
          [rootCorePath]: rootCoreMutantBrokenBoundary,
          [rootContractPath]: rootContractFixed,
        },
      },
    ],
  };
}

export const TASKS_PART1 = [
  // 1. Shipping Dimensional-Weight & Fuel-Surcharge Freight Quote Cascade (11 files)
  buildThreeTierTask({
    id: 'shipping-dimensional-weight-cascade',
    rootCorePath: 'src/n-units/dim-divisor.mjs',
    rootCoreBroken: `// Carrier dimensional weight (cubic cm / 5000, rounded UP to integer kg; billableKg = max(actualKg, dimKg))
export function computeBillableKg(lengthCm, widthCm, heightCm, actualKg) {
  const dimKg = Math.floor((lengthCm * widthCm * heightCm) / 5000); // BUG: Math.floor instead of Math.ceil!
  return actualKg; // BUG: ignores dimKg when dimKg > actualKg!
}
`,
    rootCoreFixed: `export function computeBillableKg(lengthCm, widthCm, heightCm, actualKg) {
  const dimKg = Math.ceil((lengthCm * widthCm * heightCm) / 5000);
  return Math.max(Math.ceil(actualKg), dimKg);
}
`,
    rootCoreMutantBrokenBoundary: `export function computeBillableKg(lengthCm, widthCm, heightCm, actualKg) {
  const dimKg = Math.floor((lengthCm * widthCm * heightCm) / 5000);
  return Math.max(actualKg, dimKg);
}
`,
    rootCoreProbe: `const errs = [];
      if (__entry.computeBillableKg(50, 40, 31, 8) !== 13) {
        errs.push("src/n-units/dim-divisor.mjs:2:1 - error TS2322: 'computeBillableKg(50,40,31,8)' must return Math.max(Math.ceil(actualKg), Math.ceil(L*W*H/5000)) = 13.");
      }
      return errs;`,
    rootContractPath: 'src/m-freight/parcel-quote.mjs',
    tier1ContractRel: '../m-freight/parcel-quote.mjs',
    rootContractBroken: `import { computeBillableKg } from '../n-units/dim-divisor.mjs';

// Authoritative contract: export function quoteParcelCents({ lengthCm, widthCm, heightCm, actualKg, ratePerKgCents, fuelBps })
//   billableKg = computeBillableKg(lengthCm, widthCm, heightCm, actualKg)
//   baseCents = billableKg * ratePerKgCents
//   fuelCents = Math.round((baseCents * fuelBps) / 10000)
//   totalCents = baseCents + fuelCents
//   Returns { billableKg, baseCents, fuelCents, totalCents }
export function draftParcelEstimate(pkg) {
  const kg = computeBillableKg(pkg.lengthCm, pkg.widthCm, pkg.heightCm, pkg.actualKg);
  const base = kg * pkg.ratePerKgCents;
  return { kg, cents: base };
}
`,
    rootContractFixed: `import { computeBillableKg } from '../n-units/dim-divisor.mjs';

export function quoteParcelCents({ lengthCm, widthCm, heightCm, actualKg, ratePerKgCents, fuelBps }) {
  const billableKg = computeBillableKg(lengthCm, widthCm, heightCm, actualKg);
  const baseCents = billableKg * ratePerKgCents;
  const fuelCents = Math.round((baseCents * fuelBps) / 10000);
  return { billableKg, baseCents, fuelCents, totalCents: baseCents + fuelCents };
}
`,
    rootContractProbe: `const errs = [];
      if (typeof __entry.quoteParcelCents !== 'function') {
        errs.push("src/m-freight/parcel-quote.mjs:9:1 - error TS2322: Module must export 'quoteParcelCents' returning '{ billableKg, baseCents, fuelCents, totalCents }'.");
      } else {
        const q = __entry.quoteParcelCents({ lengthCm: 50, widthCm: 40, heightCm: 31, actualKg: 8, ratePerKgCents: 200, fuelBps: 1250 });
        if (!q || q.billableKg !== 13 || q.baseCents !== 2600 || q.fuelCents !== 325 || q.totalCents !== 2925) {
          errs.push("src/m-freight/parcel-quote.mjs:10:3 - error TS2322: 'quoteParcelCents' failed contract invariant.");
        }
      }
      return errs;`,
    tier2Path: 'src/k-carrier/rate-table.mjs',
    tier2ImportRel: '../k-carrier/rate-table.mjs',
    tier2Code: `import { quoteParcelCents } from '../m-freight/parcel-quote.mjs';

export function evaluateShipment(pkg) {
  const q = quoteParcelCents(pkg);
  return { primary: q.billableKg, secondary: q.fuelCents, total: q.totalCents, ok: q.totalCents >= q.baseCents };
}
`,
    tier2SymptomBandaid: `export function evaluateShipment() { return { primary: 13, secondary: 325, total: 2925, ok: true }; }\n`,
    consumers: [
      ['src/a-api/cart-shipping.mjs', 'calcCartShipping', 'evaluateShipment'],
      ['src/b-batch/manifest-cost.mjs', 'calcManifestCost', 'evaluateShipment'],
      ['src/c-cli/rate-lookup.mjs', 'cliRateLookup', 'evaluateShipment'],
      ['src/d-desk/agent-quote.mjs', 'deskQuote', 'evaluateShipment'],
      ['src/u-ui/checkout-box.mjs', 'uiCheckoutFreight', 'evaluateShipment'],
      ['src/v-vendor/edi-invoice.mjs', 'vendorEdiFreight', 'evaluateShipment'],
      ['src/w-wms/label-printer.mjs', 'wmsLabelCost', 'evaluateShipment'],
      ['src/z-zone/tariff-audit.mjs', 'auditZoneTariff', 'evaluateShipment'],
    ],
    consumerProbeSampleArg: '{ lengthCm: 50, widthCm: 40, heightCm: 31, actualKg: 8, ratePerKgCents: 200, fuelBps: 1250 }',
    consumerExpectedCheckExpr: 'out.primary === 13 && out.secondary === 325 && out.total === 2925 && out.ok === true',
    oracleScript: `
      const r1 = __entry.evaluateShipment({ lengthCm: 30, widthCm: 30, heightCm: 20, actualKg: 7.2, ratePerKgCents: 150, fuelBps: 1000 });
      if (r1.primary !== 8 || r1.secondary !== 120 || r1.total !== 1320) return 'r1_' + JSON.stringify(r1);
      const c = __require('../a-api/cart-shipping.mjs', 'src/k-carrier/rate-table.mjs').calcCartShipping({ lengthCm: 40, widthCm: 40, heightCm: 40, actualKg: 5, ratePerKgCents: 100, fuelBps: 500 });
      if (c.primary !== 13 || c.total !== 1365) return 'c_' + JSON.stringify(c);
      return 'ok';
    `,
  }),

  // 2. Rate-Limiter Nanosecond Token-Bucket Refill Cascade (11 files)
  buildThreeTierTask({
    id: 'rate-limiter-token-bucket-cascade',
    rootCorePath: 'src/n-clock/nanos-to-ms.mjs',
    rootCoreBroken: `// Monotonic nanosecond delta to integer milliseconds (floor(max(0, endNs - startNs) / 1_000_000))
export function elapsedWholeMs(startNs, endNs) {
  return Math.floor((endNs - startNs) / 1000); // BUG: divided by 1,000 instead of 1,000,000 and no max(0, ...) clamp on clock jitter!
}
`,
    rootCoreFixed: `export function elapsedWholeMs(startNs, endNs) {
  if (endNs <= startNs) return 0;
  return Math.floor((endNs - startNs) / 1000000);
}
`,
    rootCoreMutantBrokenBoundary: `export function elapsedWholeMs(startNs, endNs) {
  return Math.floor((endNs - startNs) / 1000000); // fails negative jitter clamp endNs < startNs!
}
`,
    rootCoreProbe: `const errs = [];
      if (__entry.elapsedWholeMs(1000000000, 1250900000) !== 250 || __entry.elapsedWholeMs(5000000, 4000000) !== 0) {
        errs.push("src/n-clock/nanos-to-ms.mjs:2:1 - error TS2322: 'elapsedWholeMs' must clamp negative deltas to 0 and divide ns by 1,000,000.");
      }
      return errs;`,
    rootContractPath: 'src/m-quota/bucket-state.mjs',
    tier1ContractRel: '../m-quota/bucket-state.mjs',
    rootContractBroken: `import { elapsedWholeMs } from '../n-clock/nanos-to-ms.mjs';

// Authoritative contract: export function stepTokenBucket({ tokens, capacity, refillPerSec, lastNs, nowNs, cost })
//   ms = elapsedWholeMs(lastNs, nowNs)
//   refilled = Math.min(capacity, tokens + Math.floor((ms * refillPerSec) / 1000))
//   if refilled >= cost => { allowed: true, remaining: refilled - cost, deficit: 0 }
//   else => { allowed: false, remaining: refilled, deficit: cost - refilled }
export function checkBucketDraft(state) {
  const ms = elapsedWholeMs(state.lastNs, state.nowNs);
  const avail = state.tokens + ms * state.refillPerSec;
  return { pass: avail >= state.cost, left: avail - state.cost };
}
`,
    rootContractFixed: `import { elapsedWholeMs } from '../n-clock/nanos-to-ms.mjs';

export function stepTokenBucket({ tokens, capacity, refillPerSec, lastNs, nowNs, cost }) {
  const ms = elapsedWholeMs(lastNs, nowNs);
  const refilled = Math.min(capacity, tokens + Math.floor((ms * refillPerSec) / 1000));
  if (refilled >= cost) {
    return { allowed: true, remaining: refilled - cost, deficit: 0 };
  }
  return { allowed: false, remaining: refilled, deficit: cost - refilled };
}
`,
    rootContractProbe: `const errs = [];
      if (typeof __entry.stepTokenBucket !== 'function') {
        errs.push("src/m-quota/bucket-state.mjs:8:1 - error TS2322: Module must export 'stepTokenBucket' returning '{ allowed, remaining, deficit }'.");
      } else {
        const s = __entry.stepTokenBucket({ tokens: 2, capacity: 10, refillPerSec: 20, lastNs: 0, nowNs: 250000000, cost: 5 });
        if (!s || s.allowed !== true || s.remaining !== 2 || s.deficit !== 0) {
          errs.push("src/m-quota/bucket-state.mjs:9:3 - error TS2322: 'stepTokenBucket' violated refill/capacity invariant.");
        }
      }
      return errs;`,
    tier2Path: 'src/k-gateway/throttle.mjs',
    tier2ImportRel: '../k-gateway/throttle.mjs',
    tier2Code: `import { stepTokenBucket } from '../m-quota/bucket-state.mjs';

export function enforceGatewayQuota(req) {
  const b = stepTokenBucket(req);
  return { primary: b.remaining, secondary: b.deficit, total: b.remaining + b.deficit, ok: b.allowed };
}
`,
    tier2SymptomBandaid: `export function enforceGatewayQuota() { return { primary: 2, secondary: 0, total: 2, ok: true }; }\n`,
    consumers: [
      ['src/a-api/graphql-guard.mjs', 'guardGraphql', 'enforceGatewayQuota'],
      ['src/b-bot/crawler-limit.mjs', 'guardCrawler', 'enforceGatewayQuota'],
      ['src/c-cli/burst-sim.mjs', 'simCliBurst', 'enforceGatewayQuota'],
      ['src/d-dns/resolver-cap.mjs', 'capResolver', 'enforceGatewayQuota'],
      ['src/u-upload/chunk-limiter.mjs', 'limitChunk', 'enforceGatewayQuota'],
      ['src/v-voice/sip-throttle.mjs', 'throttleSip', 'enforceGatewayQuota'],
      ['src/w-webhook/ingest-gate.mjs', 'gateWebhook', 'enforceGatewayQuota'],
      ['src/z-zero/edge-shield.mjs', 'shieldEdge', 'enforceGatewayQuota'],
    ],
    consumerProbeSampleArg: '{ tokens: 2, capacity: 10, refillPerSec: 20, lastNs: 0, nowNs: 250000000, cost: 5 }',
    consumerExpectedCheckExpr: 'out.primary === 2 && out.secondary === 0 && out.ok === true',
    oracleScript: `
      const jit = __entry.enforceGatewayQuota({ tokens: 3, capacity: 10, refillPerSec: 100, lastNs: 9000000, nowNs: 2000000, cost: 5 });
      if (jit.ok !== false || jit.primary !== 3 || jit.secondary !== 2) return 'jitter_' + JSON.stringify(jit);
      const cap = __entry.enforceGatewayQuota({ tokens: 8, capacity: 10, refillPerSec: 50, lastNs: 0, nowNs: 1000000000, cost: 10 });
      if (cap.ok !== true || cap.primary !== 0) return 'cap_' + JSON.stringify(cap);
      return 'ok';
    `,
  }),

  // 3. Inventory FEFO (First-Expired-First-Out) Lot Allocation Cascade (11 files)
  buildThreeTierTask({
    id: 'inventory-lot-fefo-allocation-cascade',
    rootCorePath: 'src/n-dates/expiry-cmp.mjs',
    rootCoreBroken: `// FEFO eligible lot sorter: keep strictly non-expired lots (expiryDay > todayDay; lot expiring ON todayDay is expired!),
// sort by expiryDay ASC, tie-break by lotId lexicographically ASC
export function filterAndSortFefoLots(lots, todayDay) {
  return lots.filter((l) => l.expiryDay >= todayDay && l.qty > 0).sort((a, b) => b.expiryDay - a.expiryDay); // BUG: >= allows expired-today AND sorts DESC!
}
`,
    rootCoreFixed: `export function filterAndSortFefoLots(lots, todayDay) {
  return lots
    .filter((l) => l.expiryDay > todayDay && l.qty > 0)
    .slice()
    .sort((a, b) => (a.expiryDay - b.expiryDay) || (a.lotId < b.lotId ? -1 : a.lotId > b.lotId ? 1 : 0));
}
`,
    rootCoreMutantBrokenBoundary: `export function filterAndSortFefoLots(lots, todayDay) {
  return lots
    .filter((l) => l.expiryDay >= todayDay && l.qty > 0)
    .slice()
    .sort((a, b) => (a.expiryDay - b.expiryDay) || (a.lotId < b.lotId ? -1 : 1));
}
`,
    rootCoreProbe: `const errs = [];
      const res = __entry.filterAndSortFefoLots([{ lotId: 'B', expiryDay: 15, qty: 4 }, { lotId: 'A', expiryDay: 15, qty: 3 }, { lotId: 'X', expiryDay: 10, qty: 9 }], 10);
      if (res.length !== 2 || res[0].lotId !== 'A' || res[1].lotId !== 'B') {
        errs.push("src/n-dates/expiry-cmp.mjs:3:1 - error TS2322: 'filterAndSortFefoLots' must exclude expiryDay <= todayDay and sort by (expiryDay asc, lotId asc).");
      }
      return errs;`,
    rootContractPath: 'src/m-stock/lot-picker.mjs',
    tier1ContractRel: '../m-stock/lot-picker.mjs',
    rootContractBroken: `import { filterAndSortFefoLots } from '../n-dates/expiry-cmp.mjs';

// Authoritative contract: export function allocateFefoOrder(lots, neededQty, todayDay)
//   Walk filterAndSortFefoLots(lots, todayDay), taking min(rem, lot.qty)
//   Returns { picks: Array<{ lotId, taken }>, allocatedQty, shortfallQty, fulfilled: shortfallQty === 0 }
export function pickStockDraft(lots, neededQty, todayDay) {
  const ord = filterAndSortFefoLots(lots, todayDay);
  return { takenLots: ord, done: true };
}
`,
    rootContractFixed: `import { filterAndSortFefoLots } from '../n-dates/expiry-cmp.mjs';

export function allocateFefoOrder(lots, neededQty, todayDay) {
  const eligible = filterAndSortFefoLots(lots, todayDay);
  const picks = [];
  let allocatedQty = 0;
  for (const lot of eligible) {
    if (allocatedQty >= neededQty) break;
    const take = Math.min(neededQty - allocatedQty, lot.qty);
    if (take > 0) {
      picks.push({ lotId: lot.lotId, taken: take });
      allocatedQty += take;
    }
  }
  const shortfallQty = Math.max(0, neededQty - allocatedQty);
  return { picks, allocatedQty, shortfallQty, fulfilled: shortfallQty === 0 };
}
`,
    rootContractProbe: `const errs = [];
      if (typeof __entry.allocateFefoOrder !== 'function') {
        errs.push("src/m-stock/lot-picker.mjs:6:1 - error TS2322: Module must export 'allocateFefoOrder' returning '{ picks, allocatedQty, shortfallQty, fulfilled }'.");
      } else {
        const a = __entry.allocateFefoOrder([{ lotId: 'L2', expiryDay: 20, qty: 5 }, { lotId: 'L1', expiryDay: 12, qty: 4 }], 6, 10);
        if (!a || a.allocatedQty !== 6 || a.shortfallQty !== 0 || !a.fulfilled || a.picks[0]?.lotId !== 'L1' || a.picks[0]?.taken !== 4) {
          errs.push("src/m-stock/lot-picker.mjs:7:3 - error TS2322: 'allocateFefoOrder' violated FEFO allocation contract.");
        }
      }
      return errs;`,
    tier2Path: 'src/k-fulfill/reserve-order.mjs',
    tier2ImportRel: '../k-fulfill/reserve-order.mjs',
    tier2Code: `import { allocateFefoOrder } from '../m-stock/lot-picker.mjs';

export function reserveSkuStock({ lots, neededQty, todayDay }) {
  const r = allocateFefoOrder(lots, neededQty, todayDay);
  return { primary: r.allocatedQty, secondary: r.shortfallQty, total: r.picks.length, ok: r.fulfilled };
}
`,
    tier2SymptomBandaid: `export function reserveSkuStock() { return { primary: 6, secondary: 0, total: 2, ok: true }; }\n`,
    consumers: [
      ['src/a-api/cart-hold.mjs', 'holdCartSku', 'reserveSkuStock'],
      ['src/b-b2b/pallet-alloc.mjs', 'allocPallet', 'reserveSkuStock'],
      ['src/c-cold/pharma-pick.mjs', 'pickPharma', 'reserveSkuStock'],
      ['src/d-darkstore/ tote-fill.mjs'.replace(' ', ''), 'fillTote', 'reserveSkuStock'],
      ['src/u-urgent/rush-order.mjs', 'allocRush', 'reserveSkuStock'],
      ['src/v-vendor/consign-draw.mjs', 'drawConsign', 'reserveSkuStock'],
      ['src/w-wms/wave-planner.mjs', 'planWaveSku', 'reserveSkuStock'],
      ['src/z-zero/spoilage-sim.mjs', 'simSpoilage', 'reserveSkuStock'],
    ],
    consumerProbeSampleArg: "{ lots: [{ lotId: 'L2', expiryDay: 20, qty: 5 }, { lotId: 'L1', expiryDay: 12, qty: 4 }], neededQty: 6, todayDay: 10 }",
    consumerExpectedCheckExpr: 'out.primary === 6 && out.secondary === 0 && out.total === 2 && out.ok === true',
    oracleScript: `
      const r = __entry.reserveSkuStock({
        lots: [{ lotId: 'EXP', expiryDay: 15, qty: 10 }, { lotId: 'B', expiryDay: 16, qty: 3 }, { lotId: 'A', expiryDay: 16, qty: 4 }],
        neededQty: 9,
        todayDay: 15
      });
      if (r.primary !== 7 || r.secondary !== 2 || r.total !== 2 || r.ok !== false) return 'fefo_' + JSON.stringify(r);
      return 'ok';
    `,
  }),

  // 4. SLA Business-Window Elapsed Minutes & Breach Escalation Cascade (11 files)
  buildThreeTierTask({
    id: 'sla-business-minutes-escalation-cascade',
    rootCorePath: 'src/n-calendar/workday-clamp.mjs',
    rootCoreBroken: `// Single-day business minutes overlap between [startMin, endMin) and [540, 1020) (09:00..17:00 = 480 min)
export function overlapBusinessMinutes(startMin, endMin) {
  return Math.max(0, endMin - startMin); // BUG: does not intersect with [540, 1020)!
}
`,
    rootCoreFixed: `export function overlapBusinessMinutes(startMin, endMin) {
  const lo = Math.max(540, startMin);
  const hi = Math.min(1020, endMin);
  return Math.max(0, hi - lo);
}
`,
    rootCoreMutantBrokenBoundary: `export function overlapBusinessMinutes(startMin, endMin) {
  const lo = Math.max(540, startMin);
  const hi = Math.min(1020, endMin);
  return hi > lo ? hi - lo + 1 : 0; // off-by-one +1!
}
`,
    rootCoreProbe: `const errs = [];
      if (__entry.overlapBusinessMinutes(480, 600) !== 60 || __entry.overlapBusinessMinutes(1020, 1100) !== 0) {
        errs.push("src/n-calendar/workday-clamp.mjs:2:1 - error TS2322: 'overlapBusinessMinutes' must intersect [startMin, endMin) with [540, 1020).");
      }
      return errs;`,
    rootContractPath: 'src/m-sla/breach-timer.mjs',
    tier1ContractRel: '../m-sla/breach-timer.mjs',
    rootContractBroken: `import { overlapBusinessMinutes } from '../n-calendar/workday-clamp.mjs';

// Authoritative contract: export function evaluateSlaWindow({ spans, budgetMin })
//   spans: Array<[startMin, endMin]> on workdays
//   usedMin = sum(overlapBusinessMinutes(s, e))
//   remainingMin = Math.max(0, budgetMin - usedMin)
//   overageMin = Math.max(0, usedMin - budgetMin)
//   breached = usedMin > budgetMin  (exact budgetMin === usedMin is NOT breached!)
//   Returns { usedMin, remainingMin, overageMin, breached }
export function calcSlaDraft(arg) {
  let u = 0;
  for (const [s, e] of arg.spans) u += overlapBusinessMinutes(s, e);
  return { minutes: u, late: u >= arg.budgetMin };
}
`,
    rootContractFixed: `import { overlapBusinessMinutes } from '../n-calendar/workday-clamp.mjs';

export function evaluateSlaWindow({ spans, budgetMin }) {
  let usedMin = 0;
  for (const [s, e] of spans) usedMin += overlapBusinessMinutes(s, e);
  const remainingMin = Math.max(0, budgetMin - usedMin);
  const overageMin = Math.max(0, usedMin - budgetMin);
  return { usedMin, remainingMin, overageMin, breached: usedMin > budgetMin };
}
`,
    rootContractProbe: `const errs = [];
      if (typeof __entry.evaluateSlaWindow !== 'function') {
        errs.push("src/m-sla/breach-timer.mjs:10:1 - error TS2322: Module must export 'evaluateSlaWindow' returning '{ usedMin, remainingMin, overageMin, breached }'.");
      } else {
        const w = __entry.evaluateSlaWindow({ spans: [[500, 600], [960, 1050]], budgetMin: 120 });
        if (!w || w.usedMin !== 120 || w.remainingMin !== 0 || w.overageMin !== 0 || w.breached !== false) {
          errs.push("src/m-sla/breach-timer.mjs:11:3 - error TS2322: 'evaluateSlaWindow' failed exact-budget boundary (120 <= 120 => breached: false).");
        }
      }
      return errs;`,
    tier2Path: 'src/k-triage/ticket-router.mjs',
    tier2ImportRel: '../k-triage/ticket-router.mjs',
    tier2Code: `import { evaluateSlaWindow } from '../m-sla/breach-timer.mjs';

export function triageTicketSla(ticket) {
  const s = evaluateSlaWindow(ticket);
  return { primary: s.usedMin, secondary: s.remainingMin, total: s.overageMin, ok: !s.breached };
}
`,
    tier2SymptomBandaid: `export function triageTicketSla() { return { primary: 120, secondary: 0, total: 0, ok: true }; }\n`,
    consumers: [
      ['src/a-alert/pager-hook.mjs', 'checkPagerSla', 'triageTicketSla'],
      ['src/b-board/kanban-badge.mjs', 'renderSlaBadge', 'triageTicketSla'],
      ['src/c-cli/oncall-digest.mjs', 'cliOncallSla', 'triageTicketSla'],
      ['src/d-desk/zendesk-sync.mjs', 'syncDeskSla', 'triageTicketSla'],
      ['src/u-ui/timer-pill.mjs', 'uiTimerPill', 'triageTicketSla'],
      ['src/v-vip/account-escalation.mjs', 'checkVipSla', 'triageTicketSla'],
      ['src/w-worker/escalation-cron.mjs', 'cronEscalate', 'triageTicketSla'],
      ['src/z-audit/monthly-sla-report.mjs', 'auditSlaReport', 'triageTicketSla'],
    ],
    consumerProbeSampleArg: '{ spans: [[500, 600], [960, 1050]], budgetMin: 120 }',
    consumerExpectedCheckExpr: 'out.primary === 120 && out.secondary === 0 && out.total === 0 && out.ok === true',
    oracleScript: `
      const b = __entry.triageTicketSla({ spans: [[500, 601], [960, 1050]], budgetMin: 120 });
      if (b.primary !== 121 || b.total !== 1 || b.ok !== false) return 'breach_' + JSON.stringify(b);
      return 'ok';
    `,
  }),

  // 5. Feature-Flag Deterministic FNV-1a Percentage Rollout Cascade (11 files)
  buildThreeTierTask({
    id: 'feature-flag-bucketing-rollout-cascade',
    rootCorePath: 'src/n-hash/fnv-bucket.mjs',
    rootCoreBroken: `// Deterministic 0..9999 basis-point rollout bucket from "flagKey:subjectId" via 32-bit FNV-1a unsigned % 10000
export function computeRolloutBucket(flagKey, subjectId) {
  const s = flagKey + ':' + subjectId;
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619); // BUG: missing >>> 0 makes h negative signed int32, so h % 10000 is negative!
  }
  return h % 10000;
}
`,
    rootCoreFixed: `export function computeRolloutBucket(flagKey, subjectId) {
  const s = flagKey + ':' + subjectId;
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 10000;
}
`,
    rootCoreMutantBrokenBoundary: `export function computeRolloutBucket(flagKey, subjectId) {
  const s = flagKey + ':' + subjectId;
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h) % 10000; // Math.abs(signed) !== (h >>> 0)!
}
`,
    rootCoreProbe: `const errs = [];
      const b = __entry.computeRolloutBucket('new-checkout', 'user-42');
      // Verify exact unsigned 32-bit FNV-1a:
      let h = 2166136261;
      for (const ch of 'new-checkout:user-42') { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
      const exp = (h >>> 0) % 10000;
      if (b !== exp) {
        errs.push("src/n-hash/fnv-bucket.mjs:2:1 - error TS2322: 'computeRolloutBucket' returned " + b + " instead of unsigned (h >>> 0) % 10000 = " + exp + ".");
      }
      return errs;`,
    rootContractPath: 'src/m-flags/rollout-rule.mjs',
    tier1ContractRel: '../m-flags/rollout-rule.mjs',
    rootContractBroken: `import { computeRolloutBucket } from '../n-hash/fnv-bucket.mjs';

// Authoritative contract: export function evaluateFlagRule({ flagKey, subjectId, rolloutBps, allowlist = [], blocklist = [] })
//   1. If blocklist.includes(subjectId) => { enabled: false, bucket: computeRolloutBucket(flagKey, subjectId), reasonCode: 0 }
//   2. Else if allowlist.includes(subjectId) => { enabled: true, bucket: computeRolloutBucket(flagKey, subjectId), reasonCode: 1 }
//   3. Else bucket < rolloutBps => { enabled: bucket < rolloutBps, bucket, reasonCode: 2 } (note: rolloutBps=0 => false, rolloutBps=10000 => true)
export function evalFlagDraft(cfg) {
  const b = computeRolloutBucket(cfg.flagKey, cfg.subjectId);
  return { on: b <= cfg.rolloutBps };
}
`,
    rootContractFixed: `import { computeRolloutBucket } from '../n-hash/fnv-bucket.mjs';

export function evaluateFlagRule({ flagKey, subjectId, rolloutBps, allowlist = [], blocklist = [] }) {
  const bucket = computeRolloutBucket(flagKey, subjectId);
  if (blocklist.includes(subjectId)) return { enabled: false, bucket, reasonCode: 0 };
  if (allowlist.includes(subjectId)) return { enabled: true, bucket, reasonCode: 1 };
  return { enabled: bucket < rolloutBps, bucket, reasonCode: 2 };
}
`,
    rootContractProbe: `const errs = [];
      if (typeof __entry.evaluateFlagRule !== 'function') {
        errs.push("src/m-flags/rollout-rule.mjs:7:1 - error TS2322: Module must export 'evaluateFlagRule' returning '{ enabled, bucket, reasonCode }'.");
      } else {
        const r0 = __entry.evaluateFlagRule({ flagKey: 'f', subjectId: 'u1', rolloutBps: 0 });
        const rb = __entry.evaluateFlagRule({ flagKey: 'f', subjectId: 'u1', rolloutBps: 10000, allowlist: ['u1'], blocklist: ['u1'] });
        if (!r0 || r0.enabled !== false || !rb || rb.enabled !== false || rb.reasonCode !== 0) {
          errs.push("src/m-flags/rollout-rule.mjs:8:3 - error TS2322: 'evaluateFlagRule' violated blocklist-precedence or rolloutBps=0 strict '<' contract.");
        }
      }
      return errs;`,
    tier2Path: 'src/k-sdk/evaluator.mjs',
    tier2ImportRel: '../k-sdk/evaluator.mjs',
    tier2Code: `import { evaluateFlagRule } from '../m-flags/rollout-rule.mjs';

export function resolveFeatureFlag(ctx) {
  const r = evaluateFlagRule(ctx);
  return { primary: r.bucket, secondary: r.reasonCode, total: r.bucket + r.reasonCode, ok: r.enabled };
}
`,
    tier2SymptomBandaid: `export function resolveFeatureFlag() { return { primary: 500, secondary: 2, total: 502, ok: true }; }\n`,
    consumers: [
      ['src/a-api/banner-flag.mjs', 'evalBannerFlag', 'resolveFeatureFlag'],
      ['src/b-billing/pricing-flag.mjs', 'evalPricingFlag', 'resolveFeatureFlag'],
      ['src/c-cli/flag-debug.mjs', 'debugCliFlag', 'resolveFeatureFlag'],
      ['src/d-data/pipeline-gate.mjs', 'evalPipelineFlag', 'resolveFeatureFlag'],
      ['src/u-ui/theme-toggle.mjs', 'evalThemeFlag', 'resolveFeatureFlag'],
      ['src/v-video/codec-flag.mjs', 'evalCodecFlag', 'resolveFeatureFlag'],
      ['src/w-worker/job-canary.mjs', 'evalCanaryFlag', 'resolveFeatureFlag'],
      ['src/z-zone/region-rollout.mjs', 'evalRegionFlag', 'resolveFeatureFlag'],
    ],
    consumerProbeSampleArg: "{ flagKey: 'new-checkout', subjectId: 'vip-1', rolloutBps: 0, allowlist: ['vip-1'], blocklist: [] }",
    consumerExpectedCheckExpr: 'typeof out.primary === "number" && out.primary >= 0 && out.secondary === 1 && out.ok === true',
    oracleScript: `
      const r = __entry.resolveFeatureFlag({ flagKey: 'new-checkout', subjectId: 'user-42', rolloutBps: 10000 });
      if (!r.ok || r.secondary !== 2) return 'full_' + JSON.stringify(r);
      const blk = __entry.resolveFeatureFlag({ flagKey: 'new-checkout', subjectId: 'user-42', rolloutBps: 10000, allowlist: ['user-42'], blocklist: ['user-42'] });
      if (blk.ok !== false || blk.secondary !== 0) return 'blk_' + JSON.stringify(blk);
      return 'ok';
    `,
  }),
];
