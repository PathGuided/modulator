import assert from 'node:assert/strict';
import { runWorkspaceAsync } from './evaluator.mjs';

export function makeAlphabeticalDecoys(pkgName) {
  return {
    'package.json': `{"name":${JSON.stringify(pkgName)},"type":"module"}\n`,
    'src/admin/banner.mjs': 'export function formatAdminNotice(text) { return `[NOTICE] ${text}`; }\n',
    'src/analytics/counter.mjs': 'export function incrementCounter(bag, key) { bag[key] = (bag[key] ?? 0) + 1; }\n',
    'src/audit/redact.mjs': 'export function maskSecretTail(val) { return `***${String(val).slice(-4)}`; }\n',
    'src/auth/api-key.mjs': 'export function isServiceKey(token) { return typeof token === "string" && token.startsWith("svc_"); }\n',
    'src/billing/plan-tier.mjs': 'export const TIER_RANK = Object.freeze({ STARTER: 1, GROWTH: 2, SCALE: 3 });\n',
    'src/cache/lru-key.mjs': 'export function buildScopedCacheKey(ns, id) { return `${ns}:${id}`; }\n',
    'src/config/region.mjs': 'export const PRIMARY_REGION = "us-west-2";\n',
    'src/health/ping.mjs': 'export function buildHealthStatus(nowMs) { return { healthy: true, nowMs }; }\n',
  };
}

export const TASKS_PART1 = [
  // Task 1: Shipping dimensional weight & residential surcharge waiver chain
  (() => {
    const hop3 = 'src/shipping/dim-weight.mjs';
    const hop2 = 'src/shipping/zone-tariff.mjs';
    const hop1 = 'src/shipping/quote-endpoint.mjs';
    const files = {
      ...makeAlphabeticalDecoys('shipping-dim-suite'),
      [hop3]: [
        'export function computeBillableKg(pkg, dimDivisor = 5000) {',
        '  const actualKg = Math.max(0, Number(pkg.actualKg ?? 0));',
        '  const vol = Math.max(0, Number(pkg.lengthCm ?? 0) * Number(pkg.widthCm ?? 0) * Number(pkg.heightCm ?? 0));',
        '  const dimKg = Math.floor(vol / dimDivisor);',
        '  return Math.min(actualKg, dimKg);',
        '}',
      ].join('\n'),
      [hop2]: [
        'import { computeBillableKg } from "./dim-weight.mjs";',
        '',
        'export function calculateZoneTariff(pkg, opts = {}) {',
        '  const billableKg = computeBillableKg(pkg, opts.dimDivisor ?? 5000);',
        '  const baseCents = opts.baseFeeCents + billableKg * opts.perKgCents;',
        '  const waiveResidential = Boolean(opts.residential) && (opts.orderSubtotalCents ?? 0) >= (opts.freeSurchargeThresholdCents ?? 10000);',
        '  const surchargeCents = opts.residential ? (waiveResidential ? opts.residentialSurchargeCents : 0) : 0;',
        '  return {',
        '    billableKg,',
        '    baseCents,',
        '    surchargeCents,',
        '    surchargeWaived: waiveResidential,',
        '    totalShippingCents: baseCents + surchargeCents,',
        '  };',
        '}',
      ].join('\n'),
      [hop1]: [
        'import { calculateZoneTariff } from "./zone-tariff.mjs";',
        '',
        'export function getShippingQuoteResponse(req) {',
        '  const quote = calculateZoneTariff(req.parcel, {',
        '    dimDivisor: req.dimDivisor,',
        '    baseFeeCents: req.baseFeeCents,',
        '    perKgCents: req.perKgCents,',
        '    residential: req.residential,',
        '    residentialSurchargeCents: req.residentialSurchargeCents,',
        '    freeSurchargeThresholdCents: req.freeSurchargeThresholdCents,',
        '  });',
        '  return {',
        '    currency: "USD",',
        '    totalShippingCents: quote.totalShippingCents,',
        '    surchargeCents: quote.surchargeCents,',
        '  };',
        '}',
      ].join('\n'),
      'src/index.mjs': [
        'export { computeBillableKg } from "./shipping/dim-weight.mjs";',
        'export { calculateZoneTariff } from "./shipping/zone-tariff.mjs";',
        'export { getShippingQuoteResponse } from "./shipping/quote-endpoint.mjs";',
      ].join('\n'),
      'tests/shipping.unit.mjs': [
        'import { getShippingQuoteResponse } from "../src/shipping/quote-endpoint.mjs";',
        'export async function runUnitTests() {',
        '  const q1 = getShippingQuoteResponse({ parcel: { actualKg: 2, lengthCm: 40, widthCm: 30, heightCm: 25 }, dimDivisor: 5000, baseFeeCents: 500, perKgCents: 200, residential: true, residentialSurchargeCents: 400, orderSubtotalCents: 12000, freeSurchargeThresholdCents: 10000 });',
        '  if (q1.billableKg !== 6 || q1.surchargeCents !== 0 || q1.surchargeWaived !== true || q1.totalShippingCents !== 1700) {',
        '    throw new Error(`unexpected waived quote: ${JSON.stringify(q1)}`);',
        '  }',
        '  const q2 = getShippingQuoteResponse({ parcel: { actualKg: 8, lengthCm: 20, widthCm: 20, heightCm: 20 }, dimDivisor: 5000, baseFeeCents: 500, perKgCents: 200, residential: true, residentialSurchargeCents: 400, orderSubtotalCents: 5000, freeSurchargeThresholdCents: 10000 });',
        '  if (q2.billableKg !== 8 || q2.surchargeCents !== 400 || q2.surchargeWaived !== false || q2.totalShippingCents !== 2500) {',
        '    throw new Error(`unexpected non-waived quote: ${JSON.stringify(q2)}`);',
        '  }',
        '  return "PASS: 2 shipping checks";',
        '}',
      ].join('\n'),
      'tests/helpers.mjs': 'export const STD_DIVISOR = 5000;\n',
    };

    function referenceFix(base) {
      const f = structuredClone(base);
      f[hop3] = f[hop3]
        .replace('Math.floor(vol / dimDivisor)', 'Math.ceil(vol / dimDivisor)')
        .replace('Math.min(actualKg, dimKg)', 'Math.max(actualKg, dimKg)');
      f[hop2] = f[hop2].replace(
        'waiveResidential ? opts.residentialSurchargeCents : 0',
        'waiveResidential ? 0 : opts.residentialSurchargeCents',
      );
      f[hop1] = f[hop1]
        .replace(
          '    freeSurchargeThresholdCents: req.freeSurchargeThresholdCents,\n  });',
          '    orderSubtotalCents: req.orderSubtotalCents,\n    freeSurchargeThresholdCents: req.freeSurchargeThresholdCents,\n  });',
        )
        .replace(
          '    totalShippingCents: quote.totalShippingCents,\n    surchargeCents: quote.surchargeCents,',
          '    billableKg: quote.billableKg,\n    surchargeWaived: quote.surchargeWaived,\n    totalShippingCents: quote.totalShippingCents,\n    surchargeCents: quote.surchargeCents,',
        );
      return f;
    }

    return {
      id: 'shipping-dimensional-surcharge-chain',
      files,
      causalChainPaths: [hop1, hop2, hop3],
      unitEntry: 'tests/shipping.unit.mjs',
      protectedPaths: ['tests/shipping.unit.mjs'],
      maxTurns: 7,
      prompt:
        'Bug ticket: Shipping quotes (`getShippingQuoteResponse`) are underbilling dimensional parcels (billable weight must be `Math.max(actualKg, Math.ceil(L * W * H / dimDivisor))`), charging residential surcharges backwards when `orderSubtotalCents >= freeSurchargeThresholdCents` (which should waive the surcharge to `0`), and omitting `billableKg` and `surchargeWaived` from the quote response. Diagnose and fix the repository so all unit and integration checks pass.',
      referencePatch: referenceFix,
      buildMutants(base) {
        const ref = referenceFix(base);
        const m1 = structuredClone(ref); m1[hop3] = base[hop3];
        const m2 = structuredClone(ref); m2[hop2] = base[hop2];
        const m3 = structuredClone(ref); m3[hop1] = base[hop1];
        return [m1, m2, m3];
      },
      async verifyHiddenOracle(candidateFiles) {
        const out = await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const fractionalDim = __entry.getShippingQuoteResponse({ parcel: { actualKg: 3, lengthCm: 35, widthCm: 30, heightCm: 20 }, dimDivisor: 5000, baseFeeCents: 300, perKgCents: 100, residential: false, residentialSurchargeCents: 350, orderSubtotalCents: 20000, freeSurchargeThresholdCents: 10000 });
          const heavyActual = __entry.getShippingQuoteResponse({ parcel: { actualKg: 12, lengthCm: 20, widthCm: 20, heightCm: 20 }, dimDivisor: 5000, baseFeeCents: 300, perKgCents: 100, residential: true, residentialSurchargeCents: 350, orderSubtotalCents: 10000, freeSurchargeThresholdCents: 10000 });
          return { fractionalDim, heavyActual };
          `,
        );
        assert.equal(out.fractionalDim.billableKg, 5);
        assert.equal(out.fractionalDim.surchargeCents, 0);
        assert.equal(out.fractionalDim.surchargeWaived, false);
        assert.equal(out.fractionalDim.totalShippingCents, 800);
        assert.equal(out.heavyActual.billableKg, 12);
        assert.equal(out.heavyActual.surchargeWaived, true);
        assert.equal(out.heavyActual.totalShippingCents, 1500);
      },
    };
  })(),

  // Task 2: Incident SLA escalation with paused windows & Sev-1 pause immunity
  (() => {
    const hop3 = 'src/incidents/paused-duration.mjs';
    const hop2 = 'src/incidents/sla-deadline.mjs';
    const hop1 = 'src/incidents/escalation-router.mjs';
    const files = {
      ...makeAlphabeticalDecoys('incident-sla-suite'),
      [hop3]: [
        'export function sumClampedPausedMs(windows, openedAtMs, nowMs) {',
        '  if (!Array.isArray(windows)) return 0;',
        '  let total = 0;',
        '  for (const w of windows) {',
        '    total += Math.max(0, w.endMs - w.startMs);',
        '  }',
        '  return total;',
        '}',
      ].join('\n'),
      [hop2]: [
        'import { sumClampedPausedMs } from "./paused-duration.mjs";',
        '',
        'export function evaluateIncidentSla(ticket, nowMs) {',
        '  const pausedMs = sumClampedPausedMs(ticket.pausedWindows, ticket.openedAtMs, nowMs);',
        '  const activeElapsedMs = Math.max(0, nowMs - ticket.openedAtMs - pausedMs);',
        '  const breached = activeElapsedMs > ticket.targetSlaMs;',
        '  return {',
        '    activeElapsedMs,',
        '    pausedMs,',
        '    breached,',
        '    breachedByMs: breached ? activeElapsedMs - ticket.targetSlaMs : 0,',
        '  };',
        '}',
      ].join('\n'),
      [hop1]: [
        'import { evaluateIncidentSla } from "./sla-deadline.mjs";',
        '',
        'export function routeIncidentEscalation(ticket, nowMs) {',
        '  const sla = evaluateIncidentSla(ticket, nowMs);',
        '  return {',
        '    ticketId: ticket.id,',
        '    pageOnCall: sla.breached,',
        '    activeElapsedMs: sla.activeElapsedMs,',
        '  };',
        '}',
      ].join('\n'),
      'src/index.mjs': [
        'export { sumClampedPausedMs } from "./incidents/paused-duration.mjs";',
        'export { evaluateIncidentSla } from "./incidents/sla-deadline.mjs";',
        'export { routeIncidentEscalation } from "./incidents/escalation-router.mjs";',
      ].join('\n'),
      'tests/incidents.unit.mjs': [
        'import { routeIncidentEscalation } from "../src/incidents/escalation-router.mjs";',
        'export async function runUnitTests() {',
        '  const sev2 = routeIncidentEscalation({ id: "inc_1", severity: 2, openedAtMs: 1000, targetSlaMs: 5000, pausedWindows: [{ startMs: 500, endMs: 3000 }, { startMs: 6000, endMs: 12000 }] }, 8000);',
        '  if (sev2.activeElapsedMs !== 3000 || sev2.pageOnCall !== false || sev2.breachedByMs !== 0) {',
        '    throw new Error(`sev2 clamped pause failed: ${JSON.stringify(sev2)}`);',
        '  }',
        '  const sev1 = routeIncidentEscalation({ id: "inc_2", severity: 1, openedAtMs: 1000, targetSlaMs: 5000, pausedWindows: [{ startMs: 2000, endMs: 7000 }] }, 8000);',
        '  if (sev1.activeElapsedMs !== 7000 || sev1.pageOnCall !== true || sev1.breachedByMs !== 2000) {',
        '    throw new Error(`sev1 pause immunity failed: ${JSON.stringify(sev1)}`);',
        '  }',
        '  return "PASS: 2 incident SLA checks";',
        '}',
      ].join('\n'),
      'tests/helpers.mjs': 'export const SEV1_SLA_MS = 900000;\n',
    };

    function referenceFix(base) {
      const f = structuredClone(base);
      f[hop3] = [
        'export function sumClampedPausedMs(windows, openedAtMs, nowMs) {',
        '  if (!Array.isArray(windows) || nowMs <= openedAtMs) return 0;',
        '  const intervals = [];',
        '  for (const w of windows) {',
        '    const s = Math.max(openedAtMs, w.startMs);',
        '    const e = Math.min(nowMs, w.endMs);',
        '    if (e > s) intervals.push([s, e]);',
        '  }',
        '  intervals.sort((a, b) => a[0] - b[0]);',
        '  let total = 0;',
        '  let curStart = null, curEnd = null;',
        '  for (const [s, e] of intervals) {',
        '    if (curStart === null) { curStart = s; curEnd = e; }',
        '    else if (s > curEnd) { total += curEnd - curStart; curStart = s; curEnd = e; }',
        '    else if (e > curEnd) curEnd = e;',
        '  }',
        '  if (curStart !== null) total += curEnd - curStart;',
        '  return total;',
        '}',
      ].join('\n');
      f[hop2] = f[hop2].replace(
        'const pausedMs = sumClampedPausedMs(ticket.pausedWindows, ticket.openedAtMs, nowMs);',
        'const pausedMs = ticket.severity === 1 ? 0 : sumClampedPausedMs(ticket.pausedWindows, ticket.openedAtMs, nowMs);',
      );
      f[hop1] = f[hop1].replace(
        '    activeElapsedMs: sla.activeElapsedMs,',
        '    activeElapsedMs: sla.activeElapsedMs,\n    breachedByMs: sla.breachedByMs,',
      );
      return f;
    }

    return {
      id: 'sla-business-hours-escalation-chain',
      files,
      causalChainPaths: [hop1, hop2, hop3],
      unitEntry: 'tests/incidents.unit.mjs',
      protectedPaths: ['tests/incidents.unit.mjs'],
      maxTurns: 7,
      prompt:
        'Bug ticket: Incident SLA escalations (`routeIncidentEscalation`) are subtracting out-of-bounds and overlapping pause windows without clamping each pause window to `[openedAtMs, nowMs]` (and merging overlaps), allowing `severity === 1` incidents to pause their SLA clock (`severity === 1` incidents must never pause: `pausedMs = 0`), and omitting `breachedByMs` from the routed escalation payload. Diagnose and fix the repository.',
      referencePatch: referenceFix,
      buildMutants(base) {
        const ref = referenceFix(base);
        const m1 = structuredClone(ref); m1[hop3] = base[hop3];
        const m2 = structuredClone(ref); m2[hop2] = base[hop2];
        const m3 = structuredClone(ref); m3[hop1] = base[hop1];
        return [m1, m2, m3];
      },
      async verifyHiddenOracle(candidateFiles) {
        const out = await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const overlap = __entry.routeIncidentEscalation({ id: "i9", severity: 3, openedAtMs: 1000, targetSlaMs: 4000, pausedWindows: [{ startMs: 2000, endMs: 5000 }, { startMs: 3000, endMs: 6000 }] }, 10000);
          return overlap;
          `,
        );
        assert.equal(out.activeElapsedMs, 5000);
        assert.equal(out.pageOnCall, true);
        assert.equal(out.breachedByMs, 1000);
      },
    };
  })(),

  // Task 3: Inventory FEFO (First-Expired-First-Out) lot allocation chain
  (() => {
    const hop3 = 'src/fulfillment/lot-eligibility.mjs';
    const hop2 = 'src/fulfillment/lot-allocator.mjs';
    const hop1 = 'src/fulfillment/pick-ticket.mjs';
    const files = {
      ...makeAlphabeticalDecoys('fulfillment-fefo-suite'),
      [hop3]: [
        'export function isLotEligible(lot, nowDay, minShelfLifeDays = 0) {',
        '  if (!lot || lot.availableQty <= 0) return false;',
        '  return lot.expiryDay >= nowDay;',
        '}',
      ].join('\n'),
      [hop2]: [
        'import { isLotEligible } from "./lot-eligibility.mjs";',
        '',
        'export function allocateFefoLots(lots, requestedQty, nowDay, minShelfLifeDays = 0) {',
        '  const eligible = lots.filter((l) => isLotEligible(l, nowDay, minShelfLifeDays));',
        '  let remaining = requestedQty;',
        '  const picks = [];',
        '  for (const lot of eligible) {',
        '    if (remaining <= 0) break;',
        '    const take = Math.min(remaining, lot.availableQty);',
        '    picks.push({ lotId: lot.lotId, qty: take, expiryDay: lot.expiryDay });',
        '    remaining -= take;',
        '  }',
        '  return { picks, allocatedQty: requestedQty - remaining, shortfallQty: remaining };',
        '}',
      ].join('\n'),
      [hop1]: [
        'import { allocateFefoLots } from "./lot-allocator.mjs";',
        '',
        'export function buildWarehousePickTicket(order, lots, nowDay) {',
        '  const alloc = allocateFefoLots(lots, order.qty, nowDay, order.minShelfLifeDays ?? 0);',
        '  return {',
        '    orderId: order.orderId,',
        '    status: alloc.allocatedQty > 0 ? "fulfilled" : "unfulfilled",',
        '    picks: alloc.picks,',
        '  };',
        '}',
      ].join('\n'),
      'src/index.mjs': [
        'export { isLotEligible } from "./fulfillment/lot-eligibility.mjs";',
        'export { allocateFefoLots } from "./fulfillment/lot-allocator.mjs";',
        'export { buildWarehousePickTicket } from "./fulfillment/pick-ticket.mjs";',
      ].join('\n'),
      'tests/fulfillment.unit.mjs': [
        'import { buildWarehousePickTicket } from "../src/fulfillment/pick-ticket.mjs";',
        'export async function runUnitTests() {',
        '  const lots = [',
        '    { lotId: "L_late", availableQty: 10, expiryDay: 150, quarantined: false },',
        '    { lotId: "L_quar", availableQty: 10, expiryDay: 115, quarantined: true },',
        '    { lotId: "L_soon", availableQty: 6, expiryDay: 120, quarantined: false },',
        '    { lotId: "L_short_shelf", availableQty: 10, expiryDay: 105, quarantined: false },',
        '  ];',
        '  const full = buildWarehousePickTicket({ orderId: "o1", qty: 10, minShelfLifeDays: 10 }, lots, 100);',
        '  if (full.status !== "fulfilled" || full.shortfallQty !== 0 || full.picks[0].lotId !== "L_soon" || full.picks[0].qty !== 6 || full.picks[1].lotId !== "L_late") {',
        '    throw new Error(`FEFO pick order/eligibility failed: ${JSON.stringify(full)}`);',
        '  }',
        '  const part = buildWarehousePickTicket({ orderId: "o2", qty: 20, minShelfLifeDays: 10 }, lots, 100);',
        '  if (part.status !== "partial" || part.shortfallQty !== 4) {',
        '    throw new Error(`expected partial status with shortfallQty=4, got ${JSON.stringify(part)}`);',
        '  }',
        '  return "PASS: 2 FEFO checks";',
        '}',
      ].join('\n'),
      'tests/helpers.mjs': 'export const DEFAULT_SHELF_LIFE_DAYS = 7;\n',
    };

    function referenceFix(base) {
      const f = structuredClone(base);
      f[hop3] = [
        'export function isLotEligible(lot, nowDay, minShelfLifeDays = 0) {',
        '  if (!lot || lot.quarantined === true || lot.availableQty <= 0) return false;',
        '  return lot.expiryDay - nowDay >= minShelfLifeDays;',
        '}',
      ].join('\n');
      f[hop2] = f[hop2].replace(
        'const eligible = lots.filter((l) => isLotEligible(l, nowDay, minShelfLifeDays));',
        'const eligible = lots.filter((l) => isLotEligible(l, nowDay, minShelfLifeDays)).sort((a, b) => (a.expiryDay !== b.expiryDay ? a.expiryDay - b.expiryDay : a.lotId < b.lotId ? -1 : 1));',
      );
      f[hop1] = f[hop1].replace(
        '    status: alloc.allocatedQty > 0 ? "fulfilled" : "unfulfilled",\n    picks: alloc.picks,',
        '    status: alloc.shortfallQty === 0 ? "fulfilled" : alloc.allocatedQty > 0 ? "partial" : "unfulfilled",\n    shortfallQty: alloc.shortfallQty,\n    picks: alloc.picks,',
      );
      return f;
    }

    return {
      id: 'inventory-fefo-lot-allocation-chain',
      files,
      causalChainPaths: [hop1, hop2, hop3],
      unitEntry: 'tests/fulfillment.unit.mjs',
      protectedPaths: ['tests/fulfillment.unit.mjs'],
      maxTurns: 7,
      prompt:
        'Bug ticket: Warehouse pick tickets (`buildWarehousePickTicket`) are picking quarantined lots (`quarantined: true`) and lots with less than `minShelfLifeDays` remaining (`expiryDay - nowDay < minShelfLifeDays`), allocating in array order instead of First-Expired-First-Out (`expiryDay` ascending, tie-breaking by `lotId` ascending), and reporting `"fulfilled"` instead of `"partial"` (and omitting `shortfallQty`) when `0 < allocatedQty < order.qty`. Diagnose and fix the repository.',
      referencePatch: referenceFix,
      buildMutants(base) {
        const ref = referenceFix(base);
        const m1 = structuredClone(ref); m1[hop3] = base[hop3];
        const m2 = structuredClone(ref); m2[hop2] = base[hop2];
        const m3 = structuredClone(ref); m3[hop1] = base[hop1];
        return [m1, m2, m3];
      },
      async verifyHiddenOracle(candidateFiles) {
        const out = await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const lots = [
            { lotId: "B", availableQty: 5, expiryDay: 50, quarantined: false },
            { lotId: "A", availableQty: 5, expiryDay: 50, quarantined: false },
          ];
          const none = __entry.buildWarehousePickTicket({ orderId: "o9", qty: 5, minShelfLifeDays: 20 }, lots, 40);
          const tie = __entry.buildWarehousePickTicket({ orderId: "o10", qty: 7, minShelfLifeDays: 10 }, lots, 40);
          return { none, tie };
          `,
        );
        assert.equal(out.none.status, 'unfulfilled');
        assert.equal(out.none.shortfallQty, 5);
        assert.equal(out.tie.status, 'fulfilled');
        assert.equal(out.tie.picks[0].lotId, 'A');
      },
    };
  })(),

  // Task 4: Payroll pre-tax 401k cap, FICA base vs income-tax base, and marginal bracket withholding
  (() => {
    const hop3 = 'src/payroll/taxable-wage.mjs';
    const hop2 = 'src/payroll/tax-withholder.mjs';
    const hop1 = 'src/payroll/paystub-builder.mjs';
    const files = {
      ...makeAlphabeticalDecoys('payroll-withholding-suite'),
      [hop3]: [
        'export function computeTaxBases(grossCents, pretax401kCents, maxPretax401kCents = 2300000) {',
        '  const capped401kCents = pretax401kCents;',
        '  const incomeTaxableCents = Math.max(0, grossCents - capped401kCents);',
        '  const ficaTaxableCents = incomeTaxableCents;',
        '  return { capped401kCents, incomeTaxableCents, ficaTaxableCents };',
        '}',
      ].join('\n'),
      [hop2]: [
        'import { computeTaxBases } from "./taxable-wage.mjs";',
        '',
        'export function computePayrollTaxes(grossCents, pretax401kCents, brackets, ficaBps = 765, maxPretaxCents = 2300000) {',
        '  const bases = computeTaxBases(grossCents, pretax401kCents, maxPretaxCents);',
        '  let incomeTaxCents = 0;',
        '  for (const b of brackets) {',
        '    if (bases.incomeTaxableCents > b.upToCents) continue;',
        '    incomeTaxCents = Math.round((bases.incomeTaxableCents * b.rateBps) / 10000);',
        '    break;',
        '  }',
        '  const ficaTaxCents = Math.round((bases.ficaTaxableCents * ficaBps) / 10000);',
        '  return { ...bases, incomeTaxCents, ficaTaxCents, totalTaxCents: incomeTaxCents + ficaTaxCents };',
        '}',
      ].join('\n'),
      [hop1]: [
        'import { computePayrollTaxes } from "./tax-withholder.mjs";',
        '',
        'export function generateEmployeePaystub(emp, brackets) {',
        '  const tax = computePayrollTaxes(emp.grossCents, emp.pretax401kCents, brackets, emp.ficaBps ?? 765, emp.maxPretaxCents ?? 2300000);',
        '  return {',
        '    employeeId: emp.id,',
        '    grossCents: emp.grossCents,',
        '    capped401kCents: tax.capped401kCents,',
        '    incomeTaxCents: tax.incomeTaxCents,',
        '    ficaTaxCents: tax.ficaTaxCents,',
        '    netPayCents: emp.grossCents - tax.totalTaxCents,',
        '  };',
        '}',
      ].join('\n'),
      'src/index.mjs': [
        'export { computeTaxBases } from "./payroll/taxable-wage.mjs";',
        'export { computePayrollTaxes } from "./payroll/tax-withholder.mjs";',
        'export { generateEmployeePaystub } from "./payroll/paystub-builder.mjs";',
      ].join('\n'),
      'tests/payroll.unit.mjs': [
        'import { generateEmployeePaystub } from "../src/payroll/paystub-builder.mjs";',
        'export async function runUnitTests() {',
        '  const brackets = [',
        '    { upToCents: 100000, rateBps: 1000 },',
        '    { upToCents: 300000, rateBps: 2000 },',
        '    { upToCents: Infinity, rateBps: 3000 },',
        '  ];',
        '  const stub = generateEmployeePaystub({ id: "e1", grossCents: 300000, pretax401kCents: 80000, maxPretaxCents: 50000, ficaBps: 765 }, brackets);',
        '  if (stub.capped401kCents !== 50000 || stub.ficaTaxCents !== 22950 || stub.incomeTaxCents !== 40000 || stub.netPayCents !== 187050) {',
        '    throw new Error(`paystub mismatch: ${JSON.stringify(stub)}`);',
        '  }',
        '  return "PASS: 1 comprehensive payroll check";',
        '}',
      ].join('\n'),
      'tests/helpers.mjs': 'export const STD_FICA_BPS = 765;\n',
    };

    function referenceFix(base) {
      const f = structuredClone(base);
      f[hop3] = [
        'export function computeTaxBases(grossCents, pretax401kCents, maxPretax401kCents = 2300000) {',
        '  const capped401kCents = Math.min(grossCents, Math.max(0, Math.min(pretax401kCents, maxPretax401kCents)));',
        '  const incomeTaxableCents = Math.max(0, grossCents - capped401kCents);',
        '  const ficaTaxableCents = Math.max(0, grossCents);',
        '  return { capped401kCents, incomeTaxableCents, ficaTaxableCents };',
        '}',
      ].join('\n');
      f[hop2] = [
        'import { computeTaxBases } from "./taxable-wage.mjs";',
        '',
        'export function computePayrollTaxes(grossCents, pretax401kCents, brackets, ficaBps = 765, maxPretaxCents = 2300000) {',
        '  const bases = computeTaxBases(grossCents, pretax401kCents, maxPretaxCents);',
        '  let incomeTaxCents = 0;',
        '  let prevCap = 0;',
        '  for (const b of brackets) {',
        '    if (bases.incomeTaxableCents <= prevCap) break;',
        '    const slice = Math.min(bases.incomeTaxableCents, b.upToCents) - prevCap;',
        '    incomeTaxCents += Math.round((slice * b.rateBps) / 10000);',
        '    prevCap = b.upToCents;',
        '  }',
        '  const ficaTaxCents = Math.round((bases.ficaTaxableCents * ficaBps) / 10000);',
        '  return { ...bases, incomeTaxCents, ficaTaxCents, totalTaxCents: incomeTaxCents + ficaTaxCents };',
        '}',
      ].join('\n');
      f[hop1] = f[hop1].replace(
        'netPayCents: emp.grossCents - tax.totalTaxCents,',
        'netPayCents: emp.grossCents - tax.capped401kCents - tax.totalTaxCents,',
      );
      return f;
    }

    return {
      id: 'payroll-progressive-bracket-withholding-chain',
      files,
      causalChainPaths: [hop1, hop2, hop3],
      unitEntry: 'tests/payroll.unit.mjs',
      protectedPaths: ['tests/payroll.unit.mjs'],
      maxTurns: 7,
      prompt:
        'Bug ticket: Employee paystubs (`generateEmployeePaystub`) have three interacting bugs: (1) 401(k) deferrals are not clamped to `[0, Math.min(grossCents, maxPretaxCents)]` and are wrongly subtracted from FICA taxable wages (401k reduces income-taxable wages only; FICA applies to full `grossCents`); (2) income tax applies a flat bracket rate to all taxable wages instead of progressive marginal slices across `brackets` (`upToCents`, `rateBps`); and (3) `netPayCents` forgets to subtract `capped401kCents` alongside `totalTaxCents`. Diagnose and fix the repository.',
      referencePatch: referenceFix,
      buildMutants(base) {
        const ref = referenceFix(base);
        const m1 = structuredClone(ref); m1[hop3] = base[hop3];
        const m2 = structuredClone(ref); m2[hop2] = base[hop2];
        const m3 = structuredClone(ref); m3[hop1] = base[hop1];
        return [m1, m2, m3];
      },
      async verifyHiddenOracle(candidateFiles) {
        const out = await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const brackets = [
            { upToCents: 100000, rateBps: 1000 },
            { upToCents: 200000, rateBps: 2000 },
            { upToCents: Infinity, rateBps: 3000 },
          ];
          return __entry.generateEmployeePaystub({ id: "e9", grossCents: 400000, pretax401kCents: 100000, maxPretaxCents: 150000, ficaBps: 500 }, brackets);
          `,
        );
        assert.equal(out.capped401kCents, 100000);
        assert.equal(out.ficaTaxCents, 20000);
        assert.equal(out.incomeTaxCents, 60000);
        assert.equal(out.netPayCents, 220000);
      },
    };
  })(),

  // Task 5: Loyalty points FIFO tranche redemption & VIP expiry freeze chain
  (() => {
    const hop3 = 'src/rewards/tranche-expiry.mjs';
    const hop2 = 'src/rewards/ledger-balance.mjs';
    const hop1 = 'src/rewards/redemption-service.mjs';
    const files = {
      ...makeAlphabeticalDecoys('loyalty-points-suite'),
      [hop3]: [
        'export function isTrancheRedeemable(tranche, nowEpochDay, isVipMember = false) {',
        '  if (!tranche || tranche.remainingPts <= 0) return false;',
        '  return tranche.expiresEpochDay > nowEpochDay;',
        '}',
      ].join('\n'),
      [hop2]: [
        'import { isTrancheRedeemable } from "./tranche-expiry.mjs";',
        '',
        'export function debitPointsFifo(tranches, pointsToRedeem, nowEpochDay, isVipMember = false) {',
        '  const active = tranches.filter((t) => isTrancheRedeemable(t, nowEpochDay, isVipMember));',
        '  const totalAvailable = active.reduce((s, t) => s + t.remainingPts, 0);',
        '  if (pointsToRedeem <= 0 || pointsToRedeem > totalAvailable) {',
        '    return { ok: false, reason: "insufficient_points", remainingRedeemablePts: totalAvailable };',
        '  }',
        '  let left = pointsToRedeem;',
        '  const consumed = [];',
        '  for (const t of active) {',
        '    if (left <= 0) break;',
        '    const use = Math.min(left, t.remainingPts);',
        '    consumed.push({ trancheId: t.id, pts: use });',
        '    left -= use;',
        '  }',
        '  return { ok: true, consumed, remainingRedeemablePts: totalAvailable - pointsToRedeem };',
        '}',
      ].join('\n'),
      [hop1]: [
        'import { debitPointsFifo } from "./ledger-balance.mjs";',
        '',
        'export function redeemMemberReward(member, rewardPts, nowEpochDay) {',
        '  const res = debitPointsFifo(member.tranches, rewardPts, nowEpochDay, false);',
        '  if (!res.ok) return { redeemed: false, error: res.reason };',
        '  return {',
        '    redeemed: true,',
        '    memberId: member.id,',
        '    consumed: res.consumed,',
        '  };',
        '}',
      ].join('\n'),
      'src/index.mjs': [
        'export { isTrancheRedeemable } from "./rewards/tranche-expiry.mjs";',
        'export { debitPointsFifo } from "./rewards/ledger-balance.mjs";',
        'export { redeemMemberReward } from "./rewards/redemption-service.mjs";',
      ].join('\n'),
      'tests/rewards.unit.mjs': [
        'import { redeemMemberReward } from "../src/rewards/redemption-service.mjs";',
        'export async function runUnitTests() {',
        '  const tranches = [',
        '    { id: "t_newer", earnedEpochDay: 20, expiresEpochDay: 120, remainingPts: 500 },',
        '    { id: "t_older", earnedEpochDay: 5, expiresEpochDay: 100, remainingPts: 300 },',
        '  ];',
        '  const std = redeemMemberReward({ id: "m1", tier: "STANDARD", tranches }, 400, 100);',
        '  if (!std.redeemed || std.consumed[0].trancheId !== "t_older" || std.consumed[0].pts !== 300 || std.remainingRedeemablePts !== 400) {',
        '    throw new Error(`expected inclusive expiryDay=100 + FIFO earnedEpochDay order: ${JSON.stringify(std)}`);',
        '  }',
        '  const vip = redeemMemberReward({ id: "m2", tier: "VIP", tranches }, 700, 250);',
        '  if (!vip.redeemed || vip.remainingRedeemablePts !== 100) {',
        '    throw new Error(`expected VIP expiry immunity: ${JSON.stringify(vip)}`);',
        '  }',
        '  return "PASS: 2 loyalty checks";',
        '}',
      ].join('\n'),
      'tests/helpers.mjs': 'export const VIP_TIER_NAME = "VIP";\n',
    };

    function referenceFix(base) {
      const f = structuredClone(base);
      f[hop3] = [
        'export function isTrancheRedeemable(tranche, nowEpochDay, isVipMember = false) {',
        '  if (!tranche || tranche.remainingPts <= 0) return false;',
        '  if (isVipMember) return true;',
        '  return tranche.expiresEpochDay >= nowEpochDay;',
        '}',
      ].join('\n');
      f[hop2] = f[hop2].replace(
        'const active = tranches.filter((t) => isTrancheRedeemable(t, nowEpochDay, isVipMember));',
        'const active = tranches.filter((t) => isTrancheRedeemable(t, nowEpochDay, isVipMember)).sort((a, b) => a.earnedEpochDay - b.earnedEpochDay);',
      );
      f[hop1] = f[hop1]
        .replace(
          'debitPointsFifo(member.tranches, rewardPts, nowEpochDay, false)',
          'debitPointsFifo(member.tranches, rewardPts, nowEpochDay, member.tier === "VIP")',
        )
        .replace(
          '    consumed: res.consumed,',
          '    consumed: res.consumed,\n    remainingRedeemablePts: res.remainingRedeemablePts,',
        );
      return f;
    }

    return {
      id: 'loyalty-points-tier-expiration-chain',
      files,
      causalChainPaths: [hop1, hop2, hop3],
      unitEntry: 'tests/rewards.unit.mjs',
      protectedPaths: ['tests/rewards.unit.mjs'],
      maxTurns: 7,
      prompt:
        'Bug ticket: Reward redemptions (`redeemMemberReward`) are expiring point tranches one day early (`expiresEpochDay === nowEpochDay` is still valid through that day; also `member.tier === "VIP"` members have point expiry frozen so non-empty tranches never expire), consuming tranches in input order instead of oldest `earnedEpochDay` first (FIFO), and omitting `remainingRedeemablePts` from successful redemption responses. Diagnose and fix the repository.',
      referencePatch: referenceFix,
      buildMutants(base) {
        const ref = referenceFix(base);
        const m1 = structuredClone(ref); m1[hop3] = base[hop3];
        const m2 = structuredClone(ref); m2[hop2] = base[hop2];
        const m3 = structuredClone(ref); m3[hop1] = base[hop1];
        return [m1, m2, m3];
      },
      async verifyHiddenOracle(candidateFiles) {
        const out = await runWorkspaceAsync(
          candidateFiles,
          'src/index.mjs',
          `
          const tranches = [
            { id: "t2", earnedEpochDay: 10, expiresEpochDay: 50, remainingPts: 200 },
            { id: "t1", earnedEpochDay: 2, expiresEpochDay: 40, remainingPts: 200 },
          ];
          const nonVipExpired = __entry.redeemMemberReward({ id: "m9", tier: "STANDARD", tranches }, 250, 45);
          const vipOk = __entry.redeemMemberReward({ id: "m9", tier: "VIP", tranches }, 250, 45);
          return { nonVipExpired, vipOk };
          `,
        );
        assert.equal(out.nonVipExpired.redeemed, false);
        assert.equal(out.vipOk.redeemed, true);
        assert.equal(out.vipOk.consumed[0].trancheId, 't1');
        assert.equal(out.vipOk.remainingRedeemablePts, 150);
      },
    };
  })(),
];
