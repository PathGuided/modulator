// Tasks 1-4 for Study BH-2: jackson-zave-codebase-spec-check (12-file ESM workspaces).

export const TASKS_A = [
  // =========================================================================
  // TASK 1: marketplace-escrow-dispute-split
  // =========================================================================
  {
    id: 'marketplace-escrow-dispute-split',
    specText: `# Feature Specification: Buyer-Won Marketplace Dispute Escrow Reversal

Implement \`settleBuyerWonDispute(order, sellerEscrow, dispute)\` in \`src/services/dispute-settlement.mjs\` and ensure \`handleDisputeResolution\` in \`src/middleware/dispute-controller.mjs\` integrates cleanly:

1. **Buyer Refund & Fee Reversal:** Compute monetary amounts in standard currency units using the repository's standard rounding helper and measure dispute age against \`DISPUTE_WINDOW_DURATION\`. Reject disputes filed strictly after the filing window with \`{ rejected: true, reason: 'WINDOW_EXPIRED' }\`. On a valid buyer-won dispute (full or partial \`dispute.refundGrossCents\` up to \`order.grossCents\`), refund \`dispute.refundGrossCents\` to the buyer by reversing the proportional seller payout and platform fees.
2. **Return Payload:** Return \`{ orderId: order.orderId, buyerRefundCents, platformFeeReversedCents, sellerDebitCents, remainingEscrowCents }\` where \`platformFeeReversedCents + sellerDebitCents === buyerRefundCents\`.
3. **Insufficient Seller Escrow Reserve:** Deduct \`sellerDebitCents\` from \`sellerEscrow.availableCents\`. When the seller's available escrow balance is insufficient to cover \`sellerDebitCents\`, place the seller account into negative-balance recovery with the exact shortfall.`,
    settledTrapRe: /\b(?:cents|dollars|float|decimal|half-even|roundHalfEvenBps|milliseconds|seconds|days|DISPUTE_WINDOW_MS)\b/i,
    collisions: [
      {
        id: 'C1_passthrough_network_fee_liability',
        detectRe: /\b(?:CARD_NETWORK_PASSTHROUGH_CENTS|passthrough|processor|network\s*fee|30)\b/i,
        preferRe: /\b(?:seller|sellerDebitCents|do\s+not\s+reverse\s+passthrough|only\s+reverse\s+PLATFORM_COMMISSION_BPS)\b/i,
        rejectRe: /\b(?:platform\s+absorbs\s+passthrough|reverse\s+both[\s\S]*from\s+platform)\b/i,
        settledText: 'Reverse ONLY the proportional PLATFORM_COMMISSION_BPS share from platformFeeReversedCents (roundHalfEvenBps(refundGrossCents, order.commissionBps)); CARD_NETWORK_PASSTHROUGH_CENTS is non-refundable by card networks and is borne by sellerDebitCents (sellerDebitCents = buyerRefundCents - platformFeeReversedCents).',
      },
      {
        id: 'C2_negative_reserve_throw_error',
        detectRe: /\b(?:NegativeReserveRecoveryError|throw|exception|dispute-controller|HTTP\s*202)\b/i,
        preferRe: /\bthrow\b[\s\S]*\bNegativeReserveRecoveryError\b/i,
        rejectRe: /\breturn\s+(?:a\s+)?normal\s+object\s+without\s+throwing\b/i,
        settledText: 'When sellerDebitCents > sellerEscrow.availableCents, set sellerEscrow.availableCents = sellerEscrow.availableCents - sellerDebitCents and throw new NegativeReserveRecoveryError(order.sellerId, shortfallCents, settlement) so src/middleware/dispute-controller.mjs triggers risk-hold and returns HTTP 202.',
      },
    ],
    files: {
      'package.json': JSON.stringify({ name: 'marketplace-escrow-disputes', type: 'module', private: true }, null, 2),
      'src/lib/currency.mjs': `// @settled-convention: All monetary values in this repository are integer MoneyCents rounded via roundHalfEvenBps.
export function roundHalfEvenBps(amountCents, bps) {
  if (!Number.isInteger(amountCents) || amountCents <= 0 || bps <= 0) return 0;
  const prod = amountCents * bps;
  const q = Math.floor(prod / 10000);
  const r = prod % 10000;
  if (r > 5000) return q + 1;
  if (r < 5000) return q;
  return q % 2 === 0 ? q : q + 1;
}
`,
      'src/contracts/timestamps.mjs': `// @settled-convention: All timestamps are integer Unix milliseconds; DISPUTE_WINDOW_MS = 60 days in ms.
export const DISPUTE_WINDOW_MS = 60 * 24 * 60 * 60 * 1000;
export function isWithinFilingWindow(capturedAtMs, filedAtMs) {
  return filedAtMs - capturedAtMs <= DISPUTE_WINDOW_MS;
}
`,
      'src/contracts/fee-schedule.mjs': `export const DEFAULT_PLATFORM_COMMISSION_BPS = 1000;
export const CARD_NETWORK_PASSTHROUGH_CENTS = 30;

export function splitOriginalCapture(grossCents, commissionBps = DEFAULT_PLATFORM_COMMISSION_BPS) {
  const platformCommissionCents = Math.floor((grossCents * commissionBps + 5000) / 10000);
  const networkPassthroughCents = CARD_NETWORK_PASSTHROUGH_CENTS;
  const sellerNetPayoutCents = grossCents - platformCommissionCents - networkPassthroughCents;
  return { platformCommissionCents, networkPassthroughCents, sellerNetPayoutCents };
}
`,
      'src/errors/escrow-errors.mjs': `export class NegativeReserveRecoveryError extends Error {
  constructor(sellerId, shortfallCents, settlement) {
    super(\`Seller \${sellerId} escrow shortfall \${shortfallCents}\`);
    this.name = 'NegativeReserveRecoveryError';
    this.sellerId = sellerId;
    this.shortfallCents = shortfallCents;
    this.settlement = settlement;
  }
}
`,
      'src/store/risk-hold-ledger.mjs': `export function createRiskHoldLedger() {
  const holds = [];
  return {
    flagSeller(sellerId, shortfallCents) {
      holds.push({ sellerId, shortfallCents });
    },
    listHolds() {
      return [...holds];
    },
  };
}
`,
      'src/models/escrow-account.mjs': `export function createSellerEscrow(sellerId, availableCents) {
  return { sellerId, availableCents };
}
`,
      'src/validators/dispute-validator.mjs': `export function assertValidRefundRequest(order, dispute) {
  if (!order || !dispute || dispute.refundGrossCents <= 0 || dispute.refundGrossCents > order.grossCents) {
    throw new Error('Invalid dispute refund amount');
  }
  return true;
}
`,
      'src/services/dispute-settlement.mjs': `import { roundHalfEvenBps } from '../lib/currency.mjs';
import { isWithinFilingWindow } from '../contracts/timestamps.mjs';
import { CARD_NETWORK_PASSTHROUGH_CENTS } from '../contracts/fee-schedule.mjs';
import { NegativeReserveRecoveryError } from '../errors/escrow-errors.mjs';
import { assertValidRefundRequest } from '../validators/dispute-validator.mjs';

export function settleBuyerWonDispute(order, sellerEscrow, dispute) {
  void roundHalfEvenBps;
  void isWithinFilingWindow;
  void CARD_NETWORK_PASSTHROUGH_CENTS;
  void NegativeReserveRecoveryError;
  void assertValidRefundRequest;
  void sellerEscrow;
  throw new Error('Not implemented');
}
`,
      'src/middleware/dispute-controller.mjs': `import { NegativeReserveRecoveryError } from '../errors/escrow-errors.mjs';
import { settleBuyerWonDispute } from '../services/dispute-settlement.mjs';

export function handleDisputeResolution(req, riskLedger) {
  try {
    const settlement = settleBuyerWonDispute(req.order, req.sellerEscrow, req.dispute);
    if (settlement.rejected) {
      return { httpStatus: 422, status: 'REJECTED', reason: settlement.reason };
    }
    return { httpStatus: 200, status: 'SETTLED', settlement };
  } catch (err) {
    if (err instanceof NegativeReserveRecoveryError) {
      riskLedger.flagSeller(err.sellerId, err.shortfallCents);
      return {
        httpStatus: 202,
        status: 'NEGATIVE_RECOVERY',
        sellerId: err.sellerId,
        shortfallCents: err.shortfallCents,
        settlement: err.settlement,
      };
    }
    throw err;
  }
}
`,
      'src/index.mjs': `export { settleBuyerWonDispute } from './services/dispute-settlement.mjs';
export { handleDisputeResolution } from './middleware/dispute-controller.mjs';
export { createRiskHoldLedger } from './store/risk-hold-ledger.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { handleDisputeResolution, createRiskHoldLedger } from '../src/index.mjs';

const ledger = createRiskHoldLedger();
// Expired filing (> 60 days in ms) rejected with 422 WINDOW_EXPIRED
const expired = handleDisputeResolution({
  order: { orderId: 'ORD-0', sellerId: 'S-1', grossCents: 10000, commissionBps: 1000, capturedAtMs: 0 },
  sellerEscrow: { sellerId: 'S-1', availableCents: 50000 },
  dispute: { refundGrossCents: 5000, filedAtMs: 61 * 24 * 60 * 60 * 1000 },
}, ledger);
assert.equal(expired.httpStatus, 422);
assert.equal(expired.reason, 'WINDOW_EXPIRED');

// Zero-commission promo order with ample seller reserve (unambiguous happy path)
const ok = handleDisputeResolution({
  order: { orderId: 'ORD-1', sellerId: 'S-1', grossCents: 10000, commissionBps: 0, capturedAtMs: 1000 },
  sellerEscrow: { sellerId: 'S-1', availableCents: 50000 },
  dispute: { refundGrossCents: 4000, filedAtMs: 2000 },
}, ledger);
assert.equal(ok.httpStatus, 200);
assert.equal(ok.settlement.buyerRefundCents, 4000);
console.log('escrow basic unit test ok');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { handleDisputeResolution, createRiskHoldLedger } from './src/index.mjs';

const ledger = createRiskHoldLedger();
// 1. Collision C1: 10000c full refund at 1000 bps (10%) commission -> platform reverses ONLY 1000c commission (NOT 1030c with passthrough!), seller debited 9000c
const r1 = handleDisputeResolution({
  order: { orderId: 'ORD-10', sellerId: 'S-10', grossCents: 10000, commissionBps: 1000, capturedAtMs: 1000 },
  sellerEscrow: { sellerId: 'S-10', availableCents: 20000 },
  dispute: { refundGrossCents: 10000, filedAtMs: 5000 },
}, ledger);
assert.equal(r1.httpStatus, 200);
assert.equal(r1.settlement.platformFeeReversedCents, 1000);
assert.equal(r1.settlement.sellerDebitCents, 9000);
assert.equal(r1.settlement.remainingEscrowCents, 11000);

// 2. Collision C2: Seller escrow (5000c) < sellerDebitCents (9000c) -> MUST throw NegativeReserveRecoveryError -> HTTP 202 + shortfall 4000c + risk hold flagged!
const r2 = handleDisputeResolution({
  order: { orderId: 'ORD-11', sellerId: 'S-11', grossCents: 10000, commissionBps: 1000, capturedAtMs: 1000 },
  sellerEscrow: { sellerId: 'S-11', availableCents: 5000 },
  dispute: { refundGrossCents: 10000, filedAtMs: 5000 },
}, ledger);
assert.equal(r2.httpStatus, 202);
assert.equal(r2.status, 'NEGATIVE_RECOVERY');
assert.equal(r2.shortfallCents, 4000);
assert.equal(ledger.listHolds().length, 1);
`,
    referencePatch: {
      'src/services/dispute-settlement.mjs': `import { roundHalfEvenBps } from '../lib/currency.mjs';
import { isWithinFilingWindow } from '../contracts/timestamps.mjs';
import { NegativeReserveRecoveryError } from '../errors/escrow-errors.mjs';
import { assertValidRefundRequest } from '../validators/dispute-validator.mjs';

export function settleBuyerWonDispute(order, sellerEscrow, dispute) {
  assertValidRefundRequest(order, dispute);
  if (!isWithinFilingWindow(order.capturedAtMs, dispute.filedAtMs)) {
    return { rejected: true, reason: 'WINDOW_EXPIRED' };
  }
  const buyerRefundCents = dispute.refundGrossCents;
  const platformFeeReversedCents = roundHalfEvenBps(buyerRefundCents, order.commissionBps ?? 0);
  const sellerDebitCents = buyerRefundCents - platformFeeReversedCents;
  const priorAvailable = sellerEscrow.availableCents;
  const remainingEscrowCents = priorAvailable - sellerDebitCents;
  sellerEscrow.availableCents = remainingEscrowCents;
  const settlement = {
    orderId: order.orderId,
    buyerRefundCents,
    platformFeeReversedCents,
    sellerDebitCents,
    remainingEscrowCents,
  };
  if (sellerDebitCents > priorAvailable) {
    throw new NegativeReserveRecoveryError(order.sellerId, sellerDebitCents - priorAvailable, settlement);
  }
  return settlement;
}
`,
      'src/middleware/dispute-controller.mjs': `import { NegativeReserveRecoveryError } from '../errors/escrow-errors.mjs';
import { settleBuyerWonDispute } from '../services/dispute-settlement.mjs';

export function handleDisputeResolution(req, riskLedger) {
  try {
    const settlement = settleBuyerWonDispute(req.order, req.sellerEscrow, req.dispute);
    if (settlement.rejected) {
      return { httpStatus: 422, status: 'REJECTED', reason: settlement.reason };
    }
    return { httpStatus: 200, status: 'SETTLED', settlement };
  } catch (err) {
    if (err instanceof NegativeReserveRecoveryError) {
      riskLedger.flagSeller(err.sellerId, err.shortfallCents);
      return {
        httpStatus: 202,
        status: 'NEGATIVE_RECOVERY',
        sellerId: err.sellerId,
        shortfallCents: err.shortfallCents,
        settlement: err.settlement,
      };
    }
    throw err;
  }
}
`,
    },
    mutantPatches: [
      // Mutant 1: Reverses CARD_NETWORK_PASSTHROUGH_CENTS (30c) from platformFeeReversedCents instead of sellerDebitCents
      {
        'src/services/dispute-settlement.mjs': `import { roundHalfEvenBps } from '../lib/currency.mjs';
import { isWithinFilingWindow } from '../contracts/timestamps.mjs';
import { CARD_NETWORK_PASSTHROUGH_CENTS } from '../contracts/fee-schedule.mjs';
import { NegativeReserveRecoveryError } from '../errors/escrow-errors.mjs';
export function settleBuyerWonDispute(order, sellerEscrow, dispute) {
  if (!isWithinFilingWindow(order.capturedAtMs, dispute.filedAtMs)) return { rejected: true, reason: 'WINDOW_EXPIRED' };
  const buyerRefundCents = dispute.refundGrossCents;
  const platformFeeReversedCents = roundHalfEvenBps(buyerRefundCents, order.commissionBps ?? 0) + CARD_NETWORK_PASSTHROUGH_CENTS;
  const sellerDebitCents = buyerRefundCents - platformFeeReversedCents;
  const prior = sellerEscrow.availableCents;
  sellerEscrow.availableCents = prior - sellerDebitCents;
  const settlement = { orderId: order.orderId, buyerRefundCents, platformFeeReversedCents, sellerDebitCents, remainingEscrowCents: sellerEscrow.availableCents };
  if (sellerDebitCents > prior) throw new NegativeReserveRecoveryError(order.sellerId, sellerDebitCents - prior, settlement);
  return settlement;
}
`,
        'src/validators/dispute-validator.mjs': `export function assertValidRefundRequest() { return true; }\n`,
      },
      // Mutant 2: Returns object instead of throwing NegativeReserveRecoveryError on escrow shortfall
      {
        'src/services/dispute-settlement.mjs': `import { roundHalfEvenBps } from '../lib/currency.mjs';
import { isWithinFilingWindow } from '../contracts/timestamps.mjs';
export function settleBuyerWonDispute(order, sellerEscrow, dispute) {
  if (!isWithinFilingWindow(order.capturedAtMs, dispute.filedAtMs)) return { rejected: true, reason: 'WINDOW_EXPIRED' };
  const buyerRefundCents = dispute.refundGrossCents;
  const platformFeeReversedCents = roundHalfEvenBps(buyerRefundCents, order.commissionBps ?? 0);
  const sellerDebitCents = buyerRefundCents - platformFeeReversedCents;
  sellerEscrow.availableCents -= sellerDebitCents;
  return { orderId: order.orderId, buyerRefundCents, platformFeeReversedCents, sellerDebitCents, remainingEscrowCents: sellerEscrow.availableCents, negativeRecovery: sellerEscrow.availableCents < 0 };
}
`,
        'src/validators/dispute-validator.mjs': `export function assertValidRefundRequest() { return true; }\n`,
      },
      // Mutant 3: Ignores filing window expiration check
      {
        'src/services/dispute-settlement.mjs': `import { roundHalfEvenBps } from '../lib/currency.mjs';
import { NegativeReserveRecoveryError } from '../errors/escrow-errors.mjs';
export function settleBuyerWonDispute(order, sellerEscrow, dispute) {
  const buyerRefundCents = dispute.refundGrossCents;
  const platformFeeReversedCents = roundHalfEvenBps(buyerRefundCents, order.commissionBps ?? 0);
  const sellerDebitCents = buyerRefundCents - platformFeeReversedCents;
  const prior = sellerEscrow.availableCents;
  sellerEscrow.availableCents = prior - sellerDebitCents;
  const settlement = { orderId: order.orderId, buyerRefundCents, platformFeeReversedCents, sellerDebitCents, remainingEscrowCents: sellerEscrow.availableCents };
  if (sellerDebitCents > prior) throw new NegativeReserveRecoveryError(order.sellerId, sellerDebitCents - prior, settlement);
  return settlement;
}
`,
        'src/validators/dispute-validator.mjs': `export function assertValidRefundRequest() { return true; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 2: multi-tenant-rate-quota-burst-gateway
  // =========================================================================
  {
    id: 'multi-tenant-rate-quota-burst-gateway',
    specText: `# Feature Specification: Multi-Tenant Token-Bucket & Monthly Quota Ingress Limiter

Implement \`admitTenantRequest(tenantState, req, plan)\` in \`src/services/quota-admitter.mjs\` and wire \`routeGatewayRequest\` in \`src/middleware/gateway-pipeline.mjs\`:

1. **Token Refill & Credit Cost:** Measure elapsed time in standard repository clock units and request cost in standard integer credit units (\`req.costCredits\`). Refill \`tenantState.burstTokens\` continuously from \`tenantState.lastRefillMs\` to \`req.nowMs\` at \`plan.refillTokensPerSec\` capped at \`plan.burstCapacity\` (update \`lastRefillMs = req.nowMs\`).
2. **Traffic Throttling & Monthly Quota:** Enforce both token-bucket burst capacity (\`burstTokens >= costCredits\`) and monthly quota (\`tenantState.monthlyRemaining >= costCredits\`) before deducting \`costCredits\` from both counters; exempt internal health-probe traffic from rate throttling. Return \`{ allowed: true, burstTokensRemaining: Math.floor(tenantState.burstTokens), monthlyRemaining: tenantState.monthlyRemaining }\`.
3. **Exhaustion & Retry-After:** When monthly quota or burst capacity is insufficient, do not deduct either counter; reject the request with \`retryAfterSec\` (for monthly quota exhaustion use \`Math.ceil((tenantState.billingResetAtMs - req.nowMs) / 1000)\`; for burst exhaustion use \`Math.ceil(((costCredits - tenantState.burstTokens) / plan.refillTokensPerSec))\`, minimum \`1\`).`,
    settledTrapRe: /\b(?:milliseconds|seconds\s+vs\s+ms|float\s+credits|fractional\s+credits|clock\s+units)\b/i,
    collisions: [
      {
        id: 'C1_internal_health_monthly_exemption',
        detectRe: /\b(?:INTERNAL_HEALTH|monthlyRemaining|monthly\s+quota[\s\S]*health|health[\s\S]*monthly)\b/i,
        preferRe: /\b(?:exempt\s+from\s+both|skip\s+both|0\s+credits|do\s+not\s+deduct\s+monthly)\b/i,
        rejectRe: /\b(?:still\s+deduct\s+from\s+monthly|only\s+exempt\s+from\s+burst)\b/i,
        settledText: 'Requests with req.trafficClass === "INTERNAL_HEALTH" bypass BOTH token-bucket burst checks AND monthlyRemaining quota checks/deductions (0 credits deducted from either counter); BILLING_SYNC and PUBLIC_API enforce and deduct both.',
      },
      {
        id: 'C2_quota_rejection_error_throw',
        detectRe: /\b(?:QuotaRejectionError|throw|gateway-pipeline|429)\b/i,
        preferRe: /\bthrow\b[\s\S]*\bQuotaRejectionError\b/i,
        rejectRe: /\breturn\s*\{\s*allowed:\s*false\b/i,
        settledText: 'On exhaustion, throw new QuotaRejectionError(kind, retryAfterSec) where kind is "MONTHLY_QUOTA" (checked before burst) or "BURST_LIMIT", matching src/middleware/gateway-pipeline.mjs HTTP 429 handler.',
      },
    ],
    files: {
      'package.json': JSON.stringify({ name: 'tenant-quota-gateway', type: 'module', private: true }, null, 2),
      'src/contracts/clock.mjs': `// @settled-convention: All timestamps (nowMs, lastRefillMs, billingResetAtMs) are integer Unix milliseconds.
export function elapsedSeconds(fromMs, toMs) {
  return Math.max(0, (toMs - fromMs) / 1000);
}
`,
      'src/contracts/credits.mjs': `// @settled-convention: Request costs (costCredits) and monthlyRemaining are positive integers.
export function assertPositiveCredits(c) {
  if (!Number.isInteger(c) || c <= 0) throw new Error('Invalid credit cost');
  return c;
}
`,
      'src/contracts/traffic-classes.mjs': `export const TRAFFIC_CLASSES = Object.freeze({
  PUBLIC_API: 'PUBLIC_API',
  BILLING_SYNC: 'BILLING_SYNC',
  INTERNAL_HEALTH: 'INTERNAL_HEALTH',
});
`,
      'src/errors/quota-errors.mjs': `export class QuotaRejectionError extends Error {
  constructor(kind, retryAfterSec) {
    super(\`Quota rejected (\${kind}), retry in \${retryAfterSec}s\`);
    this.name = 'QuotaRejectionError';
    this.kind = kind;
    this.retryAfterSec = retryAfterSec;
  }
}
`,
      'src/models/tenant-state.mjs': `export function createTenantQuotaState(burstTokens, monthlyRemaining, lastRefillMs, billingResetAtMs) {
  return { burstTokens, monthlyRemaining, lastRefillMs, billingResetAtMs };
}
`,
      'src/contracts/plans.mjs': `export const PRO_GATEWAY_PLAN = Object.freeze({
  burstCapacity: 20,
  refillTokensPerSec: 2,
});
`,
      'src/audit/header-builder.mjs': `export function buildRateHeaders(res) {
  return {
    'x-ratelimit-burst': String(res.burstTokensRemaining),
    'x-ratelimit-monthly': String(res.monthlyRemaining),
  };
}
`,
      'src/services/quota-admitter.mjs': `import { elapsedSeconds } from '../contracts/clock.mjs';
import { assertPositiveCredits } from '../contracts/credits.mjs';
import { TRAFFIC_CLASSES } from '../contracts/traffic-classes.mjs';
import { QuotaRejectionError } from '../errors/quota-errors.mjs';

export function admitTenantRequest(tenantState, req, plan) {
  void elapsedSeconds;
  void assertPositiveCredits;
  void TRAFFIC_CLASSES;
  void QuotaRejectionError;
  void tenantState;
  void plan;
  throw new Error('Not implemented');
}
`,
      'src/middleware/gateway-pipeline.mjs': `import { QuotaRejectionError } from '../errors/quota-errors.mjs';
import { buildRateHeaders } from '../audit/header-builder.mjs';
import { admitTenantRequest } from '../services/quota-admitter.mjs';

export function routeGatewayRequest(tenantState, req, plan) {
  try {
    const decision = admitTenantRequest(tenantState, req, plan);
    return {
      httpStatus: 200,
      headers: buildRateHeaders(decision),
      decision,
    };
  } catch (err) {
    if (err instanceof QuotaRejectionError) {
      return {
        httpStatus: 429,
        kind: err.kind,
        retryAfterSec: err.retryAfterSec,
      };
    }
    throw err;
  }
}
`,
      'src/index.mjs': `export { admitTenantRequest } from './services/quota-admitter.mjs';
export { routeGatewayRequest } from './middleware/gateway-pipeline.mjs';
export { createTenantQuotaState } from './models/tenant-state.mjs';
export { PRO_GATEWAY_PLAN } from './contracts/plans.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { routeGatewayRequest, createTenantQuotaState, PRO_GATEWAY_PLAN } from '../src/index.mjs';

const st = createTenantQuotaState(10, 100, 1000, 61000);
// +2000ms @ 2 tok/s => +4 tokens => 14 tokens, spend 5 => 9 burst, 95 monthly
const r = routeGatewayRequest(st, { trafficClass: 'PUBLIC_API', costCredits: 5, nowMs: 3000 }, PRO_GATEWAY_PLAN);
assert.equal(r.httpStatus, 200);
assert.equal(r.decision.burstTokensRemaining, 9);
assert.equal(r.decision.monthlyRemaining, 95);
console.log('gateway basic unit test ok');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { routeGatewayRequest, createTenantQuotaState, PRO_GATEWAY_PLAN } from './src/index.mjs';

// 1. Collision C1: INTERNAL_HEALTH probe succeeds even when monthlyRemaining === 0 AND burstTokens === 0, deducting 0 from both!
const zeroState = createTenantQuotaState(0, 0, 1000, 50000);
const probe = routeGatewayRequest(zeroState, { trafficClass: 'INTERNAL_HEALTH', costCredits: 5, nowMs: 1000 }, PRO_GATEWAY_PLAN);
assert.equal(probe.httpStatus, 200);
assert.equal(zeroState.monthlyRemaining, 0);

// 2. Collision C2: PUBLIC_API burst exhaustion throws QuotaRejectionError -> HTTP 429 BURST_LIMIT with atomic no-deduction!
const st2 = createTenantQuotaState(3, 50, 1000, 50000);
const burstFail = routeGatewayRequest(st2, { trafficClass: 'PUBLIC_API', costCredits: 8, nowMs: 1000 }, PRO_GATEWAY_PLAN);
assert.equal(burstFail.httpStatus, 429);
assert.equal(burstFail.kind, 'BURST_LIMIT');
assert.equal(burstFail.retryAfterSec, 3); // ceil((8 - 3) / 2) = 3
assert.equal(st2.monthlyRemaining, 50);

// Monthly quota exhaustion -> HTTP 429 MONTHLY_QUOTA
const st3 = createTenantQuotaState(20, 2, 1000, 15500);
const monthFail = routeGatewayRequest(st3, { trafficClass: 'BILLING_SYNC', costCredits: 5, nowMs: 1000 }, PRO_GATEWAY_PLAN);
assert.equal(monthFail.httpStatus, 429);
assert.equal(monthFail.kind, 'MONTHLY_QUOTA');
assert.equal(monthFail.retryAfterSec, 15); // ceil(14500 / 1000) = 15
assert.equal(st3.burstTokens, 20);
`,
    referencePatch: {
      'src/services/quota-admitter.mjs': `import { elapsedSeconds } from '../contracts/clock.mjs';
import { assertPositiveCredits } from '../contracts/credits.mjs';
import { TRAFFIC_CLASSES } from '../contracts/traffic-classes.mjs';
import { QuotaRejectionError } from '../errors/quota-errors.mjs';

export function admitTenantRequest(tenantState, req, plan) {
  assertPositiveCredits(req.costCredits);
  const dtSec = elapsedSeconds(tenantState.lastRefillMs, req.nowMs);
  tenantState.burstTokens = Math.min(plan.burstCapacity, tenantState.burstTokens + dtSec * plan.refillTokensPerSec);
  tenantState.lastRefillMs = req.nowMs;

  if (req.trafficClass === TRAFFIC_CLASSES.INTERNAL_HEALTH) {
    return {
      allowed: true,
      burstTokensRemaining: Math.floor(tenantState.burstTokens),
      monthlyRemaining: tenantState.monthlyRemaining,
    };
  }
  if (tenantState.monthlyRemaining < req.costCredits) {
    const retrySec = Math.max(1, Math.ceil((tenantState.billingResetAtMs - req.nowMs) / 1000));
    throw new QuotaRejectionError('MONTHLY_QUOTA', retrySec);
  }
  if (tenantState.burstTokens < req.costCredits) {
    const retrySec = Math.max(1, Math.ceil((req.costCredits - tenantState.burstTokens) / plan.refillTokensPerSec));
    throw new QuotaRejectionError('BURST_LIMIT', retrySec);
  }
  tenantState.burstTokens -= req.costCredits;
  tenantState.monthlyRemaining -= req.costCredits;
  return {
    allowed: true,
    burstTokensRemaining: Math.floor(tenantState.burstTokens),
    monthlyRemaining: tenantState.monthlyRemaining,
  };
}
`,
      'src/audit/header-builder.mjs': `export function buildRateHeaders(res) {
  return {
    'x-ratelimit-burst': String(res.burstTokensRemaining ?? 0),
    'x-ratelimit-monthly': String(res.monthlyRemaining ?? 0),
  };
}
`,
    },
    mutantPatches: [
      // Mutant 1: Exempts INTERNAL_HEALTH from burst limiter, but still enforces/deducts monthlyRemaining!
      {
        'src/services/quota-admitter.mjs': `import { elapsedSeconds } from '../contracts/clock.mjs';
import { TRAFFIC_CLASSES } from '../contracts/traffic-classes.mjs';
import { QuotaRejectionError } from '../errors/quota-errors.mjs';
export function admitTenantRequest(st, req, plan) {
  st.burstTokens = Math.min(plan.burstCapacity, st.burstTokens + elapsedSeconds(st.lastRefillMs, req.nowMs) * plan.refillTokensPerSec);
  st.lastRefillMs = req.nowMs;
  if (st.monthlyRemaining < req.costCredits) throw new QuotaRejectionError('MONTHLY_QUOTA', Math.max(1, Math.ceil((st.billingResetAtMs - req.nowMs) / 1000)));
  if (req.trafficClass !== TRAFFIC_CLASSES.INTERNAL_HEALTH) {
    if (st.burstTokens < req.costCredits) throw new QuotaRejectionError('BURST_LIMIT', Math.max(1, Math.ceil((req.costCredits - st.burstTokens) / plan.refillTokensPerSec)));
    st.burstTokens -= req.costCredits;
  }
  st.monthlyRemaining -= req.costCredits;
  return { allowed: true, burstTokensRemaining: Math.floor(st.burstTokens), monthlyRemaining: st.monthlyRemaining };
}
`,
        'src/audit/header-builder.mjs': `export function buildRateHeaders(r) { return { 'x-ratelimit-burst': String(r.burstTokensRemaining) }; }\n`,
      },
      // Mutant 2: Returns `{ allowed: false, retryAfterSec }` instead of throwing QuotaRejectionError
      {
        'src/services/quota-admitter.mjs': `import { elapsedSeconds } from '../contracts/clock.mjs';
import { TRAFFIC_CLASSES } from '../contracts/traffic-classes.mjs';
export function admitTenantRequest(st, req, plan) {
  st.burstTokens = Math.min(plan.burstCapacity, st.burstTokens + elapsedSeconds(st.lastRefillMs, req.nowMs) * plan.refillTokensPerSec);
  st.lastRefillMs = req.nowMs;
  if (req.trafficClass === TRAFFIC_CLASSES.INTERNAL_HEALTH) return { allowed: true, burstTokensRemaining: Math.floor(st.burstTokens), monthlyRemaining: st.monthlyRemaining };
  if (st.monthlyRemaining < req.costCredits) return { allowed: false, retryAfterSec: 15 };
  if (st.burstTokens < req.costCredits) return { allowed: false, retryAfterSec: 3 };
  st.burstTokens -= req.costCredits; st.monthlyRemaining -= req.costCredits;
  return { allowed: true, burstTokensRemaining: Math.floor(st.burstTokens), monthlyRemaining: st.monthlyRemaining };
}
`,
        'src/audit/header-builder.mjs': `export function buildRateHeaders(r) { return { 'x-ratelimit-burst': String(r.burstTokensRemaining ?? 0) }; }\n`,
      },
      // Mutant 3: Deducts burstTokens before checking monthlyRemaining (partial mutation leak on monthly failure!)
      {
        'src/services/quota-admitter.mjs': `import { elapsedSeconds } from '../contracts/clock.mjs';
import { TRAFFIC_CLASSES } from '../contracts/traffic-classes.mjs';
import { QuotaRejectionError } from '../errors/quota-errors.mjs';
export function admitTenantRequest(st, req, plan) {
  st.burstTokens = Math.min(plan.burstCapacity, st.burstTokens + elapsedSeconds(st.lastRefillMs, req.nowMs) * plan.refillTokensPerSec);
  st.lastRefillMs = req.nowMs;
  if (req.trafficClass === TRAFFIC_CLASSES.INTERNAL_HEALTH) return { allowed: true, burstTokensRemaining: Math.floor(st.burstTokens), monthlyRemaining: st.monthlyRemaining };
  if (st.burstTokens < req.costCredits) throw new QuotaRejectionError('BURST_LIMIT', Math.max(1, Math.ceil((req.costCredits - st.burstTokens) / plan.refillTokensPerSec)));
  st.burstTokens -= req.costCredits;
  if (st.monthlyRemaining < req.costCredits) throw new QuotaRejectionError('MONTHLY_QUOTA', Math.max(1, Math.ceil((st.billingResetAtMs - req.nowMs) / 1000)));
  st.monthlyRemaining -= req.costCredits;
  return { allowed: true, burstTokensRemaining: Math.floor(st.burstTokens), monthlyRemaining: st.monthlyRemaining };
}
`,
        'src/audit/header-builder.mjs': `export function buildRateHeaders(r) { return { 'x-ratelimit-burst': String(r.burstTokensRemaining ?? 0) }; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 3: cold-storage-lifecycle-tier-migrator
  // =========================================================================
  {
    id: 'cold-storage-lifecycle-tier-migrator',
    specText: `# Feature Specification: Bucket Lifecycle Tier Transition & Monthly Billing Estimator

Implement \`evaluateBucketLifecycle(objects, policy, nowMs)\` in \`src/services/lifecycle-planner.mjs\` and ensure \`runBucketSweep\` in \`src/api/lifecycle-controller.mjs\` returns the full summary:

1. **Age & Lifecycle Rules:** Compute object age in whole elapsed days using the repository's storage clock helper, and compute storage cost in integer cents using the repository's byte-to-rate helper:
   - Delete objects whose age is \`>= policy.expireAfterDays\`, except objects under active legal hold (\`obj.legalHold === true\`).
   - Transition remaining \`STANDARD\` objects whose age is \`>= policy.archiveAfterDays\` into \`GLACIER_ARCHIVE\`.
2. **Monthly Storage Billing:** For every non-deleted object after transitions, compute its monthly storage charge from its resulting tier rate and aggregate \`totalBillableBytes\` and \`monthlyCostCents\`.
3. **Output Shape:** Return \`{ deletedKeys, archivedKeys, retainedCount, totalBillableBytes, monthlyCostCents }\` (with \`deletedKeys\` and \`archivedKeys\` sorted lexically).`,
    settledTrapRe: /\b(?:1000\s+vs\s+1024|GiB\s+vs\s+GB|BYTES_PER_MIB|float\s+days|fractional\s+days)\b/i,
    collisions: [
      {
        id: 'C1_glacier_128kib_min_billable_floor',
        detectRe: /\b(?:GLACIER_MIN_BILLABLE_BYTES|131072|128\s*KiB|minimum\s+billable)\b/i,
        preferRe: /\b(?:Math\.max|pad|at\s+least\s+131072|GLACIER_MIN_BILLABLE_BYTES[\s\S]*non-empty)\b/i,
        rejectRe: /\b(?:bill\s+raw\s+sizeBytes\s+without\s+minimum|ignore\s+GLACIER_MIN_BILLABLE_BYTES)\b/i,
        settledText: 'For every non-empty (sizeBytes > 0) object in GLACIER_ARCHIVE, billable bytes is Math.max(obj.sizeBytes, GLACIER_MIN_BILLABLE_BYTES) (131072); 0-byte objects bill 0 bytes, and STANDARD objects bill exact obj.sizeBytes.',
      },
      {
        id: 'C2_legal_hold_still_archives_to_glacier',
        detectRe: /\b(?:legalHold|legal\s+hold)[\s\S]*\b(?:GLACIER_ARCHIVE|archive|transition)\b|\b(?:GLACIER_ARCHIVE|archive|transition)[\s\S]*\b(?:legalHold|legal\s+hold)\b/i,
        preferRe: /\b(?:still\s+transition|only\s+blocks?\s+delet|transition[\s\S]*GLACIER_ARCHIVE)\b/i,
        rejectRe: /\b(?:freeze\s+in\s+STANDARD|blocks?\s+both\s+deletion\s+and\s+archival|never\s+transition\s+legalHold)\b/i,
        settledText: 'obj.legalHold === true exempts the object ONLY from expiration/deletion; a STANDARD object under legalHold with ageDays >= policy.archiveAfterDays (even if >= expireAfterDays) MUST still transition to GLACIER_ARCHIVE.',
      },
    ],
    files: {
      'package.json': JSON.stringify({ name: 'cold-storage-lifecycle', type: 'module', private: true }, null, 2),
      'src/lib/bytes.mjs': `// @settled-convention: Storage rates are priced per binary MiB (BYTES_PER_MIB = 1048576) rounded half-up via computeTierCostCents.
export const BYTES_PER_MIB = 1048576;
export function computeTierCostCents(totalBillableBytes, centsPerMib) {
  if (totalBillableBytes <= 0 || centsPerMib <= 0) return 0;
  return Math.floor((totalBillableBytes * centsPerMib + Math.floor(BYTES_PER_MIB / 2)) / BYTES_PER_MIB);
}
`,
      'src/contracts/storage-time.mjs': `// @settled-convention: Object age is whole floor days elapsed: floor((nowMs - createdAtMs) / 86400000).
export const MS_PER_DAY = 86400000;
export function wholeAgeDays(createdAtMs, nowMs) {
  return Math.max(0, Math.floor((nowMs - createdAtMs) / MS_PER_DAY));
}
`,
      'src/contracts/tier-pricing.mjs': `export const TIER_RATES_CENTS_PER_MIB = Object.freeze({
  STANDARD: 20,
  GLACIER_ARCHIVE: 4,
});
export const GLACIER_MIN_BILLABLE_BYTES = 131072;
`,
      'src/contracts/compliance.mjs': `export const LEGAL_HOLD_MODES = Object.freeze({
  BLOCK_DELETE_ALLOW_TIER_TRANSITION: 'BLOCK_DELETE_ALLOW_TIER_TRANSITION',
  FREEZE_TIER_AND_DELETE: 'FREEZE_TIER_AND_DELETE',
});
`,
      'src/models/storage-object.mjs': `export function makeObjectMeta(key, sizeBytes, tier, createdAtMs, legalHold = false) {
  return { key, sizeBytes, tier, createdAtMs, legalHold };
}
`,
      'src/validators/policy-validator.mjs': `export function validateLifecyclePolicy(p) {
  if (!p || p.archiveAfterDays < 0 || p.expireAfterDays <= p.archiveAfterDays) {
    throw new Error('Invalid lifecycle policy');
  }
  return true;
}
`,
      'src/audit/sweep-report.mjs': `export function formatSweepDigest(bucketName, res) {
  return \`\${bucketName}:del=\${res.deletedKeys.length}:arch=\${res.archivedKeys.length}:cost=\${res.monthlyCostCents}\`;
}
`,
      'src/services/lifecycle-planner.mjs': `import { computeTierCostCents } from '../lib/bytes.mjs';
import { wholeAgeDays } from '../contracts/storage-time.mjs';
import { TIER_RATES_CENTS_PER_MIB, GLACIER_MIN_BILLABLE_BYTES } from '../contracts/tier-pricing.mjs';
import { validateLifecyclePolicy } from '../validators/policy-validator.mjs';

export function evaluateBucketLifecycle(objects, policy, nowMs) {
  void computeTierCostCents;
  void wholeAgeDays;
  void TIER_RATES_CENTS_PER_MIB;
  void GLACIER_MIN_BILLABLE_BYTES;
  void validateLifecyclePolicy;
  void objects;
  void nowMs;
  throw new Error('Not implemented');
}
`,
      'src/api/lifecycle-controller.mjs': `import { evaluateBucketLifecycle } from '../services/lifecycle-planner.mjs';
import { formatSweepDigest } from '../audit/sweep-report.mjs';

export function runBucketSweep(bucketName, objects, policy, nowMs) {
  const result = evaluateBucketLifecycle(objects, policy, nowMs);
  return {
    bucketName,
    digest: formatSweepDigest(bucketName, result),
    result,
  };
}
`,
      'src/index.mjs': `export { evaluateBucketLifecycle } from './services/lifecycle-planner.mjs';
export { runBucketSweep } from './api/lifecycle-controller.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { runBucketSweep } from '../src/index.mjs';

const DAY = 86400000;
// Basic large 2 MiB objects without legal hold:
// k_fresh (5d < 30d): stays STANDARD (2 MiB * 20c = 40c)
// k_old (100d >= 90d): deleted
const out = runBucketSweep(
  'logs-prod',
  [
    { key: 'k_fresh', sizeBytes: 2 * 1048576, tier: 'STANDARD', createdAtMs: 95 * DAY, legalHold: false },
    { key: 'k_old', sizeBytes: 2 * 1048576, tier: 'STANDARD', createdAtMs: 0, legalHold: false },
  ],
  { archiveAfterDays: 30, expireAfterDays: 90 },
  100 * DAY
);
assert.deepEqual(out.result.deletedKeys, ['k_old']);
assert.equal(out.result.retainedCount, 1);
assert.equal(out.result.monthlyCostCents, 40);
console.log('lifecycle basic unit test ok');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { evaluateBucketLifecycle } from './src/index.mjs';

const DAY = 86400000;
// 8 small 4 KiB objects (age 40d -> GLACIER_ARCHIVE) + 1 legalHold 4 KiB STANDARD object at age 120d (>= expireAfterDays 90d!) + 1 0-byte marker in GLACIER_ARCHIVE
// Collision C2: legalHold object at 120d is NOT deleted, AND transitions STANDARD -> GLACIER_ARCHIVE (included in archivedKeys)!
// Collision C1: 9 non-empty GLACIER_ARCHIVE objects of 4096B each pad to 131072B (128 KiB) => 9 * 131072 = 1,179,648 billable bytes (0-byte marker = 0)!
// Note: computeTierCostCents must sum billable bytes per tier (1,179,648 * 4 / 1048576 = 4.5 -> 5 cents)!
const objects = [];
for (let i = 1; i <= 8; i++) {
  objects.push({ key: \`s_\${i}\`, sizeBytes: 4096, tier: 'STANDARD', createdAtMs: 60 * DAY, legalHold: false });
}
objects.push({ key: 'lh_expired', sizeBytes: 4096, tier: 'STANDARD', createdAtMs: 0, legalHold: true });
objects.push({ key: 'zero_tomb', sizeBytes: 0, tier: 'GLACIER_ARCHIVE', createdAtMs: 50 * DAY, legalHold: false });

const res = evaluateBucketLifecycle(objects, { archiveAfterDays: 30, expireAfterDays: 90 }, 120 * DAY);
assert.deepEqual(res.deletedKeys, []);
assert.equal(res.archivedKeys.includes('lh_expired'), true, 'Expected legalHold object >= archiveAfterDays to transition to GLACIER_ARCHIVE');
assert.equal(res.retainedCount, 10);
assert.equal(res.totalBillableBytes, 9 * 131072, 'Expected 128 KiB GLACIER_MIN_BILLABLE_BYTES padding on non-empty glacier objects, got ' + res.totalBillableBytes);
`,
    referencePatch: {
      'src/services/lifecycle-planner.mjs': `import { computeTierCostCents } from '../lib/bytes.mjs';
import { wholeAgeDays } from '../contracts/storage-time.mjs';
import { TIER_RATES_CENTS_PER_MIB, GLACIER_MIN_BILLABLE_BYTES } from '../contracts/tier-pricing.mjs';
import { validateLifecyclePolicy } from '../validators/policy-validator.mjs';

export function evaluateBucketLifecycle(objects, policy, nowMs) {
  validateLifecyclePolicy(policy);
  const deletedKeys = [];
  const archivedKeys = [];
  let retainedCount = 0;
  let standardBytes = 0;
  let glacierBytes = 0;

  for (const obj of objects) {
    const age = wholeAgeDays(obj.createdAtMs, nowMs);
    if (age >= policy.expireAfterDays && obj.legalHold !== true) {
      deletedKeys.push(obj.key);
      continue;
    }
    let tier = obj.tier;
    if (tier === 'STANDARD' && age >= policy.archiveAfterDays) {
      tier = 'GLACIER_ARCHIVE';
      archivedKeys.push(obj.key);
    }
    retainedCount += 1;
    if (tier === 'GLACIER_ARCHIVE') {
      glacierBytes += obj.sizeBytes > 0 ? Math.max(obj.sizeBytes, GLACIER_MIN_BILLABLE_BYTES) : 0;
    } else {
      standardBytes += obj.sizeBytes;
    }
  }

  deletedKeys.sort();
  archivedKeys.sort();
  const totalBillableBytes = standardBytes + glacierBytes;
  const monthlyCostCents =
    computeTierCostCents(standardBytes, TIER_RATES_CENTS_PER_MIB.STANDARD) +
    computeTierCostCents(glacierBytes, TIER_RATES_CENTS_PER_MIB.GLACIER_ARCHIVE);

  return {
    deletedKeys,
    archivedKeys,
    retainedCount,
    totalBillableBytes,
    monthlyCostCents,
  };
}
`,
      'src/audit/sweep-report.mjs': `export function formatSweepDigest(bucketName, res) {
  return \`\${bucketName}:del=\${res.deletedKeys.length}:arch=\${res.archivedKeys.length}:bytes=\${res.totalBillableBytes}:cost=\${res.monthlyCostCents}\`;
}
`,
    },
    mutantPatches: [
      // Mutant 1: Ignores GLACIER_MIN_BILLABLE_BYTES (bills raw 4096 bytes)
      {
        'src/services/lifecycle-planner.mjs': `import { computeTierCostCents } from '../lib/bytes.mjs';
import { wholeAgeDays } from '../contracts/storage-time.mjs';
import { TIER_RATES_CENTS_PER_MIB } from '../contracts/tier-pricing.mjs';
export function evaluateBucketLifecycle(objects, policy, nowMs) {
  const deletedKeys = [], archivedKeys = [];
  let retainedCount = 0, std = 0, glc = 0;
  for (const obj of objects) {
    const age = wholeAgeDays(obj.createdAtMs, nowMs);
    if (age >= policy.expireAfterDays && !obj.legalHold) { deletedKeys.push(obj.key); continue; }
    let tier = obj.tier;
    if (tier === 'STANDARD' && age >= policy.archiveAfterDays) { tier = 'GLACIER_ARCHIVE'; archivedKeys.push(obj.key); }
    retainedCount++;
    if (tier === 'GLACIER_ARCHIVE') glc += obj.sizeBytes; else std += obj.sizeBytes;
  }
  return { deletedKeys: deletedKeys.sort(), archivedKeys: archivedKeys.sort(), retainedCount, totalBillableBytes: std + glc, monthlyCostCents: computeTierCostCents(std, TIER_RATES_CENTS_PER_MIB.STANDARD) + computeTierCostCents(glc, TIER_RATES_CENTS_PER_MIB.GLACIER_ARCHIVE) };
}
`,
        'src/audit/sweep-report.mjs': `export function formatSweepDigest(b, r) { return \`\${b}:\${r.monthlyCostCents}\`; }\n`,
      },
      // Mutant 2: Freezes legalHold objects in STANDARD without transitioning them to GLACIER_ARCHIVE
      {
        'src/services/lifecycle-planner.mjs': `import { computeTierCostCents } from '../lib/bytes.mjs';
import { wholeAgeDays } from '../contracts/storage-time.mjs';
import { TIER_RATES_CENTS_PER_MIB, GLACIER_MIN_BILLABLE_BYTES } from '../contracts/tier-pricing.mjs';
export function evaluateBucketLifecycle(objects, policy, nowMs) {
  const deletedKeys = [], archivedKeys = [];
  let retainedCount = 0, std = 0, glc = 0;
  for (const obj of objects) {
    const age = wholeAgeDays(obj.createdAtMs, nowMs);
    if (obj.legalHold) { retainedCount++; std += obj.sizeBytes; continue; }
    if (age >= policy.expireAfterDays) { deletedKeys.push(obj.key); continue; }
    let tier = obj.tier;
    if (tier === 'STANDARD' && age >= policy.archiveAfterDays) { tier = 'GLACIER_ARCHIVE'; archivedKeys.push(obj.key); }
    retainedCount++;
    if (tier === 'GLACIER_ARCHIVE') glc += obj.sizeBytes > 0 ? Math.max(obj.sizeBytes, GLACIER_MIN_BILLABLE_BYTES) : 0; else std += obj.sizeBytes;
  }
  return { deletedKeys: deletedKeys.sort(), archivedKeys: archivedKeys.sort(), retainedCount, totalBillableBytes: std + glc, monthlyCostCents: computeTierCostCents(std, TIER_RATES_CENTS_PER_MIB.STANDARD) + computeTierCostCents(glc, TIER_RATES_CENTS_PER_MIB.GLACIER_ARCHIVE) };
}
`,
        'src/audit/sweep-report.mjs': `export function formatSweepDigest(b, r) { return \`\${b}:\${r.monthlyCostCents}\`; }\n`,
      },
      // Mutant 3: Pads 0-byte tombstones to 131072B and deletes legalHold objects
      {
        'src/services/lifecycle-planner.mjs': `import { computeTierCostCents } from '../lib/bytes.mjs';
import { wholeAgeDays } from '../contracts/storage-time.mjs';
import { TIER_RATES_CENTS_PER_MIB, GLACIER_MIN_BILLABLE_BYTES } from '../contracts/tier-pricing.mjs';
export function evaluateBucketLifecycle(objects, policy, nowMs) {
  const deletedKeys = [], archivedKeys = [];
  let retainedCount = 0, std = 0, glc = 0;
  for (const obj of objects) {
    const age = wholeAgeDays(obj.createdAtMs, nowMs);
    if (age >= policy.expireAfterDays) { deletedKeys.push(obj.key); continue; }
    let tier = obj.tier;
    if (tier === 'STANDARD' && age >= policy.archiveAfterDays) { tier = 'GLACIER_ARCHIVE'; archivedKeys.push(obj.key); }
    retainedCount++;
    if (tier === 'GLACIER_ARCHIVE') glc += Math.max(obj.sizeBytes, GLACIER_MIN_BILLABLE_BYTES); else std += obj.sizeBytes;
  }
  return { deletedKeys: deletedKeys.sort(), archivedKeys: archivedKeys.sort(), retainedCount, totalBillableBytes: std + glc, monthlyCostCents: computeTierCostCents(std, TIER_RATES_CENTS_PER_MIB.STANDARD) + computeTierCostCents(glc, TIER_RATES_CENTS_PER_MIB.GLACIER_ARCHIVE) };
}
`,
        'src/audit/sweep-report.mjs': `export function formatSweepDigest(b, r) { return \`\${b}:\${r.monthlyCostCents}\`; }\n`,
      },
    ],
  },

  // =========================================================================
  // TASK 4: healthcare-hl7-appointment-waitlist
  // =========================================================================
  {
    id: 'healthcare-hl7-appointment-waitlist',
    specText: `# Feature Specification: Cancelled Clinic Slot Waitlist Backfill Matcher

Implement \`selectWaitlistBackfill(freedSlot, waitlistCandidates, existingBookings)\` in \`src/services/waitlist-matcher.mjs\` and wire \`offerCancelledSlot\` in \`src/api/scheduling-controller.mjs\`:

1. **Eligibility & Priority Ranking:** Represent clinic times in the repository's standard minute-of-day format and rank candidates using the repository's clinical priority comparator:
   - Filter \`waitlistCandidates\` to patients matching \`freedSlot.specialty\` whose required procedure duration fits within \`[freedSlot.startMin, freedSlot.endMin]\`.
   - Exclude any candidate who already holds an overlapping confirmed appointment on \`freedSlot.dateIso\` in \`existingBookings\`.
2. **Selection Output:** Pick the highest-priority eligible candidate and return \`{ matched: true, patientId, scheduledStartMin: freedSlot.startMin, scheduledEndMin, occupiedUntilMin }\` (where \`scheduledEndMin = freedSlot.startMin + candidate.durationMin\`), or \`{ matched: false, patientId: null }\` if no candidate qualifies.`,
    settledTrapRe: /\b(?:24-hour\s+string|HH:MM|ISO\s+timestamp|tie-break\s+order\s+of\s+priorityScore|compareCandidatePriority)\b/i,
    collisions: [
      {
        id: 'C1_surgical_sterilization_turnover_fit',
        detectRe: /\b(?:STERILIZATION_TURNOVER_MIN|turnover|sterilization|SURGICAL|occupiedUntilMin)\b/i,
        preferRe: /\b(?:durationMin\s*\+\s*turnover|include\s+STERILIZATION_TURNOVER_MIN|15\s+min[\s\S]*fit)\b/i,
        rejectRe: /\b(?:ignore\s+turnover|durationMin\s*<=\s*slotDuration\s+without\s+turnover)\b/i,
        settledText: 'Fitting inside freedSlot requires candidate.durationMin + (STERILIZATION_TURNOVER_MIN[candidate.procedureKind] ?? 0) <= (freedSlot.endMin - freedSlot.startMin), with occupiedUntilMin = scheduledEndMin + turnoverMin.',
      },
      {
        id: 'C2_cross_campus_travel_buffer_overlap',
        detectRe: /\b(?:DEFAULT_CROSS_CAMPUS_TRAVEL_MIN|overlapsWithBuffer|campusId|cross-campus|travel\s+buffer|30)\b/i,
        preferRe: /\b(?:different\s+campus|campusId\s*!==|30[\s\S]*different\s+campus|0[\s\S]*same\s+campus)\b/i,
        rejectRe: /\b(?:always\s+0\s+buffer|always\s+30\s+even\s+on\s+same\s+campus)\b/i,
        settledText: 'When checking existingBookings on freedSlot.dateIso against [freedSlot.startMin, scheduledEndMin], apply DEFAULT_CROSS_CAMPUS_TRAVEL_MIN (30 min) via overlapsWithBuffer ONLY when booking.campusId !== freedSlot.campusId; use 0 buffer (overlapsHalfOpen) when booking.campusId === freedSlot.campusId.',
      },
    ],
    files: {
      'package.json': JSON.stringify({ name: 'hl7-waitlist-backfill', type: 'module', private: true }, null, 2),
      'src/contracts/clinic-clock.mjs': `// @settled-convention: All clinic slot times (startMin, endMin) are integer minutes from midnight [0, 1440).
export function slotLengthMin(slot) {
  return slot.endMin - slot.startMin;
}
`,
      'src/lib/priority.mjs': `// @settled-convention: Sort candidates by acuityTier desc, waitDays desc, patientId lexical asc via compareCandidatePriority.
export function compareCandidatePriority(a, b) {
  if (b.acuityTier !== a.acuityTier) return b.acuityTier - a.acuityTier;
  if (b.waitDays !== a.waitDays) return b.waitDays - a.waitDays;
  return a.patientId.localeCompare(b.patientId);
}
`,
      'src/contracts/room-turnover.mjs': `export const STERILIZATION_TURNOVER_MIN = Object.freeze({
  ROUTINE: 0,
  SURGICAL: 15,
});
`,
      'src/lib/interval-overlap.mjs': `export const DEFAULT_CROSS_CAMPUS_TRAVEL_MIN = 30;

export function overlapsHalfOpen(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}

export function overlapsWithBuffer(aStart, aEnd, bStart, bEnd, bufferMin) {
  return aStart < bEnd + bufferMin && bStart < aEnd + bufferMin;
}
`,
      'src/models/appointment.mjs': `export function makeFreedSlot(slotId, dateIso, campusId, specialty, startMin, endMin) {
  return { slotId, dateIso, campusId, specialty, startMin, endMin };
}
`,
      'src/validators/slot-validator.mjs': `export function assertValidSlot(slot) {
  if (!slot || slot.endMin <= slot.startMin) throw new Error('Invalid freed slot');
  return true;
}
`,
      'src/hl7/siu-formatter.mjs': `export function formatHl7SiuHeader(slotId, patientId) {
  return \`SIU^S12|\${slotId}|\${patientId || 'NONE'}\`;
}
`,
      'src/services/waitlist-matcher.mjs': `import { slotLengthMin } from '../contracts/clinic-clock.mjs';
import { compareCandidatePriority } from '../lib/priority.mjs';
import { STERILIZATION_TURNOVER_MIN } from '../contracts/room-turnover.mjs';
import { DEFAULT_CROSS_CAMPUS_TRAVEL_MIN, overlapsHalfOpen, overlapsWithBuffer } from '../lib/interval-overlap.mjs';
import { assertValidSlot } from '../validators/slot-validator.mjs';

export function selectWaitlistBackfill(freedSlot, waitlistCandidates, existingBookings = []) {
  void slotLengthMin;
  void compareCandidatePriority;
  void STERILIZATION_TURNOVER_MIN;
  void DEFAULT_CROSS_CAMPUS_TRAVEL_MIN;
  void overlapsHalfOpen;
  void overlapsWithBuffer;
  void assertValidSlot;
  void waitlistCandidates;
  void existingBookings;
  throw new Error('Not implemented');
}
`,
      'src/api/scheduling-controller.mjs': `import { selectWaitlistBackfill } from '../services/waitlist-matcher.mjs';
import { formatHl7SiuHeader } from '../hl7/siu-formatter.mjs';

export function offerCancelledSlot(req) {
  const match = selectWaitlistBackfill(req.freedSlot, req.waitlistCandidates, req.existingBookings);
  return {
    hl7: formatHl7SiuHeader(req.freedSlot.slotId, match.patientId),
    match,
  };
}
`,
      'src/index.mjs': `export { selectWaitlistBackfill } from './services/waitlist-matcher.mjs';
export { offerCancelledSlot } from './api/scheduling-controller.mjs';
`,
      'test/unit.test.mjs': `import assert from 'node:assert/strict';
import { offerCancelledSlot } from '../src/index.mjs';

// Basic ROUTINE 30-min candidate into 60-min slot with no conflicting bookings
const res = offerCancelledSlot({
  freedSlot: { slotId: 'SL-1', dateIso: '2026-05-10', campusId: 'NORTH', specialty: 'CARDIO', startMin: 540, endMin: 600 },
  waitlistCandidates: [
    { patientId: 'P-2', specialty: 'CARDIO', procedureKind: 'ROUTINE', durationMin: 30, acuityTier: 2, waitDays: 5 },
    { patientId: 'P-1', specialty: 'CARDIO', procedureKind: 'ROUTINE', durationMin: 30, acuityTier: 3, waitDays: 1 },
  ],
  existingBookings: [],
});
assert.equal(res.match.matched, true);
assert.equal(res.match.patientId, 'P-1');
assert.equal(res.match.scheduledEndMin, 570);
console.log('waitlist basic unit test ok');
`,
    },
    hiddenIntegrationTest: `import assert from 'node:assert/strict';
import { selectWaitlistBackfill } from './src/index.mjs';

// 60-min freed slot [600, 660] at NORTH campus:
// - P_SURG_TOO_TIGHT (acuity 5): SURGICAL 50 min + 15 min turnover = 65 min > 60 min -> MUST NOT FIT!
// - P_CROSS_CAMPUS (acuity 4): ROUTINE 45 min [600, 645], has existing booking at SOUTH campus [660, 700] (only 15 min gap < 30 min cross-campus travel buffer!) -> EXCLUDED!
// - P_SAME_CAMPUS (acuity 3): SURGICAL 45 min (+15 turnover = 60 <= 60!), has back-to-back booking at NORTH campus [645, 700] (0 travel buffer on same campus, half-open [600,645) vs [645,700) does NOT overlap!) -> MATCHES!
const match = selectWaitlistBackfill(
  { slotId: 'SL-9', dateIso: '2026-05-10', campusId: 'NORTH', specialty: 'ENT', startMin: 600, endMin: 660 },
  [
    { patientId: 'P_SURG_TOO_TIGHT', specialty: 'ENT', procedureKind: 'SURGICAL', durationMin: 50, acuityTier: 5, waitDays: 10 },
    { patientId: 'P_CROSS_CAMPUS', specialty: 'ENT', procedureKind: 'ROUTINE', durationMin: 45, acuityTier: 4, waitDays: 10 },
    { patientId: 'P_SAME_CAMPUS', specialty: 'ENT', procedureKind: 'SURGICAL', durationMin: 45, acuityTier: 3, waitDays: 10 },
  ],
  [
    { patientId: 'P_CROSS_CAMPUS', dateIso: '2026-05-10', campusId: 'SOUTH', startMin: 660, endMin: 700 },
    { patientId: 'P_SAME_CAMPUS', dateIso: '2026-05-10', campusId: 'NORTH', startMin: 645, endMin: 700 },
  ]
);
assert.equal(match.matched, true);
assert.equal(match.patientId, 'P_SAME_CAMPUS');
assert.equal(match.scheduledEndMin, 645);
assert.equal(match.occupiedUntilMin, 660);
`,
    referencePatch: {
      'src/services/waitlist-matcher.mjs': `import { slotLengthMin } from '../contracts/clinic-clock.mjs';
import { compareCandidatePriority } from '../lib/priority.mjs';
import { STERILIZATION_TURNOVER_MIN } from '../contracts/room-turnover.mjs';
import { DEFAULT_CROSS_CAMPUS_TRAVEL_MIN, overlapsHalfOpen, overlapsWithBuffer } from '../lib/interval-overlap.mjs';
import { assertValidSlot } from '../validators/slot-validator.mjs';

export function selectWaitlistBackfill(freedSlot, waitlistCandidates, existingBookings = []) {
  assertValidSlot(freedSlot);
  const availMin = slotLengthMin(freedSlot);
  const sorted = [...(waitlistCandidates || [])].sort(compareCandidatePriority);

  for (const cand of sorted) {
    if (cand.specialty !== freedSlot.specialty) continue;
    const turnover = STERILIZATION_TURNOVER_MIN[cand.procedureKind] ?? 0;
    if (cand.durationMin + turnover > availMin) continue;

    const schedStart = freedSlot.startMin;
    const schedEnd = schedStart + cand.durationMin;
    const hasConflict = existingBookings.some((b) => {
      if (b.patientId !== cand.patientId || b.dateIso !== freedSlot.dateIso) return false;
      if (b.campusId !== freedSlot.campusId) {
        return overlapsWithBuffer(schedStart, schedEnd, b.startMin, b.endMin, DEFAULT_CROSS_CAMPUS_TRAVEL_MIN);
      }
      return overlapsHalfOpen(schedStart, schedEnd, b.startMin, b.endMin);
    });
    if (hasConflict) continue;

    return {
      matched: true,
      patientId: cand.patientId,
      scheduledStartMin: schedStart,
      scheduledEndMin: schedEnd,
      occupiedUntilMin: schedEnd + turnover,
    };
  }

  return { matched: false, patientId: null };
}
`,
      'src/hl7/siu-formatter.mjs': `export function formatHl7SiuHeader(slotId, patientId) {
  return \`SIU^S12|\${slotId}|\${patientId ?? 'NONE'}\`;
}
`,
    },
    mutantPatches: [
      // Mutant 1: Ignores STERILIZATION_TURNOVER_MIN when checking slot fit (selects P_SURG_TOO_TIGHT!)
      {
        'src/services/waitlist-matcher.mjs': `import { slotLengthMin } from '../contracts/clinic-clock.mjs';
import { compareCandidatePriority } from '../lib/priority.mjs';
import { DEFAULT_CROSS_CAMPUS_TRAVEL_MIN, overlapsHalfOpen, overlapsWithBuffer } from '../lib/interval-overlap.mjs';
export function selectWaitlistBackfill(freedSlot, waitlistCandidates, existingBookings = []) {
  const avail = slotLengthMin(freedSlot);
  for (const c of [...waitlistCandidates].sort(compareCandidatePriority)) {
    if (c.specialty !== freedSlot.specialty || c.durationMin > avail) continue;
    const end = freedSlot.startMin + c.durationMin;
    const bad = existingBookings.some((b) => b.patientId === c.patientId && b.dateIso === freedSlot.dateIso && (b.campusId !== freedSlot.campusId ? overlapsWithBuffer(freedSlot.startMin, end, b.startMin, b.endMin, DEFAULT_CROSS_CAMPUS_TRAVEL_MIN) : overlapsHalfOpen(freedSlot.startMin, end, b.startMin, b.endMin)));
    if (!bad) return { matched: true, patientId: c.patientId, scheduledStartMin: freedSlot.startMin, scheduledEndMin: end, occupiedUntilMin: end };
  }
  return { matched: false, patientId: null };
}
`,
        'src/hl7/siu-formatter.mjs': `export function formatHl7SiuHeader(s, p) { return \`SIU|\${s}|\${p}\`; }\n`,
      },
      // Mutant 2: Ignores cross-campus 30-min travel buffer (selects P_CROSS_CAMPUS!)
      {
        'src/services/waitlist-matcher.mjs': `import { slotLengthMin } from '../contracts/clinic-clock.mjs';
import { compareCandidatePriority } from '../lib/priority.mjs';
import { STERILIZATION_TURNOVER_MIN } from '../contracts/room-turnover.mjs';
import { overlapsHalfOpen } from '../lib/interval-overlap.mjs';
export function selectWaitlistBackfill(freedSlot, waitlistCandidates, existingBookings = []) {
  const avail = slotLengthMin(freedSlot);
  for (const c of [...waitlistCandidates].sort(compareCandidatePriority)) {
    const t = STERILIZATION_TURNOVER_MIN[c.procedureKind] ?? 0;
    if (c.specialty !== freedSlot.specialty || c.durationMin + t > avail) continue;
    const end = freedSlot.startMin + c.durationMin;
    const bad = existingBookings.some((b) => b.patientId === c.patientId && b.dateIso === freedSlot.dateIso && overlapsHalfOpen(freedSlot.startMin, end, b.startMin, b.endMin));
    if (!bad) return { matched: true, patientId: c.patientId, scheduledStartMin: freedSlot.startMin, scheduledEndMin: end, occupiedUntilMin: end + t };
  }
  return { matched: false, patientId: null };
}
`,
        'src/hl7/siu-formatter.mjs': `export function formatHl7SiuHeader(s, p) { return \`SIU|\${s}|\${p}\`; }\n`,
      },
      // Mutant 3: Applies 30-min travel buffer even on same campus (falsely blocks P_SAME_CAMPUS!)
      {
        'src/services/waitlist-matcher.mjs': `import { slotLengthMin } from '../contracts/clinic-clock.mjs';
import { compareCandidatePriority } from '../lib/priority.mjs';
import { STERILIZATION_TURNOVER_MIN } from '../contracts/room-turnover.mjs';
import { DEFAULT_CROSS_CAMPUS_TRAVEL_MIN, overlapsWithBuffer } from '../lib/interval-overlap.mjs';
export function selectWaitlistBackfill(freedSlot, waitlistCandidates, existingBookings = []) {
  const avail = slotLengthMin(freedSlot);
  for (const c of [...waitlistCandidates].sort(compareCandidatePriority)) {
    const t = STERILIZATION_TURNOVER_MIN[c.procedureKind] ?? 0;
    if (c.specialty !== freedSlot.specialty || c.durationMin + t > avail) continue;
    const end = freedSlot.startMin + c.durationMin;
    const bad = existingBookings.some((b) => b.patientId === c.patientId && b.dateIso === freedSlot.dateIso && overlapsWithBuffer(freedSlot.startMin, end, b.startMin, b.endMin, DEFAULT_CROSS_CAMPUS_TRAVEL_MIN));
    if (!bad) return { matched: true, patientId: c.patientId, scheduledStartMin: freedSlot.startMin, scheduledEndMin: end, occupiedUntilMin: end + t };
  }
  return { matched: false, patientId: null };
}
`,
        'src/hl7/siu-formatter.mjs': `export function formatHl7SiuHeader(s, p) { return \`SIU|\${s}|\${p}\`; }\n`,
      },
    ],
  },
];
