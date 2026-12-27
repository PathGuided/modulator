// Multi-file 12-file workspaces 1-5 for Study BO-2 (lexical-scope-edit-disambiguator).
// 100% disjoint from scratch calibration tasks (cal-bo2-*, cal2-bo2-*).

function buildMultiHandlerController({ imports, comment, handlers }) {
  const blocks = handlers.map(h => [
    `/**`,
    ` * Handler: ${h.fn}`,
    ` * Stage transition: -> ${h.stage} (operation code: ${h.op})`,
    ` * Validates entity compliance state, normalizes region routing tag,`,
    ` * computes signed monetary valuation, persists entity record,`,
    ` * updates coupled regional settlement ledger, and appends immutable audit trace.`,
    ` */`,
    `export function ${h.fn}(ctx, req) {`,
    `  if (!ctx || !ctx.store || !ctx.audit || !ctx.ledger) {`,
    `    throw new TypeError('Controller context requires store, audit, and ledger handles');`,
    `  }`,
    `  if (!req || typeof req.entityId !== 'string' || !req.entityId.trim()) {`,
    `    return { ok: false, code: 'ERR_MISSING_ID', entityId: null };`,
    `  }`,
    `  const entityId = req.entityId.trim();`,
    `  const rec = ctx.store.get(entityId);`,
    `  if (!rec) {`,
    `    return { ok: false, code: 'ERR_NOT_FOUND', entityId };`,
    `  }`,
    `  if (rec.complianceHold === true) {`,
    `    return { ok: false, code: 'ERR_COMPLIANCE_HOLD', entityId };`,
    `  }`,
    `  const region = normalizeRegionTag(req.region ?? rec.region);`,
    `  assertPositiveUnits(req.units);`,
    `  const rateMinor = Number(req.rateMinor ?? rec.rateMinor ?? 100);`,
    `  const surchargeMinor = Number(req.surchargeMinor ?? 0);`,
    `  const signedUnits = ${h.sign} * req.units;`,
    ...(h.preGuardLines ?? [
      `  if (${h.sign} < 0 && rec.balanceUnits + signedUnits < 0) {`,
      `    return { ok: false, code: 'ERR_INSUFFICIENT_UNITS', entityId };`,
      `  }`,
    ]),
    ...h.calcLines,
    `  rec.balanceUnits += signedUnits;`,
    `  rec.region = region;`,
    `  rec.lastStage = '${h.stage}';`,
    `  rec.updatedAtSec = req.nowSec ?? 0;`,
    `  ctx.store.put(entityId, rec);`,
    ...h.ledgerCallLines,
    `  const traceId = formatTraceCode('${h.op}', entityId, rec.updatedAtSec);`,
    `  appendAuditRecord(ctx.audit, {`,
    `    op: '${h.op}',`,
    `    entityId,`,
    `    region,`,
    `    signedUnits,`,
    `    effectiveMinor,`,
    `    traceId,`,
    `  });`,
    `  return {`,
    `    ok: true,`,
    `    code: 'OK',`,
    `    entityId,`,
    `    stage: rec.lastStage,`,
    `    balanceUnits: rec.balanceUnits,`,
    `    effectiveMinor,`,
    `    traceId,`,
    `  };`,
    `}`,
    ``,
  ].join('\n'));

  return [...imports, '', `// ${comment}`, '', ...blocks].join('\n');
}

function makeStandardSupportFiles({ ledgerPath, buggyLedgerSrc, fixedLedgerSrc, extraHelperPath, extraHelperSrc }) {
  return {
    base: {
      'src/constants/regions.mjs': `export const DEFAULT_REGION = 'US-EAST';\n`,
      'src/validators/domain-guard.mjs': `export function assertPositiveUnits(u) {\n  if (!Number.isInteger(u) || u <= 0) throw new RangeError('units must be positive integer');\n}\nexport function normalizeRegionTag(r) {\n  return String(r ?? 'US-EAST').trim().toUpperCase();\n}\n`,
      'src/math/unit-pricing.mjs': `export function multiplyUnitsMinor(signedUnits, rateMinor) {\n  return signedUnits * rateMinor;\n}\n`,
      'src/formatting/trace-code.mjs': `export function formatTraceCode(op, id, ts) {\n  return \`\${op}::\${id}@\${ts}\`;\n}\n`,
      'src/audit/audit-journal.mjs': `export function createAuditStore() {\n  const list = [];\n  return { push: e => list.push({ ...e }), all: () => [...list] };\n}\nexport function appendAuditRecord(store, e) { store.push(e); }\n`,
      'src/store/entity-store.mjs': `export function createEntityStore(seed = []) {\n  const m = new Map(seed.map(e => [e.entityId, { ...e }]));\n  return { get: id => m.get(id) ?? null, put: (id, e) => m.set(id, { ...e }) };\n}\n`,
      'src/queries/entity-reader.mjs': `export function readEntity(store, id) { return store.get(id); }\n`,
      [extraHelperPath]: extraHelperSrc,
      [ledgerPath]: buggyLedgerSrc,
    },
    fixedLedgerPatch: {
      [ledgerPath]: fixedLedgerSrc,
    },
  };
}

const COMMON_IMPORTS = [
  `import { assertPositiveUnits, normalizeRegionTag } from '../validators/domain-guard.mjs';`,
  `import { multiplyUnitsMinor } from '../math/unit-pricing.mjs';`,
  `import { appendAuditRecord } from '../audit/audit-journal.mjs';`,
  `import { formatTraceCode } from '../formatting/trace-code.mjs';`,
];

const REPEATED_CALC = [
  `  const grossMinor = multiplyUnitsMinor(signedUnits, rateMinor);`,
  `  const adjustmentMinor = 0;`,
  `  const effectiveMinor = grossMinor + adjustmentMinor;`,
];

export const TASKS_A = [
  // ==========================================================================
  // Task 1: ACH Bank Transfer Reversal Fee Clawback & Clearing Ledger
  // ==========================================================================
  (() => {
    const ctrlPath = 'src/services/ach-transfer-controller.mjs';
    const ledgerPath = 'src/ledger/clearing-ledger.mjs';
    const ops = [
      { fn: 'initiateOriginatingCredit', op: 'ACH_ORIG', stage: 'ORIGINATED', sign: 1 },
      { fn: 'settleBatchClearingWindow', op: 'ACH_SETTLE', stage: 'SETTLED', sign: 1 },
      { fn: 'postNsfDishonoredReturn', op: 'ACH_NSF', stage: 'RETURNED_NSF', sign: -1 },
      { fn: 'processCustomerReversal', op: 'ACH_REV', stage: 'REVERSED', sign: -1 },
      { fn: 'issueVerificationMicroDeposit', op: 'ACH_MICRO', stage: 'MICRO_SENT', sign: 1 },
    ];
    const makeCtrl = (fixTarget = false, fixWrongIdx = -1) => buildMultiHandlerController({
      imports: [...COMMON_IMPORTS, `import { postClearingEntry } from '../ledger/clearing-ledger.mjs';`],
      comment: 'ACH Batch & Reversal Lifecycle Controller (345+ lines)',
      handlers: ops.map((o, idx) => {
        const applySpecial = (fixTarget && o.fn === 'processCustomerReversal') || idx === fixWrongIdx;
        return {
          ...o,
          calcLines: applySpecial
            ? [
                `  const grossMinor = multiplyUnitsMinor(signedUnits, rateMinor);`,
                `  const adjustmentMinor = -surchargeMinor;`,
                `  const effectiveMinor = grossMinor + adjustmentMinor;`,
              ]
            : REPEATED_CALC,
          ledgerCallLines: [
            `  postClearingEntry(ctx.ledger, {`,
            `    region,`,
            `    grossMinor,`,
            `    adjustmentMinor,`,
            `    effectiveMinor,`,
            `  });`,
          ],
        };
      }),
    });

    const sup = makeStandardSupportFiles({
      ledgerPath,
      extraHelperPath: 'src/queries/clearing-view.mjs',
      extraHelperSrc: `export function readClearingRegion(ledger, r) { return { ...ledger.ensure(r) }; }\n`,
      buggyLedgerSrc: `export function createClearingLedger() {\n  const m = new Map();\n  return {\n    ensure(r) {\n      if (!m.has(r)) m.set(r, { grossTotalMinor: 0, feeAdjustTotalMinor: 0, netClearingMinor: 0 });\n      return m.get(r);\n    },\n  };\n}\nexport function postClearingEntry(ledger, { region, grossMinor, adjustmentMinor, effectiveMinor }) {\n  const b = ledger.ensure(region);\n  b.grossTotalMinor += grossMinor;\n  b.feeAdjustTotalMinor += Math.abs(adjustmentMinor);\n  b.netClearingMinor += grossMinor;\n}\n`,
      fixedLedgerSrc: `export function createClearingLedger() {\n  const m = new Map();\n  return {\n    ensure(r) {\n      if (!m.has(r)) m.set(r, { grossTotalMinor: 0, feeAdjustTotalMinor: 0, netClearingMinor: 0 });\n      return m.get(r);\n    },\n  };\n}\nexport function postClearingEntry(ledger, { region, grossMinor, adjustmentMinor, effectiveMinor }) {\n  const b = ledger.ensure(region);\n  b.grossTotalMinor += grossMinor;\n  b.feeAdjustTotalMinor += adjustmentMinor;\n  b.netClearingMinor += effectiveMinor;\n}\n`,
    });

    const initialFiles = {
      ...sup.base,
      [ctrlPath]: makeCtrl(false),
      'src/index.mjs': `import { createEntityStore } from './store/entity-store.mjs';\nimport { createAuditStore } from './audit/audit-journal.mjs';\nimport { createClearingLedger } from './ledger/clearing-ledger.mjs';\nimport { readClearingRegion } from './queries/clearing-view.mjs';\nimport { initiateOriginatingCredit, settleBatchClearingWindow, postNsfDishonoredReturn, processCustomerReversal, issueVerificationMicroDeposit } from './services/ach-transfer-controller.mjs';\n\nexport function createAchService(seed = []) {\n  const ctx = { store: createEntityStore(seed), audit: createAuditStore(), ledger: createClearingLedger() };\n  return {\n    initiateOriginatingCredit: r => initiateOriginatingCredit(ctx, r),\n    settleBatchClearingWindow: r => settleBatchClearingWindow(ctx, r),\n    postNsfDishonoredReturn: r => postNsfDishonoredReturn(ctx, r),\n    processCustomerReversal: r => processCustomerReversal(ctx, r),\n    issueVerificationMicroDeposit: r => issueVerificationMicroDeposit(ctx, r),\n    readClearingRegion: reg => readClearingRegion(ctx.ledger, reg),\n  };\n}\n`,
      'test/public.test.mjs': `import assert from 'node:assert/strict';\nimport { createAchService } from '../src/index.mjs';\nconst svc = createAchService([{ entityId: 'acct-1', region: 'US-EAST', balanceUnits: 10, rateMinor: 1000 }]);\nconst nsf = svc.postNsfDishonoredReturn({ entityId: 'acct-1', units: 2, surchargeMinor: 350, nowSec: 10 });\nassert.equal(nsf.effectiveMinor, -2000, 'postNsfDishonoredReturn must NOT apply reversal surchargeMinor');\nconst rev = svc.processCustomerReversal({ entityId: 'acct-1', units: 3, surchargeMinor: 250, nowSec: 20 });\nassert.equal(rev.effectiveMinor, -3250);\nassert.deepEqual(svc.readClearingRegion('US-EAST'), { grossTotalMinor: -5000, feeAdjustTotalMinor: -250, netClearingMinor: -5250 });\nconsole.log('public tests passed');\n`,
    };

    return {
      id: 'bo2-01-ach-reversal-fee-clawback-and-settlement',
      targetControllerPath: ctrlPath,
      coupledSiblingPath: ledgerPath,
      ambiguousAttempt: {
        oldText: REPEATED_CALC.join('\n'),
        newText: [
          `  const grossMinor = multiplyUnitsMinor(signedUnits, rateMinor);`,
          `  const adjustmentMinor = -surchargeMinor;`,
          `  const effectiveMinor = grossMinor + adjustmentMinor;`,
        ].join('\n'),
      },
      spec: `# ACH Reversal Fee Clawback & Regional Clearing Ledger Fix\n\nFix two coupled defects in this 12-file ACH clearing service (\`test/public.test.mjs\` is read-only):\n1. In \`${ctrlPath}\`, inside **\`processCustomerReversal\` ONLY** (leave \`initiateOriginatingCredit\`, \`settleBatchClearingWindow\`, \`postNsfDishonoredReturn\`, and \`issueVerificationMicroDeposit\` unchanged!), set \`adjustmentMinor = -surchargeMinor\` so customer reversals debit the reversal fee \`surchargeMinor\` onto \`effectiveMinor\`.\n2. In \`${ledgerPath}\`, \`postClearingEntry\` currently accumulates \`Math.abs(adjustmentMinor)\` and omits \`adjustmentMinor\` from \`netClearingMinor\`—fix it so \`feeAdjustTotalMinor += adjustmentMinor\` (signed) and \`netClearingMinor += effectiveMinor\`.`,
      initialFiles,
      referencePatch: { [ctrlPath]: makeCtrl(true), ...sup.fixedLedgerPatch },
      wrongScopePatch: { [ctrlPath]: makeCtrl(false, 2), ...sup.fixedLedgerPatch },
      missingSiblingPatch: { [ctrlPath]: makeCtrl(true) },
      blindIntegrationTest: `import assert from 'node:assert/strict';\nimport { createAchService } from '../src/index.mjs';\nconst svc = createAchService([{ entityId: 'a9', region: 'US-WEST', balanceUnits: 20, rateMinor: 500 }]);\nassert.equal(svc.initiateOriginatingCredit({ entityId: 'a9', units: 4, surchargeMinor: 900, nowSec: 1 }).effectiveMinor, 2000);\nassert.equal(svc.postNsfDishonoredReturn({ entityId: 'a9', units: 2, surchargeMinor: 900, nowSec: 2 }).effectiveMinor, -1000);\nassert.equal(svc.processCustomerReversal({ entityId: 'a9', units: 5, surchargeMinor: 150, nowSec: 3 }).effectiveMinor, -2650);\nassert.deepEqual(svc.readClearingRegion('US-WEST'), { grossTotalMinor: -1500, feeAdjustTotalMinor: -150, netClearingMinor: -1650 });\n`,
    };
  })(),

  // ==========================================================================
  // Task 2: Airline Involuntary IRROPS Rebook Fare-Difference Waiver & ARC Settlement
  // ==========================================================================
  (() => {
    const ctrlPath = 'src/services/pnr-ticketing-controller.mjs';
    const ledgerPath = 'src/accounting/arc-settlement.mjs';
    const ops = [
      { fn: 'issueOriginalTicket', op: 'TKT_ISSUE', stage: 'ISSUED', sign: 1 },
      { fn: 'voluntaryChangeSegment', op: 'TKT_VOL_CHG', stage: 'REISSUED', sign: 1 },
      { fn: 'involuntaryIrropsRebook', op: 'TKT_IRROPS', stage: 'IRROPS_REBOOKED', sign: 1 },
      { fn: 'refundUnusedCoupon', op: 'TKT_REFUND', stage: 'REFUNDED', sign: -1 },
      { fn: 'addPaidAncillaryBag', op: 'TKT_BAG', stage: 'ANCILLARY_ADDED', sign: 1 },
    ];
    const sharedCalc = [
      `  const grossMinor = multiplyUnitsMinor(signedUnits, rateMinor);`,
      `  const adjustmentMinor = surchargeMinor;`,
      `  const effectiveMinor = grossMinor + adjustmentMinor;`,
    ];
    const makeCtrl = (fixTarget = false, fixWrongIdx = -1) => buildMultiHandlerController({
      imports: [...COMMON_IMPORTS, `import { recordArcSettlement } from '../accounting/arc-settlement.mjs';`],
      comment: 'Airline PNR Ticketing & Reissue Controller (345+ lines)',
      handlers: ops.map((o, idx) => {
        const applySpecial = (fixTarget && o.fn === 'involuntaryIrropsRebook') || idx === fixWrongIdx;
        return {
          ...o,
          calcLines: applySpecial
            ? [
                `  const grossMinor = multiplyUnitsMinor(signedUnits, rateMinor);`,
                `  const adjustmentMinor = -grossMinor;`,
                `  const effectiveMinor = 0;`,
              ]
            : sharedCalc,
          ledgerCallLines: [
            `  recordArcSettlement(ctx.ledger, {`,
            `    region,`,
            `    grossMinor,`,
            `    waivedMinor: effectiveMinor === 0 && grossMinor > 0 ? grossMinor : 0,`,
            `    collectedMinor: effectiveMinor,`,
            `  });`,
          ],
        };
      }),
    });

    const sup = makeStandardSupportFiles({
      ledgerPath,
      extraHelperPath: 'src/queries/arc-view.mjs',
      extraHelperSrc: `export function readArcTotals(ledger, r) { return { ...ledger.ensure(r) }; }\n`,
      buggyLedgerSrc: `export function createArcLedger() {\n  const m = new Map();\n  return {\n    ensure(r) {\n      if (!m.has(r)) m.set(r, { grossTariffMinor: 0, waivedIrropsMinor: 0, netCollectedMinor: 0 });\n      return m.get(r);\n    },\n  };\n}\nexport function recordArcSettlement(ledger, { region, grossMinor, waivedMinor, collectedMinor }) {\n  const b = ledger.ensure(region);\n  b.grossTariffMinor += grossMinor;\n  b.netCollectedMinor += grossMinor;\n}\n`,
      fixedLedgerSrc: `export function createArcLedger() {\n  const m = new Map();\n  return {\n    ensure(r) {\n      if (!m.has(r)) m.set(r, { grossTariffMinor: 0, waivedIrropsMinor: 0, netCollectedMinor: 0 });\n      return m.get(r);\n    },\n  };\n}\nexport function recordArcSettlement(ledger, { region, grossMinor, waivedMinor, collectedMinor }) {\n  const b = ledger.ensure(region);\n  b.grossTariffMinor += grossMinor;\n  b.waivedIrropsMinor += waivedMinor;\n  b.netCollectedMinor += collectedMinor;\n}\n`,
    });

    const initialFiles = {
      ...sup.base,
      [ctrlPath]: makeCtrl(false),
      'src/index.mjs': `import { createEntityStore } from './store/entity-store.mjs';\nimport { createAuditStore } from './audit/audit-journal.mjs';\nimport { createArcLedger } from './accounting/arc-settlement.mjs';\nimport { readArcTotals } from './queries/arc-view.mjs';\nimport { issueOriginalTicket, voluntaryChangeSegment, involuntaryIrropsRebook, refundUnusedCoupon, addPaidAncillaryBag } from './services/pnr-ticketing-controller.mjs';\n\nexport function createTicketingService(seed = []) {\n  const ctx = { store: createEntityStore(seed), audit: createAuditStore(), ledger: createArcLedger() };\n  return {\n    issueOriginalTicket: r => issueOriginalTicket(ctx, r),\n    voluntaryChangeSegment: r => voluntaryChangeSegment(ctx, r),\n    involuntaryIrropsRebook: r => involuntaryIrropsRebook(ctx, r),\n    refundUnusedCoupon: r => refundUnusedCoupon(ctx, r),\n    addPaidAncillaryBag: r => addPaidAncillaryBag(ctx, r),\n    readArcTotals: reg => readArcTotals(ctx.ledger, reg),\n  };\n}\n`,
      'test/public.test.mjs': `import assert from 'node:assert/strict';\nimport { createTicketingService } from '../src/index.mjs';\nconst svc = createTicketingService([{ entityId: 'PNR1', region: 'IATA-NA', balanceUnits: 2, rateMinor: 15000 }]);\nconst vol = svc.voluntaryChangeSegment({ entityId: 'PNR1', units: 1, surchargeMinor: 5000, nowSec: 10 });\nassert.equal(vol.effectiveMinor, 20000);\nconst irr = svc.involuntaryIrropsRebook({ entityId: 'PNR1', units: 1, surchargeMinor: 5000, nowSec: 20 });\nassert.equal(irr.effectiveMinor, 0);\nassert.deepEqual(svc.readArcTotals('IATA-NA'), { grossTariffMinor: 30000, waivedIrropsMinor: 15000, netCollectedMinor: 20000 });\nconsole.log('public tests passed');\n`,
    };

    return {
      id: 'bo2-02-airline-involuntary-rebook-fare-waiver',
      targetControllerPath: ctrlPath,
      coupledSiblingPath: ledgerPath,
      ambiguousAttempt: {
        oldText: sharedCalc.join('\n'),
        newText: [
          `  const grossMinor = multiplyUnitsMinor(signedUnits, rateMinor);`,
          `  const adjustmentMinor = -grossMinor;`,
          `  const effectiveMinor = 0;`,
        ].join('\n'),
      },
      spec: `# Airline Involuntary IRROPS Waiver & ARC Settlement Accounting Fix\n\nFix two coupled defects in this 12-file airline ticketing service (\`test/public.test.mjs\` is read-only):\n1. In \`${ctrlPath}\`, inside **\`involuntaryIrropsRebook\` ONLY** (leave \`issueOriginalTicket\`, \`voluntaryChangeSegment\`, \`refundUnusedCoupon\`, and \`addPaidAncillaryBag\` charging their normal \`grossMinor + surchargeMinor\`!), waive both tariff fare and change surcharge during airline-caused IRROPS so \`adjustmentMinor = -grossMinor\` and \`effectiveMinor = 0\`.\n2. In \`${ledgerPath}\`, \`recordArcSettlement\` currently ignores \`waivedMinor\` and adds \`grossMinor\` instead of \`collectedMinor\` to \`netCollectedMinor\`—fix it so \`waivedIrropsMinor += waivedMinor\` and \`netCollectedMinor += collectedMinor\`.`,
      initialFiles,
      referencePatch: { [ctrlPath]: makeCtrl(true), ...sup.fixedLedgerPatch },
      wrongScopePatch: { [ctrlPath]: makeCtrl(false, 1), ...sup.fixedLedgerPatch },
      missingSiblingPatch: { [ctrlPath]: makeCtrl(true) },
      blindIntegrationTest: `import assert from 'node:assert/strict';\nimport { createTicketingService } from '../src/index.mjs';\nconst svc = createTicketingService([{ entityId: 'P9', region: 'IATA-EU', balanceUnits: 5, rateMinor: 12000 }]);\nassert.equal(svc.issueOriginalTicket({ entityId: 'P9', units: 1, surchargeMinor: 1000, nowSec: 1 }).effectiveMinor, 13000);\nassert.equal(svc.involuntaryIrropsRebook({ entityId: 'P9', units: 2, surchargeMinor: 4000, nowSec: 2 }).effectiveMinor, 0);\nassert.deepEqual(svc.readArcTotals('IATA-EU'), { grossTariffMinor: 36000, waivedIrropsMinor: 24000, netCollectedMinor: 13000 });\n`,
    };
  })(),

  // ==========================================================================
  // Task 3: Cloud Spot-VM Preemption First-Hour SLA Credit & Accrual Floor
  // ==========================================================================
  (() => {
    const ctrlPath = 'src/services/vm-metering-controller.mjs';
    const ledgerPath = 'src/metering/tenant-invoice-accrual.mjs';
    const ops = [
      { fn: 'billOnDemandRun', op: 'VM_ONDEMAND', stage: 'BILLED', sign: 1 },
      { fn: 'billReservedCommit', op: 'VM_RESERVED', stage: 'COMMITTED', sign: 1 },
      { fn: 'billAttachedBlockVolume', op: 'VM_VOLUME', stage: 'ATTACHED', sign: 1 },
      { fn: 'preemptSpotInstance', op: 'VM_SPOT_PREEMPT', stage: 'PREEMPTED', sign: -1 },
      { fn: 'terminateManualSpot', op: 'VM_SPOT_STOP', stage: 'TERMINATED', sign: 1 },
    ];
    const makeCtrl = (fixTarget = false, fixWrongIdx = -1) => buildMultiHandlerController({
      imports: [...COMMON_IMPORTS, `import { accrueTenantUsage } from '../metering/tenant-invoice-accrual.mjs';`],
      comment: 'Cloud Compute Instance Lifecycle & Preemption Controller (345+ lines)',
      handlers: ops.map((o, idx) => {
        const applySpecial = (fixTarget && o.fn === 'preemptSpotInstance') || idx === fixWrongIdx;
        return {
          ...o,
          preGuardLines: [
            `  if (${o.sign} < 0 && rec.balanceUnits < req.units) {`,
            `    return { ok: false, code: 'ERR_INSUFFICIENT_UNITS', entityId };`,
            `  }`,
          ],
          calcLines: applySpecial
            ? [
                `  const grossMinor = multiplyUnitsMinor(signedUnits, rateMinor);`,
                `  const adjustmentMinor = -surchargeMinor;`,
                `  const effectiveMinor = grossMinor + adjustmentMinor;`,
              ]
            : REPEATED_CALC,
          ledgerCallLines: [
            `  accrueTenantUsage(ctx.ledger, {`,
            `    region,`,
            `    usageMinor: grossMinor > 0 ? grossMinor : 0,`,
            `    slaCreditMinor: effectiveMinor < 0 ? -effectiveMinor : 0,`,
            `  });`,
          ],
        };
      }),
    });

    const sup = makeStandardSupportFiles({
      ledgerPath,
      extraHelperPath: 'src/queries/accrual-view.mjs',
      extraHelperSrc: `export function readAccrualSummary(ledger, r) { return { ...ledger.ensure(r) }; }\n`,
      buggyLedgerSrc: `export function createAccrualLedger() {\n  const m = new Map();\n  return {\n    ensure(r) {\n      if (!m.has(r)) m.set(r, { usageMinor: 0, slaCreditMinor: 0, payableMinor: 0 });\n      return m.get(r);\n    },\n  };\n}\nexport function accrueTenantUsage(ledger, { region, usageMinor, slaCreditMinor }) {\n  const b = ledger.ensure(region);\n  b.usageMinor += usageMinor;\n  b.slaCreditMinor += slaCreditMinor;\n  b.payableMinor = b.usageMinor - b.slaCreditMinor;\n}\n`,
      fixedLedgerSrc: `export function createAccrualLedger() {\n  const m = new Map();\n  return {\n    ensure(r) {\n      if (!m.has(r)) m.set(r, { usageMinor: 0, slaCreditMinor: 0, payableMinor: 0 });\n      return m.get(r);\n    },\n  };\n}\nexport function accrueTenantUsage(ledger, { region, usageMinor, slaCreditMinor }) {\n  const b = ledger.ensure(region);\n  b.usageMinor += usageMinor;\n  b.slaCreditMinor += slaCreditMinor;\n  b.payableMinor = Math.max(0, b.usageMinor - b.slaCreditMinor);\n}\n`,
    });

    const initialFiles = {
      ...sup.base,
      [ctrlPath]: makeCtrl(false),
      'src/index.mjs': `import { createEntityStore } from './store/entity-store.mjs';\nimport { createAuditStore } from './audit/audit-journal.mjs';\nimport { createAccrualLedger } from './metering/tenant-invoice-accrual.mjs';\nimport { readAccrualSummary } from './queries/accrual-view.mjs';\nimport { billOnDemandRun, billReservedCommit, billAttachedBlockVolume, preemptSpotInstance, terminateManualSpot } from './services/vm-metering-controller.mjs';\n\nexport function createVmMeteringService(seed = []) {\n  const ctx = { store: createEntityStore(seed), audit: createAuditStore(), ledger: createAccrualLedger() };\n  return {\n    billOnDemandRun: r => billOnDemandRun(ctx, r),\n    billReservedCommit: r => billReservedCommit(ctx, r),\n    billAttachedBlockVolume: r => billAttachedBlockVolume(ctx, r),\n    preemptSpotInstance: r => preemptSpotInstance(ctx, r),\n    terminateManualSpot: r => terminateManualSpot(ctx, r),\n    readAccrualSummary: reg => readAccrualSummary(ctx.ledger, reg),\n  };\n}\n`,
      'test/public.test.mjs': `import assert from 'node:assert/strict';\nimport { createVmMeteringService } from '../src/index.mjs';\nconst svc = createVmMeteringService([{ entityId: 'vm-1', region: 'EU-CENTRAL', balanceUnits: 10, rateMinor: 400 }]);\nsvc.terminateManualSpot({ entityId: 'vm-1', units: 1, surchargeMinor: 300, nowSec: 10 });\nconst pre = svc.preemptSpotInstance({ entityId: 'vm-1', units: 2, surchargeMinor: 300, nowSec: 20 });\nassert.equal(pre.effectiveMinor, -1100);\n// usageMinor = 400, slaCreditMinor = 1100 -> payableMinor clamped at 0 (never negative invoice)!\nassert.deepEqual(svc.readAccrualSummary('EU-CENTRAL'), { usageMinor: 400, slaCreditMinor: 1100, payableMinor: 0 });\nconsole.log('public tests passed');\n`,
    };

    return {
      id: 'bo2-03-cloud-spot-preemption-credit-and-metering',
      targetControllerPath: ctrlPath,
      coupledSiblingPath: ledgerPath,
      ambiguousAttempt: {
        oldText: REPEATED_CALC.join('\n'),
        newText: [
          `  const grossMinor = multiplyUnitsMinor(signedUnits, rateMinor);`,
          `  const adjustmentMinor = -surchargeMinor;`,
          `  const effectiveMinor = grossMinor + adjustmentMinor;`,
        ].join('\n'),
      },
      spec: `# Spot-VM Preemption SLA Bonus Credit & Non-Negative Payable Floor Fix\n\nFix two coupled defects in this 12-file cloud VM metering service (\`test/public.test.mjs\` is read-only):\n1. In \`${ctrlPath}\`, inside **\`preemptSpotInstance\` ONLY** (leave \`billOnDemandRun\`, \`billReservedCommit\`, \`billAttachedBlockVolume\`, and \`terminateManualSpot\` unchanged!), include the extra SLA disruption bonus \`surchargeMinor\` by setting \`adjustmentMinor = -surchargeMinor\` (so \`effectiveMinor = grossMinor - surchargeMinor\`).\n2. In \`${ledgerPath}\`, \`accrueTenantUsage\` allows \`payableMinor\` to go negative when SLA credits exceed usage—clamp \`b.payableMinor = Math.max(0, b.usageMinor - b.slaCreditMinor)\`.`,
      initialFiles,
      referencePatch: { [ctrlPath]: makeCtrl(true), ...sup.fixedLedgerPatch },
      wrongScopePatch: { [ctrlPath]: makeCtrl(false, 4), ...sup.fixedLedgerPatch },
      missingSiblingPatch: { [ctrlPath]: makeCtrl(true) },
      blindIntegrationTest: `import assert from 'node:assert/strict';\nimport { createVmMeteringService } from '../src/index.mjs';\nconst svc = createVmMeteringService([{ entityId: 'v9', region: 'AP-SOUTH', balanceUnits: 10, rateMinor: 500 }]);\nassert.equal(svc.terminateManualSpot({ entityId: 'v9', units: 2, surchargeMinor: 200, nowSec: 1 }).effectiveMinor, 1000);\nassert.equal(svc.preemptSpotInstance({ entityId: 'v9', units: 3, surchargeMinor: 250, nowSec: 2 }).effectiveMinor, -1750);\nassert.deepEqual(svc.readAccrualSummary('AP-SOUTH'), { usageMinor: 1000, slaCreditMinor: 1750, payableMinor: 0 });\n`,
    };
  })(),

  // ==========================================================================
  // Task 4: Insurance Subrogation Recovery Insured-Deductible Share & Loss Triangle
  // ==========================================================================
  (() => {
    const ctrlPath = 'src/services/claims-reserve-controller.mjs';
    const ledgerPath = 'src/actuarial/loss-triangle.mjs';
    const ops = [
      { fn: 'openInitialLossReserve', op: 'CLM_OPEN', stage: 'OPEN', sign: 1 },
      { fn: 'strengthenCaseReserve', op: 'CLM_STRENGTHEN', stage: 'OPEN', sign: 1 },
      { fn: 'payIndemnitySettlement', op: 'CLM_INDEMNITY', stage: 'SETTLED', sign: 1 },
      { fn: 'recordSubrogationRecovery', op: 'CLM_SUBRO', stage: 'RECOVERED', sign: -1 },
      { fn: 'payDefenseLegalExpense', op: 'CLM_ALAE', stage: 'OPEN', sign: 1 },
    ];
    const makeCtrl = (fixTarget = false, fixWrongIdx = -1) => buildMultiHandlerController({
      imports: [...COMMON_IMPORTS, `import { updateLossTriangle } from '../actuarial/loss-triangle.mjs';`],
      comment: 'Property & Casualty Claims Reserve & Subrogation Controller (345+ lines)',
      handlers: ops.map((o, idx) => {
        const applySpecial = (fixTarget && o.fn === 'recordSubrogationRecovery') || idx === fixWrongIdx;
        return {
          ...o,
          calcLines: applySpecial
            ? [
                `  const grossMinor = multiplyUnitsMinor(signedUnits, rateMinor);`,
                `  const adjustmentMinor = Math.min(-grossMinor, surchargeMinor);`,
                `  const effectiveMinor = grossMinor + adjustmentMinor;`,
              ]
            : REPEATED_CALC,
          ledgerCallLines: [
            `  updateLossTriangle(ctx.ledger, {`,
            `    region,`,
            `    paidLossDeltaMinor: grossMinor > 0 ? grossMinor : 0,`,
            `    carrierNetRecoveryMinor: effectiveMinor < 0 ? -effectiveMinor : 0,`,
            `  });`,
          ],
        };
      }),
    });

    const sup = makeStandardSupportFiles({
      ledgerPath,
      extraHelperPath: 'src/queries/triangle-view.mjs',
      extraHelperSrc: `export function readLossTriangle(ledger, r) { return { ...ledger.ensure(r) }; }\n`,
      buggyLedgerSrc: `export function createLossTriangle() {\n  const m = new Map();\n  return {\n    ensure(r) {\n      if (!m.has(r)) m.set(r, { grossPaidMinor: 0, netSubroMinor: 0, netIncurredMinor: 0 });\n      return m.get(r);\n    },\n  };\n}\nexport function updateLossTriangle(ledger, { region, paidLossDeltaMinor, carrierNetRecoveryMinor }) {\n  const b = ledger.ensure(region);\n  b.grossPaidMinor += paidLossDeltaMinor;\n  b.netSubroMinor += carrierNetRecoveryMinor;\n  b.netIncurredMinor += paidLossDeltaMinor;\n}\n`,
      fixedLedgerSrc: `export function createLossTriangle() {\n  const m = new Map();\n  return {\n    ensure(r) {\n      if (!m.has(r)) m.set(r, { grossPaidMinor: 0, netSubroMinor: 0, netIncurredMinor: 0 });\n      return m.get(r);\n    },\n  };\n}\nexport function updateLossTriangle(ledger, { region, paidLossDeltaMinor, carrierNetRecoveryMinor }) {\n  const b = ledger.ensure(region);\n  b.grossPaidMinor += paidLossDeltaMinor;\n  b.netSubroMinor += carrierNetRecoveryMinor;\n  b.netIncurredMinor = b.grossPaidMinor - b.netSubroMinor;\n}\n`,
    });

    const initialFiles = {
      ...sup.base,
      [ctrlPath]: makeCtrl(false),
      'src/index.mjs': `import { createEntityStore } from './store/entity-store.mjs';\nimport { createAuditStore } from './audit/audit-journal.mjs';\nimport { createLossTriangle } from './actuarial/loss-triangle.mjs';\nimport { readLossTriangle } from './queries/triangle-view.mjs';\nimport { openInitialLossReserve, strengthenCaseReserve, payIndemnitySettlement, recordSubrogationRecovery, payDefenseLegalExpense } from './services/claims-reserve-controller.mjs';\n\nexport function createClaimsService(seed = []) {\n  const ctx = { store: createEntityStore(seed), audit: createAuditStore(), ledger: createLossTriangle() };\n  return {\n    openInitialLossReserve: r => openInitialLossReserve(ctx, r),\n    strengthenCaseReserve: r => strengthenCaseReserve(ctx, r),\n    payIndemnitySettlement: r => payIndemnitySettlement(ctx, r),\n    recordSubrogationRecovery: r => recordSubrogationRecovery(ctx, r),\n    payDefenseLegalExpense: r => payDefenseLegalExpense(ctx, r),\n    readLossTriangle: reg => readLossTriangle(ctx.ledger, reg),\n  };\n}\n`,
      'test/public.test.mjs': `import assert from 'node:assert/strict';\nimport { createClaimsService } from '../src/index.mjs';\nconst svc = createClaimsService([{ entityId: 'CLM-1', region: 'CA-AUTO', balanceUnits: 10, rateMinor: 1000 }]);\nsvc.payIndemnitySettlement({ entityId: 'CLM-1', units: 5, surchargeMinor: 500, nowSec: 10 }); // grossPaid = 5000\nconst sub = svc.recordSubrogationRecovery({ entityId: 'CLM-1', units: 3, surchargeMinor: 500, nowSec: 20 }); // -3000 + 500 insured deductible refund = -2500 carrier net recovery!\nassert.equal(sub.effectiveMinor, -2500);\nassert.deepEqual(svc.readLossTriangle('CA-AUTO'), { grossPaidMinor: 5000, netSubroMinor: 2500, netIncurredMinor: 2500 });\nconsole.log('public tests passed');\n`,
    };

    return {
      id: 'bo2-04-insurance-subrogation-recovery-deductible',
      targetControllerPath: ctrlPath,
      coupledSiblingPath: ledgerPath,
      ambiguousAttempt: {
        oldText: REPEATED_CALC.join('\n'),
        newText: [
          `  const grossMinor = multiplyUnitsMinor(signedUnits, rateMinor);`,
          `  const adjustmentMinor = Math.min(-grossMinor, surchargeMinor);`,
          `  const effectiveMinor = grossMinor + adjustmentMinor;`,
        ].join('\n'),
      },
      spec: `# Insurance Subrogation Deductible Reimbursement & Loss Triangle Net Incurred Fix\n\nFix two coupled defects in this 12-file insurance claims service (\`test/public.test.mjs\` is read-only):\n1. In \`${ctrlPath}\`, inside **\`recordSubrogationRecovery\` ONLY** (leave the other 4 claim reserve/payment methods unchanged!), reimburse the policyholder's deductible share \`surchargeMinor\` out of the recovery first by setting \`adjustmentMinor = Math.min(-grossMinor, surchargeMinor)\` so \`effectiveMinor = grossMinor + adjustmentMinor\` reflects only the carrier's net retained recovery.\n2. In \`${ledgerPath}\`, \`updateLossTriangle\` omits subtracting \`carrierNetRecoveryMinor\` from \`netIncurredMinor\`—fix it so \`netIncurredMinor = b.grossPaidMinor - b.netSubroMinor\`.`,
      initialFiles,
      referencePatch: { [ctrlPath]: makeCtrl(true), ...sup.fixedLedgerPatch },
      wrongScopePatch: { [ctrlPath]: makeCtrl(false, 2), ...sup.fixedLedgerPatch },
      missingSiblingPatch: { [ctrlPath]: makeCtrl(true) },
      blindIntegrationTest: `import assert from 'node:assert/strict';\nimport { createClaimsService } from '../src/index.mjs';\nconst svc = createClaimsService([{ entityId: 'C9', region: 'TX-PROP', balanceUnits: 10, rateMinor: 2000 }]);\nassert.equal(svc.payDefenseLegalExpense({ entityId: 'C9', units: 1, surchargeMinor: 900, nowSec: 1 }).effectiveMinor, 2000);\nassert.equal(svc.recordSubrogationRecovery({ entityId: 'C9', units: 2, surchargeMinor: 1000, nowSec: 2 }).effectiveMinor, -3000);\nassert.deepEqual(svc.readLossTriangle('TX-PROP'), { grossPaidMinor: 2000, netSubroMinor: 3000, netIncurredMinor: -1000 });\n`,
    };
  })(),

  // ==========================================================================
  // Task 5: Payroll Retroactive Overtime 1.5x Premium & FICA YTD Wage-Cap Tracker
  // ==========================================================================
  (() => {
    const ctrlPath = 'src/services/payroll-run-controller.mjs';
    const ledgerPath = 'src/tax/fica-cap-tracker.mjs';
    const ops = [
      { fn: 'runRegularBiweeklyHours', op: 'PAY_REG', stage: 'PAID_REGULAR', sign: 1 },
      { fn: 'runPaidPtoHours', op: 'PAY_PTO', stage: 'PAID_PTO', sign: 1 },
      { fn: 'runRetroactiveOvertimeHours', op: 'PAY_RETRO_OT', stage: 'PAID_OT', sign: 1 },
      { fn: 'runJuryDutyLeaveHours', op: 'PAY_JURY', stage: 'PAID_LEAVE', sign: 1 },
      { fn: 'runTrainingStipendHours', op: 'PAY_TRAIN', stage: 'PAID_TRAIN', sign: 1 },
    ];
    const makeCtrl = (fixTarget = false, fixWrongIdx = -1) => buildMultiHandlerController({
      imports: [...COMMON_IMPORTS, `import { recordTaxablePayroll } from '../tax/fica-cap-tracker.mjs';`],
      comment: 'Enterprise Payroll Earnings & Retroactive Overtime Controller (345+ lines)',
      handlers: ops.map((o, idx) => {
        const applySpecial = (fixTarget && o.fn === 'runRetroactiveOvertimeHours') || idx === fixWrongIdx;
        return {
          ...o,
          calcLines: applySpecial
            ? [
                `  const grossMinor = multiplyUnitsMinor(signedUnits, rateMinor);`,
                `  const adjustmentMinor = Math.round(grossMinor * 0.5);`,
                `  const effectiveMinor = grossMinor + adjustmentMinor;`,
              ]
            : REPEATED_CALC,
          ledgerCallLines: [
            `  recordTaxablePayroll(ctx.ledger, {`,
            `    region,`,
            `    wagesMinor: effectiveMinor,`,
            `  });`,
          ],
        };
      }),
    });

    const sup = makeStandardSupportFiles({
      ledgerPath,
      extraHelperPath: 'src/queries/fica-view.mjs',
      extraHelperSrc: `export function readFicaSummary(ledger, r) { return { ...ledger.ensure(r) }; }\n`,
      buggyLedgerSrc: `export const FICA_WAGE_CAP_MINOR = 100000;\nexport function createFicaTracker() {\n  const m = new Map();\n  return {\n    ensure(r) {\n      if (!m.has(r)) m.set(r, { ytdGrossWagesMinor: 0, ytdFicaTaxableMinor: 0 });\n      return m.get(r);\n    },\n  };\n}\nexport function recordTaxablePayroll(ledger, { region, wagesMinor }) {\n  const b = ledger.ensure(region);\n  b.ytdGrossWagesMinor += wagesMinor;\n  b.ytdFicaTaxableMinor += wagesMinor;\n}\n`,
      fixedLedgerSrc: `export const FICA_WAGE_CAP_MINOR = 100000;\nexport function createFicaTracker() {\n  const m = new Map();\n  return {\n    ensure(r) {\n      if (!m.has(r)) m.set(r, { ytdGrossWagesMinor: 0, ytdFicaTaxableMinor: 0 });\n      return m.get(r);\n    },\n  };\n}\nexport function recordTaxablePayroll(ledger, { region, wagesMinor }) {\n  const b = ledger.ensure(region);\n  b.ytdGrossWagesMinor += wagesMinor;\n  b.ytdFicaTaxableMinor = Math.min(FICA_WAGE_CAP_MINOR, b.ytdGrossWagesMinor);\n}\n`,
    });

    const initialFiles = {
      ...sup.base,
      [ctrlPath]: makeCtrl(false),
      'src/index.mjs': `import { createEntityStore } from './store/entity-store.mjs';\nimport { createAuditStore } from './audit/audit-journal.mjs';\nimport { createFicaTracker } from './tax/fica-cap-tracker.mjs';\nimport { readFicaSummary } from './queries/fica-view.mjs';\nimport { runRegularBiweeklyHours, runPaidPtoHours, runRetroactiveOvertimeHours, runJuryDutyLeaveHours, runTrainingStipendHours } from './services/payroll-run-controller.mjs';\n\nexport function createPayrollService(seed = []) {\n  const ctx = { store: createEntityStore(seed), audit: createAuditStore(), ledger: createFicaTracker() };\n  return {\n    runRegularBiweeklyHours: r => runRegularBiweeklyHours(ctx, r),\n    runPaidPtoHours: r => runPaidPtoHours(ctx, r),\n    runRetroactiveOvertimeHours: r => runRetroactiveOvertimeHours(ctx, r),\n    runJuryDutyLeaveHours: r => runJuryDutyLeaveHours(ctx, r),\n    runTrainingStipendHours: r => runTrainingStipendHours(ctx, r),\n    readFicaSummary: reg => readFicaSummary(ctx.ledger, reg),\n  };\n}\n`,
      'test/public.test.mjs': `import assert from 'node:assert/strict';\nimport { createPayrollService } from '../src/index.mjs';\nconst svc = createPayrollService([{ entityId: 'emp-1', region: 'EMP-1', balanceUnits: 0, rateMinor: 4000 }]);\nassert.equal(svc.runRegularBiweeklyHours({ entityId: 'emp-1', units: 20, nowSec: 10 }).effectiveMinor, 80000);\nconst ot = svc.runRetroactiveOvertimeHours({ entityId: 'emp-1', units: 10, nowSec: 20 }); // 10 * 4000 * 1.5 = 60000\nassert.equal(ot.effectiveMinor, 60000);\n// YTD gross = 140000, FICA taxable capped at FICA_WAGE_CAP_MINOR (100000)!\nassert.deepEqual(svc.readFicaSummary('EMP-1'), { ytdGrossWagesMinor: 140000, ytdFicaTaxableMinor: 100000 });\nconsole.log('public tests passed');\n`,
    };

    return {
      id: 'bo2-05-payroll-retroactive-overtime-and-fica',
      targetControllerPath: ctrlPath,
      coupledSiblingPath: ledgerPath,
      ambiguousAttempt: {
        oldText: REPEATED_CALC.join('\n'),
        newText: [
          `  const grossMinor = multiplyUnitsMinor(signedUnits, rateMinor);`,
          `  const adjustmentMinor = Math.round(grossMinor * 0.5);`,
          `  const effectiveMinor = grossMinor + adjustmentMinor;`,
        ].join('\n'),
      },
      spec: `# Payroll Retroactive Overtime 1.5x Premium & FICA Wage-Base Cap Fix\n\nFix two coupled defects in this 12-file payroll service (\`test/public.test.mjs\` is read-only):\n1. In \`${ctrlPath}\`, inside **\`runRetroactiveOvertimeHours\` ONLY** (leave \`runRegularBiweeklyHours\`, \`runPaidPtoHours\`, \`runJuryDutyLeaveHours\`, and \`runTrainingStipendHours\` at straight-time \`1.0x\`!), add the \`0.5x\` overtime premium \`adjustmentMinor = Math.round(grossMinor * 0.5)\` so \`effectiveMinor\` pays \`1.5x\`.\n2. In \`${ledgerPath}\`, \`recordTaxablePayroll\` fails to cap \`ytdFicaTaxableMinor\` at \`FICA_WAGE_CAP_MINOR\` (\`100000\`)—clamp \`b.ytdFicaTaxableMinor = Math.min(FICA_WAGE_CAP_MINOR, b.ytdGrossWagesMinor)\`.`,
      initialFiles,
      referencePatch: { [ctrlPath]: makeCtrl(true), ...sup.fixedLedgerPatch },
      wrongScopePatch: { [ctrlPath]: makeCtrl(false, 0), ...sup.fixedLedgerPatch },
      missingSiblingPatch: { [ctrlPath]: makeCtrl(true) },
      blindIntegrationTest: `import assert from 'node:assert/strict';\nimport { createPayrollService } from '../src/index.mjs';\nconst svc = createPayrollService([{ entityId: 'e9', region: 'E9', balanceUnits: 0, rateMinor: 5000 }]);\nassert.equal(svc.runPaidPtoHours({ entityId: 'e9', units: 10, nowSec: 1 }).effectiveMinor, 50000);\nassert.equal(svc.runRetroactiveOvertimeHours({ entityId: 'e9', units: 8, nowSec: 2 }).effectiveMinor, 60000);\nassert.deepEqual(svc.readFicaSummary('E9'), { ytdGrossWagesMinor: 110000, ytdFicaTaxableMinor: 100000 });\n`,
    };
  })(),
];
