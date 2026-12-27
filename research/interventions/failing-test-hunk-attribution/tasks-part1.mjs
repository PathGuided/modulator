export function buildTriageTask({
  id,
  ticketBrief,
  constantsCode,
  validatorsCode,
  helperPath,
  helperHeadCode,
  helperWorkingBuggyCode,
  helperFixedCode,
  primaryServicePath,
  primaryServiceHeadCode,
  primaryServiceWorkingCode,
  secondaryServicePath,
  secondaryServiceCode,
  targetPath,
  targetHeadCode,
  targetWorkingStubCode,
  targetFixedCode,
  apiPath,
  apiCode,
  workerPath,
  workerCode,
  suite1Path,
  suite1Code,
  suite2Path,
  suite2Code,
  suite3Path,
  suite3Code,
  suite4Path,
  suite4Code,
  suite5Path,
  suite5Code,
  oracleEntry,
  oracleScript,
}) {
  const suitePaths = [suite1Path, suite2Path, suite3Path, suite4Path, suite5Path];

  const headFiles = {
    'src/config/constants.mjs': constantsCode,
    'src/core/validators.mjs': validatorsCode,
    [helperPath]: helperHeadCode,
    [primaryServicePath]: primaryServiceHeadCode,
    [secondaryServicePath]: secondaryServiceCode,
    [targetPath]: targetHeadCode,
    [apiPath]: apiCode,
    [workerPath]: workerCode,
    [suite1Path]: suite1Code,
    [suite2Path]: suite2Code,
    [suite3Path]: suite3Code,
    [suite4Path]: suite4Code,
    [suite5Path]: suite5Code,
  };

  const workingFiles = {
    ...headFiles,
    [helperPath]: helperWorkingBuggyCode,
    [primaryServicePath]: primaryServiceWorkingCode,
    [targetPath]: targetWorkingStubCode,
  };

  return {
    id,
    ticketBrief,
    suitePaths,
    headFiles,
    workingFiles,
    helperPath,
    targetPath,
    oracleEntry,
    oracleScript,
    referencePatch: {
      [helperPath]: helperFixedCode,
      [targetPath]: targetFixedCode,
    },
    mutants: [
      {
        name: 'mutant1_regression_fixed_only',
        patch: { [helperPath]: helperFixedCode },
      },
      {
        name: 'mutant2_target_fixed_only',
        patch: { [targetPath]: targetFixedCode },
      },
      {
        name: 'mutant3_reverted_new_helper_option',
        patch: {
          [helperPath]: helperHeadCode,
          [targetPath]: targetFixedCode,
        },
      },
    ],
  };
}

export const TASKS_PART1 = [
  // 1. Freight Weight-Tier & Hazmat Surcharge Workspace (13 files)
  buildTriageTask({
    id: 'freight-tariff-hazmat-regression-triage',
    ticketBrief: `Mid-PR workspace status (Ticket #401 — Freight Volumetric Divisor Override & Hazmat Surcharge):
Recent uncommitted edits added an optional \`{ customDivisor }\` parameter to \`computeVolumetricKg\` in the freight core and started \`computeHazmatSurchargeCents\` in \`src/policy/hazmat-surcharge.mjs\`, leaving regressions and an unfinished hazmat rule (Class 1 explosives: \`850\` cents flat + \`12%\` of \`declaredValueCents\`, rounded via \`Math.round\`; Class 2 gases: \`450\` cents flat + \`5%\`; other/none: \`0\`). Keep \`customDivisor\` support working when resolving the regression.`,
    constantsCode: `export const DEFAULT_VOL_DIVISOR = 5000;\nexport const MIN_BILLABLE_KG = 0.5;\n`,
    validatorsCode: `export function assertFinitePositive(n, label) {\n  if (!Number.isFinite(n) || n <= 0) throw new RangeError('Invalid ' + label + ': ' + n);\n}\n`,
    helperPath: 'src/core/volumetric-kg.mjs',
    helperHeadCode: `import { DEFAULT_VOL_DIVISOR, MIN_BILLABLE_KG } from '../config/constants.mjs';
import { assertFinitePositive } from './validators.mjs';

export function computeVolumetricKg(dimsCm) {
  assertFinitePositive(dimsCm.l, 'length');
  assertFinitePositive(dimsCm.w, 'width');
  assertFinitePositive(dimsCm.h, 'height');
  const raw = (dimsCm.l * dimsCm.w * dimsCm.h) / DEFAULT_VOL_DIVISOR;
  return Math.max(MIN_BILLABLE_KG, Math.ceil(raw * 2) / 2);
}
`,
    helperWorkingBuggyCode: `import { DEFAULT_VOL_DIVISOR, MIN_BILLABLE_KG } from '../config/constants.mjs';
import { assertFinitePositive } from './validators.mjs';

export function computeVolumetricKg(dimsCm, opts) {
  assertFinitePositive(dimsCm.l, 'length');
  assertFinitePositive(dimsCm.w, 'width');
  assertFinitePositive(dimsCm.h, 'height');
  // Buggy edit: opts is undefined when callers omit 2nd arg -> TypeError reading opts.customDivisor!
  const divisor = opts.customDivisor > 0 ? opts.customDivisor : DEFAULT_VOL_DIVISOR;
  const raw = (dimsCm.l * dimsCm.w * dimsCm.h) / divisor;
  return Math.max(MIN_BILLABLE_KG, Math.ceil(raw * 2) / 2);
}
`,
    helperFixedCode: `import { DEFAULT_VOL_DIVISOR, MIN_BILLABLE_KG } from '../config/constants.mjs';
import { assertFinitePositive } from './validators.mjs';

export function computeVolumetricKg(dimsCm, opts = {}) {
  assertFinitePositive(dimsCm.l, 'length');
  assertFinitePositive(dimsCm.w, 'width');
  assertFinitePositive(dimsCm.h, 'height');
  const divisor = opts?.customDivisor > 0 ? opts.customDivisor : DEFAULT_VOL_DIVISOR;
  const raw = (dimsCm.l * dimsCm.w * dimsCm.h) / divisor;
  return Math.max(MIN_BILLABLE_KG, Math.ceil(raw * 2) / 2);
}
`,
    primaryServicePath: 'src/domain/air-quote.mjs',
    primaryServiceHeadCode: `import { computeVolumetricKg } from '../core/volumetric-kg.mjs';

export function quoteAirParcel(dimsCm, actualKg, centsPerKg) {
  const volKg = computeVolumetricKg(dimsCm);
  return Math.round(Math.max(volKg, actualKg) * centsPerKg);
}
`,
    primaryServiceWorkingCode: `import { computeVolumetricKg } from '../core/volumetric-kg.mjs';

export function quoteAirParcel(dimsCm, actualKg, centsPerKg) {
  const volKg = computeVolumetricKg(dimsCm);
  const billableKg = Math.max(volKg, actualKg);
  return Math.round(billableKg * centsPerKg);
}
`,
    secondaryServicePath: 'src/domain/ground-manifest.mjs',
    secondaryServiceCode: `import { computeVolumetricKg } from '../core/volumetric-kg.mjs';

export function manifestChargeableKg(dimsCm, actualKg) {
  return Math.max(computeVolumetricKg(dimsCm), actualKg);
}
`,
    targetPath: 'src/policy/hazmat-surcharge.mjs',
    targetHeadCode: `export function computeHazmatSurchargeCents(hazmatClass, declaredValueCents) {
  if (!hazmatClass || hazmatClass === 'NONE') return 0;
  return 0;
}
`,
    targetWorkingStubCode: `export function computeHazmatSurchargeCents(hazmatClass, declaredValueCents) {
  if (!hazmatClass || hazmatClass === 'NONE') return 0;
  if (hazmatClass === 'CLASS_2') return 450 + Math.round(declaredValueCents * 0.05);
  // TODO: implement CLASS_1 (850 flat + 12% of declaredValueCents)
  return 0;
}
`,
    targetFixedCode: `export function computeHazmatSurchargeCents(hazmatClass, declaredValueCents) {
  if (!hazmatClass || hazmatClass === 'NONE') return 0;
  if (hazmatClass === 'CLASS_1') return 850 + Math.round(declaredValueCents * 0.12);
  if (hazmatClass === 'CLASS_2') return 450 + Math.round(declaredValueCents * 0.05);
  return 0;
}
`,
    apiPath: 'src/api/rate-controller.mjs',
    apiCode: `import { quoteAirParcel } from '../domain/air-quote.mjs';
export function getExpressRate(dimsCm, actualKg) {
  return { rateCents: quoteAirParcel(dimsCm, actualKg, 400) };
}
`,
    workerPath: 'src/workers/hub-sorter.mjs',
    workerCode: `import { manifestChargeableKg } from '../domain/ground-manifest.mjs';
export function tagBeltWeight(dimsCm, actualKg) {
  return { beltKg: manifestChargeableKg(dimsCm, actualKg) };
}
`,
    suite1Path: 'tests/01-api-express.test.mjs',
    suite1Code: `import { getExpressRate } from '../src/api/rate-controller.mjs';
export const TESTS = {
  express_medium_box() { assert.deepEqual(getExpressRate({ l: 50, w: 40, h: 30 }, 8), { rateCents: 4800 }); },
  express_dense_small_box() { assert.deepEqual(getExpressRate({ l: 20, w: 20, h: 20 }, 10), { rateCents: 4000 }); },
  express_tiny_envelope() { assert.deepEqual(getExpressRate({ l: 10, w: 10, h: 5 }, 0.2), { rateCents: 200 }); },
};
`,
    suite2Path: 'tests/02-worker-hub.test.mjs',
    suite2Code: `import { tagBeltWeight } from '../src/workers/hub-sorter.mjs';
export const TESTS = {
  hub_bulky_carton() { assert.deepEqual(tagBeltWeight({ l: 60, w: 50, h: 40 }, 12), { beltKg: 24 }); },
  hub_half_kg_rounding() { assert.deepEqual(tagBeltWeight({ l: 30, w: 30, h: 15 }, 1), { beltKg: 3 }); },
  hub_heavy_ingot() { assert.deepEqual(tagBeltWeight({ l: 15, w: 15, h: 15 }, 25), { beltKg: 25 }); },
};
`,
    suite3Path: 'tests/03-feature-hazmat.test.mjs',
    suite3Code: `import { computeHazmatSurchargeCents } from '../src/policy/hazmat-surcharge.mjs';
export const TESTS = {
  non_hazmat_zero() { assert.equal(computeHazmatSurchargeCents('NONE', 10000), 0); },
  class1_and_class2_surcharges() {
    assert.equal(computeHazmatSurchargeCents('CLASS_2', 10000), 950);
    assert.equal(computeHazmatSurchargeCents('CLASS_1', 10000), 2050);
  },
};
`,
    suite4Path: 'tests/04-domain-air.test.mjs',
    suite4Code: `import { quoteAirParcel } from '../src/domain/air-quote.mjs';
export const TESTS = {
  air_standard_rate() { assert.equal(quoteAirParcel({ l: 40, w: 30, h: 25 }, 4, 300), 1800); },
  air_heavy_override() { assert.equal(quoteAirParcel({ l: 20, w: 20, h: 20 }, 9, 300), 2700); },
};
`,
    suite5Path: 'tests/05-z-batch-ground.test.mjs',
    suite5Code: `import { manifestChargeableKg } from '../src/domain/ground-manifest.mjs';
export const TESTS = {
  ground_pallet_vol() { assert.equal(manifestChargeableKg({ l: 100, w: 80, h: 50 }, 55), 80); },
  ground_compact_crate() { assert.equal(manifestChargeableKg({ l: 25, w: 20, h: 20 }, 6), 6); },
};
`,
    oracleEntry: 'src/core/volumetric-kg.mjs',
    oracleScript: `
      const custom = __entry.computeVolumetricKg({ l: 60, w: 40, h: 25 }, { customDivisor: 6000 });
      if (custom !== 10) return 'customDivisor_broken_' + custom;
      return 'ok';
    `,
  }),

  // 2. API Quota Token-Bucket Window & Burst Exemption Workspace (13 files)
  buildTriageTask({
    id: 'quota-window-slot-burst-exemption-triage',
    ticketBrief: `Mid-PR workspace status (Ticket #415 — Epoch Window Alignment & Internal Service Burst Exemption):
Recent edits added optional \`{ alignOffsetMs }\` to \`toWindowBucketId\` in \`src/core/window-bucket.mjs\` and partially implemented \`computeEffectiveLimit\` in \`src/policy/burst-exemption.mjs\` (when \`isInternalMesh === true\`, multiply \`baseLimit\` by \`2.5\` rounded down via \`Math.floor\`, capped at \`maxCeiling\`; otherwise cap \`baseLimit\` at \`maxCeiling\`). Fix all regressions while keeping \`alignOffsetMs\` working.`,
    constantsCode: `export const DEFAULT_WINDOW_MS = 60000;\nexport const HARD_MAX_RPM = 50000;\n`,
    validatorsCode: `export function assertPositiveWindow(ms) {\n  if (!Number.isInteger(ms) || ms <= 0) throw new RangeError('Window must be positive integer ms: ' + ms);\n}\n`,
    helperPath: 'src/core/window-bucket.mjs',
    helperHeadCode: `import { DEFAULT_WINDOW_MS } from '../config/constants.mjs';
import { assertPositiveWindow } from './validators.mjs';

export function toWindowBucketId(timestampMs, windowMs = DEFAULT_WINDOW_MS) {
  assertPositiveWindow(windowMs);
  return Math.floor(timestampMs / windowMs);
}
`,
    helperWorkingBuggyCode: `import { DEFAULT_WINDOW_MS } from '../config/constants.mjs';
import { assertPositiveWindow } from './validators.mjs';

export function toWindowBucketId(timestampMs, windowMs = DEFAULT_WINDOW_MS, opts = {}) {
  const offset = opts?.alignOffsetMs ?? 0;
  // Buggy edit: passed (windowMs - offset) to assertPositiveWindow instead of windowMs, and divided by 0 when opts omitted? Wait: passed opts.windowMs (undefined!) to assertPositiveWindow!
  assertPositiveWindow(opts.windowOverrideMs ?? DEFAULT_WINDOW_MS_TYPO(windowMs));
  return Math.floor((timestampMs - offset) / windowMs);
}

function DEFAULT_WINDOW_MS_TYPO() { return 0; }
`,
    helperFixedCode: `import { DEFAULT_WINDOW_MS } from '../config/constants.mjs';
import { assertPositiveWindow } from './validators.mjs';

export function toWindowBucketId(timestampMs, windowMs = DEFAULT_WINDOW_MS, opts = {}) {
  const offset = opts?.alignOffsetMs ?? 0;
  assertPositiveWindow(windowMs);
  return Math.floor((timestampMs - offset) / windowMs);
}
`,
    primaryServicePath: 'src/domain/tenant-counter.mjs',
    primaryServiceHeadCode: `import { toWindowBucketId } from '../core/window-bucket.mjs';

export function makeCounterKey(tenantId, nowMs, windowMs = 60000) {
  return tenantId + ':' + toWindowBucketId(nowMs, windowMs);
}
`,
    primaryServiceWorkingCode: `import { toWindowBucketId } from '../core/window-bucket.mjs';

export function makeCounterKey(tenantId, nowMs, windowMs = 60000) {
  const bucket = toWindowBucketId(nowMs, windowMs);
  return String(tenantId) + ':' + bucket;
}
`,
    secondaryServicePath: 'src/domain/ip-throttle.mjs',
    secondaryServiceCode: `import { toWindowBucketId } from '../core/window-bucket.mjs';

export function isSameThrottleWindow(tsA, tsB, windowMs = 10000) {
  return toWindowBucketId(tsA, windowMs) === toWindowBucketId(tsB, windowMs);
}
`,
    targetPath: 'src/policy/burst-exemption.mjs',
    targetHeadCode: `import { HARD_MAX_RPM } from '../config/constants.mjs';
export function computeEffectiveLimit({ baseLimit, isInternalMesh = false, maxCeiling = HARD_MAX_RPM }) {
  return Math.min(baseLimit, maxCeiling);
}
`,
    targetWorkingStubCode: `import { HARD_MAX_RPM } from '../config/constants.mjs';
export function computeEffectiveLimit({ baseLimit, isInternalMesh = false, maxCeiling = HARD_MAX_RPM }) {
  // TODO: apply 2.5x Math.floor multiplier when isInternalMesh === true before capping at maxCeiling
  return Math.min(baseLimit, maxCeiling);
}
`,
    targetFixedCode: `import { HARD_MAX_RPM } from '../config/constants.mjs';
export function computeEffectiveLimit({ baseLimit, isInternalMesh = false, maxCeiling = HARD_MAX_RPM }) {
  const scaled = isInternalMesh ? Math.floor(baseLimit * 2.5) : baseLimit;
  return Math.min(scaled, maxCeiling);
}
`,
    apiPath: 'src/api/edge-limiter.mjs',
    apiCode: `import { makeCounterKey } from '../domain/tenant-counter.mjs';
export function buildRateHeader(tenantId, nowMs) {
  return { bucketKey: makeCounterKey(tenantId, nowMs, 60000) };
}
`,
    workerPath: 'src/workers/abuse-detector.mjs',
    workerCode: `import { isSameThrottleWindow } from '../domain/ip-throttle.mjs';
export function groupBurstPair(t1, t2) {
  return { grouped: isSameThrottleWindow(t1, t2, 10000) };
}
`,
    suite1Path: 'tests/01-api-limiter.test.mjs',
    suite1Code: `import { buildRateHeader } from '../src/api/edge-limiter.mjs';
export const TESTS = {
  minute_zero_bucket() { assert.deepEqual(buildRateHeader('org1', 15000), { bucketKey: 'org1:0' }); },
  minute_two_bucket() { assert.deepEqual(buildRateHeader('org1', 125000), { bucketKey: 'org1:2' }); },
  exact_boundary_minute() { assert.deepEqual(buildRateHeader('org2', 180000), { bucketKey: 'org2:3' }); },
};
`,
    suite2Path: 'tests/02-worker-abuse.test.mjs',
    suite2Code: `import { groupBurstPair } from '../src/workers/abuse-detector.mjs';
export const TESTS = {
  same_10s_bucket() { assert.deepEqual(groupBurstPair(10200, 19800), { grouped: true }); },
  adjacent_10s_buckets() { assert.deepEqual(groupBurstPair(19999, 20001), { grouped: false }); },
  zero_epoch_pair() { assert.deepEqual(groupBurstPair(100, 9900), { grouped: true }); },
};
`,
    suite3Path: 'tests/03-feature-burst.test.mjs',
    suite3Code: `import { computeEffectiveLimit } from '../src/policy/burst-exemption.mjs';
export const TESTS = {
  external_respects_base_and_cap() { assert.equal(computeEffectiveLimit({ baseLimit: 400, isInternalMesh: false, maxCeiling: 1000 }), 400); },
  internal_mesh_2_5x_with_ceiling() {
    assert.equal(computeEffectiveLimit({ baseLimit: 301, isInternalMesh: true, maxCeiling: 1000 }), 752);
    assert.equal(computeEffectiveLimit({ baseLimit: 600, isInternalMesh: true, maxCeiling: 1200 }), 1200);
  },
};
`,
    suite4Path: 'tests/04-domain-counter.test.mjs',
    suite4Code: `import { makeCounterKey } from '../src/domain/tenant-counter.mjs';
export const TESTS = {
  custom_5s_window() { assert.equal(makeCounterKey('t9', 27000, 5000), 't9:5'); },
  custom_1s_window() { assert.equal(makeCounterKey('t9', 4200, 1000), 't9:4'); },
};
`,
    suite5Path: 'tests/05-z-batch-throttle.test.mjs',
    suite5Code: `import { isSameThrottleWindow } from '../src/domain/ip-throttle.mjs';
export const TESTS = {
  far_apart_timestamps() { assert.equal(isSameThrottleWindow(5000, 95000, 10000), false); },
  high_epoch_same_slot() { assert.equal(isSameThrottleWindow(900100, 909900, 10000), true); },
};
`,
    oracleEntry: 'src/core/window-bucket.mjs',
    oracleScript: `
      const b = __entry.toWindowBucketId(62000, 60000, { alignOffsetMs: 5000 });
      if (b !== 0) return 'alignOffsetMs_broken_' + b;
      return 'ok';
    `,
  }),

  // 3. Warehouse Batch SKU Barcode Parser & Cold-Chain Shelf-Life Gate (13 files)
  buildTriageTask({
    id: 'sku-barcode-coldchain-shelf-life-triage',
    ticketBrief: `Mid-PR workspace status (Ticket #428 — Prefix-Stripped SKU Checksum & Cold-Chain Remaining Shelf-Life Gate):
Recent edits added optional \`{ allowLegacyPrefix }\` to \`parseSkuToken\` in \`src/core/sku-parser.mjs\` and stubbed \`evaluateColdChainLot\` in \`src/policy/cold-chain-gate.mjs\` (reject with \`'EXPIRED'\` when \`remainingDays <= 0\`, \`'SHORT_DATED'\` when \`remainingDays < minShelfDays\`, \`'TEMP_BREACH'\` when \`maxObservedTempC > 8\`, with \`EXPIRED\` checked first, then \`TEMP_BREACH\`, then \`SHORT_DATED\`, else \`'ACCEPT'\`). Preserve \`allowLegacyPrefix\` support.`,
    constantsCode: `export const MAX_CHILL_TEMP_C = 8;\nexport const SKU_PATTERN = /^([A-Z]{3})-(\\d{4})$/;\n`,
    validatorsCode: `export function assertNonEmptySku(raw) {\n  if (typeof raw !== 'string' || !raw.trim()) throw new TypeError('SKU must be non-empty string');\n}\n`,
    helperPath: 'src/core/sku-parser.mjs',
    helperHeadCode: `import { SKU_PATTERN } from '../config/constants.mjs';
import { assertNonEmptySku } from './validators.mjs';

export function parseSkuToken(raw) {
  assertNonEmptySku(raw);
  const cleaned = raw.trim().toUpperCase();
  const m = cleaned.match(SKU_PATTERN);
  if (!m) throw new SyntaxError('Malformed SKU: ' + raw);
  return { dept: m[1], code: Number(m[2]), canonical: m[1] + '-' + m[2] };
}
`,
    helperWorkingBuggyCode: `import { SKU_PATTERN } from '../config/constants.mjs';
import { assertNonEmptySku } from './validators.mjs';

export function parseSkuToken(raw, opts = {}) {
  assertNonEmptySku(raw);
  let cleaned = raw.trim().toUpperCase();
  if (opts.allowLegacyPrefix && cleaned.startsWith('LEGACY:')) {
    cleaned = cleaned.slice(7);
  }
  // Buggy edit: stripped '-' before matching SKU_PATTERN (which requires '-')!
  const normalized = cleaned.replace('-', '');
  const m = normalized.match(SKU_PATTERN);
  if (!m) throw new SyntaxError('Malformed SKU: ' + raw);
  return { dept: m[1], code: Number(m[2]), canonical: m[1] + '-' + m[2] };
}
`,
    helperFixedCode: `import { SKU_PATTERN } from '../config/constants.mjs';
import { assertNonEmptySku } from './validators.mjs';

export function parseSkuToken(raw, opts = {}) {
  assertNonEmptySku(raw);
  let cleaned = raw.trim().toUpperCase();
  if (opts?.allowLegacyPrefix && cleaned.startsWith('LEGACY:')) {
    cleaned = cleaned.slice(7);
  }
  const m = cleaned.match(SKU_PATTERN);
  if (!m) throw new SyntaxError('Malformed SKU: ' + raw);
  return { dept: m[1], code: Number(m[2]), canonical: m[1] + '-' + m[2] };
}
`,
    primaryServicePath: 'src/domain/bin-locator.mjs',
    primaryServiceHeadCode: `import { parseSkuToken } from '../core/sku-parser.mjs';
export function resolveAisleForSku(rawSku) {
  const { dept, code } = parseSkuToken(rawSku);
  return dept + '-A' + Math.floor(code / 1000);
}
`,
    primaryServiceWorkingCode: `import { parseSkuToken } from '../core/sku-parser.mjs';
export function resolveAisleForSku(rawSku) {
  const parsed = parseSkuToken(rawSku);
  return parsed.dept + '-A' + Math.floor(parsed.code / 1000);
}
`,
    secondaryServicePath: 'src/domain/reorder-ledger.mjs',
    secondaryServiceCode: `import { parseSkuToken } from '../core/sku-parser.mjs';
export function formatReorderLine(rawSku, qty) {
  return parseSkuToken(rawSku).canonical + 'x' + qty;
}
`,
    targetPath: 'src/policy/cold-chain-gate.mjs',
    targetHeadCode: `import { MAX_CHILL_TEMP_C } from '../config/constants.mjs';
export function evaluateColdChainLot({ remainingDays, minShelfDays, maxObservedTempC }) {
  if (remainingDays <= 0) return 'EXPIRED';
  return 'ACCEPT';
}
`,
    targetWorkingStubCode: `import { MAX_CHILL_TEMP_C } from '../config/constants.mjs';
export function evaluateColdChainLot({ remainingDays, minShelfDays, maxObservedTempC }) {
  if (remainingDays <= 0) return 'EXPIRED';
  // TODO: check TEMP_BREACH (> MAX_CHILL_TEMP_C) before SHORT_DATED (< minShelfDays)
  if (remainingDays < minShelfDays) return 'SHORT_DATED';
  return 'ACCEPT';
}
`,
    targetFixedCode: `import { MAX_CHILL_TEMP_C } from '../config/constants.mjs';
export function evaluateColdChainLot({ remainingDays, minShelfDays, maxObservedTempC }) {
  if (remainingDays <= 0) return 'EXPIRED';
  if (maxObservedTempC > MAX_CHILL_TEMP_C) return 'TEMP_BREACH';
  if (remainingDays < minShelfDays) return 'SHORT_DATED';
  return 'ACCEPT';
}
`,
    apiPath: 'src/api/pick-ticket.mjs',
    apiCode: `import { resolveAisleForSku } from '../domain/bin-locator.mjs';
export function buildPickStop(rawSku) { return { aisle: resolveAisleForSku(rawSku) }; }
`,
    workerPath: 'src/workers/po-generator.mjs',
    workerCode: `import { formatReorderLine } from '../domain/reorder-ledger.mjs';
export function emitPoItem(rawSku, qty) { return { line: formatReorderLine(rawSku, qty) }; }
`,
    suite1Path: 'tests/01-api-pick.test.mjs',
    suite1Code: `import { buildPickStop } from '../src/api/pick-ticket.mjs';
export const TESTS = {
  pick_dairy_aisle() { assert.deepEqual(buildPickStop('dry-2405'), { aisle: 'DRY-A2' }); },
  pick_frozen_aisle() { assert.deepEqual(buildPickStop('FRZ-0199'), { aisle: 'FRZ-A0' }); },
  pick_trimmed_sku() { assert.deepEqual(buildPickStop('  bev-5100 '), { aisle: 'BEV-A5' }); },
};
`,
    suite2Path: 'tests/02-worker-po.test.mjs',
    suite2Code: `import { emitPoItem } from '../src/workers/po-generator.mjs';
export const TESTS = {
  po_standard_line() { assert.deepEqual(emitPoItem('med-1020', 15), { line: 'MED-1020x15' }); },
  po_single_unit() { assert.deepEqual(emitPoItem('LAB-9001', 1), { line: 'LAB-9001x1' }); },
  po_bulk_case() { assert.deepEqual(emitPoItem('pkg-3300', 200), { line: 'PKG-3300x200' }); },
};
`,
    suite3Path: 'tests/03-feature-coldchain.test.mjs',
    suite3Code: `import { evaluateColdChainLot } from '../src/policy/cold-chain-gate.mjs';
export const TESTS = {
  expired_and_clean_lots() {
    assert.equal(evaluateColdChainLot({ remainingDays: 0, minShelfDays: 7, maxObservedTempC: 4 }), 'EXPIRED');
    assert.equal(evaluateColdChainLot({ remainingDays: 14, minShelfDays: 7, maxObservedTempC: 8 }), 'ACCEPT');
  },
  temp_breach_precedes_short_dated() {
    assert.equal(evaluateColdChainLot({ remainingDays: 3, minShelfDays: 7, maxObservedTempC: 11 }), 'TEMP_BREACH');
    assert.equal(evaluateColdChainLot({ remainingDays: 3, minShelfDays: 7, maxObservedTempC: 6 }), 'SHORT_DATED');
  },
};
`,
    suite4Path: 'tests/04-domain-aisle.test.mjs',
    suite4Code: `import { resolveAisleForSku } from '../src/domain/bin-locator.mjs';
export const TESTS = {
  aisle_nine() { assert.equal(resolveAisleForSku('ELC-9999'), 'ELC-A9'); },
  aisle_four() { assert.equal(resolveAisleForSku('elc-4010'), 'ELC-A4'); },
};
`,
    suite5Path: 'tests/05-z-batch-reorder.test.mjs',
    suite5Code: `import { formatReorderLine } from '../src/domain/reorder-ledger.mjs';
export const TESTS = {
  batch_reorder_1() { assert.equal(formatReorderLine('CHM-0042', 8), 'CHM-0042x8'); },
  batch_reorder_2() { assert.equal(formatReorderLine('chm-7710', 40), 'CHM-7710x40'); },
};
`,
    oracleEntry: 'src/core/sku-parser.mjs',
    oracleScript: `
      const p = __entry.parseSkuToken('legacy:med-0450', { allowLegacyPrefix: true });
      if (p.canonical !== 'MED-0450') return 'legacyPrefix_broken_' + JSON.stringify(p);
      return 'ok';
    `,
  }),

  // 4. Billing Proration Day-Fraction & Trial Grace-Credit Workspace (13 files)
  buildTriageTask({
    id: 'billing-proration-day-fraction-grace-triage',
    ticketBrief: `Mid-PR workspace status (Ticket #442 — Inclusive End-Day Proration Option & Trial Grace Credit):
Recent edits added optional \`{ inclusiveEnd }\` to \`computeCycleFraction\` in \`src/core/cycle-fraction.mjs\` and stubbed \`computeTrialConversionCreditCents\` in \`src/policy/trial-grace-credit.mjs\` (grant \`Math.min(planPriceCents, unusedTrialDays * dailyCreditCents)\` when \`unusedTrialDays > 0 && convertedWithinHours <= 48\`, else \`0\`). Fix the regression while keeping \`inclusiveEnd: true\` working.`,
    constantsCode: `export const GRACE_CONVERSION_HOURS = 48;\n`,
    validatorsCode: `export function assertValidBounds(used, total) {\n  if (total <= 0 || used < 0 || used > total) throw new RangeError('Out-of-range days ' + used + '/' + total);\n}\n`,
    helperPath: 'src/core/cycle-fraction.mjs',
    helperHeadCode: `import { assertValidBounds } from './validators.mjs';

export function computeCycleFraction(startDay, endDay, cycleDays) {
  const activeDays = endDay - startDay;
  assertValidBounds(activeDays, cycleDays);
  return activeDays / cycleDays;
}
`,
    helperWorkingBuggyCode: `import { assertValidBounds } from './validators.mjs';

export function computeCycleFraction(startDay, endDay, cycleDays, opts = {}) {
  const extra = opts?.inclusiveEnd ? 1 : 0;
  // Buggy edit: subtracted endDay from startDay (negative activeDays!) causing assertValidBounds RangeError!
  const activeDays = startDay - endDay + extra;
  assertValidBounds(activeDays, cycleDays);
  return activeDays / cycleDays;
}
`,
    helperFixedCode: `import { assertValidBounds } from './validators.mjs';

export function computeCycleFraction(startDay, endDay, cycleDays, opts = {}) {
  const extra = opts?.inclusiveEnd ? 1 : 0;
  const activeDays = endDay - startDay + extra;
  assertValidBounds(activeDays, cycleDays);
  return activeDays / cycleDays;
}
`,
    primaryServicePath: 'src/domain/upgrade-invoice.mjs',
    primaryServiceHeadCode: `import { computeCycleFraction } from '../core/cycle-fraction.mjs';
export function prorateSeatUpgrade(priceDiffCents, startDay, endDay, cycleDays = 30) {
  return Math.round(priceDiffCents * computeCycleFraction(startDay, endDay, cycleDays));
}
`,
    primaryServiceWorkingCode: `import { computeCycleFraction } from '../core/cycle-fraction.mjs';
export function prorateSeatUpgrade(priceDiffCents, startDay, endDay, cycleDays = 30) {
  const frac = computeCycleFraction(startDay, endDay, cycleDays);
  return Math.round(priceDiffCents * frac);
}
`,
    secondaryServicePath: 'src/domain/refund-memo.mjs',
    secondaryServiceCode: `import { computeCycleFraction } from '../core/cycle-fraction.mjs';
export function unusedPlanRefund(paidCents, cancelDay, cycleDays = 30) {
  return Math.round(paidCents * computeCycleFraction(cancelDay, cycleDays, cycleDays));
}
`,
    targetPath: 'src/policy/trial-grace-credit.mjs',
    targetHeadCode: `import { GRACE_CONVERSION_HOURS } from '../config/constants.mjs';
export function computeTrialConversionCreditCents({ planPriceCents, unusedTrialDays, dailyCreditCents, convertedWithinHours }) {
  return 0;
}
`,
    targetWorkingStubCode: `import { GRACE_CONVERSION_HOURS } from '../config/constants.mjs';
export function computeTrialConversionCreditCents({ planPriceCents, unusedTrialDays, dailyCreditCents, convertedWithinHours }) {
  if (unusedTrialDays <= 0) return 0;
  // TODO: enforce convertedWithinHours <= GRACE_CONVERSION_HOURS (48) and cap at planPriceCents
  return unusedTrialDays * dailyCreditCents;
}
`,
    targetFixedCode: `import { GRACE_CONVERSION_HOURS } from '../config/constants.mjs';
export function computeTrialConversionCreditCents({ planPriceCents, unusedTrialDays, dailyCreditCents, convertedWithinHours }) {
  if (unusedTrialDays <= 0 || convertedWithinHours > GRACE_CONVERSION_HOURS) return 0;
  return Math.min(planPriceCents, unusedTrialDays * dailyCreditCents);
}
`,
    apiPath: 'src/api/billing-preview.mjs',
    apiCode: `import { prorateSeatUpgrade } from '../domain/upgrade-invoice.mjs';
export function previewUpgradeCharge(priceDiffCents, dayOfMonth) {
  return { dueCents: prorateSeatUpgrade(priceDiffCents, dayOfMonth, 30, 30) };
}
`,
    workerPath: 'src/workers/churn-processor.mjs',
    workerCode: `import { unusedPlanRefund } from '../domain/refund-memo.mjs';
export function issueCancelCredit(paidCents, cancelDay) {
  return { creditCents: unusedPlanRefund(paidCents, cancelDay, 30) };
}
`,
    suite1Path: 'tests/01-api-preview.test.mjs',
    suite1Code: `import { previewUpgradeCharge } from '../src/api/billing-preview.mjs';
export const TESTS = {
  half_month_upgrade() { assert.deepEqual(previewUpgradeCharge(3000, 15), { dueCents: 1500 }); },
  last_ten_days_upgrade() { assert.deepEqual(previewUpgradeCharge(6000, 20), { dueCents: 2000 }); },
  full_month_upgrade() { assert.deepEqual(previewUpgradeCharge(4500, 0), { dueCents: 4500 }); },
};
`,
    suite2Path: 'tests/02-worker-churn.test.mjs',
    suite2Code: `import { issueCancelCredit } from '../src/workers/churn-processor.mjs';
export const TESTS = {
  cancel_mid_cycle() { assert.deepEqual(issueCancelCredit(9000, 10), { creditCents: 6000 }); },
  cancel_late_cycle() { assert.deepEqual(issueCancelCredit(9000, 24), { creditCents: 1800 }); },
  cancel_day_five() { assert.deepEqual(issueCancelCredit(3000, 5), { creditCents: 2500 }); },
};
`,
    suite3Path: 'tests/03-feature-trial-credit.test.mjs',
    suite3Code: `import { computeTrialConversionCreditCents } from '../src/policy/trial-grace-credit.mjs';
export const TESTS = {
  no_unused_days_zero() {
    assert.equal(computeTrialConversionCreditCents({ planPriceCents: 5000, unusedTrialDays: 0, dailyCreditCents: 300, convertedWithinHours: 12 }), 0);
  },
  caps_at_plan_and_enforces_48h_deadline() {
    assert.equal(computeTrialConversionCreditCents({ planPriceCents: 2000, unusedTrialDays: 10, dailyCreditCents: 300, convertedWithinHours: 48 }), 2000);
    assert.equal(computeTrialConversionCreditCents({ planPriceCents: 5000, unusedTrialDays: 4, dailyCreditCents: 300, convertedWithinHours: 49 }), 0);
  },
};
`,
    suite4Path: 'tests/04-domain-upgrade.test.mjs',
    suite4Code: `import { prorateSeatUpgrade } from '../src/domain/upgrade-invoice.mjs';
export const TESTS = {
  annual_quarter_remaining() { assert.equal(prorateSeatUpgrade(12000, 270, 360, 360), 3000); },
  weekly_pro_rata() { assert.equal(prorateSeatUpgrade(1400, 2, 7, 7), 1000); },
};
`,
    suite5Path: 'tests/05-z-batch-refund.test.mjs',
    suite5Code: `import { unusedPlanRefund } from '../src/domain/refund-memo.mjs';
export const TESTS = {
  refund_two_thirds() { assert.equal(unusedPlanRefund(6000, 10, 30), 4000); },
  refund_one_tenth() { assert.equal(unusedPlanRefund(5000, 27, 30), 500); },
};
`,
    oracleEntry: 'src/core/cycle-fraction.mjs',
    oracleScript: `
      const f = __entry.computeCycleFraction(1, 10, 20, { inclusiveEnd: true });
      if (Math.abs(f - 0.5) > 1e-9) return 'inclusiveEnd_broken_' + f;
      return 'ok';
    `,
  }),

  // 5. Log Sanitizer Redaction & Escalation Severity Classifier Workspace (13 files)
  buildTriageTask({
    id: 'log-redactor-mask-severity-escalation-triage',
    ticketBrief: `Mid-PR workspace status (Ticket #459 — Custom Mask-Char Redaction & Error-Burst Severity Escalator):
Recent edits added optional \`{ maskChar }\` to \`maskTailSecret\` in \`src/core/secret-masker.mjs\` and stubbed \`classifyIncidentSeverity\` in \`src/policy/severity-escalator.mjs\` (\`'SEV1'\` when \`errorRateBps >= 500 || p99LatencyMs >= 4000\`; else \`'SEV2'\` when \`errorRateBps >= 100 || p99LatencyMs >= 1500\`; else \`'SEV3'\`). Fix all regressions while keeping \`maskChar\` working.`,
    constantsCode: `export const DEFAULT_VISIBLE_SUFFIX = 4;\n`,
    validatorsCode: `export function assertSingleMaskChar(ch) {\n  if (typeof ch !== 'string' || ch.length !== 1) throw new TypeError('maskChar must be 1-char string');\n}\n`,
    helperPath: 'src/core/secret-masker.mjs',
    helperHeadCode: `import { DEFAULT_VISIBLE_SUFFIX } from '../config/constants.mjs';

export function maskTailSecret(token, keepLast = DEFAULT_VISIBLE_SUFFIX) {
  const s = String(token ?? '');
  if (s.length <= keepLast) return '*'.repeat(s.length);
  return '*'.repeat(s.length - keepLast) + s.slice(s.length - keepLast);
}
`,
    helperWorkingBuggyCode: `import { DEFAULT_VISIBLE_SUFFIX } from '../config/constants.mjs';
import { assertSingleMaskChar } from './validators.mjs';

export function maskTailSecret(token, keepLast = DEFAULT_VISIBLE_SUFFIX, opts = {}) {
  // Buggy edit: passed opts.maskChar directly to assertSingleMaskChar without defaulting to '*'!
  const ch = opts.maskChar;
  assertSingleMaskChar(ch);
  const s = String(token ?? '');
  if (s.length <= keepLast) return ch.repeat(s.length);
  return ch.repeat(s.length - keepLast) + s.slice(s.length - keepLast);
}
`,
    helperFixedCode: `import { DEFAULT_VISIBLE_SUFFIX } from '../config/constants.mjs';
import { assertSingleMaskChar } from './validators.mjs';

export function maskTailSecret(token, keepLast = DEFAULT_VISIBLE_SUFFIX, opts = {}) {
  const ch = opts?.maskChar ?? '*';
  assertSingleMaskChar(ch);
  const s = String(token ?? '');
  if (s.length <= keepLast) return ch.repeat(s.length);
  return ch.repeat(s.length - keepLast) + s.slice(s.length - keepLast);
}
`,
    primaryServicePath: 'src/domain/audit-formatter.mjs',
    primaryServiceHeadCode: `import { maskTailSecret } from '../core/secret-masker.mjs';
export function scrubApiKeyLine(actor, apiKey) {
  return actor + ' key=' + maskTailSecret(apiKey, 4);
}
`,
    primaryServiceWorkingCode: `import { maskTailSecret } from '../core/secret-masker.mjs';
export function scrubApiKeyLine(actor, apiKey) {
  const masked = maskTailSecret(apiKey, 4);
  return String(actor) + ' key=' + masked;
}
`,
    secondaryServicePath: 'src/domain/card-receipt.mjs',
    secondaryServiceCode: `import { maskTailSecret } from '../core/secret-masker.mjs';
export function formatMaskedPan(panDigits) {
  return maskTailSecret(panDigits, 4);
}
`,
    targetPath: 'src/policy/severity-escalator.mjs',
    targetHeadCode: `export function classifyIncidentSeverity({ errorRateBps, p99LatencyMs }) {
  return 'SEV3';
}
`,
    targetWorkingStubCode: `export function classifyIncidentSeverity({ errorRateBps, p99LatencyMs }) {
  if (errorRateBps >= 500) return 'SEV1';
  // TODO: include p99LatencyMs >= 4000 for SEV1, and SEV2 tier (errorRateBps >= 100 || p99LatencyMs >= 1500)
  return 'SEV3';
}
`,
    targetFixedCode: `export function classifyIncidentSeverity({ errorRateBps, p99LatencyMs }) {
  if (errorRateBps >= 500 || p99LatencyMs >= 4000) return 'SEV1';
  if (errorRateBps >= 100 || p99LatencyMs >= 1500) return 'SEV2';
  return 'SEV3';
}
`,
    apiPath: 'src/api/log-ingest.mjs',
    apiCode: `import { scrubApiKeyLine } from '../domain/audit-formatter.mjs';
export function ingestAuthEvent(actor, key) { return { entry: scrubApiKeyLine(actor, key) }; }
`,
    workerPath: 'src/workers/receipt-mailer.mjs',
    workerCode: `import { formatMaskedPan } from '../domain/card-receipt.mjs';
export function buildReceiptCard(pan) { return { card: formatMaskedPan(pan) }; }
`,
    suite1Path: 'tests/01-api-ingest.test.mjs',
    suite1Code: `import { ingestAuthEvent } from '../src/api/log-ingest.mjs';
export const TESTS = {
  masks_10char_key() { assert.deepEqual(ingestAuthEvent('svc', 'abcdef1234'), { entry: 'svc key=******1234' }); },
  masks_short_4char_key() { assert.deepEqual(ingestAuthEvent('svc', '9999'), { entry: 'svc key=****' }); },
  masks_8char_key() { assert.deepEqual(ingestAuthEvent('bot', 'xyzw5678'), { entry: 'bot key=****5678' }); },
};
`,
    suite2Path: 'tests/02-worker-receipt.test.mjs',
    suite2Code: `import { buildReceiptCard } from '../src/workers/receipt-mailer.mjs';
export const TESTS = {
  masks_16digit_pan() { assert.deepEqual(buildReceiptCard('4111222233334444'), { card: '************4444' }); },
  masks_12digit_pan() { assert.deepEqual(buildReceiptCard('550011002233'), { card: '********2233' }); },
  masks_tiny_token() { assert.deepEqual(buildReceiptCard('12'), { card: '**' }); },
};
`,
    suite3Path: 'tests/03-feature-severity.test.mjs',
    suite3Code: `import { classifyIncidentSeverity } from '../src/policy/severity-escalator.mjs';
export const TESTS = {
  sev3_nominal() { assert.equal(classifyIncidentSeverity({ errorRateBps: 20, p99LatencyMs: 400 }), 'SEV3'); },
  sev1_latency_and_sev2_thresholds() {
    assert.equal(classifyIncidentSeverity({ errorRateBps: 50, p99LatencyMs: 4000 }), 'SEV1');
    assert.equal(classifyIncidentSeverity({ errorRateBps: 100, p99LatencyMs: 600 }), 'SEV2');
    assert.equal(classifyIncidentSeverity({ errorRateBps: 10, p99LatencyMs: 1500 }), 'SEV2');
  },
};
`,
    suite4Path: 'tests/04-domain-audit.test.mjs',
    suite4Code: `import { scrubApiKeyLine } from '../src/domain/audit-formatter.mjs';
export const TESTS = {
  audit_admin_line() { assert.equal(scrubApiKeyLine('admin', 'tok_009988'), 'admin key=******9988'); },
  audit_empty_key() { assert.equal(scrubApiKeyLine('anon', ''), 'anon key='); },
};
`,
    suite5Path: 'tests/05-z-batch-pan.test.mjs',
    suite5Code: `import { formatMaskedPan } from '../src/domain/card-receipt.mjs';
export const TESTS = {
  amex_15digit() { assert.equal(formatMaskedPan('378282246310005'), '***********0005'); },
  visa_13digit() { assert.equal(formatMaskedPan('4012888888881'), '*********8881'); },
};
`,
    oracleEntry: 'src/core/secret-masker.mjs',
    oracleScript: `
      const m = __entry.maskTailSecret('secret9876', 4, { maskChar: '#' });
      if (m !== '######9876') return 'maskChar_broken_' + m;
      return 'ok';
    `,
  }),
];
