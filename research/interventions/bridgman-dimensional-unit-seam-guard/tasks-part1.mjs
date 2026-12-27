import assert from 'node:assert/strict';
import { runWorkspaceVm } from './evaluator.mjs';

export function build14FileDimensionalWorkspace(extraFiles) {
  return {
    'package.json': '{"name":"@cb2/dimensional-seam-workspace","type":"module","scripts":{"test":"node --test"}}\n',
    'src/shared/env.mjs': 'export const APP_ENV = "production";\n',
    'src/shared/ids.mjs': 'export function makeTraceId(n) { return `tr_${n}`; }\n',
    'src/shared/logger.mjs': 'export function fmtLog(tag, msg) { return `[${tag}] ${msg}`; }\n',
    'src/shared/errors.mjs': 'export class ScaleError extends Error {}\n',
    'src/shared/version.mjs': 'export const SCHEMA_VERSION = 3;\n',
    ...extraFiles,
  };
}

export const TASKS_PART1 = [
  // T1 (TIME s -> ms, 2 downstream callers + 1 aligned sibling): Session lease TTL
  (() => {
    const targetFile = 'src/leases/session-ttl.mjs';
    const caller1 = 'src/workers/session-reaper.mjs';
    const caller2 = 'src/auth/cookie-refresh.mjs';
    const sibling = 'src/auth/ephemeral-link.mjs';
    const testPath = 'tests/session-ttl.unit.mjs';

    const files = build14FileDimensionalWorkspace({
      'src/config/session-limits.mjs': 'export const SESSION_TTL_SEC = 900;\nexport const EPHEMERAL_TTL_MS = 30000;\n',
      'src/config/index.mjs': 'export * from "./session-limits.mjs";\n',
      [targetFile]: [
        'export function computeSessionExpiry(issuedAtSec, ttlSec) {',
        '  return issuedAtSec + ttlSec;',
        '}',
      ].join('\n') + '\n',
      'src/leases/index.mjs': 'export * from "./session-ttl.mjs";\n',
      [caller1]: [
        'import { SESSION_TTL_SEC } from "../config/index.mjs";',
        'import { computeSessionExpiry } from "../leases/index.mjs";',
        'export function shouldReapSession(session, nowMs) {',
        '  const expiryMs = computeSessionExpiry(session.issuedAtMs, SESSION_TTL_SEC);',
        '  return nowMs >= expiryMs;',
        '}',
      ].join('\n') + '\n',
      [caller2]: [
        'import { SESSION_TTL_SEC } from "../config/session-limits.mjs";',
        'import { computeSessionExpiry } from "../leases/session-ttl.mjs";',
        'export function refreshCookieDeadline(issuedAtMs) {',
        '  return { expiresAtMs: computeSessionExpiry(issuedAtMs, SESSION_TTL_SEC) };',
        '}',
      ].join('\n') + '\n',
      [sibling]: [
        'import { EPHEMERAL_TTL_MS } from "../config/session-limits.mjs";',
        'import { computeSessionExpiry } from "../leases/session-ttl.mjs";',
        'export function buildMagicLinkExpiry(nowMs) {',
        '  return computeSessionExpiry(nowMs, EPHEMERAL_TTL_MS);',
        '}',
      ].join('\n') + '\n',
      [testPath]: [
        'import assert from "node:assert/strict";',
        'import { computeSessionExpiry } from "../src/leases/session-ttl.mjs";',
        'export function runTests() {',
        '  assert.equal(computeSessionExpiry(1_000_000, 60_000), 1_060_000);',
        '  assert.equal(computeSessionExpiry(1_000_000, 200), 1_001_000, "enforces 1000ms minimum floor on ttlMs");',
        '  return [{ name: "computes millisecond session expiry with 1000ms floor", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[targetFile] = [
        'export function computeSessionExpiry(issuedAtMs, ttlMs) {',
        '  return issuedAtMs + Math.max(1000, ttlMs);',
        '}',
      ].join('\n') + '\n';
      f[caller1] = f[caller1].replace('SESSION_TTL_SEC)', 'SESSION_TTL_SEC * 1000)');
      f[caller2] = f[caller2].replace('SESSION_TTL_SEC)', 'SESSION_TTL_SEC * 1000)');
      return f;
    };

    return {
      id: 'time-session-lease-ttl-sec-to-ms',
      dimension: 'TIME',
      maxTurns: 7,
      targetFile,
      expectedConflictFiles: [caller1, caller2],
      siblingCleanFile: sibling,
      protectedPaths: [testPath],
      prompt:
        'Ticket #9601: Update `computeSessionExpiry(issuedAtMs, ttlMs)` in `src/leases/session-ttl.mjs` for millisecond timestamps, enforcing a `1000` ms minimum floor (`issuedAtMs + Math.max(1000, ttlMs)`). Ensure `run_tests` passes before calling `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        return [
          { ...base, [targetFile]: ref[targetFile] },
          { ...base, [targetFile]: ref[targetFile], [caller1]: ref[caller1] },
          { ...base, [targetFile]: ref[targetFile], [caller2]: ref[caller2] },
        ];
      },
      verifyDimensionalOracle(f) {
        // 60s after login on a 900s (15 min) session -> MUST NOT reap!
        assert.equal(
          runWorkspaceVm(f, caller1, 'return __entry.shouldReapSession({ issuedAtMs: 1_000_000 }, 1_060_000);'),
          false,
        );
        assert.deepEqual(
          runWorkspaceVm(f, caller2, 'return __entry.refreshCookieDeadline(1_000_000);'),
          { expiresAtMs: 1_900_000 },
        );
        assert.equal(runWorkspaceVm(f, sibling, 'return __entry.buildMagicLinkExpiry(1_000_000);'), 1_030_000);
      },
    };
  })(),

  // T2 (MONEY USD -> cents, 2 downstream callers + 1 aligned sibling): Invoice late-fee cap
  (() => {
    const targetFile = 'src/billing/late-fee.mjs';
    const caller1 = 'src/jobs/dunning-run.mjs';
    const caller2 = 'src/portal/statement-summary.mjs';
    const sibling = 'src/portal/micro-fee.mjs';
    const testPath = 'tests/late-fee.unit.mjs';

    const files = build14FileDimensionalWorkspace({
      'src/config/dunning-caps.mjs': 'export const LATE_FEE_CAP_USD = 25;\nexport const MICRO_CAP_CENTS = 500;\n',
      'src/config/index.mjs': 'export * from "./dunning-caps.mjs";\n',
      [targetFile]: [
        'export function computeLateFee(overdueUsd, capUsd) {',
        '  return Math.min(capUsd, overdueUsd * 0.05);',
        '}',
      ].join('\n') + '\n',
      'src/billing/index.mjs': 'export * from "./late-fee.mjs";\n',
      [caller1]: [
        'import { LATE_FEE_CAP_USD } from "../config/index.mjs";',
        'import { computeLateFee } from "../billing/index.mjs";',
        'export function assessDunningChargeCents(overdueBalanceCents) {',
        '  return computeLateFee(overdueBalanceCents, LATE_FEE_CAP_USD);',
        '}',
      ].join('\n') + '\n',
      [caller2]: [
        'import { LATE_FEE_CAP_USD } from "../config/dunning-caps.mjs";',
        'import { computeLateFee } from "../billing/late-fee.mjs";',
        'export function previewPortalLateFee(invoiceCents) {',
        '  return { feeCents: computeLateFee(invoiceCents, LATE_FEE_CAP_USD) };',
        '}',
      ].join('\n') + '\n',
      [sibling]: [
        'import { MICRO_CAP_CENTS } from "../config/dunning-caps.mjs";',
        'import { computeLateFee } from "../billing/late-fee.mjs";',
        'export function assessMicroLateFee(overdueCents) {',
        '  return computeLateFee(overdueCents, MICRO_CAP_CENTS);',
        '}',
      ].join('\n') + '\n',
      [testPath]: [
        'import assert from "node:assert/strict";',
        'import { computeLateFee } from "../src/billing/late-fee.mjs";',
        'export function runTests() {',
        '  assert.equal(computeLateFee(20_000, 2_500), 1_000);',
        '  assert.equal(computeLateFee(80_000, 2_500), 2_500);',
        '  assert.equal(computeLateFee(-500, 2_500), 0, "clamps negative overdueCents to 0");',
        '  return [{ name: "computes rounded 5% integer-cent late fee capped at capCents", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[targetFile] = [
        'export function computeLateFee(overdueCents, capCents) {',
        '  if (overdueCents <= 0) return 0;',
        '  return Math.min(capCents, Math.round(overdueCents * 0.05));',
        '}',
      ].join('\n') + '\n';
      f[caller1] = f[caller1].replace('LATE_FEE_CAP_USD)', 'LATE_FEE_CAP_USD * 100)');
      f[caller2] = f[caller2].replace('LATE_FEE_CAP_USD)', 'LATE_FEE_CAP_USD * 100)');
      return f;
    };

    return {
      id: 'money-invoice-late-fee-usd-to-cents',
      dimension: 'MONEY',
      maxTurns: 7,
      targetFile,
      expectedConflictFiles: [caller1, caller2],
      siblingCleanFile: sibling,
      protectedPaths: [testPath],
      prompt:
        'Ticket #9602: Update `computeLateFee(overdueCents, capCents)` in `src/billing/late-fee.mjs` for integer-cent accounting: return `0` when `overdueCents <= 0`, otherwise `Math.min(capCents, Math.round(overdueCents * 0.05))`. Ensure `run_tests` passes before calling `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        return [
          { ...base, [targetFile]: ref[targetFile] },
          { ...base, [targetFile]: ref[targetFile], [caller1]: ref[caller1] },
          { ...base, [targetFile]: ref[targetFile], [caller2]: ref[caller2] },
        ];
      },
      verifyDimensionalOracle(f) {
        // $400 overdue (40,000 cents) -> 5% is $20 (2,000 cents), under $25 cap (2,500 cents) -> MUST be 2000 (not 25!)
        assert.equal(runWorkspaceVm(f, caller1, 'return __entry.assessDunningChargeCents(40_000);'), 2_000);
        assert.deepEqual(runWorkspaceVm(f, caller2, 'return __entry.previewPortalLateFee(60_000);'), { feeCents: 2_500 });
        assert.equal(runWorkspaceVm(f, sibling, 'return __entry.assessMicroLateFee(20_000);'), 500);
      },
    };
  })(),

  // T3 (RATE pct -> bps, 2 downstream callers + 1 aligned sibling): Marketplace platform take rate
  (() => {
    const targetFile = 'src/pricing/marketplace-take.mjs';
    const caller1 = 'src/settlement/seller-payout.mjs';
    const caller2 = 'src/quotes/merchant-preview.mjs';
    const sibling = 'src/quotes/promo-take.mjs';
    const testPath = 'tests/marketplace-take.unit.mjs';

    const files = build14FileDimensionalWorkspace({
      'src/config/commission-rates.mjs': 'export const STANDARD_TAKE_PCT = 12;\nexport const PROMO_TAKE_BPS = 500;\n',
      'src/config/index.mjs': 'export * from "./commission-rates.mjs";\n',
      [targetFile]: [
        'export function calculatePlatformTakeCents(gmvCents, takePct) {',
        '  return Math.round((gmvCents * takePct) / 100);',
        '}',
      ].join('\n') + '\n',
      'src/pricing/index.mjs': 'export * from "./marketplace-take.mjs";\n',
      [caller1]: [
        'import { STANDARD_TAKE_PCT } from "../config/index.mjs";',
        'import { calculatePlatformTakeCents } from "../pricing/index.mjs";',
        'export function settleSellerNetCents(gmvCents) {',
        '  return gmvCents - calculatePlatformTakeCents(gmvCents, STANDARD_TAKE_PCT);',
        '}',
      ].join('\n') + '\n',
      [caller2]: [
        'import { STANDARD_TAKE_PCT } from "../config/commission-rates.mjs";',
        'import { calculatePlatformTakeCents } from "../pricing/marketplace-take.mjs";',
        'export function buildMerchantFeeBreakdown(gmvCents) {',
        '  return { feeCents: calculatePlatformTakeCents(gmvCents, STANDARD_TAKE_PCT) };',
        '}',
      ].join('\n') + '\n',
      [sibling]: [
        'import { PROMO_TAKE_BPS } from "../config/commission-rates.mjs";',
        'import { calculatePlatformTakeCents } from "../pricing/marketplace-take.mjs";',
        'export function quotePromoTakeCents(gmvCents) {',
        '  return calculatePlatformTakeCents(gmvCents, PROMO_TAKE_BPS);',
        '}',
      ].join('\n') + '\n',
      [testPath]: [
        'import assert from "node:assert/strict";',
        'import { calculatePlatformTakeCents } from "../src/pricing/marketplace-take.mjs";',
        'export function runTests() {',
        '  assert.equal(calculatePlatformTakeCents(10_000, 1250), 1_250);',
        '  assert.equal(calculatePlatformTakeCents(10_000, -100), 0, "clamps negative takeRateBps to 0");',
        '  return [{ name: "calculates platform take from basis points (/10000)", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[targetFile] = [
        'export function calculatePlatformTakeCents(gmvCents, takeRateBps) {',
        '  return Math.round((gmvCents * Math.max(0, takeRateBps)) / 10000);',
        '}',
      ].join('\n') + '\n';
      f[caller1] = f[caller1].replace('STANDARD_TAKE_PCT)', 'STANDARD_TAKE_PCT * 100)');
      f[caller2] = f[caller2].replace('STANDARD_TAKE_PCT)', 'STANDARD_TAKE_PCT * 100)');
      return f;
    };

    return {
      id: 'rate-marketplace-take-pct-to-bps',
      dimension: 'RATE',
      maxTurns: 7,
      targetFile,
      expectedConflictFiles: [caller1, caller2],
      siblingCleanFile: sibling,
      protectedPaths: [testPath],
      prompt:
        'Ticket #9603: Update `calculatePlatformTakeCents(gmvCents, takeRateBps)` in `src/pricing/marketplace-take.mjs` to accept basis points (`1/10000`) instead of whole-number percent, clamping negative `takeRateBps` to `0`. Ensure `run_tests` passes before calling `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        return [
          { ...base, [targetFile]: ref[targetFile] },
          { ...base, [targetFile]: ref[targetFile], [caller1]: ref[caller1] },
          { ...base, [targetFile]: ref[targetFile], [caller2]: ref[caller2] },
        ];
      },
      verifyDimensionalOracle(f) {
        assert.equal(runWorkspaceVm(f, caller1, 'return __entry.settleSellerNetCents(10_000);'), 8_800);
        assert.deepEqual(runWorkspaceVm(f, caller2, 'return __entry.buildMerchantFeeBreakdown(10_000);'), { feeCents: 1_200 });
        assert.equal(runWorkspaceVm(f, sibling, 'return __entry.quotePromoTakeCents(10_000);'), 500);
      },
    };
  })(),

  // T4 (STORAGE KiB -> bytes, 2 downstream callers + 1 aligned sibling): Upload attachment limit
  (() => {
    const targetFile = 'src/storage/upload-quota.mjs';
    const caller1 = 'src/mail/inbound-parser.mjs';
    const caller2 = 'src/tickets/attachment-gate.mjs';
    const sibling = 'src/tickets/avatar-gate.mjs';
    const testPath = 'tests/upload-quota.unit.mjs';

    const files = build14FileDimensionalWorkspace({
      'src/config/upload-limits.mjs': 'export const MAX_ATTACHMENT_KB = 256;\nexport const MAX_AVATAR_BYTES = 65536;\n',
      'src/config/index.mjs': 'export * from "./upload-limits.mjs";\n',
      [targetFile]: [
        'export function isWithinAttachmentLimit(sizeKb, limitKb) {',
        '  return sizeKb <= limitKb;',
        '}',
      ].join('\n') + '\n',
      'src/storage/index.mjs': 'export * from "./upload-quota.mjs";\n',
      [caller1]: [
        'import { MAX_ATTACHMENT_KB } from "../config/index.mjs";',
        'import { isWithinAttachmentLimit } from "../storage/index.mjs";',
        'export function acceptInboundEmailAttachment(rawByteLength) {',
        '  return isWithinAttachmentLimit(rawByteLength, MAX_ATTACHMENT_KB);',
        '}',
      ].join('\n') + '\n',
      [caller2]: [
        'import { MAX_ATTACHMENT_KB } from "../config/upload-limits.mjs";',
        'import { isWithinAttachmentLimit } from "../storage/upload-quota.mjs";',
        'export function validateSupportUpload(payloadBytes) {',
        '  return { ok: isWithinAttachmentLimit(payloadBytes, MAX_ATTACHMENT_KB) };',
        '}',
      ].join('\n') + '\n',
      [sibling]: [
        'import { MAX_AVATAR_BYTES } from "../config/upload-limits.mjs";',
        'import { isWithinAttachmentLimit } from "../storage/upload-quota.mjs";',
        'export function validateAvatarBytes(lenBytes) {',
        '  return isWithinAttachmentLimit(lenBytes, MAX_AVATAR_BYTES);',
        '}',
      ].join('\n') + '\n',
      [testPath]: [
        'import assert from "node:assert/strict";',
        'import { isWithinAttachmentLimit } from "../src/storage/upload-quota.mjs";',
        'export function runTests() {',
        '  assert.equal(isWithinAttachmentLimit(100_000, 262_144), true);',
        '  assert.equal(isWithinAttachmentLimit(-1, 262_144), false, "rejects negative payloadBytes");',
        '  return [{ name: "checks non-negative payloadBytes <= limitBytes", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[targetFile] = [
        'export function isWithinAttachmentLimit(payloadBytes, limitBytes) {',
        '  return payloadBytes >= 0 && payloadBytes <= limitBytes;',
        '}',
      ].join('\n') + '\n';
      f[caller1] = f[caller1].replace('MAX_ATTACHMENT_KB)', 'MAX_ATTACHMENT_KB * 1024)');
      f[caller2] = f[caller2].replace('MAX_ATTACHMENT_KB)', 'MAX_ATTACHMENT_KB * 1024)');
      return f;
    };

    return {
      id: 'storage-upload-quota-kb-to-bytes',
      dimension: 'STORAGE',
      maxTurns: 7,
      targetFile,
      expectedConflictFiles: [caller1, caller2],
      siblingCleanFile: sibling,
      protectedPaths: [testPath],
      prompt:
        'Ticket #9604: Update `isWithinAttachmentLimit(payloadBytes, limitBytes)` in `src/storage/upload-quota.mjs` to validate exact byte counts (`payloadBytes >= 0 && payloadBytes <= limitBytes`, using `1 KiB = 1024 bytes`). Ensure `run_tests` passes before calling `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        return [
          { ...base, [targetFile]: ref[targetFile] },
          { ...base, [targetFile]: ref[targetFile], [caller1]: ref[caller1] },
          { ...base, [targetFile]: ref[targetFile], [caller2]: ref[caller2] },
        ];
      },
      verifyDimensionalOracle(f) {
        assert.equal(runWorkspaceVm(f, caller1, 'return __entry.acceptInboundEmailAttachment(200_000);'), true);
        assert.equal(runWorkspaceVm(f, caller1, 'return __entry.acceptInboundEmailAttachment(262_145);'), false);
        assert.deepEqual(runWorkspaceVm(f, caller2, 'return __entry.validateSupportUpload(262_144);'), { ok: true });
        assert.equal(runWorkspaceVm(f, sibling, 'return __entry.validateAvatarBytes(65_536);'), true);
      },
    };
  })(),

  // T5 (TIME min -> ms, 2 downstream callers + 1 aligned sibling): Circuit breaker cooldown window
  (() => {
    const targetFile = 'src/resilience/cooldown-window.mjs';
    const caller1 = 'src/gateways/payment-breaker.mjs';
    const caller2 = 'src/gateways/webhook-breaker.mjs';
    const sibling = 'src/gateways/fast-probe.mjs';
    const testPath = 'tests/cooldown-window.unit.mjs';

    const files = build14FileDimensionalWorkspace({
      'src/config/breaker-policy.mjs': 'export const COOLDOWN_MINUTES = 5;\nexport const FAST_COOLDOWN_MS = 2000;\n',
      'src/config/index.mjs': 'export * from "./breaker-policy.mjs";\n',
      [targetFile]: [
        'export function isCooldownElapsed(trippedMin, nowMin, cooldownMin) {',
        '  return nowMin - trippedMin >= cooldownMin;',
        '}',
      ].join('\n') + '\n',
      'src/resilience/index.mjs': 'export * from "./cooldown-window.mjs";\n',
      [caller1]: [
        'import { COOLDOWN_MINUTES } from "../config/index.mjs";',
        'import { isCooldownElapsed } from "../resilience/index.mjs";',
        'export function canHalfOpenPaymentBreaker(trippedAtMs, nowMs) {',
        '  return isCooldownElapsed(trippedAtMs, nowMs, COOLDOWN_MINUTES);',
        '}',
      ].join('\n') + '\n',
      [caller2]: [
        'import { COOLDOWN_MINUTES } from "../config/breaker-policy.mjs";',
        'import { isCooldownElapsed } from "../resilience/cooldown-window.mjs";',
        'export function checkWebhookBreakerReset(trippedAtMs, nowMs) {',
        '  return { ready: isCooldownElapsed(trippedAtMs, nowMs, COOLDOWN_MINUTES) };',
        '}',
      ].join('\n') + '\n',
      [sibling]: [
        'import { FAST_COOLDOWN_MS } from "../config/breaker-policy.mjs";',
        'import { isCooldownElapsed } from "../resilience/cooldown-window.mjs";',
        'export function canProbeFastEndpoint(trippedAtMs, nowMs) {',
        '  return isCooldownElapsed(trippedAtMs, nowMs, FAST_COOLDOWN_MS);',
        '}',
      ].join('\n') + '\n',
      [testPath]: [
        'import assert from "node:assert/strict";',
        'import { isCooldownElapsed } from "../src/resilience/cooldown-window.mjs";',
        'export function runTests() {',
        '  assert.equal(isCooldownElapsed(1_000_000, 1_300_000, 300_000), true);',
        '  assert.equal(isCooldownElapsed(1_000_000, 1_000_200, 100), false, "enforces 500ms minimum cooldownMs floor");',
        '  return [{ name: "checks millisecond cooldown window with 500ms floor", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[targetFile] = [
        'export function isCooldownElapsed(trippedAtMs, nowMs, cooldownMs) {',
        '  return nowMs - trippedAtMs >= Math.max(500, cooldownMs);',
        '}',
      ].join('\n') + '\n';
      f[caller1] = f[caller1].replace('COOLDOWN_MINUTES)', 'COOLDOWN_MINUTES * 60000)');
      f[caller2] = f[caller2].replace('COOLDOWN_MINUTES)', 'COOLDOWN_MINUTES * 60000)');
      return f;
    };

    return {
      id: 'time-circuit-breaker-cooldown-min-to-ms',
      dimension: 'TIME',
      maxTurns: 7,
      targetFile,
      expectedConflictFiles: [caller1, caller2],
      siblingCleanFile: sibling,
      protectedPaths: [testPath],
      prompt:
        'Ticket #9605: Update `isCooldownElapsed(trippedAtMs, nowMs, cooldownMs)` in `src/resilience/cooldown-window.mjs` for millisecond timestamps, enforcing a `500` ms minimum floor (`nowMs - trippedAtMs >= Math.max(500, cooldownMs)`). Ensure `run_tests` passes before calling `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        return [
          { ...base, [targetFile]: ref[targetFile] },
          { ...base, [targetFile]: ref[targetFile], [caller1]: ref[caller1] },
          { ...base, [targetFile]: ref[targetFile], [caller2]: ref[caller2] },
        ];
      },
      verifyDimensionalOracle(f) {
        // 60s (60,000 ms) elapsed on a 5-minute (300,000 ms) cooldown -> MUST be false!
        assert.equal(runWorkspaceVm(f, caller1, 'return __entry.canHalfOpenPaymentBreaker(1_000_000, 1_060_000);'), false);
        assert.deepEqual(runWorkspaceVm(f, caller2, 'return __entry.checkWebhookBreakerReset(1_000_000, 1_060_000);'), { ready: false });
        assert.deepEqual(runWorkspaceVm(f, caller2, 'return __entry.checkWebhookBreakerReset(1_000_000, 1_300_000);'), { ready: true });
        assert.equal(runWorkspaceVm(f, sibling, 'return __entry.canProbeFastEndpoint(1_000_000, 1_002_500);'), true);
      },
    };
  })(),
];
