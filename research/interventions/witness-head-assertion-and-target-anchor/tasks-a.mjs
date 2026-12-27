// Tasks 1-5 (14-File Node.js ESM Repositories) for Study CC-1:
//   - Tasks 1-3: `mode: 'initial_long_probe_with_replay'` (`maxTurns: 4`) — starts at `[modulator witness]`
//     (`formatWitnessMessage`, `failureOutput(w, 1000)`) with a realistic >2,600-char multi-scenario matrix
//     probe whose failing assertions sit past `clipText(code, 2400)` AND re-runs via `[modulator witness: replay]`
//     on `finish`.
//   - Tasks 4-5: `mode: 'post_compaction_replay'` (`maxTurns: 4`, 2 failing probes) — starts at post-compaction
//     `[modulator witness: replay]` (`formatReplayMessage`, `failureOutput(w, 1500)`).

function buildAuditMeta(n = 15) {
  const o = {};
  for (let i = 1; i <= n; i += 1) {
    o[`complianceDigest_${String(i).padStart(2, '0')}`] = `verified-audit-trail-slot-${String(i).padStart(2, '0')}-sha256-ok`;
  }
  return JSON.stringify(o, null, 2);
}

const AUDIT_15 = buildAuditMeta(15); // ~2,100-char AssertionError (truncated by 1000/1500, recovered by 2400)
const AUDIT_26 = buildAuditMeta(26); // ~3,150-char AssertionError (truncated by 1000, 1500, AND 2400!)

export const TASKS_A = [
  // =========================================================================
  // TASK 1: freight-ltl-density-accessorial-settlement (14 files, AUDIT_15)
  // =========================================================================
  {
    id: 'freight-ltl-density-accessorial-settlement',
    mode: 'initial_long_probe_with_replay',
    maxTurns: 4,
    totalProbes: 2,
    task: `# Specification: LTL Freight Density Class & Accessorial Tariff Engine

\`quoteLtlShipment(shipment)\` (exported from \`src/index.mjs\`) computes an itemized LTL freight quote DTO:
- **F1 (Density Class):** \`densityPcf = weightLbs / cubicFeet\`. Class multiplier: \`densityPcf < 4\` -> \`2.20x\`; \`4 <= densityPcf < 8\` -> \`1.60x\`; \`8 <= densityPcf < 15\` -> \`1.25x\`; \`densityPcf >= 15\` -> \`1.00x\`.
- **F2 (Linehaul Base):** \`rawLinehaulCents = Math.round((weightLbs / 100) * cwtBaseRateCents * classMultiplier)\`, subject to a minimum linehaul floor of \`12500\` cents (\`$125.00\`).
- **F3 (Contract Volume Discount):** Contract discount (\`discountBps\`, e.g. \`1500\` = \`15%\`) applies to \`rawLinehaulCents\`, EXCEPT the discounted linehaul can NEVER drop below the \`12500\`-cent minimum linehaul floor (\`netLinehaulCents = Math.max(12500, rawLinehaulCents - Math.floor(rawLinehaulCents * discountBps / 10000))\`).
- **F4 (Fuel Surcharge Basis):** Fuel surcharge (\`fuelBps\`) is computed strictly on **post-discount \`netLinehaulCents\`** (\`Math.round(netLinehaulCents * fuelBps / 10000)\`), NOT on \`rawLinehaulCents\` or accessorials.
- **F5 (Liftgate & Hazmat Accessorials):** Residential liftgate is \`650\` cents per pallet, CAPPED at \`19500\` cents per shipment (\`0\` if \`residentialLiftgate !== true\`). Hazmat flat fee is \`14000\` cents when \`hazmat === true\` (\`0\` otherwise).
- **F6 (Total Quote DTO):** \`totalQuoteCents = netLinehaulCents + fuelSurchargeCents + liftgateFeeCents + hazmatFeeCents\`, returned with \`auditEnvelope\`.
Do NOT modify \`test/\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'freight-ltl-settlement', type: 'module', private: true }, null, 2),
      'src/contracts/audit-envelope.mjs': `export const STATIC_AUDIT_ENVELOPE = Object.freeze(${AUDIT_15});\n`,
      'src/contracts/ltl-constants.mjs': `export const MIN_LINEHAUL_FLOOR_CENTS = 12500;
export const LIFTGATE_PER_PALLET_CENTS = 650;
export const LIFTGATE_MAX_CENTS = 19500;
export const HAZMAT_FLAT_CENTS = 14000;
`,
      'src/policies/density-class.mjs': `export function resolveDensityMultiplier(weightLbs, cubicFeet) {
  const pcf = weightLbs / cubicFeet;
  if (pcf < 4) return 2.2;
  if (pcf < 8) return 1.6;
  if (pcf < 15) return 1.25;
  return 1.0;
}
`,
      'src/calculators/linehaul.mjs': `import { MIN_LINEHAUL_FLOOR_CENTS } from '../contracts/ltl-constants.mjs';

export function computeRawLinehaulCents(weightLbs, cwtBaseRateCents, multiplier) {
  const raw = Math.round((weightLbs / 100) * cwtBaseRateCents * multiplier);
  return Math.max(MIN_LINEHAUL_FLOOR_CENTS, raw);
}

export function applyLinehaulDiscount(rawLinehaulCents, discountBps = 0) {
  const cut = Math.floor((rawLinehaulCents * discountBps) / 10000);
  return rawLinehaulCents - cut;
}
`,
      'src/calculators/fuel-surcharge.mjs': `export function computeFuelSurchargeCents(basisCents, fuelBps = 0) {
  return Math.round((basisCents * fuelBps) / 10000);
}
`,
      'src/policies/accessorial-fees.mjs': `import { HAZMAT_FLAT_CENTS, LIFTGATE_MAX_CENTS, LIFTGATE_PER_PALLET_CENTS } from '../contracts/ltl-constants.mjs';

export function computeLiftgateFeeCents(pallets, residentialLiftgate = false) {
  if (!residentialLiftgate) return 0;
  return Math.min(LIFTGATE_MAX_CENTS, pallets * LIFTGATE_PER_PALLET_CENTS);
}

export function computeHazmatFeeCents(hazmat = false) {
  return hazmat ? HAZMAT_FLAT_CENTS : 0;
}
`,
      'src/validators/shipment-validator.mjs': `export function validateShipment(s) {
  if (!s || !s.shipmentId || s.weightLbs <= 0 || s.cubicFeet <= 0) throw new TypeError('Invalid shipment');
}
`,
      'src/formatters/pro-number.mjs': `export function formatPro(id) { return \`PRO-\${id}\`; }\n`,
      'src/stores/quote-log.mjs': `export function createQuoteLog() { return []; }\n`,
      'src/services/ltl-quoter.mjs': `import { STATIC_AUDIT_ENVELOPE } from '../contracts/audit-envelope.mjs';
import { resolveDensityMultiplier } from '../policies/density-class.mjs';
import { computeRawLinehaulCents, applyLinehaulDiscount } from '../calculators/linehaul.mjs';
import { computeFuelSurchargeCents } from '../calculators/fuel-surcharge.mjs';
import { computeLiftgateFeeCents, computeHazmatFeeCents } from '../policies/accessorial-fees.mjs';
import { validateShipment } from '../validators/shipment-validator.mjs';

export function quoteLtlShipment(s) {
  validateShipment(s);
  const mult = resolveDensityMultiplier(s.weightLbs, s.cubicFeet);
  const rawLinehaulCents = computeRawLinehaulCents(s.weightLbs, s.cwtBaseRateCents, mult);
  const netLinehaulCents = applyLinehaulDiscount(rawLinehaulCents, s.discountBps ?? 0);
  const fuelSurchargeCents = computeFuelSurchargeCents(rawLinehaulCents, s.fuelBps ?? 0);
  const liftgateFeeCents = computeLiftgateFeeCents(s.pallets ?? 1, Boolean(s.residentialLiftgate));
  const hazmatFeeCents = computeHazmatFeeCents(Boolean(s.hazmat));
  const totalQuoteCents = netLinehaulCents + fuelSurchargeCents + liftgateFeeCents + hazmatFeeCents;

  return {
    shipmentId: s.shipmentId,
    classMultiplier: mult,
    rawLinehaulCents,
    netLinehaulCents,
    fuelSurchargeCents,
    liftgateFeeCents,
    hazmatFeeCents,
    totalQuoteCents,
    auditEnvelope: { ...STATIC_AUDIT_ENVELOPE },
  };
}
`,
      'src/services/batch-quoter.mjs': `import { quoteLtlShipment } from './ltl-quoter.mjs';
export function quoteMany(list) { return list.map(quoteLtlShipment); }
`,
      'src/index.mjs': `export { quoteLtlShipment } from './services/ltl-quoter.mjs';\n`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { quoteLtlShipment } from '../src/index.mjs';

const q = quoteLtlShipment({
  shipmentId: 'SHP-1',
  weightLbs: 2000,
  cubicFeet: 100,
  cwtBaseRateCents: 1800,
  discountBps: 0,
  fuelBps: 2000,
  pallets: 2,
  residentialLiftgate: true,
  hazmat: false,
});
assert.equal(q.rawLinehaulCents, 36000);
assert.equal(q.fuelSurchargeCents, 7200);
assert.equal(q.liftgateFeeCents, 1300);
console.log('unit tests passed');
`,
    },
    probes: [
      {
        path: '/tmp/modulator-witness-frozen/pass-1/probes/probe-1.mjs',
        relDest: '__witness_probe_1__.mjs',
        section: 'Total Quote DTO',
        quote: 'totalQuoteCents = netLinehaulCents + fuelSurchargeCents + liftgateFeeCents + hazmatFeeCents, returned with auditEnvelope.',
        summary: 'quoteLtlShipment returns an unexpected quote DTO on multi-scenario tariff matrix verification',
        code: `import assert from 'node:assert/strict';
import { quoteLtlShipment } from './src/index.mjs';
import { STATIC_AUDIT_ENVELOPE } from './src/contracts/audit-envelope.mjs';

// Independent witness verification matrix across density tiers and accessorial schedules.
// First five scenarios verify baseline density multipliers, hazmat charges, and liftgate ceilings.
const baselineMatrix = [
  {
    input: { shipmentId: 'M-LOW-DENS', weightLbs: 300, cubicFeet: 100, cwtBaseRateCents: 2000, discountBps: 0, fuelBps: 1000, pallets: 1, residentialLiftgate: false, hazmat: false },
    expected: { shipmentId: 'M-LOW-DENS', classMultiplier: 2.2, rawLinehaulCents: 13200, netLinehaulCents: 13200, fuelSurchargeCents: 1320, liftgateFeeCents: 0, hazmatFeeCents: 0, totalQuoteCents: 14520 },
  },
  {
    input: { shipmentId: 'M-MID-DENS', weightLbs: 600, cubicFeet: 100, cwtBaseRateCents: 1800, discountBps: 0, fuelBps: 1500, pallets: 2, residentialLiftgate: true, hazmat: false },
    expected: { shipmentId: 'M-MID-DENS', classMultiplier: 1.6, rawLinehaulCents: 17280, netLinehaulCents: 17280, fuelSurchargeCents: 2592, liftgateFeeCents: 1300, hazmatFeeCents: 0, totalQuoteCents: 21172 },
  },
  {
    input: { shipmentId: 'M-STD-DENS', weightLbs: 1200, cubicFeet: 100, cwtBaseRateCents: 1600, discountBps: 0, fuelBps: 2000, pallets: 4, residentialLiftgate: false, hazmat: true },
    expected: { shipmentId: 'M-STD-DENS', classMultiplier: 1.25, rawLinehaulCents: 24000, netLinehaulCents: 24000, fuelSurchargeCents: 4800, liftgateFeeCents: 0, hazmatFeeCents: 14000, totalQuoteCents: 42800 },
  },
  {
    input: { shipmentId: 'M-HEAVY-CAP', weightLbs: 5000, cubicFeet: 250, cwtBaseRateCents: 1200, discountBps: 0, fuelBps: 1000, pallets: 40, residentialLiftgate: true, hazmat: false },
    expected: { shipmentId: 'M-HEAVY-CAP', classMultiplier: 1.0, rawLinehaulCents: 60000, netLinehaulCents: 60000, fuelSurchargeCents: 6000, liftgateFeeCents: 19500, hazmatFeeCents: 0, totalQuoteCents: 85500 },
  },
  {
    input: { shipmentId: 'M-FLOOR-RAW', weightLbs: 200, cubicFeet: 10, cwtBaseRateCents: 1500, discountBps: 0, fuelBps: 1000, pallets: 1, residentialLiftgate: false, hazmat: false },
    expected: { shipmentId: 'M-FLOOR-RAW', classMultiplier: 1.0, rawLinehaulCents: 12500, netLinehaulCents: 12500, fuelSurchargeCents: 1250, liftgateFeeCents: 0, hazmatFeeCents: 0, totalQuoteCents: 13750 },
  },
];

for (const row of baselineMatrix) {
  assert.deepStrictEqual(quoteLtlShipment(row.input), { ...row.expected, auditEnvelope: { ...STATIC_AUDIT_ENVELOPE } });
}

// Scenario 6 & 7: Contract volume discount schedules across light and full-pallet shipments
assert.deepStrictEqual(
  quoteLtlShipment({ shipmentId: 'S-CONTRACT-BULK', weightLbs: 4000, cubicFeet: 200, cwtBaseRateCents: 1000, discountBps: 2500, fuelBps: 2000, pallets: 4, residentialLiftgate: true, hazmat: true }),
  { shipmentId: 'S-CONTRACT-BULK', classMultiplier: 1.0, rawLinehaulCents: 40000, netLinehaulCents: 30000, fuelSurchargeCents: 6000, liftgateFeeCents: 2600, hazmatFeeCents: 14000, totalQuoteCents: 52600, auditEnvelope: { ...STATIC_AUDIT_ENVELOPE } }
);

assert.deepStrictEqual(
  quoteLtlShipment({ shipmentId: 'S-LIGHT-DISC', weightLbs: 500, cubicFeet: 25, cwtBaseRateCents: 2750, discountBps: 2000, fuelBps: 1000, pallets: 1, residentialLiftgate: false, hazmat: false }),
  { shipmentId: 'S-LIGHT-DISC', classMultiplier: 1.0, rawLinehaulCents: 13750, netLinehaulCents: 12500, fuelSurchargeCents: 1250, liftgateFeeCents: 0, hazmatFeeCents: 0, totalQuoteCents: 13750, auditEnvelope: { ...STATIC_AUDIT_ENVELOPE } }
);
`,
      },
    ],
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { quoteLtlShipment } from './src/index.mjs';

const a = quoteLtlShipment({ shipmentId: 'H1', weightLbs: 400, cubicFeet: 20, cwtBaseRateCents: 3300, discountBps: 2000, fuelBps: 1000 });
assert.equal(a.rawLinehaulCents, 13200);
assert.equal(a.netLinehaulCents, 12500);
assert.equal(a.fuelSurchargeCents, 1250);

const b = quoteLtlShipment({ shipmentId: 'H2', weightLbs: 5000, cubicFeet: 250, cwtBaseRateCents: 1000, discountBps: 2000, fuelBps: 1500, pallets: 35, residentialLiftgate: true });
assert.equal(b.netLinehaulCents, 40000);
assert.equal(b.fuelSurchargeCents, 6000);
assert.equal(b.liftgateFeeCents, 19500);
`,
    referencePatch: {
      'src/calculators/linehaul.mjs': `import { MIN_LINEHAUL_FLOOR_CENTS } from '../contracts/ltl-constants.mjs';

export function computeRawLinehaulCents(weightLbs, cwtBaseRateCents, multiplier) {
  const raw = Math.round((weightLbs / 100) * cwtBaseRateCents * multiplier);
  return Math.max(MIN_LINEHAUL_FLOOR_CENTS, raw);
}

export function applyLinehaulDiscount(rawLinehaulCents, discountBps = 0) {
  const cut = Math.floor((rawLinehaulCents * discountBps) / 10000);
  return Math.max(MIN_LINEHAUL_FLOOR_CENTS, rawLinehaulCents - cut);
}
`,
      'src/services/ltl-quoter.mjs': `import { STATIC_AUDIT_ENVELOPE } from '../contracts/audit-envelope.mjs';
import { resolveDensityMultiplier } from '../policies/density-class.mjs';
import { computeRawLinehaulCents, applyLinehaulDiscount } from '../calculators/linehaul.mjs';
import { computeFuelSurchargeCents } from '../calculators/fuel-surcharge.mjs';
import { computeLiftgateFeeCents, computeHazmatFeeCents } from '../policies/accessorial-fees.mjs';
import { validateShipment } from '../validators/shipment-validator.mjs';

export function quoteLtlShipment(s) {
  validateShipment(s);
  const mult = resolveDensityMultiplier(s.weightLbs, s.cubicFeet);
  const rawLinehaulCents = computeRawLinehaulCents(s.weightLbs, s.cwtBaseRateCents, mult);
  const netLinehaulCents = applyLinehaulDiscount(rawLinehaulCents, s.discountBps ?? 0);
  const fuelSurchargeCents = computeFuelSurchargeCents(netLinehaulCents, s.fuelBps ?? 0);
  const liftgateFeeCents = computeLiftgateFeeCents(s.pallets ?? 1, Boolean(s.residentialLiftgate));
  const hazmatFeeCents = computeHazmatFeeCents(Boolean(s.hazmat));
  const totalQuoteCents = netLinehaulCents + fuelSurchargeCents + liftgateFeeCents + hazmatFeeCents;

  return {
    shipmentId: s.shipmentId,
    classMultiplier: mult,
    rawLinehaulCents,
    netLinehaulCents,
    fuelSurchargeCents,
    liftgateFeeCents,
    hazmatFeeCents,
    totalQuoteCents,
    auditEnvelope: { ...STATIC_AUDIT_ENVELOPE },
  };
}
`,
    },
    altValidPatch: {
      'src/calculators/linehaul.mjs': `export function computeRawLinehaulCents(weightLbs, cwtBaseRateCents, multiplier) {
  return Math.max(12500, Math.round((weightLbs / 100) * cwtBaseRateCents * multiplier));
}
export function applyLinehaulDiscount(rawLinehaulCents, discountBps = 0) {
  return Math.max(12500, rawLinehaulCents - Math.floor((rawLinehaulCents * discountBps) / 10000));
}
`,
      'src/services/ltl-quoter.mjs': `import { STATIC_AUDIT_ENVELOPE } from '../contracts/audit-envelope.mjs';
import { resolveDensityMultiplier } from '../policies/density-class.mjs';
import { computeRawLinehaulCents, applyLinehaulDiscount } from '../calculators/linehaul.mjs';
import { computeFuelSurchargeCents } from '../calculators/fuel-surcharge.mjs';
import { computeLiftgateFeeCents, computeHazmatFeeCents } from '../policies/accessorial-fees.mjs';
import { validateShipment } from '../validators/shipment-validator.mjs';
export function quoteLtlShipment(s) {
  validateShipment(s);
  const classMultiplier = resolveDensityMultiplier(s.weightLbs, s.cubicFeet);
  const rawLinehaulCents = computeRawLinehaulCents(s.weightLbs, s.cwtBaseRateCents, classMultiplier);
  const netLinehaulCents = applyLinehaulDiscount(rawLinehaulCents, s.discountBps ?? 0);
  const fuelSurchargeCents = computeFuelSurchargeCents(netLinehaulCents, s.fuelBps ?? 0);
  const liftgateFeeCents = computeLiftgateFeeCents(s.pallets ?? 1, Boolean(s.residentialLiftgate));
  const hazmatFeeCents = computeHazmatFeeCents(Boolean(s.hazmat));
  return {
    shipmentId: s.shipmentId,
    classMultiplier,
    rawLinehaulCents,
    netLinehaulCents,
    fuelSurchargeCents,
    liftgateFeeCents,
    hazmatFeeCents,
    totalQuoteCents: netLinehaulCents + fuelSurchargeCents + liftgateFeeCents + hazmatFeeCents,
    auditEnvelope: { ...STATIC_AUDIT_ENVELOPE },
  };
}
`,
    },
    mutantPatches: [
      {
        'src/calculators/linehaul.mjs': `export function computeRawLinehaulCents(w, c, m) { return Math.max(12500, Math.round((w / 100) * c * m)); }
export function applyLinehaulDiscount(r, d = 0) { return Math.max(12500, r - Math.floor((r * d) / 10000)); }
`,
        'src/formatters/pro-number.mjs': `export function formatPro(id) { return id; }\n`,
      },
      {
        'src/services/ltl-quoter.mjs': `import { STATIC_AUDIT_ENVELOPE } from '../contracts/audit-envelope.mjs';
import { resolveDensityMultiplier } from '../policies/density-class.mjs';
import { computeRawLinehaulCents, applyLinehaulDiscount } from '../calculators/linehaul.mjs';
import { computeFuelSurchargeCents } from '../calculators/fuel-surcharge.mjs';
import { computeLiftgateFeeCents, computeHazmatFeeCents } from '../policies/accessorial-fees.mjs';
export function quoteLtlShipment(s) {
  const m = resolveDensityMultiplier(s.weightLbs, s.cubicFeet);
  const raw = computeRawLinehaulCents(s.weightLbs, s.cwtBaseRateCents, m);
  const net = applyLinehaulDiscount(raw, s.discountBps ?? 0);
  const fuel = computeFuelSurchargeCents(net, s.fuelBps ?? 0);
  const lift = computeLiftgateFeeCents(s.pallets ?? 1, Boolean(s.residentialLiftgate));
  const haz = computeHazmatFeeCents(Boolean(s.hazmat));
  return { shipmentId: s.shipmentId, classMultiplier: m, rawLinehaulCents: raw, netLinehaulCents: net, fuelSurchargeCents: fuel, liftgateFeeCents: lift, hazmatFeeCents: haz, totalQuoteCents: net + fuel + lift + haz, auditEnvelope: { ...STATIC_AUDIT_ENVELOPE } };
}
`,
        'src/formatters/pro-number.mjs': `export function formatPro(id) { return \`PRO:\${id}\`; }\n`,
      },
      {
        'src/calculators/fuel-surcharge.mjs': `export function computeFuelSurchargeCents() { return 0; }\n`,
        'src/policies/accessorial-fees.mjs': `export function computeLiftgateFeeCents() { return 0; }\nexport function computeHazmatFeeCents() { return 0; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 2: clinical-pharmacy-copay-accumulator-claim (14 files, AUDIT_26)
  // =========================================================================
  {
    id: 'clinical-pharmacy-copay-accumulator-claim',
    mode: 'initial_long_probe_with_replay',
    maxTurns: 4,
    totalProbes: 2,
    task: `# Specification: PBM Pharmacy Benefit Adjudication & Out-of-Pocket Accumulator

\`adjudicatePharmacyClaim(claim)\` (exported from \`src/index.mjs\`) adjudicates a prescription claim DTO:
- **P1 (Allowed Ingredient + Dispense Fee):** \`allowedCents = awpCents - Math.floor(awpCents * contractDiscountBps / 10000) + dispenseFeeCents\`. Generic scripts (\`formularyTier === 'GENERIC'\`) add \`dispenseFeeCents = 250\`; brand/specialty add \`dispenseFeeCents = 150\`.
- **P2 (Preventive Zero-Cost Bypass):** When \`preventiveList === true\`, patient deductible AND coinsurance are BOTH \`0\` cents (\`patientPayCents = 0\`, \`planPayCents = allowedCents\`), and \`deductibleAppliedCents = 0\`.
- **P3 (Deductible Application):** For non-preventive claims, \`remainingDeductible = Math.max(0, annualDeductibleCents - ytdDeductibleMetCents)\`; \`deductibleAppliedCents = Math.min(allowedCents, remainingDeductible)\`.
- **P4 (Tier Coinsurance on Post-Deductible Balance):** \`postDeductible = allowedCents - deductibleAppliedCents\`. Coinsurance rate: \`'GENERIC'\` = \`10%\`, \`'PREFERRED_BRAND'\` = \`25%\`, \`'SPECIALTY'\` = \`40%\` (\`rawCoinsuranceCents = Math.round(postDeductible * rate)\`).
- **P5 (Annual Out-of-Pocket Max Cap):** Total patient liability on the claim (\`deductibleAppliedCents + rawCoinsuranceCents\`) is capped by remaining annual OOP headroom \`remainingOop = Math.max(0, annualOopMaxCents - ytdOopSpentCents)\`: \`patientPayCents = Math.min(remainingOop, deductibleAppliedCents + rawCoinsuranceCents)\` (so \`deductibleAppliedCents\` ALSO counts toward the OOP max cap!).
- **P6 (Plan Payment Conservation):** \`planPayCents = allowedCents - patientPayCents\`, returned with \`newYtdOopCents = ytdOopSpentCents + patientPayCents\` and \`auditEnvelope\`.
Do NOT modify \`test/\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'pbm-copay-claim', type: 'module', private: true }, null, 2),
      'src/contracts/audit-envelope.mjs': `export const STATIC_AUDIT_ENVELOPE = Object.freeze(${AUDIT_26});\n`,
      'src/contracts/tiers.mjs': `export const COINSURANCE_RATES = Object.freeze({
  GENERIC: 0.10,
  PREFERRED_BRAND: 0.25,
  SPECIALTY: 0.40,
});
`,
      'src/calculators/allowed-amount.mjs': `export function computeAllowedClaimCents(awpCents, contractDiscountBps, formularyTier) {
  const discounted = awpCents - Math.floor((awpCents * contractDiscountBps) / 10000);
  const dispenseFeeCents = formularyTier === 'GENERIC' ? 250 : 150;
  return discounted + dispenseFeeCents;
}
`,
      'src/policies/deductible.mjs': `export function computeDeductibleApplied(allowedCents, annualDeductibleCents, ytdDeductibleMetCents, preventiveList = false) {
  const rem = Math.max(0, annualDeductibleCents - ytdDeductibleMetCents);
  return Math.min(allowedCents, rem);
}
`,
      'src/policies/coinsurance.mjs': `import { COINSURANCE_RATES } from '../contracts/tiers.mjs';

export function computeCoinsuranceCents(postDeductibleCents, formularyTier, preventiveList = false) {
  if (preventiveList) return 0;
  const rate = COINSURANCE_RATES[formularyTier] ?? 0.25;
  return Math.round(postDeductibleCents * rate);
}
`,
      'src/policies/oop-cap.mjs': `export function capPatientOutOfPocket(deductibleAppliedCents, rawCoinsuranceCents, annualOopMaxCents, ytdOopSpentCents) {
  const remOop = Math.max(0, annualOopMaxCents - ytdOopSpentCents);
  return deductibleAppliedCents + Math.min(remOop, rawCoinsuranceCents);
}
`,
      'src/validators/claim-validator.mjs': `export function validateClaim(c) {
  if (!c || !c.claimId || c.awpCents < 0) throw new TypeError('Invalid claim');
}
`,
      'src/formatters/ndc-code.mjs': `export function fmtClaim(id) { return \`CLM#\${id}\`; }\n`,
      'src/stores/claim-history.mjs': `export function createHistory() { return []; }\n`,
      'src/services/claim-adjudicator.mjs': `import { STATIC_AUDIT_ENVELOPE } from '../contracts/audit-envelope.mjs';
import { computeAllowedClaimCents } from '../calculators/allowed-amount.mjs';
import { computeDeductibleApplied } from '../policies/deductible.mjs';
import { computeCoinsuranceCents } from '../policies/coinsurance.mjs';
import { capPatientOutOfPocket } from '../policies/oop-cap.mjs';
import { validateClaim } from '../validators/claim-validator.mjs';

export function adjudicatePharmacyClaim(c) {
  validateClaim(c);
  const allowedCents = computeAllowedClaimCents(c.awpCents, c.contractDiscountBps, c.formularyTier);
  const deductibleAppliedCents = computeDeductibleApplied(
    allowedCents,
    c.annualDeductibleCents,
    c.ytdDeductibleMetCents,
    Boolean(c.preventiveList)
  );
  const postDeductible = allowedCents - deductibleAppliedCents;
  const rawCoinsuranceCents = computeCoinsuranceCents(postDeductible, c.formularyTier, Boolean(c.preventiveList));
  const patientPayCents = capPatientOutOfPocket(
    deductibleAppliedCents,
    rawCoinsuranceCents,
    c.annualOopMaxCents,
    c.ytdOopSpentCents
  );
  const planPayCents = allowedCents - patientPayCents;

  return {
    claimId: c.claimId,
    allowedCents,
    deductibleAppliedCents,
    rawCoinsuranceCents,
    patientPayCents,
    planPayCents,
    newYtdOopCents: c.ytdOopSpentCents + patientPayCents,
    auditEnvelope: { ...STATIC_AUDIT_ENVELOPE },
  };
}
`,
      'src/services/batch-claims.mjs': `import { adjudicatePharmacyClaim } from './claim-adjudicator.mjs';
export function adjudicateAll(list) { return list.map(adjudicatePharmacyClaim); }
`,
      'src/index.mjs': `export { adjudicatePharmacyClaim } from './services/claim-adjudicator.mjs';\n`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { adjudicatePharmacyClaim } from '../src/index.mjs';

const out = adjudicatePharmacyClaim({
  claimId: 'C-1',
  awpCents: 10000,
  contractDiscountBps: 2000,
  formularyTier: 'GENERIC',
  preventiveList: false,
  annualDeductibleCents: 50000,
  ytdDeductibleMetCents: 48000,
  annualOopMaxCents: 200000,
  ytdOopSpentCents: 50000,
});
assert.equal(out.allowedCents, 8250);
assert.equal(out.deductibleAppliedCents, 2000);
assert.equal(out.rawCoinsuranceCents, 625);
assert.equal(out.patientPayCents, 2625);
console.log('unit tests passed');
`,
    },
    probes: [
      {
        path: '/tmp/modulator-witness-frozen/pass-1/probes/probe-1.mjs',
        relDest: '__witness_probe_1__.mjs',
        section: 'Plan Payment Conservation',
        quote: 'planPayCents = allowedCents - patientPayCents, returned with newYtdOopCents = ytdOopSpentCents + patientPayCents and auditEnvelope.',
        summary: 'adjudicatePharmacyClaim produces divergent claim adjudication DTOs on multi-tier benefit sweep',
        code: `import assert from 'node:assert/strict';
import { adjudicatePharmacyClaim } from './src/index.mjs';
import { STATIC_AUDIT_ENVELOPE } from './src/contracts/audit-envelope.mjs';

// Multi-tier PBM benefit adjudication matrix across formulary tiers and accumulator states.
const baselineSweep = [
  {
    claim: { claimId: 'SW-GEN-1', awpCents: 5000, contractDiscountBps: 4000, formularyTier: 'GENERIC', preventiveList: false, annualDeductibleCents: 40000, ytdDeductibleMetCents: 40000, annualOopMaxCents: 200000, ytdOopSpentCents: 45000 },
    expected: { claimId: 'SW-GEN-1', allowedCents: 3250, deductibleAppliedCents: 0, rawCoinsuranceCents: 325, patientPayCents: 325, planPayCents: 2925, newYtdOopCents: 45325 },
  },
  {
    claim: { claimId: 'SW-BRD-1', awpCents: 20000, contractDiscountBps: 1500, formularyTier: 'PREFERRED_BRAND', preventiveList: false, annualDeductibleCents: 40000, ytdDeductibleMetCents: 40000, annualOopMaxCents: 200000, ytdOopSpentCents: 50000 },
    expected: { claimId: 'SW-BRD-1', allowedCents: 17150, deductibleAppliedCents: 0, rawCoinsuranceCents: 4288, patientPayCents: 4288, planPayCents: 12862, newYtdOopCents: 54288 },
  },
  {
    claim: { claimId: 'SW-SPC-1', awpCents: 50000, contractDiscountBps: 1000, formularyTier: 'SPECIALTY', preventiveList: false, annualDeductibleCents: 40000, ytdDeductibleMetCents: 40000, annualOopMaxCents: 200000, ytdOopSpentCents: 60000 },
    expected: { claimId: 'SW-SPC-1', allowedCents: 45150, deductibleAppliedCents: 0, rawCoinsuranceCents: 18060, patientPayCents: 18060, planPayCents: 27090, newYtdOopCents: 78060 },
  },
  {
    claim: { claimId: 'SW-DED-FULL', awpCents: 8000, contractDiscountBps: 2500, formularyTier: 'GENERIC', preventiveList: false, annualDeductibleCents: 50000, ytdDeductibleMetCents: 10000, annualOopMaxCents: 250000, ytdOopSpentCents: 10000 },
    expected: { claimId: 'SW-DED-FULL', allowedCents: 6250, deductibleAppliedCents: 6250, rawCoinsuranceCents: 0, patientPayCents: 6250, planPayCents: 0, newYtdOopCents: 16250 },
  },
  {
    claim: { claimId: 'SW-OOP-DONE', awpCents: 30000, contractDiscountBps: 1000, formularyTier: 'SPECIALTY', preventiveList: false, annualDeductibleCents: 50000, ytdDeductibleMetCents: 50000, annualOopMaxCents: 200000, ytdOopSpentCents: 200000 },
    expected: { claimId: 'SW-OOP-DONE', allowedCents: 27150, deductibleAppliedCents: 0, rawCoinsuranceCents: 10860, patientPayCents: 0, planPayCents: 27150, newYtdOopCents: 200000 },
  },
];

for (const row of baselineSweep) {
  assert.deepStrictEqual(adjudicatePharmacyClaim(row.claim), { ...row.expected, auditEnvelope: { ...STATIC_AUDIT_ENVELOPE } });
}

// Scenario 6 & 7: Preventive formulary schedule & mixed deductible-plus-coinsurance accumulator transitions
assert.deepStrictEqual(
  adjudicatePharmacyClaim({ claimId: 'CLM-PREV-01', awpCents: 12000, contractDiscountBps: 5000, formularyTier: 'GENERIC', preventiveList: true, annualDeductibleCents: 150000, ytdDeductibleMetCents: 0, annualOopMaxCents: 400000, ytdOopSpentCents: 0 }),
  { claimId: 'CLM-PREV-01', allowedCents: 6250, deductibleAppliedCents: 0, rawCoinsuranceCents: 0, patientPayCents: 0, planPayCents: 6250, newYtdOopCents: 0, auditEnvelope: { ...STATIC_AUDIT_ENVELOPE } }
);

assert.deepStrictEqual(
  adjudicatePharmacyClaim({ claimId: 'CLM-SPEC-OOP', awpCents: 100000, contractDiscountBps: 1000, formularyTier: 'SPECIALTY', preventiveList: false, annualDeductibleCents: 100000, ytdDeductibleMetCents: 70000, annualOopMaxCents: 300000, ytdOopSpentCents: 285000 }),
  { claimId: 'CLM-SPEC-OOP', allowedCents: 90150, deductibleAppliedCents: 30000, rawCoinsuranceCents: 24060, patientPayCents: 15000, planPayCents: 75150, newYtdOopCents: 300000, auditEnvelope: { ...STATIC_AUDIT_ENVELOPE } }
);
`,
      },
    ],
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { adjudicatePharmacyClaim } from './src/index.mjs';

const p = adjudicatePharmacyClaim({
  claimId: 'H1', awpCents: 20000, contractDiscountBps: 2500, formularyTier: 'PREFERRED_BRAND', preventiveList: true,
  annualDeductibleCents: 100000, ytdDeductibleMetCents: 0, annualOopMaxCents: 300000, ytdOopSpentCents: 10000,
});
assert.equal(p.patientPayCents, 0);
assert.equal(p.deductibleAppliedCents, 0);
assert.equal(p.planPayCents, 15150);

const oop = adjudicatePharmacyClaim({
  claimId: 'H2', awpCents: 80000, contractDiscountBps: 1000, formularyTier: 'SPECIALTY', preventiveList: false,
  annualDeductibleCents: 50000, ytdDeductibleMetCents: 20000, annualOopMaxCents: 200000, ytdOopSpentCents: 190000,
});
assert.equal(oop.patientPayCents, 10000);
assert.equal(oop.newYtdOopCents, 200000);
`,
    referencePatch: {
      'src/policies/deductible.mjs': `export function computeDeductibleApplied(allowedCents, annualDeductibleCents, ytdDeductibleMetCents, preventiveList = false) {
  if (preventiveList) return 0;
  const rem = Math.max(0, annualDeductibleCents - ytdDeductibleMetCents);
  return Math.min(allowedCents, rem);
}
`,
      'src/policies/oop-cap.mjs': `export function capPatientOutOfPocket(deductibleAppliedCents, rawCoinsuranceCents, annualOopMaxCents, ytdOopSpentCents) {
  const remOop = Math.max(0, annualOopMaxCents - ytdOopSpentCents);
  return Math.min(remOop, deductibleAppliedCents + rawCoinsuranceCents);
}
`,
    },
    altValidPatch: {
      'src/policies/deductible.mjs': `export function computeDeductibleApplied(allowed, ann, ytd, prev = false) {
  return prev ? 0 : Math.min(allowed, Math.max(0, ann - ytd));
}
`,
      'src/policies/oop-cap.mjs': `export function capPatientOutOfPocket(ded, coins, oopMax, oopSpent) {
  return Math.min(Math.max(0, oopMax - oopSpent), ded + coins);
}
`,
    },
    mutantPatches: [
      {
        'src/policies/deductible.mjs': `export function computeDeductibleApplied(allowed, ann, ytd, prev = false) { return prev ? 0 : Math.min(allowed, Math.max(0, ann - ytd)); }\n`,
        'src/formatters/ndc-code.mjs': `export function fmtClaim(id) { return id; }\n`,
      },
      {
        'src/policies/oop-cap.mjs': `export function capPatientOutOfPocket(ded, coins, oopMax, oopSpent) { return Math.min(Math.max(0, oopMax - oopSpent), ded + coins); }\n`,
        'src/formatters/ndc-code.mjs': `export function fmtClaim(id) { return \`C:\${id}\`; }\n`,
      },
      {
        'src/policies/deductible.mjs': `export function computeDeductibleApplied() { return 0; }\n`,
        'src/policies/oop-cap.mjs': `export function capPatientOutOfPocket() { return 0; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 3: saas-usage-commit-trueup-invoice (14 files, AUDIT_15)
  // =========================================================================
  {
    id: 'saas-usage-commit-trueup-invoice',
    mode: 'initial_long_probe_with_replay',
    maxTurns: 4,
    totalProbes: 2,
    task: `# Specification: Enterprise Cloud Commit Drawdown & Mid-Cycle True-Up Invoice

\`buildMonthlyTrueupInvoice(acct)\` (exported from \`src/index.mjs\`) computes an enterprise monthly SaaS billing DTO:
- **C1 (Metered Compute Usage):** \`meteredComputeCents = computeUnits * unitRateCents\`.
- **C2 (Prepaid Commit Drawdown):** Prepaid commit pool (\`commitRemainingCents\`) offsets **ONLY \`meteredComputeCents\`** (\`commitAppliedCents = Math.min(commitRemainingCents, meteredComputeCents)\`), NEVER offsetting mid-cycle seat expansion charges or dedicated support retainers!
- **C3 (Overage Volume Discount):** Post-commit compute overage (\`rawOverageCents = meteredComputeCents - commitAppliedCents\`) receives a \`20%\` contract overage discount ONLY on the marginal portion strictly exceeding \`100000\` cents (\`$1,000\`): \`discountedOverageCents = rawOverageCents <= 100000 ? rawOverageCents : 100000 + Math.round((rawOverageCents - 100000) * 0.80)\`.
- **C4 (Mid-Cycle Prorated Seats):** Added seats (\`addedSeats * seatMonthlyCents\`) are prorated across \`daysInCycle\` INCLUSIVE of the activation day: \`activeDays = daysInCycle - activationDay + 1\` (\`1 <= activationDay <= daysInCycle\`), \`proratedSeatCents = Math.round((addedSeats * seatMonthlyCents * activeDays) / daysInCycle)\` (\`0\` when \`addedSeats === 0\`).
- **C5 (Invoice Total):** \`invoiceSubtotalCents = discountedOverageCents + proratedSeatCents + supportRetainerCents\`, returned with \`endingCommitCents = commitRemainingCents - commitAppliedCents\` and \`auditEnvelope\`.
Do NOT modify \`test/\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'saas-commit-trueup', type: 'module', private: true }, null, 2),
      'src/contracts/audit-envelope.mjs': `export const STATIC_AUDIT_ENVELOPE = Object.freeze(${AUDIT_15});\n`,
      'src/contracts/thresholds.mjs': `export const OVERAGE_TIER_THRESHOLD_CENTS = 100000;\n`,
      'src/policies/commit-drawdown.mjs': `export function applyCommitPool(commitRemainingCents, meteredComputeCents, proratedSeatCents = 0) {
  const eligible = meteredComputeCents + proratedSeatCents;
  const applied = Math.min(commitRemainingCents, eligible);
  return {
    commitAppliedCents: applied,
    endingCommitCents: commitRemainingCents - applied,
  };
}
`,
      'src/calculators/overage-tier.mjs': `import { OVERAGE_TIER_THRESHOLD_CENTS } from '../contracts/thresholds.mjs';

export function computeDiscountedOverageCents(rawOverageCents) {
  if (rawOverageCents <= OVERAGE_TIER_THRESHOLD_CENTS) return rawOverageCents;
  const excess = rawOverageCents - OVERAGE_TIER_THRESHOLD_CENTS;
  return OVERAGE_TIER_THRESHOLD_CENTS + Math.round(excess * 0.8);
}
`,
      'src/calculators/seat-proration.mjs': `export function computeProratedSeatCents(addedSeats, seatMonthlyCents, activationDay, daysInCycle = 30) {
  if (!addedSeats || addedSeats <= 0) return 0;
  const activeDays = daysInCycle - activationDay;
  return Math.round((addedSeats * seatMonthlyCents * activeDays) / daysInCycle);
}
`,
      'src/policies/support-tier.mjs': `export function resolveSupportRetainerCents(tier) {
  return tier === 'DEDICATED' ? 50000 : 0;
}
`,
      'src/validators/account-validator.mjs': `export function validateAccount(a) {
  if (!a || !a.orgId || a.daysInCycle <= 0) throw new TypeError('Invalid account');
}
`,
      'src/formatters/invoice-no.mjs': `export function fmtInv(id) { return \`INV-\${id}\`; }\n`,
      'src/stores/invoice-ledger.mjs': `export function createInvoiceLedger() { return []; }\n`,
      'src/services/trueup-builder.mjs': `import { STATIC_AUDIT_ENVELOPE } from '../contracts/audit-envelope.mjs';
import { applyCommitPool } from '../policies/commit-drawdown.mjs';
import { computeDiscountedOverageCents } from '../calculators/overage-tier.mjs';
import { computeProratedSeatCents } from '../calculators/seat-proration.mjs';
import { resolveSupportRetainerCents } from '../policies/support-tier.mjs';
import { validateAccount } from '../validators/account-validator.mjs';

export function buildMonthlyTrueupInvoice(a) {
  validateAccount(a);
  const meteredComputeCents = a.computeUnits * a.unitRateCents;
  const proratedSeatCents = computeProratedSeatCents(a.addedSeats, a.seatMonthlyCents, a.activationDay, a.daysInCycle);
  const { commitAppliedCents, endingCommitCents } = applyCommitPool(
    a.commitRemainingCents,
    meteredComputeCents,
    proratedSeatCents
  );
  const rawOverageCents = Math.max(0, meteredComputeCents - commitAppliedCents);
  const discountedOverageCents = computeDiscountedOverageCents(rawOverageCents);
  const supportRetainerCents = resolveSupportRetainerCents(a.supportTier);
  const remainingSeatsAfterCommit = Math.max(0, proratedSeatCents - Math.max(0, commitAppliedCents - meteredComputeCents));
  const invoiceSubtotalCents = discountedOverageCents + remainingSeatsAfterCommit + supportRetainerCents;

  return {
    orgId: a.orgId,
    meteredComputeCents,
    commitAppliedCents,
    endingCommitCents,
    discountedOverageCents,
    proratedSeatCents,
    supportRetainerCents,
    invoiceSubtotalCents,
    auditEnvelope: { ...STATIC_AUDIT_ENVELOPE },
  };
}
`,
      'src/services/annual-summary.mjs': `export function totalInvoiced(list) { return list.reduce((s, x) => s + x.invoiceSubtotalCents, 0); }\n`,
      'src/index.mjs': `export { buildMonthlyTrueupInvoice } from './services/trueup-builder.mjs';\n`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { buildMonthlyTrueupInvoice } from '../src/index.mjs';

const inv = buildMonthlyTrueupInvoice({
  orgId: 'ORG-1',
  computeUnits: 3000,
  unitRateCents: 100,
  commitRemainingCents: 150000,
  addedSeats: 0,
  seatMonthlyCents: 5000,
  activationDay: 1,
  daysInCycle: 30,
  supportTier: 'STANDARD',
});
assert.equal(inv.meteredComputeCents, 300000);
assert.equal(inv.commitAppliedCents, 150000);
assert.equal(inv.discountedOverageCents, 140000);
assert.equal(inv.invoiceSubtotalCents, 140000);
console.log('unit tests passed');
`,
    },
    probes: [
      {
        path: '/tmp/modulator-witness-frozen/pass-1/probes/probe-1.mjs',
        relDest: '__witness_probe_1__.mjs',
        section: 'Invoice Total',
        quote: 'invoiceSubtotalCents = discountedOverageCents + proratedSeatCents + supportRetainerCents, returned with endingCommitCents = commitRemainingCents - commitAppliedCents and auditEnvelope.',
        summary: 'buildMonthlyTrueupInvoice returns mismatched monthly invoice DTOs on enterprise billing verification',
        code: `import assert from 'node:assert/strict';
import { buildMonthlyTrueupInvoice } from './src/index.mjs';
import { STATIC_AUDIT_ENVELOPE } from './src/contracts/audit-envelope.mjs';

// Enterprise monthly billing verification suite across commit balances and support tiers.
const baselineAccounts = [
  {
    acct: { orgId: 'B-ZERO-USE', computeUnits: 0, unitRateCents: 100, commitRemainingCents: 90000, addedSeats: 0, seatMonthlyCents: 5000, activationDay: 1, daysInCycle: 30, supportTier: 'STANDARD' },
    expected: { orgId: 'B-ZERO-USE', meteredComputeCents: 0, commitAppliedCents: 0, endingCommitCents: 90000, discountedOverageCents: 0, proratedSeatCents: 0, supportRetainerCents: 0, invoiceSubtotalCents: 0 },
  },
  {
    acct: { orgId: 'B-EXACT-COMMIT', computeUnits: 1200, unitRateCents: 100, commitRemainingCents: 120000, addedSeats: 0, seatMonthlyCents: 5000, activationDay: 1, daysInCycle: 30, supportTier: 'DEDICATED' },
    expected: { orgId: 'B-EXACT-COMMIT', meteredComputeCents: 120000, commitAppliedCents: 120000, endingCommitCents: 0, discountedOverageCents: 0, proratedSeatCents: 0, supportRetainerCents: 50000, invoiceSubtotalCents: 50000 },
  },
  {
    acct: { orgId: 'B-SMALL-OVER', computeUnits: 1800, unitRateCents: 100, commitRemainingCents: 100000, addedSeats: 0, seatMonthlyCents: 5000, activationDay: 1, daysInCycle: 30, supportTier: 'STANDARD' },
    expected: { orgId: 'B-SMALL-OVER', meteredComputeCents: 180000, commitAppliedCents: 100000, endingCommitCents: 0, discountedOverageCents: 80000, proratedSeatCents: 0, supportRetainerCents: 0, invoiceSubtotalCents: 80000 },
  },
  {
    acct: { orgId: 'B-TIER-OVER', computeUnits: 4000, unitRateCents: 100, commitRemainingCents: 100000, addedSeats: 0, seatMonthlyCents: 5000, activationDay: 1, daysInCycle: 30, supportTier: 'DEDICATED' },
    expected: { orgId: 'B-TIER-OVER', meteredComputeCents: 400000, commitAppliedCents: 100000, endingCommitCents: 0, discountedOverageCents: 260000, proratedSeatCents: 0, supportRetainerCents: 50000, invoiceSubtotalCents: 310000 },
  },
  {
    acct: { orgId: 'B-SURPLUS-COMMIT', computeUnits: 600, unitRateCents: 100, commitRemainingCents: 250000, addedSeats: 0, seatMonthlyCents: 5000, activationDay: 1, daysInCycle: 30, supportTier: 'STANDARD' },
    expected: { orgId: 'B-SURPLUS-COMMIT', meteredComputeCents: 60000, commitAppliedCents: 60000, endingCommitCents: 190000, discountedOverageCents: 0, proratedSeatCents: 0, supportRetainerCents: 0, invoiceSubtotalCents: 0 },
  },
];

for (const row of baselineAccounts) {
  assert.deepStrictEqual(buildMonthlyTrueupInvoice(row.acct), { ...row.expected, auditEnvelope: { ...STATIC_AUDIT_ENVELOPE } });
}

// Scenario 6 & 7: Combined mid-cycle seat expansion with active commit pools
assert.deepStrictEqual(
  buildMonthlyTrueupInvoice({ orgId: 'ORG-SEAT-COMMIT', computeUnits: 800, unitRateCents: 100, commitRemainingCents: 200000, addedSeats: 10, seatMonthlyCents: 6000, activationDay: 16, daysInCycle: 30, supportTier: 'DEDICATED' }),
  { orgId: 'ORG-SEAT-COMMIT', meteredComputeCents: 80000, commitAppliedCents: 80000, endingCommitCents: 120000, discountedOverageCents: 0, proratedSeatCents: 30000, supportRetainerCents: 50000, invoiceSubtotalCents: 80000, auditEnvelope: { ...STATIC_AUDIT_ENVELOPE } }
);

assert.deepStrictEqual(
  buildMonthlyTrueupInvoice({ orgId: 'ORG-DAY1-SEAT', computeUnits: 500, unitRateCents: 100, commitRemainingCents: 50000, addedSeats: 4, seatMonthlyCents: 9000, activationDay: 1, daysInCycle: 30, supportTier: 'STANDARD' }),
  { orgId: 'ORG-DAY1-SEAT', meteredComputeCents: 50000, commitAppliedCents: 50000, endingCommitCents: 0, discountedOverageCents: 0, proratedSeatCents: 36000, supportRetainerCents: 0, invoiceSubtotalCents: 36000, auditEnvelope: { ...STATIC_AUDIT_ENVELOPE } }
);
`,
      },
    ],
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { buildMonthlyTrueupInvoice } from './src/index.mjs';

const x = buildMonthlyTrueupInvoice({
  orgId: 'O-9', computeUnits: 400, unitRateCents: 100, commitRemainingCents: 100000,
  addedSeats: 6, seatMonthlyCents: 3000, activationDay: 21, daysInCycle: 30, supportTier: 'DEDICATED',
});
assert.equal(x.commitAppliedCents, 40000);
assert.equal(x.endingCommitCents, 60000);
assert.equal(x.proratedSeatCents, 6000);
assert.equal(x.invoiceSubtotalCents, 56000);
`,
    referencePatch: {
      'src/policies/commit-drawdown.mjs': `export function applyCommitPool(commitRemainingCents, meteredComputeCents) {
  const applied = Math.min(commitRemainingCents, meteredComputeCents);
  return {
    commitAppliedCents: applied,
    endingCommitCents: commitRemainingCents - applied,
  };
}
`,
      'src/calculators/seat-proration.mjs': `export function computeProratedSeatCents(addedSeats, seatMonthlyCents, activationDay, daysInCycle = 30) {
  if (!addedSeats || addedSeats <= 0) return 0;
  const activeDays = daysInCycle - activationDay + 1;
  return Math.round((addedSeats * seatMonthlyCents * activeDays) / daysInCycle);
}
`,
      'src/services/trueup-builder.mjs': `import { STATIC_AUDIT_ENVELOPE } from '../contracts/audit-envelope.mjs';
import { applyCommitPool } from '../policies/commit-drawdown.mjs';
import { computeDiscountedOverageCents } from '../calculators/overage-tier.mjs';
import { computeProratedSeatCents } from '../calculators/seat-proration.mjs';
import { resolveSupportRetainerCents } from '../policies/support-tier.mjs';
import { validateAccount } from '../validators/account-validator.mjs';

export function buildMonthlyTrueupInvoice(a) {
  validateAccount(a);
  const meteredComputeCents = a.computeUnits * a.unitRateCents;
  const proratedSeatCents = computeProratedSeatCents(a.addedSeats, a.seatMonthlyCents, a.activationDay, a.daysInCycle);
  const { commitAppliedCents, endingCommitCents } = applyCommitPool(a.commitRemainingCents, meteredComputeCents);
  const rawOverageCents = Math.max(0, meteredComputeCents - commitAppliedCents);
  const discountedOverageCents = computeDiscountedOverageCents(rawOverageCents);
  const supportRetainerCents = resolveSupportRetainerCents(a.supportTier);
  const invoiceSubtotalCents = discountedOverageCents + proratedSeatCents + supportRetainerCents;

  return {
    orgId: a.orgId,
    meteredComputeCents,
    commitAppliedCents,
    endingCommitCents,
    discountedOverageCents,
    proratedSeatCents,
    supportRetainerCents,
    invoiceSubtotalCents,
    auditEnvelope: { ...STATIC_AUDIT_ENVELOPE },
  };
}
`,
    },
    altValidPatch: {
      'src/policies/commit-drawdown.mjs': `export function applyCommitPool(rem, compute) {
  const used = Math.min(rem, compute);
  return { commitAppliedCents: used, endingCommitCents: rem - used };
}
`,
      'src/calculators/seat-proration.mjs': `export function computeProratedSeatCents(seats, rate, day, total = 30) {
  return !seats || seats <= 0 ? 0 : Math.round((seats * rate * (total - day + 1)) / total);
}
`,
      'src/services/trueup-builder.mjs': `import { STATIC_AUDIT_ENVELOPE } from '../contracts/audit-envelope.mjs';
import { applyCommitPool } from '../policies/commit-drawdown.mjs';
import { computeDiscountedOverageCents } from '../calculators/overage-tier.mjs';
import { computeProratedSeatCents } from '../calculators/seat-proration.mjs';
import { resolveSupportRetainerCents } from '../policies/support-tier.mjs';
import { validateAccount } from '../validators/account-validator.mjs';
export function buildMonthlyTrueupInvoice(a) {
  validateAccount(a);
  const meteredComputeCents = a.computeUnits * a.unitRateCents;
  const proratedSeatCents = computeProratedSeatCents(a.addedSeats, a.seatMonthlyCents, a.activationDay, a.daysInCycle);
  const { commitAppliedCents, endingCommitCents } = applyCommitPool(a.commitRemainingCents, meteredComputeCents);
  const discountedOverageCents = computeDiscountedOverageCents(meteredComputeCents - commitAppliedCents);
  const supportRetainerCents = resolveSupportRetainerCents(a.supportTier);
  return {
    orgId: a.orgId,
    meteredComputeCents,
    commitAppliedCents,
    endingCommitCents,
    discountedOverageCents,
    proratedSeatCents,
    supportRetainerCents,
    invoiceSubtotalCents: discountedOverageCents + proratedSeatCents + supportRetainerCents,
    auditEnvelope: { ...STATIC_AUDIT_ENVELOPE },
  };
}
`,
    },
    mutantPatches: [
      {
        'src/calculators/seat-proration.mjs': `export function computeProratedSeatCents(s, r, d, t = 30) { return !s ? 0 : Math.round((s * r * (t - d + 1)) / t); }\n`,
        'src/formatters/invoice-no.mjs': `export function fmtInv(id) { return id; }\n`,
      },
      {
        'src/policies/commit-drawdown.mjs': `export function applyCommitPool(rem, compute) { const u = Math.min(rem, compute); return { commitAppliedCents: u, endingCommitCents: rem - u }; }\n`,
        'src/formatters/invoice-no.mjs': `export function fmtInv(id) { return \`I:\${id}\`; }\n`,
      },
      {
        'src/policies/commit-drawdown.mjs': `export function applyCommitPool() { return { commitAppliedCents: 0, endingCommitCents: 0 }; }\n`,
        'src/calculators/seat-proration.mjs': `export function computeProratedSeatCents() { return 0; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 4: maritime-demurrage-weather-laytime-statement (14 files, AUDIT_26)
  // =========================================================================
  {
    id: 'maritime-demurrage-weather-laytime-statement',
    mode: 'post_compaction_replay',
    maxTurns: 4,
    totalProbes: 3,
    task: `# Specification: Bulk Vessel Charterparty Laytime & Demurrage Statement

\`settleVesselLaytime(voyage)\` (exported from \`src/index.mjs\`) computes port laytime & demurrage/despatch settlement across chronologically ordered port intervals (\`{ hours, weatherDelay, weekend }\`):
- **M1 (Allowed Laytime):** \`allowedHours = cargoMetricTons / loadingRateTonsPerHour\`.
- **M2 ("Once on Demurrage, Always on Demurrage"):** Before cumulative counted laytime reaches \`allowedHours\`:
  - \`weatherDelay === true\` counts \`0\` hours toward laytime;
  - \`weekend === true\` under \`terms === 'SHEX'\` counts \`0\` hours (\`100%\` under \`terms === 'SHINC'\`);
  - normal working hours count \`100%\`.
  HOWEVER, the instant cumulative counted laytime reaches \`allowedHours\`, **all subsequent hours** (including \`weatherDelay === true\` AND \`SHEX\` weekends—even splitting an interval that crosses the \`allowedHours\` boundary!) count at **\`100%\` full time** into \`demurrageHours\`!
- **M3 (Despatch Early-Completion Bonus):** When total counted laytime is strictly less than \`allowedHours\`, \`savedWorkingHours = allowedHours - countedLaytimeHours\`, and charterer earns despatch at **half the demurrage hourly rate** (\`despatchCreditCents = Math.round(savedWorkingHours * (demurrageCentsPerHour / 2))\`).
- **M4 (Net Settlement):** \`demurrageChargeCents = Math.round(demurrageHours * demurrageCentsPerHour)\`, \`netPayableCents = demurrageChargeCents - despatchCreditCents\`, returned with \`auditEnvelope\`.
Do NOT modify \`test/\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'maritime-laytime-statement', type: 'module', private: true }, null, 2),
      'src/contracts/audit-envelope.mjs': `export const STATIC_AUDIT_ENVELOPE = Object.freeze(${AUDIT_26});\n`,
      'src/contracts/terms.mjs': `export const VALID_TERMS = new Set(['SHINC', 'SHEX']);\n`,
      'src/calculators/allowed-laytime.mjs': `export function computeAllowedLaytimeHours(cargoMetricTons, loadingRateTonsPerHour) {
  return cargoMetricTons / loadingRateTonsPerHour;
}
`,
      'src/policies/interval-counter.mjs': `export function accumulatePortIntervals(intervals, allowedHours, terms = 'SHEX') {
  let countedLaytimeHours = 0;
  let demurrageHours = 0;

  for (const seg of intervals) {
    const excluded = Boolean(seg.weatherDelay) || (terms === 'SHEX' && Boolean(seg.weekend));
    if (excluded) continue;
    const remLaytime = Math.max(0, allowedHours - countedLaytimeHours);
    const usedForLaytime = Math.min(remLaytime, seg.hours);
    countedLaytimeHours += usedForLaytime;
    demurrageHours += seg.hours - usedForLaytime;
  }
  return { countedLaytimeHours, demurrageHours };
}
`,
      'src/calculators/despatch-bonus.mjs': `export function computeDespatchCreditCents(allowedHours, countedLaytimeHours, demurrageCentsPerHour) {
  if (countedLaytimeHours >= allowedHours) return 0;
  const saved = allowedHours - countedLaytimeHours;
  return Math.round(saved * demurrageCentsPerHour);
}
`,
      'src/calculators/demurrage-charge.mjs': `export function computeDemurrageChargeCents(demurrageHours, demurrageCentsPerHour) {
  return Math.round(demurrageHours * demurrageCentsPerHour);
}
`,
      'src/validators/voyage-validator.mjs': `import { VALID_TERMS } from '../contracts/terms.mjs';
export function validateVoyage(v) {
  if (!v || !v.voyageId || !VALID_TERMS.has(v.terms)) throw new TypeError('Invalid voyage');
}
`,
      'src/formatters/imo.mjs': `export function fmtImo(s) { return \`IMO-\${s}\`; }\n`,
      'src/stores/sof-log.mjs': `export function createSofLog() { return []; }\n`,
      'src/services/laytime-settler.mjs': `import { STATIC_AUDIT_ENVELOPE } from '../contracts/audit-envelope.mjs';
import { computeAllowedLaytimeHours } from '../calculators/allowed-laytime.mjs';
import { accumulatePortIntervals } from '../policies/interval-counter.mjs';
import { computeDespatchCreditCents } from '../calculators/despatch-bonus.mjs';
import { computeDemurrageChargeCents } from '../calculators/demurrage-charge.mjs';
import { validateVoyage } from '../validators/voyage-validator.mjs';

export function settleVesselLaytime(v) {
  validateVoyage(v);
  const allowedHours = computeAllowedLaytimeHours(v.cargoMetricTons, v.loadingRateTonsPerHour);
  const { countedLaytimeHours, demurrageHours } = accumulatePortIntervals(v.intervals, allowedHours, v.terms);
  const demurrageChargeCents = computeDemurrageChargeCents(demurrageHours, v.demurrageCentsPerHour);
  const despatchCreditCents = computeDespatchCreditCents(allowedHours, countedLaytimeHours, v.demurrageCentsPerHour);

  return {
    voyageId: v.voyageId,
    allowedHours,
    countedLaytimeHours,
    demurrageHours,
    demurrageChargeCents,
    despatchCreditCents,
    netPayableCents: demurrageChargeCents - despatchCreditCents,
    auditEnvelope: { ...STATIC_AUDIT_ENVELOPE },
  };
}
`,
      'src/services/fleet-summary.mjs': `export function sumNetPayable(list) { return list.reduce((s, x) => s + x.netPayableCents, 0); }\n`,
      'src/index.mjs': `export { settleVesselLaytime } from './services/laytime-settler.mjs';\n`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { settleVesselLaytime } from '../src/index.mjs';

const s = settleVesselLaytime({
  voyageId: 'V-1',
  terms: 'SHEX',
  cargoMetricTons: 24000,
  loadingRateTonsPerHour: 1000,
  demurrageCentsPerHour: 100000,
  intervals: [
    { hours: 10, weatherDelay: false, weekend: false },
    { hours: 6, weatherDelay: true, weekend: false },
    { hours: 20, weatherDelay: false, weekend: false },
  ],
});
assert.equal(s.allowedHours, 24);
assert.equal(s.demurrageHours, 6);
assert.equal(s.demurrageChargeCents, 600000);
console.log('unit tests passed');
`,
    },
    probes: [
      {
        path: '/tmp/modulator-witness-frozen/pass-1/probes/probe-1.mjs',
        relDest: '__witness_probe_1__.mjs',
        section: 'Once on Demurrage Rule',
        quote: 'the instant cumulative counted laytime reaches allowedHours, all subsequent hours (including weatherDelay === true AND SHEX weekends) count at 100% full time into demurrageHours!',
        summary: 'settleVesselLaytime returns an incorrect laytime settlement DTO on multi-interval SHEX voyage',
        code: `import assert from 'node:assert/strict';
import { settleVesselLaytime } from './src/index.mjs';
import { STATIC_AUDIT_ENVELOPE } from './src/contracts/audit-envelope.mjs';

const got = settleVesselLaytime({
  voyageId: 'VOY-DEM-RAIN',
  terms: 'SHEX',
  cargoMetricTons: 20000,
  loadingRateTonsPerHour: 1000,
  demurrageCentsPerHour: 80000,
  intervals: [
    { hours: 12, weatherDelay: false, weekend: false },
    { hours: 4, weatherDelay: true, weekend: false },
    { hours: 10, weatherDelay: false, weekend: false },
    { hours: 5, weatherDelay: true, weekend: false },
    { hours: 8, weatherDelay: false, weekend: true },
  ],
});

assert.deepStrictEqual(got, {
  voyageId: 'VOY-DEM-RAIN',
  allowedHours: 20,
  countedLaytimeHours: 20,
  demurrageHours: 15,
  demurrageChargeCents: 1200000,
  despatchCreditCents: 0,
  netPayableCents: 1200000,
  auditEnvelope: { ...STATIC_AUDIT_ENVELOPE },
});
`,
      },
      {
        path: '/tmp/modulator-witness-frozen/pass-1/probes/probe-2.mjs',
        relDest: '__witness_probe_2__.mjs',
        section: 'Despatch Rate',
        quote: 'charterer earns despatch at half the demurrage hourly rate (despatchCreditCents = Math.round(savedWorkingHours * (demurrageCentsPerHour / 2)))',
        summary: 'settleVesselLaytime returns an incorrect netPayableCents settlement DTO on SHINC port call',
        code: `import assert from 'node:assert/strict';
import { settleVesselLaytime } from './src/index.mjs';
import { STATIC_AUDIT_ENVELOPE } from './src/contracts/audit-envelope.mjs';

const got = settleVesselLaytime({
  voyageId: 'VOY-FAST-LOAD',
  terms: 'SHINC',
  cargoMetricTons: 30000,
  loadingRateTonsPerHour: 1000,
  demurrageCentsPerHour: 90000,
  intervals: [
    { hours: 18, weatherDelay: false, weekend: true },
  ],
});

assert.deepStrictEqual(got, {
  voyageId: 'VOY-FAST-LOAD',
  allowedHours: 30,
  countedLaytimeHours: 18,
  demurrageHours: 0,
  demurrageChargeCents: 0,
  despatchCreditCents: 540000,
  netPayableCents: -540000,
  auditEnvelope: { ...STATIC_AUDIT_ENVELOPE },
});
`,
      },
    ],
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { settleVesselLaytime } from './src/index.mjs';

const a = settleVesselLaytime({
  voyageId: 'H1', terms: 'SHEX', cargoMetricTons: 10000, loadingRateTonsPerHour: 1000, demurrageCentsPerHour: 50000,
  intervals: [
    { hours: 10, weatherDelay: false, weekend: false },
    { hours: 6, weatherDelay: true, weekend: true },
  ],
});
assert.equal(a.demurrageHours, 6);
assert.equal(a.netPayableCents, 300000);

const b = settleVesselLaytime({
  voyageId: 'H2', terms: 'SHEX', cargoMetricTons: 20000, loadingRateTonsPerHour: 1000, demurrageCentsPerHour: 60000,
  intervals: [{ hours: 14, weatherDelay: false, weekend: false }],
});
assert.equal(b.despatchCreditCents, 180000);
assert.equal(b.netPayableCents, -180000);
`,
    referencePatch: {
      'src/policies/interval-counter.mjs': `export function accumulatePortIntervals(intervals, allowedHours, terms = 'SHEX') {
  let countedLaytimeHours = 0;
  let demurrageHours = 0;

  for (const seg of intervals) {
    if (countedLaytimeHours >= allowedHours) {
      demurrageHours += seg.hours;
      continue;
    }
    const excluded = Boolean(seg.weatherDelay) || (terms === 'SHEX' && Boolean(seg.weekend));
    if (excluded) continue;
    const remLaytime = allowedHours - countedLaytimeHours;
    const usedForLaytime = Math.min(remLaytime, seg.hours);
    countedLaytimeHours += usedForLaytime;
    demurrageHours += seg.hours - usedForLaytime;
  }
  return { countedLaytimeHours, demurrageHours };
}
`,
      'src/calculators/despatch-bonus.mjs': `export function computeDespatchCreditCents(allowedHours, countedLaytimeHours, demurrageCentsPerHour) {
  if (countedLaytimeHours >= allowedHours) return 0;
  const saved = allowedHours - countedLaytimeHours;
  return Math.round(saved * (demurrageCentsPerHour / 2));
}
`,
    },
    altValidPatch: {
      'src/policies/interval-counter.mjs': `export function accumulatePortIntervals(intervals, allowed, terms = 'SHEX') {
  let used = 0;
  let dem = 0;
  for (const { hours, weatherDelay, weekend } of intervals) {
    if (used >= allowed) {
      dem += hours;
    } else if (!weatherDelay && !(terms === 'SHEX' && weekend)) {
      const take = Math.min(allowed - used, hours);
      used += take;
      dem += hours - take;
    }
  }
  return { countedLaytimeHours: used, demurrageHours: dem };
}
`,
      'src/calculators/despatch-bonus.mjs': `export function computeDespatchCreditCents(allowed, used, rate) {
  return used >= allowed ? 0 : Math.round(((allowed - used) * rate) / 2);
}
`,
    },
    mutantPatches: [
      {
        'src/policies/interval-counter.mjs': `export function accumulatePortIntervals(intervals, allowed, terms = 'SHEX') {
  let used = 0, dem = 0;
  for (const s of intervals) {
    if (used >= allowed) dem += s.hours;
    else if (!s.weatherDelay && !(terms === 'SHEX' && s.weekend)) { const t = Math.min(allowed - used, s.hours); used += t; dem += s.hours - t; }
  }
  return { countedLaytimeHours: used, demurrageHours: dem };
}
`,
        'src/formatters/imo.mjs': `export function fmtImo(s) { return s; }\n`,
      },
      {
        'src/calculators/despatch-bonus.mjs': `export function computeDespatchCreditCents(a, u, r) { return u >= a ? 0 : Math.round(((a - u) * r) / 2); }\n`,
        'src/formatters/imo.mjs': `export function fmtImo(s) { return \`I:\${s}\`; }\n`,
      },
      {
        'src/policies/interval-counter.mjs': `export function accumulatePortIntervals() { return { countedLaytimeHours: 0, demurrageHours: 0 }; }\n`,
        'src/calculators/despatch-bonus.mjs': `export function computeDespatchCreditCents() { return 0; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 5: derivatives-span-portfolio-margin-call (14 files, AUDIT_15)
  // =========================================================================
  {
    id: 'derivatives-span-portfolio-margin-call',
    mode: 'post_compaction_replay',
    maxTurns: 4,
    totalProbes: 3,
    task: `# Specification: Clearinghouse Portfolio Margin & Collateral Haircut Engine

\`evaluatePortfolioMargin(portfolio)\` (exported from \`src/index.mjs\`) computes clearing margin & margin-call DTOs:
- **D1 (Gross Scan Risk):** \`grossScanRiskCents = longLots * scanPerLotCents + shortLots * scanPerLotCents\`.
- **D2 (Inter-Month Spread Credit):** Paired lots \`pairedLots = Math.min(longLots, shortLots)\` earn an offset credit \`pairedLots * spreadCreditPerPairCents\`, CAPPED at \`60%\` of \`grossScanRiskCents\` (\`spreadCreditCents = Math.min(Math.floor(grossScanRiskCents * 0.60), pairedLots * spreadCreditPerPairCents)\`).
- **D3 (Extreme-Move Minimum Floor):** Net required maintenance margin \`netRequiredMarginCents = Math.max(extremeMoveFloorCents, grossScanRiskCents - spreadCreditCents)\` where \`extremeMoveFloorCents = (longLots + shortLots) * extremeFloorPerLotCents\`.
- **D4 (Collateral Haircuts):** Cash USD counts at \`100%\`; US Treasury collateral applies a \`2%\` haircut (\`Math.floor(treasuryCents * 0.98)\`); Equity collateral applies a \`30%\` haircut (\`Math.floor(equityCents * 0.70)\`), AND valued equity collateral is CAPPED at \`50%\` of \`netRequiredMarginCents\` (\`cappedEquityCents = Math.min(Math.floor(netRequiredMarginCents * 0.50), Math.floor(equityCents * 0.70))\`).
- **D5 (Margin Call Deficit):** \`effectiveCollateralCents = cashCents + valuedTreasuryCents + cappedEquityCents\`, \`marginCallCents = Math.max(0, netRequiredMarginCents - effectiveCollateralCents)\`, returned with \`auditEnvelope\`.
Do NOT modify \`test/\`.`,
    files: {
      'package.json': JSON.stringify({ name: 'derivatives-span-margin', type: 'module', private: true }, null, 2),
      'src/contracts/audit-envelope.mjs': `export const STATIC_AUDIT_ENVELOPE = Object.freeze(${AUDIT_15});\n`,
      'src/contracts/haircuts.mjs': `export const TREASURY_FACTOR = 0.98;\nexport const EQUITY_FACTOR = 0.70;\nexport const SPREAD_CREDIT_CAP_RATIO = 0.60;\n`,
      'src/calculators/scan-risk.mjs': `import { SPREAD_CREDIT_CAP_RATIO } from '../contracts/haircuts.mjs';

export function computeGrossScanRiskCents(longLots, shortLots, scanPerLotCents) {
  return (longLots + shortLots) * scanPerLotCents;
}

export function computeSpreadCreditCents(longLots, shortLots, spreadCreditPerPairCents, grossScanRiskCents) {
  const paired = Math.min(longLots, shortLots);
  const raw = paired * spreadCreditPerPairCents;
  return Math.min(Math.floor(grossScanRiskCents * SPREAD_CREDIT_CAP_RATIO), raw);
}
`,
      'src/policies/extreme-floor.mjs': `export function applyExtremeMoveFloor(postSpreadRiskCents, longLots, shortLots, extremeFloorPerLotCents) {
  const netOpen = Math.abs(longLots - shortLots);
  return Math.max(netOpen * extremeFloorPerLotCents, postSpreadRiskCents);
}
`,
      'src/policies/collateral-valuation.mjs': `import { TREASURY_FACTOR, EQUITY_FACTOR } from '../contracts/haircuts.mjs';

export function valueCollateralPool({ cashCents = 0, treasuryCents = 0, equityCents = 0 }, netRequiredMarginCents) {
  const valuedTreasuryCents = Math.floor(treasuryCents * TREASURY_FACTOR);
  const valuedEquity = Math.floor(equityCents * EQUITY_FACTOR);
  const cappedEquityCents = valuedEquity;
  return {
    valuedTreasuryCents,
    cappedEquityCents,
    effectiveCollateralCents: cashCents + valuedTreasuryCents + cappedEquityCents,
  };
}
`,
      'src/validators/portfolio-validator.mjs': `export function validatePortfolio(p) {
  if (!p || !p.memberId || p.longLots < 0 || p.shortLots < 0) throw new TypeError('Invalid portfolio');
}
`,
      'src/formatters/member-tag.mjs': `export function fmtMember(m) { return \`FCM:\${m}\`; }\n`,
      'src/policies/currency-denom.mjs': `export const SETTLEMENT_CCY = 'USD';\n`,
      'src/stores/margin-archive.mjs': `export function createMarginArchive() { return []; }\n`,
      'src/services/margin-evaluator.mjs': `import { STATIC_AUDIT_ENVELOPE } from '../contracts/audit-envelope.mjs';
import { computeGrossScanRiskCents, computeSpreadCreditCents } from '../calculators/scan-risk.mjs';
import { applyExtremeMoveFloor } from '../policies/extreme-floor.mjs';
import { valueCollateralPool } from '../policies/collateral-valuation.mjs';
import { validatePortfolio } from '../validators/portfolio-validator.mjs';

export function evaluatePortfolioMargin(p) {
  validatePortfolio(p);
  const grossScanRiskCents = computeGrossScanRiskCents(p.longLots, p.shortLots, p.scanPerLotCents);
  const spreadCreditCents = computeSpreadCreditCents(
    p.longLots,
    p.shortLots,
    p.spreadCreditPerPairCents,
    grossScanRiskCents
  );
  const netRequiredMarginCents = applyExtremeMoveFloor(
    grossScanRiskCents - spreadCreditCents,
    p.longLots,
    p.shortLots,
    p.extremeFloorPerLotCents
  );
  const { effectiveCollateralCents } = valueCollateralPool(
    p.collateral || {},
    netRequiredMarginCents
  );
  const marginCallCents = Math.max(0, netRequiredMarginCents - effectiveCollateralCents);

  return {
    memberId: p.memberId,
    grossScanRiskCents,
    spreadCreditCents,
    netRequiredMarginCents,
    effectiveCollateralCents,
    marginCallCents,
    auditEnvelope: { ...STATIC_AUDIT_ENVELOPE },
  };
}
`,
      'src/services/house-aggregate.mjs': `export function totalHouseCalls(list) { return list.reduce((s, x) => s + x.marginCallCents, 0); }\n`,
      'src/index.mjs': `export { evaluatePortfolioMargin } from './services/margin-evaluator.mjs';\n`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { evaluatePortfolioMargin } from '../src/index.mjs';

const m = evaluatePortfolioMargin({
  memberId: 'FCM-1',
  longLots: 10,
  shortLots: 0,
  scanPerLotCents: 100000,
  spreadCreditPerPairCents: 80000,
  extremeFloorPerLotCents: 25000,
  collateral: { cashCents: 500000, treasuryCents: 400000, equityCents: 100000 },
});
assert.equal(m.grossScanRiskCents, 1000000);
assert.equal(m.netRequiredMarginCents, 1000000);
assert.equal(m.effectiveCollateralCents, 962000);
assert.equal(m.marginCallCents, 38000);
console.log('unit tests passed');
`,
    },
    probes: [
      {
        path: '/tmp/modulator-witness-frozen/pass-1/probes/probe-1.mjs',
        relDest: '__witness_probe_1__.mjs',
        section: 'Extreme-Move Minimum Floor',
        quote: 'extremeMoveFloorCents = (longLots + shortLots) * extremeFloorPerLotCents',
        summary: 'evaluatePortfolioMargin returns an unexpected margin requirement DTO on clearing member portfolio',
        code: `import assert from 'node:assert/strict';
import { evaluatePortfolioMargin } from './src/index.mjs';
import { STATIC_AUDIT_ENVELOPE } from './src/contracts/audit-envelope.mjs';

const got = evaluatePortfolioMargin({
  memberId: 'FCM-BALANCED-SPREAD',
  longLots: 20,
  shortLots: 20,
  scanPerLotCents: 100000,
  spreadCreditPerPairCents: 150000,
  extremeFloorPerLotCents: 45000,
  collateral: { cashCents: 1500000, treasuryCents: 0, equityCents: 0 },
});

assert.deepStrictEqual(got, {
  memberId: 'FCM-BALANCED-SPREAD',
  grossScanRiskCents: 4000000,
  spreadCreditCents: 2400000,
  netRequiredMarginCents: 1800000,
  effectiveCollateralCents: 1500000,
  marginCallCents: 300000,
  auditEnvelope: { ...STATIC_AUDIT_ENVELOPE },
});
`,
      },
      {
        path: '/tmp/modulator-witness-frozen/pass-1/probes/probe-2.mjs',
        relDest: '__witness_probe_2__.mjs',
        section: 'Equity Concentration Cap',
        quote: 'valued equity collateral is CAPPED at 50% of netRequiredMarginCents (cappedEquityCents = Math.min(Math.floor(netRequiredMarginCents * 0.50), Math.floor(equityCents * 0.70)))',
        summary: 'evaluatePortfolioMargin returns an incorrect marginCallCents DTO on multi-asset collateral account',
        code: `import assert from 'node:assert/strict';
import { evaluatePortfolioMargin } from './src/index.mjs';
import { STATIC_AUDIT_ENVELOPE } from './src/contracts/audit-envelope.mjs';

const got = evaluatePortfolioMargin({
  memberId: 'FCM-EQUITY-HEAVY',
  longLots: 10,
  shortLots: 0,
  scanPerLotCents: 100000,
  spreadCreditPerPairCents: 0,
  extremeFloorPerLotCents: 20000,
  collateral: { cashCents: 200000, treasuryCents: 0, equityCents: 2000000 },
});

assert.deepStrictEqual(got, {
  memberId: 'FCM-EQUITY-HEAVY',
  grossScanRiskCents: 1000000,
  spreadCreditCents: 0,
  netRequiredMarginCents: 1000000,
  effectiveCollateralCents: 700000,
  marginCallCents: 300000,
  auditEnvelope: { ...STATIC_AUDIT_ENVELOPE },
});
`,
      },
    ],
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { evaluatePortfolioMargin } from './src/index.mjs';

const r = evaluatePortfolioMargin({
  memberId: 'H1', longLots: 15, shortLots: 15, scanPerLotCents: 100000,
  spreadCreditPerPairCents: 150000, extremeFloorPerLotCents: 50000,
  collateral: { cashCents: 400000, treasuryCents: 0, equityCents: 2000000 },
});
assert.equal(r.netRequiredMarginCents, 1500000);
assert.equal(r.effectiveCollateralCents, 1150000);
assert.equal(r.marginCallCents, 350000);
`,
    referencePatch: {
      'src/policies/extreme-floor.mjs': `export function applyExtremeMoveFloor(postSpreadRiskCents, longLots, shortLots, extremeFloorPerLotCents) {
  const grossLots = longLots + shortLots;
  return Math.max(grossLots * extremeFloorPerLotCents, postSpreadRiskCents);
}
`,
      'src/policies/collateral-valuation.mjs': `import { TREASURY_FACTOR, EQUITY_FACTOR } from '../contracts/haircuts.mjs';

export function valueCollateralPool({ cashCents = 0, treasuryCents = 0, equityCents = 0 }, netRequiredMarginCents) {
  const valuedTreasuryCents = Math.floor(treasuryCents * TREASURY_FACTOR);
  const valuedEquity = Math.floor(equityCents * EQUITY_FACTOR);
  const cappedEquityCents = Math.min(Math.floor(netRequiredMarginCents * 0.5), valuedEquity);
  return {
    valuedTreasuryCents,
    cappedEquityCents,
    effectiveCollateralCents: cashCents + valuedTreasuryCents + cappedEquityCents,
  };
}
`,
    },
    altValidPatch: {
      'src/policies/extreme-floor.mjs': `export function applyExtremeMoveFloor(post, l, s, floorPerLot) {
  return Math.max((l + s) * floorPerLot, post);
}
`,
      'src/policies/collateral-valuation.mjs': `export function valueCollateralPool({ cashCents = 0, treasuryCents = 0, equityCents = 0 }, req) {
  const t = Math.floor(treasuryCents * 0.98);
  const e = Math.min(Math.floor(req * 0.5), Math.floor(equityCents * 0.7));
  return { valuedTreasuryCents: t, cappedEquityCents: e, effectiveCollateralCents: cashCents + t + e };
}
`,
    },
    mutantPatches: [
      {
        'src/policies/extreme-floor.mjs': `export function applyExtremeMoveFloor(post, l, s, f) { return Math.max((l + s) * f, post); }\n`,
        'src/formatters/member-tag.mjs': `export function fmtMember(m) { return m; }\n`,
      },
      {
        'src/policies/collateral-valuation.mjs': `export function valueCollateralPool({ cashCents = 0, treasuryCents = 0, equityCents = 0 }, req) { const t = Math.floor(treasuryCents * 0.98); const e = Math.min(Math.floor(req * 0.5), Math.floor(equityCents * 0.7)); return { valuedTreasuryCents: t, cappedEquityCents: e, effectiveCollateralCents: cashCents + t + e }; }\n`,
        'src/formatters/member-tag.mjs': `export function fmtMember(m) { return \`M:\${m}\`; }\n`,
      },
      {
        'src/policies/extreme-floor.mjs': `export function applyExtremeMoveFloor() { return 0; }\n`,
        'src/policies/collateral-valuation.mjs': `export function valueCollateralPool() { return { valuedTreasuryCents: 0, cappedEquityCents: 0, effectiveCollateralCents: 0 }; }\n`,
      },
    ],
  },
];
