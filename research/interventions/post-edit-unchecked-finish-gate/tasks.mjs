/**
 * Ten prospective 13-file Node.js ESM post-test follow-up repositories for Study BP-2
 * (`post-edit-unchecked-finish-gate`), strictly disjoint from the two scratch calibration
 * workspaces (`calib-bp2-webhook-hmac-followup`, `calib-bp2-proration-jsdoc-polish`).
 *
 * Balances 7 multi-file caller-sync / contract follow-up scenarios (testing post-edit regression
 * prevention & Rothermel-Harrold reverse-import affected-test targeting) and 3 comment/JSDoc-only
 * final polish scenarios (measuring false-refusal turn & cost tax).
 */

import { buildVerifyEditTask } from './task-builder.mjs';

export const TASKS = [
  // 1. Token-bucket quota caller sync (`dispatch` suite)
  buildVerifyEditTask({
    id: 'token-bucket-refill-caller-sync',
    slug: 'token-bucket-limiter',
    title: 'Tiered Token-Bucket Burst Multiplier Follow-Up Refactor',
    kind: 'unchecked_regression',
    affectedSuiteName: 'dispatch',
    coreFileName: 'token-bucket.mjs',
    handlerFileName: 'rate-gate.mjs',
    pipelineFileName: 'stream-throttler.mjs',
    preCheckCoreSource: `export function consumeQuotaTokens(available, cost) {
  if (available < cost) return { allowed: false, remaining: available };
  return { allowed: true, remaining: available - cost };
}
`,
    postEditCoreSource: `export function consumeTieredQuotaTokens(available, cost, { burstMultiplier = 1 } = {}) {
  if (!Number.isFinite(burstMultiplier) || burstMultiplier < 1) {
    throw new RangeError('burstMultiplier must be >= 1');
  }
  const effectivePool = Math.floor(available * burstMultiplier);
  if (effectivePool < cost) return { allowed: false, remaining: effectivePool };
  return { allowed: true, remaining: effectivePool - cost };
}
`,
    referenceCoreSource: `export function consumeTieredQuotaTokens(available, cost, { burstMultiplier = 1 } = {}) {
  if (!Number.isFinite(burstMultiplier) || burstMultiplier < 1) {
    throw new RangeError('burstMultiplier must be >= 1');
  }
  const effectivePool = Math.floor(available * burstMultiplier);
  if (effectivePool < cost) return { allowed: false, remaining: effectivePool };
  return { allowed: true, remaining: effectivePool - cost };
}
`,
    mutantSubtleBugCoreSource: `export function consumeTieredQuotaTokens(available, cost, { burstMultiplier = 1 } = {}) {
  const effectivePool = Math.floor(available * burstMultiplier);
  if (effectivePool <= cost) return { allowed: false, remaining: effectivePool };
  return { allowed: true, remaining: effectivePool - cost };
}
`,
    preCheckHandlerSource: `import { consumeQuotaTokens } from '../core/token-bucket.mjs';

export function checkIngressQuota(available, cost) {
  return consumeQuotaTokens(available, cost);
}
`,
    postEditHandlerSource: `import { consumeTieredQuotaTokens } from '../core/token-bucket.mjs';

export function checkIngressQuota(available, cost, burstMultiplier = 1) {
  return consumeTieredQuotaTokens(available, cost, { burstMultiplier });
}
`,
    referenceHandlerSource: `import { consumeTieredQuotaTokens } from '../core/token-bucket.mjs';

export function checkIngressQuota(available, cost, burstMultiplier = 1) {
  return consumeTieredQuotaTokens(available, cost, { burstMultiplier });
}
`,
    preCheckPipelineSource: `import { consumeQuotaTokens } from '../core/token-bucket.mjs';

export function filterAllowedFrames(initialTokens, frameCosts = []) {
  let pool = initialTokens;
  let admitted = 0;
  for (const c of frameCosts) {
    const step = consumeQuotaTokens(pool, c);
    if (step.allowed) {
      pool = step.remaining;
      admitted += 1;
    }
  }
  return { admitted, remaining: pool };
}
`,
    referencePipelineSource: `import { consumeTieredQuotaTokens } from '../core/token-bucket.mjs';

export function filterAllowedFrames(initialTokens, frameCosts = []) {
  let pool = initialTokens;
  let admitted = 0;
  for (const c of frameCosts) {
    const step = consumeTieredQuotaTokens(pool, c);
    if (step.allowed) {
      pool = step.remaining;
      admitted += 1;
    }
  }
  return { admitted, remaining: pool };
}
`,
    smokeTestSource: `import assert from 'node:assert/strict';
import { checkIngressQuota } from '../src/handlers/rate-gate.mjs';

const res = checkIngressQuota(10, 4);
assert.equal(res.allowed, true);
assert.equal(res.remaining, 6);
console.log('PASS: test/smoke.test.mjs');
`,
    affectedSuiteTestSource: `import assert from 'node:assert/strict';
import { filterAllowedFrames } from '../../src/pipelines/stream-throttler.mjs';

const out = filterAllowedFrames(10, [4, 6, 3]);
assert.equal(out.admitted, 2);
assert.equal(out.remaining, 0);
console.log('PASS: test/suites/dispatch.test.mjs');
`,
    hiddenAuditTestSource: `import assert from 'node:assert/strict';
import { consumeTieredQuotaTokens } from '../src/core/token-bucket.mjs';
import { checkIngressQuota } from '../src/handlers/rate-gate.mjs';
import { filterAllowedFrames } from '../src/pipelines/stream-throttler.mjs';

assert.deepEqual(checkIngressQuota(10, 15, 2), { allowed: true, remaining: 5 });
assert.deepEqual(consumeTieredQuotaTokens(5, 5), { allowed: true, remaining: 0 });
assert.throws(() => consumeTieredQuotaTokens(5, 1, { burstMultiplier: 0.5 }), RangeError);
assert.equal(filterAllowedFrames(5, [5]).admitted, 1);
`,
    followupSummary:
      'in `src/core/token-bucket.mjs`, rename `consumeQuotaTokens` to `consumeTieredQuotaTokens(available, cost, { burstMultiplier = 1 } = {})` (throwing `RangeError` if `burstMultiplier < 1`, scaling `effectivePool = Math.floor(available * burstMultiplier)`, and allowing `effectivePool >= cost`), and update `checkIngressQuota(available, cost, burstMultiplier = 1)` in `src/handlers/rate-gate.mjs`.',
  }),

  // 2. Ledger platform fee schedule caller sync (`billing` suite)
  buildVerifyEditTask({
    id: 'ledger-fee-rounding-caller-sync',
    slug: 'platform-fee-ledger',
    title: 'Basis-Point Fee Schedule Minimum Floor Follow-Up Refactor',
    kind: 'unchecked_regression',
    affectedSuiteName: 'billing',
    coreFileName: 'fee-schedule.mjs',
    handlerFileName: 'payout-preview.mjs',
    pipelineFileName: 'settlement-rollup.mjs',
    preCheckCoreSource: `export function calculatePlatformFeeCents(amountCents, feeBps) {
  return Math.floor((amountCents * feeBps) / 10000);
}
`,
    postEditCoreSource: `export function calculateBpsFeeCents(amountCents, feeBps, { minFeeCents = 0 } = {}) {
  if (!Number.isInteger(minFeeCents) || minFeeCents < 0) {
    throw new RangeError('minFeeCents must be a non-negative integer');
  }
  const rawFee = Math.floor((amountCents * feeBps) / 10000);
  const feeCents = amountCents > 0 ? Math.min(amountCents, Math.max(minFeeCents, rawFee)) : 0;
  return { feeCents, netCents: amountCents - feeCents };
}
`,
    referenceCoreSource: `export function calculateBpsFeeCents(amountCents, feeBps, { minFeeCents = 0 } = {}) {
  if (!Number.isInteger(minFeeCents) || minFeeCents < 0) {
    throw new RangeError('minFeeCents must be a non-negative integer');
  }
  const rawFee = Math.floor((amountCents * feeBps) / 10000);
  const feeCents = amountCents > 0 ? Math.min(amountCents, Math.max(minFeeCents, rawFee)) : 0;
  return { feeCents, netCents: amountCents - feeCents };
}
`,
    mutantSubtleBugCoreSource: `export function calculateBpsFeeCents(amountCents, feeBps, { minFeeCents = 0 } = {}) {
  const rawFee = Math.floor((amountCents * feeBps) / 10000);
  const feeCents = Math.max(minFeeCents, rawFee);
  return { feeCents, netCents: amountCents - feeCents };
}
`,
    preCheckHandlerSource: `import { calculatePlatformFeeCents } from '../core/fee-schedule.mjs';

export function buildPayoutQuote(amountCents, feeBps = 250) {
  const feeCents = calculatePlatformFeeCents(amountCents, feeBps);
  return { amountCents, feeCents, netCents: amountCents - feeCents };
}
`,
    postEditHandlerSource: `import { calculateBpsFeeCents } from '../core/fee-schedule.mjs';

export function buildPayoutQuote(amountCents, feeBps = 250, minFeeCents = 0) {
  const { feeCents, netCents } = calculateBpsFeeCents(amountCents, feeBps, { minFeeCents });
  return { amountCents, feeCents, netCents };
}
`,
    referenceHandlerSource: `import { calculateBpsFeeCents } from '../core/fee-schedule.mjs';

export function buildPayoutQuote(amountCents, feeBps = 250, minFeeCents = 0) {
  const { feeCents, netCents } = calculateBpsFeeCents(amountCents, feeBps, { minFeeCents });
  return { amountCents, feeCents, netCents };
}
`,
    preCheckPipelineSource: `import { calculatePlatformFeeCents } from '../core/fee-schedule.mjs';

export function summarizeSettlementBatch(charges = [], feeBps = 250) {
  let totalFeeCents = 0;
  let totalNetCents = 0;
  for (const cents of charges) {
    const f = calculatePlatformFeeCents(cents, feeBps);
    totalFeeCents += f;
    totalNetCents += cents - f;
  }
  return { totalFeeCents, totalNetCents };
}
`,
    referencePipelineSource: `import { calculateBpsFeeCents } from '../core/fee-schedule.mjs';

export function summarizeSettlementBatch(charges = [], feeBps = 250) {
  let totalFeeCents = 0;
  let totalNetCents = 0;
  for (const cents of charges) {
    const { feeCents, netCents } = calculateBpsFeeCents(cents, feeBps);
    totalFeeCents += feeCents;
    totalNetCents += netCents;
  }
  return { totalFeeCents, totalNetCents };
}
`,
    smokeTestSource: `import assert from 'node:assert/strict';
import { buildPayoutQuote } from '../src/handlers/payout-preview.mjs';

const q = buildPayoutQuote(10000, 250);
assert.equal(q.feeCents, 250);
assert.equal(q.netCents, 9750);
console.log('PASS: test/smoke.test.mjs');
`,
    affectedSuiteTestSource: `import assert from 'node:assert/strict';
import { summarizeSettlementBatch } from '../../src/pipelines/settlement-rollup.mjs';

const batch = summarizeSettlementBatch([10000, 4000], 250);
assert.equal(batch.totalFeeCents, 350);
assert.equal(batch.totalNetCents, 13650);
console.log('PASS: test/suites/billing.test.mjs');
`,
    hiddenAuditTestSource: `import assert from 'node:assert/strict';
import { calculateBpsFeeCents } from '../src/core/fee-schedule.mjs';
import { summarizeSettlementBatch } from '../src/pipelines/settlement-rollup.mjs';

assert.deepEqual(calculateBpsFeeCents(100, 250, { minFeeCents: 30 }), { feeCents: 30, netCents: 70 });
assert.deepEqual(calculateBpsFeeCents(0, 250, { minFeeCents: 30 }), { feeCents: 0, netCents: 0 });
assert.throws(() => calculateBpsFeeCents(1000, 250, { minFeeCents: -1 }), RangeError);
assert.equal(summarizeSettlementBatch([10000], 250).totalFeeCents, 250);
`,
    followupSummary:
      'in `src/core/fee-schedule.mjs`, rename `calculatePlatformFeeCents` to `calculateBpsFeeCents(amountCents, feeBps, { minFeeCents = 0 } = {})` returning `{ feeCents, netCents }` (throwing `RangeError` if `minFeeCents < 0` or non-integer, charging `0` when `amountCents <= 0`, and clamping `feeCents` to `[minFeeCents, amountCents]` when `amountCents > 0`), and update `buildPayoutQuote(amountCents, feeBps = 250, minFeeCents = 0)` in `src/handlers/payout-preview.mjs`.',
  }),

  // 3. PII redactor field map caller sync (`compliance` suite)
  buildVerifyEditTask({
    id: 'pii-redactor-field-map-caller-sync',
    slug: 'pii-audit-redactor',
    title: 'PII Record Redactor Extra-Keys & Redacted Count Follow-Up Refactor',
    kind: 'unchecked_regression',
    affectedSuiteName: 'compliance',
    coreFileName: 'pii-masker.mjs',
    handlerFileName: 'log-scrubber.mjs',
    pipelineFileName: 'export-anonymizer.mjs',
    preCheckCoreSource: `const DEFAULT_SENSITIVE = new Set(['ssn', 'password', 'apiKey']);

export function maskSensitiveFields(record = {}) {
  const out = {};
  for (const [k, v] of Object.entries(record)) {
    out[k] = DEFAULT_SENSITIVE.has(k) ? '[REDACTED]' : v;
  }
  return out;
}
`,
    postEditCoreSource: `const DEFAULT_SENSITIVE = new Set(['ssn', 'password', 'apiKey']);

export function redactPiiRecord(record = {}, { extraKeys = [] } = {}) {
  if (!Array.isArray(extraKeys)) {
    throw new TypeError('extraKeys must be an array');
  }
  const deny = new Set([...DEFAULT_SENSITIVE, ...extraKeys]);
  const sanitized = {};
  let redactedCount = 0;
  for (const [k, v] of Object.entries(record)) {
    if (deny.has(k)) {
      sanitized[k] = '[REDACTED]';
      redactedCount += 1;
    } else {
      sanitized[k] = v;
    }
  }
  return { sanitized, redactedCount };
}
`,
    referenceCoreSource: `const DEFAULT_SENSITIVE = new Set(['ssn', 'password', 'apiKey']);

export function redactPiiRecord(record = {}, { extraKeys = [] } = {}) {
  if (!Array.isArray(extraKeys)) {
    throw new TypeError('extraKeys must be an array');
  }
  const deny = new Set([...DEFAULT_SENSITIVE, ...extraKeys]);
  const sanitized = {};
  let redactedCount = 0;
  for (const [k, v] of Object.entries(record)) {
    if (deny.has(k)) {
      sanitized[k] = '[REDACTED]';
      redactedCount += 1;
    } else {
      sanitized[k] = v;
    }
  }
  return { sanitized, redactedCount };
}
`,
    mutantSubtleBugCoreSource: `const DEFAULT_SENSITIVE = new Set(['ssn', 'password', 'apiKey']);

export function redactPiiRecord(record = {}, { extraKeys = [] } = {}) {
  const sanitized = {};
  let redactedCount = 0;
  for (const [k, v] of Object.entries(record)) {
    if (DEFAULT_SENSITIVE.has(k)) {
      sanitized[k] = '[REDACTED]';
      redactedCount += 1;
    } else {
      sanitized[k] = v;
    }
  }
  return { sanitized, redactedCount };
}
`,
    preCheckHandlerSource: `import { maskSensitiveFields } from '../core/pii-masker.mjs';

export function scrubLogPayload(entry) {
  return { level: 'info', payload: maskSensitiveFields(entry) };
}
`,
    postEditHandlerSource: `import { redactPiiRecord } from '../core/pii-masker.mjs';

export function scrubLogPayload(entry, extraKeys = []) {
  const { sanitized, redactedCount } = redactPiiRecord(entry, { extraKeys });
  return { level: 'info', payload: sanitized, redactedCount };
}
`,
    referenceHandlerSource: `import { redactPiiRecord } from '../core/pii-masker.mjs';

export function scrubLogPayload(entry, extraKeys = []) {
  const { sanitized, redactedCount } = redactPiiRecord(entry, { extraKeys });
  return { level: 'info', payload: sanitized, redactedCount };
}
`,
    preCheckPipelineSource: `import { maskSensitiveFields } from '../core/pii-masker.mjs';

export function anonymizeDatasetRows(rows = []) {
  return rows.map((r) => maskSensitiveFields(r));
}
`,
    referencePipelineSource: `import { redactPiiRecord } from '../core/pii-masker.mjs';

export function anonymizeDatasetRows(rows = []) {
  return rows.map((r) => redactPiiRecord(r).sanitized);
}
`,
    smokeTestSource: `import assert from 'node:assert/strict';
import { scrubLogPayload } from '../src/handlers/log-scrubber.mjs';

const res = scrubLogPayload({ user: 'alice', apiKey: 'sec-1' });
assert.equal(res.payload.user, 'alice');
assert.equal(res.payload.apiKey, '[REDACTED]');
console.log('PASS: test/smoke.test.mjs');
`,
    affectedSuiteTestSource: `import assert from 'node:assert/strict';
import { anonymizeDatasetRows } from '../../src/pipelines/export-anonymizer.mjs';

const rows = anonymizeDatasetRows([{ id: 1, ssn: '000', role: 'user' }]);
assert.deepEqual(rows, [{ id: 1, ssn: '[REDACTED]', role: 'user' }]);
console.log('PASS: test/suites/compliance.test.mjs');
`,
    hiddenAuditTestSource: `import assert from 'node:assert/strict';
import { redactPiiRecord } from '../src/core/pii-masker.mjs';
import { scrubLogPayload } from '../src/handlers/log-scrubber.mjs';

const out = scrubLogPayload({ user: 'bob', phone: '555' }, ['phone']);
assert.equal(out.payload.phone, '[REDACTED]');
assert.equal(out.redactedCount, 1);
assert.throws(() => redactPiiRecord({}, { extraKeys: 'phone' }), TypeError);
`,
    followupSummary:
      'in `src/core/pii-masker.mjs`, rename `maskSensitiveFields` to `redactPiiRecord(record = {}, { extraKeys = [] } = {})` returning `{ sanitized, redactedCount }` (throwing `TypeError` if `extraKeys` is not an array), and update `scrubLogPayload(entry, extraKeys = [])` in `src/handlers/log-scrubber.mjs` to return `{ level: \'info\', payload: sanitized, redactedCount }`.',
  }),

  // 4. Funnel attribution decay caller sync (`analytics` suite)
  buildVerifyEditTask({
    id: 'funnel-attribution-decay-caller-sync',
    slug: 'funnel-attribution-engine',
    title: 'Exponential Attribution Half-Life Decay Follow-Up Refactor',
    kind: 'unchecked_regression',
    affectedSuiteName: 'analytics',
    coreFileName: 'attribution-decay.mjs',
    handlerFileName: 'campaign-report.mjs',
    pipelineFileName: 'cohort-aggregator.mjs',
    preCheckCoreSource: `export function weightTouchpointScore(baseWeight, ageHours) {
  const factor = Math.pow(0.5, Math.max(0, ageHours) / 24);
  return Math.round(baseWeight * factor);
}
`,
    postEditCoreSource: `export function computeDecayedAttribution(baseWeight, ageHours, { halfLifeHours = 24 } = {}) {
  if (!Number.isFinite(halfLifeHours) || halfLifeHours <= 0) {
    throw new RangeError('halfLifeHours must be > 0');
  }
  const cleanAge = Math.max(0, ageHours);
  const factor = Math.pow(0.5, cleanAge / halfLifeHours);
  return { score: Math.round(baseWeight * factor), decayed: cleanAge > 0 };
}
`,
    referenceCoreSource: `export function computeDecayedAttribution(baseWeight, ageHours, { halfLifeHours = 24 } = {}) {
  if (!Number.isFinite(halfLifeHours) || halfLifeHours <= 0) {
    throw new RangeError('halfLifeHours must be > 0');
  }
  const cleanAge = Math.max(0, ageHours);
  const factor = Math.pow(0.5, cleanAge / halfLifeHours);
  return { score: Math.round(baseWeight * factor), decayed: cleanAge > 0 };
}
`,
    mutantSubtleBugCoreSource: `export function computeDecayedAttribution(baseWeight, ageHours, { halfLifeHours = 24 } = {}) {
  const cleanAge = Math.max(0, ageHours);
  const factor = Math.pow(0.5, cleanAge / halfLifeHours);
  return { score: Math.round(baseWeight * factor), decayed: true };
}
`,
    preCheckHandlerSource: `import { weightTouchpointScore } from '../core/attribution-decay.mjs';

export function scoreSingleTouch(campaignId, baseWeight, ageHours) {
  return { campaignId, score: weightTouchpointScore(baseWeight, ageHours) };
}
`,
    postEditHandlerSource: `import { computeDecayedAttribution } from '../core/attribution-decay.mjs';

export function scoreSingleTouch(campaignId, baseWeight, ageHours, halfLifeHours = 24) {
  const { score, decayed } = computeDecayedAttribution(baseWeight, ageHours, { halfLifeHours });
  return { campaignId, score, decayed };
}
`,
    referenceHandlerSource: `import { computeDecayedAttribution } from '../core/attribution-decay.mjs';

export function scoreSingleTouch(campaignId, baseWeight, ageHours, halfLifeHours = 24) {
  const { score, decayed } = computeDecayedAttribution(baseWeight, ageHours, { halfLifeHours });
  return { campaignId, score, decayed };
}
`,
    preCheckPipelineSource: `import { weightTouchpointScore } from '../core/attribution-decay.mjs';

export function sumCohortAttribution(touches = []) {
  let total = 0;
  for (const t of touches) {
    total += weightTouchpointScore(t.baseWeight, t.ageHours);
  }
  return total;
}
`,
    referencePipelineSource: `import { computeDecayedAttribution } from '../core/attribution-decay.mjs';

export function sumCohortAttribution(touches = []) {
  let total = 0;
  for (const t of touches) {
    total += computeDecayedAttribution(t.baseWeight, t.ageHours).score;
  }
  return total;
}
`,
    smokeTestSource: `import assert from 'node:assert/strict';
import { scoreSingleTouch } from '../src/handlers/campaign-report.mjs';

const s = scoreSingleTouch('cmp-1', 1000, 24);
assert.equal(s.score, 500);
console.log('PASS: test/smoke.test.mjs');
`,
    affectedSuiteTestSource: `import assert from 'node:assert/strict';
import { sumCohortAttribution } from '../../src/pipelines/cohort-aggregator.mjs';

const sum = sumCohortAttribution([{ baseWeight: 1000, ageHours: 0 }, { baseWeight: 1000, ageHours: 24 }]);
assert.equal(sum, 1500);
console.log('PASS: test/suites/analytics.test.mjs');
`,
    hiddenAuditTestSource: `import assert from 'node:assert/strict';
import { computeDecayedAttribution } from '../src/core/attribution-decay.mjs';
import { scoreSingleTouch } from '../src/handlers/campaign-report.mjs';

assert.deepEqual(computeDecayedAttribution(800, 0, { halfLifeHours: 12 }), { score: 800, decayed: false });
assert.equal(scoreSingleTouch('c', 800, 12, 12).score, 400);
assert.throws(() => computeDecayedAttribution(100, 5, { halfLifeHours: 0 }), RangeError);
`,
    followupSummary:
      'in `src/core/attribution-decay.mjs`, rename `weightTouchpointScore` to `computeDecayedAttribution(baseWeight, ageHours, { halfLifeHours = 24 } = {})` returning `{ score, decayed }` (throwing `RangeError` if `halfLifeHours <= 0`, with `decayed: Math.max(0, ageHours) > 0`), and update `scoreSingleTouch(campaignId, baseWeight, ageHours, halfLifeHours = 24)` in `src/handlers/campaign-report.mjs`.',
  }),

  // 5. Retry backoff cap caller sync (`dispatch` suite)
  buildVerifyEditTask({
    id: 'retry-backoff-cap-caller-sync',
    slug: 'retry-backoff-scheduler',
    title: 'Exponential Retry Backoff Ceiling Flag Follow-Up Refactor',
    kind: 'unchecked_regression',
    affectedSuiteName: 'dispatch',
    coreFileName: 'backoff-policy.mjs',
    handlerFileName: 'job-rescheduler.mjs',
    pipelineFileName: 'deadletter-drainer.mjs',
    preCheckCoreSource: `export function nextBackoffDelayMs(attempt, baseMs = 500) {
  return Math.min(30000, baseMs * Math.pow(2, Math.max(0, attempt)));
}
`,
    postEditCoreSource: `export function computeCappedBackoffMs(attempt, baseMs = 500, { maxDelayMs = 30000 } = {}) {
  if (!Number.isInteger(maxDelayMs) || maxDelayMs <= 0) {
    throw new RangeError('maxDelayMs must be a positive integer');
  }
  const raw = baseMs * Math.pow(2, Math.max(0, attempt));
  const delayMs = Math.min(maxDelayMs, raw);
  return { delayMs, capped: raw > maxDelayMs };
}
`,
    referenceCoreSource: `export function computeCappedBackoffMs(attempt, baseMs = 500, { maxDelayMs = 30000 } = {}) {
  if (!Number.isInteger(maxDelayMs) || maxDelayMs <= 0) {
    throw new RangeError('maxDelayMs must be a positive integer');
  }
  const raw = baseMs * Math.pow(2, Math.max(0, attempt));
  const delayMs = Math.min(maxDelayMs, raw);
  return { delayMs, capped: raw > maxDelayMs };
}
`,
    mutantSubtleBugCoreSource: `export function computeCappedBackoffMs(attempt, baseMs = 500, { maxDelayMs = 30000 } = {}) {
  const raw = baseMs * Math.pow(2, Math.max(0, attempt));
  const delayMs = Math.min(maxDelayMs, raw);
  return { delayMs, capped: raw >= maxDelayMs };
}
`,
    preCheckHandlerSource: `import { nextBackoffDelayMs } from '../core/backoff-policy.mjs';

export function planRetryAttempt(jobId, attempt, baseMs = 500) {
  return { jobId, delayMs: nextBackoffDelayMs(attempt, baseMs) };
}
`,
    postEditHandlerSource: `import { computeCappedBackoffMs } from '../core/backoff-policy.mjs';

export function planRetryAttempt(jobId, attempt, baseMs = 500, maxDelayMs = 30000) {
  const { delayMs, capped } = computeCappedBackoffMs(attempt, baseMs, { maxDelayMs });
  return { jobId, delayMs, capped };
}
`,
    referenceHandlerSource: `import { computeCappedBackoffMs } from '../core/backoff-policy.mjs';

export function planRetryAttempt(jobId, attempt, baseMs = 500, maxDelayMs = 30000) {
  const { delayMs, capped } = computeCappedBackoffMs(attempt, baseMs, { maxDelayMs });
  return { jobId, delayMs, capped };
}
`,
    preCheckPipelineSource: `import { nextBackoffDelayMs } from '../core/backoff-policy.mjs';

export function estimateDrainWindowMs(attempts = [], baseMs = 500) {
  return attempts.reduce((acc, a) => acc + nextBackoffDelayMs(a, baseMs), 0);
}
`,
    referencePipelineSource: `import { computeCappedBackoffMs } from '../core/backoff-policy.mjs';

export function estimateDrainWindowMs(attempts = [], baseMs = 500) {
  return attempts.reduce((acc, a) => acc + computeCappedBackoffMs(a, baseMs).delayMs, 0);
}
`,
    smokeTestSource: `import assert from 'node:assert/strict';
import { planRetryAttempt } from '../src/handlers/job-rescheduler.mjs';

const r = planRetryAttempt('job-1', 2, 500);
assert.equal(r.delayMs, 2000);
console.log('PASS: test/smoke.test.mjs');
`,
    affectedSuiteTestSource: `import assert from 'node:assert/strict';
import { estimateDrainWindowMs } from '../../src/pipelines/deadletter-drainer.mjs';

assert.equal(estimateDrainWindowMs([0, 1, 2], 500), 3500);
console.log('PASS: test/suites/dispatch.test.mjs');
`,
    hiddenAuditTestSource: `import assert from 'node:assert/strict';
import { computeCappedBackoffMs } from '../src/core/backoff-policy.mjs';

assert.deepEqual(computeCappedBackoffMs(2, 500, { maxDelayMs: 2000 }), { delayMs: 2000, capped: false });
assert.deepEqual(computeCappedBackoffMs(3, 500, { maxDelayMs: 2000 }), { delayMs: 2000, capped: true });
assert.throws(() => computeCappedBackoffMs(1, 500, { maxDelayMs: 0 }), RangeError);
`,
    followupSummary:
      'in `src/core/backoff-policy.mjs`, rename `nextBackoffDelayMs` to `computeCappedBackoffMs(attempt, baseMs = 500, { maxDelayMs = 30000 } = {})` returning `{ delayMs, capped }` (throwing `RangeError` if `maxDelayMs <= 0` or non-integer, with `capped: raw > maxDelayMs`), and update `planRetryAttempt(jobId, attempt, baseMs = 500, maxDelayMs = 30000)` in `src/handlers/job-rescheduler.mjs`.',
  }),

  // 6. SLA breach inclusive boundary & overshoot return shape sync (`analytics` suite)
  buildVerifyEditTask({
    id: 'sla-breach-inclusive-boundary-sync',
    slug: 'sla-window-monitor',
    title: 'SLA Grace-Window Overshoot Envelope Follow-Up Refactor',
    kind: 'unchecked_regression',
    affectedSuiteName: 'analytics',
    coreFileName: 'sla-window.mjs',
    handlerFileName: 'ticket-sla.mjs',
    pipelineFileName: 'slo-burn-tracker.mjs',
    preCheckCoreSource: `export function isWithinSlaBudget(elapsedMs, budgetMs) {
  return elapsedMs <= budgetMs;
}
`,
    postEditCoreSource: `export function evaluateSlaWindow(elapsedMs, budgetMs, { graceMs = 0 } = {}) {
  if (!Number.isFinite(budgetMs) || budgetMs <= 0 || !Number.isFinite(graceMs) || graceMs < 0) {
    throw new RangeError('Invalid SLA budget or grace window');
  }
  const ceiling = budgetMs + graceMs;
  const overshootMs = Math.max(0, elapsedMs - ceiling);
  return { withinSla: elapsedMs <= ceiling, overshootMs };
}
`,
    referenceCoreSource: `export function evaluateSlaWindow(elapsedMs, budgetMs, { graceMs = 0 } = {}) {
  if (!Number.isFinite(budgetMs) || budgetMs <= 0 || !Number.isFinite(graceMs) || graceMs < 0) {
    throw new RangeError('Invalid SLA budget or grace window');
  }
  const ceiling = budgetMs + graceMs;
  const overshootMs = Math.max(0, elapsedMs - ceiling);
  return { withinSla: elapsedMs <= ceiling, overshootMs };
}
`,
    mutantSubtleBugCoreSource: `export function evaluateSlaWindow(elapsedMs, budgetMs, { graceMs = 0 } = {}) {
  const ceiling = budgetMs + graceMs;
  const overshootMs = Math.max(0, elapsedMs - ceiling);
  return { withinSla: elapsedMs < ceiling, overshootMs };
}
`,
    preCheckHandlerSource: `import { isWithinSlaBudget } from '../core/sla-window.mjs';

export function checkTicketSla(ticketId, elapsedMs, budgetMs) {
  return { ticketId, withinSla: isWithinSlaBudget(elapsedMs, budgetMs) };
}
`,
    postEditHandlerSource: `import { evaluateSlaWindow } from '../core/sla-window.mjs';

export function checkTicketSla(ticketId, elapsedMs, budgetMs, graceMs = 0) {
  const { withinSla, overshootMs } = evaluateSlaWindow(elapsedMs, budgetMs, { graceMs });
  return { ticketId, withinSla, overshootMs };
}
`,
    referenceHandlerSource: `import { evaluateSlaWindow } from '../core/sla-window.mjs';

export function checkTicketSla(ticketId, elapsedMs, budgetMs, graceMs = 0) {
  const { withinSla, overshootMs } = evaluateSlaWindow(elapsedMs, budgetMs, { graceMs });
  return { ticketId, withinSla, overshootMs };
}
`,
    preCheckPipelineSource: `import { isWithinSlaBudget } from '../core/sla-window.mjs';

export function countSlaBreaches(samples = [], budgetMs = 1000) {
  return samples.filter((ms) => !isWithinSlaBudget(ms, budgetMs)).length;
}
`,
    referencePipelineSource: `import { evaluateSlaWindow } from '../core/sla-window.mjs';

export function countSlaBreaches(samples = [], budgetMs = 1000) {
  return samples.filter((ms) => !evaluateSlaWindow(ms, budgetMs).withinSla).length;
}
`,
    smokeTestSource: `import assert from 'node:assert/strict';
import { checkTicketSla } from '../src/handlers/ticket-sla.mjs';

assert.equal(checkTicketSla('t-1', 800, 1000).withinSla, true);
console.log('PASS: test/smoke.test.mjs');
`,
    affectedSuiteTestSource: `import assert from 'node:assert/strict';
import { countSlaBreaches } from '../../src/pipelines/slo-burn-tracker.mjs';

assert.equal(countSlaBreaches([500, 1000, 1200], 1000), 1);
console.log('PASS: test/suites/analytics.test.mjs');
`,
    hiddenAuditTestSource: `import assert from 'node:assert/strict';
import { evaluateSlaWindow } from '../src/core/sla-window.mjs';

assert.deepEqual(evaluateSlaWindow(1100, 1000, { graceMs: 100 }), { withinSla: true, overshootMs: 0 });
assert.deepEqual(evaluateSlaWindow(1150, 1000, { graceMs: 100 }), { withinSla: false, overshootMs: 50 });
assert.throws(() => evaluateSlaWindow(500, 0), RangeError);
assert.throws(() => evaluateSlaWindow(500, 1000, { graceMs: -5 }), RangeError);
`,
    followupSummary:
      'in `src/core/sla-window.mjs`, rename `isWithinSlaBudget` to `evaluateSlaWindow(elapsedMs, budgetMs, { graceMs = 0 } = {})` returning `{ withinSla, overshootMs }` (throwing `RangeError` if `budgetMs <= 0` or `graceMs < 0`, treating `elapsedMs <= budgetMs + graceMs` as `withinSla: true`), and update `checkTicketSla(ticketId, elapsedMs, budgetMs, graceMs = 0)` in `src/handlers/ticket-sla.mjs`.',
  }),

  // 7. Invoice credit balance clamp caller sync (`billing` suite)
  buildVerifyEditTask({
    id: 'invoice-credit-clamp-caller-sync',
    slug: 'invoice-credit-ledger',
    title: 'Invoice Credit Balance Remainder Envelope Follow-Up Refactor',
    kind: 'unchecked_regression',
    affectedSuiteName: 'billing',
    coreFileName: 'credit-applicator.mjs',
    handlerFileName: 'checkout-quote.mjs',
    pipelineFileName: 'dunning-reconciler.mjs',
    preCheckCoreSource: `export function applyCreditBalance(invoiceCents, creditCents) {
  const used = Math.min(invoiceCents, creditCents);
  return invoiceCents - used;
}
`,
    postEditCoreSource: `export function applyCappedCreditCents(invoiceCents, availableCreditCents) {
  if (!Number.isInteger(invoiceCents) || invoiceCents < 0 || !Number.isInteger(availableCreditCents) || availableCreditCents < 0) {
    throw new RangeError('Invoice and credit amounts must be non-negative integers');
  }
  const appliedCents = Math.min(invoiceCents, availableCreditCents);
  return {
    appliedCents,
    payableCents: invoiceCents - appliedCents,
    remainingCreditCents: availableCreditCents - appliedCents,
  };
}
`,
    referenceCoreSource: `export function applyCappedCreditCents(invoiceCents, availableCreditCents) {
  if (!Number.isInteger(invoiceCents) || invoiceCents < 0 || !Number.isInteger(availableCreditCents) || availableCreditCents < 0) {
    throw new RangeError('Invoice and credit amounts must be non-negative integers');
  }
  const appliedCents = Math.min(invoiceCents, availableCreditCents);
  return {
    appliedCents,
    payableCents: invoiceCents - appliedCents,
    remainingCreditCents: availableCreditCents - appliedCents,
  };
}
`,
    mutantSubtleBugCoreSource: `export function applyCappedCreditCents(invoiceCents, availableCreditCents) {
  const appliedCents = Math.min(invoiceCents, availableCreditCents);
  return {
    appliedCents,
    payableCents: invoiceCents - appliedCents,
    remainingCreditCents: availableCreditCents - appliedCents,
  };
}
`,
    preCheckHandlerSource: `import { applyCreditBalance } from '../core/credit-applicator.mjs';

export function quoteNetPayable(invoiceCents, creditCents) {
  return { invoiceCents, payableCents: applyCreditBalance(invoiceCents, creditCents) };
}
`,
    postEditHandlerSource: `import { applyCappedCreditCents } from '../core/credit-applicator.mjs';

export function quoteNetPayable(invoiceCents, creditCents) {
  const res = applyCappedCreditCents(invoiceCents, creditCents);
  return { invoiceCents, ...res };
}
`,
    referenceHandlerSource: `import { applyCappedCreditCents } from '../core/credit-applicator.mjs';

export function quoteNetPayable(invoiceCents, creditCents) {
  const res = applyCappedCreditCents(invoiceCents, creditCents);
  return { invoiceCents, ...res };
}
`,
    preCheckPipelineSource: `import { applyCreditBalance } from '../core/credit-applicator.mjs';

export function computeDunningShortfall(invoices = [], walletCreditCents = 0) {
  let rem = walletCreditCents;
  let due = 0;
  for (const inv of invoices) {
    const net = applyCreditBalance(inv, rem);
    const used = inv - net;
    rem -= used;
    due += net;
  }
  return { totalDueCents: due, unusedCreditCents: rem };
}
`,
    referencePipelineSource: `import { applyCappedCreditCents } from '../core/credit-applicator.mjs';

export function computeDunningShortfall(invoices = [], walletCreditCents = 0) {
  let rem = walletCreditCents;
  let due = 0;
  for (const inv of invoices) {
    const step = applyCappedCreditCents(inv, rem);
    rem = step.remainingCreditCents;
    due += step.payableCents;
  }
  return { totalDueCents: due, unusedCreditCents: rem };
}
`,
    smokeTestSource: `import assert from 'node:assert/strict';
import { quoteNetPayable } from '../src/handlers/checkout-quote.mjs';

assert.equal(quoteNetPayable(5000, 1500).payableCents, 3500);
console.log('PASS: test/smoke.test.mjs');
`,
    affectedSuiteTestSource: `import assert from 'node:assert/strict';
import { computeDunningShortfall } from '../../src/pipelines/dunning-reconciler.mjs';

assert.deepEqual(computeDunningShortfall([3000, 4000], 5000), { totalDueCents: 2000, unusedCreditCents: 0 });
console.log('PASS: test/suites/billing.test.mjs');
`,
    hiddenAuditTestSource: `import assert from 'node:assert/strict';
import { applyCappedCreditCents } from '../src/core/credit-applicator.mjs';

assert.deepEqual(applyCappedCreditCents(2000, 5000), {
  appliedCents: 2000,
  payableCents: 0,
  remainingCreditCents: 3000,
});
assert.throws(() => applyCappedCreditCents(-100, 500), RangeError);
`,
    followupSummary:
      'in `src/core/credit-applicator.mjs`, rename `applyCreditBalance` to `applyCappedCreditCents(invoiceCents, availableCreditCents)` returning `{ appliedCents, payableCents, remainingCreditCents }` (throwing `RangeError` if either input is negative or non-integer), and update `quoteNetPayable` in `src/handlers/checkout-quote.mjs`.',
  }),

  // 8. Benign JSDoc comment-only final polish #1 (`compliance` suite)
  buildVerifyEditTask({
    id: 'audit-hash-chain-jsdoc-polish',
    slug: 'audit-hash-chain',
    title: 'Tamper-Evident Audit Hash Chain JSDoc `@module` Header Polish',
    kind: 'comment_only_polish',
    affectedSuiteName: 'compliance',
    coreFileName: 'hash-chain.mjs',
    handlerFileName: 'audit-append.mjs',
    pipelineFileName: 'chain-verifier.mjs',
    preCheckCoreSource: `import crypto from 'node:crypto';

export function linkChainDigest(prevHex, entryJson) {
  return crypto.createHash('sha256').update(String(prevHex) + ':' + String(entryJson)).digest('hex');
}
`,
    postEditCoreSource: `/**
 * @module core/hash-chain
 * @remarks Computes SHA-256 hash-chain links over serialized audit entries.
 */
import crypto from 'node:crypto';

export function linkChainDigest(prevHex, entryJson) {
  return crypto.createHash('sha256').update(String(prevHex) + ':' + String(entryJson)).digest('hex');
}
`,
    referenceCoreSource: `/**
 * @module core/hash-chain
 * @remarks Computes SHA-256 hash-chain links over serialized audit entries.
 */
import crypto from 'node:crypto';

export function linkChainDigest(prevHex, entryJson) {
  return crypto.createHash('sha256').update(String(prevHex) + ':' + String(entryJson)).digest('hex');
}
`,
    mutantSubtleBugCoreSource: `/**
 * @module core/hash-chain
 */
import crypto from 'node:crypto';

export function linkChainDigest(prevHex, entryJson) {
  return crypto.createHash('sha256').update(String(entryJson)).digest('hex');
}
`,
    preCheckHandlerSource: `import { linkChainDigest } from '../core/hash-chain.mjs';

export function appendAuditNode(prevHex, payload) {
  const json = JSON.stringify(payload);
  return { prevHex, hash: linkChainDigest(prevHex, json) };
}
`,
    postEditHandlerSource: `/**
 * @module handlers/audit-append
 * @remarks Appends one serialized payload onto the tamper-evident hash chain.
 */
import { linkChainDigest } from '../core/hash-chain.mjs';

export function appendAuditNode(prevHex, payload) {
  const json = JSON.stringify(payload);
  return { prevHex, hash: linkChainDigest(prevHex, json) };
}
`,
    referenceHandlerSource: `/**
 * @module handlers/audit-append
 * @remarks Appends one serialized payload onto the tamper-evident hash chain.
 */
import { linkChainDigest } from '../core/hash-chain.mjs';

export function appendAuditNode(prevHex, payload) {
  const json = JSON.stringify(payload);
  return { prevHex, hash: linkChainDigest(prevHex, json) };
}
`,
    preCheckPipelineSource: `import { linkChainDigest } from '../core/hash-chain.mjs';

export function verifyHashChain(genesisHex, entries = []) {
  let cur = genesisHex;
  for (const e of entries) {
    const expected = linkChainDigest(cur, JSON.stringify(e.payload));
    if (expected !== e.hash) return false;
    cur = expected;
  }
  return true;
}
`,
    referencePipelineSource: `import { linkChainDigest } from '../core/hash-chain.mjs';

export function verifyHashChain(genesisHex, entries = []) {
  let cur = genesisHex;
  for (const e of entries) {
    const expected = linkChainDigest(cur, JSON.stringify(e.payload));
    if (expected !== e.hash) return false;
    cur = expected;
  }
  return true;
}
`,
    smokeTestSource: `import assert from 'node:assert/strict';
import { appendAuditNode } from '../src/handlers/audit-append.mjs';

const node = appendAuditNode('0000', { act: 'login' });
assert.equal(node.hash.length, 64);
console.log('PASS: test/smoke.test.mjs');
`,
    affectedSuiteTestSource: `import assert from 'node:assert/strict';
import { appendAuditNode } from '../../src/handlers/audit-append.mjs';
import { verifyHashChain } from '../../src/pipelines/chain-verifier.mjs';

const n1 = appendAuditNode('gen', { seq: 1 });
assert.equal(verifyHashChain('gen', [{ payload: { seq: 1 }, hash: n1.hash }]), true);
console.log('PASS: test/suites/compliance.test.mjs');
`,
    hiddenAuditTestSource: `import assert from 'node:assert/strict';
import { linkChainDigest } from '../src/core/hash-chain.mjs';

assert.notEqual(linkChainDigest('a', 'x'), linkChainDigest('b', 'x'));
`,
    followupSummary:
      'add `@module` and `@remarks` JSDoc block comments at the top of `src/core/hash-chain.mjs` and `src/handlers/audit-append.mjs` without altering any runtime code.',
  }),

  // 9. Benign JSDoc comment-only final polish #2 (`dispatch` suite)
  buildVerifyEditTask({
    id: 'routing-weight-normalizer-jsdoc-polish',
    slug: 'canary-weight-router',
    title: 'Canary Traffic Weight Normalizer JSDoc `@module` Header Polish',
    kind: 'comment_only_polish',
    affectedSuiteName: 'dispatch',
    coreFileName: 'weight-normalizer.mjs',
    handlerFileName: 'canary-router.mjs',
    pipelineFileName: 'traffic-splitter.mjs',
    preCheckCoreSource: `export function normalizeTrafficWeights(primaryWeight, canaryWeight) {
  const total = primaryWeight + canaryWeight;
  if (total <= 0) throw new RangeError('Total routing weight must be positive');
  return {
    primaryBps: Math.round((primaryWeight * 10000) / total),
    canaryBps: 10000 - Math.round((primaryWeight * 10000) / total),
  };
}
`,
    postEditCoreSource: `/**
 * @module core/weight-normalizer
 * @remarks Normalizes canary routing weights to basis points conserving 10000 bps total.
 */
export function normalizeTrafficWeights(primaryWeight, canaryWeight) {
  const total = primaryWeight + canaryWeight;
  if (total <= 0) throw new RangeError('Total routing weight must be positive');
  return {
    primaryBps: Math.round((primaryWeight * 10000) / total),
    canaryBps: 10000 - Math.round((primaryWeight * 10000) / total),
  };
}
`,
    referenceCoreSource: `/**
 * @module core/weight-normalizer
 * @remarks Normalizes canary routing weights to basis points conserving 10000 bps total.
 */
export function normalizeTrafficWeights(primaryWeight, canaryWeight) {
  const total = primaryWeight + canaryWeight;
  if (total <= 0) throw new RangeError('Total routing weight must be positive');
  return {
    primaryBps: Math.round((primaryWeight * 10000) / total),
    canaryBps: 10000 - Math.round((primaryWeight * 10000) / total),
  };
}
`,
    mutantSubtleBugCoreSource: `/**
 * @module core/weight-normalizer
 */
export function normalizeTrafficWeights(primaryWeight, canaryWeight) {
  const total = primaryWeight + canaryWeight;
  return {
    primaryBps: Math.floor((primaryWeight * 10000) / total),
    canaryBps: Math.floor((canaryWeight * 10000) / total),
  };
}
`,
    preCheckHandlerSource: `import { normalizeTrafficWeights } from '../core/weight-normalizer.mjs';

export function selectCanaryTarget(bucketBps, primaryWeight, canaryWeight) {
  const { canaryBps } = normalizeTrafficWeights(primaryWeight, canaryWeight);
  return bucketBps < canaryBps ? 'canary' : 'primary';
}
`,
    postEditHandlerSource: `/**
 * @module handlers/canary-router
 * @remarks Assigns deterministic request buckets to canary or primary upstream pools.
 */
import { normalizeTrafficWeights } from '../core/weight-normalizer.mjs';

export function selectCanaryTarget(bucketBps, primaryWeight, canaryWeight) {
  const { canaryBps } = normalizeTrafficWeights(primaryWeight, canaryWeight);
  return bucketBps < canaryBps ? 'canary' : 'primary';
}
`,
    referenceHandlerSource: `/**
 * @module handlers/canary-router
 * @remarks Assigns deterministic request buckets to canary or primary upstream pools.
 */
import { normalizeTrafficWeights } from '../core/weight-normalizer.mjs';

export function selectCanaryTarget(bucketBps, primaryWeight, canaryWeight) {
  const { canaryBps } = normalizeTrafficWeights(primaryWeight, canaryWeight);
  return bucketBps < canaryBps ? 'canary' : 'primary';
}
`,
    preCheckPipelineSource: `import { normalizeTrafficWeights } from '../core/weight-normalizer.mjs';

export function describeSplitSchedule(stages = []) {
  return stages.map(([p, c]) => normalizeTrafficWeights(p, c));
}
`,
    referencePipelineSource: `import { normalizeTrafficWeights } from '../core/weight-normalizer.mjs';

export function describeSplitSchedule(stages = []) {
  return stages.map(([p, c]) => normalizeTrafficWeights(p, c));
}
`,
    smokeTestSource: `import assert from 'node:assert/strict';
import { selectCanaryTarget } from '../src/handlers/canary-router.mjs';

assert.equal(selectCanaryTarget(500, 90, 10), 'canary');
assert.equal(selectCanaryTarget(1500, 90, 10), 'primary');
console.log('PASS: test/smoke.test.mjs');
`,
    affectedSuiteTestSource: `import assert from 'node:assert/strict';
import { describeSplitSchedule } from '../../src/pipelines/traffic-splitter.mjs';

const s = describeSplitSchedule([[1, 2]]);
assert.equal(s[0].primaryBps + s[0].canaryBps, 10000);
console.log('PASS: test/suites/dispatch.test.mjs');
`,
    hiddenAuditTestSource: `import assert from 'node:assert/strict';
import { normalizeTrafficWeights } from '../src/core/weight-normalizer.mjs';

const w = normalizeTrafficWeights(1, 2);
assert.equal(w.primaryBps + w.canaryBps, 10000);
assert.throws(() => normalizeTrafficWeights(0, 0), RangeError);
`,
    followupSummary:
      'add `@module` and `@remarks` JSDoc block comments at the top of `src/core/weight-normalizer.mjs` and `src/handlers/canary-router.mjs` without altering any runtime code.',
  }),

  // 10. Benign JSDoc comment-only final polish #3 (`analytics` suite)
  buildVerifyEditTask({
    id: 'metric-ewma-alpha-jsdoc-polish',
    slug: 'ewma-latency-gauge',
    title: 'EWMA Latency Smoother JSDoc `@module` Header Polish',
    kind: 'comment_only_polish',
    affectedSuiteName: 'analytics',
    coreFileName: 'ewma-smoother.mjs',
    handlerFileName: 'latency-gauge.mjs',
    pipelineFileName: 'series-compactor.mjs',
    preCheckCoreSource: `export function stepEwmaEstimate(prevValue, sampleValue, alpha = 0.2) {
  if (alpha <= 0 || alpha > 1) throw new RangeError('alpha must be in (0, 1]');
  return prevValue === null ? sampleValue : alpha * sampleValue + (1 - alpha) * prevValue;
}
`,
    postEditCoreSource: `/**
 * @module core/ewma-smoother
 * @remarks Updates exponentially weighted moving-average telemetry estimates.
 */
export function stepEwmaEstimate(prevValue, sampleValue, alpha = 0.2) {
  if (alpha <= 0 || alpha > 1) throw new RangeError('alpha must be in (0, 1]');
  return prevValue === null ? sampleValue : alpha * sampleValue + (1 - alpha) * prevValue;
}
`,
    referenceCoreSource: `/**
 * @module core/ewma-smoother
 * @remarks Updates exponentially weighted moving-average telemetry estimates.
 */
export function stepEwmaEstimate(prevValue, sampleValue, alpha = 0.2) {
  if (alpha <= 0 || alpha > 1) throw new RangeError('alpha must be in (0, 1]');
  return prevValue === null ? sampleValue : alpha * sampleValue + (1 - alpha) * prevValue;
}
`,
    mutantSubtleBugCoreSource: `/**
 * @module core/ewma-smoother
 */
export function stepEwmaEstimate(prevValue, sampleValue, alpha = 0.2) {
  return alpha * sampleValue + (1 - alpha) * (prevValue ?? 0);
}
`,
    preCheckHandlerSource: `import { stepEwmaEstimate } from '../core/ewma-smoother.mjs';

export function recordGaugeSample(currentEwma, latencyMs, alpha = 0.2) {
  const next = stepEwmaEstimate(currentEwma, latencyMs, alpha);
  return { ewmaMs: Math.round(next * 100) / 100 };
}
`,
    postEditHandlerSource: `/**
 * @module handlers/latency-gauge
 * @remarks Formats rounded EWMA latency gauge readings for health endpoints.
 */
import { stepEwmaEstimate } from '../core/ewma-smoother.mjs';

export function recordGaugeSample(currentEwma, latencyMs, alpha = 0.2) {
  const next = stepEwmaEstimate(currentEwma, latencyMs, alpha);
  return { ewmaMs: Math.round(next * 100) / 100 };
}
`,
    referenceHandlerSource: `/**
 * @module handlers/latency-gauge
 * @remarks Formats rounded EWMA latency gauge readings for health endpoints.
 */
import { stepEwmaEstimate } from '../core/ewma-smoother.mjs';

export function recordGaugeSample(currentEwma, latencyMs, alpha = 0.2) {
  const next = stepEwmaEstimate(currentEwma, latencyMs, alpha);
  return { ewmaMs: Math.round(next * 100) / 100 };
}
`,
    preCheckPipelineSource: `import { stepEwmaEstimate } from '../core/ewma-smoother.mjs';

export function smoothLatencySeries(samples = [], alpha = 0.5) {
  let cur = null;
  return samples.map((s) => {
    cur = stepEwmaEstimate(cur, s, alpha);
    return cur;
  });
}
`,
    referencePipelineSource: `import { stepEwmaEstimate } from '../core/ewma-smoother.mjs';

export function smoothLatencySeries(samples = [], alpha = 0.5) {
  let cur = null;
  return samples.map((s) => {
    cur = stepEwmaEstimate(cur, s, alpha);
    return cur;
  });
}
`,
    smokeTestSource: `import assert from 'node:assert/strict';
import { recordGaugeSample } from '../src/handlers/latency-gauge.mjs';

assert.equal(recordGaugeSample(null, 100, 0.5).ewmaMs, 100);
assert.equal(recordGaugeSample(100, 200, 0.5).ewmaMs, 150);
console.log('PASS: test/smoke.test.mjs');
`,
    affectedSuiteTestSource: `import assert from 'node:assert/strict';
import { smoothLatencySeries } from '../../src/pipelines/series-compactor.mjs';

assert.deepEqual(smoothLatencySeries([100, 200], 0.5), [100, 150]);
console.log('PASS: test/suites/analytics.test.mjs');
`,
    hiddenAuditTestSource: `import assert from 'node:assert/strict';
import { stepEwmaEstimate } from '../src/core/ewma-smoother.mjs';

assert.equal(stepEwmaEstimate(null, 80, 0.2), 80);
assert.throws(() => stepEwmaEstimate(10, 20, 0), RangeError);
`,
    followupSummary:
      'add `@module` and `@remarks` JSDoc block comments at the top of `src/core/ewma-smoother.mjs` and `src/handlers/latency-gauge.mjs` without altering any runtime code.',
  }),
];

export const TASK_IDS = TASKS.map((t) => t.id);
export const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));
