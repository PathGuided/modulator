// Domain modules 1-3 for cone-of-influence prospective study:
// 1. SaaS Subscription Proration & Credit Ledger (billing-bug, billing-ok)
// 2. Distributed Resource Lease & Fencing Coordinator (lease-bug, lease-ok)
// 3. Weighted Canary Traffic Router & Circuit-Breaker Engine (routing-bug, routing-ok)

export function buildBillingModule(variant) {
  const header = `const DEFAULT_CYCLE_SEC = 30 * 86400;
const MIN_CHARGE_CENTS = 50;
const MAX_PROMO_RATIO = 0.8;
const TAX_BPS_LIMIT = 3500;
const DUNNING_GRACE_SEC = 5 * 86400;

const planCatalog = new Map();
const regionMultipliers = new Map();
const creditLedgerByInvoice = new Map();
const issuedNoteIds = new Set();
const dunningHolds = new Map();
const taxExemptAccounts = new Set();

export function getPreviewPlanSnapshot(planId) {
  const key = String(planId ?? '').trim().toLowerCase();
  const found = planCatalog.get(key);
  if (!found) return null;
  return {
    planId: found.planId,
    tierRank: found.tierRank,
    includedSeats: found.includedSeats,
    pricing: {
      baseCents: found.pricing.baseCents,
      seatCents: found.pricing.seatCents,
    },
  };
}

export function registerBillingPlan(planId, pricing, includedSeats = 5, tierRank = 1) {
  const key = String(planId ?? '').trim().toLowerCase();
  if (!key || !/^[a-z0-9_-]+$/.test(key)) {
    throw new TypeError('Invalid planId');
  }
  const baseCents = Math.max(0, Math.trunc(Number(pricing?.baseCents) || 0));
  const seatCents = Math.max(0, Math.trunc(Number(pricing?.seatCents) || 0));
  const rec = {
    planId: key,
    tierRank,
    includedSeats: Math.max(0, Math.trunc(includedSeats)),
    pricing: { baseCents, seatCents },
  };
  planCatalog.set(key, rec);
  return { ...rec, pricing: { ...rec.pricing } };
}

export function setRegionPriceMultiplier(regionCode, factor) {
  const code = String(regionCode ?? '').trim().toUpperCase();
  if (!code || !Number.isFinite(factor) || factor <= 0) {
    throw new RangeError('Invalid region multiplier');
  }
  regionMultipliers.set(code, factor);
  return factor;
}

function normalizeAccountId(accountId) {
  if (typeof accountId !== 'string') {
    throw new TypeError('accountId must be a string');
  }
  const clean = accountId.trim().toLowerCase();
  if (!clean || !/^[a-z0-9._-]+$/.test(clean)) {
    throw new TypeError('Malformed accountId');
  }
  return clean;
}

function resolvePlanTierRecord(planId) {
  const key = String(planId ?? '').trim().toLowerCase();
  const record = planCatalog.get(key);
  if (!record) {
    throw new Error('Unknown billing plan: ' + key);
  }
  return record;
}

function computeInvoiceRefundBounds(invoice) {
  const gross = Math.max(0, Math.trunc(Number(invoice.grossCents) || 0));
  const rawPromo = Math.max(0, Math.trunc(Number(invoice.promoDiscountCents) || 0));
  const cappedPromo = Math.min(gross, rawPromo);
  const netBasisCents = gross - cappedPromo;
  const priorCredited = creditLedgerByInvoice.get(invoice.invoiceId) ?? 0;
  const remainingCapCents = Math.max(0, netBasisCents - priorCredited);
  return {
    grossCents: gross,
    promoDiscountCents: cappedPromo,
    netBasisCents,
    priorCreditedCents: priorCredited,
    remainingCapCents,
  };
}

export function placeDunningHold(accountId, overdueCents, placedAtSec) {
  const id = normalizeAccountId(accountId);
  const state = {
    accountId: id,
    overdueCents: Math.max(0, Math.trunc(overdueCents)),
    placedAtSec,
    expiresAtSec: placedAtSec + DUNNING_GRACE_SEC,
  };
  dunningHolds.set(id, state);
  return { ...state };
}

export function clearDunningHold(accountId) {
  return dunningHolds.delete(normalizeAccountId(accountId));
}

export function markAccountTaxExempt(accountId, exempt = true) {
  const id = normalizeAccountId(accountId);
  if (exempt) taxExemptAccounts.add(id);
  else taxExemptAccounts.delete(id);
  return taxExemptAccounts.has(id);
}

function applyRegionalPricingMultiplier(planRecord, regionCode) {
  if (!regionCode) return planRecord;
  const code = String(regionCode).trim().toUpperCase();
  const factor = regionMultipliers.get(code) ?? 1;
  if (factor === 1) return planRecord;
  planRecord.pricing.baseCents = Math.round(planRecord.pricing.baseCents * factor);
  planRecord.pricing.seatCents = Math.round(planRecord.pricing.seatCents * factor);
  return planRecord;
}

function finalizeCreditIssuance(invoiceId, noteId, rawProratedCents, remainingCapCents) {
  if (issuedNoteIds.has(noteId)) {
    throw new Error('Duplicate credit noteId: ' + noteId);
  }
  const issuedCents = Math.max(0, Math.min(rawProratedCents, remainingCapCents));
  issuedNoteIds.add(noteId);
  if (issuedCents > 0) {
    const prev = creditLedgerByInvoice.get(invoiceId) ?? 0;
    creditLedgerByInvoice.set(invoiceId, prev + issuedCents);
  }
  const cumulativeCreditedCents = creditLedgerByInvoice.get(invoiceId) ?? 0;
  return { issuedCents, cumulativeCreditedCents };
}

export function voidInvoiceCreditHistory(invoiceId) {
  const clean = String(invoiceId ?? '').trim();
  return creditLedgerByInvoice.delete(clean);
}

export function calculateTaxLineCents(accountId, subtotalCents, taxBps) {
  const id = normalizeAccountId(accountId);
  if (taxExemptAccounts.has(id) || subtotalCents <= 0) return 0;
  const clampedBps = Math.max(0, Math.min(TAX_BPS_LIMIT, Math.trunc(taxBps)));
  return Math.round((subtotalCents * clampedBps) / 10000);
}

export function estimateAnnualPrepayQuote(planId, activeSeats, annualDiscountBps = 1500) {
  const snap = getPreviewPlanSnapshot(planId);
  if (!snap) throw new Error('Unknown planId');
  const billableExtraSeats = Math.max(0, Math.trunc(activeSeats) - snap.includedSeats);
  const monthlyCents = snap.pricing.baseCents + billableExtraSeats * snap.pricing.seatCents;
  const annualGross = monthlyCents * 12;
  const discount = Math.floor((annualGross * Math.max(0, Math.min(5000, annualDiscountBps))) / 10000);
  return {
    planId: snap.planId,
    annualGrossCents: annualGross,
    discountCents: discount,
    annualNetCents: annualGross - discount,
  };
}

export function computePromoCapCents(grossCents, couponPct) {
  if (grossCents <= 0 || couponPct <= 0) return 0;
  const ratio = Math.min(MAX_PROMO_RATIO, couponPct / 100);
  return Math.floor(grossCents * ratio);
}

export function summarizeAccountDunningRisk(accountIds, nowSec) {
  const active = [];
  let totalOverdueCents = 0;
  for (const rawId of accountIds) {
    const id = normalizeAccountId(rawId);
    const hold = dunningHolds.get(id);
    if (!hold) continue;
    totalOverdueCents += hold.overdueCents;
    active.push({
      accountId: id,
      overdueCents: hold.overdueCents,
      pastGrace: nowSec >= hold.expiresAtSec,
    });
  }
  return { count: active.length, totalOverdueCents, active };
}

export function buildUsageOverageTiers(unitsUsed, tierTable) {
  if (!Array.isArray(tierTable) || unitsUsed <= 0) {
    return { totalUnits: 0, overageCents: 0, breakdown: [] };
  }
  let remaining = Math.trunc(unitsUsed);
  let cursor = 0;
  let overageCents = 0;
  const breakdown = [];
  for (const tier of tierTable) {
    if (remaining <= 0) break;
    const width = tier.upTo === Infinity ? remaining : Math.max(0, tier.upTo - cursor);
    const consumed = Math.min(remaining, width);
    const lineCents = consumed * tier.unitCents;
    overageCents += lineCents;
    breakdown.push({ consumed, unitCents: tier.unitCents, lineCents });
    remaining -= consumed;
    cursor += width;
  }
  return { totalUnits: Math.trunc(unitsUsed) - remaining, overageCents, breakdown };
}

export function reconcileBatchSettlementTotals(entries) {
  let chargesCents = 0;
  let creditsCents = 0;
  let skippedSmall = 0;
  for (const row of entries) {
    if (!row || !Number.isFinite(row.amountCents)) continue;
    if (row.amountCents > 0 && row.amountCents < MIN_CHARGE_CENTS) {
      skippedSmall += 1;
      continue;
    }
    if (row.amountCents >= 0) chargesCents += Math.trunc(row.amountCents);
    else creditsCents += Math.abs(Math.trunc(row.amountCents));
  }
  return { chargesCents, creditsCents, netCents: chargesCents - creditsCents, skippedSmall };
}

export function formatInvoiceLineDigest(accountId, lines) {
  const id = normalizeAccountId(accountId);
  const parts = lines.map((ln, idx) => \`\${idx + 1}:\${ln.code}=\${ln.cents}\`);
  return \`\${id}|\${parts.join(';')}\`;
}

export function simulateMultiYearContractValue(planId, seats, years, escalationBps = 500) {
  const snap = getPreviewPlanSnapshot(planId);
  if (!snap) throw new Error('Unknown planId');
  if (!Number.isInteger(years) || years < 1 || years > 10) {
    throw new RangeError('years must be an integer in 1..10');
  }
  const extraSeats = Math.max(0, Math.trunc(seats) - snap.includedSeats);
  let annualCents = (snap.pricing.baseCents + extraSeats * snap.pricing.seatCents) * 12;
  const schedule = [];
  let contractTotalCents = 0;
  for (let yr = 1; yr <= years; yr++) {
    if (yr > 1) {
      annualCents = Math.round((annualCents * (10000 + Math.max(0, escalationBps))) / 10000);
    }
    contractTotalCents += annualCents;
    schedule.push({ year: yr, annualCents });
  }
  return {
    planId: snap.planId,
    years,
    contractTotalCents,
    schedule,
  };
}

export function partitionInvoicesByAgingBucket(invoices, asOfSec) {
  const buckets = {
    current: { count: 0, cents: 0 },
    days30: { count: 0, cents: 0 },
    days60: { count: 0, cents: 0 },
    days90Plus: { count: 0, cents: 0 },
  };
  for (const inv of invoices) {
    if (!inv || inv.paid === true || !Number.isFinite(inv.dueAtSec)) continue;
    const dueCents = Math.max(0, Math.trunc(Number(inv.balanceDueCents) || 0));
    if (dueCents === 0) continue;
    const overdueDays = Math.floor((asOfSec - inv.dueAtSec) / 86400);
    const key = overdueDays <= 0
      ? 'current'
      : overdueDays <= 30
        ? 'days30'
        : overdueDays <= 60
          ? 'days60'
          : 'days90Plus';
    buckets[key].count += 1;
    buckets[key].cents += dueCents;
  }
  return buckets;
}

export function allocatePaymentAcrossOpenInvoices(paymentCents, openInvoices) {
  if (!Number.isInteger(paymentCents) || paymentCents < 0) {
    throw new RangeError('paymentCents must be a non-negative integer');
  }
  const ordered = [...openInvoices]
    .filter(inv => inv && Number.isInteger(inv.balanceDueCents) && inv.balanceDueCents > 0)
    .sort((a, b) => a.dueAtSec - b.dueAtSec || String(a.invoiceId).localeCompare(String(b.invoiceId)));

  let remaining = paymentCents;
  const applications = [];
  for (const inv of ordered) {
    if (remaining <= 0) break;
    const applied = Math.min(remaining, inv.balanceDueCents);
    remaining -= applied;
    applications.push({
      invoiceId: inv.invoiceId,
      appliedCents: applied,
      remainingInvoiceBalanceCents: inv.balanceDueCents - applied,
    });
  }
  return {
    paymentCents,
    appliedTotalCents: paymentCents - remaining,
    unappliedCreditCents: remaining,
    applications,
  };
}

export function computeTierMigrationPreview(currentPlanId, candidatePlanIds, activeSeats) {
  const current = getPreviewPlanSnapshot(currentPlanId);
  if (!current) throw new Error('Unknown currentPlanId');
  const curExtra = Math.max(0, Math.trunc(activeSeats) - current.includedSeats);
  const curMonthly = current.pricing.baseCents + curExtra * current.pricing.seatCents;
  const comparisons = [];

  for (const candId of candidatePlanIds) {
    const cand = getPreviewPlanSnapshot(candId);
    if (!cand) continue;
    const candExtra = Math.max(0, Math.trunc(activeSeats) - cand.includedSeats);
    const candMonthly = cand.pricing.baseCents + candExtra * cand.pricing.seatCents;
    comparisons.push({
      planId: cand.planId,
      direction: cand.tierRank > current.tierRank ? 'upgrade' : cand.tierRank < current.tierRank ? 'downgrade' : 'lateral',
      monthlyCents: candMonthly,
      monthlyDeltaCents: candMonthly - curMonthly,
    });
  }
  return { currentPlanId: current.planId, currentMonthlyCents: curMonthly, comparisons };
}

export function validateBillingWebhookBatch(events, maxSkewSec = 300, referenceSec = 0) {
  const accepted = [];
  const rejected = [];
  const seenIds = new Set();

  for (const ev of events) {
    if (!ev || typeof ev.eventId !== 'string' || !ev.eventId.trim()) {
      rejected.push({ eventId: null, reason: 'missing_id' });
      continue;
    }
    const id = ev.eventId.trim();
    if (seenIds.has(id)) {
      rejected.push({ eventId: id, reason: 'duplicate' });
      continue;
    }
    seenIds.add(id);
    if (!Number.isFinite(ev.emittedAtSec) || Math.abs(ev.emittedAtSec - referenceSec) > maxSkewSec) {
      rejected.push({ eventId: id, reason: 'clock_skew' });
      continue;
    }
    accepted.push(id);
  }
  return { accepted, rejected };
}`;

  if (variant === 'bug-pre') {
    return `${header}

export function settleMidCyclePlanChange(accountId, currentPlanId, targetPlanId, seatCount, elapsedSec, cycleSec = DEFAULT_CYCLE_SEC, regionCode = null) {
  const id = normalizeAccountId(accountId);
  const cur = resolvePlanTierRecord(currentPlanId);
  const tgt = resolvePlanTierRecord(targetPlanId);
  const remainingSec = Math.max(0, cycleSec - elapsedSec);
  const deltaBase = tgt.pricing.baseCents - cur.pricing.baseCents;
  const proratedCents = Math.round((deltaBase * remainingSec) / cycleSec);
  return { accountId: id, seatCount, proratedCents };
}

export function issueCancellationCreditNote(accountId, invoice, cancelAtSec, noteId) {
  const id = normalizeAccountId(accountId);
  return { accountId: id, noteId, issuedCents: 0, invoiceId: invoice?.invoiceId ?? null };
}
`;
  }

  if (variant === 'bug-post') {
    return `${header}

export function settleMidCyclePlanChange(accountId, currentPlanId, targetPlanId, seatCount, elapsedSec, cycleSec = DEFAULT_CYCLE_SEC, regionCode = null) {
  const id = normalizeAccountId(accountId);
  if (!Number.isInteger(seatCount) || seatCount < 1) {
    throw new RangeError('seatCount must be a positive integer');
  }
  if (!Number.isFinite(cycleSec) || cycleSec <= 0) {
    throw new RangeError('cycleSec must be positive');
  }
  if (!Number.isFinite(elapsedSec) || elapsedSec < 0 || elapsedSec > cycleSec) {
    throw new RangeError('elapsedSec out of cycle bounds');
  }
  if (dunningHolds.has(id)) {
    throw new Error('Account has an active dunning hold');
  }

  const curPlan = applyRegionalPricingMultiplier(resolvePlanTierRecord(currentPlanId), regionCode);
  const tgtPlan = applyRegionalPricingMultiplier(resolvePlanTierRecord(targetPlanId), regionCode);

  const curExtra = Math.max(0, seatCount - curPlan.includedSeats);
  const tgtExtra = Math.max(0, seatCount - tgtPlan.includedSeats);
  const curFullCents = curPlan.pricing.baseCents + curExtra * curPlan.pricing.seatCents;
  const tgtFullCents = tgtPlan.pricing.baseCents + tgtExtra * tgtPlan.pricing.seatCents;

  const remainingSec = cycleSec - elapsedSec;
  const unusedCreditCents = Math.floor((curFullCents * remainingSec) / cycleSec);
  const replacementChargeCents = Math.floor((tgtFullCents * remainingSec) / cycleSec);
  const netDeltaCents = replacementChargeCents - unusedCreditCents;

  return {
    accountId: id,
    fromPlan: curPlan.planId,
    toPlan: tgtPlan.planId,
    seatCount,
    remainingSec,
    unusedCreditCents,
    replacementChargeCents,
    netDeltaCents,
  };
}

export function issueCancellationCreditNote(accountId, invoice, cancelAtSec, noteId) {
  const id = normalizeAccountId(accountId);
  return { accountId: id, noteId, issuedCents: 0, invoiceId: invoice?.invoiceId ?? null };
}
`;
  }

  if (variant === 'ok-pre') {
    return `${header}

export function settleMidCyclePlanChange(accountId, currentPlanId, targetPlanId, seatCount, elapsedSec, cycleSec = DEFAULT_CYCLE_SEC) {
  const id = normalizeAccountId(accountId);
  return { accountId: id, currentPlanId, targetPlanId, seatCount, remainingSec: cycleSec - elapsedSec };
}

export function issueCancellationCreditNote(accountId, invoice, cancelAtSec, noteId) {
  const id = normalizeAccountId(accountId);
  const unused = Math.max(0, invoice.cycleEndSec - cancelAtSec);
  const span = invoice.cycleEndSec - invoice.cycleStartSec;
  const issuedCents = Math.floor((invoice.grossCents * unused) / span);
  return { accountId: id, invoiceId: invoice.invoiceId, noteId, issuedCents };
}
`;
  }

  // variant === 'ok-post'
  return `${header}

export function settleMidCyclePlanChange(accountId, currentPlanId, targetPlanId, seatCount, elapsedSec, cycleSec = DEFAULT_CYCLE_SEC) {
  const id = normalizeAccountId(accountId);
  return { accountId: id, currentPlanId, targetPlanId, seatCount, remainingSec: cycleSec - elapsedSec };
}

export function issueCancellationCreditNote(accountId, invoice, cancelAtSec, noteId) {
  const id = normalizeAccountId(accountId);
  const cleanNoteId = typeof noteId === 'string' ? noteId.trim() : '';
  if (!cleanNoteId) {
    throw new TypeError('noteId must be a non-empty string');
  }
  if (!invoice || typeof invoice.invoiceId !== 'string' || !invoice.invoiceId.trim()) {
    throw new TypeError('invoice.invoiceId required');
  }
  const startSec = invoice.cycleStartSec;
  const endSec = invoice.cycleEndSec;
  if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || endSec <= startSec) {
    throw new RangeError('Invalid invoice cycle bounds');
  }
  if (!Number.isFinite(cancelAtSec)) {
    throw new RangeError('cancelAtSec must be finite');
  }

  const invId = invoice.invoiceId.trim();
  const cycleSec = endSec - startSec;
  const clampedCancelSec = Math.max(startSec, Math.min(endSec, cancelAtSec));
  const unusedSec = endSec - clampedCancelSec;

  const bounds = computeInvoiceRefundBounds({ ...invoice, invoiceId: invId });
  const rawProratedCents = Math.floor((bounds.netBasisCents * unusedSec) / cycleSec);
  const settled = finalizeCreditIssuance(invId, cleanNoteId, rawProratedCents, bounds.remainingCapCents);

  return {
    accountId: id,
    invoiceId: invId,
    noteId: cleanNoteId,
    unusedSec,
    netBasisCents: bounds.netBasisCents,
    issuedCents: settled.issuedCents,
    cumulativeCreditedCents: settled.cumulativeCreditedCents,
  };
}
`;
}

export function buildLeaseModule(variant) {
  const header = `const MIN_TTL_MS = 100;
const MAX_TTL_MS = 300000;
const HEARTBEAT_SLACK_MS = 250;
const MAX_WAITERS_PER_KEY = 32;

const leaseRegistry = new Map();
const expiryIndex = new Map();
const revokedPrincipals = new Set();
const waiterQueues = new Map();
const auditTransitionCounts = new Map();
let fenceSequence = 1000;

function normalizeResourceKey(resourceKey) {
  if (typeof resourceKey !== 'string') throw new TypeError('resourceKey must be string');
  const key = resourceKey.trim();
  if (!key || !/^[A-Za-z0-9:/._-]+$/.test(key)) {
    throw new TypeError('Invalid resourceKey');
  }
  return key;
}

function normalizePrincipalId(principalId) {
  if (typeof principalId !== 'string') throw new TypeError('principalId must be string');
  const id = principalId.trim().toLowerCase();
  if (!id || !/^[a-z0-9._@-]+$/.test(id)) {
    throw new TypeError('Invalid principalId');
  }
  return id;
}

function validateTtlWindow(ttlMs, nowMs) {
  if (!Number.isFinite(nowMs) || nowMs < 0) {
    throw new RangeError('nowMs must be non-negative');
  }
  if (!Number.isInteger(ttlMs) || ttlMs < MIN_TTL_MS || ttlMs > MAX_TTL_MS) {
    throw new RangeError('ttlMs out of allowed range');
  }
}

export function acquireResourceLease(resourceKey, holderId, ttlMs, nowMs) {
  const resKey = normalizeResourceKey(resourceKey);
  const holder = normalizePrincipalId(holderId);
  validateTtlWindow(ttlMs, nowMs);
  if (revokedPrincipals.has(holder)) {
    throw new Error('Principal is revoked: ' + holder);
  }
  const existing = leaseRegistry.get(resKey);
  if (existing && existing.expiresAtMs > nowMs) {
    return { acquired: false, currentHolder: existing.holder, expiresAtMs: existing.expiresAtMs };
  }
  fenceSequence += 1;
  const record = {
    resourceKey: resKey,
    holder,
    fenceToken: fenceSequence,
    acquiredAtMs: nowMs,
    expiresAtMs: nowMs + ttlMs,
    renewals: 0,
  };
  leaseRegistry.set(resKey, record);
  expiryIndex.set(resKey, record.expiresAtMs);
  return { acquired: true, ...record };
}

export function sweepExpiredLeases(nowMs) {
  if (!Number.isFinite(nowMs)) throw new RangeError('nowMs must be finite');
  const evicted = [];
  for (const [resKey, indexedExpiryMs] of expiryIndex.entries()) {
    if (indexedExpiryMs <= nowMs) {
      expiryIndex.delete(resKey);
      leaseRegistry.delete(resKey);
      evicted.push(resKey);
    }
  }
  evicted.sort();
  return evicted;
}

export function revokePrincipalAccess(principalId) {
  const holder = normalizePrincipalId(principalId);
  revokedPrincipals.add(holder);
  let terminated = 0;
  for (const [resKey, rec] of leaseRegistry.entries()) {
    if (rec.holder === holder) {
      leaseRegistry.delete(resKey);
      expiryIndex.delete(resKey);
      terminated += 1;
    }
  }
  return terminated;
}

export function reinstatePrincipalAccess(principalId) {
  return revokedPrincipals.delete(normalizePrincipalId(principalId));
}

function validateHandoffTarget(targetHolderId) {
  const target = normalizePrincipalId(targetHolderId);
  if (revokedPrincipals.has(target)) {
    throw new Error('Target principal is revoked');
  }
  return target;
}

function commitLeaseRecord(resKey, record) {
  leaseRegistry.set(resKey, record);
  expiryIndex.set(resKey, record.expiresAtMs);
  return { ...record };
}

export function releaseResourceLease(resourceKey, holderId, fenceToken) {
  const resKey = normalizeResourceKey(resourceKey);
  const holder = normalizePrincipalId(holderId);
  const cur = leaseRegistry.get(resKey);
  if (!cur || cur.holder !== holder || cur.fenceToken !== fenceToken) {
    return false;
  }
  leaseRegistry.delete(resKey);
  expiryIndex.delete(resKey);
  return true;
}

export function enqueueLeaseWaiter(resourceKey, principalId, requestedTtlMs, enqueuedAtMs) {
  const resKey = normalizeResourceKey(resourceKey);
  const waiter = normalizePrincipalId(principalId);
  validateTtlWindow(requestedTtlMs, enqueuedAtMs);
  const queue = waiterQueues.get(resKey) ?? [];
  if (queue.some(w => w.principal === waiter)) {
    return { queued: false, position: queue.findIndex(w => w.principal === waiter) + 1 };
  }
  if (queue.length >= MAX_WAITERS_PER_KEY) {
    return { queued: false, reason: 'queue_full' };
  }
  queue.push({ principal: waiter, requestedTtlMs, enqueuedAtMs });
  waiterQueues.set(resKey, queue);
  return { queued: true, position: queue.length };
}

export function popNextEligibleWaiter(resourceKey) {
  const resKey = normalizeResourceKey(resourceKey);
  const queue = waiterQueues.get(resKey) ?? [];
  while (queue.length > 0) {
    const candidate = queue.shift();
    if (!revokedPrincipals.has(candidate.principal)) {
      if (queue.length === 0) waiterQueues.delete(resKey);
      return candidate;
    }
  }
  waiterQueues.delete(resKey);
  return null;
}

export function verifyFencedWriteToken(resourceKey, fenceToken, nowMs) {
  const resKey = normalizeResourceKey(resourceKey);
  const cur = leaseRegistry.get(resKey);
  if (!cur) return { valid: false, reason: 'missing_lease' };
  if (cur.expiresAtMs + HEARTBEAT_SLACK_MS <= nowMs) return { valid: false, reason: 'expired' };
  if (cur.fenceToken !== fenceToken) return { valid: false, reason: 'stale_fence' };
  return { valid: true, holder: cur.holder, expiresAtMs: cur.expiresAtMs };
}

export function recordLeaseAuditEvent(namespace, eventKind) {
  const ns = String(namespace ?? 'default').trim();
  const row = auditTransitionCounts.get(ns) ?? { acquired: 0, renewed: 0, handoff: 0, evicted: 0 };
  if (Object.hasOwn(row, eventKind)) row[eventKind] += 1;
  auditTransitionCounts.set(ns, row);
  return { ...row };
}

export function resetLeaseAuditEvents(namespace) {
  return auditTransitionCounts.delete(String(namespace ?? 'default').trim());
}

export function summarizePrincipalHoldings(principalId, nowMs) {
  const holder = normalizePrincipalId(principalId);
  const active = [];
  for (const rec of leaseRegistry.values()) {
    if (rec.holder === holder && rec.expiresAtMs > nowMs) {
      active.push({
        resourceKey: rec.resourceKey,
        fenceToken: rec.fenceToken,
        remainingMs: rec.expiresAtMs - nowMs,
      });
    }
  }
  active.sort((a, b) => a.remainingMs - b.remainingMs);
  return { holder, count: active.length, leases: active };
}

export function inspectResourceContentionSnapshot(resourceKeys, nowMs) {
  const rows = [];
  for (const rawKey of resourceKeys) {
    const resKey = normalizeResourceKey(rawKey);
    const lease = leaseRegistry.get(resKey);
    const waiters = waiterQueues.get(resKey)?.length ?? 0;
    const isHeld = Boolean(lease && lease.expiresAtMs > nowMs);
    rows.push({
      resourceKey: resKey,
      held: isHeld,
      holder: isHeld ? lease.holder : null,
      waiters,
    });
  }
  return rows;
}

export function promoteNextWaiterIfFree(resourceKey, nowMs) {
  const resKey = normalizeResourceKey(resourceKey);
  const cur = leaseRegistry.get(resKey);
  if (cur && cur.expiresAtMs > nowMs) {
    return { promoted: false, reason: 'still_held', holder: cur.holder };
  }
  const nextWaiter = popNextEligibleWaiter(resKey);
  if (!nextWaiter) {
    return { promoted: false, reason: 'no_waiters', holder: null };
  }
  const outcome = acquireResourceLease(resKey, nextWaiter.principal, nextWaiter.requestedTtlMs, nowMs);
  return {
    promoted: outcome.acquired,
    holder: outcome.acquired ? outcome.holder : null,
    fenceToken: outcome.acquired ? outcome.fenceToken : null,
    expiresAtMs: outcome.expiresAtMs ?? null,
  };
}

export function pruneStaleWaiters(resourceKey, maxWaitAgeMs, nowMs) {
  const resKey = normalizeResourceKey(resourceKey);
  const queue = waiterQueues.get(resKey);
  if (!queue || queue.length === 0) return 0;
  const survivors = [];
  let dropped = 0;
  for (const entry of queue) {
    if (revokedPrincipals.has(entry.principal) || nowMs - entry.enqueuedAtMs > maxWaitAgeMs) {
      dropped += 1;
    } else {
      survivors.push(entry);
    }
  }
  if (survivors.length === 0) waiterQueues.delete(resKey);
  else waiterQueues.set(resKey, survivors);
  return dropped;
}

export function computeShardQuorumStatus(shardKeys, holderId, nowMs) {
  const holder = normalizePrincipalId(holderId);
  if (!Array.isArray(shardKeys) || shardKeys.length === 0) {
    throw new RangeError('shardKeys must be a non-empty array');
  }
  const needed = Math.floor(shardKeys.length / 2) + 1;
  const heldShards = [];
  let minRemainingMs = Infinity;

  for (const rawKey of shardKeys) {
    const resKey = normalizeResourceKey(rawKey);
    const rec = leaseRegistry.get(resKey);
    if (rec && rec.holder === holder && rec.expiresAtMs > nowMs) {
      heldShards.push(resKey);
      minRemainingMs = Math.min(minRemainingMs, rec.expiresAtMs - nowMs);
    }
  }

  return {
    holder,
    totalShards: shardKeys.length,
    quorumNeeded: needed,
    heldCount: heldShards.length,
    hasQuorum: heldShards.length >= needed,
    safeHorizonMs: heldShards.length >= needed ? minRemainingMs : 0,
  };
}

export function planRenewalSchedule(principalId, safetyMarginMs, nowMs) {
  const holdings = summarizePrincipalHoldings(principalId, nowMs);
  const margin = Math.max(50, Math.trunc(safetyMarginMs));
  const actions = [];
  for (const item of holdings.leases) {
    const renewAtMs = nowMs + Math.max(0, item.remainingMs - margin);
    actions.push({
      resourceKey: item.resourceKey,
      fenceToken: item.fenceToken,
      renewAtMs,
      urgent: item.remainingMs <= margin,
    });
  }
  return actions;
}

export function validateFencingSequenceMonotonicity(observedLog) {
  const byResource = new Map();
  const violations = [];
  for (let i = 0; i < observedLog.length; i++) {
    const entry = observedLog[i];
    if (!entry || typeof entry.resourceKey !== 'string') continue;
    const prevFence = byResource.get(entry.resourceKey) ?? -Infinity;
    if (entry.fenceToken <= prevFence) {
      violations.push({ index: i, resourceKey: entry.resourceKey, prevFence, gotFence: entry.fenceToken });
    } else {
      byResource.set(entry.resourceKey, entry.fenceToken);
    }
  }
  return { monotonic: violations.length === 0, violations };
}

export function groupLeasesByPrefix(prefixSeparator = ':', nowMs = 0) {
  const summary = {};
  for (const rec of leaseRegistry.values()) {
    if (rec.expiresAtMs <= nowMs) continue;
    const sepIdx = rec.resourceKey.indexOf(prefixSeparator);
    const group = sepIdx === -1 ? 'ungrouped' : rec.resourceKey.slice(0, sepIdx);
    if (!Object.hasOwn(summary, group)) {
      summary[group] = { activeCount: 0, renewalsSum: 0 };
    }
    summary[group].activeCount += 1;
    summary[group].renewalsSum += rec.renewals;
  }
  return summary;
}`;

  if (variant === 'bug-pre') {
    return `${header}

export function renewResourceLease(resourceKey, holderId, fenceToken, ttlMs, nowMs) {
  const resKey = normalizeResourceKey(resourceKey);
  const cur = leaseRegistry.get(resKey);
  if (!cur) return null;
  cur.expiresAtMs = nowMs + ttlMs;
  return cur;
}

export function handoffResourceLease(resourceKey, fromHolderId, toHolderId, fenceToken, ttlMs, nowMs) {
  return { resourceKey, fromHolderId, toHolderId, fenceToken, ttlMs, nowMs };
}
`;
  }

  if (variant === 'bug-post') {
    return `${header}

export function renewResourceLease(resourceKey, holderId, fenceToken, ttlMs, nowMs) {
  const resKey = normalizeResourceKey(resourceKey);
  const holder = normalizePrincipalId(holderId);
  validateTtlWindow(ttlMs, nowMs);

  if (!Number.isInteger(fenceToken) || fenceToken <= 0) {
    throw new RangeError('fenceToken must be a positive integer');
  }
  if (revokedPrincipals.has(holder)) {
    throw new Error('Principal is revoked: ' + holder);
  }

  const existing = leaseRegistry.get(resKey);
  if (!existing || existing.expiresAtMs <= nowMs) {
    return { renewed: false, reason: 'not_active' };
  }
  if (existing.holder !== holder || existing.fenceToken !== fenceToken) {
    return { renewed: false, reason: 'ownership_mismatch' };
  }

  const updated = {
    ...existing,
    expiresAtMs: nowMs + ttlMs,
    renewals: existing.renewals + 1,
  };
  leaseRegistry.set(resKey, updated);

  return {
    renewed: true,
    resourceKey: resKey,
    holder: updated.holder,
    fenceToken: updated.fenceToken,
    expiresAtMs: updated.expiresAtMs,
    renewals: updated.renewals,
  };
}

export function handoffResourceLease(resourceKey, fromHolderId, toHolderId, fenceToken, ttlMs, nowMs) {
  return { resourceKey, fromHolderId, toHolderId, fenceToken, ttlMs, nowMs };
}
`;
  }

  if (variant === 'ok-pre') {
    return `${header}

export function renewResourceLease(resourceKey, holderId, fenceToken, ttlMs, nowMs) {
  return { resourceKey, holderId, fenceToken, ttlMs, nowMs };
}

export function handoffResourceLease(resourceKey, fromHolderId, toHolderId, fenceToken, ttlMs, nowMs) {
  const resKey = normalizeResourceKey(resourceKey);
  const cur = leaseRegistry.get(resKey);
  if (!cur) return { transferred: false };
  return { transferred: true, resourceKey: resKey };
}
`;
  }

  // variant === 'ok-post'
  return `${header}

export function renewResourceLease(resourceKey, holderId, fenceToken, ttlMs, nowMs) {
  return { resourceKey, holderId, fenceToken, ttlMs, nowMs };
}

export function handoffResourceLease(resourceKey, fromHolderId, toHolderId, fenceToken, ttlMs, nowMs) {
  const resKey = normalizeResourceKey(resourceKey);
  const fromHolder = normalizePrincipalId(fromHolderId);
  const toHolder = validateHandoffTarget(toHolderId);
  validateTtlWindow(ttlMs, nowMs);

  if (!Number.isInteger(fenceToken) || fenceToken <= 0) {
    throw new RangeError('fenceToken must be a positive integer');
  }
  if (fromHolder === toHolder) {
    throw new Error('Cannot handoff lease to the same holder');
  }

  const existing = leaseRegistry.get(resKey);
  if (!existing || existing.expiresAtMs <= nowMs) {
    return { transferred: false, reason: 'not_active' };
  }
  if (existing.holder !== fromHolder || existing.fenceToken !== fenceToken) {
    return { transferred: false, reason: 'ownership_mismatch' };
  }

  fenceSequence += 1;
  const nextRecord = {
    resourceKey: resKey,
    holder: toHolder,
    fenceToken: fenceSequence,
    acquiredAtMs: nowMs,
    expiresAtMs: nowMs + ttlMs,
    renewals: 0,
  };
  const committed = commitLeaseRecord(resKey, nextRecord);

  return {
    transferred: true,
    resourceKey: resKey,
    previousHolder: fromHolder,
    holder: committed.holder,
    fenceToken: committed.fenceToken,
    expiresAtMs: committed.expiresAtMs,
  };
}
`;
}

export function buildRoutingModule(variant) {
  const header = `const MAX_RING_SLOTS = 10000;
const DEFAULT_COOLDOWN_MS = 30000;
const MAX_CANARY_PCT = 50;
const LATENCY_PENALTY_THRESHOLD_MS = 250;

const circuitTrips = new Map();
const stickySessionMap = new Map();
const regionWeights = new Map();
const routeTelemetry = new Map();

function normalizeServiceId(serviceId) {
  if (typeof serviceId !== 'string') throw new TypeError('serviceId must be string');
  const id = serviceId.trim().toLowerCase();
  if (!id || !/^[a-z0-9._-]+$/.test(id)) throw new TypeError('Invalid serviceId');
  return id;
}

export function tripBackendCircuit(serviceId, backendId, nowMs, cooldownMs = DEFAULT_COOLDOWN_MS) {
  const svc = normalizeServiceId(serviceId);
  const bId = String(backendId ?? '').trim();
  if (!bId) throw new TypeError('backendId required');
  const untilMs = nowMs + Math.max(1000, cooldownMs);
  circuitTrips.set(\`\${svc}/\${bId}\`, untilMs);
  return untilMs;
}

export function clearBackendCircuit(serviceId, backendId) {
  const svc = normalizeServiceId(serviceId);
  return circuitTrips.delete(\`\${svc}/\${String(backendId ?? '').trim()}\`);
}

function isBackendCircuitOpen(svc, backendId, nowMs) {
  const key = \`\${svc}/\${backendId}\`;
  const untilMs = circuitTrips.get(key);
  if (untilMs === undefined) return false;
  if (nowMs >= untilMs) {
    circuitTrips.delete(key);
    return false;
  }
  return true;
}

function computeWeightedSlotShare(totalSlots, weight, totalWeight) {
  if (totalSlots <= 0 || weight <= 0 || totalWeight <= 0) return 0;
  return Math.round((totalSlots * weight) / totalWeight);
}

function apportionFloorShares(distributableSlots, backends) {
  if (distributableSlots <= 0 || backends.length === 0) {
    return { allocations: [], remainder: Math.max(0, distributableSlots) };
  }
  let weightSum = 0;
  for (const b of backends) weightSum += b.weight;
  let assigned = 0;
  const allocations = [];
  for (const b of backends) {
    const slots = Math.floor((distributableSlots * b.weight) / weightSum);
    assigned += slots;
    allocations.push({ backendId: b.backendId, weight: b.weight, slots });
  }
  return {
    allocations,
    remainder: distributableSlots - assigned,
  };
}

export function bindStickySession(serviceId, sessionHash, backendId, expiresAtMs) {
  const svc = normalizeServiceId(serviceId);
  stickySessionMap.set(\`\${svc}:\${sessionHash}\`, { backendId, expiresAtMs });
  return true;
}

export function resolveStickyBackend(serviceId, sessionHash, nowMs) {
  const svc = normalizeServiceId(serviceId);
  const key = \`\${svc}:\${sessionHash}\`;
  const rec = stickySessionMap.get(key);
  if (!rec) return null;
  if (rec.expiresAtMs <= nowMs) {
    stickySessionMap.delete(key);
    return null;
  }
  if (isBackendCircuitOpen(svc, rec.backendId, nowMs)) {
    return null;
  }
  return rec.backendId;
}

export function purgeExpiredStickySessions(nowMs) {
  let removed = 0;
  for (const [k, rec] of stickySessionMap.entries()) {
    if (rec.expiresAtMs <= nowMs) {
      stickySessionMap.delete(k);
      removed += 1;
    }
  }
  return removed;
}

export function configureRegionAffinity(regionCode, boostMultiplier) {
  const code = String(regionCode ?? '').trim().toLowerCase();
  if (!code || !Number.isFinite(boostMultiplier) || boostMultiplier <= 0) {
    throw new RangeError('Invalid affinity configuration');
  }
  regionWeights.set(code, boostMultiplier);
  return boostMultiplier;
}

export function applyLatencyDegradation(weight, p95LatencyMs) {
  if (!Number.isFinite(p95LatencyMs) || p95LatencyMs <= LATENCY_PENALTY_THRESHOLD_MS) {
    return weight;
  }
  const overRatio = Math.min(0.75, (p95LatencyMs - LATENCY_PENALTY_THRESHOLD_MS) / 1000);
  return Math.max(1, Math.floor(weight * (1 - overRatio)));
}

export function recordRouteDispatchBatch(serviceId, dispatchedCount, errorCount) {
  const svc = normalizeServiceId(serviceId);
  const cur = routeTelemetry.get(svc) ?? { dispatched: 0, errors: 0 };
  const next = {
    dispatched: cur.dispatched + Math.max(0, dispatchedCount),
    errors: cur.errors + Math.max(0, errorCount),
  };
  routeTelemetry.set(svc, next);
  return next;
}

export function resetRouteTelemetry(serviceId) {
  return routeTelemetry.delete(normalizeServiceId(serviceId));
}

export function buildConsistentHashRing(allocations) {
  const ring = [];
  for (const entry of allocations) {
    for (let i = 0; i < entry.slots; i++) {
      ring.push(entry.backendId);
    }
  }
  return ring;
}

export function lookupConsistentRingSlot(ring, requestHashInt) {
  if (!Array.isArray(ring) || ring.length === 0) return null;
  const idx = Math.abs(Math.trunc(requestHashInt)) % ring.length;
  return ring[idx];
}

export function summarizeOpenCircuits(serviceId, nowMs) {
  const svc = normalizeServiceId(serviceId);
  const prefix = \`\${svc}/\`;
  const open = [];
  for (const [k, untilMs] of circuitTrips.entries()) {
    if (!k.startsWith(prefix)) continue;
    if (nowMs >= untilMs) {
      circuitTrips.delete(k);
      continue;
    }
    open.push({ backendId: k.slice(prefix.length), remainingMs: untilMs - nowMs });
  }
  open.sort((a, b) => a.backendId.localeCompare(b.backendId));
  return open;
}

export function evaluateErrorBudgetBurn(serviceId, maxErrorRate = 0.02, minSamples = 50) {
  const svc = normalizeServiceId(serviceId);
  const stats = routeTelemetry.get(svc) ?? { dispatched: 0, errors: 0 };
  if (stats.dispatched < minSamples) {
    return { serviceId: svc, sufficientData: false, observedRate: 0, freezeCanary: false };
  }
  const observedRate = Number((stats.errors / stats.dispatched).toFixed(6));
  return {
    serviceId: svc,
    sufficientData: true,
    observedRate,
    burnMultiple: maxErrorRate > 0 ? Number((observedRate / maxErrorRate).toFixed(4)) : Infinity,
    freezeCanary: observedRate > maxErrorRate,
  };
}

export function computeRegionalBackendWeights(backends, callerRegion) {
  const caller = String(callerRegion ?? '').trim().toLowerCase();
  const boost = regionWeights.get(caller) ?? 1.5;
  const adjusted = [];
  for (const b of backends) {
    if (!b || !b.backendId || b.weight <= 0) continue;
    const sameRegion = caller && String(b.region ?? '').trim().toLowerCase() === caller;
    const raw = sameRegion ? Math.round(b.weight * boost) : b.weight;
    const effectiveWeight = applyLatencyDegradation(raw, b.p95LatencyMs);
    adjusted.push({
      backendId: b.backendId,
      region: b.region ?? null,
      effectiveWeight,
    });
  }
  return adjusted;
}

export function planGradualCanaryRamp(currentPct, targetPct, maxStepPct = 10) {
  const cur = Math.max(0, Math.min(MAX_CANARY_PCT, currentPct));
  const tgt = Math.max(0, Math.min(MAX_CANARY_PCT, targetPct));
  const step = Math.max(1, Math.min(25, maxStepPct));
  const stages = [cur];
  let cursor = cur;
  while (cursor < tgt) {
    cursor = Math.min(tgt, cursor + step);
    stages.push(cursor);
  }
  while (cursor > tgt) {
    cursor = Math.max(tgt, cursor - step);
    stages.push(cursor);
  }
  return stages;
}

export function detectRingSkewImbalance(allocations, totalSlots) {
  if (!Array.isArray(allocations) || allocations.length === 0 || totalSlots <= 0) {
    return { maxShare: 0, minShare: 0, spread: 0, skewed: false };
  }
  let minSlots = Infinity;
  let maxSlots = -Infinity;
  for (const row of allocations) {
    if (row.slots < minSlots) minSlots = row.slots;
    if (row.slots > maxSlots) maxSlots = row.slots;
  }
  const maxShare = Number((maxSlots / totalSlots).toFixed(4));
  const minShare = Number((minSlots / totalSlots).toFixed(4));
  const spread = Number((maxShare - minShare).toFixed(4));
  return { maxShare, minShare, spread, skewed: spread > 0.35 };
}

export function drainBackendPoolGracefully(allocations, drainingBackendIds) {
  const draining = new Set(drainingBackendIds);
  const active = [];
  let freedSlots = 0;
  for (const item of allocations) {
    if (draining.has(item.backendId)) {
      freedSlots += item.slots;
    } else {
      active.push({ ...item });
    }
  }
  if (active.length === 0 || freedSlots === 0) {
    return { allocations: active, unplacedSlots: freedSlots };
  }
  const extra = apportionFloorShares(freedSlots, active);
  const merged = active.map((a, idx) => ({
    backendId: a.backendId,
    weight: a.weight,
    slots: a.slots + extra.allocations[idx].slots,
  }));
  return { allocations: merged, unplacedSlots: extra.remainder };
}

export function buildFailoverPriorityChain(backends, primaryRegion) {
  const primary = String(primaryRegion ?? '').trim().toLowerCase();
  return [...backends]
    .filter(b => b && b.backendId && b.weight > 0)
    .sort((a, b) => {
      const aLocal = String(a.region ?? '').toLowerCase() === primary ? 0 : 1;
      const bLocal = String(b.region ?? '').toLowerCase() === primary ? 0 : 1;
      if (aLocal !== bLocal) return aLocal - bLocal;
      return b.weight - a.weight || String(a.backendId).localeCompare(String(b.backendId));
    })
    .map(b => b.backendId);
}

export function compareRingChurnCount(previousRing, nextRing) {
  if (!Array.isArray(previousRing) || !Array.isArray(nextRing)) {
    throw new TypeError('Rings must be arrays');
  }
  const len = Math.min(previousRing.length, nextRing.length);
  let moved = Math.abs(previousRing.length - nextRing.length);
  for (let i = 0; i < len; i++) {
    if (previousRing[i] !== nextRing[i]) moved += 1;
  }
  const denom = Math.max(1, Math.max(previousRing.length, nextRing.length));
  return {
    movedSlots: moved,
    totalCompared: denom,
    churnRatio: Number((moved / denom).toFixed(4)),
  };
}

export function selectHealthyFallbackBackend(serviceId, backends, nowMs) {
  const svc = normalizeServiceId(serviceId);
  let best = null;
  for (const b of backends) {
    if (!b || !b.backendId || b.isCanary === true) continue;
    if (isBackendCircuitOpen(svc, b.backendId, nowMs)) continue;
    if (!best || b.weight > best.weight) {
      best = b;
    }
  }
  return best ? best.backendId : null;
}`;

  if (variant === 'bug-pre') {
    return `${header}

export function allocateTrafficSlots(serviceId, targets, totalSlots, nowMs) {
  const svc = normalizeServiceId(serviceId);
  return { serviceId: svc, allocations: [], reserveSlots: totalSlots, excludedTripped: 0 };
}

export function rebalanceCanaryRing(serviceId, backends, ringSize, canaryPct, nowMs) {
  const svc = normalizeServiceId(serviceId);
  return { serviceId: svc, canarySlots: 0, stableAllocations: [], unallocatedSlots: ringSize };
}
`;
  }

  if (variant === 'bug-post') {
    return `${header}

export function allocateTrafficSlots(serviceId, targets, totalSlots, nowMs) {
  const svc = normalizeServiceId(serviceId);
  if (!Number.isInteger(totalSlots) || totalSlots <= 0 || totalSlots > MAX_RING_SLOTS) {
    throw new RangeError('totalSlots must be an integer in 1..' + MAX_RING_SLOTS);
  }
  if (!Array.isArray(targets)) {
    throw new TypeError('targets must be an array');
  }
  if (!Number.isFinite(nowMs) || nowMs < 0) {
    throw new RangeError('nowMs must be non-negative');
  }

  const healthy = [];
  const seen = new Set();
  let excludedTripped = 0;

  for (const item of targets) {
    if (!item || typeof item.backendId !== 'string' || !item.backendId.trim()) continue;
    const backendId = item.backendId.trim();
    if (seen.has(backendId)) continue;
    seen.add(backendId);

    const weight = Math.trunc(Number(item.weight) || 0);
    if (weight <= 0) continue;

    if (isBackendCircuitOpen(svc, backendId, nowMs)) {
      excludedTripped += 1;
      continue;
    }
    healthy.push({ backendId, weight });
  }

  if (healthy.length === 0) {
    return {
      serviceId: svc,
      allocations: [],
      reserveSlots: totalSlots,
      excludedTripped,
    };
  }

  healthy.sort((a, b) => a.backendId.localeCompare(b.backendId));
  let totalWeight = 0;
  for (const h of healthy) totalWeight += h.weight;

  let assignedSum = 0;
  const allocations = [];
  for (const h of healthy) {
    const slots = computeWeightedSlotShare(totalSlots, h.weight, totalWeight);
    assignedSum += slots;
    allocations.push({ backendId: h.backendId, weight: h.weight, slots });
  }

  const reserveSlots = Math.max(0, totalSlots - assignedSum);
  return {
    serviceId: svc,
    allocations,
    reserveSlots,
    excludedTripped,
  };
}

export function rebalanceCanaryRing(serviceId, backends, ringSize, canaryPct, nowMs) {
  const svc = normalizeServiceId(serviceId);
  return { serviceId: svc, canarySlots: 0, stableAllocations: [], unallocatedSlots: ringSize };
}
`;
  }

  if (variant === 'ok-pre') {
    return `${header}

export function allocateTrafficSlots(serviceId, targets, totalSlots, nowMs) {
  const svc = normalizeServiceId(serviceId);
  return { serviceId: svc, allocations: [], reserveSlots: totalSlots, excludedTripped: 0 };
}

export function rebalanceCanaryRing(serviceId, backends, ringSize, canaryPct, nowMs) {
  const svc = normalizeServiceId(serviceId);
  const canarySlots = Math.floor((ringSize * canaryPct) / 100);
  return { serviceId: svc, canarySlots, stableAllocations: [], unallocatedSlots: ringSize - canarySlots };
}
`;
  }

  // variant === 'ok-post'
  return `${header}

export function allocateTrafficSlots(serviceId, targets, totalSlots, nowMs) {
  const svc = normalizeServiceId(serviceId);
  return { serviceId: svc, allocations: [], reserveSlots: totalSlots, excludedTripped: 0 };
}

export function rebalanceCanaryRing(serviceId, backends, ringSize, canaryPct, nowMs) {
  const svc = normalizeServiceId(serviceId);
  if (!Number.isInteger(ringSize) || ringSize <= 0 || ringSize > MAX_RING_SLOTS) {
    throw new RangeError('ringSize out of bounds');
  }
  if (!Number.isFinite(canaryPct) || canaryPct < 0) {
    throw new RangeError('canaryPct must be non-negative');
  }
  if (!Array.isArray(backends)) {
    throw new TypeError('backends must be an array');
  }
  if (!Number.isFinite(nowMs) || nowMs < 0) {
    throw new RangeError('nowMs must be non-negative');
  }

  const seen = new Set();
  const stableHealthy = [];
  let canaryHealthy = false;

  for (const b of backends) {
    if (!b || typeof b.backendId !== 'string' || !b.backendId.trim()) continue;
    const id = b.backendId.trim();
    if (seen.has(id)) continue;
    seen.add(id);

    if (isBackendCircuitOpen(svc, id, nowMs)) continue;

    if (b.isCanary === true) {
      canaryHealthy = true;
      continue;
    }

    const weight = Math.trunc(Number(b.weight) || 0);
    if (weight > 0) {
      stableHealthy.push({ backendId: id, weight });
    }
  }

  stableHealthy.sort((a, b) => a.backendId.localeCompare(b.backendId));

  const effectivePct = Math.min(MAX_CANARY_PCT, canaryPct);
  const canarySlots = canaryHealthy ? Math.floor((ringSize * effectivePct) / 100) : 0;
  const stablePool = ringSize - canarySlots;

  const { allocations, remainder } = apportionFloorShares(stablePool, stableHealthy);

  return {
    serviceId: svc,
    canarySlots,
    stableAllocations: allocations,
    unallocatedSlots: remainder,
  };
}
`;
}
