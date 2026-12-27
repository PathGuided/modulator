import { buildFisheyeRepositoryTask } from './task-builder.mjs';

export const TASKS_PART2 = [
  buildFisheyeRepositoryTask({
    id: 'energy-grid-tou-demand-settlement',
    slug: 'grid-tou',
    title: 'Smart-Grid Time-of-Use Peak Demand & Solar Export Credit Settlement Drift',
    policySource: `export const TARIFF_PEAK_CENTS_PER_KWH = {
  residential: 24,
  commercial: 19,
  industrial: 14,
};
export const OFFPEAK_RATIO_BPS = 5000;
export const SOLAR_EXPORT_CREDIT_CENTS = 11;
export const DEFAULT_BILL_CAP_CENTS = 180000;

export function lookupPeakRate(tier) {
  return TARIFF_PEAK_CENTS_PER_KWH[tier] ?? TARIFF_PEAK_CENTS_PER_KWH.residential;
}`,
    canonicalHelperName: 'computeCanonicalTouCharge',
    canonicalHelperSource: `function computeCanonicalTouCharge(peakKwh, offpeakKwh, solarExportKwh, profile, effectiveOpts) {
  assertSafeInt(peakKwh, 'peakKwh');
  assertSafeInt(offpeakKwh, 'offpeakKwh');
  assertSafeInt(solarExportKwh, 'solarExportKwh');
  if (effectiveOpts.emergencyGridRelief || (profile && profile.exempt)) {
    return { grossEnergyCents: 0, netAmount: 0 };
  }
  const tier = effectiveOpts.tariffClass || (profile ? profile.tier : 'residential');
  const peakRate = policy.lookupPeakRate(tier);
  const offRate = Math.floor((peakRate * policy.OFFPEAK_RATIO_BPS) / 10000);
  const grossEnergyCents = Math.max(0, peakKwh) * peakRate + Math.max(0, offpeakKwh) * offRate;
  const solarCredit = Math.max(0, solarExportKwh) * Math.max(0, effectiveOpts.solarCreditRateCents);
  const afterCredit = Math.max(0, grossEnergyCents - solarCredit);
  const cap = Number.isInteger(effectiveOpts.billCapCents)
    ? effectiveOpts.billCapCents
    : profile && Number.isInteger(profile.customCap)
      ? profile.customCap
      : policy.DEFAULT_BILL_CAP_CENTS;
  return { grossEnergyCents, netAmount: clampInt(afterCredit, 0, Math.max(0, cap)) };
}`,
    primaryFnName: 'settleMeterInterval',
    previewFnName: 'previewMeterInterval',
    primaryBuggyWindow: `export function settleMeterInterval(store, req, opts = {}) {
  const tenantId = normalizeTenantId(req.tenantId);
  const requestId = String(req.requestId || '').trim();
  if (!requestId) throw new Error('requestId is required');
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const dedupKey = tenantId + '#' + requestId;
  if (store.seenRequests.has(dedupKey)) return structuredClone(store.seenRequests.get(dedupKey));

  const effectiveOpts = {
    tariffClass: opts.tariffClass || null,
    solarCreditRateCents: Number.isInteger(opts.solarCreditRateCents) ? opts.solarCreditRateCents : (store.policyDefaults.solarCreditRateCents ?? policy.SOLAR_EXPORT_CREDIT_CENTS),
    billCapCents: Number.isInteger(opts.billCapCents) ? opts.billCapCents : null,
    emergencyGridRelief: Boolean(opts.emergencyGridRelief),
  };
  const profile = store.profiles.get(tenantId) || null;
  const peakKwh = assertSafeInt(req.peakKwh, 'peakKwh');
  const offpeakKwh = assertSafeInt(req.offpeakKwh ?? 0, 'offpeakKwh');
  const solarExportKwh = assertSafeInt(req.solarExportKwh ?? 0, 'solarExportKwh');
  store.metrics.invocations += 1;

  const tierName = profile ? profile.tier : 'residential';
  const grossEnergyCents = (peakKwh + offpeakKwh) * policy.lookupPeakRate(tierName);
  const netAmount = grossEnergyCents;

  const list = store.bucketRecords.get(bucketKey) || [];
  const seq = list.length + 1;
  const prevChecksum = store.bucketChecksums.get(bucketKey) ?? 0;
  const checksumAfter = rollingHashStep(prevChecksum, grossEnergyCents, seq);
  store.bucketChecksums.set(bucketKey, checksumAfter);

  const record = { requestId, tenantId, bucketKey, peakKwh, offpeakKwh, solarExportKwh, grossEnergyCents, netAmount, seq, checksumAfter };
  list.push(record);
  store.bucketRecords.set(bucketKey, list);
  const tenantList = store.committedByTenant.get(tenantId) || [];
  tenantList.push(record);
  store.committedByTenant.set(tenantId, tenantList);
  recordAuditEvent(store.auditLog, createAuditEvent(DEFAULT_AUDIT_CHANNEL, bucketKey, requestId, grossEnergyCents, checksumAfter));
  store.seenRequests.set(dedupKey, record);
  return structuredClone(record);
}`,
    primaryFixedWindow: `export function settleMeterInterval(store, req, opts = {}) {
  const tenantId = normalizeTenantId(req.tenantId);
  const requestId = String(req.requestId || '').trim();
  if (!requestId) throw new Error('requestId is required');
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const dedupKey = tenantId + '#' + requestId;
  if (store.seenRequests.has(dedupKey)) return structuredClone(store.seenRequests.get(dedupKey));

  const effectiveOpts = {
    tariffClass: opts.tariffClass || null,
    solarCreditRateCents: Number.isInteger(opts.solarCreditRateCents) ? opts.solarCreditRateCents : (store.policyDefaults.solarCreditRateCents ?? policy.SOLAR_EXPORT_CREDIT_CENTS),
    billCapCents: Number.isInteger(opts.billCapCents) ? opts.billCapCents : null,
    emergencyGridRelief: Boolean(opts.emergencyGridRelief),
  };
  const profile = store.profiles.get(tenantId) || null;
  const peakKwh = assertSafeInt(req.peakKwh, 'peakKwh');
  const offpeakKwh = assertSafeInt(req.offpeakKwh ?? 0, 'offpeakKwh');
  const solarExportKwh = assertSafeInt(req.solarExportKwh ?? 0, 'solarExportKwh');
  store.metrics.invocations += 1;

  const { grossEnergyCents, netAmount } = computeCanonicalTouCharge(peakKwh, offpeakKwh, solarExportKwh, profile, effectiveOpts);

  const list = store.bucketRecords.get(bucketKey) || [];
  const seq = list.length + 1;
  const prevChecksum = store.bucketChecksums.get(bucketKey) ?? 0;
  const checksumAfter = rollingHashStep(prevChecksum, netAmount, seq);
  store.bucketChecksums.set(bucketKey, checksumAfter);

  const record = { requestId, tenantId, bucketKey, peakKwh, offpeakKwh, solarExportKwh, grossEnergyCents, netAmount, seq, checksumAfter };
  list.push(record);
  store.bucketRecords.set(bucketKey, list);
  const tenantList = store.committedByTenant.get(tenantId) || [];
  tenantList.push(record);
  store.committedByTenant.set(tenantId, tenantList);
  recordAuditEvent(store.auditLog, createAuditEvent(DEFAULT_AUDIT_CHANNEL, bucketKey, requestId, netAmount, checksumAfter));
  store.seenRequests.set(dedupKey, record);
  return structuredClone(record);
}`,
    mutant3PrimaryBrokenWindow: `export function settleMeterInterval(store, req, opts = {}) {
  const tenantId = normalizeTenantId(req.tenantId);
  const requestId = String(req.requestId || '').trim();
  if (!requestId) throw new Error('requestId is required');
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const dedupKey = tenantId + '#' + requestId;
  if (store.seenRequests.has(dedupKey)) return structuredClone(store.seenRequests.get(dedupKey));

  const effectiveOpts = {
    tariffClass: opts.tariffClass || null,
    solarCreditRateCents: Number.isInteger(opts.solarCreditRateCents) ? opts.solarCreditRateCents : (store.policyDefaults.solarCreditRateCents ?? policy.SOLAR_EXPORT_CREDIT_CENTS),
    billCapCents: Number.isInteger(opts.billCapCents) ? opts.billCapCents : null,
    emergencyGridRelief: Boolean(opts.emergencyGridRelief),
  };
  const profile = store.profiles.get(tenantId) || null;
  const peakKwh = assertSafeInt(req.peakKwh, 'peakKwh');
  const offpeakKwh = assertSafeInt(req.offpeakKwh ?? 0, 'offpeakKwh');
  const solarExportKwh = assertSafeInt(req.solarExportKwh ?? 0, 'solarExportKwh');
  store.metrics.invocations += 1;

  const { grossEnergyCents, netAmount } = computeCanonicalTouCharge(peakKwh, offpeakKwh, solarExportKwh, profile, effectiveOpts);

  const list = store.bucketRecords.get(bucketKey) || [];
  const seq = list.length + 1;
  const prevChecksum = store.bucketChecksums.get(bucketKey) ?? 0;
  const checksumAfter = rollingHashStep(prevChecksum, grossEnergyCents, seq);
  store.bucketChecksums.set(bucketKey, checksumAfter);

  const record = { requestId, tenantId, bucketKey, peakKwh, offpeakKwh, solarExportKwh, grossEnergyCents, netAmount, seq, checksumAfter };
  list.push(record);
  store.bucketRecords.set(bucketKey, list);
  const tenantList = store.committedByTenant.get(tenantId) || [];
  tenantList.push(record);
  store.committedByTenant.set(tenantId, tenantList);
  recordAuditEvent(store.auditLog, createAuditEvent(DEFAULT_AUDIT_CHANNEL, bucketKey, requestId, grossEnergyCents, checksumAfter));
  store.seenRequests.set(dedupKey, record);
  return structuredClone(record);
}`,
    previewBuggyBody: `export function previewMeterInterval(store, req, opts = {}) {
  if (!req || typeof req !== 'object') throw new Error('req is required');
  const tenantId = normalizeTenantId(req.tenantId);
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const profile = store.profiles.get(tenantId) || null;
  const peakKwh = assertSafeInt(req.peakKwh, 'peakKwh');
  const offpeakKwh = assertSafeInt(req.offpeakKwh ?? 0, 'offpeakKwh');
  store.metrics.previews += 1;
  const tierName = profile ? profile.tier : 'residential';
  const grossEnergyCents = (peakKwh + offpeakKwh) * policy.lookupPeakRate(tierName);
  return { tenantId, bucketKey, grossEnergyCents, netAmount: grossEnergyCents };
}`,
    previewFixedBody: `export function previewMeterInterval(store, req, opts = {}) {
  if (!req || typeof req !== 'object') throw new Error('req is required');
  const tenantId = normalizeTenantId(req.tenantId);
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const effectiveOpts = {
    tariffClass: opts.tariffClass || null,
    solarCreditRateCents: Number.isInteger(opts.solarCreditRateCents) ? opts.solarCreditRateCents : (store.policyDefaults.solarCreditRateCents ?? policy.SOLAR_EXPORT_CREDIT_CENTS),
    billCapCents: Number.isInteger(opts.billCapCents) ? opts.billCapCents : null,
    emergencyGridRelief: Boolean(opts.emergencyGridRelief),
  };
  const profile = store.profiles.get(tenantId) || null;
  const peakKwh = assertSafeInt(req.peakKwh, 'peakKwh');
  const offpeakKwh = assertSafeInt(req.offpeakKwh ?? 0, 'offpeakKwh');
  const solarExportKwh = assertSafeInt(req.solarExportKwh ?? 0, 'solarExportKwh');
  store.metrics.previews += 1;
  const { grossEnergyCents, netAmount } = computeCanonicalTouCharge(peakKwh, offpeakKwh, solarExportKwh, profile, effectiveOpts);
  return { tenantId, bucketKey, grossEnergyCents, netAmount };
}`,
    unitTestSource: `import assert from 'node:assert/strict';
import { createDomainStore, registerAccountProfile, settleMeterInterval } from '../src/index.mjs';

const store = createDomainStore();
registerAccountProfile(store, { tenantId: 'Home-1', tier: 'residential', exempt: false });
const r = settleMeterInterval(store, { tenantId: 'Home-1', requestId: 'm1', windowId: 'jul', peakKwh: 100, offpeakKwh: 50, solarExportKwh: 20 });
// 100*24 + 50*12 = 3000 - 20*11 = 2780
assert.equal(r.netAmount, 2780);
`,
    integrationRunnerSource: `
      const assert = __require('node:assert/strict');
      const app = __entry.createApplication({ solarCreditRateCents: 15 });
      app.onboard({ tenantId: 'Plant-1', tier: 'industrial', customCap: 2000, exempt: false });

      // peakRate=14, offRate=7 -> 100*14 + 200*7 = 2800 - 40*15 (600) = 2200 -> capped at 2000
      const c1 = app.quoteAndCommit({ tenantId: 'Plant-1', requestId: 'g1', windowId: 'aug', peakKwh: 100, offpeakKwh: 200, solarExportKwh: 40 });
      assert.equal(c1.parityOk, true);
      assert.equal(c1.committedNet, 2000);

      const c2 = app.quoteAndCommit(
        { tenantId: 'Plant-1', requestId: 'g2', windowId: 'aug', peakKwh: 100, offpeakKwh: 100, solarExportKwh: 20 },
        { solarCreditRateCents: 10, billCapCents: 5000 },
      );
      // 1400 + 700 - 200 = 1900
      assert.equal(c2.parityOk, true);
      assert.equal(c2.committedNet, 1900);

      const aud = app.auditWindow('Plant-1', 'aug', [
        { req: { tenantId: 'Plant-1', requestId: 'g1', windowId: 'aug', peakKwh: 100, offpeakKwh: 200, solarExportKwh: 40 } },
        { req: { tenantId: 'Plant-1', requestId: 'g2', windowId: 'aug', peakKwh: 100, offpeakKwh: 100, solarExportKwh: 20 }, opts: { solarCreditRateCents: 10, billCapCents: 5000 } },
      ]);
      assert.equal(aud.checksumOk, true);
      assert.equal(aud.auditNetMatch, true);
      return app.store.auditLog;
    `,
  }),

  buildFisheyeRepositoryTask({
    id: 'insurance-fleet-telematics-premium',
    slug: 'fleet-premium',
    title: 'Commercial Fleet Telematics Safety Rebate & Minimum Vehicle Floor Drift',
    policySource: `export const CLASS_PREMIUM_CENTS_PER_VEHICLE = {
  van: 14000,
  boxtruck: 22000,
  semi: 36000,
};
export const DEFAULT_MIN_VEHICLE_FLOOR_CENTS = 9000;
export const DEFAULT_FLEET_CAP_CENTS = 500000;

export function lookupClassPremium(tier) {
  return CLASS_PREMIUM_CENTS_PER_VEHICLE[tier] ?? CLASS_PREMIUM_CENTS_PER_VEHICLE.van;
}`,
    canonicalHelperName: 'computeCanonicalFleetPremium',
    canonicalHelperSource: `function computeCanonicalFleetPremium(vehicleCount, safetyScoreBps, profile, effectiveOpts) {
  assertSafeInt(vehicleCount, 'vehicleCount');
  assertSafeInt(safetyScoreBps, 'safetyScoreBps');
  if (vehicleCount <= 0 || effectiveOpts.laidUpWaiver || (profile && profile.exempt)) {
    return { perVehicleNet: 0, netAmount: 0 };
  }
  const tier = effectiveOpts.vehicleClass || (profile ? profile.tier : 'van');
  const basePerVeh = policy.lookupClassPremium(tier);
  const rebateBps = clampInt(safetyScoreBps, 0, 3500);
  const discounted = basePerVeh - Math.floor((basePerVeh * rebateBps) / 10000);
  const perVehicleNet = Math.max(effectiveOpts.minVehicleFloorCents, discounted);
  const rawTotal = vehicleCount * perVehicleNet;
  const cap = Number.isInteger(effectiveOpts.fleetCapCents)
    ? effectiveOpts.fleetCapCents
    : profile && Number.isInteger(profile.customCap)
      ? profile.customCap
      : policy.DEFAULT_FLEET_CAP_CENTS;
  return { perVehicleNet, netAmount: clampInt(rawTotal, 0, Math.max(0, cap)) };
}`,
    primaryFnName: 'bindFleetPolicyWindow',
    previewFnName: 'previewFleetPolicyWindow',
    primaryBuggyWindow: `export function bindFleetPolicyWindow(store, req, opts = {}) {
  const tenantId = normalizeTenantId(req.tenantId);
  const requestId = String(req.requestId || '').trim();
  if (!requestId) throw new Error('requestId is required');
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const dedupKey = tenantId + '#' + requestId;
  if (store.seenRequests.has(dedupKey)) return structuredClone(store.seenRequests.get(dedupKey));

  const effectiveOpts = {
    vehicleClass: opts.vehicleClass || null,
    minVehicleFloorCents: Number.isInteger(opts.minVehicleFloorCents) ? opts.minVehicleFloorCents : (store.policyDefaults.minVehicleFloorCents ?? policy.DEFAULT_MIN_VEHICLE_FLOOR_CENTS),
    fleetCapCents: Number.isInteger(opts.fleetCapCents) ? opts.fleetCapCents : null,
    laidUpWaiver: Boolean(opts.laidUpWaiver),
  };
  const profile = store.profiles.get(tenantId) || null;
  const vehicleCount = assertSafeInt(req.vehicleCount, 'vehicleCount');
  const safetyScoreBps = assertSafeInt(req.safetyScoreBps ?? 0, 'safetyScoreBps');
  store.metrics.invocations += 1;

  const tierName = profile ? profile.tier : 'van';
  const perVehicleNet = policy.lookupClassPremium(tierName);
  const netAmount = vehicleCount * perVehicleNet;

  const list = store.bucketRecords.get(bucketKey) || [];
  const seq = list.length + 1;
  const prevChecksum = store.bucketChecksums.get(bucketKey) ?? 0;
  const checksumAfter = rollingHashStep(prevChecksum, vehicleCount * perVehicleNet, seq);
  store.bucketChecksums.set(bucketKey, checksumAfter);

  const record = { requestId, tenantId, bucketKey, vehicleCount, safetyScoreBps, perVehicleNet, netAmount, seq, checksumAfter };
  list.push(record);
  store.bucketRecords.set(bucketKey, list);
  const tenantList = store.committedByTenant.get(tenantId) || [];
  tenantList.push(record);
  store.committedByTenant.set(tenantId, tenantList);
  recordAuditEvent(store.auditLog, createAuditEvent(DEFAULT_AUDIT_CHANNEL, bucketKey, requestId, vehicleCount * perVehicleNet, checksumAfter));
  store.seenRequests.set(dedupKey, record);
  return structuredClone(record);
}`,
    primaryFixedWindow: `export function bindFleetPolicyWindow(store, req, opts = {}) {
  const tenantId = normalizeTenantId(req.tenantId);
  const requestId = String(req.requestId || '').trim();
  if (!requestId) throw new Error('requestId is required');
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const dedupKey = tenantId + '#' + requestId;
  if (store.seenRequests.has(dedupKey)) return structuredClone(store.seenRequests.get(dedupKey));

  const effectiveOpts = {
    vehicleClass: opts.vehicleClass || null,
    minVehicleFloorCents: Number.isInteger(opts.minVehicleFloorCents) ? opts.minVehicleFloorCents : (store.policyDefaults.minVehicleFloorCents ?? policy.DEFAULT_MIN_VEHICLE_FLOOR_CENTS),
    fleetCapCents: Number.isInteger(opts.fleetCapCents) ? opts.fleetCapCents : null,
    laidUpWaiver: Boolean(opts.laidUpWaiver),
  };
  const profile = store.profiles.get(tenantId) || null;
  const vehicleCount = assertSafeInt(req.vehicleCount, 'vehicleCount');
  const safetyScoreBps = assertSafeInt(req.safetyScoreBps ?? 0, 'safetyScoreBps');
  store.metrics.invocations += 1;

  const { perVehicleNet, netAmount } = computeCanonicalFleetPremium(vehicleCount, safetyScoreBps, profile, effectiveOpts);

  const list = store.bucketRecords.get(bucketKey) || [];
  const seq = list.length + 1;
  const prevChecksum = store.bucketChecksums.get(bucketKey) ?? 0;
  const checksumAfter = rollingHashStep(prevChecksum, netAmount, seq);
  store.bucketChecksums.set(bucketKey, checksumAfter);

  const record = { requestId, tenantId, bucketKey, vehicleCount, safetyScoreBps, perVehicleNet, netAmount, seq, checksumAfter };
  list.push(record);
  store.bucketRecords.set(bucketKey, list);
  const tenantList = store.committedByTenant.get(tenantId) || [];
  tenantList.push(record);
  store.committedByTenant.set(tenantId, tenantList);
  recordAuditEvent(store.auditLog, createAuditEvent(DEFAULT_AUDIT_CHANNEL, bucketKey, requestId, netAmount, checksumAfter));
  store.seenRequests.set(dedupKey, record);
  return structuredClone(record);
}`,
    mutant3PrimaryBrokenWindow: `export function bindFleetPolicyWindow(store, req, opts = {}) {
  const tenantId = normalizeTenantId(req.tenantId);
  const requestId = String(req.requestId || '').trim();
  if (!requestId) throw new Error('requestId is required');
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const dedupKey = tenantId + '#' + requestId;
  if (store.seenRequests.has(dedupKey)) return structuredClone(store.seenRequests.get(dedupKey));

  const effectiveOpts = {
    vehicleClass: opts.vehicleClass || null,
    minVehicleFloorCents: Number.isInteger(opts.minVehicleFloorCents) ? opts.minVehicleFloorCents : (store.policyDefaults.minVehicleFloorCents ?? policy.DEFAULT_MIN_VEHICLE_FLOOR_CENTS),
    fleetCapCents: Number.isInteger(opts.fleetCapCents) ? opts.fleetCapCents : null,
    laidUpWaiver: Boolean(opts.laidUpWaiver),
  };
  const profile = store.profiles.get(tenantId) || null;
  const vehicleCount = assertSafeInt(req.vehicleCount, 'vehicleCount');
  const safetyScoreBps = assertSafeInt(req.safetyScoreBps ?? 0, 'safetyScoreBps');
  store.metrics.invocations += 1;

  const { perVehicleNet, netAmount } = computeCanonicalFleetPremium(vehicleCount, safetyScoreBps, profile, effectiveOpts);

  const list = store.bucketRecords.get(bucketKey) || [];
  const seq = list.length + 1;
  const prevChecksum = store.bucketChecksums.get(bucketKey) ?? 0;
  const checksumAfter = rollingHashStep(prevChecksum, perVehicleNet, seq);
  store.bucketChecksums.set(bucketKey, checksumAfter);

  const record = { requestId, tenantId, bucketKey, vehicleCount, safetyScoreBps, perVehicleNet, netAmount, seq, checksumAfter };
  list.push(record);
  store.bucketRecords.set(bucketKey, list);
  const tenantList = store.committedByTenant.get(tenantId) || [];
  tenantList.push(record);
  store.committedByTenant.set(tenantId, tenantList);
  recordAuditEvent(store.auditLog, createAuditEvent(DEFAULT_AUDIT_CHANNEL, bucketKey, requestId, perVehicleNet, checksumAfter));
  store.seenRequests.set(dedupKey, record);
  return structuredClone(record);
}`,
    previewBuggyBody: `export function previewFleetPolicyWindow(store, req, opts = {}) {
  if (!req || typeof req !== 'object') throw new Error('req is required');
  const tenantId = normalizeTenantId(req.tenantId);
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const profile = store.profiles.get(tenantId) || null;
  const vehicleCount = assertSafeInt(req.vehicleCount, 'vehicleCount');
  store.metrics.previews += 1;
  const perVehicleNet = policy.lookupClassPremium(profile ? profile.tier : 'van');
  return { tenantId, bucketKey, perVehicleNet, netAmount: vehicleCount * perVehicleNet };
}`,
    previewFixedBody: `export function previewFleetPolicyWindow(store, req, opts = {}) {
  if (!req || typeof req !== 'object') throw new Error('req is required');
  const tenantId = normalizeTenantId(req.tenantId);
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const effectiveOpts = {
    vehicleClass: opts.vehicleClass || null,
    minVehicleFloorCents: Number.isInteger(opts.minVehicleFloorCents) ? opts.minVehicleFloorCents : (store.policyDefaults.minVehicleFloorCents ?? policy.DEFAULT_MIN_VEHICLE_FLOOR_CENTS),
    fleetCapCents: Number.isInteger(opts.fleetCapCents) ? opts.fleetCapCents : null,
    laidUpWaiver: Boolean(opts.laidUpWaiver),
  };
  const profile = store.profiles.get(tenantId) || null;
  const vehicleCount = assertSafeInt(req.vehicleCount, 'vehicleCount');
  const safetyScoreBps = assertSafeInt(req.safetyScoreBps ?? 0, 'safetyScoreBps');
  store.metrics.previews += 1;
  const { perVehicleNet, netAmount } = computeCanonicalFleetPremium(vehicleCount, safetyScoreBps, profile, effectiveOpts);
  return { tenantId, bucketKey, perVehicleNet, netAmount };
}`,
    unitTestSource: `import assert from 'node:assert/strict';
import { createDomainStore, registerAccountProfile, bindFleetPolicyWindow } from '../src/index.mjs';

const store = createDomainStore();
registerAccountProfile(store, { tenantId: 'Fleet-A', tier: 'van', exempt: false });
const r = bindFleetPolicyWindow(store, { tenantId: 'Fleet-A', requestId: 'f1', windowId: 'q2', vehicleCount: 5, safetyScoreBps: 2000 });
// 14000 - 20% = 11200 >= 9000 -> 5 * 11200 = 56000
assert.equal(r.perVehicleNet, 11200);
assert.equal(r.netAmount, 56000);
`,
    integrationRunnerSource: `
      const assert = __require('node:assert/strict');
      const app = __entry.createApplication({ minVehicleFloorCents: 10500 });
      app.onboard({ tenantId: 'Logistics-1', tier: 'van', customCap: 50000, exempt: false });

      // 14000 - 35% max rebate (4900) = 9100 -> raised to floor 10500 -> 5 * 10500 = 52500 -> capped at 50000
      const c1 = app.quoteAndCommit({ tenantId: 'Logistics-1', requestId: 'p1', windowId: 'q3', vehicleCount: 5, safetyScoreBps: 5000 });
      assert.equal(c1.parityOk, true);
      assert.equal(c1.committedNet, 50000);

      const c2 = app.quoteAndCommit(
        { tenantId: 'Logistics-1', requestId: 'p2', windowId: 'q3', vehicleCount: 2, safetyScoreBps: 1000 },
        { fleetCapCents: 90000 },
      );
      // 14000 - 1400 = 12600 * 2 = 25200
      assert.equal(c2.parityOk, true);
      assert.equal(c2.committedNet, 25200);

      const aud = app.auditWindow('Logistics-1', 'q3', [
        { req: { tenantId: 'Logistics-1', requestId: 'p1', windowId: 'q3', vehicleCount: 5, safetyScoreBps: 5000 } },
        { req: { tenantId: 'Logistics-1', requestId: 'p2', windowId: 'q3', vehicleCount: 2, safetyScoreBps: 1000 }, opts: { fleetCapCents: 90000 } },
      ]);
      assert.equal(aud.checksumOk, true);
      assert.equal(aud.auditNetMatch, true);
      return app.store.auditLog;
    `,
  }),

  buildFisheyeRepositoryTask({
    id: 'telecom-roaming-zone-clearing',
    slug: 'roaming-clearing',
    title: 'Telecom Wholesale Roaming Megabyte Clearing & Bilateral Treaty Cap Drift',
    policySource: `export const ZONE_CENTS_PER_MB = {
  zone1: 2,
  zone2: 7,
  satellite: 45,
};
export const DEFAULT_FREE_SIGNALING_MB = 15;
export const DEFAULT_BILATERAL_CAP_CENTS = 75000;

export function lookupZoneRate(tier) {
  return ZONE_CENTS_PER_MB[tier] ?? ZONE_CENTS_PER_MB.zone2;
}`,
    canonicalHelperName: 'computeCanonicalRoamingClearing',
    canonicalHelperSource: `function computeCanonicalRoamingClearing(rawMb, signalingMb, profile, effectiveOpts) {
  assertSafeInt(rawMb, 'rawMb');
  assertSafeInt(signalingMb, 'signalingMb');
  if (rawMb <= 0 || effectiveOpts.diplomaticExempt || (profile && profile.exempt)) {
    return { chargeableMb: 0, netAmount: 0 };
  }
  const tier = effectiveOpts.zoneOverride || (profile ? profile.tier : 'zone2');
  const deductibleSig = Math.min(Math.max(0, signalingMb), Math.max(0, effectiveOpts.freeSignalingMb));
  const chargeableMb = Math.max(0, rawMb - deductibleSig);
  const gross = chargeableMb * policy.lookupZoneRate(tier);
  const treatyDisc = Math.floor((gross * Math.max(0, effectiveOpts.treatyDiscountBps)) / 10000);
  const cap = Number.isInteger(effectiveOpts.bilateralCapCents)
    ? effectiveOpts.bilateralCapCents
    : profile && Number.isInteger(profile.customCap)
      ? profile.customCap
      : policy.DEFAULT_BILATERAL_CAP_CENTS;
  return { chargeableMb, netAmount: clampInt(Math.max(0, gross - treatyDisc), 0, Math.max(0, cap)) };
}`,
    primaryFnName: 'clearRoamingTapBatch',
    previewFnName: 'previewRoamingTapBatch',
    primaryBuggyWindow: `export function clearRoamingTapBatch(store, req, opts = {}) {
  const tenantId = normalizeTenantId(req.tenantId);
  const requestId = String(req.requestId || '').trim();
  if (!requestId) throw new Error('requestId is required');
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const dedupKey = tenantId + '#' + requestId;
  if (store.seenRequests.has(dedupKey)) return structuredClone(store.seenRequests.get(dedupKey));

  const effectiveOpts = {
    zoneOverride: opts.zoneOverride || null,
    freeSignalingMb: Number.isInteger(opts.freeSignalingMb) ? opts.freeSignalingMb : (store.policyDefaults.freeSignalingMb ?? policy.DEFAULT_FREE_SIGNALING_MB),
    treatyDiscountBps: Number.isInteger(opts.treatyDiscountBps) ? opts.treatyDiscountBps : (store.policyDefaults.treatyDiscountBps ?? 0),
    bilateralCapCents: Number.isInteger(opts.bilateralCapCents) ? opts.bilateralCapCents : null,
    diplomaticExempt: Boolean(opts.diplomaticExempt),
  };
  const profile = store.profiles.get(tenantId) || null;
  const rawMb = assertSafeInt(req.rawMb, 'rawMb');
  const signalingMb = assertSafeInt(req.signalingMb ?? 0, 'signalingMb');
  store.metrics.invocations += 1;

  const tierName = profile ? profile.tier : 'zone2';
  const chargeableMb = rawMb;
  const rawCost = chargeableMb * policy.lookupZoneRate(tierName);
  const netAmount = rawCost;

  const list = store.bucketRecords.get(bucketKey) || [];
  const seq = list.length + 1;
  const prevChecksum = store.bucketChecksums.get(bucketKey) ?? 0;
  const checksumAfter = rollingHashStep(prevChecksum, rawCost, seq);
  store.bucketChecksums.set(bucketKey, checksumAfter);

  const record = { requestId, tenantId, bucketKey, rawMb, signalingMb, chargeableMb, netAmount, seq, checksumAfter };
  list.push(record);
  store.bucketRecords.set(bucketKey, list);
  const tenantList = store.committedByTenant.get(tenantId) || [];
  tenantList.push(record);
  store.committedByTenant.set(tenantId, tenantList);
  recordAuditEvent(store.auditLog, createAuditEvent(DEFAULT_AUDIT_CHANNEL, bucketKey, requestId, rawCost, checksumAfter));
  store.seenRequests.set(dedupKey, record);
  return structuredClone(record);
}`,
    primaryFixedWindow: `export function clearRoamingTapBatch(store, req, opts = {}) {
  const tenantId = normalizeTenantId(req.tenantId);
  const requestId = String(req.requestId || '').trim();
  if (!requestId) throw new Error('requestId is required');
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const dedupKey = tenantId + '#' + requestId;
  if (store.seenRequests.has(dedupKey)) return structuredClone(store.seenRequests.get(dedupKey));

  const effectiveOpts = {
    zoneOverride: opts.zoneOverride || null,
    freeSignalingMb: Number.isInteger(opts.freeSignalingMb) ? opts.freeSignalingMb : (store.policyDefaults.freeSignalingMb ?? policy.DEFAULT_FREE_SIGNALING_MB),
    treatyDiscountBps: Number.isInteger(opts.treatyDiscountBps) ? opts.treatyDiscountBps : (store.policyDefaults.treatyDiscountBps ?? 0),
    bilateralCapCents: Number.isInteger(opts.bilateralCapCents) ? opts.bilateralCapCents : null,
    diplomaticExempt: Boolean(opts.diplomaticExempt),
  };
  const profile = store.profiles.get(tenantId) || null;
  const rawMb = assertSafeInt(req.rawMb, 'rawMb');
  const signalingMb = assertSafeInt(req.signalingMb ?? 0, 'signalingMb');
  store.metrics.invocations += 1;

  const { chargeableMb, netAmount } = computeCanonicalRoamingClearing(rawMb, signalingMb, profile, effectiveOpts);

  const list = store.bucketRecords.get(bucketKey) || [];
  const seq = list.length + 1;
  const prevChecksum = store.bucketChecksums.get(bucketKey) ?? 0;
  const checksumAfter = rollingHashStep(prevChecksum, netAmount, seq);
  store.bucketChecksums.set(bucketKey, checksumAfter);

  const record = { requestId, tenantId, bucketKey, rawMb, signalingMb, chargeableMb, netAmount, seq, checksumAfter };
  list.push(record);
  store.bucketRecords.set(bucketKey, list);
  const tenantList = store.committedByTenant.get(tenantId) || [];
  tenantList.push(record);
  store.committedByTenant.set(tenantId, tenantList);
  recordAuditEvent(store.auditLog, createAuditEvent(DEFAULT_AUDIT_CHANNEL, bucketKey, requestId, netAmount, checksumAfter));
  store.seenRequests.set(dedupKey, record);
  return structuredClone(record);
}`,
    mutant3PrimaryBrokenWindow: `export function clearRoamingTapBatch(store, req, opts = {}) {
  const tenantId = normalizeTenantId(req.tenantId);
  const requestId = String(req.requestId || '').trim();
  if (!requestId) throw new Error('requestId is required');
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const dedupKey = tenantId + '#' + requestId;
  if (store.seenRequests.has(dedupKey)) return structuredClone(store.seenRequests.get(dedupKey));

  const effectiveOpts = {
    zoneOverride: opts.zoneOverride || null,
    freeSignalingMb: Number.isInteger(opts.freeSignalingMb) ? opts.freeSignalingMb : (store.policyDefaults.freeSignalingMb ?? policy.DEFAULT_FREE_SIGNALING_MB),
    treatyDiscountBps: Number.isInteger(opts.treatyDiscountBps) ? opts.treatyDiscountBps : (store.policyDefaults.treatyDiscountBps ?? 0),
    bilateralCapCents: Number.isInteger(opts.bilateralCapCents) ? opts.bilateralCapCents : null,
    diplomaticExempt: Boolean(opts.diplomaticExempt),
  };
  const profile = store.profiles.get(tenantId) || null;
  const rawMb = assertSafeInt(req.rawMb, 'rawMb');
  const signalingMb = assertSafeInt(req.signalingMb ?? 0, 'signalingMb');
  store.metrics.invocations += 1;

  const { chargeableMb, netAmount } = computeCanonicalRoamingClearing(rawMb, signalingMb, profile, effectiveOpts);

  const list = store.bucketRecords.get(bucketKey) || [];
  const seq = list.length + 1;
  const prevChecksum = store.bucketChecksums.get(bucketKey) ?? 0;
  const checksumAfter = rollingHashStep(prevChecksum, chargeableMb, seq);
  store.bucketChecksums.set(bucketKey, checksumAfter);

  const record = { requestId, tenantId, bucketKey, rawMb, signalingMb, chargeableMb, netAmount, seq, checksumAfter };
  list.push(record);
  store.bucketRecords.set(bucketKey, list);
  const tenantList = store.committedByTenant.get(tenantId) || [];
  tenantList.push(record);
  store.committedByTenant.set(tenantId, tenantList);
  recordAuditEvent(store.auditLog, createAuditEvent(DEFAULT_AUDIT_CHANNEL, bucketKey, requestId, chargeableMb, checksumAfter));
  store.seenRequests.set(dedupKey, record);
  return structuredClone(record);
}`,
    previewBuggyBody: `export function previewRoamingTapBatch(store, req, opts = {}) {
  if (!req || typeof req !== 'object') throw new Error('req is required');
  const tenantId = normalizeTenantId(req.tenantId);
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const profile = store.profiles.get(tenantId) || null;
  const rawMb = assertSafeInt(req.rawMb, 'rawMb');
  store.metrics.previews += 1;
  return { tenantId, bucketKey, chargeableMb: rawMb, netAmount: rawMb * policy.lookupZoneRate(profile ? profile.tier : 'zone2') };
}`,
    previewFixedBody: `export function previewRoamingTapBatch(store, req, opts = {}) {
  if (!req || typeof req !== 'object') throw new Error('req is required');
  const tenantId = normalizeTenantId(req.tenantId);
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const effectiveOpts = {
    zoneOverride: opts.zoneOverride || null,
    freeSignalingMb: Number.isInteger(opts.freeSignalingMb) ? opts.freeSignalingMb : (store.policyDefaults.freeSignalingMb ?? policy.DEFAULT_FREE_SIGNALING_MB),
    treatyDiscountBps: Number.isInteger(opts.treatyDiscountBps) ? opts.treatyDiscountBps : (store.policyDefaults.treatyDiscountBps ?? 0),
    bilateralCapCents: Number.isInteger(opts.bilateralCapCents) ? opts.bilateralCapCents : null,
    diplomaticExempt: Boolean(opts.diplomaticExempt),
  };
  const profile = store.profiles.get(tenantId) || null;
  const rawMb = assertSafeInt(req.rawMb, 'rawMb');
  const signalingMb = assertSafeInt(req.signalingMb ?? 0, 'signalingMb');
  store.metrics.previews += 1;
  const { chargeableMb, netAmount } = computeCanonicalRoamingClearing(rawMb, signalingMb, profile, effectiveOpts);
  return { tenantId, bucketKey, chargeableMb, netAmount };
}`,
    unitTestSource: `import assert from 'node:assert/strict';
import { createDomainStore, registerAccountProfile, clearRoamingTapBatch } from '../src/index.mjs';

const store = createDomainStore();
registerAccountProfile(store, { tenantId: 'MNO-1', tier: 'zone2', exempt: false });
const r = clearRoamingTapBatch(store, { tenantId: 'MNO-1', requestId: 't1', windowId: 'd1', rawMb: 120, signalingMb: 30 });
// deductibleSig = min(30, 15) = 15 -> 105 * 7 = 735
assert.equal(r.chargeableMb, 105);
assert.equal(r.netAmount, 735);
`,
    integrationRunnerSource: `
      const assert = __require('node:assert/strict');
      const app = __entry.createApplication({ treatyDiscountBps: 2000 });
      app.onboard({ tenantId: 'Carrier-Sat', tier: 'satellite', customCap: 3000, exempt: false });

      // raw=115, sig=25 -> freeSig=15 -> 100 * 45 = 4500 - 20% (900) = 3600 -> capped at 3000
      const c1 = app.quoteAndCommit({ tenantId: 'Carrier-Sat', requestId: 'r1', windowId: 'sep', rawMb: 115, signalingMb: 25 });
      assert.equal(c1.parityOk, true);
      assert.equal(c1.committedNet, 3000);

      const c2 = app.quoteAndCommit(
        { tenantId: 'Carrier-Sat', requestId: 'r2', windowId: 'sep', rawMb: 60, signalingMb: 25 },
        { freeSignalingMb: 20, bilateralCapCents: 9000 },
      );
      // 40 * 45 = 1800 - 20% = 1440
      assert.equal(c2.parityOk, true);
      assert.equal(c2.committedNet, 1440);

      const aud = app.auditWindow('Carrier-Sat', 'sep', [
        { req: { tenantId: 'Carrier-Sat', requestId: 'r1', windowId: 'sep', rawMb: 115, signalingMb: 25 } },
        { req: { tenantId: 'Carrier-Sat', requestId: 'r2', windowId: 'sep', rawMb: 60, signalingMb: 25 }, opts: { freeSignalingMb: 20, bilateralCapCents: 9000 } },
      ]);
      assert.equal(aud.checksumOk, true);
      assert.equal(aud.auditNetMatch, true);
      return app.store.auditLog;
    `,
  }),

  buildFisheyeRepositoryTask({
    id: 'adtech-viewability-cpm-reconciliation',
    slug: 'viewability-cpm',
    title: 'Programmatic Ad Viewability Floor & Invalid-Traffic CPM Clawback Drift',
    policySource: `export const FORMAT_CPM_CENTS = {
  banner: 180,
  native: 320,
  preroll: 850,
};
export const DEFAULT_IVT_TOLERANCE_IMPS = 500;
export const DEFAULT_CAMPAIGN_CAP_CENTS = 120000;

export function lookupFormatCpm(tier) {
  return FORMAT_CPM_CENTS[tier] ?? FORMAT_CPM_CENTS.banner;
}`,
    canonicalHelperName: 'computeCanonicalAdSettlement',
    canonicalHelperSource: `function computeCanonicalAdSettlement(grossImps, ivtImps, profile, effectiveOpts) {
  assertSafeInt(grossImps, 'grossImps');
  assertSafeInt(ivtImps, 'ivtImps');
  if (grossImps <= 0 || effectiveOpts.houseAdZeroBill || (profile && profile.exempt)) {
    return { billableThousands: 0, netAmount: 0 };
  }
  const tier = effectiveOpts.formatOverride || (profile ? profile.tier : 'banner');
  const penalizedIvt = Math.max(0, ivtImps) + Math.max(0, ivtImps - Math.max(0, effectiveOpts.ivtToleranceImps));
  const cleanImps = Math.max(0, grossImps - penalizedIvt);
  const billableThousands = Math.floor(cleanImps / 1000);
  const rawSpend = billableThousands * policy.lookupFormatCpm(tier);
  const agencyDisc = Math.floor((rawSpend * Math.max(0, effectiveOpts.agencyRebateBps)) / 10000);
  const cap = Number.isInteger(effectiveOpts.campaignCapCents)
    ? effectiveOpts.campaignCapCents
    : profile && Number.isInteger(profile.customCap)
      ? profile.customCap
      : policy.DEFAULT_CAMPAIGN_CAP_CENTS;
  return { billableThousands, netAmount: clampInt(Math.max(0, rawSpend - agencyDisc), 0, Math.max(0, cap)) };
}`,
    primaryFnName: 'reconcileAdImpressionFlight',
    previewFnName: 'previewAdImpressionFlight',
    primaryBuggyWindow: `export function reconcileAdImpressionFlight(store, req, opts = {}) {
  const tenantId = normalizeTenantId(req.tenantId);
  const requestId = String(req.requestId || '').trim();
  if (!requestId) throw new Error('requestId is required');
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const dedupKey = tenantId + '#' + requestId;
  if (store.seenRequests.has(dedupKey)) return structuredClone(store.seenRequests.get(dedupKey));

  const effectiveOpts = {
    formatOverride: opts.formatOverride || null,
    ivtToleranceImps: Number.isInteger(opts.ivtToleranceImps) ? opts.ivtToleranceImps : (store.policyDefaults.ivtToleranceImps ?? policy.DEFAULT_IVT_TOLERANCE_IMPS),
    agencyRebateBps: Number.isInteger(opts.agencyRebateBps) ? opts.agencyRebateBps : (store.policyDefaults.agencyRebateBps ?? 0),
    campaignCapCents: Number.isInteger(opts.campaignCapCents) ? opts.campaignCapCents : null,
    houseAdZeroBill: Boolean(opts.houseAdZeroBill),
  };
  const profile = store.profiles.get(tenantId) || null;
  const grossImps = assertSafeInt(req.grossImps, 'grossImps');
  const ivtImps = assertSafeInt(req.ivtImps ?? 0, 'ivtImps');
  store.metrics.invocations += 1;

  const tierName = profile ? profile.tier : 'banner';
  const billableThousands = Math.floor(Math.max(0, grossImps - ivtImps) / 1000);
  const rawSpend = billableThousands * policy.lookupFormatCpm(tierName);
  const netAmount = rawSpend;

  const list = store.bucketRecords.get(bucketKey) || [];
  const seq = list.length + 1;
  const prevChecksum = store.bucketChecksums.get(bucketKey) ?? 0;
  const checksumAfter = rollingHashStep(prevChecksum, rawSpend, seq);
  store.bucketChecksums.set(bucketKey, checksumAfter);

  const record = { requestId, tenantId, bucketKey, grossImps, ivtImps, billableThousands, netAmount, seq, checksumAfter };
  list.push(record);
  store.bucketRecords.set(bucketKey, list);
  const tenantList = store.committedByTenant.get(tenantId) || [];
  tenantList.push(record);
  store.committedByTenant.set(tenantId, tenantList);
  recordAuditEvent(store.auditLog, createAuditEvent(DEFAULT_AUDIT_CHANNEL, bucketKey, requestId, rawSpend, checksumAfter));
  store.seenRequests.set(dedupKey, record);
  return structuredClone(record);
}`,
    primaryFixedWindow: `export function reconcileAdImpressionFlight(store, req, opts = {}) {
  const tenantId = normalizeTenantId(req.tenantId);
  const requestId = String(req.requestId || '').trim();
  if (!requestId) throw new Error('requestId is required');
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const dedupKey = tenantId + '#' + requestId;
  if (store.seenRequests.has(dedupKey)) return structuredClone(store.seenRequests.get(dedupKey));

  const effectiveOpts = {
    formatOverride: opts.formatOverride || null,
    ivtToleranceImps: Number.isInteger(opts.ivtToleranceImps) ? opts.ivtToleranceImps : (store.policyDefaults.ivtToleranceImps ?? policy.DEFAULT_IVT_TOLERANCE_IMPS),
    agencyRebateBps: Number.isInteger(opts.agencyRebateBps) ? opts.agencyRebateBps : (store.policyDefaults.agencyRebateBps ?? 0),
    campaignCapCents: Number.isInteger(opts.campaignCapCents) ? opts.campaignCapCents : null,
    houseAdZeroBill: Boolean(opts.houseAdZeroBill),
  };
  const profile = store.profiles.get(tenantId) || null;
  const grossImps = assertSafeInt(req.grossImps, 'grossImps');
  const ivtImps = assertSafeInt(req.ivtImps ?? 0, 'ivtImps');
  store.metrics.invocations += 1;

  const { billableThousands, netAmount } = computeCanonicalAdSettlement(grossImps, ivtImps, profile, effectiveOpts);

  const list = store.bucketRecords.get(bucketKey) || [];
  const seq = list.length + 1;
  const prevChecksum = store.bucketChecksums.get(bucketKey) ?? 0;
  const checksumAfter = rollingHashStep(prevChecksum, netAmount, seq);
  store.bucketChecksums.set(bucketKey, checksumAfter);

  const record = { requestId, tenantId, bucketKey, grossImps, ivtImps, billableThousands, netAmount, seq, checksumAfter };
  list.push(record);
  store.bucketRecords.set(bucketKey, list);
  const tenantList = store.committedByTenant.get(tenantId) || [];
  tenantList.push(record);
  store.committedByTenant.set(tenantId, tenantList);
  recordAuditEvent(store.auditLog, createAuditEvent(DEFAULT_AUDIT_CHANNEL, bucketKey, requestId, netAmount, checksumAfter));
  store.seenRequests.set(dedupKey, record);
  return structuredClone(record);
}`,
    mutant3PrimaryBrokenWindow: `export function reconcileAdImpressionFlight(store, req, opts = {}) {
  const tenantId = normalizeTenantId(req.tenantId);
  const requestId = String(req.requestId || '').trim();
  if (!requestId) throw new Error('requestId is required');
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const dedupKey = tenantId + '#' + requestId;
  if (store.seenRequests.has(dedupKey)) return structuredClone(store.seenRequests.get(dedupKey));

  const effectiveOpts = {
    formatOverride: opts.formatOverride || null,
    ivtToleranceImps: Number.isInteger(opts.ivtToleranceImps) ? opts.ivtToleranceImps : (store.policyDefaults.ivtToleranceImps ?? policy.DEFAULT_IVT_TOLERANCE_IMPS),
    agencyRebateBps: Number.isInteger(opts.agencyRebateBps) ? opts.agencyRebateBps : (store.policyDefaults.agencyRebateBps ?? 0),
    campaignCapCents: Number.isInteger(opts.campaignCapCents) ? opts.campaignCapCents : null,
    houseAdZeroBill: Boolean(opts.houseAdZeroBill),
  };
  const profile = store.profiles.get(tenantId) || null;
  const grossImps = assertSafeInt(req.grossImps, 'grossImps');
  const ivtImps = assertSafeInt(req.ivtImps ?? 0, 'ivtImps');
  store.metrics.invocations += 1;

  const { billableThousands, netAmount } = computeCanonicalAdSettlement(grossImps, ivtImps, profile, effectiveOpts);

  const list = store.bucketRecords.get(bucketKey) || [];
  const seq = list.length + 1;
  const prevChecksum = store.bucketChecksums.get(bucketKey) ?? 0;
  const checksumAfter = rollingHashStep(prevChecksum, billableThousands, seq);
  store.bucketChecksums.set(bucketKey, checksumAfter);

  const record = { requestId, tenantId, bucketKey, grossImps, ivtImps, billableThousands, netAmount, seq, checksumAfter };
  list.push(record);
  store.bucketRecords.set(bucketKey, list);
  const tenantList = store.committedByTenant.get(tenantId) || [];
  tenantList.push(record);
  store.committedByTenant.set(tenantId, tenantList);
  recordAuditEvent(store.auditLog, createAuditEvent(DEFAULT_AUDIT_CHANNEL, bucketKey, requestId, billableThousands, checksumAfter));
  store.seenRequests.set(dedupKey, record);
  return structuredClone(record);
}`,
    previewBuggyBody: `export function previewAdImpressionFlight(store, req, opts = {}) {
  if (!req || typeof req !== 'object') throw new Error('req is required');
  const tenantId = normalizeTenantId(req.tenantId);
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const profile = store.profiles.get(tenantId) || null;
  const grossImps = assertSafeInt(req.grossImps, 'grossImps');
  const ivtImps = assertSafeInt(req.ivtImps ?? 0, 'ivtImps');
  store.metrics.previews += 1;
  const billableThousands = Math.floor(Math.max(0, grossImps - ivtImps) / 1000);
  return { tenantId, bucketKey, billableThousands, netAmount: billableThousands * policy.lookupFormatCpm(profile ? profile.tier : 'banner') };
}`,
    previewFixedBody: `export function previewAdImpressionFlight(store, req, opts = {}) {
  if (!req || typeof req !== 'object') throw new Error('req is required');
  const tenantId = normalizeTenantId(req.tenantId);
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const effectiveOpts = {
    formatOverride: opts.formatOverride || null,
    ivtToleranceImps: Number.isInteger(opts.ivtToleranceImps) ? opts.ivtToleranceImps : (store.policyDefaults.ivtToleranceImps ?? policy.DEFAULT_IVT_TOLERANCE_IMPS),
    agencyRebateBps: Number.isInteger(opts.agencyRebateBps) ? opts.agencyRebateBps : (store.policyDefaults.agencyRebateBps ?? 0),
    campaignCapCents: Number.isInteger(opts.campaignCapCents) ? opts.campaignCapCents : null,
    houseAdZeroBill: Boolean(opts.houseAdZeroBill),
  };
  const profile = store.profiles.get(tenantId) || null;
  const grossImps = assertSafeInt(req.grossImps, 'grossImps');
  const ivtImps = assertSafeInt(req.ivtImps ?? 0, 'ivtImps');
  store.metrics.previews += 1;
  const { billableThousands, netAmount } = computeCanonicalAdSettlement(grossImps, ivtImps, profile, effectiveOpts);
  return { tenantId, bucketKey, billableThousands, netAmount };
}`,
    unitTestSource: `import assert from 'node:assert/strict';
import { createDomainStore, registerAccountProfile, reconcileAdImpressionFlight } from '../src/index.mjs';

const store = createDomainStore();
registerAccountProfile(store, { tenantId: 'DSP-1', tier: 'preroll', exempt: false });
const r = reconcileAdImpressionFlight(store, { tenantId: 'DSP-1', requestId: 'ad1', windowId: 'f1', grossImps: 10000, ivtImps: 2000 });
// penalizedIvt = 2000 + 1500 = 3500 -> clean=6500 -> 6 * 850 = 5100
assert.equal(r.billableThousands, 6);
assert.equal(r.netAmount, 5100);
`,
    integrationRunnerSource: `
      const assert = __require('node:assert/strict');
      const app = __entry.createApplication({ agencyRebateBps: 1000 });
      app.onboard({ tenantId: 'Brand-V', tier: 'preroll', customCap: 6000, exempt: false });

      // gross=12000, ivt=1500 -> penalized=1500+1000=2500 -> clean=9500 -> 9*850=7650 - 10%(765)=6885 -> capped at 6000
      const c1 = app.quoteAndCommit({ tenantId: 'Brand-V', requestId: 'v1', windowId: 'oct', grossImps: 12000, ivtImps: 1500 });
      assert.equal(c1.parityOk, true);
      assert.equal(c1.committedNet, 6000);

      const c2 = app.quoteAndCommit(
        { tenantId: 'Brand-V', requestId: 'v2', windowId: 'oct', grossImps: 8000, ivtImps: 1000 },
        { ivtToleranceImps: 1000, campaignCapCents: 10000 },
      );
      // penalized=1000 -> clean=7000 -> 7*850=5950 - 595 = 5355
      assert.equal(c2.parityOk, true);
      assert.equal(c2.committedNet, 5355);

      const aud = app.auditWindow('Brand-V', 'oct', [
        { req: { tenantId: 'Brand-V', requestId: 'v1', windowId: 'oct', grossImps: 12000, ivtImps: 1500 } },
        { req: { tenantId: 'Brand-V', requestId: 'v2', windowId: 'oct', grossImps: 8000, ivtImps: 1000 }, opts: { ivtToleranceImps: 1000, campaignCapCents: 10000 } },
      ]);
      assert.equal(aud.checksumOk, true);
      assert.equal(aud.auditNetMatch, true);
      return app.store.auditLog;
    `,
  }),

  buildFisheyeRepositoryTask({
    id: 'warehouse-coldchain-pallet-storage',
    slug: 'coldchain-storage',
    title: 'Cold-Chain Pallet-Day Temperature Surcharge & Cross-Dock Grace Drift',
    policySource: `export const ZONE_PALLET_DAY_CENTS = {
  ambient: 95,
  chilled: 185,
  cryogenic: 460,
};
export const DEFAULT_CROSSDOCK_GRACE_DAYS = 2;
export const HAZMAT_SURCHARGE_BPS = 2500;
export const DEFAULT_STORAGE_CAP_CENTS = 150000;

export function lookupPalletDayRate(tier) {
  return ZONE_PALLET_DAY_CENTS[tier] ?? ZONE_PALLET_DAY_CENTS.ambient;
}`,
    canonicalHelperName: 'computeCanonicalColdStorage',
    canonicalHelperSource: `function computeCanonicalColdStorage(palletCount, storedDays, hazmat, profile, effectiveOpts) {
  assertSafeInt(palletCount, 'palletCount');
  assertSafeInt(storedDays, 'storedDays');
  if (palletCount <= 0 || storedDays <= 0 || effectiveOpts.recallQuarantineWaiver || (profile && profile.exempt)) {
    return { billablePalletDays: 0, netAmount: 0 };
  }
  const tier = effectiveOpts.tempZone || (profile ? profile.tier : 'ambient');
  const billableDays = Math.max(0, storedDays - Math.max(0, effectiveOpts.graceDays));
  const billablePalletDays = palletCount * billableDays;
  if (billablePalletDays === 0) return { billablePalletDays: 0, netAmount: 0 };
  const baseCost = billablePalletDays * policy.lookupPalletDayRate(tier);
  const hazmatAdd = hazmat ? Math.floor((baseCost * effectiveOpts.hazmatSurchargeBps) / 10000) : 0;
  const cap = Number.isInteger(effectiveOpts.storageCapCents)
    ? effectiveOpts.storageCapCents
    : profile && Number.isInteger(profile.customCap)
      ? profile.customCap
      : policy.DEFAULT_STORAGE_CAP_CENTS;
  return { billablePalletDays, netAmount: clampInt(baseCost + hazmatAdd, 0, Math.max(0, cap)) };
}`,
    primaryFnName: 'postColdStorageLot',
    previewFnName: 'previewColdStorageLot',
    primaryBuggyWindow: `export function postColdStorageLot(store, req, opts = {}) {
  const tenantId = normalizeTenantId(req.tenantId);
  const requestId = String(req.requestId || '').trim();
  if (!requestId) throw new Error('requestId is required');
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const dedupKey = tenantId + '#' + requestId;
  if (store.seenRequests.has(dedupKey)) return structuredClone(store.seenRequests.get(dedupKey));

  const effectiveOpts = {
    tempZone: opts.tempZone || null,
    graceDays: Number.isInteger(opts.graceDays) ? opts.graceDays : (store.policyDefaults.graceDays ?? policy.DEFAULT_CROSSDOCK_GRACE_DAYS),
    hazmatSurchargeBps: Number.isInteger(opts.hazmatSurchargeBps) ? opts.hazmatSurchargeBps : (store.policyDefaults.hazmatSurchargeBps ?? policy.HAZMAT_SURCHARGE_BPS),
    storageCapCents: Number.isInteger(opts.storageCapCents) ? opts.storageCapCents : null,
    recallQuarantineWaiver: Boolean(opts.recallQuarantineWaiver),
  };
  const profile = store.profiles.get(tenantId) || null;
  const palletCount = assertSafeInt(req.palletCount, 'palletCount');
  const storedDays = assertSafeInt(req.storedDays, 'storedDays');
  const hazmat = Boolean(req.hazmat);
  store.metrics.invocations += 1;

  const tierName = profile ? profile.tier : 'ambient';
  const billablePalletDays = palletCount * storedDays;
  const rawCost = billablePalletDays * policy.lookupPalletDayRate(tierName);
  const netAmount = rawCost;

  const list = store.bucketRecords.get(bucketKey) || [];
  const seq = list.length + 1;
  const prevChecksum = store.bucketChecksums.get(bucketKey) ?? 0;
  const checksumAfter = rollingHashStep(prevChecksum, rawCost, seq);
  store.bucketChecksums.set(bucketKey, checksumAfter);

  const record = { requestId, tenantId, bucketKey, palletCount, storedDays, hazmat, billablePalletDays, netAmount, seq, checksumAfter };
  list.push(record);
  store.bucketRecords.set(bucketKey, list);
  const tenantList = store.committedByTenant.get(tenantId) || [];
  tenantList.push(record);
  store.committedByTenant.set(tenantId, tenantList);
  recordAuditEvent(store.auditLog, createAuditEvent(DEFAULT_AUDIT_CHANNEL, bucketKey, requestId, rawCost, checksumAfter));
  store.seenRequests.set(dedupKey, record);
  return structuredClone(record);
}`,
    primaryFixedWindow: `export function postColdStorageLot(store, req, opts = {}) {
  const tenantId = normalizeTenantId(req.tenantId);
  const requestId = String(req.requestId || '').trim();
  if (!requestId) throw new Error('requestId is required');
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const dedupKey = tenantId + '#' + requestId;
  if (store.seenRequests.has(dedupKey)) return structuredClone(store.seenRequests.get(dedupKey));

  const effectiveOpts = {
    tempZone: opts.tempZone || null,
    graceDays: Number.isInteger(opts.graceDays) ? opts.graceDays : (store.policyDefaults.graceDays ?? policy.DEFAULT_CROSSDOCK_GRACE_DAYS),
    hazmatSurchargeBps: Number.isInteger(opts.hazmatSurchargeBps) ? opts.hazmatSurchargeBps : (store.policyDefaults.hazmatSurchargeBps ?? policy.HAZMAT_SURCHARGE_BPS),
    storageCapCents: Number.isInteger(opts.storageCapCents) ? opts.storageCapCents : null,
    recallQuarantineWaiver: Boolean(opts.recallQuarantineWaiver),
  };
  const profile = store.profiles.get(tenantId) || null;
  const palletCount = assertSafeInt(req.palletCount, 'palletCount');
  const storedDays = assertSafeInt(req.storedDays, 'storedDays');
  const hazmat = Boolean(req.hazmat);
  store.metrics.invocations += 1;

  const { billablePalletDays, netAmount } = computeCanonicalColdStorage(palletCount, storedDays, hazmat, profile, effectiveOpts);

  const list = store.bucketRecords.get(bucketKey) || [];
  const seq = list.length + 1;
  const prevChecksum = store.bucketChecksums.get(bucketKey) ?? 0;
  const checksumAfter = rollingHashStep(prevChecksum, netAmount, seq);
  store.bucketChecksums.set(bucketKey, checksumAfter);

  const record = { requestId, tenantId, bucketKey, palletCount, storedDays, hazmat, billablePalletDays, netAmount, seq, checksumAfter };
  list.push(record);
  store.bucketRecords.set(bucketKey, list);
  const tenantList = store.committedByTenant.get(tenantId) || [];
  tenantList.push(record);
  store.committedByTenant.set(tenantId, tenantList);
  recordAuditEvent(store.auditLog, createAuditEvent(DEFAULT_AUDIT_CHANNEL, bucketKey, requestId, netAmount, checksumAfter));
  store.seenRequests.set(dedupKey, record);
  return structuredClone(record);
}`,
    mutant3PrimaryBrokenWindow: `export function postColdStorageLot(store, req, opts = {}) {
  const tenantId = normalizeTenantId(req.tenantId);
  const requestId = String(req.requestId || '').trim();
  if (!requestId) throw new Error('requestId is required');
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const dedupKey = tenantId + '#' + requestId;
  if (store.seenRequests.has(dedupKey)) return structuredClone(store.seenRequests.get(dedupKey));

  const effectiveOpts = {
    tempZone: opts.tempZone || null,
    graceDays: Number.isInteger(opts.graceDays) ? opts.graceDays : (store.policyDefaults.graceDays ?? policy.DEFAULT_CROSSDOCK_GRACE_DAYS),
    hazmatSurchargeBps: Number.isInteger(opts.hazmatSurchargeBps) ? opts.hazmatSurchargeBps : (store.policyDefaults.hazmatSurchargeBps ?? policy.HAZMAT_SURCHARGE_BPS),
    storageCapCents: Number.isInteger(opts.storageCapCents) ? opts.storageCapCents : null,
    recallQuarantineWaiver: Boolean(opts.recallQuarantineWaiver),
  };
  const profile = store.profiles.get(tenantId) || null;
  const palletCount = assertSafeInt(req.palletCount, 'palletCount');
  const storedDays = assertSafeInt(req.storedDays, 'storedDays');
  const hazmat = Boolean(req.hazmat);
  store.metrics.invocations += 1;

  const { billablePalletDays, netAmount } = computeCanonicalColdStorage(palletCount, storedDays, hazmat, profile, effectiveOpts);

  const list = store.bucketRecords.get(bucketKey) || [];
  const seq = list.length + 1;
  const prevChecksum = store.bucketChecksums.get(bucketKey) ?? 0;
  const checksumAfter = rollingHashStep(prevChecksum, billablePalletDays, seq);
  store.bucketChecksums.set(bucketKey, checksumAfter);

  const record = { requestId, tenantId, bucketKey, palletCount, storedDays, hazmat, billablePalletDays, netAmount, seq, checksumAfter };
  list.push(record);
  store.bucketRecords.set(bucketKey, list);
  const tenantList = store.committedByTenant.get(tenantId) || [];
  tenantList.push(record);
  store.committedByTenant.set(tenantId, tenantList);
  recordAuditEvent(store.auditLog, createAuditEvent(DEFAULT_AUDIT_CHANNEL, bucketKey, requestId, billablePalletDays, checksumAfter));
  store.seenRequests.set(dedupKey, record);
  return structuredClone(record);
}`,
    previewBuggyBody: `export function previewColdStorageLot(store, req, opts = {}) {
  if (!req || typeof req !== 'object') throw new Error('req is required');
  const tenantId = normalizeTenantId(req.tenantId);
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const profile = store.profiles.get(tenantId) || null;
  const palletCount = assertSafeInt(req.palletCount, 'palletCount');
  const storedDays = assertSafeInt(req.storedDays, 'storedDays');
  store.metrics.previews += 1;
  const billablePalletDays = palletCount * storedDays;
  return { tenantId, bucketKey, billablePalletDays, netAmount: billablePalletDays * policy.lookupPalletDayRate(profile ? profile.tier : 'ambient') };
}`,
    previewFixedBody: `export function previewColdStorageLot(store, req, opts = {}) {
  if (!req || typeof req !== 'object') throw new Error('req is required');
  const tenantId = normalizeTenantId(req.tenantId);
  const bucketKey = buildWindowBucketKey(tenantId, req.windowId);
  const effectiveOpts = {
    tempZone: opts.tempZone || null,
    graceDays: Number.isInteger(opts.graceDays) ? opts.graceDays : (store.policyDefaults.graceDays ?? policy.DEFAULT_CROSSDOCK_GRACE_DAYS),
    hazmatSurchargeBps: Number.isInteger(opts.hazmatSurchargeBps) ? opts.hazmatSurchargeBps : (store.policyDefaults.hazmatSurchargeBps ?? policy.HAZMAT_SURCHARGE_BPS),
    storageCapCents: Number.isInteger(opts.storageCapCents) ? opts.storageCapCents : null,
    recallQuarantineWaiver: Boolean(opts.recallQuarantineWaiver),
  };
  const profile = store.profiles.get(tenantId) || null;
  const palletCount = assertSafeInt(req.palletCount, 'palletCount');
  const storedDays = assertSafeInt(req.storedDays, 'storedDays');
  const hazmat = Boolean(req.hazmat);
  store.metrics.previews += 1;
  const { billablePalletDays, netAmount } = computeCanonicalColdStorage(palletCount, storedDays, hazmat, profile, effectiveOpts);
  return { tenantId, bucketKey, billablePalletDays, netAmount };
}`,
    unitTestSource: `import assert from 'node:assert/strict';
import { createDomainStore, registerAccountProfile, postColdStorageLot } from '../src/index.mjs';

const store = createDomainStore();
registerAccountProfile(store, { tenantId: 'Bio-1', tier: 'cryogenic', exempt: false });
const r = postColdStorageLot(store, { tenantId: 'Bio-1', requestId: 'lot1', windowId: 'nov', palletCount: 10, storedDays: 6, hazmat: true });
// billableDays = 4 -> 40 * 460 = 18400 + 25% (4600) = 23000
assert.equal(r.billablePalletDays, 40);
assert.equal(r.netAmount, 23000);
`,
    integrationRunnerSource: `
      const assert = __require('node:assert/strict');
      const app = __entry.createApplication({ graceDays: 3 });
      app.onboard({ tenantId: 'Pharma-C', tier: 'cryogenic', customCap: 20000, exempt: false });

      // stored=7 - 3 = 4 * 10 = 40 * 460 = 18400 + 25% = 23000 -> capped at 20000
      const c1 = app.quoteAndCommit({ tenantId: 'Pharma-C', requestId: 'l1', windowId: 'dec', palletCount: 10, storedDays: 7, hazmat: true });
      assert.equal(c1.parityOk, true);
      assert.equal(c1.committedNet, 20000);

      const c2 = app.quoteAndCommit(
        { tenantId: 'Pharma-C', requestId: 'l2', windowId: 'dec', palletCount: 5, storedDays: 5, hazmat: false },
        { graceDays: 1, storageCapCents: 50000 },
      );
      // 4 * 5 = 20 * 460 = 9200
      assert.equal(c2.parityOk, true);
      assert.equal(c2.committedNet, 9200);

      const aud = app.auditWindow('Pharma-C', 'dec', [
        { req: { tenantId: 'Pharma-C', requestId: 'l1', windowId: 'dec', palletCount: 10, storedDays: 7, hazmat: true } },
        { req: { tenantId: 'Pharma-C', requestId: 'l2', windowId: 'dec', palletCount: 5, storedDays: 5, hazmat: false }, opts: { graceDays: 1, storageCapCents: 50000 } },
      ]);
      assert.equal(aud.checksumOk, true);
      assert.equal(aud.auditNetMatch, true);
      return app.store.auditLog;
    `,
  }),
];
