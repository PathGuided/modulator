// Multi-file 12-file workspaces 6-10 for Study BO-2 (lexical-scope-edit-disambiguator).
// 100% disjoint from scratch calibration tasks.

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

export const TASKS_B = [
  // ==========================================================================
  // Task 6: CDN Surrogate-Tag Soft Purge Stale-While-Revalidate Retention & Tag Index
  // ==========================================================================
  (() => {
    const ctrlPath = 'src/services/cdn-cache-controller.mjs';
    const ledgerPath = 'src/indexers/tag-directory.mjs';
    const ops = [
      { fn: 'ingestOriginAsset', op: 'CDN_INGEST', stage: 'FRESH', sign: 1 },
      { fn: 'refreshConditional304', op: 'CDN_304', stage: 'FRESH', sign: 1 },
      { fn: 'softPurgeSurrogateTag', op: 'CDN_SOFT_PURGE', stage: 'STALE_REVALIDATE', sign: -1 },
      { fn: 'hardBanLegalTakedown', op: 'CDN_HARD_BAN', stage: 'PURGED', sign: -1 },
      { fn: 'promotePrefetchWarm', op: 'CDN_WARM', stage: 'FRESH', sign: 1 },
    ];
    const makeCtrl = (fixTarget = false, fixWrongIdx = -1) => buildMultiHandlerController({
      imports: [...COMMON_IMPORTS, `import { updatePopBandwidthStats } from '../indexers/tag-directory.mjs';`],
      comment: 'Edge CDN Cache Lifecycle & Surrogate-Tag Purge Controller (345+ lines)',
      handlers: ops.map((o, idx) => {
        const applySpecial = (fixTarget && o.fn === 'softPurgeSurrogateTag') || idx === fixWrongIdx;
        return {
          ...o,
          calcLines: applySpecial
            ? [
                `  const grossMinor = multiplyUnitsMinor(signedUnits, rateMinor);`,
                `  const adjustmentMinor = surchargeMinor;`,
                `  const effectiveMinor = grossMinor + adjustmentMinor;`,
              ]
            : REPEATED_CALC,
          ledgerCallLines: [
            `  updatePopBandwidthStats(ctx.ledger, {`,
            `    region,`,
            `    deltaBytes: effectiveMinor,`,
            `    softGraceBytes: adjustmentMinor > 0 ? adjustmentMinor : 0,`,
            `  });`,
          ],
        };
      }),
    });

    const sup = makeStandardSupportFiles({
      ledgerPath,
      extraHelperPath: 'src/queries/pop-view.mjs',
      extraHelperSrc: `export function readPopStats(ledger, r) { return { ...ledger.ensure(r) }; }\n`,
      buggyLedgerSrc: `export function createPopDirectory() {\n  const m = new Map();\n  return {\n    ensure(r) {\n      if (!m.has(r)) m.set(r, { liveCachedBytes: 0, softStaleBytes: 0 });\n      return m.get(r);\n    },\n  };\n}\nexport function updatePopBandwidthStats(ledger, { region, deltaBytes, softGraceBytes }) {\n  const b = ledger.ensure(region);\n  b.liveCachedBytes += deltaBytes - softGraceBytes;\n}\n`,
      fixedLedgerSrc: `export function createPopDirectory() {\n  const m = new Map();\n  return {\n    ensure(r) {\n      if (!m.has(r)) m.set(r, { liveCachedBytes: 0, softStaleBytes: 0 });\n      return m.get(r);\n    },\n  };\n}\nexport function updatePopBandwidthStats(ledger, { region, deltaBytes, softGraceBytes }) {\n  const b = ledger.ensure(region);\n  b.liveCachedBytes += deltaBytes;\n  b.softStaleBytes += softGraceBytes;\n}\n`,
    });

    const initialFiles = {
      ...sup.base,
      [ctrlPath]: makeCtrl(false),
      'src/index.mjs': `import { createEntityStore } from './store/entity-store.mjs';\nimport { createAuditStore } from './audit/audit-journal.mjs';\nimport { createPopDirectory } from './indexers/tag-directory.mjs';\nimport { readPopStats } from './queries/pop-view.mjs';\nimport { ingestOriginAsset, refreshConditional304, softPurgeSurrogateTag, hardBanLegalTakedown, promotePrefetchWarm } from './services/cdn-cache-controller.mjs';\n\nexport function createCdnCacheService(seed = []) {\n  const ctx = { store: createEntityStore(seed), audit: createAuditStore(), ledger: createPopDirectory() };\n  return {\n    ingestOriginAsset: r => ingestOriginAsset(ctx, r),\n    refreshConditional304: r => refreshConditional304(ctx, r),\n    softPurgeSurrogateTag: r => softPurgeSurrogateTag(ctx, r),\n    hardBanLegalTakedown: r => hardBanLegalTakedown(ctx, r),\n    promotePrefetchWarm: r => promotePrefetchWarm(ctx, r),\n    readPopStats: reg => readPopStats(ctx.ledger, reg),\n  };\n}\n`,
      'test/public.test.mjs': `import assert from 'node:assert/strict';\nimport { createCdnCacheService } from '../src/index.mjs';\nconst svc = createCdnCacheService([{ entityId: 'obj-1', region: 'POP-SFO', balanceUnits: 10, rateMinor: 1000 }]);\nsvc.ingestOriginAsset({ entityId: 'obj-1', units: 5, surchargeMinor: 400, nowSec: 10 }); // +5000\n// hardBanLegalTakedown must NOT retain stale-while-revalidate grace bytes!\nassert.equal(svc.hardBanLegalTakedown({ entityId: 'obj-1', units: 2, surchargeMinor: 400, nowSec: 20 }).effectiveMinor, -2000);\nconst soft = svc.softPurgeSurrogateTag({ entityId: 'obj-1', units: 3, surchargeMinor: 400, nowSec: 30 }); // -3000 + 400 retained SWR = -2600\nassert.equal(soft.effectiveMinor, -2600);\nassert.deepEqual(svc.readPopStats('POP-SFO'), { liveCachedBytes: 400, softStaleBytes: 400 });\nconsole.log('public tests passed');\n`,
    };

    return {
      id: 'bo2-06-cdn-purge-surrogate-stale-while-revalidate',
      targetControllerPath: ctrlPath,
      coupledSiblingPath: ledgerPath,
      ambiguousAttempt: {
        oldText: REPEATED_CALC.join('\n'),
        newText: [
          `  const grossMinor = multiplyUnitsMinor(signedUnits, rateMinor);`,
          `  const adjustmentMinor = surchargeMinor;`,
          `  const effectiveMinor = grossMinor + adjustmentMinor;`,
        ].join('\n'),
      },
      spec: `# CDN Soft-Purge Stale-While-Revalidate Retention & POP Directory Fix\n\nFix two coupled defects in this 12-file CDN cache service (\`test/public.test.mjs\` is read-only):\n1. In \`${ctrlPath}\`, inside **\`softPurgeSurrogateTag\` ONLY** (do NOT retain grace bytes in \`hardBanLegalTakedown\` or alter the 3 ingest/warm methods!), retain \`surchargeMinor\` stale-while-revalidate buffer bytes by setting \`adjustmentMinor = surchargeMinor\`.\n2. In \`${ledgerPath}\`, \`updatePopBandwidthStats\` subtracts \`softGraceBytes\` from \`liveCachedBytes\` and never records \`softStaleBytes\`—fix it so \`b.liveCachedBytes += deltaBytes\` and \`b.softStaleBytes += softGraceBytes\`.`,
      initialFiles,
      referencePatch: { [ctrlPath]: makeCtrl(true), ...sup.fixedLedgerPatch },
      wrongScopePatch: { [ctrlPath]: makeCtrl(false, 3), ...sup.fixedLedgerPatch },
      missingSiblingPatch: { [ctrlPath]: makeCtrl(true) },
      blindIntegrationTest: `import assert from 'node:assert/strict';\nimport { createCdnCacheService } from '../src/index.mjs';\nconst svc = createCdnCacheService([{ entityId: 'o9', region: 'POP-FRA', balanceUnits: 10, rateMinor: 2000 }]);\nsvc.ingestOriginAsset({ entityId: 'o9', units: 4, surchargeMinor: 500, nowSec: 1 });\nassert.equal(svc.hardBanLegalTakedown({ entityId: 'o9', units: 1, surchargeMinor: 500, nowSec: 2 }).effectiveMinor, -2000);\nassert.equal(svc.softPurgeSurrogateTag({ entityId: 'o9', units: 2, surchargeMinor: 600, nowSec: 3 }).effectiveMinor, -3400);\nassert.deepEqual(svc.readPopStats('POP-FRA'), { liveCachedBytes: 2600, softStaleBytes: 600 });\n`,
    };
  })(),

  // ==========================================================================
  // Task 7: Smart-Grid Demand Curtailment Peak Scarcity Rebate & ISO Balancing Account
  // ==========================================================================
  (() => {
    const ctrlPath = 'src/services/der-dispatch-controller.mjs';
    const ledgerPath = 'src/ledger/iso-balancing-account.mjs';
    const ops = [
      { fn: 'meterBaselineConsumption', op: 'GRID_LOAD', stage: 'METERED', sign: 1 },
      { fn: 'settleRooftopSolarExport', op: 'GRID_SOLAR', stage: 'EXPORTED', sign: -1 },
      { fn: 'settleBatteryArbitrage', op: 'GRID_BATT', stage: 'DISCHARGED', sign: -1 },
      { fn: 'settleDemandCurtailmentEvent', op: 'GRID_DR', stage: 'CURTAILED', sign: -1 },
      { fn: 'billStandbyCapacityCharge', op: 'GRID_STANDBY', stage: 'BILLED', sign: 1 },
    ];
    const makeCtrl = (fixTarget = false, fixWrongIdx = -1) => buildMultiHandlerController({
      imports: [...COMMON_IMPORTS, `import { postIsoSettlement } from '../ledger/iso-balancing-account.mjs';`],
      comment: 'Smart-Grid DER & Demand-Response Settlement Controller (345+ lines)',
      handlers: ops.map((o, idx) => {
        const applySpecial = (fixTarget && o.fn === 'settleDemandCurtailmentEvent') || idx === fixWrongIdx;
        return {
          ...o,
          calcLines: applySpecial
            ? [
                `  const grossMinor = multiplyUnitsMinor(signedUnits, rateMinor);`,
                `  const adjustmentMinor = grossMinor - surchargeMinor;`,
                `  const effectiveMinor = grossMinor + adjustmentMinor;`,
              ]
            : REPEATED_CALC,
          ledgerCallLines: [
            `  postIsoSettlement(ctx.ledger, {`,
            `    region,`,
            `    loadChargesMinor: effectiveMinor > 0 ? effectiveMinor : 0,`,
            `    rebateCreditsMinor: effectiveMinor < 0 ? -effectiveMinor : 0,`,
            `  });`,
          ],
        };
      }),
    });

    const sup = makeStandardSupportFiles({
      ledgerPath,
      extraHelperPath: 'src/queries/iso-view.mjs',
      extraHelperSrc: `export function readIsoAccount(ledger, r) { return { ...ledger.ensure(r) }; }\n`,
      buggyLedgerSrc: `export function createIsoLedger() {\n  const m = new Map();\n  return {\n    ensure(r) {\n      if (!m.has(r)) m.set(r, { totalLoadChargesMinor: 0, totalRebatesMinor: 0, netCustomerBillMinor: 0 });\n      return m.get(r);\n    },\n  };\n}\nexport function postIsoSettlement(ledger, { region, loadChargesMinor, rebateCreditsMinor }) {\n  const b = ledger.ensure(region);\n  b.totalLoadChargesMinor += loadChargesMinor;\n  b.totalRebatesMinor += rebateCreditsMinor;\n  b.netCustomerBillMinor += loadChargesMinor + rebateCreditsMinor;\n}\n`,
      fixedLedgerSrc: `export function createIsoLedger() {\n  const m = new Map();\n  return {\n    ensure(r) {\n      if (!m.has(r)) m.set(r, { totalLoadChargesMinor: 0, totalRebatesMinor: 0, netCustomerBillMinor: 0 });\n      return m.get(r);\n    },\n  };\n}\nexport function postIsoSettlement(ledger, { region, loadChargesMinor, rebateCreditsMinor }) {\n  const b = ledger.ensure(region);\n  b.totalLoadChargesMinor += loadChargesMinor;\n  b.totalRebatesMinor += rebateCreditsMinor;\n  b.netCustomerBillMinor = b.totalLoadChargesMinor - b.totalRebatesMinor;\n}\n`,
    });

    const initialFiles = {
      ...sup.base,
      [ctrlPath]: makeCtrl(false),
      'src/index.mjs': `import { createEntityStore } from './store/entity-store.mjs';\nimport { createAuditStore } from './audit/audit-journal.mjs';\nimport { createIsoLedger } from './ledger/iso-balancing-account.mjs';\nimport { readIsoAccount } from './queries/iso-view.mjs';\nimport { meterBaselineConsumption, settleRooftopSolarExport, settleBatteryArbitrage, settleDemandCurtailmentEvent, billStandbyCapacityCharge } from './services/der-dispatch-controller.mjs';\n\nexport function createGridDispatchService(seed = []) {\n  const ctx = { store: createEntityStore(seed), audit: createAuditStore(), ledger: createIsoLedger() };\n  return {\n    meterBaselineConsumption: r => meterBaselineConsumption(ctx, r),\n    settleRooftopSolarExport: r => settleRooftopSolarExport(ctx, r),\n    settleBatteryArbitrage: r => settleBatteryArbitrage(ctx, r),\n    settleDemandCurtailmentEvent: r => settleDemandCurtailmentEvent(ctx, r),\n    billStandbyCapacityCharge: r => billStandbyCapacityCharge(ctx, r),\n    readIsoAccount: reg => readIsoAccount(ctx.ledger, reg),\n  };\n}\n`,
      'test/public.test.mjs': `import assert from 'node:assert/strict';\nimport { createGridDispatchService } from '../src/index.mjs';\nconst svc = createGridDispatchService([{ entityId: 'site-1', region: 'ERCOT-N', balanceUnits: 20, rateMinor: 300 }]);\nsvc.meterBaselineConsumption({ entityId: 'site-1', units: 10, surchargeMinor: 200, nowSec: 10 }); // +3000\nassert.equal(svc.settleRooftopSolarExport({ entityId: 'site-1', units: 2, surchargeMinor: 200, nowSec: 20 }).effectiveMinor, -600);\n// Demand curtailment doubles scarcity credit (2x grossMinor) plus extra scarcity bonus surchargeMinor: -1200 + (-1200 - 200) = -2600!\nconst dr = svc.settleDemandCurtailmentEvent({ entityId: 'site-1', units: 4, surchargeMinor: 200, nowSec: 30 });\nassert.equal(dr.effectiveMinor, -2600);\nassert.deepEqual(svc.readIsoAccount('ERCOT-N'), { totalLoadChargesMinor: 3000, totalRebatesMinor: 3200, netCustomerBillMinor: -200 });\nconsole.log('public tests passed');\n`,
    };

    return {
      id: 'bo2-07-energy-grid-curtailment-rebate-settlement',
      targetControllerPath: ctrlPath,
      coupledSiblingPath: ledgerPath,
      ambiguousAttempt: {
        oldText: REPEATED_CALC.join('\n'),
        newText: [
          `  const grossMinor = multiplyUnitsMinor(signedUnits, rateMinor);`,
          `  const adjustmentMinor = grossMinor - surchargeMinor;`,
          `  const effectiveMinor = grossMinor + adjustmentMinor;`,
        ].join('\n'),
      },
      spec: `# Smart-Grid Demand Curtailment Scarcity Multiplier & ISO Net Bill Fix\n\nFix two coupled defects in this 12-file smart-grid DER settlement service (\`test/public.test.mjs\` is read-only):\n1. In \`${ctrlPath}\`, inside **\`settleDemandCurtailmentEvent\` ONLY** (leave \`settleRooftopSolarExport\`, \`settleBatteryArbitrage\`, and the 2 load/standby handlers at standard \`1.0x\`!), apply the \`2x\` peak scarcity credit plus dispatch bonus \`surchargeMinor\` by setting \`adjustmentMinor = grossMinor - surchargeMinor\`.\n2. In \`${ledgerPath}\`, \`postIsoSettlement\` adds \`rebateCreditsMinor\` onto \`netCustomerBillMinor\` instead of subtracting rebates—fix it so \`b.netCustomerBillMinor = b.totalLoadChargesMinor - b.totalRebatesMinor\`.`,
      initialFiles,
      referencePatch: { [ctrlPath]: makeCtrl(true), ...sup.fixedLedgerPatch },
      wrongScopePatch: { [ctrlPath]: makeCtrl(false, 1), ...sup.fixedLedgerPatch },
      missingSiblingPatch: { [ctrlPath]: makeCtrl(true) },
      blindIntegrationTest: `import assert from 'node:assert/strict';\nimport { createGridDispatchService } from '../src/index.mjs';\nconst svc = createGridDispatchService([{ entityId: 's9', region: 'CAISO', balanceUnits: 30, rateMinor: 500 }]);\nassert.equal(svc.settleBatteryArbitrage({ entityId: 's9', units: 2, surchargeMinor: 100, nowSec: 1 }).effectiveMinor, -1000);\nassert.equal(svc.settleDemandCurtailmentEvent({ entityId: 's9', units: 3, surchargeMinor: 400, nowSec: 2 }).effectiveMinor, -3400);\nassert.deepEqual(svc.readIsoAccount('CAISO'), { totalLoadChargesMinor: 0, totalRebatesMinor: 4400, netCustomerBillMinor: -4400 });\n`,
    };
  })(),

  // ==========================================================================
  // Task 8: Clinical Trial Emergency Unblinding Kit Lock & Pharmacovigilance SAE Queue
  // ==========================================================================
  (() => {
    const ctrlPath = 'src/services/clinical-edc-controller.mjs';
    const ledgerPath = 'src/safety/pharmacovigilance-queue.mjs';
    const ops = [
      { fn: 'enrollScreenedSubject', op: 'EDC_ENROLL', stage: 'ENROLLED', sign: 1 },
      { fn: 'dispenseBlindedKit', op: 'EDC_DISPENSE', stage: 'BLINDED_ACTIVE', sign: -1 },
      { fn: 'logRoutineVisitVitals', op: 'EDC_VISIT', stage: 'BLINDED_ACTIVE', sign: 1 },
      { fn: 'triggerEmergencyUnblinding', op: 'EDC_UNBLIND', stage: 'UNBLINDED', sign: -1 },
      { fn: 'completeEndOfStudyVisit', op: 'EDC_EXIT', stage: 'COMPLETED', sign: 1 },
    ];
    const makeCtrl = (fixTarget = false, fixWrongIdx = -1) => buildMultiHandlerController({
      imports: [...COMMON_IMPORTS, `import { enqueueSafetyReview } from '../safety/pharmacovigilance-queue.mjs';`],
      comment: 'Clinical Trial EDC Randomization & Unblinding Controller (345+ lines)',
      handlers: ops.map((o, idx) => {
        const applySpecial = (fixTarget && o.fn === 'triggerEmergencyUnblinding') || idx === fixWrongIdx;
        return {
          ...o,
          calcLines: applySpecial
            ? [
                `  const grossMinor = multiplyUnitsMinor(signedUnits, rateMinor);`,
                `  const adjustmentMinor = surchargeMinor;`,
                `  const effectiveMinor = grossMinor + adjustmentMinor;`,
                `  rec.complianceHold = true;`,
              ]
            : REPEATED_CALC,
          ledgerCallLines: [
            `  enqueueSafetyReview(ctx.ledger, {`,
            `    region,`,
            `    isUrgentUnblind: rec.complianceHold === true,`,
            `    severityScore: adjustmentMinor,`,
            `  });`,
          ],
        };
      }),
    });

    const sup = makeStandardSupportFiles({
      ledgerPath,
      extraHelperPath: 'src/queries/safety-view.mjs',
      extraHelperSrc: `export function readSafetyQueue(ledger, r) { return { ...ledger.ensure(r) }; }\n`,
      buggyLedgerSrc: `export function createSafetyQueue() {\n  const m = new Map();\n  return {\n    ensure(r) {\n      if (!m.has(r)) m.set(r, { routineEvents: 0, urgentUnblindEvents: 0, maxSeverityScore: 0 });\n      return m.get(r);\n    },\n  };\n}\nexport function enqueueSafetyReview(ledger, { region, isUrgentUnblind, severityScore }) {\n  const b = ledger.ensure(region);\n  b.routineEvents += 1;\n}\n`,
      fixedLedgerSrc: `export function createSafetyQueue() {\n  const m = new Map();\n  return {\n    ensure(r) {\n      if (!m.has(r)) m.set(r, { routineEvents: 0, urgentUnblindEvents: 0, maxSeverityScore: 0 });\n      return m.get(r);\n    },\n  };\n}\nexport function enqueueSafetyReview(ledger, { region, isUrgentUnblind, severityScore }) {\n  const b = ledger.ensure(region);\n  if (isUrgentUnblind) b.urgentUnblindEvents += 1;\n  else b.routineEvents += 1;\n  b.maxSeverityScore = Math.max(b.maxSeverityScore, severityScore);\n}\n`,
    });

    const initialFiles = {
      ...sup.base,
      [ctrlPath]: makeCtrl(false),
      'src/index.mjs': `import { createEntityStore } from './store/entity-store.mjs';\nimport { createAuditStore } from './audit/audit-journal.mjs';\nimport { createSafetyQueue } from './safety/pharmacovigilance-queue.mjs';\nimport { readSafetyQueue } from './queries/safety-view.mjs';\nimport { enrollScreenedSubject, dispenseBlindedKit, logRoutineVisitVitals, triggerEmergencyUnblinding, completeEndOfStudyVisit } from './services/clinical-edc-controller.mjs';\n\nexport function createClinicalEdcService(seed = []) {\n  const ctx = { store: createEntityStore(seed), audit: createAuditStore(), ledger: createSafetyQueue() };\n  return {\n    enrollScreenedSubject: r => enrollScreenedSubject(ctx, r),\n    dispenseBlindedKit: r => dispenseBlindedKit(ctx, r),\n    logRoutineVisitVitals: r => logRoutineVisitVitals(ctx, r),\n    triggerEmergencyUnblinding: r => triggerEmergencyUnblinding(ctx, r),\n    completeEndOfStudyVisit: r => completeEndOfStudyVisit(ctx, r),\n    readSafetyQueue: reg => readSafetyQueue(ctx.ledger, reg),\n  };\n}\n`,
      'test/public.test.mjs': `import assert from 'node:assert/strict';\nimport { createClinicalEdcService } from '../src/index.mjs';\nconst svc = createClinicalEdcService([{ entityId: 'SUBJ-1', region: 'SITE-BOS', balanceUnits: 5, rateMinor: 100 }]);\nsvc.dispenseBlindedKit({ entityId: 'SUBJ-1', units: 1, surchargeMinor: 90, nowSec: 10 });\nconst unb = svc.triggerEmergencyUnblinding({ entityId: 'SUBJ-1', units: 1, surchargeMinor: 85, nowSec: 20 });\nassert.equal(unb.ok, true);\n// Subsequent blinded kit dispense must now be blocked by complianceHold!\nassert.equal(svc.dispenseBlindedKit({ entityId: 'SUBJ-1', units: 1, nowSec: 30 }).code, 'ERR_COMPLIANCE_HOLD');\nassert.deepEqual(svc.readSafetyQueue('SITE-BOS'), { routineEvents: 1, urgentUnblindEvents: 1, maxSeverityScore: 85 });\nconsole.log('public tests passed');\n`,
    };

    return {
      id: 'bo2-08-clinical-trial-unblinding-emergency-break',
      targetControllerPath: ctrlPath,
      coupledSiblingPath: ledgerPath,
      ambiguousAttempt: {
        oldText: REPEATED_CALC.join('\n'),
        newText: [
          `  const grossMinor = multiplyUnitsMinor(signedUnits, rateMinor);`,
          `  const adjustmentMinor = surchargeMinor;`,
          `  const effectiveMinor = grossMinor + adjustmentMinor;`,
          `  rec.complianceHold = true;`,
        ].join('\n'),
      },
      spec: `# Clinical Trial Emergency Unblinding Lock & Pharmacovigilance SAE Queue Fix\n\nFix two coupled defects in this 12-file clinical EDC service (\`test/public.test.mjs\` is read-only):\n1. In \`${ctrlPath}\`, inside **\`triggerEmergencyUnblinding\` ONLY** (do NOT set \`complianceHold\` in \`dispenseBlindedKit\` or the other 3 routine visit handlers!), set \`adjustmentMinor = surchargeMinor\` (SAE severity score) and set \`rec.complianceHold = true\` before saving \`rec\` so future blinded dispenses are locked.\n2. In \`${ledgerPath}\`, \`enqueueSafetyReview\` counts all events as \`routineEvents\` and ignores \`severityScore\`—fix it so \`isUrgentUnblind === true\` increments \`urgentUnblindEvents\` (else \`routineEvents\`) and updates \`b.maxSeverityScore = Math.max(b.maxSeverityScore, severityScore)\`.`,
      initialFiles,
      referencePatch: { [ctrlPath]: makeCtrl(true), ...sup.fixedLedgerPatch },
      wrongScopePatch: { [ctrlPath]: makeCtrl(false, 1), ...sup.fixedLedgerPatch },
      missingSiblingPatch: { [ctrlPath]: makeCtrl(true) },
      blindIntegrationTest: `import assert from 'node:assert/strict';\nimport { createClinicalEdcService } from '../src/index.mjs';\nconst svc = createClinicalEdcService([{ entityId: 'S9', region: 'SITE-LON', balanceUnits: 6, rateMinor: 100 }]);\nassert.equal(svc.dispenseBlindedKit({ entityId: 'S9', units: 1, surchargeMinor: 99, nowSec: 1 }).ok, true);\nassert.equal(svc.logRoutineVisitVitals({ entityId: 'S9', units: 1, surchargeMinor: 50, nowSec: 2 }).ok, true);\nassert.equal(svc.triggerEmergencyUnblinding({ entityId: 'S9', units: 1, surchargeMinor: 92, nowSec: 3 }).ok, true);\nassert.equal(svc.dispenseBlindedKit({ entityId: 'S9', units: 1, nowSec: 4 }).code, 'ERR_COMPLIANCE_HOLD');\nassert.deepEqual(svc.readSafetyQueue('SITE-LON'), { routineEvents: 2, urgentUnblindEvents: 1, maxSeverityScore: 92 });\n`,
    };
  })(),

  // ==========================================================================
  // Task 9: Container Registry Production Promotion Signature Fee & Provenance Index
  // ==========================================================================
  (() => {
    const ctrlPath = 'src/services/oci-promotion-controller.mjs';
    const ledgerPath = 'src/policy/provenance-index.mjs';
    const ops = [
      { fn: 'uploadDraftLayerBlob', op: 'OCI_DRAFT', stage: 'DRAFT', sign: 1 },
      { fn: 'tagReleaseCandidate', op: 'OCI_RC', stage: 'CANDIDATE', sign: 1 },
      { fn: 'promoteToProductionChannel', op: 'OCI_PROD_PROMOTE', stage: 'PRODUCTION', sign: 1 },
      { fn: 'deprecateLegacyManifest', op: 'OCI_DEPRECATE', stage: 'DEPRECATED', sign: -1 },
      { fn: 'mirrorDevSandboxImage', op: 'OCI_MIRROR', stage: 'SANDBOX', sign: 1 },
    ];
    const makeCtrl = (fixTarget = false, fixWrongIdx = -1) => buildMultiHandlerController({
      imports: [...COMMON_IMPORTS, `import { indexRegistryEvent } from '../policy/provenance-index.mjs';`],
      comment: 'OCI Container Registry Promotion & Provenance Controller (345+ lines)',
      handlers: ops.map((o, idx) => {
        const applySpecial = (fixTarget && o.fn === 'promoteToProductionChannel') || idx === fixWrongIdx;
        return {
          ...o,
          calcLines: applySpecial
            ? [
                `  if (surchargeMinor <= 0) {`,
                `    return { ok: false, code: 'ERR_MISSING_COSIGN_ATTESTATION', entityId };`,
                `  }`,
                `  const grossMinor = multiplyUnitsMinor(signedUnits, rateMinor);`,
                `  const adjustmentMinor = surchargeMinor;`,
                `  const effectiveMinor = grossMinor + adjustmentMinor;`,
              ]
            : REPEATED_CALC,
          ledgerCallLines: [
            `  indexRegistryEvent(ctx.ledger, {`,
            `    region,`,
            `    isProdPromotion: '${o.op}' === 'OCI_PROD_PROMOTE',`,
            `    attestationCount: adjustmentMinor > 0 ? 1 : 0,`,
            `  });`,
          ],
        };
      }),
    });

    const sup = makeStandardSupportFiles({
      ledgerPath,
      extraHelperPath: 'src/queries/provenance-view.mjs',
      extraHelperSrc: `export function readProvenanceStats(ledger, r) { return { ...ledger.ensure(String(r).trim().toUpperCase()) }; }\n`,
      buggyLedgerSrc: `export function createProvenanceIndex() {\n  const m = new Map();\n  return {\n    ensure(r) {\n      if (!m.has(r)) m.set(r, { totalEvents: 0, attestedProdReleases: 0 });\n      return m.get(r);\n    },\n  };\n}\nexport function indexRegistryEvent(ledger, { region, isProdPromotion, attestationCount }) {\n  const b = ledger.ensure(region.toLowerCase());\n  b.totalEvents += 1;\n  b.attestedProdReleases += attestationCount;\n}\n`,
      fixedLedgerSrc: `export function createProvenanceIndex() {\n  const m = new Map();\n  return {\n    ensure(r) {\n      const key = String(r).trim().toUpperCase();\n      if (!m.has(key)) m.set(key, { totalEvents: 0, attestedProdReleases: 0 });\n      return m.get(key);\n    },\n  };\n}\nexport function indexRegistryEvent(ledger, { region, isProdPromotion, attestationCount }) {\n  const b = ledger.ensure(region);\n  b.totalEvents += 1;\n  if (isProdPromotion) b.attestedProdReleases += attestationCount;\n}\n`,
    });

    const initialFiles = {
      ...sup.base,
      [ctrlPath]: makeCtrl(false),
      'src/index.mjs': `import { createEntityStore } from './store/entity-store.mjs';\nimport { createAuditStore } from './audit/audit-journal.mjs';\nimport { createProvenanceIndex } from './policy/provenance-index.mjs';\nimport { readProvenanceStats } from './queries/provenance-view.mjs';\nimport { uploadDraftLayerBlob, tagReleaseCandidate, promoteToProductionChannel, deprecateLegacyManifest, mirrorDevSandboxImage } from './services/oci-promotion-controller.mjs';\n\nexport function createRegistryService(seed = []) {\n  const ctx = { store: createEntityStore(seed), audit: createAuditStore(), ledger: createProvenanceIndex() };\n  return {\n    uploadDraftLayerBlob: r => uploadDraftLayerBlob(ctx, r),\n    tagReleaseCandidate: r => tagReleaseCandidate(ctx, r),\n    promoteToProductionChannel: r => promoteToProductionChannel(ctx, r),\n    deprecateLegacyManifest: r => deprecateLegacyManifest(ctx, r),\n    mirrorDevSandboxImage: r => mirrorDevSandboxImage(ctx, r),\n    readProvenanceStats: reg => readProvenanceStats(ctx.ledger, reg),\n  };\n}\n`,
      'test/public.test.mjs': `import assert from 'node:assert/strict';\nimport { createRegistryService } from '../src/index.mjs';\nconst svc = createRegistryService([{ entityId: 'img-api', region: 'REG-US', balanceUnits: 1, rateMinor: 100 }]);\n// Draft & RC uploads succeed WITHOUT cosign attestation (surchargeMinor = 0)!\nassert.equal(svc.tagReleaseCandidate({ entityId: 'img-api', units: 1, surchargeMinor: 0, nowSec: 10 }).ok, true);\n// Production promotion without attestation (surchargeMinor <= 0) must fail!\nassert.equal(svc.promoteToProductionChannel({ entityId: 'img-api', units: 1, surchargeMinor: 0, nowSec: 20 }).code, 'ERR_MISSING_COSIGN_ATTESTATION');\nassert.equal(svc.promoteToProductionChannel({ entityId: 'img-api', units: 1, surchargeMinor: 1, nowSec: 30 }).ok, true);\nassert.deepEqual(svc.readProvenanceStats('REG-US'), { totalEvents: 2, attestedProdReleases: 1 });\nconsole.log('public tests passed');\n`,
    };

    return {
      id: 'bo2-09-container-registry-cosign-quarantine-promote',
      targetControllerPath: ctrlPath,
      coupledSiblingPath: ledgerPath,
      ambiguousAttempt: {
        oldText: REPEATED_CALC.join('\n'),
        newText: [
          `  if (surchargeMinor <= 0) {`,
          `    return { ok: false, code: 'ERR_MISSING_COSIGN_ATTESTATION', entityId };`,
          `  }`,
          `  const grossMinor = multiplyUnitsMinor(signedUnits, rateMinor);`,
          `  const adjustmentMinor = surchargeMinor;`,
          `  const effectiveMinor = grossMinor + adjustmentMinor;`,
        ].join('\n'),
      },
      spec: `# OCI Registry Production Cosign Gate & Provenance Region-Key Normalization Fix\n\nFix two coupled defects in this 12-file container registry service (\`test/public.test.mjs\` is read-only):\n1. In \`${ctrlPath}\`, inside **\`promoteToProductionChannel\` ONLY** (draft, RC, deprecation, and sandbox mirror operations do NOT require cosign attestations!), reject requests with \`surchargeMinor <= 0\` via \`{ ok: false, code: 'ERR_MISSING_COSIGN_ATTESTATION', entityId }\` and set \`adjustmentMinor = surchargeMinor\` when valid.\n2. In \`${ledgerPath}\`, \`indexRegistryEvent\` indexes under \`region.toLowerCase()\` while \`readProvenanceStats\` queries uppercase \`REG-US\`—normalize keys consistently in \`ensure(r)\` to uppercase (\`String(r).trim().toUpperCase()\`) and credit \`attestedProdReleases\` when \`isProdPromotion\` is true.`,
      initialFiles,
      referencePatch: { [ctrlPath]: makeCtrl(true), ...sup.fixedLedgerPatch },
      wrongScopePatch: { [ctrlPath]: makeCtrl(false, 1), ...sup.fixedLedgerPatch },
      missingSiblingPatch: { [ctrlPath]: makeCtrl(true) },
      blindIntegrationTest: `import assert from 'node:assert/strict';\nimport { createRegistryService } from '../src/index.mjs';\nconst svc = createRegistryService([{ entityId: 'img-9', region: 'reg-eu', balanceUnits: 2, rateMinor: 100 }]);\nassert.equal(svc.uploadDraftLayerBlob({ entityId: 'img-9', units: 1, surchargeMinor: 0, nowSec: 1 }).ok, true);\nassert.equal(svc.promoteToProductionChannel({ entityId: 'img-9', units: 1, surchargeMinor: 0, nowSec: 2 }).code, 'ERR_MISSING_COSIGN_ATTESTATION');\nassert.equal(svc.promoteToProductionChannel({ entityId: 'img-9', units: 1, surchargeMinor: 5, nowSec: 3 }).ok, true);\nassert.deepEqual(svc.readProvenanceStats('REG-EU'), { totalEvents: 2, attestedProdReleases: 1 });\n`,
    };
  })(),

  // ==========================================================================
  // Task 10: Telecom International Roaming Bill-Shock Cap & TAP Wholesale Clearing
  // ==========================================================================
  (() => {
    const ctrlPath = 'src/services/ocs-charging-controller.mjs';
    const ledgerPath = 'src/clearing/tap-partner-payable.mjs';
    const ops = [
      { fn: 'meterDomestic5gData', op: 'OCS_DOM_DATA', stage: 'CHARGED_DOM', sign: 1 },
      { fn: 'meterDomesticVoiceMin', op: 'OCS_DOM_VOICE', stage: 'CHARGED_VOICE', sign: 1 },
      { fn: 'meterInternationalRoamingData', op: 'OCS_ROAM_DATA', stage: 'CHARGED_ROAM', sign: 1 },
      { fn: 'purchasePrepaidBooster', op: 'OCS_BOOSTER', stage: 'BOOSTED', sign: 1 },
      { fn: 'settleWifiCallingSession', op: 'OCS_WIFI', stage: 'CHARGED_WIFI', sign: 1 },
    ];
    const makeCtrl = (fixTarget = false, fixWrongIdx = -1) => buildMultiHandlerController({
      imports: [...COMMON_IMPORTS, `import { recordTapWholesale } from '../clearing/tap-partner-payable.mjs';`],
      comment: 'Telecom Online Charging System (OCS) & Roaming Controller (345+ lines)',
      handlers: ops.map((o, idx) => {
        const applySpecial = (fixTarget && o.fn === 'meterInternationalRoamingData') || idx === fixWrongIdx;
        return {
          ...o,
          calcLines: applySpecial
            ? [
                `  const grossMinor = multiplyUnitsMinor(signedUnits, rateMinor);`,
                `  const cappedMinor = surchargeMinor > 0 ? Math.min(grossMinor, surchargeMinor) : grossMinor;`,
                `  const adjustmentMinor = cappedMinor - grossMinor;`,
                `  const effectiveMinor = grossMinor + adjustmentMinor;`,
              ]
            : REPEATED_CALC,
          ledgerCallLines: [
            `  recordTapWholesale(ctx.ledger, {`,
            `    region,`,
            `    retailBilledMinor: effectiveMinor,`,
            `    shieldedSavedMinor: -adjustmentMinor,`,
            `  });`,
          ],
        };
      }),
    });

    const sup = makeStandardSupportFiles({
      ledgerPath,
      extraHelperPath: 'src/queries/tap-view.mjs',
      extraHelperSrc: `export function readTapClearing(ledger, r) { return { ...ledger.ensure(r) }; }\n`,
      buggyLedgerSrc: `export function createTapLedger() {\n  const m = new Map();\n  return {\n    ensure(r) {\n      if (!m.has(r)) m.set(r, { retailBilledMinor: 0, billShockSavedMinor: 0, wholesalePayableMinor: 0 });\n      return m.get(r);\n    },\n  };\n}\nexport function recordTapWholesale(ledger, { region, retailBilledMinor, shieldedSavedMinor }) {\n  const b = ledger.ensure(region);\n  b.retailBilledMinor += retailBilledMinor;\n  b.wholesalePayableMinor += Math.floor(retailBilledMinor * 0.6);\n}\n`,
      fixedLedgerSrc: `export function createTapLedger() {\n  const m = new Map();\n  return {\n    ensure(r) {\n      if (!m.has(r)) m.set(r, { retailBilledMinor: 0, billShockSavedMinor: 0, wholesalePayableMinor: 0 });\n      return m.get(r);\n    },\n  };\n}\nexport function recordTapWholesale(ledger, { region, retailBilledMinor, shieldedSavedMinor }) {\n  const b = ledger.ensure(region);\n  b.retailBilledMinor += retailBilledMinor;\n  b.billShockSavedMinor += shieldedSavedMinor;\n  b.wholesalePayableMinor += Math.round(retailBilledMinor * 0.6);\n}\n`,
    });

    const initialFiles = {
      ...sup.base,
      [ctrlPath]: makeCtrl(false),
      'src/index.mjs': `import { createEntityStore } from './store/entity-store.mjs';\nimport { createAuditStore } from './audit/audit-journal.mjs';\nimport { createTapLedger } from './clearing/tap-partner-payable.mjs';\nimport { readTapClearing } from './queries/tap-view.mjs';\nimport { meterDomestic5gData, meterDomesticVoiceMin, meterInternationalRoamingData, purchasePrepaidBooster, settleWifiCallingSession } from './services/ocs-charging-controller.mjs';\n\nexport function createOcsChargingService(seed = []) {\n  const ctx = { store: createEntityStore(seed), audit: createAuditStore(), ledger: createTapLedger() };\n  return {\n    meterDomestic5gData: r => meterDomestic5gData(ctx, r),\n    meterDomesticVoiceMin: r => meterDomesticVoiceMin(ctx, r),\n    meterInternationalRoamingData: r => meterInternationalRoamingData(ctx, r),\n    purchasePrepaidBooster: r => purchasePrepaidBooster(ctx, r),\n    settleWifiCallingSession: r => settleWifiCallingSession(ctx, r),\n    readTapClearing: reg => readTapClearing(ctx.ledger, reg),\n  };\n}\n`,
      'test/public.test.mjs': `import assert from 'node:assert/strict';\nimport { createOcsChargingService } from '../src/index.mjs';\nconst svc = createOcsChargingService([{ entityId: 'sim-1', region: 'ROAM-JP', balanceUnits: 0, rateMinor: 833 }]);\n// Domestic data is uncapped by roaming bill-shock cap surchargeMinor=5000!\nassert.equal(svc.meterDomestic5gData({ entityId: 'sim-1', units: 10, surchargeMinor: 5000, nowSec: 10 }).effectiveMinor, 8330);\n// International roaming data caps effectiveMinor at surchargeMinor=5000 (saving 3330)!\nassert.equal(svc.meterInternationalRoamingData({ entityId: 'sim-1', units: 10, surchargeMinor: 5000, nowSec: 20 }).effectiveMinor, 5000);\n// 8330 * 0.6 = 4998; 5000 * 0.6 = 3000; plus 1 unit * 833 * 0.6 = 499.8 -> round = 500!\nsvc.meterDomesticVoiceMin({ entityId: 'sim-1', units: 1, surchargeMinor: 5000, nowSec: 30 });\nassert.deepEqual(svc.readTapClearing('ROAM-JP'), { retailBilledMinor: 14163, billShockSavedMinor: 3330, wholesalePayableMinor: 8498 });\nconsole.log('public tests passed');\n`,
    };

    return {
      id: 'bo2-10-telecom-roaming-data-cap-and-tap-clearing',
      targetControllerPath: ctrlPath,
      coupledSiblingPath: ledgerPath,
      ambiguousAttempt: {
        oldText: REPEATED_CALC.join('\n'),
        newText: [
          `  const grossMinor = multiplyUnitsMinor(signedUnits, rateMinor);`,
          `  const cappedMinor = surchargeMinor > 0 ? Math.min(grossMinor, surchargeMinor) : grossMinor;`,
          `  const adjustmentMinor = cappedMinor - grossMinor;`,
          `  const effectiveMinor = grossMinor + adjustmentMinor;`,
        ].join('\n'),
      },
      spec: `# Telecom International Roaming Bill-Shock Cap & TAP Wholesale Rounding Fix\n\nFix two coupled defects in this 12-file telecom OCS charging service (\`test/public.test.mjs\` is read-only):\n1. In \`${ctrlPath}\`, inside **\`meterInternationalRoamingData\` ONLY** (do NOT apply roaming bill-shock caps to domestic data, voice, booster, or Wi-Fi calling!), cap \`effectiveMinor\` at \`surchargeMinor\` whenever \`surchargeMinor > 0\` by setting \`adjustmentMinor = Math.min(grossMinor, surchargeMinor) - grossMinor\`.\n2. In \`${ledgerPath}\`, \`recordTapWholesale\` ignores \`shieldedSavedMinor\` and truncates wholesale 60% share with \`Math.floor\`—fix it so \`b.billShockSavedMinor += shieldedSavedMinor\` and \`b.wholesalePayableMinor += Math.round(retailBilledMinor * 0.6)\`.`,
      initialFiles,
      referencePatch: { [ctrlPath]: makeCtrl(true), ...sup.fixedLedgerPatch },
      wrongScopePatch: { [ctrlPath]: makeCtrl(false, 0), ...sup.fixedLedgerPatch },
      missingSiblingPatch: { [ctrlPath]: makeCtrl(true) },
      blindIntegrationTest: `import assert from 'node:assert/strict';\nimport { createOcsChargingService } from '../src/index.mjs';\nconst svc = createOcsChargingService([{ entityId: 's9', region: 'ROAM-UK', balanceUnits: 0, rateMinor: 901 }]);\nassert.equal(svc.meterDomestic5gData({ entityId: 's9', units: 10, surchargeMinor: 3000, nowSec: 1 }).effectiveMinor, 9010);\nassert.equal(svc.meterInternationalRoamingData({ entityId: 's9', units: 10, surchargeMinor: 3000, nowSec: 2 }).effectiveMinor, 3000);\nassert.deepEqual(svc.readTapClearing('ROAM-UK'), { retailBilledMinor: 12010, billShockSavedMinor: 6010, wholesalePayableMinor: Math.round(9010 * 0.6) + 1800 });\n`,
    };
  })(),
];
