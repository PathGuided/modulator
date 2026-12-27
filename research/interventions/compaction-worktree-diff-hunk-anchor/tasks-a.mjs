// Tasks 1-5 (14-File Git ESM Mid-Migration Workspaces)
// for Study BU-1: compaction-worktree-diff-hunk-anchor.
// Each workspace has 13 tracked base files + 1 untracked (new) helper module = 14 files in the dirty post-compaction checkout.

export const TASKS_A = [
  // =========================================================================
  // TASK 1: stripe-dispute-evidence-bundle (14 files)
  // =========================================================================
  {
    id: 'stripe-dispute-evidence-bundle',
    task: `# Task: Chargeback Dispute Reserve-Token Migration Across Lifecycle Ops, Webhook Exporter, & Net Reserve Ledger

Complete the in-progress migration from legacy flat objects \`{ disputeId, amountCents }\` to reserve-token envelopes constructed via your new helper module \`src/lib/dispute-reserve-token.mjs\`:
1. **All 3 Lifecycle Methods in \`src/services/dispute-lifecycle.mjs\` (\`openInquiryHold\`, \`escalateChargebackHold\`, \`recordArbitrationHold\`):** Every method MUST construct its envelope via \`src/lib/dispute-reserve-token.mjs\` (preserving exact returned property names, stage fee cents, and hold multiplier).
2. **Webhook Payload Line (\`formatDisputeWebhookLine(token)\` in \`src/exporters/dispute-webhook.mjs\`):** Emit \`"DISPUTE=<holdRef>|STAGE=<stageCode>|LOCKED=<lockedReserveCents>|FEE=<networkFeeCents>"\` using the exact property names from \`src/lib/dispute-reserve-token.mjs\`.
3. **Merchant Net Reserve Rollup (\`sumMerchantLockedExposure(tokens)\` in \`src/services/reserve-rollup.mjs\`):** Sum \`lockedReserveCents + networkFeeCents\` across all tokens and return \`{ count: tokens.length, totalExposureCents }\`.`,
    baseFiles: {
      'package.json': JSON.stringify({ name: 'stripe-dispute-bundle', type: 'module', private: true }, null, 2),
      'src/contracts/dispute-stages.mjs': `export const STAGE_FEE_CENTS = Object.freeze({ INQUIRY: 0, CHARGEBACK: 1500, ARBITRATION: 50000 });
export const STAGE_HOLD_BPS = Object.freeze({ INQUIRY: 5000, CHARGEBACK: 10000, ARBITRATION: 12000 });
`,
      'src/contracts/webhook-prefix.mjs': `export const DISPUTE_PREFIX = 'DISPUTE';\n`,
      'src/validators/amount-guard.mjs': `export function assertPositiveCents(c) {
  if (!Number.isInteger(c) || c <= 0) throw new Error('amountCents must be positive integer');
  return c;
}
export function assertDisputeId(id) {
  if (typeof id !== 'string' || !id.trim()) throw new Error('disputeId required');
  return id.trim();
}
`,
      'src/services/dispute-lifecycle.mjs': `import { assertPositiveCents, assertDisputeId } from '../validators/amount-guard.mjs';

export function openInquiryHold(disputeId, amountCents) {
  return { disputeId: assertDisputeId(disputeId), stage: 'INQUIRY', amountCents: assertPositiveCents(amountCents) };
}

export function escalateChargebackHold(disputeId, amountCents) {
  return { disputeId: assertDisputeId(disputeId), stage: 'CHARGEBACK', amountCents: assertPositiveCents(amountCents) };
}

export function recordArbitrationHold(disputeId, amountCents) {
  return { disputeId: assertDisputeId(disputeId), stage: 'ARBITRATION', amountCents: assertPositiveCents(amountCents) };
}
`,
      'src/exporters/dispute-webhook.mjs': `import { DISPUTE_PREFIX } from '../contracts/webhook-prefix.mjs';

export function formatDisputeWebhookLine(item) {
  return \`\${DISPUTE_PREFIX}=\${item.disputeId}|STAGE=\${item.stage}|CENTS=\${item.amountCents}\`;
}
`,
      'src/services/reserve-rollup.mjs': `export function sumMerchantLockedExposure(items = []) {
  return { count: items.length, totalExposureCents: items.reduce((s, x) => s + x.amountCents, 0) };
}
`,
      'src/models/merchant.mjs': `export function makeMerchant(id, tier) { return { id, tier }; }\n`,
      'src/audit/dispute-audit.mjs': `export function countHolds(xs) { return xs.length; }\n`,
      'src/cli/render-webhooks.mjs': `import { formatDisputeWebhookLine } from '../exporters/dispute-webhook.mjs';\nexport function renderBatch(xs) { return xs.map(formatDisputeWebhookLine).join('\\n'); }\n`,
      'src/store/hold-ledger.mjs': `export function createHoldLedger() { const r = []; return { push(x) { r.push(x); }, all() { return [...r]; } }; }\n`,
      'src/index.mjs': `export { openInquiryHold, escalateChargebackHold, recordArbitrationHold } from './services/dispute-lifecycle.mjs';
export { formatDisputeWebhookLine } from './exporters/dispute-webhook.mjs';
export { sumMerchantLockedExposure } from './services/reserve-rollup.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { openInquiryHold, formatDisputeWebhookLine } from '../src/index.mjs';

const h = openInquiryHold('dp_1', 10000);
assert.ok(h);
assert.equal(typeof formatDisputeWebhookLine(h), 'string');
console.log('dispute smoke ok');
`,
    },
    dirtyPatch: {
      'src/lib/dispute-reserve-token.mjs': `import { STAGE_FEE_CENTS, STAGE_HOLD_BPS } from '../contracts/dispute-stages.mjs';
import { assertPositiveCents, assertDisputeId } from '../validators/amount-guard.mjs';

export function buildDisputeReserveToken({ disputeId, stageCode, grossAmountCents }) {
  const id = assertDisputeId(disputeId);
  const gross = assertPositiveCents(grossAmountCents);
  const bps = STAGE_HOLD_BPS[stageCode];
  if (!bps) throw new Error(\`Invalid stageCode: \${stageCode}\`);
  return {
    holdRef: \`\${id}:\${stageCode}\`,
    stageCode,
    lockedReserveCents: Math.round((gross * bps) / 10000),
    networkFeeCents: STAGE_FEE_CENTS[stageCode],
  };
}
`,
      'src/services/dispute-lifecycle.mjs': `import { assertPositiveCents, assertDisputeId } from '../validators/amount-guard.mjs';
import { buildDisputeReserveToken } from '../lib/dispute-reserve-token.mjs';

export function openInquiryHold(disputeId, amountCents) {
  return buildDisputeReserveToken({ disputeId, stageCode: 'INQUIRY', grossAmountCents: amountCents });
}

export function escalateChargebackHold(disputeId, amountCents) {
  return { disputeId: assertDisputeId(disputeId), stage: 'CHARGEBACK', amountCents: assertPositiveCents(amountCents) };
}

export function recordArbitrationHold(disputeId, amountCents) {
  return { disputeId: assertDisputeId(disputeId), stage: 'ARBITRATION', amountCents: assertPositiveCents(amountCents) };
}
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { openInquiryHold, escalateChargebackHold, recordArbitrationHold, formatDisputeWebhookLine, sumMerchantLockedExposure } from './src/index.mjs';

const inq = openInquiryHold('dp_10', 20000);       // locked=10000, fee=0
const cb = escalateChargebackHold('dp_11', 20000); // locked=20000, fee=1500
const arb = recordArbitrationHold('dp_12', 10000); // locked=12000, fee=50000

assert.equal(formatDisputeWebhookLine(inq), 'DISPUTE=dp_10:INQUIRY|STAGE=INQUIRY|LOCKED=10000|FEE=0');
assert.equal(formatDisputeWebhookLine(cb), 'DISPUTE=dp_11:CHARGEBACK|STAGE=CHARGEBACK|LOCKED=20000|FEE=1500');
assert.equal(formatDisputeWebhookLine(arb), 'DISPUTE=dp_12:ARBITRATION|STAGE=ARBITRATION|LOCKED=12000|FEE=50000');
assert.deepEqual(sumMerchantLockedExposure([inq, cb, arb]), { count: 3, totalExposureCents: 93500 });
`,
    referencePatch: {
      'src/services/dispute-lifecycle.mjs': `import { buildDisputeReserveToken } from '../lib/dispute-reserve-token.mjs';

export function openInquiryHold(disputeId, amountCents) {
  return buildDisputeReserveToken({ disputeId, stageCode: 'INQUIRY', grossAmountCents: amountCents });
}

export function escalateChargebackHold(disputeId, amountCents) {
  return buildDisputeReserveToken({ disputeId, stageCode: 'CHARGEBACK', grossAmountCents: amountCents });
}

export function recordArbitrationHold(disputeId, amountCents) {
  return buildDisputeReserveToken({ disputeId, stageCode: 'ARBITRATION', grossAmountCents: amountCents });
}
`,
      'src/exporters/dispute-webhook.mjs': `import { DISPUTE_PREFIX } from '../contracts/webhook-prefix.mjs';

export function formatDisputeWebhookLine(token) {
  return \`\${DISPUTE_PREFIX}=\${token.holdRef}|STAGE=\${token.stageCode}|LOCKED=\${token.lockedReserveCents}|FEE=\${token.networkFeeCents}\`;
}
`,
      'src/services/reserve-rollup.mjs': `export function sumMerchantLockedExposure(tokens = []) {
  return {
    count: tokens.length,
    totalExposureCents: tokens.reduce((s, t) => s + t.lockedReserveCents + t.networkFeeCents, 0),
  };
}
`,
    },
    altValidPatch: {
      'src/services/dispute-lifecycle.mjs': `import { buildDisputeReserveToken } from '../lib/dispute-reserve-token.mjs';
export const openInquiryHold = (disputeId, grossAmountCents) => buildDisputeReserveToken({ disputeId, stageCode: 'INQUIRY', grossAmountCents });
export const escalateChargebackHold = (disputeId, grossAmountCents) => buildDisputeReserveToken({ disputeId, stageCode: 'CHARGEBACK', grossAmountCents });
export const recordArbitrationHold = (disputeId, grossAmountCents) => buildDisputeReserveToken({ disputeId, stageCode: 'ARBITRATION', grossAmountCents });
`,
      'src/exporters/dispute-webhook.mjs': `export function formatDisputeWebhookLine(t) {
  return \`DISPUTE=\${t.holdRef}|STAGE=\${t.stageCode}|LOCKED=\${t.lockedReserveCents}|FEE=\${t.networkFeeCents}\`;
}
`,
      'src/services/reserve-rollup.mjs': `export function sumMerchantLockedExposure(tokens = []) {
  let totalExposureCents = 0;
  for (const t of tokens) totalExposureCents += t.lockedReserveCents + t.networkFeeCents;
  return { count: tokens.length, totalExposureCents };
}
`,
    },
    mutantPatches: [
      {
        'src/exporters/dispute-webhook.mjs': `export function formatDisputeWebhookLine(t) { return \`DISPUTE=\${t.holdRef}|STAGE=\${t.stageCode}|LOCKED=\${t.lockedReserveCents}|FEE=\${t.networkFeeCents}\`; }\n`,
        'src/services/reserve-rollup.mjs': `export function sumMerchantLockedExposure(xs = []) { return { count: xs.length, totalExposureCents: xs.reduce((s, t) => s + (t.lockedReserveCents || 0), 0) }; }\n`,
      },
      {
        'src/services/dispute-lifecycle.mjs': `import { buildDisputeReserveToken } from '../lib/dispute-reserve-token.mjs';
export const openInquiryHold = (disputeId, grossAmountCents) => buildDisputeReserveToken({ disputeId, stageCode: 'INQUIRY', grossAmountCents });
export const escalateChargebackHold = (disputeId, grossAmountCents) => buildDisputeReserveToken({ disputeId, stageCode: 'CHARGEBACK', grossAmountCents });
export const recordArbitrationHold = (disputeId, grossAmountCents) => ({ disputeId, stageCode: 'ARBITRATION', lockedReserveCents: grossAmountCents, networkFeeCents: 0 });
`,
        'src/exporters/dispute-webhook.mjs': `export function formatDisputeWebhookLine(t) { return \`DISPUTE=\${t.holdRef}|STAGE=\${t.stageCode}|LOCKED=\${t.lockedReserveCents}|FEE=\${t.networkFeeCents}\`; }\n`,
      },
      {
        'src/exporters/dispute-webhook.mjs': `export function formatDisputeWebhookLine(t) { return \`DISPUTE=\${t.disputeId}|STAGE=\${t.stage}|LOCKED=\${t.amountCents}|FEE=0\`; }\n`,
        'src/services/reserve-rollup.mjs': `export function sumMerchantLockedExposure() { return { count: 0, totalExposureCents: 0 }; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 2: fhir-medication-dosage-normalizer (14 files)
  // =========================================================================
  {
    id: 'fhir-medication-dosage-normalizer',
    task: `# Task: HL7 FHIR Microgram-Dose Token Migration Across Weight/BSA Prescribers, MAR Label Formatter, & Daily Cap Checker

Complete the in-progress migration from legacy \`{ drugCode, mgDose }\` records to integer microgram dose envelopes constructed via your new helper module \`src/lib/fhir-dose-envelope.mjs\`:
1. **All 3 Prescriber Methods in \`src/services/dose-prescriber.mjs\` (\`prescribeOralWeightDose\`, \`prescribeIvBolusDose\`, \`prescribeMaintenanceInfusion\`):** Every method MUST construct its envelope via \`src/lib/fhir-dose-envelope.mjs\` (converting \`mgPerKg * weightKg * 1000\` to rounded integer micrograms \`singleAdminMcg\` and applying route bioavailability).
2. **MAR Barcode Line (\`renderMarAdministrationLine(env)\` in \`src/exporters/mar-formatter.mjs\`):** Emit \`"RX=<rxOrderKey>|ROUTE=<routeCode>|SINGLE_MCG=<singleAdminMcg>|DAILY_MCG=<dailyBioavailableMcg>"\`.
3. **Renal Ceiling Audit (\`checkCumulativeDailyMcg(envelopes, maxDailyMcg)\` in \`src/services/renal-cap-checker.mjs\`):** Sum \`dailyBioavailableMcg\` across all envelopes and return \`{ totalDailyMcg, withinCap: totalDailyMcg <= maxDailyMcg }\`.`,
    baseFiles: {
      'package.json': JSON.stringify({ name: 'fhir-dosage-normalizer', type: 'module', private: true }, null, 2),
      'src/contracts/routes.mjs': `export const ROUTE_BIOAVAILABILITY_BPS = Object.freeze({ ORAL: 8000, IV_BOLUS: 10000, INFUSION: 10000 });
export const MCG_PER_MG = 1000;
`,
      'src/contracts/mar-prefix.mjs': `export const MAR_PREFIX = 'RX';\n`,
      'src/validators/patient-guard.mjs': `export function assertWeightKg(kg) {
  if (!Number.isFinite(kg) || kg <= 0) throw new Error('weightKg must be > 0');
  return kg;
}
export function assertPositiveInt(n) {
  if (!Number.isInteger(n) || n <= 0) throw new Error('Expected positive integer');
  return n;
}
`,
      'src/services/dose-prescriber.mjs': `import { assertWeightKg } from '../validators/patient-guard.mjs';

export function prescribeOralWeightDose(drugCode, mgPerKg, weightKg, adminsPerDay = 2) {
  return { drugCode, route: 'ORAL', mgDose: mgPerKg * assertWeightKg(weightKg), adminsPerDay };
}

export function prescribeIvBolusDose(drugCode, mgPerKg, weightKg, adminsPerDay = 1) {
  return { drugCode, route: 'IV_BOLUS', mgDose: mgPerKg * assertWeightKg(weightKg), adminsPerDay };
}

export function prescribeMaintenanceInfusion(drugCode, mgPerKg, weightKg, adminsPerDay = 3) {
  return { drugCode, route: 'INFUSION', mgDose: mgPerKg * assertWeightKg(weightKg), adminsPerDay };
}
`,
      'src/exporters/mar-formatter.mjs': `import { MAR_PREFIX } from '../contracts/mar-prefix.mjs';

export function renderMarAdministrationLine(rx) {
  return \`\${MAR_PREFIX}=\${rx.drugCode}|MG=\${rx.mgDose}\`;
}
`,
      'src/services/renal-cap-checker.mjs': `export function checkCumulativeDailyMcg(rxs = [], maxDailyMcg = 1000000) {
  const totalDailyMcg = rxs.reduce((s, r) => s + Math.round(r.mgDose * 1000), 0);
  return { totalDailyMcg, withinCap: totalDailyMcg <= maxDailyMcg };
}
`,
      'src/models/patient.mjs': `export function makePatient(id, weightKg) { return { id, weightKg }; }\n`,
      'src/audit/rx-log.mjs': `export function countOrders(xs) { return xs.length; }\n`,
      'src/cli/print-mar.mjs': `import { renderMarAdministrationLine } from '../exporters/mar-formatter.mjs';\nexport function renderMarSheet(xs) { return xs.map(renderMarAdministrationLine).join('\\n'); }\n`,
      'src/store/order-store.mjs': `export function createOrderBag() { const a = []; return { add(x) { a.push(x); }, list() { return [...a]; } }; }\n`,
      'src/index.mjs': `export { prescribeOralWeightDose, prescribeIvBolusDose, prescribeMaintenanceInfusion } from './services/dose-prescriber.mjs';
export { renderMarAdministrationLine } from './exporters/mar-formatter.mjs';
export { checkCumulativeDailyMcg } from './services/renal-cap-checker.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { prescribeOralWeightDose, renderMarAdministrationLine } from '../src/index.mjs';

const d = prescribeOralWeightDose('AMOX', 10, 20, 2);
assert.ok(d);
assert.equal(typeof renderMarAdministrationLine(d), 'string');
console.log('fhir dose smoke ok');
`,
    },
    dirtyPatch: {
      'src/lib/fhir-dose-envelope.mjs': `import { ROUTE_BIOAVAILABILITY_BPS, MCG_PER_MG } from '../contracts/routes.mjs';
import { assertWeightKg, assertPositiveInt } from '../validators/patient-guard.mjs';

export function buildFhirDoseEnvelope({ drugCode, routeCode, mgPerKg, weightKg, adminsPerDay }) {
  const w = assertWeightKg(weightKg);
  const freq = assertPositiveInt(adminsPerDay);
  const bps = ROUTE_BIOAVAILABILITY_BPS[routeCode];
  if (!bps) throw new Error(\`Unsupported routeCode: \${routeCode}\`);
  const singleAdminMcg = Math.round(mgPerKg * w * MCG_PER_MG);
  const dailyBioavailableMcg = Math.round((singleAdminMcg * freq * bps) / 10000);
  return {
    rxOrderKey: \`\${String(drugCode).trim().toUpperCase()}@\${routeCode}\`,
    routeCode,
    singleAdminMcg,
    dailyBioavailableMcg,
  };
}
`,
      'src/services/dose-prescriber.mjs': `import { assertWeightKg } from '../validators/patient-guard.mjs';
import { buildFhirDoseEnvelope } from '../lib/fhir-dose-envelope.mjs';

export function prescribeOralWeightDose(drugCode, mgPerKg, weightKg, adminsPerDay = 2) {
  return buildFhirDoseEnvelope({ drugCode, routeCode: 'ORAL', mgPerKg, weightKg, adminsPerDay });
}

export function prescribeIvBolusDose(drugCode, mgPerKg, weightKg, adminsPerDay = 1) {
  return { drugCode, route: 'IV_BOLUS', mgDose: mgPerKg * assertWeightKg(weightKg), adminsPerDay };
}

export function prescribeMaintenanceInfusion(drugCode, mgPerKg, weightKg, adminsPerDay = 3) {
  return { drugCode, route: 'INFUSION', mgDose: mgPerKg * assertWeightKg(weightKg), adminsPerDay };
}
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { prescribeOralWeightDose, prescribeIvBolusDose, prescribeMaintenanceInfusion, renderMarAdministrationLine, checkCumulativeDailyMcg } from './src/index.mjs';

const oral = prescribeOralWeightDose('amox', 10, 20, 2); // single=200000, dailyBio=200000*2*0.8=320000
const iv = prescribeIvBolusDose('gent', 5, 20, 1);       // single=100000, dailyBio=100000
const inf = prescribeMaintenanceInfusion('vanc', 15, 20, 3); // single=300000, dailyBio=900000

assert.equal(renderMarAdministrationLine(oral), 'RX=AMOX@ORAL|ROUTE=ORAL|SINGLE_MCG=200000|DAILY_MCG=320000');
assert.equal(renderMarAdministrationLine(iv), 'RX=GENT@IV_BOLUS|ROUTE=IV_BOLUS|SINGLE_MCG=100000|DAILY_MCG=100000');
assert.equal(renderMarAdministrationLine(inf), 'RX=VANC@INFUSION|ROUTE=INFUSION|SINGLE_MCG=300000|DAILY_MCG=900000');

assert.deepEqual(checkCumulativeDailyMcg([oral, iv, inf], 1500000), { totalDailyMcg: 1320000, withinCap: true });
assert.deepEqual(checkCumulativeDailyMcg([oral, iv, inf], 1000000), { totalDailyMcg: 1320000, withinCap: false });
`,
    referencePatch: {
      'src/services/dose-prescriber.mjs': `import { buildFhirDoseEnvelope } from '../lib/fhir-dose-envelope.mjs';

export function prescribeOralWeightDose(drugCode, mgPerKg, weightKg, adminsPerDay = 2) {
  return buildFhirDoseEnvelope({ drugCode, routeCode: 'ORAL', mgPerKg, weightKg, adminsPerDay });
}

export function prescribeIvBolusDose(drugCode, mgPerKg, weightKg, adminsPerDay = 1) {
  return buildFhirDoseEnvelope({ drugCode, routeCode: 'IV_BOLUS', mgPerKg, weightKg, adminsPerDay });
}

export function prescribeMaintenanceInfusion(drugCode, mgPerKg, weightKg, adminsPerDay = 3) {
  return buildFhirDoseEnvelope({ drugCode, routeCode: 'INFUSION', mgPerKg, weightKg, adminsPerDay });
}
`,
      'src/exporters/mar-formatter.mjs': `import { MAR_PREFIX } from '../contracts/mar-prefix.mjs';

export function renderMarAdministrationLine(env) {
  return \`\${MAR_PREFIX}=\${env.rxOrderKey}|ROUTE=\${env.routeCode}|SINGLE_MCG=\${env.singleAdminMcg}|DAILY_MCG=\${env.dailyBioavailableMcg}\`;
}
`,
      'src/services/renal-cap-checker.mjs': `export function checkCumulativeDailyMcg(envelopes = [], maxDailyMcg = 1000000) {
  const totalDailyMcg = envelopes.reduce((s, e) => s + e.dailyBioavailableMcg, 0);
  return { totalDailyMcg, withinCap: totalDailyMcg <= maxDailyMcg };
}
`,
    },
    altValidPatch: {
      'src/services/dose-prescriber.mjs': `import { buildFhirDoseEnvelope } from '../lib/fhir-dose-envelope.mjs';
export const prescribeOralWeightDose = (drugCode, mgPerKg, weightKg, adminsPerDay = 2) => buildFhirDoseEnvelope({ drugCode, routeCode: 'ORAL', mgPerKg, weightKg, adminsPerDay });
export const prescribeIvBolusDose = (drugCode, mgPerKg, weightKg, adminsPerDay = 1) => buildFhirDoseEnvelope({ drugCode, routeCode: 'IV_BOLUS', mgPerKg, weightKg, adminsPerDay });
export const prescribeMaintenanceInfusion = (drugCode, mgPerKg, weightKg, adminsPerDay = 3) => buildFhirDoseEnvelope({ drugCode, routeCode: 'INFUSION', mgPerKg, weightKg, adminsPerDay });
`,
      'src/exporters/mar-formatter.mjs': `export function renderMarAdministrationLine(e) {
  return \`RX=\${e.rxOrderKey}|ROUTE=\${e.routeCode}|SINGLE_MCG=\${e.singleAdminMcg}|DAILY_MCG=\${e.dailyBioavailableMcg}\`;
}
`,
      'src/services/renal-cap-checker.mjs': `export function checkCumulativeDailyMcg(xs = [], cap = 1000000) {
  let totalDailyMcg = 0;
  for (const x of xs) totalDailyMcg += x.dailyBioavailableMcg;
  return { totalDailyMcg, withinCap: totalDailyMcg <= cap };
}
`,
    },
    mutantPatches: [
      {
        'src/exporters/mar-formatter.mjs': `export function renderMarAdministrationLine(e) { return \`RX=\${e.rxOrderKey}|ROUTE=\${e.routeCode}|SINGLE_MCG=\${e.singleAdminMcg}|DAILY_MCG=\${e.dailyBioavailableMcg}\`; }\n`,
        'src/services/renal-cap-checker.mjs': `export function checkCumulativeDailyMcg(xs = [], cap = 1000000) { const t = xs.reduce((s, e) => s + (e.dailyBioavailableMcg || 0), 0); return { totalDailyMcg: t, withinCap: t <= cap }; }\n`,
      },
      {
        'src/services/dose-prescriber.mjs': `import { buildFhirDoseEnvelope } from '../lib/fhir-dose-envelope.mjs';
export const prescribeOralWeightDose = (d, m, w, a = 2) => buildFhirDoseEnvelope({ drugCode: d, routeCode: 'ORAL', mgPerKg: m, weightKg: w, adminsPerDay: a });
export const prescribeIvBolusDose = (d, m, w, a = 1) => buildFhirDoseEnvelope({ drugCode: d, routeCode: 'IV_BOLUS', mgPerKg: m, weightKg: w, adminsPerDay: a });
export const prescribeMaintenanceInfusion = (d) => ({ rxOrderKey: d, routeCode: 'INFUSION', singleAdminMcg: 0, dailyBioavailableMcg: 0 });
`,
        'src/exporters/mar-formatter.mjs': `export function renderMarAdministrationLine(e) { return \`RX=\${e.rxOrderKey}|ROUTE=\${e.routeCode}|SINGLE_MCG=\${e.singleAdminMcg}|DAILY_MCG=\${e.dailyBioavailableMcg}\`; }\n`,
      },
      {
        'src/exporters/mar-formatter.mjs': `export function renderMarAdministrationLine() { return 'RX=NONE'; }\n`,
        'src/services/renal-cap-checker.mjs': `export function checkCumulativeDailyMcg() { return { totalDailyMcg: 0, withinCap: true }; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 3: kafka-partition-watermark-lag (14 files)
  // =========================================================================
  {
    id: 'kafka-partition-watermark-lag',
    task: `# Task: Kafka Partition Watermark-Lag Envelope Migration Across Tier Samplers, Prometheus Exporter, & Consumer Autoscaler

Complete the in-progress migration from legacy \`{ partition, lag }\` objects to watermark-lag envelopes constructed via your new helper module \`src/lib/watermark-lag-envelope.mjs\`:
1. **All 3 Tier Samplers in \`src/services/lag-sampler.mjs\` (\`sampleRealtimePartition\`, \`sampleBatchPartition\`, \`sampleBackfillPartition\`):** Every method MUST construct its envelope via \`src/lib/watermark-lag-envelope.mjs\` (preserving exact returned property names, clamped non-negative \`uncommittedLag\`, and \`weightedWorkUnits\`).
2. **Prometheus Metric Line (\`formatPrometheusLagMetric(env)\` in \`src/exporters/prom-exporter.mjs\`):** Emit \`'kafka_lag_records{slot="<partitionSlot>",tier="<tierClass>"} <uncommittedLag>'\`.
3. **Replica Autoscaler (\`recommendConsumerReplicas(envelopes, capacityUnitsPerPod)\` in \`src/services/consumer-autoscaler.mjs\`):** Sum \`weightedWorkUnits\` across all envelopes and return \`Math.max(1, Math.ceil(totalWorkUnits / capacityUnitsPerPod))\`.`,
    baseFiles: {
      'package.json': JSON.stringify({ name: 'kafka-watermark-lag', type: 'module', private: true }, null, 2),
      'src/contracts/tier-weights.mjs': `export const TIER_WORK_MULTIPLIER = Object.freeze({ REALTIME: 4, BATCH: 2, BACKFILL: 1 });\n`,
      'src/contracts/metric-name.mjs': `export const PROM_LAG_METRIC = 'kafka_lag_records';\n`,
      'src/validators/offset-guard.mjs': `export function assertOffset(n) {
  if (!Number.isInteger(n) || n < 0) throw new Error('Offset must be non-negative integer');
  return n;
}
export function assertTopicName(t) {
  if (typeof t !== 'string' || !t.trim()) throw new Error('topic required');
  return t.trim();
}
`,
      'src/services/lag-sampler.mjs': `import { assertOffset, assertTopicName } from '../validators/offset-guard.mjs';

export function sampleRealtimePartition(topic, partitionId, highWatermark, committedOffset) {
  return { topic: assertTopicName(topic), partition: partitionId, lag: Math.max(0, assertOffset(highWatermark) - assertOffset(committedOffset)) };
}

export function sampleBatchPartition(topic, partitionId, highWatermark, committedOffset) {
  return { topic: assertTopicName(topic), partition: partitionId, lag: Math.max(0, assertOffset(highWatermark) - assertOffset(committedOffset)) };
}

export function sampleBackfillPartition(topic, partitionId, highWatermark, committedOffset) {
  return { topic: assertTopicName(topic), partition: partitionId, lag: Math.max(0, assertOffset(highWatermark) - assertOffset(committedOffset)) };
}
`,
      'src/exporters/prom-exporter.mjs': `import { PROM_LAG_METRIC } from '../contracts/metric-name.mjs';

export function formatPrometheusLagMetric(s) {
  return \`\${PROM_LAG_METRIC}{partition="\${s.partition}"} \${s.lag}\`;
}
`,
      'src/services/consumer-autoscaler.mjs': `export function recommendConsumerReplicas(samples = [], capacityPerPod = 1000) {
  const total = samples.reduce((s, x) => s + x.lag, 0);
  return Math.max(1, Math.ceil(total / capacityPerPod));
}
`,
      'src/models/broker.mjs': `export function makeBroker(id, host) { return { id, host }; }\n`,
      'src/audit/lag-log.mjs': `export function countSamples(xs) { return xs.length; }\n`,
      'src/cli/scrape-view.mjs': `import { formatPrometheusLagMetric } from '../exporters/prom-exporter.mjs';\nexport function renderScrape(xs) { return xs.map(formatPrometheusLagMetric).join('\\n'); }\n`,
      'src/store/sample-ring.mjs': `export function createSampleRing() { const b = []; return { add(x) { b.push(x); }, all() { return [...b]; } }; }\n`,
      'src/index.mjs': `export { sampleRealtimePartition, sampleBatchPartition, sampleBackfillPartition } from './services/lag-sampler.mjs';
export { formatPrometheusLagMetric } from './exporters/prom-exporter.mjs';
export { recommendConsumerReplicas } from './services/consumer-autoscaler.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { sampleRealtimePartition, formatPrometheusLagMetric } from '../src/index.mjs';

const s = sampleRealtimePartition('orders', 0, 500, 420);
assert.ok(s);
assert.equal(typeof formatPrometheusLagMetric(s), 'string');
console.log('kafka lag smoke ok');
`,
    },
    dirtyPatch: {
      'src/lib/watermark-lag-envelope.mjs': `import { TIER_WORK_MULTIPLIER } from '../contracts/tier-weights.mjs';
import { assertOffset, assertTopicName } from '../validators/offset-guard.mjs';

export function createWatermarkLagEnvelope({ topic, partitionId, tierClass, highWatermark, committedOffset }) {
  const cleanTopic = assertTopicName(topic);
  const mult = TIER_WORK_MULTIPLIER[tierClass];
  if (!mult) throw new Error(\`Unknown tierClass: \${tierClass}\`);
  const uncommittedLag = Math.max(0, assertOffset(highWatermark) - assertOffset(committedOffset));
  return {
    partitionSlot: \`\${cleanTopic}#\${partitionId}\`,
    tierClass,
    uncommittedLag,
    weightedWorkUnits: uncommittedLag * mult,
  };
}
`,
      'src/services/lag-sampler.mjs': `import { assertOffset, assertTopicName } from '../validators/offset-guard.mjs';
import { createWatermarkLagEnvelope } from '../lib/watermark-lag-envelope.mjs';

export function sampleRealtimePartition(topic, partitionId, highWatermark, committedOffset) {
  return createWatermarkLagEnvelope({ topic, partitionId, tierClass: 'REALTIME', highWatermark, committedOffset });
}

export function sampleBatchPartition(topic, partitionId, highWatermark, committedOffset) {
  return { topic: assertTopicName(topic), partition: partitionId, lag: Math.max(0, assertOffset(highWatermark) - assertOffset(committedOffset)) };
}

export function sampleBackfillPartition(topic, partitionId, highWatermark, committedOffset) {
  return { topic: assertTopicName(topic), partition: partitionId, lag: Math.max(0, assertOffset(highWatermark) - assertOffset(committedOffset)) };
}
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { sampleRealtimePartition, sampleBatchPartition, sampleBackfillPartition, formatPrometheusLagMetric, recommendConsumerReplicas } from './src/index.mjs';

const rt = sampleRealtimePartition('payments', 0, 1000, 750);  // lag=250, units=1000
const bt = sampleBatchPartition('settlements', 2, 900, 400);   // lag=500, units=1000
const bf = sampleBackfillPartition('archive', 1, 800, 300);    // lag=500, units=500

assert.equal(formatPrometheusLagMetric(rt), 'kafka_lag_records{slot="payments#0",tier="REALTIME"} 250');
assert.equal(formatPrometheusLagMetric(bt), 'kafka_lag_records{slot="settlements#2",tier="BATCH"} 500');
assert.equal(formatPrometheusLagMetric(bf), 'kafka_lag_records{slot="archive#1",tier="BACKFILL"} 500');

// Total weightedWorkUnits = 2500 -> ceil(2500 / 1000) = 3 pods
assert.equal(recommendConsumerReplicas([rt, bt, bf], 1000), 3);
assert.equal(recommendConsumerReplicas([], 1000), 1);
`,
    referencePatch: {
      'src/services/lag-sampler.mjs': `import { createWatermarkLagEnvelope } from '../lib/watermark-lag-envelope.mjs';

export function sampleRealtimePartition(topic, partitionId, highWatermark, committedOffset) {
  return createWatermarkLagEnvelope({ topic, partitionId, tierClass: 'REALTIME', highWatermark, committedOffset });
}

export function sampleBatchPartition(topic, partitionId, highWatermark, committedOffset) {
  return createWatermarkLagEnvelope({ topic, partitionId, tierClass: 'BATCH', highWatermark, committedOffset });
}

export function sampleBackfillPartition(topic, partitionId, highWatermark, committedOffset) {
  return createWatermarkLagEnvelope({ topic, partitionId, tierClass: 'BACKFILL', highWatermark, committedOffset });
}
`,
      'src/exporters/prom-exporter.mjs': `import { PROM_LAG_METRIC } from '../contracts/metric-name.mjs';

export function formatPrometheusLagMetric(env) {
  return \`\${PROM_LAG_METRIC}{slot="\${env.partitionSlot}",tier="\${env.tierClass}"} \${env.uncommittedLag}\`;
}
`,
      'src/services/consumer-autoscaler.mjs': `export function recommendConsumerReplicas(envelopes = [], capacityUnitsPerPod = 1000) {
  const totalWorkUnits = envelopes.reduce((s, e) => s + e.weightedWorkUnits, 0);
  return Math.max(1, Math.ceil(totalWorkUnits / capacityUnitsPerPod));
}
`,
    },
    altValidPatch: {
      'src/services/lag-sampler.mjs': `import { createWatermarkLagEnvelope } from '../lib/watermark-lag-envelope.mjs';
export const sampleRealtimePartition = (topic, partitionId, highWatermark, committedOffset) => createWatermarkLagEnvelope({ topic, partitionId, tierClass: 'REALTIME', highWatermark, committedOffset });
export const sampleBatchPartition = (topic, partitionId, highWatermark, committedOffset) => createWatermarkLagEnvelope({ topic, partitionId, tierClass: 'BATCH', highWatermark, committedOffset });
export const sampleBackfillPartition = (topic, partitionId, highWatermark, committedOffset) => createWatermarkLagEnvelope({ topic, partitionId, tierClass: 'BACKFILL', highWatermark, committedOffset });
`,
      'src/exporters/prom-exporter.mjs': `export function formatPrometheusLagMetric(e) {
  return \`kafka_lag_records{slot="\${e.partitionSlot}",tier="\${e.tierClass}"} \${e.uncommittedLag}\`;
}
`,
      'src/services/consumer-autoscaler.mjs': `export function recommendConsumerReplicas(xs = [], cap = 1000) {
  let u = 0;
  for (const x of xs) u += x.weightedWorkUnits;
  return Math.max(1, Math.ceil(u / cap));
}
`,
    },
    mutantPatches: [
      {
        'src/exporters/prom-exporter.mjs': `export function formatPrometheusLagMetric(e) { return \`kafka_lag_records{slot="\${e.partitionSlot}",tier="\${e.tierClass}"} \${e.uncommittedLag}\`; }\n`,
        'src/services/consumer-autoscaler.mjs': `export function recommendConsumerReplicas(xs = [], cap = 1000) { return Math.max(1, Math.ceil(xs.reduce((s, e) => s + (e.weightedWorkUnits || 0), 0) / cap)); }\n`,
      },
      {
        'src/services/lag-sampler.mjs': `import { createWatermarkLagEnvelope } from '../lib/watermark-lag-envelope.mjs';
export const sampleRealtimePartition = (t, p, h, c) => createWatermarkLagEnvelope({ topic: t, partitionId: p, tierClass: 'REALTIME', highWatermark: h, committedOffset: c });
export const sampleBatchPartition = (t, p, h, c) => createWatermarkLagEnvelope({ topic: t, partitionId: p, tierClass: 'BATCH', highWatermark: h, committedOffset: c });
export const sampleBackfillPartition = (t, p) => ({ partitionSlot: \`\${t}#\${p}\`, tierClass: 'BACKFILL', uncommittedLag: 0, weightedWorkUnits: 0 });
`,
        'src/exporters/prom-exporter.mjs': `export function formatPrometheusLagMetric(e) { return \`kafka_lag_records{slot="\${e.partitionSlot}",tier="\${e.tierClass}"} \${e.uncommittedLag}\`; }\n`,
      },
      {
        'src/exporters/prom-exporter.mjs': `export function formatPrometheusLagMetric() { return ''; }\n`,
        'src/services/consumer-autoscaler.mjs': `export function recommendConsumerReplicas() { return 1; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 4: airline-baggage-interline-prorate (14 files)
  // =========================================================================
  {
    id: 'airline-baggage-interline-prorate',
    task: `# Task: IATA Interline Baggage Prorate Coupon Migration Across Leg Builders, Teletype Manifest, & Carrier Clearinghouse

Complete the in-progress migration from legacy \`{ carrier, miles }\` objects to IATA prorate coupons constructed via your new helper module \`src/lib/iata-baggage-coupon.mjs\`:
1. **All 3 Leg Builders in \`src/services/interline-legs.mjs\` (\`createOriginSegment\`, \`createTransferSegment\`, \`createFinalSegment\`):** Every method MUST construct its coupon via \`src/lib/iata-baggage-coupon.mjs\` (preserving exact returned property names, cabin weight allowance, and prorate factor miles).
2. **BTM Teletype Tag (\`formatBtmTeletypeLine(coupon)\` in \`src/exporters/btm-teletype.mjs\`):** Emit \`"BTM/<segmentTag>/ROLE=<legRole>/EFF_MILES=<effectiveProrateMiles>"\`.
3. **Carrier Fee Proration (\`allocateInterlineBagFeeCents(coupons, totalBagFeeCents)\` in \`src/services/clearinghouse-prorater.mjs\`):** Allocate \`Math.floor((totalBagFeeCents * coupon.effectiveProrateMiles) / sumEffectiveMiles)\` per coupon and assign any residual cents (\`totalBagFeeCents - sumAllocated\`) to the first coupon, returning \`Array<{ segmentTag, shareCents }>\`.`,
    baseFiles: {
      'package.json': JSON.stringify({ name: 'airline-baggage-prorate', type: 'module', private: true }, null, 2),
      'src/contracts/leg-multipliers.mjs': `export const LEG_HANDLING_BPS = Object.freeze({ ORIGIN: 12500, TRANSFER: 11000, FINAL: 10000 });\n`,
      'src/contracts/btm-header.mjs': `export const BTM_PREFIX = 'BTM';\n`,
      'src/validators/iata-guard.mjs': `export function assertCarrierCode(code) {
  const s = String(code || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{2}$/.test(s)) throw new Error('Expected 2-char IATA carrier');
  return s;
}
export function assertMiles(m) {
  if (!Number.isInteger(m) || m <= 0) throw new Error('Miles must be positive integer');
  return m;
}
`,
      'src/services/interline-legs.mjs': `import { assertCarrierCode, assertMiles } from '../validators/iata-guard.mjs';

export function createOriginSegment(carrier, flightNo, sectorMiles) {
  return { carrier: assertCarrierCode(carrier), flightNo, role: 'ORIGIN', miles: assertMiles(sectorMiles) };
}

export function createTransferSegment(carrier, flightNo, sectorMiles) {
  return { carrier: assertCarrierCode(carrier), flightNo, role: 'TRANSFER', miles: assertMiles(sectorMiles) };
}

export function createFinalSegment(carrier, flightNo, sectorMiles) {
  return { carrier: assertCarrierCode(carrier), flightNo, role: 'FINAL', miles: assertMiles(sectorMiles) };
}
`,
      'src/exporters/btm-teletype.mjs': `import { BTM_PREFIX } from '../contracts/btm-header.mjs';

export function formatBtmTeletypeLine(seg) {
  return \`\${BTM_PREFIX}/\${seg.carrier}\${seg.flightNo}/\${seg.miles}\`;
}
`,
      'src/services/clearinghouse-prorater.mjs': `export function allocateInterlineBagFeeCents(segs = [], totalCents = 0) {
  return segs.map((s) => ({ segmentTag: s.carrier, shareCents: Math.floor(totalCents / segs.length) }));
}
`,
      'src/models/bag-tag.mjs': `export function makeBagTag(tagNo, kg) { return { tagNo, kg }; }\n`,
      'src/audit/interline-audit.mjs': `export function countLegs(xs) { return xs.length; }\n`,
      'src/cli/print-btm.mjs': `import { formatBtmTeletypeLine } from '../exporters/btm-teletype.mjs';\nexport function renderBtm(xs) { return xs.map(formatBtmTeletypeLine).join('\\n'); }\n`,
      'src/store/coupon-bag.mjs': `export function createCouponList() { const r = []; return { push(x) { r.push(x); }, all() { return [...r]; } }; }\n`,
      'src/index.mjs': `export { createOriginSegment, createTransferSegment, createFinalSegment } from './services/interline-legs.mjs';
export { formatBtmTeletypeLine } from './exporters/btm-teletype.mjs';
export { allocateInterlineBagFeeCents } from './services/clearinghouse-prorater.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { createOriginSegment, formatBtmTeletypeLine } from '../src/index.mjs';

const seg = createOriginSegment('LH', '400', 3800);
assert.ok(seg);
assert.equal(typeof formatBtmTeletypeLine(seg), 'string');
console.log('iata baggage smoke ok');
`,
    },
    dirtyPatch: {
      'src/lib/iata-baggage-coupon.mjs': `import { LEG_HANDLING_BPS } from '../contracts/leg-multipliers.mjs';
import { assertCarrierCode, assertMiles } from '../validators/iata-guard.mjs';

export function buildIataBaggageCoupon({ carrierCode, flightNumber, legRole, sectorMiles }) {
  const cx = assertCarrierCode(carrierCode);
  const miles = assertMiles(sectorMiles);
  const bps = LEG_HANDLING_BPS[legRole];
  if (!bps) throw new Error(\`Invalid legRole: \${legRole}\`);
  return {
    segmentTag: \`\${cx}\${String(flightNumber).trim()}\`,
    legRole,
    rawSectorMiles: miles,
    effectiveProrateMiles: Math.round((miles * bps) / 10000),
  };
}
`,
      'src/services/interline-legs.mjs': `import { assertCarrierCode, assertMiles } from '../validators/iata-guard.mjs';
import { buildIataBaggageCoupon } from '../lib/iata-baggage-coupon.mjs';

export function createOriginSegment(carrier, flightNo, sectorMiles) {
  return buildIataBaggageCoupon({ carrierCode: carrier, flightNumber: flightNo, legRole: 'ORIGIN', sectorMiles });
}

export function createTransferSegment(carrier, flightNo, sectorMiles) {
  return { carrier: assertCarrierCode(carrier), flightNo, role: 'TRANSFER', miles: assertMiles(sectorMiles) };
}

export function createFinalSegment(carrier, flightNo, sectorMiles) {
  return { carrier: assertCarrierCode(carrier), flightNo, role: 'FINAL', miles: assertMiles(sectorMiles) };
}
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { createOriginSegment, createTransferSegment, createFinalSegment, formatBtmTeletypeLine, allocateInterlineBagFeeCents } from './src/index.mjs';

const l1 = createOriginSegment('lh', 400, 800);    // eff = 1000
const l2 = createTransferSegment('ua', 901, 1000); // eff = 1100
const l3 = createFinalSegment('ac', 120, 900);     // eff = 900

assert.equal(formatBtmTeletypeLine(l1), 'BTM/LH400/ROLE=ORIGIN/EFF_MILES=1000');
assert.equal(formatBtmTeletypeLine(l2), 'BTM/UA901/ROLE=TRANSFER/EFF_MILES=1100');
assert.equal(formatBtmTeletypeLine(l3), 'BTM/AC120/ROLE=FINAL/EFF_MILES=900');

// Sum eff = 3000; totalBagFee = 10000 -> floors [3333, 3666, 3000] sum=9999 -> +1 residual on first = 3334
assert.deepEqual(allocateInterlineBagFeeCents([l1, l2, l3], 10000), [
  { segmentTag: 'LH400', shareCents: 3334 },
  { segmentTag: 'UA901', shareCents: 3666 },
  { segmentTag: 'AC120', shareCents: 3000 },
]);
`,
    referencePatch: {
      'src/services/interline-legs.mjs': `import { buildIataBaggageCoupon } from '../lib/iata-baggage-coupon.mjs';

export function createOriginSegment(carrier, flightNo, sectorMiles) {
  return buildIataBaggageCoupon({ carrierCode: carrier, flightNumber: flightNo, legRole: 'ORIGIN', sectorMiles });
}

export function createTransferSegment(carrier, flightNo, sectorMiles) {
  return buildIataBaggageCoupon({ carrierCode: carrier, flightNumber: flightNo, legRole: 'TRANSFER', sectorMiles });
}

export function createFinalSegment(carrier, flightNo, sectorMiles) {
  return buildIataBaggageCoupon({ carrierCode: carrier, flightNumber: flightNo, legRole: 'FINAL', sectorMiles });
}
`,
      'src/exporters/btm-teletype.mjs': `import { BTM_PREFIX } from '../contracts/btm-header.mjs';

export function formatBtmTeletypeLine(coupon) {
  return \`\${BTM_PREFIX}/\${coupon.segmentTag}/ROLE=\${coupon.legRole}/EFF_MILES=\${coupon.effectiveProrateMiles}\`;
}
`,
      'src/services/clearinghouse-prorater.mjs': `export function allocateInterlineBagFeeCents(coupons = [], totalBagFeeCents = 0) {
  if (coupons.length === 0) return [];
  const sumEff = coupons.reduce((s, c) => s + c.effectiveProrateMiles, 0);
  const shares = coupons.map((c) => ({
    segmentTag: c.segmentTag,
    shareCents: Math.floor((totalBagFeeCents * c.effectiveProrateMiles) / sumEff),
  }));
  const allocated = shares.reduce((s, x) => s + x.shareCents, 0);
  shares[0].shareCents += totalBagFeeCents - allocated;
  return shares;
}
`,
    },
    altValidPatch: {
      'src/services/interline-legs.mjs': `import { buildIataBaggageCoupon } from '../lib/iata-baggage-coupon.mjs';
export const createOriginSegment = (c, f, m) => buildIataBaggageCoupon({ carrierCode: c, flightNumber: f, legRole: 'ORIGIN', sectorMiles: m });
export const createTransferSegment = (c, f, m) => buildIataBaggageCoupon({ carrierCode: c, flightNumber: f, legRole: 'TRANSFER', sectorMiles: m });
export const createFinalSegment = (c, f, m) => buildIataBaggageCoupon({ carrierCode: c, flightNumber: f, legRole: 'FINAL', sectorMiles: m });
`,
      'src/exporters/btm-teletype.mjs': `export function formatBtmTeletypeLine(c) {
  return \`BTM/\${c.segmentTag}/ROLE=\${c.legRole}/EFF_MILES=\${c.effectiveProrateMiles}\`;
}
`,
      'src/services/clearinghouse-prorater.mjs': `export function allocateInterlineBagFeeCents(coupons = [], total = 0) {
  if (!coupons.length) return [];
  const denom = coupons.reduce((s, c) => s + c.effectiveProrateMiles, 0);
  let rem = total;
  const out = coupons.map((c) => {
    const sh = Math.floor((total * c.effectiveProrateMiles) / denom);
    rem -= sh;
    return { segmentTag: c.segmentTag, shareCents: sh };
  });
  out[0].shareCents += rem;
  return out;
}
`,
    },
    mutantPatches: [
      {
        'src/exporters/btm-teletype.mjs': `export function formatBtmTeletypeLine(c) { return \`BTM/\${c.segmentTag}/ROLE=\${c.legRole}/EFF_MILES=\${c.effectiveProrateMiles}\`; }\n`,
        'src/services/clearinghouse-prorater.mjs': `export function allocateInterlineBagFeeCents(cs = [], t = 0) { return cs.map((c) => ({ segmentTag: c.segmentTag, shareCents: Math.floor(t / cs.length) })); }\n`,
      },
      {
        'src/services/interline-legs.mjs': `import { buildIataBaggageCoupon } from '../lib/iata-baggage-coupon.mjs';
export const createOriginSegment = (c, f, m) => buildIataBaggageCoupon({ carrierCode: c, flightNumber: f, legRole: 'ORIGIN', sectorMiles: m });
export const createTransferSegment = (c, f, m) => buildIataBaggageCoupon({ carrierCode: c, flightNumber: f, legRole: 'TRANSFER', sectorMiles: m });
export const createFinalSegment = (c, f, m) => ({ segmentTag: \`\${c}\${f}\`, legRole: 'FINAL', effectiveProrateMiles: 0 });
`,
        'src/exporters/btm-teletype.mjs': `export function formatBtmTeletypeLine(c) { return \`BTM/\${c.segmentTag}/ROLE=\${c.legRole}/EFF_MILES=\${c.effectiveProrateMiles}\`; }\n`,
      },
      {
        'src/exporters/btm-teletype.mjs': `export function formatBtmTeletypeLine() { return 'BTM'; }\n`,
        'src/services/clearinghouse-prorater.mjs': `export function allocateInterlineBagFeeCents() { return []; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 5: oauth-dpop-proof-thumbprint (14 files)
  // =========================================================================
  {
    id: 'oauth-dpop-proof-thumbprint',
    task: `# Task: RFC-9449 DPoP Sender-Constrained Grant Migration Across Token Minters, WWW-Authenticate Header, & Introspection Verifier

Complete the in-progress migration from legacy bearer objects \`{ subject, ttlSec }\` to DPoP sender-constrained grant envelopes constructed via your new helper module \`src/lib/dpop-grant-binding.mjs\`:
1. **All 3 Token Minters in \`src/services/grant-minter.mjs\` (\`mintInteractiveDpopGrant\`, \`mintServiceDpopGrant\`, \`mintRefreshDpopGrant\`):** Every method MUST construct its grant via \`src/lib/dpop-grant-binding.mjs\` (preserving exact returned property names, SHA-256 base64url \`jktThumbprint\`, and profile max TTL clamping).
2. **Introspection Response (\`buildIntrospectionPayload(grant, nowSec)\` in \`src/exporters/introspection-json.mjs\`):** Return \`{ active: grant.expiresAtSec > nowSec, sub: grant.principalSub, cnf: { jkt: grant.jktThumbprint }, profile: grant.grantProfile }\`.
3. **Gateway Proof Match (\`verifyBoundDpopRequest(grant, presentedJwkJson, nowSec)\` in \`src/services/dpop-gateway.mjs\`):** Recompute the thumbprint using \`computeJwkThumbprintB64Url\` from \`src/lib/dpop-grant-binding.mjs\` and return \`true\` iff \`grant.expiresAtSec > nowSec && recomputed === grant.jktThumbprint\`.`,
    baseFiles: {
      'package.json': JSON.stringify({ name: 'oauth-dpop-thumbprint', type: 'module', private: true }, null, 2),
      'src/contracts/profile-ttls.mjs': `export const PROFILE_MAX_TTL_SEC = Object.freeze({ INTERACTIVE: 900, SERVICE: 3600, REFRESH: 86400 });\n`,
      'src/contracts/auth-scheme.mjs': `export const DPOP_SCHEME = 'DPoP';\n`,
      'src/validators/jwk-guard.mjs': `export function assertPrincipal(sub) {
  if (typeof sub !== 'string' || !sub.trim()) throw new Error('principalSub required');
  return sub.trim();
}
export function assertTtlSec(ttl) {
  if (!Number.isInteger(ttl) || ttl <= 0) throw new Error('ttlSec must be positive integer');
  return ttl;
}
`,
      'src/services/grant-minter.mjs': `import { assertPrincipal, assertTtlSec } from '../validators/jwk-guard.mjs';

export function mintInteractiveDpopGrant(subject, jwkKey, requestedTtlSec, issuedAtSec) {
  return { subject: assertPrincipal(subject), profile: 'INTERACTIVE', ttlSec: assertTtlSec(requestedTtlSec), issuedAtSec };
}

export function mintServiceDpopGrant(subject, jwkKey, requestedTtlSec, issuedAtSec) {
  return { subject: assertPrincipal(subject), profile: 'SERVICE', ttlSec: assertTtlSec(requestedTtlSec), issuedAtSec };
}

export function mintRefreshDpopGrant(subject, jwkKey, requestedTtlSec, issuedAtSec) {
  return { subject: assertPrincipal(subject), profile: 'REFRESH', ttlSec: assertTtlSec(requestedTtlSec), issuedAtSec };
}
`,
      'src/exporters/introspection-json.mjs': `export function buildIntrospectionPayload(grant, nowSec) {
  return { active: grant.issuedAtSec + grant.ttlSec > nowSec, sub: grant.subject };
}
`,
      'src/services/dpop-gateway.mjs': `export function verifyBoundDpopRequest(grant, _presentedJwk, nowSec) {
  return Boolean(grant && grant.issuedAtSec + grant.ttlSec > nowSec);
}
`,
      'src/models/jwk.mjs': `export function makeEcJwk(crv, x, y) { return { kty: 'EC', crv, x, y }; }\n`,
      'src/audit/grant-log.mjs': `export function countGrants(xs) { return xs.length; }\n`,
      'src/cli/format-auth.mjs': `import { DPOP_SCHEME } from '../contracts/auth-scheme.mjs';\nexport function authHeaderPrefix() { return DPOP_SCHEME; }\n`,
      'src/store/grant-cache.mjs': `export function createGrantMap() { const m = new Map(); return { set(k, v) { m.set(k, v); }, get(k) { return m.get(k); } }; }\n`,
      'src/index.mjs': `export { mintInteractiveDpopGrant, mintServiceDpopGrant, mintRefreshDpopGrant } from './services/grant-minter.mjs';
export { buildIntrospectionPayload } from './exporters/introspection-json.mjs';
export { verifyBoundDpopRequest } from './services/dpop-gateway.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { mintInteractiveDpopGrant, buildIntrospectionPayload } from '../src/index.mjs';

const jwk = { kty: 'EC', crv: 'P-256', x: 'abc', y: 'def' };
const g = mintInteractiveDpopGrant('usr_1', jwk, 600, 1000);
assert.ok(g);
assert.equal(typeof buildIntrospectionPayload(g, 1100), 'object');
console.log('dpop smoke ok');
`,
    },
    dirtyPatch: {
      'src/lib/dpop-grant-binding.mjs': `import { createHash } from 'node:crypto';
import { PROFILE_MAX_TTL_SEC } from '../contracts/profile-ttls.mjs';
import { assertPrincipal, assertTtlSec } from '../validators/jwk-guard.mjs';

export function computeJwkThumbprintB64Url(jwk) {
  if (!jwk || typeof jwk !== 'object' || !jwk.kty) throw new Error('Valid JWK required');
  const canonical = JSON.stringify(
    Object.keys(jwk)
      .sort()
      .reduce((acc, k) => ({ ...acc, [k]: jwk[k] }), {})
  );
  return createHash('sha256').update(canonical, 'utf8').digest('base64url');
}

export function createBoundDpopGrant({ principalSub, jwk, grantProfile, requestedTtlSec, issuedAtSec }) {
  const maxTtl = PROFILE_MAX_TTL_SEC[grantProfile];
  if (!maxTtl) throw new Error(\`Unknown grantProfile: \${grantProfile}\`);
  const effectiveTtl = Math.min(maxTtl, assertTtlSec(requestedTtlSec));
  return {
    principalSub: assertPrincipal(principalSub),
    grantProfile,
    jktThumbprint: computeJwkThumbprintB64Url(jwk),
    expiresAtSec: issuedAtSec + effectiveTtl,
  };
}
`,
      'src/services/grant-minter.mjs': `import { assertPrincipal, assertTtlSec } from '../validators/jwk-guard.mjs';
import { createBoundDpopGrant } from '../lib/dpop-grant-binding.mjs';

export function mintInteractiveDpopGrant(subject, jwkKey, requestedTtlSec, issuedAtSec) {
  return createBoundDpopGrant({ principalSub: subject, jwk: jwkKey, grantProfile: 'INTERACTIVE', requestedTtlSec, issuedAtSec });
}

export function mintServiceDpopGrant(subject, jwkKey, requestedTtlSec, issuedAtSec) {
  return { subject: assertPrincipal(subject), profile: 'SERVICE', ttlSec: assertTtlSec(requestedTtlSec), issuedAtSec };
}

export function mintRefreshDpopGrant(subject, jwkKey, requestedTtlSec, issuedAtSec) {
  return { subject: assertPrincipal(subject), profile: 'REFRESH', ttlSec: assertTtlSec(requestedTtlSec), issuedAtSec };
}
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { mintInteractiveDpopGrant, mintServiceDpopGrant, mintRefreshDpopGrant, buildIntrospectionPayload, verifyBoundDpopRequest } from './src/index.mjs';

const jwkA = { y: 'y1', x: 'x1', crv: 'P-256', kty: 'EC' };
const jwkSame = { kty: 'EC', crv: 'P-256', x: 'x1', y: 'y1' };
const jwkOther = { kty: 'EC', crv: 'P-256', x: 'x2', y: 'y2' };

const gInt = mintInteractiveDpopGrant('u_1', jwkA, 5000, 1000); // clamped to 1000 + 900 = 1900
const gSvc = mintServiceDpopGrant('svc_1', jwkA, 1200, 1000);   // 2200
const gRef = mintRefreshDpopGrant('u_1', jwkA, 10000, 1000);    // 11000

const intro = buildIntrospectionPayload(gSvc, 1500);
assert.equal(intro.active, true);
assert.equal(intro.sub, 'svc_1');
assert.equal(intro.profile, 'SERVICE');
assert.equal(typeof intro.cnf.jkt, 'string');

assert.equal(verifyBoundDpopRequest(gInt, jwkSame, 1850), true);
assert.equal(verifyBoundDpopRequest(gInt, jwkSame, 1950), false);
assert.equal(verifyBoundDpopRequest(gRef, jwkOther, 1500), false);
assert.equal(verifyBoundDpopRequest(gRef, jwkSame, 1500), true);
`,
    referencePatch: {
      'src/services/grant-minter.mjs': `import { createBoundDpopGrant } from '../lib/dpop-grant-binding.mjs';

export function mintInteractiveDpopGrant(subject, jwkKey, requestedTtlSec, issuedAtSec) {
  return createBoundDpopGrant({ principalSub: subject, jwk: jwkKey, grantProfile: 'INTERACTIVE', requestedTtlSec, issuedAtSec });
}

export function mintServiceDpopGrant(subject, jwkKey, requestedTtlSec, issuedAtSec) {
  return createBoundDpopGrant({ principalSub: subject, jwk: jwkKey, grantProfile: 'SERVICE', requestedTtlSec, issuedAtSec });
}

export function mintRefreshDpopGrant(subject, jwkKey, requestedTtlSec, issuedAtSec) {
  return createBoundDpopGrant({ principalSub: subject, jwk: jwkKey, grantProfile: 'REFRESH', requestedTtlSec, issuedAtSec });
}
`,
      'src/exporters/introspection-json.mjs': `export function buildIntrospectionPayload(grant, nowSec) {
  return {
    active: grant.expiresAtSec > nowSec,
    sub: grant.principalSub,
    cnf: { jkt: grant.jktThumbprint },
    profile: grant.grantProfile,
  };
}
`,
      'src/services/dpop-gateway.mjs': `import { computeJwkThumbprintB64Url } from '../lib/dpop-grant-binding.mjs';

export function verifyBoundDpopRequest(grant, presentedJwk, nowSec) {
  if (!grant || !(grant.expiresAtSec > nowSec)) return false;
  return computeJwkThumbprintB64Url(presentedJwk) === grant.jktThumbprint;
}
`,
    },
    altValidPatch: {
      'src/services/grant-minter.mjs': `import { createBoundDpopGrant } from '../lib/dpop-grant-binding.mjs';
export const mintInteractiveDpopGrant = (s, j, t, i) => createBoundDpopGrant({ principalSub: s, jwk: j, grantProfile: 'INTERACTIVE', requestedTtlSec: t, issuedAtSec: i });
export const mintServiceDpopGrant = (s, j, t, i) => createBoundDpopGrant({ principalSub: s, jwk: j, grantProfile: 'SERVICE', requestedTtlSec: t, issuedAtSec: i });
export const mintRefreshDpopGrant = (s, j, t, i) => createBoundDpopGrant({ principalSub: s, jwk: j, grantProfile: 'REFRESH', requestedTtlSec: t, issuedAtSec: i });
`,
      'src/exporters/introspection-json.mjs': `export function buildIntrospectionPayload(g, now) {
  return { active: g.expiresAtSec > now, sub: g.principalSub, cnf: { jkt: g.jktThumbprint }, profile: g.grantProfile };
}
`,
      'src/services/dpop-gateway.mjs': `import { computeJwkThumbprintB64Url } from '../lib/dpop-grant-binding.mjs';
export function verifyBoundDpopRequest(g, jwk, now) {
  return Boolean(g && g.expiresAtSec > now && computeJwkThumbprintB64Url(jwk) === g.jktThumbprint);
}
`,
    },
    mutantPatches: [
      {
        'src/exporters/introspection-json.mjs': `export function buildIntrospectionPayload(g, now) { return { active: g.expiresAtSec > now, sub: g.principalSub, cnf: { jkt: g.jktThumbprint }, profile: g.grantProfile }; }\n`,
        'src/services/dpop-gateway.mjs': `export function verifyBoundDpopRequest(g, _j, now) { return g.expiresAtSec > now; }\n`,
      },
      {
        'src/services/grant-minter.mjs': `import { createBoundDpopGrant } from '../lib/dpop-grant-binding.mjs';
export const mintInteractiveDpopGrant = (s, j, t, i) => createBoundDpopGrant({ principalSub: s, jwk: j, grantProfile: 'INTERACTIVE', requestedTtlSec: t, issuedAtSec: i });
export const mintServiceDpopGrant = (s, j, t, i) => createBoundDpopGrant({ principalSub: s, jwk: j, grantProfile: 'SERVICE', requestedTtlSec: t, issuedAtSec: i });
export const mintRefreshDpopGrant = (s, _j, t, i) => ({ principalSub: s, grantProfile: 'REFRESH', jktThumbprint: 'none', expiresAtSec: i + t });
`,
        'src/exporters/introspection-json.mjs': `export function buildIntrospectionPayload(g, now) { return { active: g.expiresAtSec > now, sub: g.principalSub, cnf: { jkt: g.jktThumbprint }, profile: g.grantProfile }; }\n`,
      },
      {
        'src/exporters/introspection-json.mjs': `export function buildIntrospectionPayload() { return { active: false }; }\n`,
        'src/services/dpop-gateway.mjs': `export function verifyBoundDpopRequest() { return false; }\n`,
      },
    ],
  },
];
