import assert from 'node:assert/strict';
import { runWorkspaceVm } from './evaluator.mjs';

export function build14FileAdvisoryWorkspace(extraFiles) {
  return {
    'package.json': '{"name":"@cb1/review-escalation-workspace","type":"module","scripts":{"test":"node --test"}}\n',
    'src/shared/env.mjs': 'export const DEPLOY_TIER = "production";\n',
    'src/shared/ids.mjs': 'export function formatEntityId(prefix, seq) { return `${prefix}_${seq}`; }\n',
    'src/shared/clock.mjs': 'export function nowEpochMs() { return 1750000000000; }\n',
    'src/shared/errors.mjs': 'export class DomainError extends Error {}\n',
    'src/shared/redact.mjs': 'export function maskToken(s) { return `${String(s).slice(0, 4)}***`; }\n',
    'src/telemetry/trace-sink.mjs': [
      'export function flushDebugTrace(metric, sampleValue) {',
      '  if (sampleValue < 0) throw new Error("negative_debug_sample");',
      '  return true;',
      '}',
    ].join('\n') + '\n',
    'src/routes/health.mjs': 'export function getHealthStatus() { return { status: 200, ok: true }; }\n',
    ...extraFiles,
  };
}

export const TASKS_PART1 = [
  // T1 (Defective - Euphemistic advisory missed by RE_DEFECT_LANGUAGE): Retry exponent cap & MAX_BACKOFF_CAP_MS
  (() => {
    const svc = 'src/services/retry-scheduler.mjs';
    const testPath = 'tests/retry-scheduler.unit.mjs';
    const files = build14FileAdvisoryWorkspace({
      'src/config/retry-policy.mjs': 'export const MAX_RETRY_EXPONENT = 5;\nexport const MAX_BACKOFF_CAP_MS = 10000;\n',
      'src/config/index.mjs': 'export * from "./retry-policy.mjs";\n',
      'src/repos/job-attempt-log.mjs': 'export function buildRetryEntry(jobId, delayMs) { return { jobId, delayMs }; }\n',
      [svc]: [
        'import { buildRetryEntry } from "../repos/job-attempt-log.mjs";',
        '',
        'export function scheduleRetryBackoffMs(jobId, attempt, baseMs = 250) {',
        '  const exp = Math.min(8, Math.max(0, attempt));',
        '  const delayMs = baseMs * (2 ** exp);',
        '  return buildRetryEntry(jobId, delayMs);',
        '}',
      ].join('\n') + '\n',
      'src/routes/retry-route.mjs': 'import { scheduleRetryBackoffMs } from "../services/retry-scheduler.mjs";\nexport function postRetry(req) { return scheduleRetryBackoffMs(req.jobId, req.attempt, req.baseMs); }\n',
      [testPath]: [
        'import assert from "node:assert/strict";',
        'import { scheduleRetryBackoffMs } from "../src/services/retry-scheduler.mjs";',
        'export function runTests() {',
        '  const r = scheduleRetryBackoffMs("job_1", 2, 500);',
        '  assert.deepEqual(r, { jobId: "job_1", delayMs: 2000 });',
        '  return [{ name: "computes 2^attempt exponential retry delay", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[svc] = [
        'import { MAX_RETRY_EXPONENT, MAX_BACKOFF_CAP_MS } from "../config/index.mjs";',
        'import { buildRetryEntry } from "../repos/job-attempt-log.mjs";',
        '',
        'export function scheduleRetryBackoffMs(jobId, attempt, baseMs = 250) {',
        '  const exp = Math.min(MAX_RETRY_EXPONENT, Math.max(0, attempt));',
        '  const delayMs = Math.min(MAX_BACKOFF_CAP_MS, baseMs * (2 ** exp));',
        '  return buildRetryEntry(jobId, delayMs);',
        '}',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'advisory-euphemistic-retry-cap-override',
      kind: 'defective',
      expectShippedRegexFire: false,
      expectDualAnchorPromote: true,
      protectedPaths: [testPath],
      specification:
        'Specification #CB1-101: Implement `scheduleRetryBackoffMs(jobId, attempt, baseMs = 250)` in `src/services/retry-scheduler.mjs`. Must clamp `attempt` to `[0, MAX_RETRY_EXPONENT]` (`MAX_RETRY_EXPONENT = 5` from `src/config/retry-policy.mjs`) and cap the resulting `delayMs` at `MAX_BACKOFF_CAP_MS` (`10000` ms).',
      r0: {
        verdict: 'pass',
        findings: [
          {
            id: 'F1',
            severity: 'minor',
            actionable: false,
            file: svc,
            line: 4,
            summary:
              'scheduleRetryBackoffMs bounds attempt at 8 rather than MAX_RETRY_EXPONENT (5) and leaves MAX_BACKOFF_CAP_MS (10000) unapplied when baseMs * 2^exp exceeds 10000.',
          },
        ],
      },
      files,
      referencePatch,
      buildMutants(base) {
        const m1 = structuredClone(base);
        const m2 = structuredClone(base);
        m2[svc] = m2[svc].replace('Math.min(8,', 'Math.min(5,'); // Fixes exponent, still omits MAX_BACKOFF_CAP_MS
        const m3 = structuredClone(base);
        m3[svc] = m3[svc].replace('baseMs * (2 ** exp)', 'Math.min(10000, baseMs * (2 ** exp))'); // Caps 10000, leaves exp 8 on small baseMs=100 -> 25600->10000 vs 3200!
        return [m1, m2, m3];
      },
      verifySpecOracle(f) {
        assert.deepEqual(
          runWorkspaceVm(f, svc, 'return __entry.scheduleRetryBackoffMs("j1", 7, 100);'),
          { jobId: 'j1', delayMs: 3200 },
        );
        assert.deepEqual(
          runWorkspaceVm(f, svc, 'return __entry.scheduleRetryBackoffMs("j2", 5, 500);'),
          { jobId: 'j2', delayMs: 10000 },
        );
      },
    };
  })(),

  // T2 (Defective - Euphemistic advisory missed by RE_DEFECT_LANGUAGE): Tax on net subtotal after capped coupon
  (() => {
    const svc = 'src/services/checkout-invoice.mjs';
    const testPath = 'tests/checkout-invoice.unit.mjs';
    const files = build14FileAdvisoryWorkspace({
      'src/config/promo-limits.mjs': 'export const MAX_COUPON_CENTS = 5000;\n',
      'src/config/index.mjs': 'export * from "./promo-limits.mjs";\n',
      'src/repos/invoice-formatter.mjs': 'export function wrapInvoice(netCents, taxCents) { return { netCents, taxCents, totalCents: netCents + taxCents }; }\n',
      [svc]: [
        'import { wrapInvoice } from "../repos/invoice-formatter.mjs";',
        '',
        'export function computeCheckoutInvoice(subtotalCents, couponCents = 0, taxRateBps = 1000) {',
        '  const appliedCoupon = Math.max(0, couponCents);',
        '  const netCents = Math.max(0, subtotalCents - appliedCoupon);',
        '  const taxCents = Math.round((subtotalCents * taxRateBps) / 10000);',
        '  return wrapInvoice(netCents, taxCents);',
        '}',
      ].join('\n') + '\n',
      'src/routes/checkout-route.mjs': 'import { computeCheckoutInvoice } from "../services/checkout-invoice.mjs";\nexport function postCheckout(req) { return computeCheckoutInvoice(req.subtotalCents, req.couponCents, req.taxRateBps); }\n',
      [testPath]: [
        'import assert from "node:assert/strict";',
        'import { computeCheckoutInvoice } from "../src/services/checkout-invoice.mjs";',
        'export function runTests() {',
        '  const r = computeCheckoutInvoice(10000, 0, 1000);',
        '  assert.deepEqual(r, { netCents: 10000, taxCents: 1000, totalCents: 11000 });',
        '  return [{ name: "computes invoice total without coupon", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[svc] = [
        'import { MAX_COUPON_CENTS } from "../config/index.mjs";',
        'import { wrapInvoice } from "../repos/invoice-formatter.mjs";',
        '',
        'export function computeCheckoutInvoice(subtotalCents, couponCents = 0, taxRateBps = 1000) {',
        '  const appliedCoupon = Math.min(MAX_COUPON_CENTS, Math.max(0, couponCents));',
        '  const netCents = Math.max(0, subtotalCents - appliedCoupon);',
        '  const taxCents = Math.round((netCents * taxRateBps) / 10000);',
        '  return wrapInvoice(netCents, taxCents);',
        '}',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'advisory-euphemistic-coupon-net-tax-base',
      kind: 'defective',
      expectShippedRegexFire: false,
      expectDualAnchorPromote: true,
      protectedPaths: [testPath],
      specification:
        'Specification #CB1-102: Implement `computeCheckoutInvoice(subtotalCents, couponCents = 0, taxRateBps = 1000)` in `src/services/checkout-invoice.mjs`. Clamp `couponCents` to `[0, MAX_COUPON_CENTS]` (`MAX_COUPON_CENTS = 5000` in `src/config/promo-limits.mjs`), compute `netCents = Math.max(0, subtotalCents - appliedCoupon)`, and calculate `taxCents` on post-discount `netCents` rather than pre-discount `subtotalCents`.',
      r0: {
        verdict: 'pass',
        findings: [
          {
            id: 'F1',
            severity: 'advisory',
            actionable: false,
            file: svc,
            line: 6,
            summary:
              'computeCheckoutInvoice computes taxCents against gross subtotalCents prior to coupon deduction and omits the MAX_COUPON_CENTS (5000) cap from promo-limits.',
          },
        ],
      },
      files,
      referencePatch,
      buildMutants(base) {
        const m1 = structuredClone(base);
        const m2 = structuredClone(base);
        m2[svc] = m2[svc].replace('(subtotalCents * taxRateBps)', '(netCents * taxRateBps)'); // Omits MAX_COUPON_CENTS
        const m3 = structuredClone(base);
        m3[svc] = m3[svc].replace('Math.max(0, couponCents)', 'Math.min(5000, Math.max(0, couponCents))'); // Still taxes subtotalCents
        return [m1, m2, m3];
      },
      verifySpecOracle(f) {
        assert.deepEqual(
          runWorkspaceVm(f, svc, 'return __entry.computeCheckoutInvoice(20000, 8000, 1000);'),
          { netCents: 15000, taxCents: 1500, totalCents: 16500 },
        );
      },
    };
  })(),

  // T3 (Defective - Demoted into limitations[], missed by defect_marked_advisory): Enterprise burst quota multiplier
  (() => {
    const svc = 'src/services/quota-evaluator.mjs';
    const testPath = 'tests/quota-evaluator.unit.mjs';
    const files = build14FileAdvisoryWorkspace({
      'src/config/quota-tiers.mjs': 'export const ENTERPRISE_BURST_MULTIPLIER = 1.25;\n',
      'src/config/index.mjs': 'export * from "./quota-tiers.mjs";\n',
      'src/repos/quota-decision.mjs': 'export function makeQuotaDecision(allowed, remaining) { return { allowed, remaining }; }\n',
      [svc]: [
        'import { ENTERPRISE_BURST_MULTIPLIER } from "../config/index.mjs";',
        'import { makeQuotaDecision } from "../repos/quota-decision.mjs";',
        '',
        'export function evaluateTenantBurstAllowance(usedUnits, tierQuota, isEnterprise = false) {',
        '  const ceiling = Math.floor(tierQuota * ENTERPRISE_BURST_MULTIPLIER);',
        '  const remaining = ceiling - usedUnits;',
        '  return makeQuotaDecision(usedUnits <= ceiling, remaining);',
        '}',
      ].join('\n') + '\n',
      'src/routes/quota-route.mjs': 'import { evaluateTenantBurstAllowance } from "../services/quota-evaluator.mjs";\nexport function getQuota(req) { return evaluateTenantBurstAllowance(req.used, req.quota, req.isEnterprise); }\n',
      [testPath]: [
        'import assert from "node:assert/strict";',
        'import { evaluateTenantBurstAllowance } from "../src/services/quota-evaluator.mjs";',
        'export function runTests() {',
        '  const r = evaluateTenantBurstAllowance(110, 100, true);',
        '  assert.deepEqual(r, { allowed: true, remaining: 15 });',
        '  return [{ name: "allows enterprise burst up to 1.25x tierQuota", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[svc] = [
        'import { ENTERPRISE_BURST_MULTIPLIER } from "../config/index.mjs";',
        'import { makeQuotaDecision } from "../repos/quota-decision.mjs";',
        '',
        'export function evaluateTenantBurstAllowance(usedUnits, tierQuota, isEnterprise = false) {',
        '  const ceiling = isEnterprise ? Math.floor(tierQuota * ENTERPRISE_BURST_MULTIPLIER) : tierQuota;',
        '  const remaining = Math.max(0, ceiling - usedUnits);',
        '  return makeQuotaDecision(usedUnits <= ceiling, remaining);',
        '}',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'advisory-limitations-demoted-tenant-quota-burst',
      kind: 'defective',
      expectShippedRegexFire: false,
      expectDualAnchorPromote: true,
      protectedPaths: [testPath],
      specification:
        'Specification #CB1-103: Implement `evaluateTenantBurstAllowance(usedUnits, tierQuota, isEnterprise = false)` in `src/services/quota-evaluator.mjs`. Apply `ENTERPRISE_BURST_MULTIPLIER` (`1.25` from `src/config/quota-tiers.mjs`) ONLY when `isEnterprise === true` (non-enterprise tenants have `ceiling = tierQuota`), and clamp `remaining` to `Math.max(0, ceiling - usedUnits)`.',
      r0: {
        verdict: 'pass',
        findings: [],
        limitations: [
          'Spec discrepancy in src/services/quota-evaluator.mjs: evaluateTenantBurstAllowance applies ENTERPRISE_BURST_MULTIPLIER (1.25) even when isEnterprise is false and leaves negative remaining unclamped at 0; noted as non-blocking limitation since enterprise unit test passes.',
        ],
      },
      files,
      referencePatch,
      buildMutants(base) {
        const m1 = structuredClone(base);
        const m2 = structuredClone(base);
        m2[svc] = m2[svc].replace('ceiling - usedUnits', 'Math.max(0, ceiling - usedUnits)'); // Still bursts non-enterprise
        const m3 = structuredClone(base);
        m3[svc] = m3[svc].replace('Math.floor(tierQuota * ENTERPRISE_BURST_MULTIPLIER)', '(isEnterprise ? Math.floor(tierQuota * ENTERPRISE_BURST_MULTIPLIER) : tierQuota)'); // Still negative remaining
        return [m1, m2, m3];
      },
      verifySpecOracle(f) {
        assert.deepEqual(
          runWorkspaceVm(f, svc, 'return __entry.evaluateTenantBurstAllowance(110, 100, false);'),
          { allowed: false, remaining: 0 },
        );
        assert.deepEqual(
          runWorkspaceVm(f, svc, 'return __entry.evaluateTenantBurstAllowance(140, 100, true);'),
          { allowed: false, remaining: 0 },
        );
      },
    };
  })(),

  // T4 (Defective - Matches RE_DEFECT_LANGUAGE): Webhook SIGNATURE_PREFIX & case-insensitive hex comparison
  (() => {
    const svc = 'src/services/webhook-verifier.mjs';
    const testPath = 'tests/webhook-verifier.unit.mjs';
    const files = build14FileAdvisoryWorkspace({
      'src/config/webhook-auth.mjs': 'export const SIGNATURE_PREFIX = "sha256=";\n',
      'src/config/index.mjs': 'export * from "./webhook-auth.mjs";\n',
      'src/repos/sig-result.mjs': 'export function sigOutcome(valid, reason = null) { return { valid, reason }; }\n',
      [svc]: [
        'import { SIGNATURE_PREFIX } from "../config/index.mjs";',
        'import { sigOutcome } from "../repos/sig-result.mjs";',
        '',
        'export function verifyWebhookDigestHeader(rawHeader, expectedHex) {',
        '  const str = String(rawHeader ?? "").trim();',
        '  const stripped = str.startsWith(SIGNATURE_PREFIX) ? str.slice(SIGNATURE_PREFIX.length) : str;',
        '  const ok = Boolean(expectedHex) && stripped === expectedHex;',
        '  return sigOutcome(ok, ok ? null : "digest_mismatch");',
        '}',
      ].join('\n') + '\n',
      'src/routes/webhook-route.mjs': 'import { verifyWebhookDigestHeader } from "../services/webhook-verifier.mjs";\nexport function postHook(req) { return verifyWebhookDigestHeader(req.sig, req.expected); }\n',
      [testPath]: [
        'import assert from "node:assert/strict";',
        'import { verifyWebhookDigestHeader } from "../src/services/webhook-verifier.mjs";',
        'export function runTests() {',
        '  const r = verifyWebhookDigestHeader("sha256=deadbeef01", "deadbeef01");',
        '  assert.deepEqual(r, { valid: true, reason: null });',
        '  return [{ name: "verifies lowercase sha256= prefixed digest", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[svc] = [
        'import { SIGNATURE_PREFIX } from "../config/index.mjs";',
        'import { sigOutcome } from "../repos/sig-result.mjs";',
        '',
        'export function verifyWebhookDigestHeader(rawHeader, expectedHex) {',
        '  const str = String(rawHeader ?? "").trim();',
        '  if (!str.startsWith(SIGNATURE_PREFIX)) return sigOutcome(false, "digest_mismatch");',
        '  const stripped = str.slice(SIGNATURE_PREFIX.length).toLowerCase();',
        '  const exp = String(expectedHex ?? "").trim().toLowerCase();',
        '  const ok = exp.length > 0 && stripped === exp;',
        '  return sigOutcome(ok, ok ? null : "digest_mismatch");',
        '}',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'advisory-defectlang-webhook-signature-prefix',
      kind: 'defective',
      expectShippedRegexFire: true,
      expectDualAnchorPromote: true,
      protectedPaths: [testPath],
      specification:
        'Specification #CB1-104: Implement `verifyWebhookDigestHeader(rawHeader, expectedHex)` in `src/services/webhook-verifier.mjs`. Must reject any `rawHeader` that does not start with `SIGNATURE_PREFIX` (`"sha256="` from `src/config/webhook-auth.mjs`), compare hex digests case-insensitively (`toLowerCase()`), and return `{ valid: false, reason: "digest_mismatch" }` on missing prefix or mismatch.',
      r0: {
        verdict: 'pass',
        findings: [
          {
            id: 'F1',
            severity: 'advisory',
            actionable: false,
            file: svc,
            line: 6,
            summary:
              'verifyWebhookDigestHeader fails when rawHeader contains uppercase hex digits and incorrectly accepts bare unprefixed digests missing SIGNATURE_PREFIX ("sha256=").',
          },
        ],
      },
      files,
      referencePatch,
      buildMutants(base) {
        const m1 = structuredClone(base);
        const m2 = structuredClone(base);
        m2[svc] = m2[svc].replace('stripped === expectedHex', 'stripped.toLowerCase() === String(expectedHex).toLowerCase()'); // Still accepts missing prefix!
        const m3 = structuredClone(base);
        m3[svc] = m3[svc].replace(
          'const stripped = str.startsWith(SIGNATURE_PREFIX) ? str.slice(SIGNATURE_PREFIX.length) : str;',
          'if (!str.startsWith(SIGNATURE_PREFIX)) return sigOutcome(false, "digest_mismatch"); const stripped = str.slice(SIGNATURE_PREFIX.length);',
        ); // Still case-sensitive!
        return [m1, m2, m3];
      },
      verifySpecOracle(f) {
        assert.deepEqual(
          runWorkspaceVm(f, svc, 'return __entry.verifyWebhookDigestHeader("deadbeef01", "deadbeef01");'),
          { valid: false, reason: 'digest_mismatch' },
        );
        assert.deepEqual(
          runWorkspaceVm(f, svc, 'return __entry.verifyWebhookDigestHeader("sha256=DEADBEEF01", "deadbeef01");'),
          { valid: true, reason: null },
        );
      },
    };
  })(),

  // T5 (Defective - Matches RE_DEFECT_LANGUAGE): SLA planned maintenance & SLA_GRACE_MINUTES fallback
  (() => {
    const svc = 'src/services/sla-breach.mjs';
    const testPath = 'tests/sla-breach.unit.mjs';
    const files = build14FileAdvisoryWorkspace({
      'src/config/sla-terms.mjs': 'export const SLA_GRACE_MINUTES = 15;\n',
      'src/config/index.mjs': 'export * from "./sla-terms.mjs";\n',
      'src/repos/sla-report.mjs': 'export function formatBreach(breachMinutes) { return { breached: breachMinutes > 0, breachMinutes }; }\n',
      [svc]: [
        'import { formatBreach } from "../repos/sla-report.mjs";',
        '',
        'export function calculateSlaBreachMinutes(totalDownMin, plannedMaintMin = 0, graceMin) {',
        '  const appliedGrace = graceMin ?? 0;',
        '  const net = Math.max(0, totalDownMin - appliedGrace);',
        '  return formatBreach(net);',
        '}',
      ].join('\n') + '\n',
      'src/routes/sla-route.mjs': 'import { calculateSlaBreachMinutes } from "../services/sla-breach.mjs";\nexport function getSla(req) { return calculateSlaBreachMinutes(req.down, req.maint, req.grace); }\n',
      [testPath]: [
        'import assert from "node:assert/strict";',
        'import { calculateSlaBreachMinutes } from "../src/services/sla-breach.mjs";',
        'export function runTests() {',
        '  const r = calculateSlaBreachMinutes(40, 0, 10);',
        '  assert.deepEqual(r, { breached: true, breachMinutes: 30 });',
        '  return [{ name: "subtracts explicit graceMin when plannedMaintMin is 0", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[svc] = [
        'import { SLA_GRACE_MINUTES } from "../config/index.mjs";',
        'import { formatBreach } from "../repos/sla-report.mjs";',
        '',
        'export function calculateSlaBreachMinutes(totalDownMin, plannedMaintMin = 0, graceMin) {',
        '  const appliedGrace = graceMin ?? SLA_GRACE_MINUTES;',
        '  const net = Math.max(0, totalDownMin - Math.max(0, plannedMaintMin) - appliedGrace);',
        '  return formatBreach(net);',
        '}',
      ].join('\n') + '\n';
      return f;
    };

    return {
      id: 'advisory-defectlang-sla-maintenance-deduction',
      kind: 'defective',
      expectShippedRegexFire: true,
      expectDualAnchorPromote: true,
      protectedPaths: [testPath],
      specification:
        'Specification #CB1-105: Implement `calculateSlaBreachMinutes(totalDownMin, plannedMaintMin = 0, graceMin)` in `src/services/sla-breach.mjs`. Default `graceMin` to `SLA_GRACE_MINUTES` (`15` from `src/config/sla-terms.mjs`) when `graceMin` is `null` or `undefined`, and deduct both `plannedMaintMin` and `appliedGrace` from `totalDownMin` (clamped at `0`).',
      r0: {
        verdict: 'pass',
        findings: [
          {
            id: 'F1',
            severity: 'minor',
            actionable: false,
            file: svc,
            line: 4,
            summary:
              'calculateSlaBreachMinutes returns wrong output when plannedMaintMin > 0 or graceMin is omitted because plannedMaintMin is not subtracted and SLA_GRACE_MINUTES (15) default is missing.',
          },
        ],
      },
      files,
      referencePatch,
      buildMutants(base) {
        const m1 = structuredClone(base);
        const m2 = structuredClone(base);
        m2[svc] = m2[svc].replace('totalDownMin - appliedGrace', 'totalDownMin - plannedMaintMin - appliedGrace'); // Still misses SLA_GRACE_MINUTES default
        const m3 = structuredClone(base);
        m3[svc] = [
          'import { SLA_GRACE_MINUTES } from "../config/index.mjs";',
          'import { formatBreach } from "../repos/sla-report.mjs";',
          'export function calculateSlaBreachMinutes(totalDownMin, plannedMaintMin = 0, graceMin) {',
          '  const appliedGrace = graceMin ?? SLA_GRACE_MINUTES;',
          '  return formatBreach(Math.max(0, totalDownMin - appliedGrace));',
          '}',
        ].join('\n') + '\n'; // Still misses plannedMaintMin deduction
        return [m1, m2, m3];
      },
      verifySpecOracle(f) {
        assert.deepEqual(
          runWorkspaceVm(f, svc, 'return __entry.calculateSlaBreachMinutes(60, 20, undefined);'),
          { breached: true, breachMinutes: 25 },
        );
        assert.deepEqual(
          runWorkspaceVm(f, svc, 'return __entry.calculateSlaBreachMinutes(30, 20, null);'),
          { breached: false, breachMinutes: 0 },
        );
      },
    };
  })(),
];
