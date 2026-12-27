// Ten prospective 13-file, 3-package Node.js ESM + `.cjs` + `package.json#exports` workspaces
// for Study BK-2 (`cardelli-esm-linker-diagnostic`), strictly disjoint from the two scratch
// calibration workspaces (`calib-bk2-jwt-hmac-migration`, `calib-bk2-tax-tariff-migration`).
import { buildCardelliLinkerTask } from './task-builder.mjs';

export const TASKS = [
  buildCardelliLinkerTask({
    id: 'webhook-ed25519-envelope-linker',
    slug: 'webhook-envelope',
    title: 'Webhook Replay-Window Subpath Exports & Dynamic CJS MAC Sealer Migration',
    legacySubpath: 'frame-mac',
    legacyCjsFile: 'frame-mac.cjs',
    legacyFnName: 'sealWebhookFrame',
    legacyCjsSource: `const crypto = require('node:crypto');

function createFrameSealer(versionTag) {
  return {
    sealWebhookFrame(secret, timestampSec, rawBody) {
      return crypto.createHmac('sha256', String(secret)).update(versionTag + '.' + timestampSec + '.' + rawBody).digest('hex');
    },
  };
}

module.exports = createFrameSealer('v1');
`,
    domainSubpath: 'replay-window',
    ruleDirName: 'clock-skew',
    ruleIndexSource: `export const DEFAULT_MAX_SKEW_SEC = 300;
export const INTERNAL_REPLAY_SKEW_SEC = 900;

export function isTimestampWithinSkew(nowSec, eventSec, internal = false) {
  const maxSkew = internal ? INTERNAL_REPLAY_SKEW_SEC : DEFAULT_MAX_SKEW_SEC;
  return Math.abs(nowSec - eventSec) <= maxSkew;
}
`,
    policyFnName: 'validateWebhookFreshness',
    policyBuggyCalcSource: `export function validateWebhookFreshness(nowSec, eventSec, internal = false) {
  return Math.abs(nowSec - eventSec) < rules.DEFAULT_MAX_SKEW_SEC;
}`,
    policyFixedCalcSource: `export function validateWebhookFreshness(nowSec, eventSec, internal = false) {
  return rules.isTimestampWithinSkew(nowSec, eventSec, Boolean(internal));
}`,
    serviceHelperFnName: 'canonicalizeEventId',
    serviceHelperSource: `export function canonicalizeEventId(rawId) {
  return String(rawId ?? '').trim().toLowerCase();
}`,
    serviceBodyUsingImports: `export function verifyAndSealWebhook(secret, { eventId, nowSec, eventSec, body, internal = false }) {
  const id = canonicalizeEventId(eventId);
  const fresh = validateWebhookFreshness(nowSec, eventSec, internal);
  const signature = sealWebhookFrame(secret, eventSec, body);
  return { id, fresh, signature };
}`,
    integrationTestSource: `import assert from 'node:assert/strict';
import { verifyAndSealWebhook } from '../packages/service/src/index.mjs';

const r1 = verifyAndSealWebhook('k1', { eventId: ' EVT-1 ', nowSec: 1000, eventSec: 700, body: '{}', internal: false });
assert.equal(r1.id, 'evt-1');
assert.equal(r1.fresh, true);
assert.equal(r1.signature.length, 64);

const r2 = verifyAndSealWebhook('k1', { eventId: 'evt-2', nowSec: 1000, eventSec: 200, body: '{}', internal: true });
assert.equal(r2.fresh, true);
`,
    hiddenOracleRunnerSource: `
      const assert = __require('node:assert/strict');
      assert.equal(__entry.verifyAndSealWebhook('s', { eventId: '1', nowSec: 1000, eventSec: 699, body: 'a', internal: false }).fresh, false);
      assert.equal(__entry.verifyAndSealWebhook('s', { eventId: '1', nowSec: 1000, eventSec: 100, body: 'a', internal: true }).fresh, true);
      assert.equal(__entry.verifyAndSealWebhook('s', { eventId: '1', nowSec: 1000, eventSec: 99, body: 'a', internal: true }).fresh, false);
      return true;
    `,
  }),

  buildCardelliLinkerTask({
    id: 'invoice-fx-proration-linker',
    slug: 'invoice-fx',
    title: 'Multi-Currency Invoice Proration Subpath Exports & Legacy CJS FX Table Migration',
    legacySubpath: 'fx-table',
    legacyCjsFile: 'fx-converter.cjs',
    legacyFnName: 'convertToUsdCents',
    legacyCjsSource: `function createFxTable(ratesMicroUsd) {
  return {
    convertToUsdCents(minorUnits, currency) {
      const rate = ratesMicroUsd[String(currency).toUpperCase()] ?? 10000;
      return Math.floor((minorUnits * rate) / 10000);
    },
  };
}

module.exports = createFxTable({ USD: 10000, EUR: 10800, GBP: 12700 });
`,
    domainSubpath: 'proration-rules',
    ruleDirName: 'day-count',
    ruleIndexSource: `export function daysInBillingYear(isLeapYear = false) {
  return isLeapYear ? 366 : 365;
}

export function prorateAnnualMinor(annualMinor, activeDays, isLeapYear = false) {
  const denom = daysInBillingYear(isLeapYear);
  const clampedDays = Math.max(0, Math.min(denom, activeDays));
  return Math.floor((annualMinor * clampedDays) / denom);
}
`,
    policyFnName: 'computeProratedMinor',
    policyBuggyCalcSource: `export function computeProratedMinor(annualMinor, activeDays, isLeapYear = false) {
  return Math.floor((annualMinor * activeDays) / 365);
}`,
    policyFixedCalcSource: `export function computeProratedMinor(annualMinor, activeDays, isLeapYear = false) {
  return rules.prorateAnnualMinor(annualMinor, activeDays, Boolean(isLeapYear));
}`,
    serviceHelperFnName: 'normalizeCurrencyCode',
    serviceHelperSource: `export function normalizeCurrencyCode(code) {
  return String(code || 'USD').trim().toUpperCase();
}`,
    serviceBodyUsingImports: `export function buildProratedUsdInvoice({ annualMinor, currency, activeDays, leapYear = false }) {
  const cur = normalizeCurrencyCode(currency);
  const localProrated = computeProratedMinor(annualMinor, activeDays, leapYear);
  const usdCents = convertToUsdCents(localProrated, cur);
  return { currency: cur, localProrated, usdCents };
}`,
    integrationTestSource: `import assert from 'node:assert/strict';
import { buildProratedUsdInvoice } from '../packages/service/src/index.mjs';

const inv = buildProratedUsdInvoice({ annualMinor: 36600, currency: ' eur ', activeDays: 183, leapYear: true });
assert.equal(inv.currency, 'EUR');
assert.equal(inv.localProrated, 18300);
assert.equal(inv.usdCents, 19764);
`,
    hiddenOracleRunnerSource: `
      const assert = __require('node:assert/strict');
      assert.equal(__entry.buildProratedUsdInvoice({ annualMinor: 36600, currency: 'USD', activeDays: 366, leapYear: true }).usdCents, 36600);
      assert.equal(__entry.buildProratedUsdInvoice({ annualMinor: 36600, currency: 'USD', activeDays: 500, leapYear: true }).usdCents, 36600);
      assert.equal(__entry.buildProratedUsdInvoice({ annualMinor: 36500, currency: 'GBP', activeDays: 100, leapYear: false }).usdCents, 12700);
      return true;
    `,
  }),

  buildCardelliLinkerTask({
    id: 'freight-hazmat-surcharge-linker',
    slug: 'freight-hazmat',
    title: 'Air-Freight Hazmat Tariff Subpath Exports & Legacy CJS Dimensional Weight Migration',
    legacySubpath: 'weight-tier',
    legacyCjsFile: 'dim-weight.cjs',
    legacyFnName: 'computeBillableKg',
    legacyCjsSource: `function makeDimCalculator(divisor) {
  return {
    computeBillableKg(actualKg, cubicCm) {
      const volKg = Math.ceil(cubicCm / divisor);
      return Math.max(actualKg, volKg);
    },
  };
}

module.exports = makeDimCalculator(5000);
`,
    domainSubpath: 'hazmat-tariff',
    ruleDirName: 'imo-classes',
    ruleIndexSource: `export const BASE_CENTS_PER_KG = 420;
export const LITHIUM_SURCHARGE_CENTS = 3500;
export const EXPLOSIVE_MULTIPLIER = 2;

export function priceFreightKg(billableKg, hazardClass = 'none') {
  const base = billableKg * BASE_CENTS_PER_KG;
  if (hazardClass === 'explosive') return base * EXPLOSIVE_MULTIPLIER;
  if (hazardClass === 'lithium') return base + LITHIUM_SURCHARGE_CENTS;
  return base;
}
`,
    policyFnName: 'calculateFreightTariffCents',
    policyBuggyCalcSource: `export function calculateFreightTariffCents(billableKg, hazardClass = 'none') {
  return billableKg * rules.BASE_CENTS_PER_KG;
}`,
    policyFixedCalcSource: `export function calculateFreightTariffCents(billableKg, hazardClass = 'none') {
  return rules.priceFreightKg(billableKg, String(hazardClass || 'none').toLowerCase());
}`,
    serviceHelperFnName: 'cleanWaybillCode',
    serviceHelperSource: `export function cleanWaybillCode(wb) {
  return String(wb ?? '').trim().toUpperCase();
}`,
    serviceBodyUsingImports: `export function quoteAirWaybill({ waybill, actualKg, cubicCm, hazardClass = 'none' }) {
  const code = cleanWaybillCode(waybill);
  const billableKg = computeBillableKg(actualKg, cubicCm);
  const totalCents = calculateFreightTariffCents(billableKg, hazardClass);
  return { waybill: code, billableKg, totalCents };
}`,
    integrationTestSource: `import assert from 'node:assert/strict';
import { quoteAirWaybill } from '../packages/service/src/index.mjs';

const q = quoteAirWaybill({ waybill: ' awb-9 ', actualKg: 8, cubicCm: 50000, hazardClass: 'lithium' });
assert.equal(q.waybill, 'AWB-9');
assert.equal(q.billableKg, 10);
assert.equal(q.totalCents, 7700);
`,
    hiddenOracleRunnerSource: `
      const assert = __require('node:assert/strict');
      assert.equal(__entry.quoteAirWaybill({ waybill: '1', actualKg: 10, cubicCm: 10000, hazardClass: 'explosive' }).totalCents, 8400);
      assert.equal(__entry.quoteAirWaybill({ waybill: '2', actualKg: 10, cubicCm: 10000, hazardClass: 'none' }).totalCents, 4200);
      return true;
    `,
  }),

  buildCardelliLinkerTask({
    id: 'oauth-pkce-challenge-linker',
    slug: 'oauth-pkce',
    title: 'OAuth 2.1 PKCE Verifier Subpath Exports & Legacy CJS Base64URL Codec Migration',
    legacySubpath: 'base64url-codec',
    legacyCjsFile: 'b64url-factory.cjs',
    legacyFnName: 'sha256Base64Url',
    legacyCjsSource: `const crypto = require('node:crypto');

function createPkceCodec() {
  return {
    sha256Base64Url(verifier) {
      return crypto.createHash('sha256').update(String(verifier)).digest('base64')
        .replace(/\\+/g, '-')
        .replace(/\\//g, '_')
        .replace(/=+$/, '');
    },
  };
}

module.exports = createPkceCodec();
`,
    domainSubpath: 'pkce-verifier',
    ruleDirName: 'verifier-length',
    ruleIndexSource: `export const MIN_VERIFIER_LEN = 43;
export const MAX_VERIFIER_LEN = 128;

export function isValidVerifierString(v) {
  return typeof v === 'string' && v.length >= MIN_VERIFIER_LEN && v.length <= MAX_VERIFIER_LEN && /^[A-Za-z0-9._~-]+$/.test(v);
}
`,
    policyFnName: 'assertValidPkceVerifier',
    policyBuggyCalcSource: `export function assertValidPkceVerifier(v) {
  if (typeof v !== 'string' || v.length <= rules.MIN_VERIFIER_LEN || v.length >= rules.MAX_VERIFIER_LEN) {
    throw new RangeError('Invalid PKCE verifier length');
  }
  return v;
}`,
    policyFixedCalcSource: `export function assertValidPkceVerifier(v) {
  if (!rules.isValidVerifierString(v)) {
    throw new RangeError('Invalid PKCE verifier');
  }
  return v;
}`,
    serviceHelperFnName: 'normalizeClientId',
    serviceHelperSource: `export function normalizeClientId(id) {
  return String(id ?? '').trim().toLowerCase();
}`,
    serviceBodyUsingImports: `export function verifyPkceExchange({ clientId, codeVerifier, expectedChallenge }) {
  const client = normalizeClientId(clientId);
  assertValidPkceVerifier(codeVerifier);
  const actualChallenge = sha256Base64Url(codeVerifier);
  return { client, verified: actualChallenge === expectedChallenge, actualChallenge };
}`,
    integrationTestSource: `import assert from 'node:assert/strict';
import { verifyPkceExchange } from '../packages/service/src/index.mjs';

const v43 = 'a'.repeat(43);
const r = verifyPkceExchange({ clientId: ' App-1 ', codeVerifier: v43, expectedChallenge: 'nope' });
assert.equal(r.client, 'app-1');
assert.equal(r.actualChallenge.length, 43);
`,
    hiddenOracleRunnerSource: `
      const assert = __require('node:assert/strict');
      const v128 = 'Z'.repeat(128);
      const r = __entry.verifyPkceExchange({ clientId: 'c', codeVerifier: v128, expectedChallenge: 'x' });
      assert.equal(typeof r.actualChallenge, 'string');
      assert.throws(() => __entry.verifyPkceExchange({ clientId: 'c', codeVerifier: 'a'.repeat(42), expectedChallenge: 'x' }), RangeError);
      assert.throws(() => __entry.verifyPkceExchange({ clientId: 'c', codeVerifier: 'a '.repeat(25), expectedChallenge: 'x' }), RangeError);
      return true;
    `,
  }),

  buildCardelliLinkerTask({
    id: 'telemetry-span-sampler-linker',
    slug: 'span-sampler',
    title: 'OpenTelemetry Tail-Sampling Policy Subpath Exports & Dynamic CJS FNV Hasher Migration',
    legacySubpath: 'fnv-hasher',
    legacyCjsFile: 'fnv32-factory.cjs',
    legacyFnName: 'hashTraceBucketBps',
    legacyCjsSource: `function createBucketHasher(seed) {
  return {
    hashTraceBucketBps(traceId) {
      let h = seed >>> 0;
      const s = String(traceId);
      for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619) >>> 0;
      }
      return h % 10000;
    },
  };
}

module.exports = createBucketHasher(2166136261);
`,
    domainSubpath: 'sampling-policy',
    ruleDirName: 'error-boost',
    ruleIndexSource: `export const ERROR_HTTP_FLOOR = 500;
export const SLOW_LATENCY_MS = 1000;

export function shouldForceKeepSpan({ httpStatus = 200, durationMs = 0 }) {
  return httpStatus >= ERROR_HTTP_FLOOR || durationMs >= SLOW_LATENCY_MS;
}
`,
    policyFnName: 'decideSpanRetention',
    policyBuggyCalcSource: `export function decideSpanRetention(bucketBps, baseRateBps, meta = {}) {
  if (meta.httpStatus > rules.ERROR_HTTP_FLOOR) return { keep: true, reason: 'forced' };
  return { keep: bucketBps < baseRateBps, reason: 'probabilistic' };
}`,
    policyFixedCalcSource: `export function decideSpanRetention(bucketBps, baseRateBps, meta = {}) {
  if (rules.shouldForceKeepSpan(meta)) return { keep: true, reason: 'forced' };
  return { keep: bucketBps < baseRateBps, reason: 'probabilistic' };
}`,
    serviceHelperFnName: 'sanitizeServiceTag',
    serviceHelperSource: `export function sanitizeServiceTag(name) {
  return String(name ?? 'unknown').trim().toLowerCase();
}`,
    serviceBodyUsingImports: `export function evaluateTraceSpan({ serviceName, traceId, baseRateBps, httpStatus = 200, durationMs = 0 }) {
  const service = sanitizeServiceTag(serviceName);
  const bucketBps = hashTraceBucketBps(traceId);
  const decision = decideSpanRetention(bucketBps, baseRateBps, { httpStatus, durationMs });
  return { service, bucketBps, ...decision };
}`,
    integrationTestSource: `import assert from 'node:assert/strict';
import { evaluateTraceSpan } from '../packages/service/src/index.mjs';

const err500 = evaluateTraceSpan({ serviceName: ' Checkout ', traceId: 't1', baseRateBps: 0, httpStatus: 500, durationMs: 20 });
assert.equal(err500.service, 'checkout');
assert.equal(err500.keep, true);
assert.equal(err500.reason, 'forced');
`,
    hiddenOracleRunnerSource: `
      const assert = __require('node:assert/strict');
      assert.equal(__entry.evaluateTraceSpan({ serviceName: 's', traceId: 't', baseRateBps: 0, httpStatus: 200, durationMs: 1000 }).keep, true);
      assert.equal(__entry.evaluateTraceSpan({ serviceName: 's', traceId: 't', baseRateBps: 0, httpStatus: 200, durationMs: 999 }).keep, false);
      return true;
    `,
  }),

  buildCardelliLinkerTask({
    id: 'payroll-overtime-withholding-linker',
    slug: 'payroll-overtime',
    title: 'Payroll Double-Time Gross Rules Subpath Exports & Dynamic CJS Withholding Engine Migration',
    legacySubpath: 'bracket-calc',
    legacyCjsFile: 'tax-brackets.cjs',
    legacyFnName: 'computeWithholdingCents',
    legacyCjsSource: `function buildTaxEngine(exemptAllowanceCents) {
  return {
    computeWithholdingCents(grossCents, rateBps) {
      const taxable = Math.max(0, grossCents - exemptAllowanceCents);
      return Math.floor((taxable * rateBps) / 10000);
    },
  };
}

module.exports = buildTaxEngine(20000);
`,
    domainSubpath: 'overtime-rules',
    ruleDirName: 'double-time',
    ruleIndexSource: `export const REGULAR_CAP_HOURS = 40;
export const OVERTIME_CAP_HOURS = 60;

export function computeWeeklyGrossCents(hoursWorked, hourlyRateCents) {
  const reg = Math.min(REGULAR_CAP_HOURS, Math.max(0, hoursWorked));
  const ot = Math.min(OVERTIME_CAP_HOURS - REGULAR_CAP_HOURS, Math.max(0, hoursWorked - REGULAR_CAP_HOURS));
  const dt = Math.max(0, hoursWorked - OVERTIME_CAP_HOURS);
  return reg * hourlyRateCents + Math.floor((ot * hourlyRateCents * 3) / 2) + dt * hourlyRateCents * 2;
}
`,
    policyFnName: 'calculateGrossPayCents',
    policyBuggyCalcSource: `export function calculateGrossPayCents(hoursWorked, hourlyRateCents) {
  const reg = Math.min(rules.REGULAR_CAP_HOURS, Math.max(0, hoursWorked));
  const extra = Math.max(0, hoursWorked - rules.REGULAR_CAP_HOURS);
  return reg * hourlyRateCents + Math.floor((extra * hourlyRateCents * 3) / 2);
}`,
    policyFixedCalcSource: `export function calculateGrossPayCents(hoursWorked, hourlyRateCents) {
  return rules.computeWeeklyGrossCents(hoursWorked, hourlyRateCents);
}`,
    serviceHelperFnName: 'formatEmployeeKey',
    serviceHelperSource: `export function formatEmployeeKey(empId) {
  return String(empId ?? '').trim().toUpperCase();
}`,
    serviceBodyUsingImports: `export function runWeeklyPaystub({ employeeId, hoursWorked, hourlyRateCents, taxRateBps }) {
  const emp = formatEmployeeKey(employeeId);
  const grossCents = calculateGrossPayCents(hoursWorked, hourlyRateCents);
  const taxCents = computeWithholdingCents(grossCents, taxRateBps);
  return { employeeId: emp, grossCents, taxCents, netCents: grossCents - taxCents };
}`,
    integrationTestSource: `import assert from 'node:assert/strict';
import { runWeeklyPaystub } from '../packages/service/src/index.mjs';

const stub = runWeeklyPaystub({ employeeId: ' e-10 ', hoursWorked: 65, hourlyRateCents: 2000, taxRateBps: 2000 });
// 40*2000 (80000) + 20*3000 (60000) + 5*4000 (20000) = 160000; taxable = 140000 * 20% = 28000
assert.equal(stub.employeeId, 'E-10');
assert.equal(stub.grossCents, 160000);
assert.equal(stub.netCents, 132000);
`,
    hiddenOracleRunnerSource: `
      const assert = __require('node:assert/strict');
      assert.equal(__entry.runWeeklyPaystub({ employeeId: 'e1', hoursWorked: 40, hourlyRateCents: 1000, taxRateBps: 1000 }).grossCents, 40000);
      assert.equal(__entry.runWeeklyPaystub({ employeeId: 'e2', hoursWorked: 70, hourlyRateCents: 1000, taxRateBps: 0 }).grossCents, 90000);
      return true;
    `,
  }),

  buildCardelliLinkerTask({
    id: 'cdn-cache-ttl-surrogate-linker',
    slug: 'cdn-surrogate',
    title: 'CDN Surrogate-Control TTL Policy Subpath Exports & Legacy CJS Header Lexer Migration',
    legacySubpath: 'header-lexer',
    legacyCjsFile: 'cc-parser.cjs',
    legacyFnName: 'parseCacheDirectives',
    legacyCjsSource: `function createHeaderParser() {
  return {
    parseCacheDirectives(headerStr) {
      const out = {};
      for (const raw of String(headerStr || '').split(',')) {
        const part = raw.trim().toLowerCase();
        if (!part) continue;
        const [k, v] = part.split('=').map((s) => s.trim());
        out[k] = v !== undefined ? Number.parseInt(v, 10) : true;
      }
      return out;
    },
  };
}

module.exports = createHeaderParser();
`,
    domainSubpath: 'ttl-policy',
    ruleDirName: 'private-bypass',
    ruleIndexSource: `export const DEFAULT_EDGE_TTL_SEC = 120;
export const MAX_EDGE_TTL_SEC = 86400;

export function resolveEffectiveEdgeTtl(directives) {
  if (directives['no-store'] || directives.private) return 0;
  const candidate = Number.isInteger(directives['s-maxage'])
    ? directives['s-maxage']
    : Number.isInteger(directives['max-age'])
      ? directives['max-age']
      : DEFAULT_EDGE_TTL_SEC;
  return Math.max(0, Math.min(MAX_EDGE_TTL_SEC, candidate));
}
`,
    policyFnName: 'computeEdgeCacheTtl',
    policyBuggyCalcSource: `export function computeEdgeCacheTtl(directives) {
  if (directives['no-store']) return 0;
  return directives['max-age'] ?? rules.DEFAULT_EDGE_TTL_SEC;
}`,
    policyFixedCalcSource: `export function computeEdgeCacheTtl(directives) {
  return rules.resolveEffectiveEdgeTtl(directives || {});
}`,
    serviceHelperFnName: 'normalizeCacheRoute',
    serviceHelperSource: `export function normalizeCacheRoute(urlPath) {
  return String(urlPath || '/').trim();
}`,
    serviceBodyUsingImports: `export function planEdgeCacheEntry({ path, cacheControl }) {
  const route = normalizeCacheRoute(path);
  const directives = parseCacheDirectives(cacheControl);
  const ttlSec = computeEdgeCacheTtl(directives);
  return { route, cacheable: ttlSec > 0, ttlSec };
}`,
    integrationTestSource: `import assert from 'node:assert/strict';
import { planEdgeCacheEntry } from '../packages/service/src/index.mjs';

const p1 = planEdgeCacheEntry({ path: ' /api/me ', cacheControl: 'private, max-age=600' });
assert.equal(p1.route, '/api/me');
assert.equal(p1.ttlSec, 0);
assert.equal(p1.cacheable, false);

const p2 = planEdgeCacheEntry({ path: '/feed', cacheControl: 'public, max-age=60, s-maxage=300' });
assert.equal(p2.ttlSec, 300);
`,
    hiddenOracleRunnerSource: `
      const assert = __require('node:assert/strict');
      assert.equal(__entry.planEdgeCacheEntry({ path: '/a', cacheControl: 'public, s-maxage=999999' }).ttlSec, 86400);
      assert.equal(__entry.planEdgeCacheEntry({ path: '/b', cacheControl: 's-maxage=0, max-age=300' }).ttlSec, 0);
      return true;
    `,
  }),

  buildCardelliLinkerTask({
    id: 'inventory-lot-fefo-linker',
    slug: 'inventory-fefo',
    title: 'Warehouse FEFO Lot Picker Subpath Exports & Dynamic CJS Expiry Ranker Migration',
    legacySubpath: 'lot-sorter',
    legacyCjsFile: 'expiry-rank.cjs',
    legacyFnName: 'sortLotsByExpiry',
    legacyCjsSource: `function createLotRanker() {
  return {
    sortLotsByExpiry(lots) {
      return [...lots].sort((a, b) => (a.daysRemaining === b.daysRemaining ? a.lotId.localeCompare(b.lotId) : a.daysRemaining - b.daysRemaining));
    },
  };
}

module.exports = createLotRanker();
`,
    domainSubpath: 'quarantine-filter',
    ruleDirName: 'min-shelf-life',
    ruleIndexSource: `export const DEFAULT_MIN_SHELF_DAYS = 7;

export function filterEligibleLots(lots, minShelfDays = DEFAULT_MIN_SHELF_DAYS) {
  return (lots || []).filter((l) => !l.quarantined && l.qty > 0 && l.daysRemaining >= minShelfDays);
}
`,
    policyFnName: 'selectShippableLots',
    policyBuggyCalcSource: `export function selectShippableLots(lots, minShelfDays = rules.DEFAULT_MIN_SHELF_DAYS) {
  return (lots || []).filter((l) => l.qty > 0 && l.daysRemaining > minShelfDays);
}`,
    policyFixedCalcSource: `export function selectShippableLots(lots, minShelfDays = rules.DEFAULT_MIN_SHELF_DAYS) {
  return rules.filterEligibleLots(lots, minShelfDays);
}`,
    serviceHelperFnName: 'normalizeSkuCode',
    serviceHelperSource: `export function normalizeSkuCode(sku) {
  return String(sku ?? '').trim().toUpperCase();
}`,
    serviceBodyUsingImports: `export function allocateFefoShipment({ sku, lots, minShelfDays = 7 }) {
  const cleanSku = normalizeSkuCode(sku);
  const eligible = selectShippableLots(lots, minShelfDays);
  const ordered = sortLotsByExpiry(eligible);
  return { sku: cleanSku, pickedLotId: ordered[0] ? ordered[0].lotId : null, orderedIds: ordered.map((l) => l.lotId) };
}`,
    integrationTestSource: `import assert from 'node:assert/strict';
import { allocateFefoShipment } from '../packages/service/src/index.mjs';

const pick = allocateFefoShipment({
  sku: ' med-1 ',
  minShelfDays: 10,
  lots: [
    { lotId: 'L-quar', qty: 5, daysRemaining: 10, quarantined: true },
    { lotId: 'L-exact', qty: 5, daysRemaining: 10, quarantined: false },
    { lotId: 'L-later', qty: 5, daysRemaining: 20, quarantined: false },
  ],
});
assert.equal(pick.sku, 'MED-1');
assert.equal(pick.pickedLotId, 'L-exact');
`,
    hiddenOracleRunnerSource: `
      const assert = __require('node:assert/strict');
      const r = __entry.allocateFefoShipment({
        sku: 'x',
        minShelfDays: 5,
        lots: [{ lotId: 'b', qty: 2, daysRemaining: 5, quarantined: false }, { lotId: 'a', qty: 2, daysRemaining: 5, quarantined: false }],
      });
      assert.deepEqual(r.orderedIds, ['a', 'b']);
      return true;
    `,
  }),

  buildCardelliLinkerTask({
    id: 'search-bm25-boost-linker',
    slug: 'search-bm25',
    title: 'Document Search Field-Boost Subpath Exports & Dynamic CJS Stemmer Migration',
    legacySubpath: 'stem-tokenizer',
    legacyCjsFile: 'porter-lite.cjs',
    legacyFnName: 'tokenizeTerms',
    legacyCjsSource: `function createLiteTokenizer() {
  return {
    tokenizeTerms(text) {
      return String(text || '')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean)
        .map((t) => t.replace(/(?:ing|ed|s)$/, '') || t);
    },
  };
}

module.exports = createLiteTokenizer();
`,
    domainSubpath: 'field-weights',
    ruleDirName: 'exact-phrase',
    ruleIndexSource: `export const TITLE_HIT_POINTS = 30;
export const BODY_HIT_POINTS = 10;
export const PHRASE_BONUS_POINTS = 25;

export function scoreDocumentFields(queryTerms, titleTerms, bodyTerms, rawQuery, rawTitle) {
  const titleSet = new Set(titleTerms);
  const bodySet = new Set(bodyTerms);
  let score = 0;
  for (const qt of new Set(queryTerms)) {
    if (titleSet.has(qt)) score += TITLE_HIT_POINTS;
    if (bodySet.has(qt)) score += BODY_HIT_POINTS;
  }
  const qNorm = String(rawQuery || '').trim().toLowerCase();
  if (qNorm && String(rawTitle || '').toLowerCase().includes(qNorm)) {
    score += PHRASE_BONUS_POINTS;
  }
  return score;
}
`,
    policyFnName: 'computeRelevanceScore',
    policyBuggyCalcSource: `export function computeRelevanceScore(queryTerms, titleTerms, bodyTerms) {
  let score = 0;
  for (const qt of queryTerms) {
    if (titleTerms.includes(qt)) score += rules.TITLE_HIT_POINTS;
    if (bodyTerms.includes(qt)) score += rules.BODY_HIT_POINTS;
  }
  return score;
}`,
    policyFixedCalcSource: `export function computeRelevanceScore(queryTerms, titleTerms, bodyTerms, rawQuery, rawTitle) {
  return rules.scoreDocumentFields(queryTerms, titleTerms, bodyTerms, rawQuery, rawTitle);
}`,
    serviceHelperFnName: 'normalizeDocId',
    serviceHelperSource: `export function normalizeDocId(id) {
  return String(id ?? '').trim();
}`,
    serviceBodyUsingImports: `export function rankSearchHit({ docId, query, title, body }) {
  const id = normalizeDocId(docId);
  const qTerms = tokenizeTerms(query);
  const tTerms = tokenizeTerms(title);
  const bTerms = tokenizeTerms(body);
  const score = computeRelevanceScore(qTerms, tTerms, bTerms, query, title);
  return { docId: id, score };
}`,
    integrationTestSource: `import assert from 'node:assert/strict';
import { rankSearchHit } from '../packages/service/src/index.mjs';

const hit = rankSearchHit({ docId: ' d1 ', query: 'rate limit', title: 'API Rate Limit Guide', body: 'limiting rates' });
// unique terms ['rate', 'limit'] -> 2*30 + 2*10 + 25 phrase bonus = 105
assert.equal(hit.docId, 'd1');
assert.equal(hit.score, 105);
`,
    hiddenOracleRunnerSource: `
      const assert = __require('node:assert/strict');
      // duplicate query words 'limit limit' must deduplicate and not double-score!
      assert.equal(__entry.rankSearchHit({ docId: '1', query: 'limit limit', title: 'Rate Limit', body: '' }).score, 30);
      return true;
    `,
  }),

  buildCardelliLinkerTask({
    id: 'iot-battery-dutycycle-linker',
    slug: 'iot-dutycycle',
    title: 'IoT Sensor Thermal Duty-Cycle Subpath Exports & Dynamic CJS CRC-16 Framing Migration',
    legacySubpath: 'crc-packet',
    legacyCjsFile: 'crc16-suite.cjs',
    legacyFnName: 'computePacketCrc',
    legacyCjsSource: `function createCrc16Suite(poly) {
  return {
    computePacketCrc(payload) {
      let crc = 0xffff;
      const s = String(payload);
      for (let i = 0; i < s.length; i++) {
        crc ^= s.charCodeAt(i);
        for (let b = 0; b < 8; b++) {
          crc = (crc & 1) ? ((crc >>> 1) ^ poly) : (crc >>> 1);
        }
      }
      return crc & 0xffff;
    },
  };
}

module.exports = createCrc16Suite(0xa001);
`,
    domainSubpath: 'thermal-budget',
    ruleDirName: 'critical-cutoff',
    ruleIndexSource: `export const LOW_BATTERY_PCT = 15;
export const OVERHEAT_CELSIUS = 75;
export const EMERGENCY_SLEEP_SEC = 900;
export const NORMAL_SLEEP_SEC = 60;

export function selectDutySleepSec(batteryPct, tempCelsius) {
  if (batteryPct < LOW_BATTERY_PCT || tempCelsius >= OVERHEAT_CELSIUS) {
    return EMERGENCY_SLEEP_SEC;
  }
  return NORMAL_SLEEP_SEC;
}
`,
    policyFnName: 'planSensorSleepInterval',
    policyBuggyCalcSource: `export function planSensorSleepInterval(batteryPct) {
  return batteryPct < rules.LOW_BATTERY_PCT ? rules.EMERGENCY_SLEEP_SEC : rules.NORMAL_SLEEP_SEC;
}`,
    policyFixedCalcSource: `export function planSensorSleepInterval(batteryPct, tempCelsius = 25) {
  return rules.selectDutySleepSec(batteryPct, tempCelsius);
}`,
    serviceHelperFnName: 'formatDeviceSerial',
    serviceHelperSource: `export function formatDeviceSerial(sn) {
  return String(sn ?? '').trim().toUpperCase();
}`,
    serviceBodyUsingImports: `export function buildTelemetryCommand({ serial, batteryPct, tempCelsius }) {
  const device = formatDeviceSerial(serial);
  const sleepSec = planSensorSleepInterval(batteryPct, tempCelsius);
  const crc = computePacketCrc(device + ':' + String(sleepSec));
  return { device, sleepSec, crc };
}`,
    integrationTestSource: `import assert from 'node:assert/strict';
import { buildTelemetryCommand } from '../packages/service/src/index.mjs';

const cmd = buildTelemetryCommand({ serial: ' sn-77 ', batteryPct: 80, tempCelsius: 75 });
assert.equal(cmd.device, 'SN-77');
assert.equal(cmd.sleepSec, 900);
assert.ok(Number.isInteger(cmd.crc));
`,
    hiddenOracleRunnerSource: `
      const assert = __require('node:assert/strict');
      assert.equal(__entry.buildTelemetryCommand({ serial: 'a', batteryPct: 14, tempCelsius: 25 }).sleepSec, 900);
      assert.equal(__entry.buildTelemetryCommand({ serial: 'a', batteryPct: 15, tempCelsius: 74 }).sleepSec, 60);
      return true;
    `,
  }),
];

export const TASK_IDS = TASKS.map((t) => t.id);
export const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));
