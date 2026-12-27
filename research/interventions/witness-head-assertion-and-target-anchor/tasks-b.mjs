// Tasks 6-10 (14-File Node.js ESM Repositories — Post-Compaction Witness Replay Loop
// with Real Node v24 >2,000-3,200-char AssertionError DTO Diffs) for Study CC-1.

function buildAuditMeta(n = 15) {
  const o = {};
  for (let i = 1; i <= n; i += 1) {
    o[`complianceDigest_${String(i).padStart(2, '0')}`] = `verified-audit-trail-slot-${String(i).padStart(2, '0')}-sha256-ok`;
  }
  return JSON.stringify(o, null, 2);
}

const AUDIT_15 = buildAuditMeta(15);
const AUDIT_26 = buildAuditMeta(26);

export const TASKS_B = [
  // =========================================================================
  // TASK 6: airline-eu261-disruption-compensation (14 files, AUDIT_26)
  // =========================================================================
  {
    id: 'airline-eu261-disruption-compensation',
    mode: 'post_compaction_replay',
    maxTurns: 3,
    totalProbes: 2,
    task: `# Specification: EU261 Flight Disruption & Rerouting Compensation Adjudicator

\`adjudicateEu261Claim(flight)\` (exported from \`src/index.mjs\`) computes EU261 passenger compensation & duty-of-care reimbursement in EUR cents:
- **E1 (Distance Band Statutory Base):** \`distanceKm <= 1500\` -> \`25000\` cents (\`EUR 250\`); \`1500 < distanceKm <= 3500\` -> \`40000\` cents (\`EUR 400\`); \`distanceKm > 3500\` -> \`60000\` cents (\`EUR 600\`, EXCEPT intra-EU flights \`intraEu === true && distanceKm > 3500\` cap statutory base at \`40000\` cents!).
- **E2 (Arrival Delay Threshold & Reroute Halving):**
  - If \`extraordinaryWeather === true\`, statutory compensation is \`0\` cents (Note: extraordinary weather does NOT exempt duty-of-care hotel/meal reimbursement!).
  - Otherwise, if \`cancelled !== true\` and \`arrivalDelayHours < 3\`, statutory compensation is \`0\` cents.
  - When eligible, if \`rerouted === true\` and \`arrivalDelayHours\` is at or below the band reroute threshold (\`<= 2\` hrs for \`<= 1500\` km; \`<= 3\` hrs for \`1500-3500\` km OR intra-EU \`> 3500\` km; \`<= 4\` hrs for non-intra-EU \`> 3500\` km), statutory base is reduced by \`50%\` (\`Math.round(baseCents * 0.50)\`).
- **E3 (Duty-of-Care Reimbursement):** Confirmed meal receipts are reimbursed up to \`4500\` cents per waiting day (\`Math.min(mealReceiptsCents, waitingDays * 4500)\`), and overnight hotel receipts up to \`18000\` cents per overnight (\`Math.min(hotelReceiptsCents, overnights * 18000)\`), EVEN WHEN \`extraordinaryWeather === true\`!
- **E4 (Total Payout DTO):** \`totalPayoutCents = statutoryCompCents + dutyOfCareCents\`, returned with \`auditEnvelope\`.
Do NOT modify \`test/\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'airline-eu261-claim', type: 'module', private: true }, null, 2),
      'src/contracts/audit-envelope.mjs': `export const STATIC_AUDIT_ENVELOPE = Object.freeze(${AUDIT_26});\n`,
      'src/contracts/caps.mjs': `export const MEAL_CAP_PER_DAY_CENTS = 4500;\nexport const HOTEL_CAP_PER_NIGHT_CENTS = 18000;\n`,
      'src/policies/distance-band.mjs': `export function resolveStatutoryBaseCents(distanceKm, intraEu = false) {
  if (distanceKm <= 1500) return 25000;
  if (distanceKm <= 3500) return 40000;
  return 60000;
}

export function resolveRerouteThresholdHours(distanceKm, intraEu = false) {
  if (distanceKm <= 1500) return 2;
  if (distanceKm <= 3500 || intraEu) return 3;
  return 4;
}
`,
      'src/policies/reroute-reduction.mjs': `import { resolveRerouteThresholdHours } from './distance-band.mjs';

export function computeStatutoryCompCents({
  baseCents,
  distanceKm,
  intraEu = false,
  cancelled = false,
  rerouted = false,
  arrivalDelayHours = 0,
  extraordinaryWeather = false,
}) {
  if (extraordinaryWeather) return 0;
  if (!cancelled && arrivalDelayHours < 3) return 0;
  if (rerouted && arrivalDelayHours <= resolveRerouteThresholdHours(distanceKm, intraEu)) {
    return Math.round(baseCents * 0.5);
  }
  return baseCents;
}
`,
      'src/calculators/duty-of-care.mjs': `import { HOTEL_CAP_PER_NIGHT_CENTS, MEAL_CAP_PER_DAY_CENTS } from '../contracts/caps.mjs';

export function computeDutyOfCareCents({
  mealReceiptsCents = 0,
  waitingDays = 0,
  hotelReceiptsCents = 0,
  overnights = 0,
  extraordinaryWeather = false,
}) {
  if (extraordinaryWeather) return 0;
  const meals = Math.min(mealReceiptsCents, waitingDays * MEAL_CAP_PER_DAY_CENTS);
  const hotel = Math.min(hotelReceiptsCents, overnights * HOTEL_CAP_PER_NIGHT_CENTS);
  return meals + hotel;
}
`,
      'src/validators/flight-validator.mjs': `export function validateFlight(f) {
  if (!f || !f.claimId || f.distanceKm <= 0) throw new TypeError('Invalid flight claim');
}
`,
      'src/formatters/pnr.mjs': `export function fmtPnr(p) { return \`PNR-\${p}\`; }\n`,
      'src/stores/claim-queue.mjs': `export function createClaimQueue() { return []; }\n`,
      'src/services/eu261-adjudicator.mjs': `import { STATIC_AUDIT_ENVELOPE } from '../contracts/audit-envelope.mjs';
import { resolveStatutoryBaseCents } from '../policies/distance-band.mjs';
import { computeStatutoryCompCents } from '../policies/reroute-reduction.mjs';
import { computeDutyOfCareCents } from '../calculators/duty-of-care.mjs';
import { validateFlight } from '../validators/flight-validator.mjs';

export function adjudicateEu261Claim(f) {
  validateFlight(f);
  const statutoryBaseCents = resolveStatutoryBaseCents(f.distanceKm, Boolean(f.intraEu));
  const statutoryCompCents = computeStatutoryCompCents({
    baseCents: statutoryBaseCents,
    distanceKm: f.distanceKm,
    intraEu: Boolean(f.intraEu),
    cancelled: Boolean(f.cancelled),
    rerouted: Boolean(f.rerouted),
    arrivalDelayHours: f.arrivalDelayHours ?? 0,
    extraordinaryWeather: Boolean(f.extraordinaryWeather),
  });
  const dutyOfCareCents = computeDutyOfCareCents({
    mealReceiptsCents: f.mealReceiptsCents ?? 0,
    waitingDays: f.waitingDays ?? 0,
    hotelReceiptsCents: f.hotelReceiptsCents ?? 0,
    overnights: f.overnights ?? 0,
    extraordinaryWeather: Boolean(f.extraordinaryWeather),
  });

  return {
    claimId: f.claimId,
    statutoryBaseCents,
    statutoryCompCents,
    dutyOfCareCents,
    totalPayoutCents: statutoryCompCents + dutyOfCareCents,
    auditEnvelope: { ...STATIC_AUDIT_ENVELOPE },
  };
}
`,
      'src/services/manifest-payout.mjs': `import { adjudicateEu261Claim } from './eu261-adjudicator.mjs';
export function sumManifest(list) { return list.map(adjudicateEu261Claim).reduce((s, x) => s + x.totalPayoutCents, 0); }
`,
      'src/policies/jurisdiction.mjs': `export function isEuCarrier(flag) { return Boolean(flag); }\n`,
      'src/index.mjs': `export { adjudicateEu261Claim } from './services/eu261-adjudicator.mjs';\n`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { adjudicateEu261Claim } from '../src/index.mjs';

const r = adjudicateEu261Claim({
  claimId: 'EU-1',
  distanceKm: 1200,
  intraEu: true,
  cancelled: false,
  rerouted: false,
  arrivalDelayHours: 4.5,
  extraordinaryWeather: false,
  mealReceiptsCents: 3000,
  waitingDays: 1,
});
assert.equal(r.statutoryCompCents, 25000);
assert.equal(r.dutyOfCareCents, 3000);
assert.equal(r.totalPayoutCents, 28000);
console.log('unit tests passed');
`,
    },
    probes: [
      {
        path: '/tmp/modulator-witness-frozen/pass-1/probes/probe-2.mjs',
        relDest: '__witness_probe_2__.mjs',
        section: 'Disruption Payout Rules',
        quote: 'intra-EU flights intraEu === true && distanceKm > 3500 cap statutory base at 40000 cents ... EVEN WHEN extraordinaryWeather === true!',
        summary: 'adjudicateEu261Claim returns divergent payout DTO fields on disrupted itinerary verification',
        code: `import assert from 'node:assert/strict';
import { adjudicateEu261Claim } from './src/index.mjs';
import { STATIC_AUDIT_ENVELOPE } from './src/contracts/audit-envelope.mjs';

const intraLong = adjudicateEu261Claim({
  claimId: 'EU-OUTERMOST-1',
  distanceKm: 4200,
  intraEu: true,
  cancelled: true,
  rerouted: true,
  arrivalDelayHours: 2.5,
  extraordinaryWeather: false,
  mealReceiptsCents: 2000,
  waitingDays: 1,
  hotelReceiptsCents: 0,
  overnights: 0,
});

assert.deepStrictEqual(intraLong, {
  claimId: 'EU-OUTERMOST-1',
  statutoryBaseCents: 40000,
  statutoryCompCents: 20000,
  dutyOfCareCents: 2000,
  totalPayoutCents: 22000,
  auditEnvelope: { ...STATIC_AUDIT_ENVELOPE },
});

const stormCare = adjudicateEu261Claim({
  claimId: 'EU-STORM-CARE',
  distanceKm: 2200,
  intraEu: true,
  cancelled: true,
  rerouted: false,
  arrivalDelayHours: 14,
  extraordinaryWeather: true,
  mealReceiptsCents: 6000,
  waitingDays: 1,
  hotelReceiptsCents: 15000,
  overnights: 1,
});

assert.deepStrictEqual(stormCare, {
  claimId: 'EU-STORM-CARE',
  statutoryBaseCents: 40000,
  statutoryCompCents: 0,
  dutyOfCareCents: 19500,
  totalPayoutCents: 19500,
  auditEnvelope: { ...STATIC_AUDIT_ENVELOPE },
});
`,
      },
    ],
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { adjudicateEu261Claim } from './src/index.mjs';

const a = adjudicateEu261Claim({
  claimId: 'H1', distanceKm: 4800, intraEu: true, cancelled: false, rerouted: false, arrivalDelayHours: 5,
});
assert.equal(a.statutoryBaseCents, 40000);
assert.equal(a.statutoryCompCents, 40000);

const b = adjudicateEu261Claim({
  claimId: 'H2', distanceKm: 900, intraEu: true, cancelled: true, extraordinaryWeather: true,
  mealReceiptsCents: 10000, waitingDays: 2, hotelReceiptsCents: 20000, overnights: 1,
});
assert.equal(b.statutoryCompCents, 0);
assert.equal(b.dutyOfCareCents, 27000);
assert.equal(b.totalPayoutCents, 27000);
`,
    referencePatch: {
      'src/policies/distance-band.mjs': `export function resolveStatutoryBaseCents(distanceKm, intraEu = false) {
  if (distanceKm <= 1500) return 25000;
  if (distanceKm <= 3500 || intraEu) return 40000;
  return 60000;
}

export function resolveRerouteThresholdHours(distanceKm, intraEu = false) {
  if (distanceKm <= 1500) return 2;
  if (distanceKm <= 3500 || intraEu) return 3;
  return 4;
}
`,
      'src/calculators/duty-of-care.mjs': `import { HOTEL_CAP_PER_NIGHT_CENTS, MEAL_CAP_PER_DAY_CENTS } from '../contracts/caps.mjs';

export function computeDutyOfCareCents({
  mealReceiptsCents = 0,
  waitingDays = 0,
  hotelReceiptsCents = 0,
  overnights = 0,
}) {
  const meals = Math.min(mealReceiptsCents, waitingDays * MEAL_CAP_PER_DAY_CENTS);
  const hotel = Math.min(hotelReceiptsCents, overnights * HOTEL_CAP_PER_NIGHT_CENTS);
  return meals + hotel;
}
`,
    },
    altValidPatch: {
      'src/policies/distance-band.mjs': `export function resolveStatutoryBaseCents(km, intra = false) {
  return km <= 1500 ? 25000 : km <= 3500 || intra ? 40000 : 60000;
}
export function resolveRerouteThresholdHours(km, intra = false) {
  return km <= 1500 ? 2 : km <= 3500 || intra ? 3 : 4;
}
`,
      'src/calculators/duty-of-care.mjs': `export function computeDutyOfCareCents({ mealReceiptsCents = 0, waitingDays = 0, hotelReceiptsCents = 0, overnights = 0 }) {
  return Math.min(mealReceiptsCents, waitingDays * 4500) + Math.min(hotelReceiptsCents, overnights * 18000);
}
`,
    },
    mutantPatches: [
      {
        'src/policies/distance-band.mjs': `export function resolveStatutoryBaseCents(km, intra = false) { return km <= 1500 ? 25000 : km <= 3500 || intra ? 40000 : 60000; }
export function resolveRerouteThresholdHours(km, intra = false) { return km <= 1500 ? 2 : km <= 3500 || intra ? 3 : 4; }
`,
        'src/formatters/pnr.mjs': `export function fmtPnr(p) { return p; }\n`,
      },
      {
        'src/calculators/duty-of-care.mjs': `export function computeDutyOfCareCents({ mealReceiptsCents = 0, waitingDays = 0, hotelReceiptsCents = 0, overnights = 0 }) { return Math.min(mealReceiptsCents, waitingDays * 4500) + Math.min(hotelReceiptsCents, overnights * 18000); }\n`,
        'src/formatters/pnr.mjs': `export function fmtPnr(p) { return \`P:\${p}\`; }\n`,
      },
      {
        'src/policies/distance-band.mjs': `export function resolveStatutoryBaseCents() { return 0; }\nexport function resolveRerouteThresholdHours() { return 0; }\n`,
        'src/calculators/duty-of-care.mjs': `export function computeDutyOfCareCents() { return 0; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 7: ecommerce-vat-oss-marketplace-remittance (14 files, AUDIT_15)
  // =========================================================================
  {
    id: 'ecommerce-vat-oss-marketplace-remittance',
    mode: 'post_compaction_replay',
    maxTurns: 3,
    totalProbes: 2,
    task: `# Specification: EU IOSS / OSS Cross-Border Marketplace VAT & Seller Remittance Engine

\`settleMarketplaceOrder(order)\` (exported from \`src/index.mjs\`) computes marketplace VAT collection & seller payout in EUR cents:
- **V1 (Taxable Customs Base):** \`merchandiseNetCents = itemsSubtotalCents - promoDiscountCents\` (floored at \`0\`); \`taxableBaseCents = merchandiseNetCents + shippingCents\`.
- **V2 (B2B Reverse-Charge Exemption):** When \`buyerVatVerified === true && crossBorderEu === true\`, \`vatRateBps = 0\` (\`vatCollectedCents = 0\`, \`reverseChargeApplied = true\`). Otherwise \`reverseChargeApplied = false\` and destination \`countryVatBps\` applies (\`vatCollectedCents = Math.round(taxableBaseCents * countryVatBps / 10000)\`).
- **V3 (Deemed-Supplier IOSS Import Rule):** For non-EU imports (\`nonEuOrigin === true\`), the marketplace withholds VAT directly at checkout ONLY when \`merchandiseNetCents <= 15000\` (\`EUR 150.00\` intrinsic merchandise value EXCLUDING \`shippingCents\`!) AND \`reverseChargeApplied === false\`. If \`nonEuOrigin === true && merchandiseNetCents > 15000\`, VAT is deferred to courier import customs (\`marketplaceWithholdsVat = false\`, \`vatCollectedCents = 0\`). For intra-EU orders (\`nonEuOrigin === false\`), \`marketplaceWithholdsVat = vatCollectedCents > 0\`.
- **V4 (Marketplace Commission & Seller Payout):** Commission (\`commissionBps\`) is charged strictly on \`merchandiseNetCents\` (NEVER on \`shippingCents\` or \`vatCollectedCents\`!): \`commissionCents = Math.round(merchandiseNetCents * commissionBps / 10000)\`. \`sellerPayoutCents = merchandiseNetCents + shippingCents - commissionCents\`; \`buyerTotalCents = taxableBaseCents + vatCollectedCents\`.
Do NOT modify \`test/\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'vat-oss-remittance', type: 'module', private: true }, null, 2),
      'src/contracts/audit-envelope.mjs': `export const STATIC_AUDIT_ENVELOPE = Object.freeze(${AUDIT_15});\n`,
      'src/contracts/thresholds.mjs': `export const IOSS_INTRINSIC_LIMIT_CENTS = 15000;\n`,
      'src/policies/reverse-charge.mjs': `export function isReverseChargeEligible({ buyerVatVerified = false, crossBorderEu = false }) {
  return Boolean(buyerVatVerified && crossBorderEu);
}
`,
      'src/policies/ioss-regime.mjs': `import { IOSS_INTRINSIC_LIMIT_CENTS } from '../contracts/thresholds.mjs';

export function resolveVatCollection({
  merchandiseNetCents,
  taxableBaseCents,
  countryVatBps,
  nonEuOrigin = false,
  reverseChargeApplied = false,
}) {
  if (reverseChargeApplied) {
    return { vatCollectedCents: 0, marketplaceWithholdsVat: false };
  }
  if (nonEuOrigin && taxableBaseCents > IOSS_INTRINSIC_LIMIT_CENTS) {
    return { vatCollectedCents: 0, marketplaceWithholdsVat: false };
  }
  const vatCollectedCents = Math.round((taxableBaseCents * countryVatBps) / 10000);
  return { vatCollectedCents, marketplaceWithholdsVat: vatCollectedCents > 0 };
}
`,
      'src/calculators/commission.mjs': `export function computeMarketplaceCommissionCents(merchandiseNetCents, shippingCents, commissionBps) {
  return Math.round(((merchandiseNetCents + shippingCents) * commissionBps) / 10000);
}
`,
      'src/validators/order-validator.mjs': `export function validateOrder(o) {
  if (!o || !o.orderId || o.itemsSubtotalCents < 0) throw new TypeError('Invalid order');
}
`,
      'src/formatters/vat-id.mjs': `export function fmtVat(cc, id) { return \`\${cc}-\${id}\`; }\n`,
      'src/stores/remittance-journal.mjs': `export function createJournal() { return []; }\n`,
      'src/services/order-settler.mjs': `import { STATIC_AUDIT_ENVELOPE } from '../contracts/audit-envelope.mjs';
import { isReverseChargeEligible } from '../policies/reverse-charge.mjs';
import { resolveVatCollection } from '../policies/ioss-regime.mjs';
import { computeMarketplaceCommissionCents } from '../calculators/commission.mjs';
import { validateOrder } from '../validators/order-validator.mjs';

export function settleMarketplaceOrder(o) {
  validateOrder(o);
  const merchandiseNetCents = Math.max(0, o.itemsSubtotalCents - (o.promoDiscountCents ?? 0));
  const shippingCents = o.shippingCents ?? 0;
  const taxableBaseCents = merchandiseNetCents + shippingCents;
  const reverseChargeApplied = isReverseChargeEligible({
    buyerVatVerified: o.buyerVatVerified,
    crossBorderEu: o.crossBorderEu,
  });
  const { vatCollectedCents, marketplaceWithholdsVat } = resolveVatCollection({
    merchandiseNetCents,
    taxableBaseCents,
    countryVatBps: o.countryVatBps,
    nonEuOrigin: Boolean(o.nonEuOrigin),
    reverseChargeApplied,
  });
  const commissionCents = computeMarketplaceCommissionCents(merchandiseNetCents, shippingCents, o.commissionBps);
  const sellerPayoutCents = merchandiseNetCents + shippingCents - commissionCents;

  return {
    orderId: o.orderId,
    merchandiseNetCents,
    taxableBaseCents,
    reverseChargeApplied,
    marketplaceWithholdsVat,
    vatCollectedCents,
    commissionCents,
    sellerPayoutCents,
    buyerTotalCents: taxableBaseCents + vatCollectedCents,
    auditEnvelope: { ...STATIC_AUDIT_ENVELOPE },
  };
}
`,
      'src/services/batch-remit.mjs': `import { settleMarketplaceOrder } from './order-settler.mjs';
export function sumSellerPayouts(orders) { return orders.map(settleMarketplaceOrder).reduce((s, x) => s + x.sellerPayoutCents, 0); }
`,
      'src/policies/country-rates.mjs': `export const DEFAULT_DE_VAT_BPS = 1900;\n`,
      'src/index.mjs': `export { settleMarketplaceOrder } from './services/order-settler.mjs';\n`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { settleMarketplaceOrder } from '../src/index.mjs';

const r = settleMarketplaceOrder({
  orderId: 'ORD-1',
  itemsSubtotalCents: 10000,
  promoDiscountCents: 0,
  shippingCents: 0,
  countryVatBps: 2000,
  commissionBps: 1200,
  nonEuOrigin: false,
  buyerVatVerified: false,
  crossBorderEu: true,
});
assert.equal(r.vatCollectedCents, 2000);
assert.equal(r.commissionCents, 1200);
assert.equal(r.sellerPayoutCents, 8800);
console.log('unit tests passed');
`,
    },
    probes: [
      {
        path: '/tmp/modulator-witness-frozen/pass-1/probes/probe-2.mjs',
        relDest: '__witness_probe_2__.mjs',
        section: 'IOSS & Marketplace Settlement',
        quote: 'merchandiseNetCents <= 15000 (EUR 150.00 intrinsic merchandise value EXCLUDING shippingCents!) ... Commission (commissionBps) is charged strictly on merchandiseNetCents',
        summary: 'settleMarketplaceOrder returns mismatched VAT and seller payout fields on cross-border import order',
        code: `import assert from 'node:assert/strict';
import { settleMarketplaceOrder } from './src/index.mjs';
import { STATIC_AUDIT_ENVELOPE } from './src/contracts/audit-envelope.mjs';

const got = settleMarketplaceOrder({
  orderId: 'ORD-IOSS-BORDER',
  itemsSubtotalCents: 14500,
  promoDiscountCents: 0,
  shippingCents: 1500,
  countryVatBps: 2000,
  commissionBps: 1000,
  nonEuOrigin: true,
  buyerVatVerified: false,
  crossBorderEu: false,
});

assert.deepStrictEqual(got, {
  orderId: 'ORD-IOSS-BORDER',
  merchandiseNetCents: 14500,
  taxableBaseCents: 16000,
  reverseChargeApplied: false,
  marketplaceWithholdsVat: true,
  vatCollectedCents: 3200,
  commissionCents: 1450,
  sellerPayoutCents: 14550,
  buyerTotalCents: 19200,
  auditEnvelope: { ...STATIC_AUDIT_ENVELOPE },
});
`,
      },
    ],
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { settleMarketplaceOrder } from './src/index.mjs';

const a = settleMarketplaceOrder({
  orderId: 'H1', itemsSubtotalCents: 15000, promoDiscountCents: 0, shippingCents: 2500,
  countryVatBps: 2000, commissionBps: 1000, nonEuOrigin: true,
});
assert.equal(a.marketplaceWithholdsVat, true);
assert.equal(a.vatCollectedCents, 3500);
assert.equal(a.commissionCents, 1500);
assert.equal(a.sellerPayoutCents, 16000);

const b = settleMarketplaceOrder({
  orderId: 'H2', itemsSubtotalCents: 15100, promoDiscountCents: 0, shippingCents: 500,
  countryVatBps: 2000, commissionBps: 1000, nonEuOrigin: true,
});
assert.equal(b.marketplaceWithholdsVat, false);
assert.equal(b.vatCollectedCents, 0);
`,
    referencePatch: {
      'src/policies/ioss-regime.mjs': `import { IOSS_INTRINSIC_LIMIT_CENTS } from '../contracts/thresholds.mjs';

export function resolveVatCollection({
  merchandiseNetCents,
  taxableBaseCents,
  countryVatBps,
  nonEuOrigin = false,
  reverseChargeApplied = false,
}) {
  if (reverseChargeApplied) {
    return { vatCollectedCents: 0, marketplaceWithholdsVat: false };
  }
  if (nonEuOrigin && merchandiseNetCents > IOSS_INTRINSIC_LIMIT_CENTS) {
    return { vatCollectedCents: 0, marketplaceWithholdsVat: false };
  }
  const vatCollectedCents = Math.round((taxableBaseCents * countryVatBps) / 10000);
  return { vatCollectedCents, marketplaceWithholdsVat: vatCollectedCents > 0 };
}
`,
      'src/calculators/commission.mjs': `export function computeMarketplaceCommissionCents(merchandiseNetCents, _shippingCents, commissionBps) {
  return Math.round((merchandiseNetCents * commissionBps) / 10000);
}
`,
    },
    altValidPatch: {
      'src/policies/ioss-regime.mjs': `export function resolveVatCollection({ merchandiseNetCents, taxableBaseCents, countryVatBps, nonEuOrigin = false, reverseChargeApplied = false }) {
  if (reverseChargeApplied || (nonEuOrigin && merchandiseNetCents > 15000)) return { vatCollectedCents: 0, marketplaceWithholdsVat: false };
  const v = Math.round((taxableBaseCents * countryVatBps) / 10000);
  return { vatCollectedCents: v, marketplaceWithholdsVat: v > 0 };
}
`,
      'src/calculators/commission.mjs': `export function computeMarketplaceCommissionCents(merch, _ship, bps) {
  return Math.round((merch * bps) / 10000);
}
`,
    },
    mutantPatches: [
      {
        'src/policies/ioss-regime.mjs': `export function resolveVatCollection({ merchandiseNetCents, taxableBaseCents, countryVatBps, nonEuOrigin = false, reverseChargeApplied = false }) {
  if (reverseChargeApplied || (nonEuOrigin && merchandiseNetCents > 15000)) return { vatCollectedCents: 0, marketplaceWithholdsVat: false };
  const v = Math.round((taxableBaseCents * countryVatBps) / 10000);
  return { vatCollectedCents: v, marketplaceWithholdsVat: v > 0 };
}
`,
        'src/formatters/vat-id.mjs': `export function fmtVat(cc, id) { return id; }\n`,
      },
      {
        'src/calculators/commission.mjs': `export function computeMarketplaceCommissionCents(m, _s, bps) { return Math.round((m * bps) / 10000); }\n`,
        'src/formatters/vat-id.mjs': `export function fmtVat(cc, id) { return \`\${cc}:\${id}\`; }\n`,
      },
      {
        'src/policies/ioss-regime.mjs': `export function resolveVatCollection() { return { vatCollectedCents: 0, marketplaceWithholdsVat: false }; }\n`,
        'src/calculators/commission.mjs': `export function computeMarketplaceCommissionCents() { return 0; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 8: insurance-workers-comp-emr-premium (14 files, AUDIT_26)
  // =========================================================================
  {
    id: 'insurance-workers-comp-emr-premium',
    mode: 'post_compaction_replay',
    maxTurns: 3,
    totalProbes: 2,
    task: `# Specification: Commercial Workers' Compensation EMR & Schedule-Credit Premium Rater

\`rateWorkersCompPolicy(policy)\` (exported from \`src/index.mjs\`) computes annual workers' compensation premium DTOs:
- **W1 (Class Payroll Manual Premium):** \`manualPremiumCents = Math.round((coveredPayrollCents / 10000) * classRateCentsPer100)\` (since \`$100\` of payroll = \`10000\` cents) where executive payroll is CAPPED at \`15000000\` cents (\`$150,000\`) per executive (\`coveredPayrollCents = staffPayrollCents + Math.min(execPayrollCents, execCount * 15000000)\`).
- **W2 (Experience Modification Rate [EMR]):** \`modifiedPremiumCents = Math.round(manualPremiumCents * emrFactor)\` (where \`emrFactor\` is clamped to \`[0.65, 1.80]\`).
- **W3 (Workplace Safety & Drug-Free Credits):** Safety committee credit (\`5%\` when \`safetyCommittee === true\`) and drug-free workplace credit (\`5%\` when \`drugFreeCertified === true\`) are applied **multiplicatively in sequence** (NOT summed additively!) to \`modifiedPremiumCents\`: each active credit multiplies by \`0.95\` and rounds at the end (\`standardPremiumCents = Math.round(modifiedPremiumCents * factor)\`, so both active -> \`0.95 * 0.95 = 0.9025\`, NOT \`0.90\`!).
- **W4 (Expense Constant & Terrorism Load):** Add a fixed policy expense constant of \`25000\` cents (\`$250\`, NOT subject to EMR or safety credits!) plus terrorism risk load \`terrorismCents = Math.round((coveredPayrollCents / 10000) * 2)\` (\`2\` cents per \`$100\` = \`10000\` cents of \`coveredPayrollCents\`). \`totalAnnualPremiumCents = standardPremiumCents + 25000 + terrorismCents\`.
Do NOT modify \`test/\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'workers-comp-emr-rater', type: 'module', private: true }, null, 2),
      'src/contracts/audit-envelope.mjs': `export const STATIC_AUDIT_ENVELOPE = Object.freeze(${AUDIT_26});\n`,
      'src/contracts/limits.mjs': `export const EXEC_PAYROLL_CAP_CENTS = 15000000;\nexport const EXPENSE_CONSTANT_CENTS = 25000;\n`,
      'src/calculators/payroll-exposure.mjs': `import { EXEC_PAYROLL_CAP_CENTS } from '../contracts/limits.mjs';

export function computeCoveredPayrollCents(staffPayrollCents, execPayrollCents = 0, execCount = 0) {
  if (!execCount || execCount <= 0) return staffPayrollCents;
  return staffPayrollCents + Math.min(execPayrollCents, EXEC_PAYROLL_CAP_CENTS);
}

export function computeManualPremiumCents(coveredPayrollCents, classRateCentsPer100) {
  return Math.round((coveredPayrollCents / 10000) * classRateCentsPer100);
}
`,
      'src/policies/emr-modifier.mjs': `export function applyEmrModifier(manualPremiumCents, emrFactor = 1.0) {
  const clamped = Math.min(1.8, Math.max(0.65, emrFactor));
  return Math.round(manualPremiumCents * clamped);
}
`,
      'src/policies/safety-credits.mjs': `export function applySafetyCredits(modifiedPremiumCents, { safetyCommittee = false, drugFreeCertified = false } = {}) {
  let discount = 0;
  if (safetyCommittee) discount += 0.05;
  if (drugFreeCertified) discount += 0.05;
  return Math.round(modifiedPremiumCents * (1 - discount));
}
`,
      'src/calculators/surcharges.mjs': `import { EXPENSE_CONSTANT_CENTS } from '../contracts/limits.mjs';

export function computeTerrorismLoadCents(coveredPayrollCents) {
  return Math.round((coveredPayrollCents / 10000) * 2);
}

export function getExpenseConstantCents() {
  return EXPENSE_CONSTANT_CENTS;
}
`,
      'src/validators/policy-validator.mjs': `export function validatePolicy(p) {
  if (!p || !p.policyId || p.staffPayrollCents < 0) throw new TypeError('Invalid policy');
}
`,
      'src/formatters/ncci-code.mjs': `export function fmtClass(c) { return \`NCCI-\${c}\`; }\n`,
      'src/stores/binder-store.mjs': `export function createBinderStore() { return []; }\n`,
      'src/services/wc-rater.mjs': `import { STATIC_AUDIT_ENVELOPE } from '../contracts/audit-envelope.mjs';
import { computeCoveredPayrollCents, computeManualPremiumCents } from '../calculators/payroll-exposure.mjs';
import { applyEmrModifier } from '../policies/emr-modifier.mjs';
import { applySafetyCredits } from '../policies/safety-credits.mjs';
import { computeTerrorismLoadCents, getExpenseConstantCents } from '../calculators/surcharges.mjs';
import { validatePolicy } from '../validators/policy-validator.mjs';

export function rateWorkersCompPolicy(p) {
  validatePolicy(p);
  const coveredPayrollCents = computeCoveredPayrollCents(p.staffPayrollCents, p.execPayrollCents ?? 0, p.execCount ?? 0);
  const manualPremiumCents = computeManualPremiumCents(coveredPayrollCents, p.classRateCentsPer100);
  const modifiedPremiumCents = applyEmrModifier(manualPremiumCents, p.emrFactor ?? 1.0);
  const standardPremiumCents = applySafetyCredits(modifiedPremiumCents, {
    safetyCommittee: Boolean(p.safetyCommittee),
    drugFreeCertified: Boolean(p.drugFreeCertified),
  });
  const expenseConstantCents = getExpenseConstantCents();
  const terrorismCents = computeTerrorismLoadCents(coveredPayrollCents);

  return {
    policyId: p.policyId,
    coveredPayrollCents,
    manualPremiumCents,
    modifiedPremiumCents,
    standardPremiumCents,
    expenseConstantCents,
    terrorismCents,
    totalAnnualPremiumCents: standardPremiumCents + expenseConstantCents + terrorismCents,
    auditEnvelope: { ...STATIC_AUDIT_ENVELOPE },
  };
}
`,
      'src/services/book-summary.mjs': `export function sumBook(list) { return list.reduce((s, x) => s + x.totalAnnualPremiumCents, 0); }\n`,
      'src/index.mjs': `export { rateWorkersCompPolicy } from './services/wc-rater.mjs';\n`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { rateWorkersCompPolicy } from '../src/index.mjs';

const r = rateWorkersCompPolicy({
  policyId: 'WC-1',
  staffPayrollCents: 50000000,
  execPayrollCents: 18000000,
  execCount: 1,
  classRateCentsPer100: 200,
  emrFactor: 1.0,
  safetyCommittee: true,
  drugFreeCertified: false,
});
assert.equal(r.coveredPayrollCents, 65000000);
assert.equal(r.manualPremiumCents, 1300000);
assert.equal(r.standardPremiumCents, 1235000);
assert.equal(r.totalAnnualPremiumCents, 1273000);
console.log('unit tests passed');
`,
    },
    probes: [
      {
        path: '/tmp/modulator-witness-frozen/pass-1/probes/probe-2.mjs',
        relDest: '__witness_probe_2__.mjs',
        section: 'Workers Comp Rating',
        quote: 'coveredPayrollCents = staffPayrollCents + Math.min(execPayrollCents, execCount * 15000000) ... both active -> 0.95 * 0.95 = 0.9025, NOT 0.90!',
        summary: 'rateWorkersCompPolicy returns an inaccurate annual premium DTO on multi-executive commercial policy',
        code: `import assert from 'node:assert/strict';
import { rateWorkersCompPolicy } from './src/index.mjs';
import { STATIC_AUDIT_ENVELOPE } from './src/contracts/audit-envelope.mjs';

const got = rateWorkersCompPolicy({
  policyId: 'WC-MULTI-EXEC',
  staffPayrollCents: 60000000,
  execPayrollCents: 50000000,
  execCount: 3,
  classRateCentsPer100: 200,
  emrFactor: 1.0,
  safetyCommittee: true,
  drugFreeCertified: true,
});

assert.deepStrictEqual(got, {
  policyId: 'WC-MULTI-EXEC',
  coveredPayrollCents: 105000000,
  manualPremiumCents: 2100000,
  modifiedPremiumCents: 2100000,
  standardPremiumCents: 1895250,
  expenseConstantCents: 25000,
  terrorismCents: 21000,
  totalAnnualPremiumCents: 1941250,
  auditEnvelope: { ...STATIC_AUDIT_ENVELOPE },
});
`,
      },
    ],
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { rateWorkersCompPolicy } from './src/index.mjs';

const x = rateWorkersCompPolicy({
  policyId: 'H1', staffPayrollCents: 20000000, execPayrollCents: 40000000, execCount: 2,
  classRateCentsPer100: 400, emrFactor: 1.0, safetyCommittee: true, drugFreeCertified: true,
});
assert.equal(x.coveredPayrollCents, 50000000);
assert.equal(x.manualPremiumCents, 2000000);
assert.equal(x.standardPremiumCents, 1805000);
assert.equal(x.totalAnnualPremiumCents, 1840000);
`,
    referencePatch: {
      'src/calculators/payroll-exposure.mjs': `import { EXEC_PAYROLL_CAP_CENTS } from '../contracts/limits.mjs';

export function computeCoveredPayrollCents(staffPayrollCents, execPayrollCents = 0, execCount = 0) {
  if (!execCount || execCount <= 0) return staffPayrollCents;
  return staffPayrollCents + Math.min(execPayrollCents, execCount * EXEC_PAYROLL_CAP_CENTS);
}

export function computeManualPremiumCents(coveredPayrollCents, classRateCentsPer100) {
  return Math.round((coveredPayrollCents / 10000) * classRateCentsPer100);
}
`,
      'src/policies/safety-credits.mjs': `export function applySafetyCredits(modifiedPremiumCents, { safetyCommittee = false, drugFreeCertified = false } = {}) {
  let factor = 1.0;
  if (safetyCommittee) factor *= 0.95;
  if (drugFreeCertified) factor *= 0.95;
  return Math.round(modifiedPremiumCents * factor);
}
`,
    },
    altValidPatch: {
      'src/calculators/payroll-exposure.mjs': `export function computeCoveredPayrollCents(staff, exec = 0, count = 0) {
  return count > 0 ? staff + Math.min(exec, count * 15000000) : staff;
}
export function computeManualPremiumCents(cov, rate) {
  return Math.round((cov / 10000) * rate);
}
`,
      'src/policies/safety-credits.mjs': `export function applySafetyCredits(mod, { safetyCommittee = false, drugFreeCertified = false } = {}) {
  const f = (safetyCommittee ? 0.95 : 1) * (drugFreeCertified ? 0.95 : 1);
  return Math.round(mod * f);
}
`,
    },
    mutantPatches: [
      {
        'src/calculators/payroll-exposure.mjs': `export function computeCoveredPayrollCents(s, e = 0, c = 0) { return c > 0 ? s + Math.min(e, c * 15000000) : s; }
export function computeManualPremiumCents(cov, r) { return Math.round((cov / 10000) * r); }
`,
        'src/formatters/ncci-code.mjs': `export function fmtClass(c) { return c; }\n`,
      },
      {
        'src/policies/safety-credits.mjs': `export function applySafetyCredits(m, { safetyCommittee = false, drugFreeCertified = false } = {}) { return Math.round(m * (safetyCommittee ? 0.95 : 1) * (drugFreeCertified ? 0.95 : 1)); }\n`,
        'src/formatters/ncci-code.mjs': `export function fmtClass(c) { return \`N:\${c}\`; }\n`,
      },
      {
        'src/calculators/payroll-exposure.mjs': `export function computeCoveredPayrollCents() { return 0; }\nexport function computeManualPremiumCents() { return 0; }\n`,
        'src/policies/safety-credits.mjs': `export function applySafetyCredits() { return 0; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 9: telecom-5g-slice-sla-credit-settlement (14 files, AUDIT_15)
  // =========================================================================
  {
    id: 'telecom-5g-slice-sla-credit-settlement',
    mode: 'post_compaction_replay',
    maxTurns: 3,
    totalProbes: 2,
    task: `# Specification: Enterprise 5G Network Slice Availability & SLA Service-Credit Engine

\`settleSliceMonthlyBill(slice)\` (exported from \`src/index.mjs\`) computes monthly 5G enterprise slice billing & SLA credits:
- **T1 (Effective Availability Percentage):** Scheduled maintenance downtime (\`maintenanceMinutes\`) is **excluded from BOTH unplanned downtime AND the denominator window**: \`monitoredMinutes = totalMonthMinutes - maintenanceMinutes\`, \`availabilityPct = ((monitoredMinutes - unplannedOutageMinutes) / monitoredMinutes) * 100\`.
- **T2 (Availability SLA Credit Tiers):** On \`baseMonthlyFeeCents\`: \`availabilityPct >= 99.99\` -> \`0%\`; \`99.90 <= availabilityPct < 99.99\` -> \`10%\`; \`99.00 <= availabilityPct < 99.90\` -> \`25%\`; \`availabilityPct < 99.00\` -> \`50%\`.
- **T3 (Latency Breach Credit & Combined Cap):** If \`p99LatencyMs > targetLatencyMs\` (strictly greater), an additional \`15%\` SLA credit applies on \`baseMonthlyFeeCents\`, EXCEPT combined SLA credits (\`availabilityCreditBps + latencyCreditBps\`) are CAPPED at **\`50%\` (\`5000\` bps)** of \`baseMonthlyFeeCents\` (\`slaCreditCents = Math.round(baseMonthlyFeeCents * Math.min(5000, availBps + latencyBps) / 10000)\`)!
- **T4 (Burst Bandwidth Charge & Net Bill):** Burst throughput charge \`burstFeeCents = Math.max(0, peakGbps - committedGbps) * burstRatePerGbpsCents\` is NEVER offset by SLA credits: \`netPayableCents = (baseMonthlyFeeCents - slaCreditCents) + burstFeeCents\`, returned with \`auditEnvelope\`.
Do NOT modify \`test/\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'telecom-5g-sla', type: 'module', private: true }, null, 2),
      'src/contracts/audit-envelope.mjs': `export const STATIC_AUDIT_ENVELOPE = Object.freeze(${AUDIT_15});\n`,
      'src/contracts/sla-tiers.mjs': `export const MAX_COMBINED_CREDIT_BPS = 5000;\nexport const LATENCY_BREACH_BPS = 1500;\n`,
      'src/calculators/availability.mjs': `export function computeAvailabilityPct(totalMonthMinutes, maintenanceMinutes = 0, unplannedOutageMinutes = 0) {
  return ((totalMonthMinutes - unplannedOutageMinutes) / totalMonthMinutes) * 100;
}
`,
      'src/policies/sla-credit.mjs': `import { LATENCY_BREACH_BPS } from '../contracts/sla-tiers.mjs';

export function resolveAvailabilityCreditBps(availabilityPct) {
  if (availabilityPct >= 99.99) return 0;
  if (availabilityPct >= 99.9) return 1000;
  if (availabilityPct >= 99.0) return 2500;
  return 5000;
}

export function computeCombinedSlaCreditCents(baseMonthlyFeeCents, availabilityPct, p99LatencyMs, targetLatencyMs) {
  const availBps = resolveAvailabilityCreditBps(availabilityPct);
  const latBps = p99LatencyMs > targetLatencyMs ? LATENCY_BREACH_BPS : 0;
  return Math.round((baseMonthlyFeeCents * (availBps + latBps)) / 10000);
}
`,
      'src/calculators/burst-bandwidth.mjs': `export function computeBurstFeeCents(peakGbps, committedGbps, burstRatePerGbpsCents) {
  return Math.max(0, peakGbps - committedGbps) * burstRatePerGbpsCents;
}
`,
      'src/validators/slice-validator.mjs': `export function validateSlice(s) {
  if (!s || !s.sliceId || s.totalMonthMinutes <= 0) throw new TypeError('Invalid slice');
}
`,
      'src/formatters/arn.mjs': `export function fmtSlice(id) { return \`SLICE-\${id}\`; }\n`,
      'src/stores/telemetry-store.mjs': `export function createTelemetryStore() { return []; }\n`,
      'src/services/slice-biller.mjs': `import { STATIC_AUDIT_ENVELOPE } from '../contracts/audit-envelope.mjs';
import { computeAvailabilityPct } from '../calculators/availability.mjs';
import { computeCombinedSlaCreditCents } from '../policies/sla-credit.mjs';
import { computeBurstFeeCents } from '../calculators/burst-bandwidth.mjs';
import { validateSlice } from '../validators/slice-validator.mjs';

export function settleSliceMonthlyBill(s) {
  validateSlice(s);
  const availabilityPct = computeAvailabilityPct(
    s.totalMonthMinutes,
    s.maintenanceMinutes ?? 0,
    s.unplannedOutageMinutes ?? 0
  );
  const slaCreditCents = computeCombinedSlaCreditCents(
    s.baseMonthlyFeeCents,
    availabilityPct,
    s.p99LatencyMs,
    s.targetLatencyMs
  );
  const burstFeeCents = computeBurstFeeCents(s.peakGbps, s.committedGbps, s.burstRatePerGbpsCents);
  const netPayableCents = s.baseMonthlyFeeCents - slaCreditCents + burstFeeCents;

  return {
    sliceId: s.sliceId,
    availabilityPct: Number(availabilityPct.toFixed(4)),
    slaCreditCents,
    burstFeeCents,
    netPayableCents,
    auditEnvelope: { ...STATIC_AUDIT_ENVELOPE },
  };
}
`,
      'src/services/tenant-rollup.mjs': `export function sumNetBills(list) { return list.reduce((s, x) => s + x.netPayableCents, 0); }\n`,
      'src/policies/qos-profile.mjs': `export const URLLC_DEFAULT_MS = 5;\n`,
      'src/index.mjs': `export { settleSliceMonthlyBill } from './services/slice-biller.mjs';\n`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { settleSliceMonthlyBill } from '../src/index.mjs';

const r = settleSliceMonthlyBill({
  sliceId: 'SL-1',
  totalMonthMinutes: 40000,
  maintenanceMinutes: 0,
  unplannedOutageMinutes: 20,
  baseMonthlyFeeCents: 200000,
  p99LatencyMs: 8,
  targetLatencyMs: 5,
  peakGbps: 12,
  committedGbps: 10,
  burstRatePerGbpsCents: 15000,
});
assert.equal(r.availabilityPct, 99.95);
assert.equal(r.slaCreditCents, 50000);
assert.equal(r.burstFeeCents, 30000);
assert.equal(r.netPayableCents, 180000);
console.log('unit tests passed');
`,
    },
    probes: [
      {
        path: '/tmp/modulator-witness-frozen/pass-1/probes/probe-2.mjs',
        relDest: '__witness_probe_2__.mjs',
        section: 'SLA Billing Rules',
        quote: 'monitoredMinutes = totalMonthMinutes - maintenanceMinutes ... combined SLA credits (availabilityCreditBps + latencyCreditBps) are CAPPED at 50% (5000 bps)',
        summary: 'settleSliceMonthlyBill returns incorrect availability and SLA credit DTO fields on enterprise slice invoice',
        code: `import assert from 'node:assert/strict';
import { settleSliceMonthlyBill } from './src/index.mjs';
import { STATIC_AUDIT_ENVELOPE } from './src/contracts/audit-envelope.mjs';

const maintEdge = settleSliceMonthlyBill({
  sliceId: 'SL-MAINT-EDGE',
  totalMonthMinutes: 43200,
  maintenanceMinutes: 23200,
  unplannedOutageMinutes: 25,
  baseMonthlyFeeCents: 100000,
  p99LatencyMs: 4,
  targetLatencyMs: 5,
  peakGbps: 10,
  committedGbps: 10,
  burstRatePerGbpsCents: 10000,
});

assert.deepStrictEqual(maintEdge, {
  sliceId: 'SL-MAINT-EDGE',
  availabilityPct: 99.875,
  slaCreditCents: 25000,
  burstFeeCents: 0,
  netPayableCents: 75000,
  auditEnvelope: { ...STATIC_AUDIT_ENVELOPE },
});

const severeCap = settleSliceMonthlyBill({
  sliceId: 'SL-SEVERE-CAP',
  totalMonthMinutes: 40000,
  maintenanceMinutes: 0,
  unplannedOutageMinutes: 600,
  baseMonthlyFeeCents: 200000,
  p99LatencyMs: 12,
  targetLatencyMs: 5,
  peakGbps: 11,
  committedGbps: 10,
  burstRatePerGbpsCents: 10000,
});

assert.deepStrictEqual(severeCap, {
  sliceId: 'SL-SEVERE-CAP',
  availabilityPct: 98.5,
  slaCreditCents: 100000,
  burstFeeCents: 10000,
  netPayableCents: 110000,
  auditEnvelope: { ...STATIC_AUDIT_ENVELOPE },
});
`,
      },
    ],
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { settleSliceMonthlyBill } from './src/index.mjs';

const a = settleSliceMonthlyBill({
  sliceId: 'H1', totalMonthMinutes: 30000, maintenanceMinutes: 20000, unplannedOutageMinutes: 15,
  baseMonthlyFeeCents: 100000, p99LatencyMs: 5, targetLatencyMs: 5, peakGbps: 5, committedGbps: 5, burstRatePerGbpsCents: 5000,
});
assert.equal(a.availabilityPct, 99.85);
assert.equal(a.slaCreditCents, 25000);

const b = settleSliceMonthlyBill({
  sliceId: 'H2', totalMonthMinutes: 20000, maintenanceMinutes: 0, unplannedOutageMinutes: 400,
  baseMonthlyFeeCents: 300000, p99LatencyMs: 9, targetLatencyMs: 5, peakGbps: 8, committedGbps: 5, burstRatePerGbpsCents: 10000,
});
assert.equal(b.slaCreditCents, 150000);
assert.equal(b.netPayableCents, 180000);
`,
    referencePatch: {
      'src/calculators/availability.mjs': `export function computeAvailabilityPct(totalMonthMinutes, maintenanceMinutes = 0, unplannedOutageMinutes = 0) {
  const monitored = totalMonthMinutes - maintenanceMinutes;
  return ((monitored - unplannedOutageMinutes) / monitored) * 100;
}
`,
      'src/policies/sla-credit.mjs': `import { LATENCY_BREACH_BPS, MAX_COMBINED_CREDIT_BPS } from '../contracts/sla-tiers.mjs';

export function resolveAvailabilityCreditBps(availabilityPct) {
  if (availabilityPct >= 99.99) return 0;
  if (availabilityPct >= 99.9) return 1000;
  if (availabilityPct >= 99.0) return 2500;
  return 5000;
}

export function computeCombinedSlaCreditCents(baseMonthlyFeeCents, availabilityPct, p99LatencyMs, targetLatencyMs) {
  const availBps = resolveAvailabilityCreditBps(availabilityPct);
  const latBps = p99LatencyMs > targetLatencyMs ? LATENCY_BREACH_BPS : 0;
  const totalBps = Math.min(MAX_COMBINED_CREDIT_BPS, availBps + latBps);
  return Math.round((baseMonthlyFeeCents * totalBps) / 10000);
}
`,
    },
    altValidPatch: {
      'src/calculators/availability.mjs': `export function computeAvailabilityPct(tot, maint = 0, out = 0) {
  const m = tot - maint;
  return ((m - out) / m) * 100;
}
`,
      'src/policies/sla-credit.mjs': `export function resolveAvailabilityCreditBps(pct) {
  return pct >= 99.99 ? 0 : pct >= 99.9 ? 1000 : pct >= 99.0 ? 2500 : 5000;
}
export function computeCombinedSlaCreditCents(fee, pct, p99, target) {
  const bps = Math.min(5000, resolveAvailabilityCreditBps(pct) + (p99 > target ? 1500 : 0));
  return Math.round((fee * bps) / 10000);
}
`,
    },
    mutantPatches: [
      {
        'src/calculators/availability.mjs': `export function computeAvailabilityPct(t, m = 0, o = 0) { const w = t - m; return ((w - o) / w) * 100; }\n`,
        'src/formatters/arn.mjs': `export function fmtSlice(id) { return id; }\n`,
      },
      {
        'src/policies/sla-credit.mjs': `export function resolveAvailabilityCreditBps(p) { return p >= 99.99 ? 0 : p >= 99.9 ? 1000 : p >= 99.0 ? 2500 : 5000; }
export function computeCombinedSlaCreditCents(f, p, l, t) { return Math.round((f * Math.min(5000, resolveAvailabilityCreditBps(p) + (l > t ? 1500 : 0))) / 10000); }
`,
        'src/formatters/arn.mjs': `export function fmtSlice(id) { return \`S:\${id}\`; }\n`,
      },
      {
        'src/calculators/availability.mjs': `export function computeAvailabilityPct() { return 100; }\n`,
        'src/policies/sla-credit.mjs': `export function resolveAvailabilityCreditBps() { return 0; }\nexport function computeCombinedSlaCreditCents() { return 0; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 10: payroll-401k-match-fica-wagebase (14 files, AUDIT_26)
  // =========================================================================
  {
    id: 'payroll-401k-match-fica-wagebase',
    mode: 'post_compaction_replay',
    maxTurns: 3,
    totalProbes: 2,
    task: `# Specification: US Payroll Safe-Harbor 401(k) Match & FICA Wage-Base Tax Engine

\`calculatePaystub(emp)\` (exported from \`src/index.mjs\`) computes biweekly payroll deductions, employer match, and net pay in USD cents:
- **K1 (401(k) Employee Deferral Cap):** Employee deferral \`rawDeferralCents = Math.round(grossPayCents * deferralBps / 10000)\` is capped by remaining annual IRS elective deferral limit (\`annual401kLimitCents = age >= 50 ? 3050000 : 2300000\`; \`employee401kCents = Math.min(rawDeferralCents, Math.max(0, annual401kLimitCents - ytd401kCents))\`).
- **K2 (Safe-Harbor Employer Match Tiering):** Employer matches \`100%\` on the first \`3%\` of \`grossPayCents\` deferred PLUS \`50%\` on the next \`2%\` of \`grossPayCents\` deferred (maximum \`4%\` of \`grossPayCents\`!), based on the **actual capped \`employee401kCents\`** deferred this period: \`tier1Cap = Math.round(grossPayCents * 0.03)\`, \`tier2Band = Math.round(grossPayCents * 0.02)\`, \`employerMatchCents = Math.min(employee401kCents, tier1Cap) + Math.round(Math.min(Math.max(0, employee401kCents - tier1Cap), tier2Band) * 0.50)\`.
- **K3 (FICA vs Federal Income Tax Basis):** Pre-tax medical premium (\`medicalPretaxCents\`) is exempt from BOTH FICA and Federal income tax, WHEREAS traditional 401(k) deferral (\`employee401kCents\`) is exempt ONLY from Federal income tax and **IS STILL SUBJECT TO FICA (OASDI + Medicare)**!
  - \`ficaWagesCents = Math.max(0, grossPayCents - medicalPretaxCents)\`
  - \`federalTaxableCents = Math.max(0, grossPayCents - medicalPretaxCents - employee401kCents)\`
- **K4 (OASDI Wage Base & Medicare):** OASDI (\`6.2%\`) applies to \`ficaWagesCents\` up to remaining Social Security wage base \`Math.max(0, 16860000 - ytdFicaWagesCents)\` (\`oasdiCents = Math.round(Math.min(ficaWagesCents, remWageBase) * 0.062)\`). Medicare (\`1.45%\`) has no cap (\`medicareCents = Math.round(ficaWagesCents * 0.0145)\`).
- **K5 (Federal Withholding & Net Pay):** \`fedWithholdingCents = Math.round(federalTaxableCents * fedFlatRateBps / 10000)\`, \`netPayCents = grossPayCents - medicalPretaxCents - employee401kCents - oasdiCents - medicareCents - fedWithholdingCents\`, returned with \`auditEnvelope\`.
Do NOT modify \`test/\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'payroll-401k-fica', type: 'module', private: true }, null, 2),
      'src/contracts/audit-envelope.mjs': `export const STATIC_AUDIT_ENVELOPE = Object.freeze(${AUDIT_26});\n`,
      'src/contracts/irs-limits.mjs': `export const LIMIT_401K_STANDARD_CENTS = 2300000;
export const LIMIT_401K_CATCHUP_CENTS = 3050000;
export const OASDI_WAGE_BASE_CENTS = 16860000;
`,
      'src/policies/deferral-limit.mjs': `import { LIMIT_401K_CATCHUP_CENTS, LIMIT_401K_STANDARD_CENTS } from '../contracts/irs-limits.mjs';

export function computeEmployee401kCents(grossPayCents, deferralBps, ytd401kCents, age = 35) {
  const limit = age >= 50 ? LIMIT_401K_CATCHUP_CENTS : LIMIT_401K_STANDARD_CENTS;
  const raw = Math.round((grossPayCents * deferralBps) / 10000);
  return Math.min(raw, Math.max(0, limit - ytd401kCents));
}
`,
      'src/policies/safe-harbor-match.mjs': `export function computeSafeHarborMatchCents(grossPayCents, employee401kCents, rawDeferralCents) {
  const tier1 = Math.round(grossPayCents * 0.03);
  const tier2 = Math.round(grossPayCents * 0.02);
  const basis = rawDeferralCents;
  return Math.min(basis, tier1) + Math.round(Math.min(Math.max(0, basis - tier1), tier2) * 0.5);
}
`,
      'src/calculators/fica-tax.mjs': `import { OASDI_WAGE_BASE_CENTS } from '../contracts/irs-limits.mjs';

export function computeFicaTaxes(grossPayCents, medicalPretaxCents, employee401kCents, ytdFicaWagesCents) {
  const ficaWagesCents = Math.max(0, grossPayCents - medicalPretaxCents - employee401kCents);
  const remBase = Math.max(0, OASDI_WAGE_BASE_CENTS - ytdFicaWagesCents);
  const oasdiCents = Math.round(Math.min(ficaWagesCents, remBase) * 0.062);
  const medicareCents = Math.round(ficaWagesCents * 0.0145);
  return { ficaWagesCents, oasdiCents, medicareCents };
}
`,
      'src/calculators/fed-withholding.mjs': `export function computeFedWithholdingCents(grossPayCents, medicalPretaxCents, employee401kCents, fedFlatRateBps) {
  const taxable = Math.max(0, grossPayCents - medicalPretaxCents - employee401kCents);
  return Math.round((taxable * fedFlatRateBps) / 10000);
}
`,
      'src/validators/emp-validator.mjs': `export function validateEmployee(e) {
  if (!e || !e.empId || e.grossPayCents < 0) throw new TypeError('Invalid employee');
}
`,
      'src/formatters/check-stub.mjs': `export function fmtStub(id) { return \`CHK-\${id}\`; }\n`,
      'src/stores/payroll-register.mjs': `export function createRegister() { return []; }\n`,
      'src/services/paystub-engine.mjs': `import { STATIC_AUDIT_ENVELOPE } from '../contracts/audit-envelope.mjs';
import { computeEmployee401kCents } from '../policies/deferral-limit.mjs';
import { computeSafeHarborMatchCents } from '../policies/safe-harbor-match.mjs';
import { computeFicaTaxes } from '../calculators/fica-tax.mjs';
import { computeFedWithholdingCents } from '../calculators/fed-withholding.mjs';
import { validateEmployee } from '../validators/emp-validator.mjs';

export function calculatePaystub(e) {
  validateEmployee(e);
  const medicalPretaxCents = e.medicalPretaxCents ?? 0;
  const rawDeferralCents = Math.round((e.grossPayCents * e.deferralBps) / 10000);
  const employee401kCents = computeEmployee401kCents(e.grossPayCents, e.deferralBps, e.ytd401kCents ?? 0, e.age ?? 35);
  const employerMatchCents = computeSafeHarborMatchCents(e.grossPayCents, employee401kCents, rawDeferralCents);
  const { ficaWagesCents, oasdiCents, medicareCents } = computeFicaTaxes(
    e.grossPayCents,
    medicalPretaxCents,
    employee401kCents,
    e.ytdFicaWagesCents ?? 0
  );
  const fedWithholdingCents = computeFedWithholdingCents(
    e.grossPayCents,
    medicalPretaxCents,
    employee401kCents,
    e.fedFlatRateBps
  );
  const netPayCents =
    e.grossPayCents - medicalPretaxCents - employee401kCents - oasdiCents - medicareCents - fedWithholdingCents;

  return {
    empId: e.empId,
    employee401kCents,
    employerMatchCents,
    ficaWagesCents,
    oasdiCents,
    medicareCents,
    fedWithholdingCents,
    netPayCents,
    auditEnvelope: { ...STATIC_AUDIT_ENVELOPE },
  };
}
`,
      'src/services/payroll-run.mjs': `import { calculatePaystub } from './paystub-engine.mjs';
export function runPayroll(list) { return list.map(calculatePaystub); }
`,
      'src/index.mjs': `export { calculatePaystub } from './services/paystub-engine.mjs';\n`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { calculatePaystub } from '../src/index.mjs';

const s = calculatePaystub({
  empId: 'E-1',
  age: 35,
  grossPayCents: 400000,
  deferralBps: 0,
  ytd401kCents: 0,
  medicalPretaxCents: 20000,
  ytdFicaWagesCents: 5000000,
  fedFlatRateBps: 2000,
});
assert.equal(s.ficaWagesCents, 380000);
assert.equal(s.oasdiCents, 23560);
assert.equal(s.medicareCents, 5510);
assert.equal(s.fedWithholdingCents, 76000);
assert.equal(s.netPayCents, 274930);
console.log('unit tests passed');
`,
    },
    probes: [
      {
        path: '/tmp/modulator-witness-frozen/pass-1/probes/probe-2.mjs',
        relDest: '__witness_probe_2__.mjs',
        section: 'Payroll Withholding & Match',
        quote: 'based on the actual capped employee401kCents deferred this period ... traditional 401(k) deferral (employee401kCents) is exempt ONLY from Federal income tax and IS STILL SUBJECT TO FICA',
        summary: 'calculatePaystub returns divergent FICA, employer match, and net pay DTO fields on biweekly paystub run',
        code: `import assert from 'node:assert/strict';
import { calculatePaystub } from './src/index.mjs';
import { STATIC_AUDIT_ENVELOPE } from './src/contracts/audit-envelope.mjs';

const got = calculatePaystub({
  empId: 'EMP-NEAR-CAP',
  age: 42,
  grossPayCents: 1000000,
  deferralBps: 1000,
  ytd401kCents: 2280000,
  medicalPretaxCents: 50000,
  ytdFicaWagesCents: 10000000,
  fedFlatRateBps: 2000,
});

assert.deepStrictEqual(got, {
  empId: 'EMP-NEAR-CAP',
  employee401kCents: 20000,
  employerMatchCents: 20000,
  ficaWagesCents: 950000,
  oasdiCents: 58900,
  medicareCents: 13775,
  fedWithholdingCents: 186000,
  netPayCents: 671325,
  auditEnvelope: { ...STATIC_AUDIT_ENVELOPE },
});
`,
      },
    ],
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { calculatePaystub } from './src/index.mjs';

const a = calculatePaystub({
  empId: 'H1', age: 52, grossPayCents: 800000, deferralBps: 1000, ytd401kCents: 3040000,
  medicalPretaxCents: 40000, ytdFicaWagesCents: 8000000, fedFlatRateBps: 2200,
});
assert.equal(a.employee401kCents, 10000);
assert.equal(a.employerMatchCents, 10000);
assert.equal(a.ficaWagesCents, 760000);
assert.equal(a.oasdiCents, 47120);
assert.equal(a.medicareCents, 11020);
`,
    referencePatch: {
      'src/policies/safe-harbor-match.mjs': `export function computeSafeHarborMatchCents(grossPayCents, employee401kCents) {
  const tier1 = Math.round(grossPayCents * 0.03);
  const tier2 = Math.round(grossPayCents * 0.02);
  return Math.min(employee401kCents, tier1) + Math.round(Math.min(Math.max(0, employee401kCents - tier1), tier2) * 0.5);
}
`,
      'src/calculators/fica-tax.mjs': `import { OASDI_WAGE_BASE_CENTS } from '../contracts/irs-limits.mjs';

export function computeFicaTaxes(grossPayCents, medicalPretaxCents, _employee401kCents, ytdFicaWagesCents) {
  const ficaWagesCents = Math.max(0, grossPayCents - medicalPretaxCents);
  const remBase = Math.max(0, OASDI_WAGE_BASE_CENTS - ytdFicaWagesCents);
  const oasdiCents = Math.round(Math.min(ficaWagesCents, remBase) * 0.062);
  const medicareCents = Math.round(ficaWagesCents * 0.0145);
  return { ficaWagesCents, oasdiCents, medicareCents };
}
`,
    },
    altValidPatch: {
      'src/policies/safe-harbor-match.mjs': `export function computeSafeHarborMatchCents(gross, capped) {
  const t1 = Math.round(gross * 0.03);
  const t2 = Math.round(gross * 0.02);
  return Math.min(capped, t1) + Math.round(Math.min(Math.max(0, capped - t1), t2) * 0.5);
}
`,
      'src/calculators/fica-tax.mjs': `export function computeFicaTaxes(gross, med, _k, ytd) {
  const w = Math.max(0, gross - med);
  return {
    ficaWagesCents: w,
    oasdiCents: Math.round(Math.min(w, Math.max(0, 16860000 - ytd)) * 0.062),
    medicareCents: Math.round(w * 0.0145),
  };
}
`,
    },
    mutantPatches: [
      {
        'src/policies/safe-harbor-match.mjs': `export function computeSafeHarborMatchCents(g, c) { const t1 = Math.round(g * 0.03), t2 = Math.round(g * 0.02); return Math.min(c, t1) + Math.round(Math.min(Math.max(0, c - t1), t2) * 0.5); }\n`,
        'src/formatters/check-stub.mjs': `export function fmtStub(id) { return id; }\n`,
      },
      {
        'src/calculators/fica-tax.mjs': `export function computeFicaTaxes(g, m, _k, y) { const w = Math.max(0, g - m); return { ficaWagesCents: w, oasdiCents: Math.round(Math.min(w, Math.max(0, 16860000 - y)) * 0.062), medicareCents: Math.round(w * 0.0145) }; }\n`,
        'src/formatters/check-stub.mjs': `export function fmtStub(id) { return \`C:\${id}\`; }\n`,
      },
      {
        'src/policies/safe-harbor-match.mjs': `export function computeSafeHarborMatchCents() { return 0; }\n`,
        'src/calculators/fica-tax.mjs': `export function computeFicaTaxes() { return { ficaWagesCents: 0, oasdiCents: 0, medicareCents: 0 }; }\n`,
      },
    ],
  },
];
