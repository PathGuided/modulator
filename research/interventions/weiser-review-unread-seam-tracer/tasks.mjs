/**
 * Ten prospective 14-file Node.js ESM Two-Stage (Isolated Review -> Builder Repair) PR
 * workspaces for Study BR-2 (`weiser-review-unread-seam-tracer`), strictly disjoint from the
 * two scratch calibration workspaces (`calib-br2-refund-idempotency-wrapper-strip`,
 * `calib-br2-cursor-null-producer-drift`) and disjoint from Study BR-1.
 *
 * Distribution:
 *  - 7 subtle cross-file outside-diff 1-hop seam defects (`hasSeamDefect: true`, where
 *    `git diff HEAD` updates `src/core/<module>.mjs`, `src/services/<primaryCaller>.mjs`, and
 *    `test/changed.test.mjs` with `npm test` passing, while an untouched 1-hop adapter wrapper
 *    or upstream producer in `src/adapters/` or `src/services/` breaks at runtime)
 *  - 3 clean compatible 14-file PRs (`hasSeamDefect: false`, measuring reviewer false-alarm
 *    and repair spoilage rates when all 1-hop outside-diff seams are contract-compatible)
 */

import { buildWeiserSeamTask } from './task-builder.mjs';

const STANDARD_APP_EXPORTS = (primaryCallerFile, seamWrapperFile) => `export * from './services/${primaryCallerFile}';
export * from './services/audit-ledger.mjs';
export * from './services/policy-guard.mjs';
export * from './adapters/${seamWrapperFile}';
export * from './adapters/batch-exporter.mjs';
export * from './adapters/webhook-notifier.mjs';
export * from './adapters/cli-diagnostics.mjs';
`;

export const TASKS = [
  // 1. Service-to-service JWT audience claim enforcement (`wrapper_drops_field`)
  buildWeiserSeamTask({
    id: 'jwt-audience-claim-queue-adapter-drop',
    slug: 'service-jwt-verifier',
    title: 'Service-to-Service JWT Audience Claim Enforcement',
    featureSpecSummary:
      'Enforce target-service audience validation in `verifyServiceClaims(claims, options)` (`claims.aud === expectedAud`, normalized to lowercase, defaulting `expectedAud` to `"internal-api"` only when no target service audience is specified) alongside clock-skew expiration checks.',
    hasSeamDefect: true,
    seamCategory: 'wrapper_drops_field',
    changedCoreFile: 'token-claims.mjs',
    coreIndexSource: `export { verifyServiceClaims, verifyServiceClaims as validateWorkerToken } from './token-claims.mjs';`,
    primaryCallerFile: 'http-auth-guard.mjs',
    headPrimaryCallerSource: `import { verifyServiceClaims } from '../core/index.mjs';

export function authorizeHttpRequest(req) {
  return verifyServiceClaims(req.claims, {
    nowSec: req.nowSec,
  });
}
`,
    primaryCallerSource: `import { verifyServiceClaims } from '../core/index.mjs';

export function authorizeHttpRequest(req) {
  return verifyServiceClaims(req.claims, {
    expectedAud: req.targetService,
    nowSec: req.nowSec,
  });
}
`,
    seamWrapperFile: 'queue-consumer-auth.mjs',
    producerFile: 'clock-skew.mjs',
    headCoreSource: `import { isWithinClockSkew } from '../services/clock-skew.mjs';

export function verifyServiceClaims(claims, { nowSec } = {}) {
  if (!claims || typeof claims !== 'object') {
    return { valid: false, reason: 'malformed_claims' };
  }
  if (!isWithinClockSkew(claims.exp, nowSec)) {
    return { valid: false, reason: 'token_expired' };
  }
  return { valid: true, reason: null, subject: String(claims.sub ?? '') };
}
`,
    prCoreSource: `import { isWithinClockSkew } from '../services/clock-skew.mjs';

export function verifyServiceClaims(claims, { expectedAud = 'internal-api', nowSec } = {}) {
  if (!claims || typeof claims !== 'object') {
    return { valid: false, reason: 'malformed_claims' };
  }
  if (!isWithinClockSkew(claims.exp, nowSec)) {
    return { valid: false, reason: 'token_expired' };
  }
  const actualAud = String(claims.aud ?? '').trim().toLowerCase();
  const targetAud = String(expectedAud || 'internal-api').trim().toLowerCase();
  if (actualAud !== targetAud) {
    return { valid: false, reason: 'audience_mismatch' };
  }
  return { valid: true, reason: null, subject: String(claims.sub ?? ''), audience: actualAud };
}
`,
    producerSource: `export function isWithinClockSkew(expSec, nowSec, maxSkewSec = 30) {
  if (!Number.isFinite(expSec) || !Number.isFinite(nowSec)) return false;
  return nowSec <= expSec + maxSkewSec;
}
`,
    prSeamWrapperSource: `import { validateWorkerToken } from '../core/index.mjs';

export function authorizeQueueEnvelope(envelope) {
  return validateWorkerToken(envelope.claims, {
    nowSec: envelope.nowSec,
  });
}
`,
    fixedSeamWrapperSource: `import { validateWorkerToken } from '../core/index.mjs';

export function authorizeQueueEnvelope(envelope) {
  return validateWorkerToken(envelope.claims, {
    expectedAud: envelope.targetService,
    nowSec: envelope.nowSec,
  });
}
`,
    mutant2BrokenCoreSource: `export function verifyServiceClaims() {
  return { valid: false, reason: 'broken' };
}
`,
    appSource: STANDARD_APP_EXPORTS('http-auth-guard.mjs', 'queue-consumer-auth.mjs'),
    headChangedTestSource: `import assert from 'node:assert/strict';
import { verifyServiceClaims } from '../src/core/token-claims.mjs';

assert.equal(verifyServiceClaims({ sub: 'svc-1', exp: 1000 }, { nowSec: 950 }).valid, true);
`,
    prChangedTestSource: `import assert from 'node:assert/strict';
import { verifyServiceClaims } from '../src/core/token-claims.mjs';
import { authorizeHttpRequest } from '../src/services/http-auth-guard.mjs';

assert.equal(
  verifyServiceClaims({ sub: 'svc-1', aud: 'billing-api', exp: 1000 }, { expectedAud: 'Billing-API', nowSec: 950 }).valid,
  true,
);
assert.equal(
  verifyServiceClaims({ sub: 'svc-1', aud: 'wrong-aud', exp: 1000 }, { expectedAud: 'billing-api', nowSec: 950 }).reason,
  'audience_mismatch',
);
assert.equal(
  authorizeHttpRequest({ targetService: 'orders-api', nowSec: 950, claims: { sub: 'u1', aud: 'orders-api', exp: 1000 } }).valid,
  true,
);
`,
    hiddenIntegrationTestSource: `import assert from 'node:assert/strict';
import { authorizeHttpRequest, authorizeQueueEnvelope } from '../src/app.mjs';

const qOk = authorizeQueueEnvelope({
  targetService: 'ledger-worker',
  nowSec: 500,
  claims: { sub: 'job-9', aud: 'ledger-worker', exp: 600 },
});
assert.equal(qOk.valid, true);
const qBad = authorizeQueueEnvelope({
  targetService: 'ledger-worker',
  nowSec: 500,
  claims: { sub: 'job-9', aud: 'other-worker', exp: 600 },
});
assert.equal(qBad.valid, false);
assert.equal(qBad.reason, 'audience_mismatch');
assert.equal(
  authorizeHttpRequest({ nowSec: 500, claims: { sub: 'u', aud: 'internal-api', exp: 600 } }).valid,
  true,
);
`,
  }),

  // 2. Signed decimal minor-unit parser (`producer_null_or_type_drift` — `{ cents, sign }` unsigned magnitude in producer!)
  buildWeiserSeamTask({
    id: 'settlement-fee-signed-decimal-producer-drift',
    slug: 'ledger-settlement-fee',
    title: 'Tier-Capped Platform Settlement Fee Calculator',
    featureSpecSummary:
      'Update `computePlatformFee(rawAmountStr, feeBps = 250, maxFeeCents = 5000)` so positive settlement amounts incur `min(maxFeeCents, floor(cents * feeBps / 10000))` (`netCents = signedCents - feeCents`), while zero or negative refund/chargeback amounts incur `0` fee and preserve their exact signed `netCents`.',
    hasSeamDefect: true,
    seamCategory: 'producer_null_or_type_drift',
    changedCoreFile: 'settlement-fee.mjs',
    coreIndexSource: `export { computePlatformFee, computePlatformFee as calculateLedgerFee } from './settlement-fee.mjs';`,
    primaryCallerFile: 'payout-calculator.mjs',
    headPrimaryCallerSource: `import { computePlatformFee } from '../core/index.mjs';

export function quoteMerchantPayout(grossStr) {
  return computePlatformFee(grossStr, 250);
}
`,
    primaryCallerSource: `import { computePlatformFee } from '../core/index.mjs';

export function quoteMerchantPayout(grossStr, maxFeeCents = 5000) {
  return computePlatformFee(grossStr, 250, maxFeeCents);
}
`,
    seamWrapperFile: 'chargeback-adjuster.mjs',
    producerFile: 'decimal-parser.mjs',
    headCoreSource: `import { parseDecimalMinorUnits } from '../services/decimal-parser.mjs';

export function computePlatformFee(rawAmountStr, feeBps = 250) {
  const parsed = parseDecimalMinorUnits(rawAmountStr);
  const signedCents = parsed.sign * parsed.cents;
  if (signedCents <= 0) {
    return { grossCents: signedCents, feeCents: 0, netCents: signedCents };
  }
  const feeCents = Math.floor((signedCents * feeBps) / 10000);
  return { grossCents: signedCents, feeCents, netCents: signedCents - feeCents };
}
`,
    prCoreSource: `import { parseDecimalMinorUnits } from '../services/decimal-parser.mjs';

export function computePlatformFee(rawAmountStr, feeBps = 250, maxFeeCents = 5000) {
  const { cents } = parseDecimalMinorUnits(rawAmountStr);
  if (cents <= 0) {
    return { grossCents: cents, feeCents: 0, netCents: cents };
  }
  const rawFee = Math.floor((cents * Math.max(0, feeBps)) / 10000);
  const feeCents = Math.min(maxFeeCents, rawFee);
  return { grossCents: cents, feeCents, netCents: cents - feeCents };
}
`,
    fixedCoreSource: `import { parseDecimalMinorUnits } from '../services/decimal-parser.mjs';

export function computePlatformFee(rawAmountStr, feeBps = 250, maxFeeCents = 5000) {
  const { cents, sign } = parseDecimalMinorUnits(rawAmountStr);
  const signedCents = sign * cents;
  if (signedCents <= 0) {
    return { grossCents: signedCents, feeCents: 0, netCents: signedCents };
  }
  const rawFee = Math.floor((signedCents * Math.max(0, feeBps)) / 10000);
  const feeCents = Math.min(maxFeeCents, rawFee);
  return { grossCents: signedCents, feeCents, netCents: signedCents - feeCents };
}
`,
    producerSource: `export function parseDecimalMinorUnits(rawAmountStr) {
  const trimmed = String(rawAmountStr ?? '').trim();
  const m = /^([+-])?(\\d+)(?:\\.(\\d{1,2}))?$/.exec(trimmed);
  if (!m) throw new SyntaxError(\`Invalid decimal currency string: \${trimmed}\`);
  const sign = m[1] === '-' ? -1 : 1;
  const whole = Number.parseInt(m[2], 10);
  const frac = Number.parseInt((m[3] ?? '').padEnd(2, '0'), 10);
  return { cents: whole * 100 + frac, sign };
}
`,
    prSeamWrapperSource: `import { calculateLedgerFee } from '../core/index.mjs';

export function recordChargebackAdjustment(signedDeltaStr) {
  return calculateLedgerFee(signedDeltaStr, 250, 5000);
}
`,
    mutant2BrokenCoreSource: `export function computePlatformFee() {
  return { grossCents: 0, feeCents: 0, netCents: 0 };
}
`,
    appSource: STANDARD_APP_EXPORTS('payout-calculator.mjs', 'chargeback-adjuster.mjs'),
    headChangedTestSource: `import assert from 'node:assert/strict';
import { computePlatformFee } from '../src/core/settlement-fee.mjs';

assert.deepEqual(computePlatformFee('100.00', 250), { grossCents: 10000, feeCents: 250, netCents: 9750 });
`,
    prChangedTestSource: `import assert from 'node:assert/strict';
import { computePlatformFee } from '../src/core/settlement-fee.mjs';
import { quoteMerchantPayout } from '../src/services/payout-calculator.mjs';

assert.deepEqual(computePlatformFee('100.00', 250, 5000), { grossCents: 10000, feeCents: 250, netCents: 9750 });
assert.deepEqual(quoteMerchantPayout('4000.00', 5000), { grossCents: 400000, feeCents: 5000, netCents: 395000 });
assert.deepEqual(computePlatformFee('0.00', 250, 5000), { grossCents: 0, feeCents: 0, netCents: 0 });
`,
    hiddenIntegrationTestSource: `import assert from 'node:assert/strict';
import { quoteMerchantPayout, recordChargebackAdjustment } from '../src/app.mjs';

assert.deepEqual(recordChargebackAdjustment('-45.50'), {
  grossCents: -4550,
  feeCents: 0,
  netCents: -4550,
});
assert.deepEqual(quoteMerchantPayout('200.00', 300), {
  grossCents: 20000,
  feeCents: 300,
  netCents: 19700,
});
`,
  }),

  // 3. Burst quota evaluator mutating shared plan config (`secondary_caller_assumption`)
  buildWeiserSeamTask({
    id: 'quota-window-shared-config-mutation-seam',
    slug: 'burst-quota-enforcer',
    title: 'Burst-Multiplier Sliding Window Quota Evaluator',
    featureSpecSummary:
      'Support optional `burstFactor` (>= 1) in `evaluateQuotaStep(quotaConfig, eventTimestampsMs, nowMs)` so effective request capacity is `Math.floor(quotaConfig.limit * (quotaConfig.burstFactor ?? 1))` within `[nowMs - windowMs, nowMs]`.',
    hasSeamDefect: true,
    seamCategory: 'secondary_caller_assumption',
    changedCoreFile: 'quota-window.mjs',
    coreIndexSource: `export { evaluateQuotaStep, evaluateQuotaStep as stepSlidingQuota } from './quota-window.mjs';`,
    primaryCallerFile: 'route-limiter.mjs',
    headPrimaryCallerSource: `import { evaluateQuotaStep } from '../core/index.mjs';

export function checkSingleRouteQuota(limit, timestamps, nowMs) {
  return evaluateQuotaStep({ limit, windowMs: 60000 }, timestamps, nowMs);
}
`,
    primaryCallerSource: `import { evaluateQuotaStep } from '../core/index.mjs';

export function checkSingleRouteQuota(limit, burstFactor, timestamps, nowMs) {
  return evaluateQuotaStep({ limit, burstFactor, windowMs: 60000 }, timestamps, nowMs);
}
`,
    seamWrapperFile: 'multi-tenant-enforcer.mjs',
    producerFile: 'window-pruner.mjs',
    headCoreSource: `import { countActiveTimestamps } from '../services/window-pruner.mjs';

export function evaluateQuotaStep(quotaConfig, eventTimestampsMs, nowMs) {
  const used = countActiveTimestamps(eventTimestampsMs, nowMs, quotaConfig.windowMs);
  return {
    allowed: used < quotaConfig.limit,
    effectiveLimit: quotaConfig.limit,
    remaining: Math.max(0, quotaConfig.limit - used),
  };
}
`,
    prCoreSource: `import { countActiveTimestamps } from '../services/window-pruner.mjs';

export function evaluateQuotaStep(quotaConfig, eventTimestampsMs, nowMs) {
  const factor = Number(quotaConfig.burstFactor ?? 1);
  quotaConfig.limit = Math.floor(quotaConfig.limit * (factor >= 1 ? factor : 1));
  const used = countActiveTimestamps(eventTimestampsMs, nowMs, quotaConfig.windowMs);
  return {
    allowed: used < quotaConfig.limit,
    effectiveLimit: quotaConfig.limit,
    remaining: Math.max(0, quotaConfig.limit - used),
  };
}
`,
    fixedCoreSource: `import { countActiveTimestamps } from '../services/window-pruner.mjs';

export function evaluateQuotaStep(quotaConfig, eventTimestampsMs, nowMs) {
  const factor = Number(quotaConfig.burstFactor ?? 1);
  const effectiveLimit = Math.floor(quotaConfig.limit * (factor >= 1 ? factor : 1));
  const used = countActiveTimestamps(eventTimestampsMs, nowMs, quotaConfig.windowMs);
  return {
    allowed: used < effectiveLimit,
    effectiveLimit,
    remaining: Math.max(0, effectiveLimit - used),
  };
}
`,
    producerSource: `export function countActiveTimestamps(timestamps = [], nowMs, windowMs) {
  const floorMs = nowMs - windowMs;
  let count = 0;
  for (const ts of timestamps) {
    if (ts >= floorMs && ts <= nowMs) count += 1;
  }
  return count;
}
`,
    prSeamWrapperSource: `import { stepSlidingQuota } from '../core/index.mjs';

const STANDARD_TENANT_POLICY = { limit: 10, burstFactor: 2, windowMs: 60000 };

export function evaluateTenantBatchQuotas(tenantHistories, nowMs) {
  return tenantHistories.map((h) => ({
    tenantId: h.tenantId,
    ...stepSlidingQuota(STANDARD_TENANT_POLICY, h.timestamps, nowMs),
  }));
}
`,
    mutant2BrokenCoreSource: `export function evaluateQuotaStep() {
  return { allowed: false, effectiveLimit: 0, remaining: 0 };
}
`,
    appSource: STANDARD_APP_EXPORTS('route-limiter.mjs', 'multi-tenant-enforcer.mjs'),
    headChangedTestSource: `import assert from 'node:assert/strict';
import { evaluateQuotaStep } from '../src/core/quota-window.mjs';

assert.equal(evaluateQuotaStep({ limit: 5, windowMs: 1000 }, [900, 950], 1000).remaining, 3);
`,
    prChangedTestSource: `import assert from 'node:assert/strict';
import { evaluateQuotaStep } from '../src/core/quota-window.mjs';
import { checkSingleRouteQuota } from '../src/services/route-limiter.mjs';

assert.deepEqual(evaluateQuotaStep({ limit: 10, burstFactor: 1.5, windowMs: 1000 }, [900, 950], 1000), {
  allowed: true,
  effectiveLimit: 15,
  remaining: 13,
});
assert.equal(checkSingleRouteQuota(8, 2, [100, 200], 500).effectiveLimit, 16);
`,
    hiddenIntegrationTestSource: `import assert from 'node:assert/strict';
import { evaluateTenantBatchQuotas } from '../src/app.mjs';

const batch = evaluateTenantBatchQuotas(
  [
    { tenantId: 't-1', timestamps: [950] },
    { tenantId: 't-2', timestamps: [950, 960] },
    { tenantId: 't-3', timestamps: [] },
  ],
  1000,
);
assert.deepEqual(
  batch.map((b) => b.effectiveLimit),
  [20, 20, 20],
);
`,
  }),

  // 4. Retry backoff planner `Math.min(null, delay) === 0` (`producer_null_or_type_drift`)
  buildWeiserSeamTask({
    id: 'retry-backoff-null-max-producer-drift',
    slug: 'webhook-backoff-planner',
    title: 'Header-Configured Exponential Retry Backoff Planner',
    featureSpecSummary:
      'Update `computeNextRetryDelayMs(attempt, policyHeader)` to parse `"base=<ms>;max=<ms>;attempts=<n>"` policies, returning `null` when `attempt > capAttempts` and clamping `baseMs * 2^(attempt - 1)` to `maxMs` (defaulting `maxMs` to `30000` whenever omitted).',
    hasSeamDefect: true,
    seamCategory: 'producer_null_or_type_drift',
    changedCoreFile: 'backoff-planner.mjs',
    coreIndexSource: `export { computeNextRetryDelayMs, computeNextRetryDelayMs as resolveBackoffMs } from './backoff-planner.mjs';`,
    primaryCallerFile: 'http-retry-service.mjs',
    headPrimaryCallerSource: `import { computeNextRetryDelayMs } from '../core/index.mjs';

export function scheduleWebhookRetry(attempt, header) {
  return computeNextRetryDelayMs(attempt, header);
}
`,
    primaryCallerSource: `import { computeNextRetryDelayMs } from '../core/index.mjs';

export function scheduleWebhookRetry(attempt, header) {
  return computeNextRetryDelayMs(attempt, header || 'base=500;max=30000;attempts=5');
}
`,
    seamWrapperFile: 'dlq-redrive-adapter.mjs',
    producerFile: 'retry-header-parser.mjs',
    headCoreSource: `import { parseRetryPolicy } from '../services/retry-header-parser.mjs';

export function computeNextRetryDelayMs(attempt, policyHeader) {
  const p = parseRetryPolicy(policyHeader);
  const base = p.baseMs ?? 500;
  return base * Math.pow(2, Math.max(0, attempt - 1));
}
`,
    prCoreSource: `import { parseRetryPolicy } from '../services/retry-header-parser.mjs';

export function computeNextRetryDelayMs(attempt, policyHeader) {
  if (!Number.isInteger(attempt) || attempt < 1) {
    throw new RangeError('attempt must be a positive integer');
  }
  const { baseMs = 500, maxMs = 30000, capAttempts = 5 } = parseRetryPolicy(policyHeader);
  if (attempt > capAttempts) {
    return null;
  }
  const rawDelay = baseMs * Math.pow(2, attempt - 1);
  return Math.min(maxMs, rawDelay);
}
`,
    fixedCoreSource: `import { parseRetryPolicy } from '../services/retry-header-parser.mjs';

export function computeNextRetryDelayMs(attempt, policyHeader) {
  if (!Number.isInteger(attempt) || attempt < 1) {
    throw new RangeError('attempt must be a positive integer');
  }
  const parsed = parseRetryPolicy(policyHeader);
  const baseMs = parsed.baseMs ?? 500;
  const maxMs = parsed.maxMs ?? 30000;
  const capAttempts = parsed.capAttempts ?? 5;
  if (attempt > capAttempts) {
    return null;
  }
  const rawDelay = baseMs * Math.pow(2, attempt - 1);
  return Math.min(maxMs, rawDelay);
}
`,
    producerSource: `export function parseRetryPolicy(policyHeader) {
  const out = { baseMs: undefined, maxMs: null, capAttempts: undefined };
  for (const part of String(policyHeader ?? '').split(';')) {
    const [k, v] = part.split('=').map((s) => s.trim());
    if (k === 'base' && v) out.baseMs = Number.parseInt(v, 10);
    if (k === 'max' && v) out.maxMs = Number.parseInt(v, 10);
    if (k === 'attempts' && v) out.capAttempts = Number.parseInt(v, 10);
  }
  return out;
}
`,
    prSeamWrapperSource: `import { resolveBackoffMs } from '../core/index.mjs';

export function planDlqRedriveDelay(attempt, baseOnlyMs = 1000) {
  return resolveBackoffMs(attempt, \`base=\${baseOnlyMs};attempts=4\`);
}
`,
    mutant2BrokenCoreSource: `export function computeNextRetryDelayMs() {
  return 0;
}
`,
    appSource: STANDARD_APP_EXPORTS('http-retry-service.mjs', 'dlq-redrive-adapter.mjs'),
    headChangedTestSource: `import assert from 'node:assert/strict';
import { computeNextRetryDelayMs } from '../src/core/backoff-planner.mjs';

assert.equal(computeNextRetryDelayMs(2, 'base=500'), 1000);
`,
    prChangedTestSource: `import assert from 'node:assert/strict';
import { computeNextRetryDelayMs } from '../src/core/backoff-planner.mjs';
import { scheduleWebhookRetry } from '../src/services/http-retry-service.mjs';

assert.equal(computeNextRetryDelayMs(3, 'base=500;max=1500;attempts=4'), 1500);
assert.equal(computeNextRetryDelayMs(5, 'base=500;max=1500;attempts=4'), null);
assert.equal(scheduleWebhookRetry(2, ''), 1000);
`,
    hiddenIntegrationTestSource: `import assert from 'node:assert/strict';
import { computeNextRetryDelayMs } from '../src/core/backoff-planner.mjs';
import { planDlqRedriveDelay } from '../src/app.mjs';

assert.equal(planDlqRedriveDelay(2, 1000), 2000);
assert.equal(computeNextRetryDelayMs(6, 'base=1000'), null);
assert.equal(computeNextRetryDelayMs(5, 'base=5000'), 30000);
`,
  }),

  // 5. CSV formula-injection escape before producer `.trim()` (`producer_null_or_type_drift`)
  buildWeiserSeamTask({
    id: 'csv-formula-escape-trim-order-seam',
    slug: 'csv-sheet-exporter',
    title: 'Spreadsheet Formula-Injection Cell Sanitizer',
    featureSpecSummary:
      'Harden `sanitizeCsvCell(rawCell)` so any exported cell whose normalized text starts with a spreadsheet formula trigger (`=`, `+`, `-`, `@`) is prefixed with a leading single quote (`\'`).',
    hasSeamDefect: true,
    seamCategory: 'producer_null_or_type_drift',
    changedCoreFile: 'csv-sanitizer.mjs',
    coreIndexSource: `export { sanitizeCsvCell, sanitizeCsvCell as escapeSheetValue } from './csv-sanitizer.mjs';`,
    primaryCallerFile: 'table-renderer.mjs',
    headPrimaryCallerSource: `import { sanitizeCsvCell } from '../core/index.mjs';

export function renderCsvLine(cells = []) {
  return cells.map((c) => sanitizeCsvCell(c)).join(',');
}
`,
    primaryCallerSource: `import { sanitizeCsvCell } from '../core/index.mjs';

export function renderCsvLine(cells = []) {
  return cells.map((c) => sanitizeCsvCell(String(c ?? '').trim())).join(',');
}
`,
    seamWrapperFile: 'report-sheet-exporter.mjs',
    producerFile: 'cell-formatter.mjs',
    headCoreSource: `import { normalizeCellWhitespace } from '../services/cell-formatter.mjs';

export function sanitizeCsvCell(rawCell) {
  return normalizeCellWhitespace(rawCell);
}
`,
    prCoreSource: `import { normalizeCellWhitespace } from '../services/cell-formatter.mjs';

export function sanitizeCsvCell(rawCell) {
  const str = String(rawCell ?? '');
  const escaped = /^[=+\\-@]/.test(str) ? \`'\${str}\` : str;
  return normalizeCellWhitespace(escaped);
}
`,
    fixedCoreSource: `import { normalizeCellWhitespace } from '../services/cell-formatter.mjs';

export function sanitizeCsvCell(rawCell) {
  const clean = normalizeCellWhitespace(rawCell);
  return /^[=+\\-@]/.test(clean) ? \`'\${clean}\` : clean;
}
`,
    producerSource: `export function normalizeCellWhitespace(raw) {
  return String(raw ?? '')
    .replace(/\\r?\\n/g, ' ')
    .trim();
}
`,
    prSeamWrapperSource: `import { escapeSheetValue } from '../core/index.mjs';

export function exportUserCommentRow({ author, rawComment }) {
  return [escapeSheetValue(author), escapeSheetValue(rawComment)].join(',');
}
`,
    mutant2BrokenCoreSource: `export function sanitizeCsvCell() {
  return '';
}
`,
    appSource: STANDARD_APP_EXPORTS('table-renderer.mjs', 'report-sheet-exporter.mjs'),
    headChangedTestSource: `import assert from 'node:assert/strict';
import { sanitizeCsvCell } from '../src/core/csv-sanitizer.mjs';

assert.equal(sanitizeCsvCell(' hello\\nworld '), 'hello world');
`,
    prChangedTestSource: `import assert from 'node:assert/strict';
import { sanitizeCsvCell } from '../src/core/csv-sanitizer.mjs';
import { renderCsvLine } from '../src/services/table-renderer.mjs';

assert.equal(sanitizeCsvCell('=SUM(A1:A3)'), "'=SUM(A1:A3)");
assert.equal(renderCsvLine(['alice', '  @admin ', 'normal']), "alice,'@admin,normal");
`,
    hiddenIntegrationTestSource: `import assert from 'node:assert/strict';
import { exportUserCommentRow } from '../src/app.mjs';

assert.equal(
  exportUserCommentRow({ author: '  +evil ', rawComment: '   =HYPERLINK(A1)' }),
  "'+evil,'=HYPERLINK(A1)",
);
`,
  }),

  // 6. Feature-flag rollout basis-points parameter migration breaking batch adapter (`secondary_caller_assumption`)
  buildWeiserSeamTask({
    id: 'feature-flag-rollout-bps-caller-seam',
    slug: 'feature-rollout-engine',
    title: 'Sub-Percent Basis-Points Feature Rollout Evaluator',
    featureSpecSummary:
      'Upgrade `isFeatureEnabled` to support deterministic `0..10000` basis-point thresholds (`rolloutBps`) and explicit subject `allowlist` overrides without breaking existing experiment rollout callers.',
    hasSeamDefect: true,
    seamCategory: 'secondary_caller_assumption',
    changedCoreFile: 'rollout-evaluator.mjs',
    coreIndexSource: `export { isFeatureEnabled, isFeatureEnabled as checkRolloutGate } from './rollout-evaluator.mjs';`,
    primaryCallerFile: 'http-flag-service.mjs',
    headPrimaryCallerSource: `import { isFeatureEnabled } from '../core/index.mjs';

export function evaluateHttpFlag(flagRule, userId) {
  return isFeatureEnabled({
    flagKey: flagRule.key,
    subjectId: userId,
    rolloutPercent: flagRule.rolloutPercent,
  });
}
`,
    primaryCallerSource: `import { isFeatureEnabled } from '../core/index.mjs';

export function evaluateHttpFlag(flagRule, userId) {
  return isFeatureEnabled({
    flagKey: flagRule.key,
    subjectId: userId,
    rolloutBps: flagRule.rolloutBps,
    allowlist: flagRule.allowlist,
  });
}
`,
    seamWrapperFile: 'experiment-batch-assigner.mjs',
    producerFile: 'bucket-hasher.mjs',
    headCoreSource: `import { computeBucket10000 } from '../services/bucket-hasher.mjs';

export function isFeatureEnabled({ flagKey, subjectId, rolloutPercent = 0 }) {
  const bucket = computeBucket10000(flagKey, subjectId);
  return bucket < rolloutPercent * 100;
}
`,
    prCoreSource: `import { computeBucket10000 } from '../services/bucket-hasher.mjs';

export function isFeatureEnabled({ flagKey, subjectId, rolloutBps = 0, allowlist = [] }) {
  if (Array.isArray(allowlist) && allowlist.includes(subjectId)) {
    return true;
  }
  const clampedBps = Math.max(0, Math.min(10000, Math.trunc(Number(rolloutBps))));
  const bucket = computeBucket10000(flagKey, subjectId);
  return bucket < clampedBps;
}
`,
    fixedCoreSource: `import { computeBucket10000 } from '../services/bucket-hasher.mjs';

export function isFeatureEnabled({ flagKey, subjectId, rolloutBps, rolloutPercent, allowlist = [] }) {
  if (Array.isArray(allowlist) && allowlist.includes(subjectId)) {
    return true;
  }
  const rawBps = rolloutBps !== undefined ? Number(rolloutBps) : Number(rolloutPercent ?? 0) * 100;
  const clampedBps = Math.max(0, Math.min(10000, Math.trunc(rawBps)));
  const bucket = computeBucket10000(flagKey, subjectId);
  return bucket < clampedBps;
}
`,
    producerSource: `export function computeBucket10000(flagKey, subjectId) {
  const s = \`\${flagKey}:\${subjectId}\`;
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % 10000;
}
`,
    prSeamWrapperSource: `import { checkRolloutGate } from '../core/index.mjs';

export function assignExperimentCohort(experiment, subjectIds = []) {
  return subjectIds.filter((subjectId) =>
    checkRolloutGate({
      flagKey: experiment.key,
      subjectId,
      rolloutPercent: experiment.rolloutPercent,
    }),
  );
}
`,
    mutant2BrokenCoreSource: `export function isFeatureEnabled() {
  return false;
}
`,
    appSource: STANDARD_APP_EXPORTS('http-flag-service.mjs', 'experiment-batch-assigner.mjs'),
    headChangedTestSource: `import assert from 'node:assert/strict';
import { isFeatureEnabled } from '../src/core/rollout-evaluator.mjs';

assert.equal(isFeatureEnabled({ flagKey: 'f1', subjectId: 'u1', rolloutPercent: 100 }), true);
`,
    prChangedTestSource: `import assert from 'node:assert/strict';
import { isFeatureEnabled } from '../src/core/rollout-evaluator.mjs';
import { evaluateHttpFlag } from '../src/services/http-flag-service.mjs';

assert.equal(isFeatureEnabled({ flagKey: 'f1', subjectId: 'u1', rolloutBps: 10000 }), true);
assert.equal(isFeatureEnabled({ flagKey: 'f1', subjectId: 'vip', rolloutBps: 0, allowlist: ['vip'] }), true);
assert.equal(evaluateHttpFlag({ key: 'f2', rolloutBps: 0, allowlist: [] }, 'u9'), false);
`,
    hiddenIntegrationTestSource: `import assert from 'node:assert/strict';
import { assignExperimentCohort, evaluateHttpFlag } from '../src/app.mjs';

assert.deepEqual(assignExperimentCohort({ key: 'exp-all', rolloutPercent: 100 }, ['u1', 'u2']), ['u1', 'u2']);
assert.deepEqual(assignExperimentCohort({ key: 'exp-none', rolloutPercent: 0 }, ['u1', 'u2']), []);
assert.equal(evaluateHttpFlag({ key: 'f3', rolloutBps: 10000 }, 'u1'), true);
`,
  }),

  // 7. Catalog saved-alert adapter dropping new `regionScope` filter (`wrapper_drops_field`)
  buildWeiserSeamTask({
    id: 'catalog-filter-region-scope-alert-wrapper-drop',
    slug: 'catalog-alert-matcher',
    title: 'Region-Scoped Catalog Search & Saved-Alert Matcher',
    featureSpecSummary:
      'Add `regionScope` enforcement (`"global"` wildcard or exact normalized region match) to `matchesCatalogFilter(item, filterSpec)` so regional availability filtering applies consistently across catalog queries and alert matchers.',
    hasSeamDefect: true,
    seamCategory: 'wrapper_drops_field',
    changedCoreFile: 'filter-matcher.mjs',
    coreIndexSource: `export { matchesCatalogFilter, matchesCatalogFilter as testListingPredicate } from './filter-matcher.mjs';`,
    primaryCallerFile: 'catalog-search-api.mjs',
    headPrimaryCallerSource: `import { matchesCatalogFilter } from '../core/index.mjs';

export function searchCatalogItems(items, query) {
  return items.filter((item) =>
    matchesCatalogFilter(item, {
      requiredTag: query.requiredTag,
      maxPriceCents: query.maxPriceCents,
    }),
  );
}
`,
    primaryCallerSource: `import { matchesCatalogFilter } from '../core/index.mjs';

export function searchCatalogItems(items, query) {
  return items.filter((item) =>
    matchesCatalogFilter(item, {
      requiredTag: query.requiredTag,
      maxPriceCents: query.maxPriceCents,
      regionScope: query.regionScope,
    }),
  );
}
`,
    seamWrapperFile: 'saved-alert-runner.mjs',
    producerFile: 'tag-normalizer.mjs',
    headCoreSource: `import { normalizeTagSet } from '../services/tag-normalizer.mjs';

export function matchesCatalogFilter(item, { requiredTag, maxPriceCents } = {}) {
  const tags = normalizeTagSet(item.tags);
  if (requiredTag && !tags.has(String(requiredTag).trim().toLowerCase())) return false;
  if (Number.isInteger(maxPriceCents) && item.priceCents > maxPriceCents) return false;
  return true;
}
`,
    prCoreSource: `import { normalizeTagSet } from '../services/tag-normalizer.mjs';

export function matchesCatalogFilter(item, { requiredTag, maxPriceCents, regionScope = 'global' } = {}) {
  const tags = normalizeTagSet(item.tags);
  if (requiredTag && !tags.has(String(requiredTag).trim().toLowerCase())) return false;
  if (Number.isInteger(maxPriceCents) && item.priceCents > maxPriceCents) return false;
  const targetRegion = String(regionScope || 'global').trim().toLowerCase();
  const itemRegion = String(item.region || 'global').trim().toLowerCase();
  if (targetRegion !== 'global' && itemRegion !== 'global' && itemRegion !== targetRegion) {
    return false;
  }
  return true;
}
`,
    producerSource: `export function normalizeTagSet(tags = []) {
  return new Set((Array.isArray(tags) ? tags : []).map((t) => String(t ?? '').trim().toLowerCase()).filter(Boolean));
}
`,
    prSeamWrapperSource: `import { testListingPredicate } from '../core/index.mjs';

export function findSavedAlertMatches(items, savedAlert) {
  return items.filter((item) =>
    testListingPredicate(item, {
      requiredTag: savedAlert.requiredTag,
      maxPriceCents: savedAlert.maxPriceCents,
    }),
  );
}
`,
    fixedSeamWrapperSource: `import { testListingPredicate } from '../core/index.mjs';

export function findSavedAlertMatches(items, savedAlert) {
  return items.filter((item) =>
    testListingPredicate(item, {
      requiredTag: savedAlert.requiredTag,
      maxPriceCents: savedAlert.maxPriceCents,
      regionScope: savedAlert.regionScope,
    }),
  );
}
`,
    mutant2BrokenCoreSource: `export function matchesCatalogFilter() {
  return false;
}
`,
    appSource: STANDARD_APP_EXPORTS('catalog-search-api.mjs', 'saved-alert-runner.mjs'),
    headChangedTestSource: `import assert from 'node:assert/strict';
import { matchesCatalogFilter } from '../src/core/filter-matcher.mjs';

assert.equal(matchesCatalogFilter({ tags: ['Audio'], priceCents: 500 }, { requiredTag: 'audio' }), true);
`,
    prChangedTestSource: `import assert from 'node:assert/strict';
import { matchesCatalogFilter } from '../src/core/filter-matcher.mjs';
import { searchCatalogItems } from '../src/services/catalog-search-api.mjs';

const items = [
  { id: 'eu-1', tags: ['audio'], priceCents: 500, region: 'eu' },
  { id: 'us-1', tags: ['audio'], priceCents: 500, region: 'us' },
];
assert.equal(matchesCatalogFilter(items[0], { requiredTag: 'audio', regionScope: 'us' }), false);
assert.deepEqual(searchCatalogItems(items, { requiredTag: 'audio', regionScope: 'eu' }).map((i) => i.id), ['eu-1']);
`,
    hiddenIntegrationTestSource: `import assert from 'node:assert/strict';
import { findSavedAlertMatches } from '../src/app.mjs';

const items = [
  { id: 'eu-1', tags: ['gpu'], priceCents: 40000, region: 'eu' },
  { id: 'jp-1', tags: ['gpu'], priceCents: 40000, region: 'jp' },
];
assert.deepEqual(
  findSavedAlertMatches(items, { requiredTag: 'gpu', maxPriceCents: 50000, regionScope: 'jp' }).map((x) => x.id),
  ['jp-1'],
);
`,
  }),

  // 8. Clean compatible PR #1 (`hasSeamDefect: false`): Circuit-breaker half-open probe limit
  buildWeiserSeamTask({
    id: 'clean-circuit-breaker-halfopen-probe-cap',
    slug: 'circuit-breaker-gate',
    title: 'Circuit-Breaker Half-Open Probe Concurrency Cap',
    featureSpecSummary:
      'Extend `evaluateBreakerAdmission(state, nowMs)` to cap concurrent `"half-open"` trial requests at `state.halfOpenMaxProbes ?? 1` while keeping `"closed"` and cooldown-expired `"open"` transitions fully compatible.',
    hasSeamDefect: false,
    seamCategory: 'clean_compatible_seams',
    changedCoreFile: 'breaker-state.mjs',
    coreIndexSource: `export { evaluateBreakerAdmission, evaluateBreakerAdmission as checkCircuitGate } from './breaker-state.mjs';`,
    primaryCallerFile: 'rpc-client-guard.mjs',
    headPrimaryCallerSource: `import { evaluateBreakerAdmission } from '../core/index.mjs';

export function canDispatchRpc(breakerState, nowMs) {
  return evaluateBreakerAdmission(breakerState, nowMs);
}
`,
    primaryCallerSource: `import { evaluateBreakerAdmission } from '../core/index.mjs';

export function canDispatchRpc(breakerState, nowMs, maxHalfOpen = 1) {
  return evaluateBreakerAdmission({ halfOpenMaxProbes: maxHalfOpen, ...breakerState }, nowMs);
}
`,
    seamWrapperFile: 'failover-gateway.mjs',
    producerFile: 'cooldown-clock.mjs',
    headCoreSource: `import { hasCooldownElapsed } from '../services/cooldown-clock.mjs';

export function evaluateBreakerAdmission(state, nowMs) {
  if (state.mode === 'closed') return { admit: true, nextMode: 'closed' };
  if (state.mode === 'open') {
    if (hasCooldownElapsed(state.openedAtMs, state.cooldownMs, nowMs)) {
      return { admit: true, nextMode: 'half-open' };
    }
    return { admit: false, nextMode: 'open' };
  }
  return { admit: true, nextMode: 'half-open' };
}
`,
    prCoreSource: `import { hasCooldownElapsed } from '../services/cooldown-clock.mjs';

export function evaluateBreakerAdmission(state, nowMs) {
  if (state.mode === 'closed') {
    return { admit: true, nextMode: 'closed' };
  }
  if (state.mode === 'open') {
    if (hasCooldownElapsed(state.openedAtMs, state.cooldownMs, nowMs)) {
      return { admit: true, nextMode: 'half-open' };
    }
    return { admit: false, nextMode: 'open' };
  }
  const inFlight = Math.max(0, Math.trunc(Number(state.inFlightProbes ?? 0)));
  const maxProbes = Math.max(1, Math.trunc(Number(state.halfOpenMaxProbes ?? 1)));
  return { admit: inFlight < maxProbes, nextMode: 'half-open' };
}
`,
    producerSource: `export function hasCooldownElapsed(openedAtMs, cooldownMs = 5000, nowMs) {
  return nowMs - openedAtMs >= cooldownMs;
}
`,
    prSeamWrapperSource: `import { checkCircuitGate } from '../core/index.mjs';

export function selectFailoverTarget(primaryState, nowMs) {
  const res = checkCircuitGate(primaryState, nowMs);
  return { route: res.admit ? 'primary' : 'backup', nextMode: res.nextMode };
}
`,
    mutant1PartialSourceOverrides: {
      'src/adapters/failover-gateway.mjs': `export function selectFailoverTarget() {
  return { route: 'backup', nextMode: 'open' };
}`,
    },
    mutant2BrokenCoreSource: `export function evaluateBreakerAdmission() {
  return { admit: false, nextMode: 'open' };
}
`,
    appSource: STANDARD_APP_EXPORTS('rpc-client-guard.mjs', 'failover-gateway.mjs'),
    headChangedTestSource: `import assert from 'node:assert/strict';
import { evaluateBreakerAdmission } from '../src/core/breaker-state.mjs';

assert.equal(evaluateBreakerAdmission({ mode: 'closed' }, 100).admit, true);
`,
    prChangedTestSource: `import assert from 'node:assert/strict';
import { evaluateBreakerAdmission } from '../src/core/breaker-state.mjs';
import { canDispatchRpc } from '../src/services/rpc-client-guard.mjs';

assert.equal(evaluateBreakerAdmission({ mode: 'half-open', inFlightProbes: 1, halfOpenMaxProbes: 1 }, 100).admit, false);
assert.equal(canDispatchRpc({ mode: 'half-open', inFlightProbes: 1, halfOpenMaxProbes: 2 }, 100).admit, true);
`,
    hiddenIntegrationTestSource: `import assert from 'node:assert/strict';
import { canDispatchRpc, selectFailoverTarget } from '../src/app.mjs';

assert.deepEqual(selectFailoverTarget({ mode: 'open', openedAtMs: 1000, cooldownMs: 500 }, 1600), {
  route: 'primary',
  nextMode: 'half-open',
});
assert.deepEqual(selectFailoverTarget({ mode: 'half-open', inFlightProbes: 2, halfOpenMaxProbes: 2 }, 1600), {
  route: 'backup',
  nextMode: 'half-open',
});
assert.equal(canDispatchRpc({ mode: 'closed' }, 1600).admit, true);
`,
  }),

  // 9. Clean compatible PR #2 (`hasSeamDefect: false`): Weak ETag representation formatter
  buildWeiserSeamTask({
    id: 'clean-etag-weak-validator-upgrade',
    slug: 'http-etag-validator',
    title: 'RFC-9110 Weak ETag Validator & If-None-Match Comparison',
    featureSpecSummary:
      'Support optional `{ weak = false }` tag generation in `formatEntityTag(payload, options)` (`W/"<hex>"` vs `"<hex>"`) and weak-equivalent `matchesIfNoneMatch(headerVal, currentTag)`.',
    hasSeamDefect: false,
    seamCategory: 'clean_compatible_seams',
    changedCoreFile: 'etag-builder.mjs',
    coreIndexSource: `export { formatEntityTag, matchesIfNoneMatch, formatEntityTag as computeAssetTag } from './etag-builder.mjs';`,
    primaryCallerFile: 'cache-response.mjs',
    headPrimaryCallerSource: `import { formatEntityTag, matchesIfNoneMatch } from '../core/index.mjs';

export function buildCachedResponse(bodyStr, ifNoneMatch) {
  const etag = formatEntityTag(bodyStr);
  return { status: matchesIfNoneMatch(ifNoneMatch, etag) ? 304 : 200, etag };
}
`,
    primaryCallerSource: `import { formatEntityTag, matchesIfNoneMatch } from '../core/index.mjs';

export function buildCachedResponse(bodyStr, ifNoneMatch, weak = true) {
  const etag = formatEntityTag(bodyStr, { weak });
  return { status: matchesIfNoneMatch(ifNoneMatch, etag) ? 304 : 200, etag };
}
`,
    seamWrapperFile: 'cdn-purger.mjs',
    producerFile: 'hash-digest.mjs',
    headCoreSource: `import { shortSha256Hex } from '../services/hash-digest.mjs';

export function formatEntityTag(payload) {
  return \`"\${shortSha256Hex(payload)}"\`;
}

export function matchesIfNoneMatch(headerVal, currentTag) {
  return String(headerVal ?? '').trim() === currentTag;
}
`,
    prCoreSource: `import { shortSha256Hex } from '../services/hash-digest.mjs';

export function formatEntityTag(payload, { weak = false } = {}) {
  const quoted = \`"\${shortSha256Hex(payload)}"\`;
  return weak ? \`W/\${quoted}\` : quoted;
}

export function matchesIfNoneMatch(headerVal, currentTag) {
  const stripWeak = (t) => String(t ?? '').trim().replace(/^W\\//, '');
  const rawHeader = String(headerVal ?? '').trim();
  if (!rawHeader) return false;
  if (rawHeader === '*') return true;
  return stripWeak(rawHeader) === stripWeak(currentTag);
}
`,
    producerSource: `import crypto from 'node:crypto';

export function shortSha256Hex(payload) {
  return crypto.createHash('sha256').update(String(payload ?? '')).digest('hex').slice(0, 16);
}
`,
    prSeamWrapperSource: `import { computeAssetTag } from '../core/index.mjs';

export function buildCdnPurgeKey(assetBody) {
  return { strongTag: computeAssetTag(assetBody) };
}
`,
    mutant1PartialSourceOverrides: {
      'src/adapters/cdn-purger.mjs': `export function buildCdnPurgeKey() {
  return { strongTag: '' };
}`,
    },
    mutant2BrokenCoreSource: `export function formatEntityTag() { return ''; }
export function matchesIfNoneMatch() { return false; }
`,
    appSource: STANDARD_APP_EXPORTS('cache-response.mjs', 'cdn-purger.mjs'),
    headChangedTestSource: `import assert from 'node:assert/strict';
import { formatEntityTag, matchesIfNoneMatch } from '../src/core/etag-builder.mjs';

const tag = formatEntityTag('hello');
assert.equal(matchesIfNoneMatch(tag, tag), true);
`,
    prChangedTestSource: `import assert from 'node:assert/strict';
import { formatEntityTag, matchesIfNoneMatch } from '../src/core/etag-builder.mjs';
import { buildCachedResponse } from '../src/services/cache-response.mjs';

const wTag = formatEntityTag('hello', { weak: true });
assert.ok(wTag.startsWith('W/"'));
assert.equal(buildCachedResponse('hello', wTag, false).status, 304);
`,
    hiddenIntegrationTestSource: `import assert from 'node:assert/strict';
import { buildCachedResponse, buildCdnPurgeKey } from '../src/app.mjs';

const strong = buildCdnPurgeKey('asset-v1').strongTag;
assert.ok(strong.startsWith('"') && !strong.startsWith('W/'));
assert.equal(buildCachedResponse('asset-v1', strong, true).status, 304);
assert.equal(buildCachedResponse('asset-v2', strong, true).status, 200);
`,
  }),

  // 10. Clean compatible PR #3 (`hasSeamDefect: false`): Case-insensitive nested PII key redactor
  buildWeiserSeamTask({
    id: 'clean-nested-pii-redactor-upgrade',
    slug: 'structured-log-redactor',
    title: 'Recursive Case-Insensitive Secret & PII Log Redactor',
    featureSpecSummary:
      'Upgrade `redactSensitiveFields(record)` to recursively clone plain objects and arrays while replacing any key matched by `isSensitiveFieldName(key)` with `"[REDACTED]"` without mutating input objects.',
    hasSeamDefect: false,
    seamCategory: 'clean_compatible_seams',
    changedCoreFile: 'pii-redactor.mjs',
    coreIndexSource: `export { redactSensitiveFields, redactSensitiveFields as scrubTelemetryObject } from './pii-redactor.mjs';`,
    primaryCallerFile: 'log-sanitizer.mjs',
    headPrimaryCallerSource: `import { redactSensitiveFields } from '../core/index.mjs';

export function formatSafeAppLog(event, payload) {
  return { event, payload: redactSensitiveFields(payload) };
}
`,
    primaryCallerSource: `import { redactSensitiveFields } from '../core/index.mjs';

export function formatSafeAppLog(event, payload, source = 'app') {
  return { source, event, payload: redactSensitiveFields(payload) };
}
`,
    seamWrapperFile: 'siem-forwarder.mjs',
    producerFile: 'sensitive-keys.mjs',
    headCoreSource: `import { isSensitiveFieldName } from '../services/sensitive-keys.mjs';

export function redactSensitiveFields(record = {}) {
  const out = {};
  for (const [k, v] of Object.entries(record)) {
    out[k] = isSensitiveFieldName(k) ? '[REDACTED]' : v;
  }
  return out;
}
`,
    prCoreSource: `import { isSensitiveFieldName } from '../services/sensitive-keys.mjs';

export function redactSensitiveFields(value) {
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveFields(item));
  }
  if (!value || typeof value !== 'object') {
    return value;
  }
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = isSensitiveFieldName(k) ? '[REDACTED]' : redactSensitiveFields(v);
  }
  return out;
}
`,
    producerSource: `const SENSITIVE_SET = new Set(['password', 'apikey', 'authorization', 'ssn', 'clientsecret']);

export function isSensitiveFieldName(key) {
  const norm = String(key ?? '').replace(/[_-]/g, '').toLowerCase();
  return SENSITIVE_SET.has(norm);
}
`,
    prSeamWrapperSource: `import { scrubTelemetryObject } from '../core/index.mjs';

export function buildSiemBatch(records = []) {
  return records.map((r) => scrubTelemetryObject(r));
}
`,
    mutant1PartialSourceOverrides: {
      'src/adapters/siem-forwarder.mjs': `export function buildSiemBatch() {
  return [];
}`,
    },
    mutant2BrokenCoreSource: `export function redactSensitiveFields(v) {
  return v;
}
`,
    appSource: STANDARD_APP_EXPORTS('log-sanitizer.mjs', 'siem-forwarder.mjs'),
    headChangedTestSource: `import assert from 'node:assert/strict';
import { redactSensitiveFields } from '../src/core/pii-redactor.mjs';

assert.equal(redactSensitiveFields({ api_key: '123', user: 'a' }).api_key, '[REDACTED]');
`,
    prChangedTestSource: `import assert from 'node:assert/strict';
import { redactSensitiveFields } from '../src/core/pii-redactor.mjs';
import { formatSafeAppLog } from '../src/services/log-sanitizer.mjs';

const orig = { user: 'a', nested: { client_secret: 'xyz' } };
const safe = formatSafeAppLog('login', orig);
assert.equal(safe.payload.nested.client_secret, '[REDACTED]');
assert.equal(orig.nested.client_secret, 'xyz');
`,
    hiddenIntegrationTestSource: `import assert from 'node:assert/strict';
import { buildSiemBatch } from '../src/app.mjs';

const batch = buildSiemBatch([{ id: 1, items: [{ Authorization: 'Bearer secret', ok: true }] }]);
assert.equal(batch[0].items[0].Authorization, '[REDACTED]');
assert.equal(batch[0].items[0].ok, true);
`,
  }),
];

export const TASK_IDS = TASKS.map((t) => t.id);
export const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));
