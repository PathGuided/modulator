import { buildFisheyeRepositoryTask } from './task-builder.mjs';

export const TASKS_PART1 = [
  buildFisheyeRepositoryTask({
    id: 'cloud-gpu-spot-preemption-billing',
    slug: 'gpu-spot',
    title: 'Cloud GPU Spot Preemption Credit & Minimum Billable Slice Drift',
    policySource: `export const INSTANCE_RATE_CENTS_PER_MIN = {
  a10g: 4,
  l40s: 9,
  h100: 28,
};
export const DEFAULT_MIN_BILLABLE_MINS = 5;
export const PREEMPTION_REBATE_BPS = 3500;
export const DEFAULT_JOB_CAP_CENTS = 90000;

export function lookupGpuRate(tier) {
  return INSTANCE_RATE_CENTS_PER_MIN[tier] ?? INSTANCE_RATE_CENTS_PER_MIN.a10g;
}`,
    canonicalHelperName: 'computeCanonicalSpotCharge',
    canonicalHelperSource: `function computeCanonicalSpotCharge(ranMinutes, preempted, profile, effectiveOpts) {
  assertSafeInt(ranMinutes, 'ranMinutes');
  if (ranMinutes <= 0) return { billableMins: 0, netAmount: 0 };
  if (effectiveOpts.freeSpotTrial || (profile && profile.exempt)) {
    return { billableMins: 0, netAmount: 0 };
  }
  if (preempted && ranMinutes < effectiveOpts.minBillableMins) {
    return { billableMins: 0, netAmount: 0 };
  }
  const tier = effectiveOpts.gpuTier || (profile ? profile.tier : 'a10g');
  const billableMins = Math.max(ranMinutes, effectiveOpts.minBillableMins);
  const gross = billableMins * policy.lookupGpuRate(tier);
  const rebate = preempted ? Math.floor((gross * effectiveOpts.preemptionRebateBps) / 10000) : 0;
  const afterRebate = Math.max(0, gross - rebate);
  const cap = Number.isInteger(effectiveOpts.jobCapCents)
    ? effectiveOpts.jobCapCents
    : profile && Number.isInteger(profile.customCap)
      ? profile.customCap
      : policy.DEFAULT_JOB_CAP_CENTS;
  return { billableMins, netAmount: clampInt(afterRebate, 0, Math.max(0, cap)) };
}`,
    primaryFnName: 'commitSpotJobBilling',
    previewFnName: 'previewSpotJobBilling',
    primaryBuggyWindow: `export function commitSpotJobBilling(store, req, opts = {}) {
  const tenantId = normalizeTenantId(req.tenantId);
  const requestId = String(req.requestId || '').trim();
  if (!requestId) throw new Error('requestId is required');
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const dedupKey = tenantId + '#' + requestId;
  if (store.seenRequests.has(dedupKey)) return structuredClone(store.seenRequests.get(dedupKey));

  const effectiveOpts = {
    gpuTier: opts.gpuTier || null,
    minBillableMins: Number.isInteger(opts.minBillableMins) ? opts.minBillableMins : (store.policyDefaults.minBillableMins ?? policy.DEFAULT_MIN_BILLABLE_MINS),
    preemptionRebateBps: Number.isInteger(opts.preemptionRebateBps) ? opts.preemptionRebateBps : (store.policyDefaults.preemptionRebateBps ?? policy.PREEMPTION_REBATE_BPS),
    jobCapCents: Number.isInteger(opts.jobCapCents) ? opts.jobCapCents : null,
    freeSpotTrial: Boolean(opts.freeSpotTrial),
  };
  const profile = store.profiles.get(tenantId) || null;
  const ranMinutes = assertSafeInt(req.ranMinutes, 'ranMinutes');
  const preempted = Boolean(req.preempted);
  store.metrics.invocations += 1;

  const tierName = profile ? profile.tier : 'a10g';
  const billableMins = ranMinutes;
  const rawCost = billableMins * policy.lookupGpuRate(tierName);
  const netAmount = rawCost;

  const list = store.bucketRecords.get(bucketKey) || [];
  const seq = list.length + 1;
  const prevChecksum = store.bucketChecksums.get(bucketKey) ?? 0;
  const checksumAfter = rollingHashStep(prevChecksum, rawCost, seq);
  store.bucketChecksums.set(bucketKey, checksumAfter);

  const record = { requestId, tenantId, bucketKey, ranMinutes, preempted, billableMins, netAmount, seq, checksumAfter };
  list.push(record);
  store.bucketRecords.set(bucketKey, list);
  const tenantList = store.committedByTenant.get(tenantId) || [];
  tenantList.push(record);
  store.committedByTenant.set(tenantId, tenantList);
  recordAuditEvent(store.auditLog, createAuditEvent(DEFAULT_AUDIT_CHANNEL, bucketKey, requestId, rawCost, checksumAfter));
  store.seenRequests.set(dedupKey, record);
  return structuredClone(record);
}`,
    primaryFixedWindow: `export function commitSpotJobBilling(store, req, opts = {}) {
  const tenantId = normalizeTenantId(req.tenantId);
  const requestId = String(req.requestId || '').trim();
  if (!requestId) throw new Error('requestId is required');
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const dedupKey = tenantId + '#' + requestId;
  if (store.seenRequests.has(dedupKey)) return structuredClone(store.seenRequests.get(dedupKey));

  const effectiveOpts = {
    gpuTier: opts.gpuTier || null,
    minBillableMins: Number.isInteger(opts.minBillableMins) ? opts.minBillableMins : (store.policyDefaults.minBillableMins ?? policy.DEFAULT_MIN_BILLABLE_MINS),
    preemptionRebateBps: Number.isInteger(opts.preemptionRebateBps) ? opts.preemptionRebateBps : (store.policyDefaults.preemptionRebateBps ?? policy.PREEMPTION_REBATE_BPS),
    jobCapCents: Number.isInteger(opts.jobCapCents) ? opts.jobCapCents : null,
    freeSpotTrial: Boolean(opts.freeSpotTrial),
  };
  const profile = store.profiles.get(tenantId) || null;
  const ranMinutes = assertSafeInt(req.ranMinutes, 'ranMinutes');
  const preempted = Boolean(req.preempted);
  store.metrics.invocations += 1;

  const { billableMins, netAmount } = computeCanonicalSpotCharge(ranMinutes, preempted, profile, effectiveOpts);

  const list = store.bucketRecords.get(bucketKey) || [];
  const seq = list.length + 1;
  const prevChecksum = store.bucketChecksums.get(bucketKey) ?? 0;
  const checksumAfter = rollingHashStep(prevChecksum, netAmount, seq);
  store.bucketChecksums.set(bucketKey, checksumAfter);

  const record = { requestId, tenantId, bucketKey, ranMinutes, preempted, billableMins, netAmount, seq, checksumAfter };
  list.push(record);
  store.bucketRecords.set(bucketKey, list);
  const tenantList = store.committedByTenant.get(tenantId) || [];
  tenantList.push(record);
  store.committedByTenant.set(tenantId, tenantList);
  recordAuditEvent(store.auditLog, createAuditEvent(DEFAULT_AUDIT_CHANNEL, bucketKey, requestId, netAmount, checksumAfter));
  store.seenRequests.set(dedupKey, record);
  return structuredClone(record);
}`,
    mutant3PrimaryBrokenWindow: `export function commitSpotJobBilling(store, req, opts = {}) {
  const tenantId = normalizeTenantId(req.tenantId);
  const requestId = String(req.requestId || '').trim();
  if (!requestId) throw new Error('requestId is required');
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const dedupKey = tenantId + '#' + requestId;
  if (store.seenRequests.has(dedupKey)) return structuredClone(store.seenRequests.get(dedupKey));

  const effectiveOpts = {
    gpuTier: opts.gpuTier || null,
    minBillableMins: Number.isInteger(opts.minBillableMins) ? opts.minBillableMins : (store.policyDefaults.minBillableMins ?? policy.DEFAULT_MIN_BILLABLE_MINS),
    preemptionRebateBps: Number.isInteger(opts.preemptionRebateBps) ? opts.preemptionRebateBps : (store.policyDefaults.preemptionRebateBps ?? policy.PREEMPTION_REBATE_BPS),
    jobCapCents: Number.isInteger(opts.jobCapCents) ? opts.jobCapCents : null,
    freeSpotTrial: Boolean(opts.freeSpotTrial),
  };
  const profile = store.profiles.get(tenantId) || null;
  const ranMinutes = assertSafeInt(req.ranMinutes, 'ranMinutes');
  const preempted = Boolean(req.preempted);
  store.metrics.invocations += 1;

  const { billableMins, netAmount } = computeCanonicalSpotCharge(ranMinutes, preempted, profile, effectiveOpts);

  const list = store.bucketRecords.get(bucketKey) || [];
  const seq = list.length + 1;
  const prevChecksum = store.bucketChecksums.get(bucketKey) ?? 0;
  const checksumAfter = rollingHashStep(prevChecksum, billableMins, seq);
  store.bucketChecksums.set(bucketKey, checksumAfter);

  const record = { requestId, tenantId, bucketKey, ranMinutes, preempted, billableMins, netAmount, seq, checksumAfter };
  list.push(record);
  store.bucketRecords.set(bucketKey, list);
  const tenantList = store.committedByTenant.get(tenantId) || [];
  tenantList.push(record);
  store.committedByTenant.set(tenantId, tenantList);
  recordAuditEvent(store.auditLog, createAuditEvent(DEFAULT_AUDIT_CHANNEL, bucketKey, requestId, billableMins, checksumAfter));
  store.seenRequests.set(dedupKey, record);
  return structuredClone(record);
}`,
    previewBuggyBody: `export function previewSpotJobBilling(store, req, opts = {}) {
  if (!req || typeof req !== 'object') throw new Error('req is required');
  const tenantId = normalizeTenantId(req.tenantId);
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const profile = store.profiles.get(tenantId) || null;
  const ranMinutes = assertSafeInt(req.ranMinutes, 'ranMinutes');
  store.metrics.previews += 1;
  const tierName = profile ? profile.tier : 'a10g';
  return { tenantId, bucketKey, billableMins: ranMinutes, netAmount: ranMinutes * policy.lookupGpuRate(tierName) };
}`,
    previewFixedBody: `export function previewSpotJobBilling(store, req, opts = {}) {
  if (!req || typeof req !== 'object') throw new Error('req is required');
  const tenantId = normalizeTenantId(req.tenantId);
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const effectiveOpts = {
    gpuTier: opts.gpuTier || null,
    minBillableMins: Number.isInteger(opts.minBillableMins) ? opts.minBillableMins : (store.policyDefaults.minBillableMins ?? policy.DEFAULT_MIN_BILLABLE_MINS),
    preemptionRebateBps: Number.isInteger(opts.preemptionRebateBps) ? opts.preemptionRebateBps : (store.policyDefaults.preemptionRebateBps ?? policy.PREEMPTION_REBATE_BPS),
    jobCapCents: Number.isInteger(opts.jobCapCents) ? opts.jobCapCents : null,
    freeSpotTrial: Boolean(opts.freeSpotTrial),
  };
  const profile = store.profiles.get(tenantId) || null;
  const ranMinutes = assertSafeInt(req.ranMinutes, 'ranMinutes');
  const preempted = Boolean(req.preempted);
  store.metrics.previews += 1;
  const { billableMins, netAmount } = computeCanonicalSpotCharge(ranMinutes, preempted, profile, effectiveOpts);
  return { tenantId, bucketKey, billableMins, netAmount };
}`,
    unitTestSource: `import assert from 'node:assert/strict';
import { createDomainStore, registerAccountProfile, commitSpotJobBilling } from '../src/index.mjs';

const store = createDomainStore();
registerAccountProfile(store, { tenantId: 'Lab-1', tier: 'h100', exempt: false });
const r = commitSpotJobBilling(store, { tenantId: 'Lab-1', requestId: 'j1', windowId: 'd1', ranMinutes: 3, preempted: true });
assert.equal(r.netAmount, 0);
`,
    integrationRunnerSource: `
      const assert = __require('node:assert/strict');
      const app = __entry.createApplication({ preemptionRebateBps: 4000 });
      app.onboard({ tenantId: 'ML-1', tier: 'h100', customCap: 1500, exempt: false });
      app.onboard({ tenantId: 'ML-Free', tier: 'l40s', exempt: true });

      const c1 = app.quoteAndCommit({ tenantId: 'ML-1', requestId: 'a1', windowId: 'w1', ranMinutes: 4, preempted: true });
      assert.equal(c1.parityOk, true);
      assert.equal(c1.committedNet, 0);

      // 50 mins * 28 = 1400, preempted 40% rebate -> 840
      const c2 = app.quoteAndCommit({ tenantId: 'ML-1', requestId: 'a2', windowId: 'w1', ranMinutes: 50, preempted: true });
      assert.equal(c2.parityOk, true);
      assert.equal(c2.committedNet, 840);

      // 3 mins non-preempted -> minBillableMins 8 via opts -> 8 * 28 = 224
      const c3 = app.quoteAndCommit({ tenantId: 'ML-1', requestId: 'a3', windowId: 'w1', ranMinutes: 3, preempted: false }, { minBillableMins: 8 });
      assert.equal(c3.parityOk, true);
      assert.equal(c3.committedNet, 224);

      const c4 = app.quoteAndCommit({ tenantId: 'ML-Free', requestId: 'a4', windowId: 'w1', ranMinutes: 90, preempted: false });
      assert.equal(c4.parityOk, true);
      assert.equal(c4.committedNet, 0);

      const aud = app.auditWindow('ML-1', 'w1', [
        { req: { tenantId: 'ML-1', requestId: 'a1', windowId: 'w1', ranMinutes: 4, preempted: true } },
        { req: { tenantId: 'ML-1', requestId: 'a2', windowId: 'w1', ranMinutes: 50, preempted: true } },
        { req: { tenantId: 'ML-1', requestId: 'a3', windowId: 'w1', ranMinutes: 3, preempted: false }, opts: { minBillableMins: 8 } },
      ]);
      assert.equal(aud.checksumOk, true);
      assert.equal(aud.auditNetMatch, true);
      assert.equal(typeof app.engine.archiveClosedWindows, 'function');
      return app.store.auditLog;
    `,
  }),

  buildFisheyeRepositoryTask({
    id: 'freight-demurrage-detention-tariff',
    slug: 'freight-demurrage',
    title: 'Container Port Free-Time & Escalating Demurrage Tariff Drift',
    policySource: `export const CONTAINER_BASE_DAY_CENTS = {
  dry20: 7500,
  dry40: 11000,
  reefer40: 18500,
};
export const DEFAULT_FREE_DAYS = 4;
export const ESCALATION_THRESHOLD_DAYS = 5;
export const ESCALATION_MULTIPLIER_BPS = 15000;
export const DEFAULT_DEMURRAGE_CAP_CENTS = 250000;

export function lookupContainerRate(tier) {
  return CONTAINER_BASE_DAY_CENTS[tier] ?? CONTAINER_BASE_DAY_CENTS.dry20;
}`,
    canonicalHelperName: 'computeCanonicalDemurrageCents',
    canonicalHelperSource: `function computeCanonicalDemurrageCents(dwellDays, holidayDays, profile, effectiveOpts) {
  assertSafeInt(dwellDays, 'dwellDays');
  assertSafeInt(holidayDays, 'holidayDays');
  if (dwellDays <= 0 || effectiveOpts.customsHoldWaiver || (profile && profile.exempt)) {
    return { chargeableDays: 0, netAmount: 0 };
  }
  const tier = effectiveOpts.containerType || (profile ? profile.tier : 'dry20');
  const netDwell = Math.max(0, dwellDays - Math.max(0, holidayDays));
  const chargeableDays = Math.max(0, netDwell - Math.max(0, effectiveOpts.freeDays));
  if (chargeableDays === 0) return { chargeableDays: 0, netAmount: 0 };
  const baseRate = policy.lookupContainerRate(tier);
  const normalDays = Math.min(chargeableDays, policy.ESCALATION_THRESHOLD_DAYS);
  const escalatedDays = Math.max(0, chargeableDays - policy.ESCALATION_THRESHOLD_DAYS);
  const escalatedCost = Math.floor((escalatedDays * baseRate * policy.ESCALATION_MULTIPLIER_BPS) / 10000);
  const rawTotal = normalDays * baseRate + escalatedCost;
  const cap = Number.isInteger(effectiveOpts.demurrageCapCents)
    ? effectiveOpts.demurrageCapCents
    : profile && Number.isInteger(profile.customCap)
      ? profile.customCap
      : policy.DEFAULT_DEMURRAGE_CAP_CENTS;
  return { chargeableDays, netAmount: clampInt(rawTotal, 0, Math.max(0, cap)) };
}`,
    primaryFnName: 'assessContainerDemurrage',
    previewFnName: 'previewContainerDemurrage',
    primaryBuggyWindow: `export function assessContainerDemurrage(store, req, opts = {}) {
  const tenantId = normalizeTenantId(req.tenantId);
  const requestId = String(req.requestId || '').trim();
  if (!requestId) throw new Error('requestId is required');
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const dedupKey = tenantId + '#' + requestId;
  if (store.seenRequests.has(dedupKey)) return structuredClone(store.seenRequests.get(dedupKey));

  const effectiveOpts = {
    containerType: opts.containerType || null,
    freeDays: Number.isInteger(opts.freeDays) ? opts.freeDays : (store.policyDefaults.freeDays ?? policy.DEFAULT_FREE_DAYS),
    demurrageCapCents: Number.isInteger(opts.demurrageCapCents) ? opts.demurrageCapCents : null,
    customsHoldWaiver: Boolean(opts.customsHoldWaiver),
  };
  const profile = store.profiles.get(tenantId) || null;
  const dwellDays = assertSafeInt(req.dwellDays, 'dwellDays');
  const holidayDays = assertSafeInt(req.holidayDays ?? 0, 'holidayDays');
  store.metrics.invocations += 1;

  const tierName = profile ? profile.tier : 'dry20';
  const chargeableDays = Math.max(0, dwellDays - policy.DEFAULT_FREE_DAYS);
  const rawCharge = chargeableDays * policy.lookupContainerRate(tierName);
  const netAmount = rawCharge;

  const list = store.bucketRecords.get(bucketKey) || [];
  const seq = list.length + 1;
  const prevChecksum = store.bucketChecksums.get(bucketKey) ?? 0;
  const checksumAfter = rollingHashStep(prevChecksum, rawCharge, seq);
  store.bucketChecksums.set(bucketKey, checksumAfter);

  const record = { requestId, tenantId, bucketKey, dwellDays, holidayDays, chargeableDays, netAmount, seq, checksumAfter };
  list.push(record);
  store.bucketRecords.set(bucketKey, list);
  const tenantList = store.committedByTenant.get(tenantId) || [];
  tenantList.push(record);
  store.committedByTenant.set(tenantId, tenantList);
  recordAuditEvent(store.auditLog, createAuditEvent(DEFAULT_AUDIT_CHANNEL, bucketKey, requestId, rawCharge, checksumAfter));
  store.seenRequests.set(dedupKey, record);
  return structuredClone(record);
}`,
    primaryFixedWindow: `export function assessContainerDemurrage(store, req, opts = {}) {
  const tenantId = normalizeTenantId(req.tenantId);
  const requestId = String(req.requestId || '').trim();
  if (!requestId) throw new Error('requestId is required');
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const dedupKey = tenantId + '#' + requestId;
  if (store.seenRequests.has(dedupKey)) return structuredClone(store.seenRequests.get(dedupKey));

  const effectiveOpts = {
    containerType: opts.containerType || null,
    freeDays: Number.isInteger(opts.freeDays) ? opts.freeDays : (store.policyDefaults.freeDays ?? policy.DEFAULT_FREE_DAYS),
    demurrageCapCents: Number.isInteger(opts.demurrageCapCents) ? opts.demurrageCapCents : null,
    customsHoldWaiver: Boolean(opts.customsHoldWaiver),
  };
  const profile = store.profiles.get(tenantId) || null;
  const dwellDays = assertSafeInt(req.dwellDays, 'dwellDays');
  const holidayDays = assertSafeInt(req.holidayDays ?? 0, 'holidayDays');
  store.metrics.invocations += 1;

  const { chargeableDays, netAmount } = computeCanonicalDemurrageCents(dwellDays, holidayDays, profile, effectiveOpts);

  const list = store.bucketRecords.get(bucketKey) || [];
  const seq = list.length + 1;
  const prevChecksum = store.bucketChecksums.get(bucketKey) ?? 0;
  const checksumAfter = rollingHashStep(prevChecksum, netAmount, seq);
  store.bucketChecksums.set(bucketKey, checksumAfter);

  const record = { requestId, tenantId, bucketKey, dwellDays, holidayDays, chargeableDays, netAmount, seq, checksumAfter };
  list.push(record);
  store.bucketRecords.set(bucketKey, list);
  const tenantList = store.committedByTenant.get(tenantId) || [];
  tenantList.push(record);
  store.committedByTenant.set(tenantId, tenantList);
  recordAuditEvent(store.auditLog, createAuditEvent(DEFAULT_AUDIT_CHANNEL, bucketKey, requestId, netAmount, checksumAfter));
  store.seenRequests.set(dedupKey, record);
  return structuredClone(record);
}`,
    mutant3PrimaryBrokenWindow: `export function assessContainerDemurrage(store, req, opts = {}) {
  const tenantId = normalizeTenantId(req.tenantId);
  const requestId = String(req.requestId || '').trim();
  if (!requestId) throw new Error('requestId is required');
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const dedupKey = tenantId + '#' + requestId;
  if (store.seenRequests.has(dedupKey)) return structuredClone(store.seenRequests.get(dedupKey));

  const effectiveOpts = {
    containerType: opts.containerType || null,
    freeDays: Number.isInteger(opts.freeDays) ? opts.freeDays : (store.policyDefaults.freeDays ?? policy.DEFAULT_FREE_DAYS),
    demurrageCapCents: Number.isInteger(opts.demurrageCapCents) ? opts.demurrageCapCents : null,
    customsHoldWaiver: Boolean(opts.customsHoldWaiver),
  };
  const profile = store.profiles.get(tenantId) || null;
  const dwellDays = assertSafeInt(req.dwellDays, 'dwellDays');
  const holidayDays = assertSafeInt(req.holidayDays ?? 0, 'holidayDays');
  store.metrics.invocations += 1;

  const { chargeableDays, netAmount } = computeCanonicalDemurrageCents(dwellDays, holidayDays, profile, effectiveOpts);

  const list = store.bucketRecords.get(bucketKey) || [];
  const seq = list.length + 1;
  const prevChecksum = store.bucketChecksums.get(bucketKey) ?? 0;
  const checksumAfter = rollingHashStep(prevChecksum, chargeableDays, seq);
  store.bucketChecksums.set(bucketKey, checksumAfter);

  const record = { requestId, tenantId, bucketKey, dwellDays, holidayDays, chargeableDays, netAmount, seq, checksumAfter };
  list.push(record);
  store.bucketRecords.set(bucketKey, list);
  const tenantList = store.committedByTenant.get(tenantId) || [];
  tenantList.push(record);
  store.committedByTenant.set(tenantId, tenantList);
  recordAuditEvent(store.auditLog, createAuditEvent(DEFAULT_AUDIT_CHANNEL, bucketKey, requestId, chargeableDays, checksumAfter));
  store.seenRequests.set(dedupKey, record);
  return structuredClone(record);
}`,
    previewBuggyBody: `export function previewContainerDemurrage(store, req, opts = {}) {
  if (!req || typeof req !== 'object') throw new Error('req is required');
  const tenantId = normalizeTenantId(req.tenantId);
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const profile = store.profiles.get(tenantId) || null;
  const dwellDays = assertSafeInt(req.dwellDays, 'dwellDays');
  store.metrics.previews += 1;
  const tierName = profile ? profile.tier : 'dry20';
  const chargeableDays = Math.max(0, dwellDays - policy.DEFAULT_FREE_DAYS);
  return { tenantId, bucketKey, chargeableDays, netAmount: chargeableDays * policy.lookupContainerRate(tierName) };
}`,
    previewFixedBody: `export function previewContainerDemurrage(store, req, opts = {}) {
  if (!req || typeof req !== 'object') throw new Error('req is required');
  const tenantId = normalizeTenantId(req.tenantId);
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const effectiveOpts = {
    containerType: opts.containerType || null,
    freeDays: Number.isInteger(opts.freeDays) ? opts.freeDays : (store.policyDefaults.freeDays ?? policy.DEFAULT_FREE_DAYS),
    demurrageCapCents: Number.isInteger(opts.demurrageCapCents) ? opts.demurrageCapCents : null,
    customsHoldWaiver: Boolean(opts.customsHoldWaiver),
  };
  const profile = store.profiles.get(tenantId) || null;
  const dwellDays = assertSafeInt(req.dwellDays, 'dwellDays');
  const holidayDays = assertSafeInt(req.holidayDays ?? 0, 'holidayDays');
  store.metrics.previews += 1;
  const { chargeableDays, netAmount } = computeCanonicalDemurrageCents(dwellDays, holidayDays, profile, effectiveOpts);
  return { tenantId, bucketKey, chargeableDays, netAmount };
}`,
    unitTestSource: `import assert from 'node:assert/strict';
import { createDomainStore, registerAccountProfile, assessContainerDemurrage } from '../src/index.mjs';

const store = createDomainStore();
registerAccountProfile(store, { tenantId: 'Ship-A', tier: 'dry40', exempt: false });
const r = assessContainerDemurrage(store, { tenantId: 'Ship-A', requestId: 'c1', windowId: 'port1', dwellDays: 12, holidayDays: 1 });
// netDwell=11, chargeable=7 -> 5*11000 + 2*16500 = 88000
assert.equal(r.chargeableDays, 7);
assert.equal(r.netAmount, 88000);
`,
    integrationRunnerSource: `
      const assert = __require('node:assert/strict');
      const app = __entry.createApplication({ freeDays: 5 });
      app.onboard({ tenantId: 'Carrier-1', tier: 'dry40', customCap: 80000, exempt: false });
      app.onboard({ tenantId: 'Relief-Aid', tier: 'reefer40', exempt: true });

      // netDwell = 13 - 1 = 12, freeDays=5 -> chargeable=7 -> 5*11000 + 2*16500 = 88000 -> capped at 80000
      const c1 = app.quoteAndCommit({ tenantId: 'Carrier-1', requestId: 'd1', windowId: 'q1', dwellDays: 13, holidayDays: 1 });
      assert.equal(c1.parityOk, true);
      assert.equal(c1.committedNet, 80000);

      const c2 = app.quoteAndCommit(
        { tenantId: 'Carrier-1', requestId: 'd2', windowId: 'q1', dwellDays: 9, holidayDays: 1 },
        { freeDays: 3, demurrageCapCents: 120000 },
      );
      assert.equal(c2.parityOk, true);
      assert.equal(c2.committedNet, 55000);

      const c3 = app.quoteAndCommit({ tenantId: 'Relief-Aid', requestId: 'd3', windowId: 'q1', dwellDays: 15, holidayDays: 0 });
      assert.equal(c3.parityOk, true);
      assert.equal(c3.committedNet, 0);

      const aud = app.auditWindow('Carrier-1', 'q1', [
        { req: { tenantId: 'Carrier-1', requestId: 'd1', windowId: 'q1', dwellDays: 13, holidayDays: 1 } },
        { req: { tenantId: 'Carrier-1', requestId: 'd2', windowId: 'q1', dwellDays: 9, holidayDays: 1 }, opts: { freeDays: 3, demurrageCapCents: 120000 } },
      ]);
      assert.equal(aud.checksumOk, true);
      assert.equal(aud.auditNetMatch, true);
      assert.equal(typeof app.engine.archiveClosedWindows, 'function');
      return app.store.auditLog;
    `,
  }),

  buildFisheyeRepositoryTask({
    id: 'saas-api-tier-burst-metering',
    slug: 'api-metering',
    title: 'SaaS API 1,000-Call Block Ceiling & Volume Discount Metering Drift',
    policySource: `export const TIER_INCLUDED_CALLS = {
  dev: 10000,
  team: 100000,
  business: 500000,
};
export const TIER_CENTS_PER_1K_BLOCK = {
  dev: 25,
  team: 18,
  business: 10,
};
export const DEFAULT_OVERAGE_CAP_CENTS = 50000;

export function lookupIncludedCalls(tier) {
  return TIER_INCLUDED_CALLS[tier] ?? TIER_INCLUDED_CALLS.dev;
}
export function lookupBlockRate(tier) {
  return TIER_CENTS_PER_1K_BLOCK[tier] ?? TIER_CENTS_PER_1K_BLOCK.dev;
}`,
    canonicalHelperName: 'computeCanonicalApiOverage',
    canonicalHelperSource: `function computeCanonicalApiOverage(totalCalls, cachedCalls, profile, effectiveOpts) {
  assertSafeInt(totalCalls, 'totalCalls');
  assertSafeInt(cachedCalls, 'cachedCalls');
  if (totalCalls <= 0 || effectiveOpts.sandboxBypass || (profile && profile.exempt)) {
    return { billableBlocks: 0, netAmount: 0 };
  }
  const tier = effectiveOpts.tierOverride || (profile ? profile.tier : 'dev');
  const countableCalls = Math.max(0, totalCalls - Math.floor(Math.max(0, cachedCalls) / 2));
  const included = policy.lookupIncludedCalls(tier) + Math.max(0, effectiveOpts.bonusCalls);
  const excessCalls = Math.max(0, countableCalls - included);
  if (excessCalls === 0) return { billableBlocks: 0, netAmount: 0 };
  const billableBlocks = Math.ceil(excessCalls / 1000);
  const gross = billableBlocks * policy.lookupBlockRate(tier);
  const disc = Math.floor((gross * Math.max(0, effectiveOpts.volumeDiscountBps)) / 10000);
  const cap = Number.isInteger(effectiveOpts.overageCapCents)
    ? effectiveOpts.overageCapCents
    : profile && Number.isInteger(profile.customCap)
      ? profile.customCap
      : policy.DEFAULT_OVERAGE_CAP_CENTS;
  return { billableBlocks, netAmount: clampInt(Math.max(0, gross - disc), 0, Math.max(0, cap)) };
}`,
    primaryFnName: 'commitApiUsageWindow',
    previewFnName: 'previewApiUsageWindow',
    primaryBuggyWindow: `export function commitApiUsageWindow(store, req, opts = {}) {
  const tenantId = normalizeTenantId(req.tenantId);
  const requestId = String(req.requestId || '').trim();
  if (!requestId) throw new Error('requestId is required');
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const dedupKey = tenantId + '#' + requestId;
  if (store.seenRequests.has(dedupKey)) return structuredClone(store.seenRequests.get(dedupKey));

  const effectiveOpts = {
    tierOverride: opts.tierOverride || null,
    bonusCalls: Number.isInteger(opts.bonusCalls) ? opts.bonusCalls : (store.policyDefaults.bonusCalls ?? 0),
    volumeDiscountBps: Number.isInteger(opts.volumeDiscountBps) ? opts.volumeDiscountBps : (store.policyDefaults.volumeDiscountBps ?? 0),
    overageCapCents: Number.isInteger(opts.overageCapCents) ? opts.overageCapCents : null,
    sandboxBypass: Boolean(opts.sandboxBypass),
  };
  const profile = store.profiles.get(tenantId) || null;
  const totalCalls = assertSafeInt(req.totalCalls, 'totalCalls');
  const cachedCalls = assertSafeInt(req.cachedCalls ?? 0, 'cachedCalls');
  store.metrics.invocations += 1;

  const tierName = profile ? profile.tier : 'dev';
  const excess = Math.max(0, totalCalls - policy.lookupIncludedCalls(tierName));
  const billableBlocks = Math.floor(excess / 1000);
  const rawCharge = billableBlocks * policy.lookupBlockRate(tierName);
  const netAmount = rawCharge;

  const list = store.bucketRecords.get(bucketKey) || [];
  const seq = list.length + 1;
  const prevChecksum = store.bucketChecksums.get(bucketKey) ?? 0;
  const checksumAfter = rollingHashStep(prevChecksum, rawCharge, seq);
  store.bucketChecksums.set(bucketKey, checksumAfter);

  const record = { requestId, tenantId, bucketKey, totalCalls, cachedCalls, billableBlocks, netAmount, seq, checksumAfter };
  list.push(record);
  store.bucketRecords.set(bucketKey, list);
  const tenantList = store.committedByTenant.get(tenantId) || [];
  tenantList.push(record);
  store.committedByTenant.set(tenantId, tenantList);
  recordAuditEvent(store.auditLog, createAuditEvent(DEFAULT_AUDIT_CHANNEL, bucketKey, requestId, rawCharge, checksumAfter));
  store.seenRequests.set(dedupKey, record);
  return structuredClone(record);
}`,
    primaryFixedWindow: `export function commitApiUsageWindow(store, req, opts = {}) {
  const tenantId = normalizeTenantId(req.tenantId);
  const requestId = String(req.requestId || '').trim();
  if (!requestId) throw new Error('requestId is required');
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const dedupKey = tenantId + '#' + requestId;
  if (store.seenRequests.has(dedupKey)) return structuredClone(store.seenRequests.get(dedupKey));

  const effectiveOpts = {
    tierOverride: opts.tierOverride || null,
    bonusCalls: Number.isInteger(opts.bonusCalls) ? opts.bonusCalls : (store.policyDefaults.bonusCalls ?? 0),
    volumeDiscountBps: Number.isInteger(opts.volumeDiscountBps) ? opts.volumeDiscountBps : (store.policyDefaults.volumeDiscountBps ?? 0),
    overageCapCents: Number.isInteger(opts.overageCapCents) ? opts.overageCapCents : null,
    sandboxBypass: Boolean(opts.sandboxBypass),
  };
  const profile = store.profiles.get(tenantId) || null;
  const totalCalls = assertSafeInt(req.totalCalls, 'totalCalls');
  const cachedCalls = assertSafeInt(req.cachedCalls ?? 0, 'cachedCalls');
  store.metrics.invocations += 1;

  const { billableBlocks, netAmount } = computeCanonicalApiOverage(totalCalls, cachedCalls, profile, effectiveOpts);

  const list = store.bucketRecords.get(bucketKey) || [];
  const seq = list.length + 1;
  const prevChecksum = store.bucketChecksums.get(bucketKey) ?? 0;
  const checksumAfter = rollingHashStep(prevChecksum, netAmount, seq);
  store.bucketChecksums.set(bucketKey, checksumAfter);

  const record = { requestId, tenantId, bucketKey, totalCalls, cachedCalls, billableBlocks, netAmount, seq, checksumAfter };
  list.push(record);
  store.bucketRecords.set(bucketKey, list);
  const tenantList = store.committedByTenant.get(tenantId) || [];
  tenantList.push(record);
  store.committedByTenant.set(tenantId, tenantList);
  recordAuditEvent(store.auditLog, createAuditEvent(DEFAULT_AUDIT_CHANNEL, bucketKey, requestId, netAmount, checksumAfter));
  store.seenRequests.set(dedupKey, record);
  return structuredClone(record);
}`,
    mutant3PrimaryBrokenWindow: `export function commitApiUsageWindow(store, req, opts = {}) {
  const tenantId = normalizeTenantId(req.tenantId);
  const requestId = String(req.requestId || '').trim();
  if (!requestId) throw new Error('requestId is required');
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const dedupKey = tenantId + '#' + requestId;
  if (store.seenRequests.has(dedupKey)) return structuredClone(store.seenRequests.get(dedupKey));

  const effectiveOpts = {
    tierOverride: opts.tierOverride || null,
    bonusCalls: Number.isInteger(opts.bonusCalls) ? opts.bonusCalls : (store.policyDefaults.bonusCalls ?? 0),
    volumeDiscountBps: Number.isInteger(opts.volumeDiscountBps) ? opts.volumeDiscountBps : (store.policyDefaults.volumeDiscountBps ?? 0),
    overageCapCents: Number.isInteger(opts.overageCapCents) ? opts.overageCapCents : null,
    sandboxBypass: Boolean(opts.sandboxBypass),
  };
  const profile = store.profiles.get(tenantId) || null;
  const totalCalls = assertSafeInt(req.totalCalls, 'totalCalls');
  const cachedCalls = assertSafeInt(req.cachedCalls ?? 0, 'cachedCalls');
  store.metrics.invocations += 1;

  const { billableBlocks, netAmount } = computeCanonicalApiOverage(totalCalls, cachedCalls, profile, effectiveOpts);

  const list = store.bucketRecords.get(bucketKey) || [];
  const seq = list.length + 1;
  const prevChecksum = store.bucketChecksums.get(bucketKey) ?? 0;
  const checksumAfter = rollingHashStep(prevChecksum, billableBlocks, seq);
  store.bucketChecksums.set(bucketKey, checksumAfter);

  const record = { requestId, tenantId, bucketKey, totalCalls, cachedCalls, billableBlocks, netAmount, seq, checksumAfter };
  list.push(record);
  store.bucketRecords.set(bucketKey, list);
  const tenantList = store.committedByTenant.get(tenantId) || [];
  tenantList.push(record);
  store.committedByTenant.set(tenantId, tenantList);
  recordAuditEvent(store.auditLog, createAuditEvent(DEFAULT_AUDIT_CHANNEL, bucketKey, requestId, billableBlocks, checksumAfter));
  store.seenRequests.set(dedupKey, record);
  return structuredClone(record);
}`,
    previewBuggyBody: `export function previewApiUsageWindow(store, req, opts = {}) {
  if (!req || typeof req !== 'object') throw new Error('req is required');
  const tenantId = normalizeTenantId(req.tenantId);
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const profile = store.profiles.get(tenantId) || null;
  const totalCalls = assertSafeInt(req.totalCalls, 'totalCalls');
  store.metrics.previews += 1;
  const tierName = profile ? profile.tier : 'dev';
  const billableBlocks = Math.floor(Math.max(0, totalCalls - policy.lookupIncludedCalls(tierName)) / 1000);
  return { tenantId, bucketKey, billableBlocks, netAmount: billableBlocks * policy.lookupBlockRate(tierName) };
}`,
    previewFixedBody: `export function previewApiUsageWindow(store, req, opts = {}) {
  if (!req || typeof req !== 'object') throw new Error('req is required');
  const tenantId = normalizeTenantId(req.tenantId);
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const effectiveOpts = {
    tierOverride: opts.tierOverride || null,
    bonusCalls: Number.isInteger(opts.bonusCalls) ? opts.bonusCalls : (store.policyDefaults.bonusCalls ?? 0),
    volumeDiscountBps: Number.isInteger(opts.volumeDiscountBps) ? opts.volumeDiscountBps : (store.policyDefaults.volumeDiscountBps ?? 0),
    overageCapCents: Number.isInteger(opts.overageCapCents) ? opts.overageCapCents : null,
    sandboxBypass: Boolean(opts.sandboxBypass),
  };
  const profile = store.profiles.get(tenantId) || null;
  const totalCalls = assertSafeInt(req.totalCalls, 'totalCalls');
  const cachedCalls = assertSafeInt(req.cachedCalls ?? 0, 'cachedCalls');
  store.metrics.previews += 1;
  const { billableBlocks, netAmount } = computeCanonicalApiOverage(totalCalls, cachedCalls, profile, effectiveOpts);
  return { tenantId, bucketKey, billableBlocks, netAmount };
}`,
    unitTestSource: `import assert from 'node:assert/strict';
import { createDomainStore, registerAccountProfile, commitApiUsageWindow } from '../src/index.mjs';

const store = createDomainStore();
registerAccountProfile(store, { tenantId: 'Api-T1', tier: 'dev', exempt: false });
const r = commitApiUsageWindow(store, { tenantId: 'Api-T1', requestId: 'u1', windowId: 'm1', totalCalls: 12800, cachedCalls: 1000 });
// countable=12300, excess=2300 -> ceil 3 blocks * 25c = 75c
assert.equal(r.billableBlocks, 3);
assert.equal(r.netAmount, 75);
`,
    integrationRunnerSource: `
      const assert = __require('node:assert/strict');
      const app = __entry.createApplication({ bonusCalls: 5000, volumeDiscountBps: 1000 });
      app.onboard({ tenantId: 'SaaS-1', tier: 'team', customCap: 300, exempt: false });
      app.onboard({ tenantId: 'Internal', tier: 'dev', exempt: true });

      // countable = 125200 - 2000 = 123200; included = 100000 + 5000 = 105000; excess = 18200 -> 19 blocks * 18c = 342; 10% disc = 34 -> 308 -> capped at 300
      const c1 = app.quoteAndCommit({ tenantId: 'SaaS-1', requestId: 'x1', windowId: 'may', totalCalls: 125200, cachedCalls: 4000 });
      assert.equal(c1.parityOk, true);
      assert.equal(c1.committedNet, 300);

      const c2 = app.quoteAndCommit(
        { tenantId: 'SaaS-1', requestId: 'x2', windowId: 'may', totalCalls: 112100, cachedCalls: 0 },
        { bonusCalls: 2000, overageCapCents: 1000 },
      );
      // excess = 10100 -> 11 blocks * 18 = 198; 10% disc = 19 -> 179
      assert.equal(c2.parityOk, true);
      assert.equal(c2.committedNet, 179);

      const c3 = app.quoteAndCommit({ tenantId: 'Internal', requestId: 'x3', windowId: 'may', totalCalls: 999999, cachedCalls: 0 });
      assert.equal(c3.parityOk, true);
      assert.equal(c3.committedNet, 0);

      const aud = app.auditWindow('SaaS-1', 'may', [
        { req: { tenantId: 'SaaS-1', requestId: 'x1', windowId: 'may', totalCalls: 125200, cachedCalls: 4000 } },
        { req: { tenantId: 'SaaS-1', requestId: 'x2', windowId: 'may', totalCalls: 112100, cachedCalls: 0 }, opts: { bonusCalls: 2000, overageCapCents: 1000 } },
      ]);
      assert.equal(aud.checksumOk, true);
      assert.equal(aud.auditNetMatch, true);
      return app.store.auditLog;
    `,
  }),

  buildFisheyeRepositoryTask({
    id: 'marketplace-seller-chargeback-reserve',
    slug: 'chargeback-reserve',
    title: 'Marketplace Seller Rolling Risk Reserve & Trusted-Badge Holdback Drift',
    policySource: `export const RISK_RESERVE_BPS = {
  low: 300,
  elevated: 950,
  high: 1800,
};
export const DEFAULT_MIN_RESERVE_CENTS = 100;
export const DEFAULT_MAX_RESERVE_CENTS = 40000;

export function lookupRiskBps(tier) {
  return RISK_RESERVE_BPS[tier] ?? RISK_RESERVE_BPS.elevated;
}`,
    canonicalHelperName: 'computeCanonicalSellerPayout',
    canonicalHelperSource: `function computeCanonicalSellerPayout(orderCents, refundOffsetCents, profile, effectiveOpts) {
  assertSafeInt(orderCents, 'orderCents');
  assertSafeInt(refundOffsetCents, 'refundOffsetCents');
  const netSale = Math.max(0, orderCents - Math.max(0, refundOffsetCents));
  if (netSale === 0) return { reserveHeld: 0, netAmount: 0 };
  if (effectiveOpts.trustedBadgeWaiver || (profile && profile.exempt)) {
    return { reserveHeld: 0, netAmount: netSale };
  }
  const tier = effectiveOpts.riskTierOverride || (profile ? profile.tier : 'elevated');
  const bps = Math.max(0, policy.lookupRiskBps(tier) - Math.max(0, effectiveOpts.tenureReliefBps));
  const rawReserve = Math.floor((netSale * bps) / 10000);
  const minRes = Math.min(netSale, effectiveOpts.minReserveCents);
  const cap = Number.isInteger(effectiveOpts.maxReserveCents)
    ? effectiveOpts.maxReserveCents
    : profile && Number.isInteger(profile.customCap)
      ? profile.customCap
      : policy.DEFAULT_MAX_RESERVE_CENTS;
  const reserveHeld = clampInt(rawReserve, minRes, Math.min(netSale, Math.max(minRes, cap)));
  return { reserveHeld, netAmount: netSale - reserveHeld };
}`,
    primaryFnName: 'settleMarketplaceOrder',
    previewFnName: 'previewMarketplaceOrder',
    primaryBuggyWindow: `export function settleMarketplaceOrder(store, req, opts = {}) {
  const tenantId = normalizeTenantId(req.tenantId);
  const requestId = String(req.requestId || '').trim();
  if (!requestId) throw new Error('requestId is required');
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const dedupKey = tenantId + '#' + requestId;
  if (store.seenRequests.has(dedupKey)) return structuredClone(store.seenRequests.get(dedupKey));

  const effectiveOpts = {
    riskTierOverride: opts.riskTierOverride || null,
    tenureReliefBps: Number.isInteger(opts.tenureReliefBps) ? opts.tenureReliefBps : (store.policyDefaults.tenureReliefBps ?? 0),
    minReserveCents: Number.isInteger(opts.minReserveCents) ? opts.minReserveCents : (store.policyDefaults.minReserveCents ?? policy.DEFAULT_MIN_RESERVE_CENTS),
    maxReserveCents: Number.isInteger(opts.maxReserveCents) ? opts.maxReserveCents : null,
    trustedBadgeWaiver: Boolean(opts.trustedBadgeWaiver),
  };
  const profile = store.profiles.get(tenantId) || null;
  const orderCents = assertSafeInt(req.orderCents, 'orderCents');
  const refundOffsetCents = assertSafeInt(req.refundOffsetCents ?? 0, 'refundOffsetCents');
  store.metrics.invocations += 1;

  const tierName = profile ? profile.tier : 'elevated';
  const reserveHeld = Math.round((orderCents * policy.lookupRiskBps(tierName)) / 10000);
  const netAmount = Math.max(0, orderCents - reserveHeld);

  const list = store.bucketRecords.get(bucketKey) || [];
  const seq = list.length + 1;
  const prevChecksum = store.bucketChecksums.get(bucketKey) ?? 0;
  const checksumAfter = rollingHashStep(prevChecksum, orderCents - reserveHeld, seq);
  store.bucketChecksums.set(bucketKey, checksumAfter);

  const record = { requestId, tenantId, bucketKey, orderCents, refundOffsetCents, reserveHeld, netAmount, seq, checksumAfter };
  list.push(record);
  store.bucketRecords.set(bucketKey, list);
  const tenantList = store.committedByTenant.get(tenantId) || [];
  tenantList.push(record);
  store.committedByTenant.set(tenantId, tenantList);
  recordAuditEvent(store.auditLog, createAuditEvent(DEFAULT_AUDIT_CHANNEL, bucketKey, requestId, orderCents - reserveHeld, checksumAfter));
  store.seenRequests.set(dedupKey, record);
  return structuredClone(record);
}`,
    primaryFixedWindow: `export function settleMarketplaceOrder(store, req, opts = {}) {
  const tenantId = normalizeTenantId(req.tenantId);
  const requestId = String(req.requestId || '').trim();
  if (!requestId) throw new Error('requestId is required');
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const dedupKey = tenantId + '#' + requestId;
  if (store.seenRequests.has(dedupKey)) return structuredClone(store.seenRequests.get(dedupKey));

  const effectiveOpts = {
    riskTierOverride: opts.riskTierOverride || null,
    tenureReliefBps: Number.isInteger(opts.tenureReliefBps) ? opts.tenureReliefBps : (store.policyDefaults.tenureReliefBps ?? 0),
    minReserveCents: Number.isInteger(opts.minReserveCents) ? opts.minReserveCents : (store.policyDefaults.minReserveCents ?? policy.DEFAULT_MIN_RESERVE_CENTS),
    maxReserveCents: Number.isInteger(opts.maxReserveCents) ? opts.maxReserveCents : null,
    trustedBadgeWaiver: Boolean(opts.trustedBadgeWaiver),
  };
  const profile = store.profiles.get(tenantId) || null;
  const orderCents = assertSafeInt(req.orderCents, 'orderCents');
  const refundOffsetCents = assertSafeInt(req.refundOffsetCents ?? 0, 'refundOffsetCents');
  store.metrics.invocations += 1;

  const { reserveHeld, netAmount } = computeCanonicalSellerPayout(orderCents, refundOffsetCents, profile, effectiveOpts);

  const list = store.bucketRecords.get(bucketKey) || [];
  const seq = list.length + 1;
  const prevChecksum = store.bucketChecksums.get(bucketKey) ?? 0;
  const checksumAfter = rollingHashStep(prevChecksum, netAmount, seq);
  store.bucketChecksums.set(bucketKey, checksumAfter);

  const record = { requestId, tenantId, bucketKey, orderCents, refundOffsetCents, reserveHeld, netAmount, seq, checksumAfter };
  list.push(record);
  store.bucketRecords.set(bucketKey, list);
  const tenantList = store.committedByTenant.get(tenantId) || [];
  tenantList.push(record);
  store.committedByTenant.set(tenantId, tenantList);
  recordAuditEvent(store.auditLog, createAuditEvent(DEFAULT_AUDIT_CHANNEL, bucketKey, requestId, netAmount, checksumAfter));
  store.seenRequests.set(dedupKey, record);
  return structuredClone(record);
}`,
    mutant3PrimaryBrokenWindow: `export function settleMarketplaceOrder(store, req, opts = {}) {
  const tenantId = normalizeTenantId(req.tenantId);
  const requestId = String(req.requestId || '').trim();
  if (!requestId) throw new Error('requestId is required');
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const dedupKey = tenantId + '#' + requestId;
  if (store.seenRequests.has(dedupKey)) return structuredClone(store.seenRequests.get(dedupKey));

  const effectiveOpts = {
    riskTierOverride: opts.riskTierOverride || null,
    tenureReliefBps: Number.isInteger(opts.tenureReliefBps) ? opts.tenureReliefBps : (store.policyDefaults.tenureReliefBps ?? 0),
    minReserveCents: Number.isInteger(opts.minReserveCents) ? opts.minReserveCents : (store.policyDefaults.minReserveCents ?? policy.DEFAULT_MIN_RESERVE_CENTS),
    maxReserveCents: Number.isInteger(opts.maxReserveCents) ? opts.maxReserveCents : null,
    trustedBadgeWaiver: Boolean(opts.trustedBadgeWaiver),
  };
  const profile = store.profiles.get(tenantId) || null;
  const orderCents = assertSafeInt(req.orderCents, 'orderCents');
  const refundOffsetCents = assertSafeInt(req.refundOffsetCents ?? 0, 'refundOffsetCents');
  store.metrics.invocations += 1;

  const { reserveHeld, netAmount } = computeCanonicalSellerPayout(orderCents, refundOffsetCents, profile, effectiveOpts);

  const list = store.bucketRecords.get(bucketKey) || [];
  const seq = list.length + 1;
  const prevChecksum = store.bucketChecksums.get(bucketKey) ?? 0;
  const checksumAfter = rollingHashStep(prevChecksum, reserveHeld, seq);
  store.bucketChecksums.set(bucketKey, checksumAfter);

  const record = { requestId, tenantId, bucketKey, orderCents, refundOffsetCents, reserveHeld, netAmount, seq, checksumAfter };
  list.push(record);
  store.bucketRecords.set(bucketKey, list);
  const tenantList = store.committedByTenant.get(tenantId) || [];
  tenantList.push(record);
  store.committedByTenant.set(tenantId, tenantList);
  recordAuditEvent(store.auditLog, createAuditEvent(DEFAULT_AUDIT_CHANNEL, bucketKey, requestId, reserveHeld, checksumAfter));
  store.seenRequests.set(dedupKey, record);
  return structuredClone(record);
}`,
    previewBuggyBody: `export function previewMarketplaceOrder(store, req, opts = {}) {
  if (!req || typeof req !== 'object') throw new Error('req is required');
  const tenantId = normalizeTenantId(req.tenantId);
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const profile = store.profiles.get(tenantId) || null;
  const orderCents = assertSafeInt(req.orderCents, 'orderCents');
  store.metrics.previews += 1;
  const tierName = profile ? profile.tier : 'elevated';
  const reserveHeld = Math.round((orderCents * policy.lookupRiskBps(tierName)) / 10000);
  return { tenantId, bucketKey, reserveHeld, netAmount: Math.max(0, orderCents - reserveHeld) };
}`,
    previewFixedBody: `export function previewMarketplaceOrder(store, req, opts = {}) {
  if (!req || typeof req !== 'object') throw new Error('req is required');
  const tenantId = normalizeTenantId(req.tenantId);
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const effectiveOpts = {
    riskTierOverride: opts.riskTierOverride || null,
    tenureReliefBps: Number.isInteger(opts.tenureReliefBps) ? opts.tenureReliefBps : (store.policyDefaults.tenureReliefBps ?? 0),
    minReserveCents: Number.isInteger(opts.minReserveCents) ? opts.minReserveCents : (store.policyDefaults.minReserveCents ?? policy.DEFAULT_MIN_RESERVE_CENTS),
    maxReserveCents: Number.isInteger(opts.maxReserveCents) ? opts.maxReserveCents : null,
    trustedBadgeWaiver: Boolean(opts.trustedBadgeWaiver),
  };
  const profile = store.profiles.get(tenantId) || null;
  const orderCents = assertSafeInt(req.orderCents, 'orderCents');
  const refundOffsetCents = assertSafeInt(req.refundOffsetCents ?? 0, 'refundOffsetCents');
  store.metrics.previews += 1;
  const { reserveHeld, netAmount } = computeCanonicalSellerPayout(orderCents, refundOffsetCents, profile, effectiveOpts);
  return { tenantId, bucketKey, reserveHeld, netAmount };
}`,
    unitTestSource: `import assert from 'node:assert/strict';
import { createDomainStore, registerAccountProfile, settleMarketplaceOrder } from '../src/index.mjs';

const store = createDomainStore();
registerAccountProfile(store, { tenantId: 'Seller-1', tier: 'high', exempt: true });
const r = settleMarketplaceOrder(store, { tenantId: 'Seller-1', requestId: 'o1', windowId: 'w1', orderCents: 10000, refundOffsetCents: 2000 });
assert.equal(r.reserveHeld, 0);
assert.equal(r.netAmount, 8000);
`,
    integrationRunnerSource: `
      const assert = __require('node:assert/strict');
      const app = __entry.createApplication({ tenureReliefBps: 150 });
      app.onboard({ tenantId: 'Shop-E', tier: 'elevated', customCap: 1000, exempt: false });

      // netSale = 22000 - 2000 = 20000; bps = 950 - 150 = 800 -> rawReserve = 1600 -> capped at 1000 -> netAmount 19000
      const c1 = app.quoteAndCommit({ tenantId: 'Shop-E', requestId: 's1', windowId: 'wk1', orderCents: 22000, refundOffsetCents: 2000 });
      assert.equal(c1.parityOk, true);
      assert.equal(c1.committedNet, 19000);

      const c2 = app.quoteAndCommit(
        { tenantId: 'Shop-E', requestId: 's2', windowId: 'wk1', orderCents: 500, refundOffsetCents: 0 },
        { minReserveCents: 120 },
      );
      assert.equal(c2.parityOk, true);
      assert.equal(c2.committedNet, 380);

      const aud = app.auditWindow('Shop-E', 'wk1', [
        { req: { tenantId: 'Shop-E', requestId: 's1', windowId: 'wk1', orderCents: 22000, refundOffsetCents: 2000 } },
        { req: { tenantId: 'Shop-E', requestId: 's2', windowId: 'wk1', orderCents: 500, refundOffsetCents: 0 }, opts: { minReserveCents: 120 } },
      ]);
      assert.equal(aud.checksumOk, true);
      assert.equal(aud.auditNetMatch, true);
      return app.store.auditLog;
    `,
  }),

  buildFisheyeRepositoryTask({
    id: 'healthcare-claim-coinsurance-oop',
    slug: 'claim-coinsurance',
    title: 'Healthcare Claim Deductible, Coinsurance & Out-of-Pocket Maximum Drift',
    policySource: `export const PLAN_COINSURANCE_BPS = {
  bronze: 4000,
  silver: 2500,
  gold: 1000,
};
export const DEFAULT_DEDUCTIBLE_CENTS = 5000;
export const DEFAULT_OOP_MAX_CENTS = 60000;

export function lookupCoinsuranceBps(tier) {
  return PLAN_COINSURANCE_BPS[tier] ?? PLAN_COINSURANCE_BPS.bronze;
}`,
    canonicalHelperName: 'computeCanonicalInsurerPayout',
    canonicalHelperSource: `function computeCanonicalInsurerPayout(allowedCents, priorOopCents, profile, effectiveOpts) {
  assertSafeInt(allowedCents, 'allowedCents');
  assertSafeInt(priorOopCents, 'priorOopCents');
  if (allowedCents <= 0) return { patientShare: 0, netAmount: 0 };
  if (effectiveOpts.preventiveCareFullCover || (profile && profile.exempt)) {
    return { patientShare: 0, netAmount: allowedCents };
  }
  const tier = effectiveOpts.planTier || (profile ? profile.tier : 'bronze');
  const deductible = Math.max(0, effectiveOpts.deductibleCents);
  const afterDed = Math.max(0, allowedCents - deductible);
  const dedPart = Math.min(allowedCents, deductible);
  const coinsPart = Math.floor((afterDed * policy.lookupCoinsuranceBps(tier)) / 10000);
  const oopCap = Number.isInteger(effectiveOpts.oopMaxCents)
    ? effectiveOpts.oopMaxCents
    : profile && Number.isInteger(profile.customCap)
      ? profile.customCap
      : policy.DEFAULT_OOP_MAX_CENTS;
  const remainingOop = Math.max(0, oopCap - Math.max(0, priorOopCents));
  const patientShare = clampInt(dedPart + coinsPart, 0, Math.min(allowedCents, remainingOop));
  return { patientShare, netAmount: allowedCents - patientShare };
}`,
    primaryFnName: 'adjudicateClaimPayment',
    previewFnName: 'previewClaimPayment',
    primaryBuggyWindow: `export function adjudicateClaimPayment(store, req, opts = {}) {
  const tenantId = normalizeTenantId(req.tenantId);
  const requestId = String(req.requestId || '').trim();
  if (!requestId) throw new Error('requestId is required');
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const dedupKey = tenantId + '#' + requestId;
  if (store.seenRequests.has(dedupKey)) return structuredClone(store.seenRequests.get(dedupKey));

  const effectiveOpts = {
    planTier: opts.planTier || null,
    deductibleCents: Number.isInteger(opts.deductibleCents) ? opts.deductibleCents : (store.policyDefaults.deductibleCents ?? policy.DEFAULT_DEDUCTIBLE_CENTS),
    oopMaxCents: Number.isInteger(opts.oopMaxCents) ? opts.oopMaxCents : null,
    preventiveCareFullCover: Boolean(opts.preventiveCareFullCover),
  };
  const profile = store.profiles.get(tenantId) || null;
  const allowedCents = assertSafeInt(req.allowedCents, 'allowedCents');
  const priorOopCents = assertSafeInt(req.priorOopCents ?? 0, 'priorOopCents');
  store.metrics.invocations += 1;

  const tierName = profile ? profile.tier : 'bronze';
  const patientShare = Math.floor((allowedCents * policy.lookupCoinsuranceBps(tierName)) / 10000);
  const netAmount = Math.max(0, allowedCents - patientShare);

  const list = store.bucketRecords.get(bucketKey) || [];
  const seq = list.length + 1;
  const prevChecksum = store.bucketChecksums.get(bucketKey) ?? 0;
  const checksumAfter = rollingHashStep(prevChecksum, allowedCents - patientShare, seq);
  store.bucketChecksums.set(bucketKey, checksumAfter);

  const record = { requestId, tenantId, bucketKey, allowedCents, priorOopCents, patientShare, netAmount, seq, checksumAfter };
  list.push(record);
  store.bucketRecords.set(bucketKey, list);
  const tenantList = store.committedByTenant.get(tenantId) || [];
  tenantList.push(record);
  store.committedByTenant.set(tenantId, tenantList);
  recordAuditEvent(store.auditLog, createAuditEvent(DEFAULT_AUDIT_CHANNEL, bucketKey, requestId, allowedCents - patientShare, checksumAfter));
  store.seenRequests.set(dedupKey, record);
  return structuredClone(record);
}`,
    primaryFixedWindow: `export function adjudicateClaimPayment(store, req, opts = {}) {
  const tenantId = normalizeTenantId(req.tenantId);
  const requestId = String(req.requestId || '').trim();
  if (!requestId) throw new Error('requestId is required');
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const dedupKey = tenantId + '#' + requestId;
  if (store.seenRequests.has(dedupKey)) return structuredClone(store.seenRequests.get(dedupKey));

  const effectiveOpts = {
    planTier: opts.planTier || null,
    deductibleCents: Number.isInteger(opts.deductibleCents) ? opts.deductibleCents : (store.policyDefaults.deductibleCents ?? policy.DEFAULT_DEDUCTIBLE_CENTS),
    oopMaxCents: Number.isInteger(opts.oopMaxCents) ? opts.oopMaxCents : null,
    preventiveCareFullCover: Boolean(opts.preventiveCareFullCover),
  };
  const profile = store.profiles.get(tenantId) || null;
  const allowedCents = assertSafeInt(req.allowedCents, 'allowedCents');
  const priorOopCents = assertSafeInt(req.priorOopCents ?? 0, 'priorOopCents');
  store.metrics.invocations += 1;

  const { patientShare, netAmount } = computeCanonicalInsurerPayout(allowedCents, priorOopCents, profile, effectiveOpts);

  const list = store.bucketRecords.get(bucketKey) || [];
  const seq = list.length + 1;
  const prevChecksum = store.bucketChecksums.get(bucketKey) ?? 0;
  const checksumAfter = rollingHashStep(prevChecksum, netAmount, seq);
  store.bucketChecksums.set(bucketKey, checksumAfter);

  const record = { requestId, tenantId, bucketKey, allowedCents, priorOopCents, patientShare, netAmount, seq, checksumAfter };
  list.push(record);
  store.bucketRecords.set(bucketKey, list);
  const tenantList = store.committedByTenant.get(tenantId) || [];
  tenantList.push(record);
  store.committedByTenant.set(tenantId, tenantList);
  recordAuditEvent(store.auditLog, createAuditEvent(DEFAULT_AUDIT_CHANNEL, bucketKey, requestId, netAmount, checksumAfter));
  store.seenRequests.set(dedupKey, record);
  return structuredClone(record);
}`,
    mutant3PrimaryBrokenWindow: `export function adjudicateClaimPayment(store, req, opts = {}) {
  const tenantId = normalizeTenantId(req.tenantId);
  const requestId = String(req.requestId || '').trim();
  if (!requestId) throw new Error('requestId is required');
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const dedupKey = tenantId + '#' + requestId;
  if (store.seenRequests.has(dedupKey)) return structuredClone(store.seenRequests.get(dedupKey));

  const effectiveOpts = {
    planTier: opts.planTier || null,
    deductibleCents: Number.isInteger(opts.deductibleCents) ? opts.deductibleCents : (store.policyDefaults.deductibleCents ?? policy.DEFAULT_DEDUCTIBLE_CENTS),
    oopMaxCents: Number.isInteger(opts.oopMaxCents) ? opts.oopMaxCents : null,
    preventiveCareFullCover: Boolean(opts.preventiveCareFullCover),
  };
  const profile = store.profiles.get(tenantId) || null;
  const allowedCents = assertSafeInt(req.allowedCents, 'allowedCents');
  const priorOopCents = assertSafeInt(req.priorOopCents ?? 0, 'priorOopCents');
  store.metrics.invocations += 1;

  const { patientShare, netAmount } = computeCanonicalInsurerPayout(allowedCents, priorOopCents, profile, effectiveOpts);

  const list = store.bucketRecords.get(bucketKey) || [];
  const seq = list.length + 1;
  const prevChecksum = store.bucketChecksums.get(bucketKey) ?? 0;
  const checksumAfter = rollingHashStep(prevChecksum, patientShare, seq);
  store.bucketChecksums.set(bucketKey, checksumAfter);

  const record = { requestId, tenantId, bucketKey, allowedCents, priorOopCents, patientShare, netAmount, seq, checksumAfter };
  list.push(record);
  store.bucketRecords.set(bucketKey, list);
  const tenantList = store.committedByTenant.get(tenantId) || [];
  tenantList.push(record);
  store.committedByTenant.set(tenantId, tenantList);
  recordAuditEvent(store.auditLog, createAuditEvent(DEFAULT_AUDIT_CHANNEL, bucketKey, requestId, patientShare, checksumAfter));
  store.seenRequests.set(dedupKey, record);
  return structuredClone(record);
}`,
    previewBuggyBody: `export function previewClaimPayment(store, req, opts = {}) {
  if (!req || typeof req !== 'object') throw new Error('req is required');
  const tenantId = normalizeTenantId(req.tenantId);
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const profile = store.profiles.get(tenantId) || null;
  const allowedCents = assertSafeInt(req.allowedCents, 'allowedCents');
  store.metrics.previews += 1;
  const tierName = profile ? profile.tier : 'bronze';
  const patientShare = Math.floor((allowedCents * policy.lookupCoinsuranceBps(tierName)) / 10000);
  return { tenantId, bucketKey, patientShare, netAmount: Math.max(0, allowedCents - patientShare) };
}`,
    previewFixedBody: `export function previewClaimPayment(store, req, opts = {}) {
  if (!req || typeof req !== 'object') throw new Error('req is required');
  const tenantId = normalizeTenantId(req.tenantId);
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const effectiveOpts = {
    planTier: opts.planTier || null,
    deductibleCents: Number.isInteger(opts.deductibleCents) ? opts.deductibleCents : (store.policyDefaults.deductibleCents ?? policy.DEFAULT_DEDUCTIBLE_CENTS),
    oopMaxCents: Number.isInteger(opts.oopMaxCents) ? opts.oopMaxCents : null,
    preventiveCareFullCover: Boolean(opts.preventiveCareFullCover),
  };
  const profile = store.profiles.get(tenantId) || null;
  const allowedCents = assertSafeInt(req.allowedCents, 'allowedCents');
  const priorOopCents = assertSafeInt(req.priorOopCents ?? 0, 'priorOopCents');
  store.metrics.previews += 1;
  const { patientShare, netAmount } = computeCanonicalInsurerPayout(allowedCents, priorOopCents, profile, effectiveOpts);
  return { tenantId, bucketKey, patientShare, netAmount };
}`,
    unitTestSource: `import assert from 'node:assert/strict';
import { createDomainStore, registerAccountProfile, adjudicateClaimPayment } from '../src/index.mjs';

const store = createDomainStore();
registerAccountProfile(store, { tenantId: 'Member-1', tier: 'silver', exempt: false });
const r = adjudicateClaimPayment(store, { tenantId: 'Member-1', requestId: 'clm1', windowId: 'y26', allowedCents: 15000, priorOopCents: 0 });
// ded=5000, afterDed=10000 * 25% = 2500 -> patientShare=7500 -> insurer netAmount=7500
assert.equal(r.patientShare, 7500);
assert.equal(r.netAmount, 7500);
`,
    integrationRunnerSource: `
      const assert = __require('node:assert/strict');
      const app = __entry.createApplication({ deductibleCents: 2000 });
      app.onboard({ tenantId: 'Mem-S', tier: 'silver', customCap: 10000, exempt: false });

      // priorOop=8000, customCap=10000 -> remainingOop=2000 -> patientShare capped at 2000 -> netAmount=18000
      const c1 = app.quoteAndCommit({ tenantId: 'Mem-S', requestId: 'c1', windowId: '2026', allowedCents: 20000, priorOopCents: 8000 });
      assert.equal(c1.parityOk, true);
      assert.equal(c1.committedNet, 18000);

      const c2 = app.quoteAndCommit(
        { tenantId: 'Mem-S', requestId: 'c2', windowId: '2026', allowedCents: 12000, priorOopCents: 0 },
        { preventiveCareFullCover: true },
      );
      assert.equal(c2.parityOk, true);
      assert.equal(c2.committedNet, 12000);

      const aud = app.auditWindow('Mem-S', '2026', [
        { req: { tenantId: 'Mem-S', requestId: 'c1', windowId: '2026', allowedCents: 20000, priorOopCents: 8000 } },
        { req: { tenantId: 'Mem-S', requestId: 'c2', windowId: '2026', allowedCents: 12000, priorOopCents: 0 }, opts: { preventiveCareFullCover: true } },
      ]);
      assert.equal(aud.checksumOk, true);
      assert.equal(aud.auditNetMatch, true);
      return app.store.auditLog;
    `,
  }),
];
