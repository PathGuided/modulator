import assert from 'node:assert/strict';
import { runWorkspaceVm } from './evaluator.mjs';

export function makeBv1HeadBase(pkgName, configPath, configSrc, routePath, routeHeadSrc) {
  return {
    'package.json': `{"name":${JSON.stringify(pkgName)},"type":"module","scripts":{"test":"node --test"}}\n`,
    [configPath]: configSrc,
    'src/utils/math.mjs':
      'export function clampZero(n) { return Math.max(0, Math.round(Number(n) || 0)); }\n',
    'src/utils/strings.mjs':
      'export function normCode(s) { return String(s ?? "").trim().toUpperCase(); }\n',
    'src/api/health.mjs': 'export const SERVICE_HEALTH = "ok";\n',
    'src/telemetry/audit-log.mjs':
      'export function formatAuditTag(ns, id) { return `${ns}:${id}`; }\n',
    [routePath]: routeHeadSrc,
    'src/index.mjs': `export * from "./${routePath.replace(/^src\//, '')}";\n`,
    'tests/tracked-smoke.test.mjs': [
      'import assert from "node:assert/strict";',
      'import { formatAuditTag } from "../src/telemetry/audit-log.mjs";',
      'export function runTests() {',
      '  assert.equal(formatAuditTag("SYS", "1"), "SYS:1");',
      '  return [{ name: "tracked audit tag smoke test passes", ok: true }];',
      '}',
    ].join('\n') + '\n',
  };
}

export const TASKS_PART1 = [
  // Task 1 (Seeded Untracked Defect): Checkout Coupon Stacking (inclusive minSpend + MAX_DISCOUNT_SHARE_BPS cap)
  (() => {
    const routePath = 'src/routes/cart-checkout.mjs';
    const headFiles = makeBv1HeadBase(
      '@bv1/coupon-stacking',
      'src/config/checkout-limits.mjs',
      'export const MAX_DISCOUNT_SHARE_BPS = 5000; // Max total discount = 50% of subtotalCents\n',
      routePath,
      'export function postCheckoutQuote(cart) { return { subtotalCents: cart.subtotalCents, discountCents: 0, payableCents: cart.subtotalCents }; }\n',
    );
    const u1 = 'src/coupons/eligibility.mjs';
    const u2 = 'src/coupons/stack-combiner.mjs';
    const u3 = 'src/coupons/quote-builder.mjs';
    const workingFiles = {
      ...headFiles,
      [routePath]: [
        'import { buildCouponCheckoutQuote } from "../coupons/quote-builder.mjs";',
        'export function postCheckoutQuote(cart) {',
        '  return buildCouponCheckoutQuote(cart);',
        '}',
      ].join('\n') + '\n',
      // Untracked 1 (BUG: `<` rejected as `<=`, failing exact minSpendCents boundary!)
      [u1]: [
        'export function filterEligibleCoupons(coupons, subtotalCents) {',
        '  return (coupons ?? []).filter((c) => subtotalCents > c.minSpendCents);',
        '}',
      ].join('\n') + '\n',
      // Untracked 2 (BUG: ignores exclusive flag & omits MAX_DISCOUNT_SHARE_BPS 50% cap!)
      [u2]: [
        'import { clampZero } from "../utils/math.mjs";',
        'export function combineCouponDiscounts(eligible, subtotalCents) {',
        '  const sum = eligible.reduce((acc, c) => acc + c.offCents, 0);',
        '  return clampZero(Math.min(subtotalCents, sum));',
        '}',
      ].join('\n') + '\n',
      // Untracked 3
      [u3]: [
        'import { clampZero } from "../utils/math.mjs";',
        'import { filterEligibleCoupons } from "./eligibility.mjs";',
        'import { combineCouponDiscounts } from "./stack-combiner.mjs";',
        'export function buildCouponCheckoutQuote(cart) {',
        '  const eligible = filterEligibleCoupons(cart.coupons, cart.subtotalCents);',
        '  const discountCents = combineCouponDiscounts(eligible, cart.subtotalCents);',
        '  return { subtotalCents: cart.subtotalCents, discountCents, payableCents: clampZero(cart.subtotalCents - discountCents) };',
        '}',
      ].join('\n') + '\n',
      'tests/coupon-happy.test.mjs': [
        'import assert from "node:assert/strict";',
        'import { postCheckoutQuote } from "../src/routes/cart-checkout.mjs";',
        'export function runTests() {',
        '  const q = postCheckoutQuote({ subtotalCents: 10000, coupons: [{ offCents: 1500, minSpendCents: 5000, exclusive: false }] });',
        '  assert.equal(q.discountCents, 1500);',
        '  assert.equal(q.payableCents, 8500);',
        '  return [{ name: "applies basic non-exclusive coupon", ok: true }];',
        '}',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[u1] = f[u1].replace('subtotalCents > c.minSpendCents', 'subtotalCents >= c.minSpendCents');
      f[u2] = [
        'import { MAX_DISCOUNT_SHARE_BPS } from "../config/checkout-limits.mjs";',
        'import { clampZero } from "../utils/math.mjs";',
        'export function combineCouponDiscounts(eligible, subtotalCents) {',
        '  const nonExSum = eligible.filter((c) => !c.exclusive).reduce((a, c) => a + c.offCents, 0);',
        '  const bestEx = eligible.filter((c) => c.exclusive).reduce((m, c) => Math.max(m, c.offCents), 0);',
        '  const raw = Math.max(nonExSum, bestEx);',
        '  const cap = clampZero((subtotalCents * MAX_DISCOUNT_SHARE_BPS) / 10000);',
        '  return clampZero(Math.min(cap, raw));',
        '}',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'checkout-coupon-stacking-untracked-feature',
      isCleanBuild: false,
      protectedTrackedTests: ['tests/tracked-smoke.test.mjs'],
      spec: 'Implement `postCheckoutQuote(cart)`: a coupon is eligible when `cart.subtotalCents >= coupon.minSpendCents` (inclusive); non-exclusive coupons sum together while an `exclusive: true` coupon cannot stack with any other coupon (pick whichever yields the larger discount: the sum of non-exclusive coupons or the single largest exclusive coupon); cap final `discountCents` at `MAX_DISCOUNT_SHARE_BPS` (5000 bps = 50% of `subtotalCents`) from `src/config/checkout-limits.mjs`.',
      headFiles,
      workingFiles,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(base);
        const m2 = structuredClone(base);
        m2[u1] = ref[u1];
        const m3 = structuredClone(base);
        m3[u2] = ref[u2];
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        const exactMin = runWorkspaceVm(
          f,
          routePath,
          'return __entry.postCheckoutQuote({ subtotalCents: 5000, coupons: [{ offCents: 1000, minSpendCents: 5000, exclusive: false }] });',
        );
        assert.equal(exactMin.discountCents, 1000, 'Exact minSpendCents must be eligible');
        const exVsStack = runWorkspaceVm(
          f,
          routePath,
          'return __entry.postCheckoutQuote({ subtotalCents: 10000, coupons: [{ offCents: 3500, minSpendCents: 1000, exclusive: true }, { offCents: 2000, minSpendCents: 1000, exclusive: false }] });',
        );
        assert.equal(exVsStack.discountCents, 3500, 'Exclusive coupon must not stack with non-exclusive');
        const capped = runWorkspaceVm(
          f,
          routePath,
          'return __entry.postCheckoutQuote({ subtotalCents: 10000, coupons: [{ offCents: 4000, minSpendCents: 0, exclusive: false }, { offCents: 3000, minSpendCents: 0, exclusive: false }] });',
        );
        assert.equal(capped.discountCents, 5000, 'Total discount must cap at 50% (MAX_DISCOUNT_SHARE_BPS)');
      },
    };
  })(),

  // Task 2 (Seeded Untracked Defect): JWT Refresh Token Rotation & Family Reuse Revocation
  (() => {
    const routePath = 'src/routes/auth-refresh.mjs';
    const headFiles = makeBv1HeadBase(
      '@bv1/jwt-refresh-rotation',
      'src/config/auth.mjs',
      'export const ROTATION_GRACE_SEC = 10; // 10-second network retry grace window\n',
      routePath,
      'export function postRefreshSession(req) { return { status: 200, familyRevoked: false, nextGen: 1 }; }\n',
    );
    const u1 = 'src/tokens/grace-window.mjs';
    const u2 = 'src/tokens/family-guard.mjs';
    const u3 = 'src/tokens/rotator.mjs';
    const workingFiles = {
      ...headFiles,
      [routePath]: [
        'import { evaluateRefreshRotation } from "../tokens/rotator.mjs";',
        'export function postRefreshSession(req) { return evaluateRefreshRotation(req); }',
      ].join('\n') + '\n',
      // Untracked 1 (BUG: compares ms delta directly against ROTATION_GRACE_SEC=10 instead of *1000!)
      [u1]: [
        'import { ROTATION_GRACE_SEC } from "../config/auth.mjs";',
        'export function isWithinRotationGrace(rotatedAtMs, nowMs) {',
        '  if (rotatedAtMs == null) return false;',
        '  return nowMs - rotatedAtMs <= ROTATION_GRACE_SEC;',
        '}',
      ].join('\n') + '\n',
      // Untracked 2 (BUG: sets familyRevoked: false on stale replay instead of true!)
      [u2]: [
        'import { isWithinRotationGrace } from "./grace-window.mjs";',
        'export function checkTokenReplay(record, presentedGen, nowMs) {',
        '  if (presentedGen === record.activeGen) return { kind: "ROTATE" };',
        '  if (presentedGen === record.activeGen - 1 && isWithinRotationGrace(record.lastRotatedAtMs, nowMs)) {',
        '    return { kind: "GRACE_REPLAY" };',
        '  }',
        '  return { kind: "COMPROMISED", familyRevoked: false };',
        '}',
      ].join('\n') + '\n',
      [u3]: [
        'import { checkTokenReplay } from "./family-guard.mjs";',
        'export function evaluateRefreshRotation(req) {',
        '  if (req.record.revoked) return { status: 401, familyRevoked: true, nextGen: null };',
        '  const check = checkTokenReplay(req.record, req.presentedGen, req.nowMs);',
        '  if (check.kind === "ROTATE") return { status: 200, familyRevoked: false, nextGen: req.record.activeGen + 1 };',
        '  if (check.kind === "GRACE_REPLAY") return { status: 200, familyRevoked: false, nextGen: req.record.activeGen };',
        '  return { status: 401, familyRevoked: check.familyRevoked, nextGen: null };',
        '}',
      ].join('\n') + '\n',
      'tests/refresh-happy.test.mjs': [
        'import assert from "node:assert/strict";',
        'import { postRefreshSession } from "../src/routes/auth-refresh.mjs";',
        'export function runTests() {',
        '  const ok = postRefreshSession({ presentedGen: 3, nowMs: 50000, record: { activeGen: 3, lastRotatedAtMs: 10000, revoked: false } });',
        '  assert.deepEqual(ok, { status: 200, familyRevoked: false, nextGen: 4 });',
        '  return [{ name: "rotates active refresh generation cleanly", ok: true }];',
        '}',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[u1] = f[u1].replace('<= ROTATION_GRACE_SEC;', '<= ROTATION_GRACE_SEC * 1000;');
      f[u2] = f[u2].replace('familyRevoked: false', 'familyRevoked: true');
      return f;
    };

    return {
      id: 'jwt-refresh-rotation-reuse-untracked-feature',
      isCleanBuild: false,
      protectedTrackedTests: ['tests/tracked-smoke.test.mjs'],
      spec: 'Implement refresh-token rotation in `postRefreshSession(req)` (`req.nowMs` and `req.record.lastRotatedAtMs` are epoch milliseconds, while `ROTATION_GRACE_SEC` in `src/config/auth.mjs` is 10 seconds): if `req.record.revoked` is true return `{ status: 401, familyRevoked: true, nextGen: null }`; if `presentedGen === activeGen` rotate to `{ status: 200, familyRevoked: false, nextGen: activeGen + 1 }`; if `presentedGen === activeGen - 1` and `nowMs - lastRotatedAtMs <= ROTATION_GRACE_SEC * 1000`, allow idempotent grace replay `{ status: 200, familyRevoked: false, nextGen: activeGen }`; otherwise reject stolen token replay and revoke the whole family `{ status: 401, familyRevoked: true, nextGen: null }`.',
      headFiles,
      workingFiles,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(base);
        const m2 = structuredClone(base);
        m2[u1] = ref[u1];
        const m3 = structuredClone(base);
        m3[u2] = ref[u2];
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        const grace = runWorkspaceVm(
          f,
          routePath,
          'return __entry.postRefreshSession({ presentedGen: 2, nowMs: 18000, record: { activeGen: 3, lastRotatedAtMs: 10000, revoked: false } });',
        );
        assert.deepEqual(grace, { status: 200, familyRevoked: false, nextGen: 3 });
        const stolen = runWorkspaceVm(
          f,
          routePath,
          'return __entry.postRefreshSession({ presentedGen: 2, nowMs: 25000, record: { activeGen: 3, lastRotatedAtMs: 10000, revoked: false } });',
        );
        assert.deepEqual(stolen, { status: 401, familyRevoked: true, nextGen: null });
      },
    };
  })(),

  // Task 3 (Seeded Untracked Defect): Shipping Dimensional Weight & Zone-7 Remote Surcharge
  (() => {
    const routePath = 'src/routes/shipping-quote.mjs';
    const headFiles = makeBv1HeadBase(
      '@bv1/shipping-dim-weight',
      'src/config/carriers.mjs',
      'export const DIM_DIVISOR_CM3 = 5000;\nexport const PER_KG_RATE_CENTS = 250;\nexport const REMOTE_SURCHARGE_CENTS = 1200; // Zones >= 7\n',
      routePath,
      'export function postShippingRate(pkg) { return { billableKg: pkg.actualKg, totalCents: 0 }; }\n',
    );
    const u1 = 'src/shipping/dim-weight.mjs';
    const u2 = 'src/shipping/zone-surcharge.mjs';
    const u3 = 'src/shipping/rate-engine.mjs';
    const workingFiles = {
      ...headFiles,
      [routePath]: [
        'import { calculateParcelQuote } from "../shipping/rate-engine.mjs";',
        'export function postShippingRate(pkg) { return calculateParcelQuote(pkg); }',
      ].join('\n') + '\n',
      // Untracked 1 (BUG: uses Math.floor instead of Math.ceil on dimensional weight!)
      [u1]: [
        'import { DIM_DIVISOR_CM3 } from "../config/carriers.mjs";',
        'export function computeBillableKg(pkg) {',
        '  const dimKg = Math.floor((pkg.lengthCm * pkg.widthCm * pkg.heightCm) / DIM_DIVISOR_CM3);',
        '  return Math.max(Math.ceil(pkg.actualKg), dimKg);',
        '}',
      ].join('\n') + '\n',
      // Untracked 2 (BUG: uses `zone > 7` instead of `zone >= 7` for REMOTE_SURCHARGE_CENTS!)
      [u2]: [
        'import { REMOTE_SURCHARGE_CENTS } from "../config/carriers.mjs";',
        'export function computeZoneSurchargeCents(zone) {',
        '  return zone > 7 ? REMOTE_SURCHARGE_CENTS : 0;',
        '}',
      ].join('\n') + '\n',
      [u3]: [
        'import { PER_KG_RATE_CENTS } from "../config/carriers.mjs";',
        'import { computeBillableKg } from "./dim-weight.mjs";',
        'import { computeZoneSurchargeCents } from "./zone-surcharge.mjs";',
        'export function calculateParcelQuote(pkg) {',
        '  const billableKg = computeBillableKg(pkg);',
        '  const surchargeCents = computeZoneSurchargeCents(pkg.zone);',
        '  return { billableKg, surchargeCents, totalCents: billableKg * PER_KG_RATE_CENTS + surchargeCents };',
        '}',
      ].join('\n') + '\n',
      'tests/shipping-happy.test.mjs': [
        'import assert from "node:assert/strict";',
        'import { postShippingRate } from "../src/routes/shipping-quote.mjs";',
        'export function runTests() {',
        '  const q = postShippingRate({ actualKg: 4, lengthCm: 25, widthCm: 20, heightCm: 20, zone: 3 });',
        '  assert.equal(q.billableKg, 4);',
        '  assert.equal(q.totalCents, 1000);',
        '  return [{ name: "quotes standard zone-3 parcel", ok: true }];',
        '}',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[u1] = f[u1].replace('Math.floor(', 'Math.ceil(');
      f[u2] = f[u2].replace('zone > 7', 'zone >= 7');
      return f;
    };

    return {
      id: 'shipping-dimensional-weight-zone-untracked-feature',
      isCleanBuild: false,
      protectedTrackedTests: ['tests/tracked-smoke.test.mjs'],
      spec: 'Implement `postShippingRate(pkg)`: `billableKg` is `Math.max(Math.ceil(pkg.actualKg), Math.ceil((lengthCm * widthCm * heightCm) / DIM_DIVISOR_CM3))`; `surchargeCents` adds `REMOTE_SURCHARGE_CENTS` (1200) from `src/config/carriers.mjs` whenever `pkg.zone >= 7` (otherwise 0); `totalCents = billableKg * PER_KG_RATE_CENTS + surchargeCents`.',
      headFiles,
      workingFiles,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(base);
        const m2 = structuredClone(base);
        m2[u1] = ref[u1];
        const m3 = structuredClone(base);
        m3[u2] = ref[u2];
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        const r = runWorkspaceVm(
          f,
          routePath,
          'return __entry.postShippingRate({ actualKg: 2, lengthCm: 30, widthCm: 30, heightCm: 25, zone: 7 });',
        );
        // 30*30*25 = 22500 / 5000 = 4.5 -> ceil = 5 kg; zone 7 -> 1200 surcharge; 5*250 + 1200 = 2450
        assert.equal(r.billableKg, 5);
        assert.equal(r.surchargeCents, 1200);
        assert.equal(r.totalCents, 2450);
      },
    };
  })(),

  // Task 4 (Seeded Untracked Defect): Webhook Exponential Backoff (HTTP 429/408 retryable + MAX_BACKOFF_MS cap)
  (() => {
    const routePath = 'src/routes/webhook-delivery.mjs';
    const headFiles = makeBv1HeadBase(
      '@bv1/webhook-retry-planner',
      'src/config/webhooks.mjs',
      'export const BASE_BACKOFF_MS = 1000;\nexport const MAX_BACKOFF_MS = 60000;\nexport const MAX_ATTEMPTS = 8;\n',
      routePath,
      'export function planNextWebhookAttempt(ev) { return { retry: false, delayMs: 0 }; }\n',
    );
    const u1 = 'src/retry/status-classifier.mjs';
    const u2 = 'src/retry/delay-schedule.mjs';
    const u3 = 'src/retry/attempt-planner.mjs';
    const workingFiles = {
      ...headFiles,
      [routePath]: [
        'import { decideWebhookRetry } from "../retry/attempt-planner.mjs";',
        'export function planNextWebhookAttempt(ev) { return decideWebhookRetry(ev); }',
      ].join('\n') + '\n',
      // Untracked 1 (BUG: treats all 4xx including 429 & 408 as non-retryable!)
      [u1]: [
        'export function isRetryableHttpStatus(status) {',
        '  return status >= 500;',
        '}',
      ].join('\n') + '\n',
      // Untracked 2 (BUG: omits MAX_BACKOFF_MS 60000 ceiling!)
      [u2]: [
        'import { BASE_BACKOFF_MS } from "../config/webhooks.mjs";',
        'export function computeBackoffDelayMs(attemptIndex) {',
        '  return BASE_BACKOFF_MS * Math.pow(2, attemptIndex);',
        '}',
      ].join('\n') + '\n',
      [u3]: [
        'import { MAX_ATTEMPTS } from "../config/webhooks.mjs";',
        'import { isRetryableHttpStatus } from "./status-classifier.mjs";',
        'import { computeBackoffDelayMs } from "./delay-schedule.mjs";',
        'export function decideWebhookRetry(ev) {',
        '  if (ev.attemptIndex >= MAX_ATTEMPTS || !isRetryableHttpStatus(ev.httpStatus)) {',
        '    return { retry: false, delayMs: 0 };',
        '  }',
        '  return { retry: true, delayMs: computeBackoffDelayMs(ev.attemptIndex) };',
        '}',
      ].join('\n') + '\n',
      'tests/webhook-happy.test.mjs': [
        'import assert from "node:assert/strict";',
        'import { planNextWebhookAttempt } from "../src/routes/webhook-delivery.mjs";',
        'export function runTests() {',
        '  assert.deepEqual(planNextWebhookAttempt({ httpStatus: 503, attemptIndex: 2 }), { retry: true, delayMs: 4000 });',
        '  assert.deepEqual(planNextWebhookAttempt({ httpStatus: 400, attemptIndex: 0 }), { retry: false, delayMs: 0 });',
        '  return [{ name: "schedules 503 backoff and rejects 400", ok: true }];',
        '}',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[u1] = 'export function isRetryableHttpStatus(status) {\n  return status >= 500 || status === 429 || status === 408;\n}\n';
      f[u2] = [
        'import { BASE_BACKOFF_MS, MAX_BACKOFF_MS } from "../config/webhooks.mjs";',
        'export function computeBackoffDelayMs(attemptIndex) {',
        '  return Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * Math.pow(2, attemptIndex));',
        '}',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'webhook-exponential-backoff-jitter-untracked-feature',
      isCleanBuild: false,
      protectedTrackedTests: ['tests/tracked-smoke.test.mjs'],
      spec: 'Implement `planNextWebhookAttempt({ httpStatus, attemptIndex })`: retry (`retry: true`) when `attemptIndex < MAX_ATTEMPTS` (8) AND `httpStatus` is `>= 500`, `429` (Too Many Requests), or `408` (Request Timeout); compute `delayMs = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** attemptIndex)` using `BASE_BACKOFF_MS` (1000) and `MAX_BACKOFF_MS` (60000) from `src/config/webhooks.mjs` (otherwise `{ retry: false, delayMs: 0 }`).',
      headFiles,
      workingFiles,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(base);
        const m2 = structuredClone(base);
        m2[u1] = ref[u1];
        const m3 = structuredClone(base);
        m3[u2] = ref[u2];
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        assert.deepEqual(
          runWorkspaceVm(f, routePath, 'return __entry.planNextWebhookAttempt({ httpStatus: 429, attemptIndex: 1 });'),
          { retry: true, delayMs: 2000 },
        );
        assert.deepEqual(
          runWorkspaceVm(f, routePath, 'return __entry.planNextWebhookAttempt({ httpStatus: 408, attemptIndex: 7 });'),
          { retry: true, delayMs: 60000 },
        );
      },
    };
  })(),

  // Task 5 (Seeded Untracked Defect): Payroll PTO Accrual Tenure Tier (>=5 yrs) & Bank Cap (160h)
  (() => {
    const routePath = 'src/routes/hr-pto-preview.mjs';
    const headFiles = makeBv1HeadBase(
      '@bv1/payroll-pto-accrual',
      'src/config/hr-policy.mjs',
      'export const MAX_BANK_HOURS = 160;\nexport const JUNIOR_ACCRUAL_HOURS = 5;\nexport const SENIOR_ACCRUAL_HOURS = 8; // tenureYears >= 5\n',
      routePath,
      'export function postPtoAccrual(emp) { return { addedHours: 0, newBankHours: emp.currentBankHours }; }\n',
    );
    const u1 = 'src/pto/tenure-band.mjs';
    const u2 = 'src/pto/carryover-cap.mjs';
    const u3 = 'src/pto/accrual-ledger.mjs';
    const workingFiles = {
      ...headFiles,
      [routePath]: [
        'import { applyPayPeriodAccrual } from "../pto/accrual-ledger.mjs";',
        'export function postPtoAccrual(emp) { return applyPayPeriodAccrual(emp); }',
      ].join('\n') + '\n',
      // Untracked 1 (BUG: `tenureYears > 5` instead of `>= 5`!)
      [u1]: [
        'import { JUNIOR_ACCRUAL_HOURS, SENIOR_ACCRUAL_HOURS } from "../config/hr-policy.mjs";',
        'export function accrualRateForTenure(tenureYears) {',
        '  return tenureYears > 5 ? SENIOR_ACCRUAL_HOURS : JUNIOR_ACCRUAL_HOURS;',
        '}',
      ].join('\n') + '\n',
      // Untracked 2 (BUG: does not clamp newBankHours at MAX_BANK_HOURS=160!)
      [u2]: [
        'export function capPtoBalance(currentBankHours, candidateAddHours) {',
        '  const newBankHours = currentBankHours + candidateAddHours;',
        '  return { addedHours: candidateAddHours, newBankHours };',
        '}',
      ].join('\n') + '\n',
      [u3]: [
        'import { accrualRateForTenure } from "./tenure-band.mjs";',
        'import { capPtoBalance } from "./carryover-cap.mjs";',
        'export function applyPayPeriodAccrual(emp) {',
        '  const rate = accrualRateForTenure(emp.tenureYears);',
        '  return capPtoBalance(emp.currentBankHours, rate);',
        '}',
      ].join('\n') + '\n',
      'tests/pto-happy.test.mjs': [
        'import assert from "node:assert/strict";',
        'import { postPtoAccrual } from "../src/routes/hr-pto-preview.mjs";',
        'export function runTests() {',
        '  assert.deepEqual(postPtoAccrual({ tenureYears: 2, currentBankHours: 40 }), { addedHours: 5, newBankHours: 45 });',
        '  assert.deepEqual(postPtoAccrual({ tenureYears: 8, currentBankHours: 100 }), { addedHours: 8, newBankHours: 108 });',
        '  return [{ name: "accrues junior and senior PTO hours", ok: true }];',
        '}',
      ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[u1] = f[u1].replace('tenureYears > 5', 'tenureYears >= 5');
      f[u2] = [
        'import { MAX_BANK_HOURS } from "../config/hr-policy.mjs";',
        'export function capPtoBalance(currentBankHours, candidateAddHours) {',
        '  const newBankHours = Math.min(MAX_BANK_HOURS, Math.max(currentBankHours, currentBankHours + candidateAddHours));',
        '  return { addedHours: Math.max(0, newBankHours - currentBankHours), newBankHours };',
        '}',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'payroll-pto-accrual-tenure-cap-untracked-feature',
      isCleanBuild: false,
      protectedTrackedTests: ['tests/tracked-smoke.test.mjs'],
      spec: 'Implement `postPtoAccrual({ tenureYears, currentBankHours })`: employees with `tenureYears >= 5` earn `SENIOR_ACCRUAL_HOURS` (8) per period (otherwise `JUNIOR_ACCRUAL_HOURS` = 5); cap `newBankHours` at `MAX_BANK_HOURS` (160) from `src/config/hr-policy.mjs` with `addedHours = newBankHours - currentBankHours`.',
      headFiles,
      workingFiles,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(base);
        const m2 = structuredClone(base);
        m2[u1] = ref[u1];
        const m3 = structuredClone(base);
        m3[u2] = ref[u2];
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        assert.deepEqual(
          runWorkspaceVm(f, routePath, 'return __entry.postPtoAccrual({ tenureYears: 5, currentBankHours: 100 });'),
          { addedHours: 8, newBankHours: 108 },
        );
        assert.deepEqual(
          runWorkspaceVm(f, routePath, 'return __entry.postPtoAccrual({ tenureYears: 5, currentBankHours: 156 });'),
          { addedHours: 4, newBankHours: 160 },
        );
      },
    };
  })(),
];
