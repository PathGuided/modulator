// Tasks 6-10 for semijoin-preaggregation-planning.
import { buildDomainArtifacts } from './oracle-kernel.mjs';

// ---------------------------------------------------------------------------
// TASK 6: marketplace-royalty-pool-reconciler
// ---------------------------------------------------------------------------
const TASK_6 = buildDomainArtifacts({
  id: 'marketplace-royalty-pool-reconciler',
  className: 'RoyaltyPoolReconciler',
  queryMethod: 'reconcileRoyaltyPeriod',
  filterParam: 'country',
  filterValA: 'US',
  filterValB: 'GB',
  midBaseSign: -1, // advanceRecoupCents is subtracted from release gross streams!
  rootSideSign: -1, // distributionFeeCents is subtracted from publisher payout!
  tables: {
    root: { name: 'publishers', id: 'publisherId', okField: 'active', okVal: true, notOkVal: false },
    mid: { name: 'releases', id: 'releaseId', baseField: 'advanceRecoupCents', badField: 'pulled', badVal: true, notBadVal: false },
    posSemijoin: { name: 'streamVerifications', id: 'verifId', okField: 'status', okVal: 'audited', tsField: 'auditedAtMs' },
    antiSemijoin: { name: 'copyrightClaims', id: 'claimId', blockField: 'upheld', blockVal: true, notBlockVal: false },
    leafAdd: { name: 'streamBatches', id: 'batchId', distinctField: 'territoryCode', amtField: 'grossRoyaltyCents', tsField: 'reportedAtMs', badField: 'filtered', badVal: true, notBadVal: false },
    leafSub: { name: 'withholdingDeductions', id: 'whId', amtField: 'taxCents', tsField: 'withheldAtMs', okField: 'settled', okVal: true },
    bridge: { name: 'releaseRoyaltySplits', id: 'splitId', bpsField: 'royaltyBps', badField: 'superseded', badVal: true, notBadVal: false },
    rootSide: { name: 'publisherDistributionFees', id: 'distId', amtField: 'feeCents', tsField: 'chargedAtMs', badField: 'waived', badVal: true, notBadVal: false },
  },
  outputFields: {
    rootId: 'publisherId',
    attributedCount: 'royaltyReleases',
    distinctCount: 'activeTerritories',
    allocatedCents: 'allocatedRoyaltyCents',
    sideCents: 'distributionFeeCents',
    finalCents: 'netRemittanceCents',
  },
  spec: `Implement \`class RoyaltyPoolReconciler\` to reconcile music/media publisher royalty remittances across 8 CDC changelog tables.

Constructor: \`new RoyaltyPoolReconciler(snapshot)\` where every table in \`snapshot = { publishers, releases, streamVerifications, copyrightClaims, streamBatches, withholdingDeductions, releaseRoyaltySplits, publisherDistributionFees }\` is a CDC changelog with integer \`seq\` (resolve each primary ID to the single record with highest \`seq\`).

Schemas (on latest-\`seq\` snapshots):
- \`publishers\` (\`publisherId\`): \`{ publisherId, seq, country: string, active: boolean }\`
- \`releases\` (\`releaseId\`): \`{ releaseId, seq, advanceRecoupCents: integer, pulled: boolean }\`
- \`streamVerifications\` (\`verifId\`): \`{ verifId, seq, releaseId, status: "pending" | "audited", auditedAtMs: integer }\`
- \`copyrightClaims\` (\`claimId\`): \`{ claimId, seq, releaseId, upheld: boolean }\`
- \`streamBatches\` (\`batchId\`): \`{ batchId, seq, releaseId, territoryCode: string, grossRoyaltyCents: integer, reportedAtMs: integer, filtered: boolean }\`
- \`withholdingDeductions\` (\`whId\`): \`{ whId, seq, releaseId, taxCents: integer, withheldAtMs: integer, settled: boolean }\`
- \`releaseRoyaltySplits\` (\`splitId\`): \`{ splitId, seq, releaseId, publisherId, royaltyBps: integer, superseded: boolean }\` (multiple non-superseded rows for the same \`(releaseId, publisherId)\` sum their \`royaltyBps\`; link exists iff summed \`royaltyBps > 0\`)
- \`publisherDistributionFees\` (\`distId\`): \`{ distId, seq, publisherId, feeCents: integer, chargedAtMs: integer, waived: boolean }\`

Query Method: \`reconcileRoyaltyPeriod({ startMs, endMs, country })\` (\`[startMs, endMs)\` half-open window; \`country\` is a string or \`null\`):
1. Include one row per \`active === true\` publisher matching \`country\`, sorted by \`publisherId\` (\`a < b ? -1 : a > b ? 1 : 0\`).
2. A release **qualifies** iff \`!pulled\`, it has **at least one** \`status === "audited"\` verification with \`auditedAtMs\` in \`[startMs, endMs)\`, AND it has **zero** current \`copyrightClaims\` with \`upheld === true\`.
3. \`netReleasePoolCents = sum(non-filtered streamBatches in [startMs, endMs)) - sum(settled withholdingDeductions in [startMs, endMs)) - advanceRecoupCents\` (note \`advanceRecoupCents\` is recouped/subtracted once per qualifying release!).
4. For each \`(releaseId, publisherId)\` pair linking a qualifying release to a qualifying publisher with combined non-superseded \`totalBps > 0\`:
   - increment \`royaltyReleases\` by \`1\`,
   - add \`Math.trunc((netReleasePoolCents * totalBps) / 10000)\` to \`allocatedRoyaltyCents\`,
   - union all \`territoryCode\`s from that release's counted in-window \`streamBatches\` into \`activeTerritories\`.
5. Sum non-waived \`publisherDistributionFees\` in \`[startMs, endMs)\` into \`distributionFeeCents\`.
6. Return \`Array<{ publisherId, royaltyReleases, activeTerritories, allocatedRoyaltyCents, distributionFeeCents, netRemittanceCents }>\` where \`netRemittanceCents = allocatedRoyaltyCents - distributionFeeCents\`.`,
});

// ---------------------------------------------------------------------------
// TASK 7: telemetry-slo-credit-reconciler
// ---------------------------------------------------------------------------
const TASK_7 = buildDomainArtifacts({
  id: 'telemetry-slo-credit-reconciler',
  className: 'SloIncidentReconciler',
  queryMethod: 'reconcileSlaCredits',
  filterParam: 'planTier',
  filterValA: 'PLATINUM',
  filterValB: 'GOLD',
  midBaseSign: +1,
  rootSideSign: +1,
  tables: {
    root: { name: 'tenants', id: 'tenantId', okField: 'active', okVal: true, notOkVal: false },
    mid: { name: 'incidents', id: 'incidentId', baseField: 'basePenaltyCents', badField: 'falseAlarm', badVal: true, notBadVal: false },
    posSemijoin: { name: 'pagerConfirmations', id: 'confirmId', okField: 'state', okVal: 'acknowledged', tsField: 'ackedAtMs' },
    antiSemijoin: { name: 'maintenanceExclusions', id: 'exclId', blockField: 'covered', blockVal: true, notBlockVal: false },
    leafAdd: { name: 'outageWindows', id: 'winId', distinctField: 'serviceName', amtField: 'penaltyCents', tsField: 'endedAtMs', badField: 'excused', badVal: true, notBadVal: false },
    leafSub: { name: 'mitigationOffsets', id: 'offId', amtField: 'offsetCents', tsField: 'verifiedAtMs', okField: 'verified', okVal: true },
    bridge: { name: 'incidentTenantImpacts', id: 'impactId', bpsField: 'impactBps', badField: 'dismissed', badVal: true, notBadVal: false },
    rootSide: { name: 'tenantGoodwillGrants', id: 'grantId', amtField: 'grantCents', tsField: 'issuedAtMs', badField: 'revoked', badVal: true, notBadVal: false },
  },
  outputFields: {
    rootId: 'tenantId',
    attributedCount: 'impactingIncidents',
    distinctCount: 'affectedServices',
    allocatedCents: 'incidentCreditCents',
    sideCents: 'goodwillGrantCents',
    finalCents: 'totalSlaCreditCents',
  },
  spec: `Implement \`class SloIncidentReconciler\` to reconcile customer SLA outage credits and goodwill grants across 8 CDC changelog tables.

Constructor: \`new SloIncidentReconciler(snapshot)\` where every table in \`snapshot = { tenants, incidents, pagerConfirmations, maintenanceExclusions, outageWindows, mitigationOffsets, incidentTenantImpacts, tenantGoodwillGrants }\` is a CDC changelog with integer \`seq\` (resolve each primary ID to the single record with highest \`seq\`).

Schemas (on latest-\`seq\` snapshots):
- \`tenants\` (\`tenantId\`): \`{ tenantId, seq, planTier: string, active: boolean }\`
- \`incidents\` (\`incidentId\`): \`{ incidentId, seq, basePenaltyCents: integer, falseAlarm: boolean }\`
- \`pagerConfirmations\` (\`confirmId\`): \`{ confirmId, seq, incidentId, state: "unacked" | "acknowledged", ackedAtMs: integer }\`
- \`maintenanceExclusions\` (\`exclId\`): \`{ exclId, seq, incidentId, covered: boolean }\`
- \`outageWindows\` (\`winId\`): \`{ winId, seq, incidentId, serviceName: string, penaltyCents: integer, endedAtMs: integer, excused: boolean }\`
- \`mitigationOffsets\` (\`offId\`): \`{ offId, seq, incidentId, offsetCents: integer, verifiedAtMs: integer, verified: boolean }\`
- \`incidentTenantImpacts\` (\`impactId\`): \`{ impactId, seq, incidentId, tenantId, impactBps: integer, dismissed: boolean }\` (multiple non-dismissed impacts for the same \`(incidentId, tenantId)\` sum their \`impactBps\`; link exists iff summed \`impactBps > 0\`)
- \`tenantGoodwillGrants\` (\`grantId\`): \`{ grantId, seq, tenantId, grantCents: integer, issuedAtMs: integer, revoked: boolean }\`

Query Method: \`reconcileSlaCredits({ startMs, endMs, planTier })\` (\`[startMs, endMs)\` half-open window; \`planTier\` is a string or \`null\`):
1. Include one row per \`active === true\` tenant matching \`planTier\`, sorted by \`tenantId\` (\`a < b ? -1 : a > b ? 1 : 0\`).
2. An incident **qualifies** iff \`!falseAlarm\`, it has **at least one** \`state === "acknowledged"\` confirmation with \`ackedAtMs\` in \`[startMs, endMs)\`, AND it has **zero** current \`maintenanceExclusions\` with \`covered === true\`.
3. \`netIncidentPenaltyCents = basePenaltyCents + sum(non-excused outageWindows in [startMs, endMs)) - sum(verified mitigationOffsets in [startMs, endMs))\`.
4. For each \`(incidentId, tenantId)\` pair linking a qualifying incident to a qualifying tenant with combined non-dismissed \`totalBps > 0\`:
   - increment \`impactingIncidents\` by \`1\`,
   - add \`Math.trunc((netIncidentPenaltyCents * totalBps) / 10000)\` to \`incidentCreditCents\`,
   - union all \`serviceName\`s from that incident's counted in-window \`outageWindows\` into \`affectedServices\`.
5. Sum non-revoked \`tenantGoodwillGrants\` in \`[startMs, endMs)\` into \`goodwillGrantCents\`.
6. Return \`Array<{ tenantId, impactingIncidents, affectedServices, incidentCreditCents, goodwillGrantCents, totalSlaCreditCents }>\` where \`totalSlaCreditCents = incidentCreditCents + goodwillGrantCents\`.`,
});

// ---------------------------------------------------------------------------
// TASK 8: payroll-project-cost-reconciler
// ---------------------------------------------------------------------------
const TASK_8 = buildDomainArtifacts({
  id: 'payroll-project-cost-reconciler',
  className: 'PayrollTimesheetReconciler',
  queryMethod: 'reconcileProgramPayroll',
  filterParam: 'sponsor',
  filterValA: 'FEDERAL',
  filterValB: 'COMMERCIAL',
  midBaseSign: +1,
  rootSideSign: +1,
  tables: {
    root: { name: 'programs', id: 'programId', okField: 'funded', okVal: true, notOkVal: false },
    mid: { name: 'sprints', id: 'sprintId', baseField: 'toolingOverheadCents', badField: 'cancelled', badVal: true, notBadVal: false },
    posSemijoin: { name: 'signoffApprovals', id: 'approvalId', okField: 'decision', okVal: 'approved', tsField: 'approvedAtMs' },
    antiSemijoin: { name: 'timesheetFreezes', id: 'freezeId', blockField: 'frozen', blockVal: true, notBlockVal: false },
    leafAdd: { name: 'timeLogs', id: 'logId', distinctField: 'employeeId', amtField: 'wageCents', tsField: 'loggedAtMs', badField: 'rejected', badVal: true, notBadVal: false },
    leafSub: { name: 'grantOffsets', id: 'goId', amtField: 'offsetCents', tsField: 'appliedAtMs', okField: 'applied', okVal: true },
    bridge: { name: 'sprintProgramBillings', id: 'billId', bpsField: 'billBps', badField: 'voided', badVal: true, notBadVal: false },
    rootSide: { name: 'programAdminFees', id: 'afId', amtField: 'adminCents', tsField: 'postedAtMs', badField: 'waived', badVal: true, notBadVal: false },
  },
  outputFields: {
    rootId: 'programId',
    attributedCount: 'billedSprints',
    distinctCount: 'contributingEmployees',
    allocatedCents: 'allocatedPayrollCents',
    sideCents: 'adminFeeCents',
    finalCents: 'totalProgramDrawCents',
  },
  spec: `Implement \`class PayrollTimesheetReconciler\` to reconcile sponsored R&D program payroll draws across 8 CDC changelog tables.

Constructor: \`new PayrollTimesheetReconciler(snapshot)\` where every table in \`snapshot = { programs, sprints, signoffApprovals, timesheetFreezes, timeLogs, grantOffsets, sprintProgramBillings, programAdminFees }\` is a CDC changelog with integer \`seq\` (resolve each primary ID to the single record with highest \`seq\`).

Schemas (on latest-\`seq\` snapshots):
- \`programs\` (\`programId\`): \`{ programId, seq, sponsor: string, funded: boolean }\`
- \`sprints\` (\`sprintId\`): \`{ sprintId, seq, toolingOverheadCents: integer, cancelled: boolean }\`
- \`signoffApprovals\` (\`approvalId\`): \`{ approvalId, seq, sprintId, decision: "pending" | "approved", approvedAtMs: integer }\`
- \`timesheetFreezes\` (\`freezeId\`): \`{ freezeId, seq, sprintId, frozen: boolean }\`
- \`timeLogs\` (\`logId\`): \`{ logId, seq, sprintId, employeeId: string, wageCents: integer, loggedAtMs: integer, rejected: boolean }\`
- \`grantOffsets\` (\`goId\`): \`{ goId, seq, sprintId, offsetCents: integer, appliedAtMs: integer, applied: boolean }\`
- \`sprintProgramBillings\` (\`billId\`): \`{ billId, seq, sprintId, programId, billBps: integer, voided: boolean }\` (multiple non-voided rows for the same \`(sprintId, programId)\` sum their \`billBps\`; link exists iff summed \`billBps > 0\`)
- \`programAdminFees\` (\`afId\`): \`{ afId, seq, programId, adminCents: integer, postedAtMs: integer, waived: boolean }\`

Query Method: \`reconcileProgramPayroll({ startMs, endMs, sponsor })\` (\`[startMs, endMs)\` half-open window; \`sponsor\` is a string or \`null\`):
1. Include one row per \`funded === true\` program matching \`sponsor\`, sorted by \`programId\` (\`a < b ? -1 : a > b ? 1 : 0\`).
2. A sprint **qualifies** iff \`!cancelled\`, it has **at least one** \`decision === "approved"\` signoff with \`approvedAtMs\` in \`[startMs, endMs)\`, AND it has **zero** current \`timesheetFreezes\` with \`frozen === true\`.
3. \`netSprintCostCents = toolingOverheadCents + sum(non-rejected timeLogs in [startMs, endMs)) - sum(applied grantOffsets in [startMs, endMs))\`.
4. For each \`(sprintId, programId)\` pair linking a qualifying sprint to a qualifying program with combined non-voided \`totalBps > 0\`:
   - increment \`billedSprints\` by \`1\`,
   - add \`Math.trunc((netSprintCostCents * totalBps) / 10000)\` to \`allocatedPayrollCents\`,
   - union all \`employeeId\`s from that sprint's counted in-window \`timeLogs\` into \`contributingEmployees\`.
5. Sum non-waived \`programAdminFees\` in \`[startMs, endMs)\` into \`adminFeeCents\`.
6. Return \`Array<{ programId, billedSprints, contributingEmployees, allocatedPayrollCents, adminFeeCents, totalProgramDrawCents }>\` where \`totalProgramDrawCents = allocatedPayrollCents + adminFeeCents\`.`,
});

// ---------------------------------------------------------------------------
// TASK 9: logistics-customs-manifest-reconciler
// ---------------------------------------------------------------------------
const TASK_9 = buildDomainArtifacts({
  id: 'logistics-customs-manifest-reconciler',
  className: 'CustomsManifestReconciler',
  queryMethod: 'reconcileDutyAssessments',
  filterParam: 'portCode',
  filterValA: 'USLAX',
  filterValB: 'NLRTM',
  midBaseSign: +1,
  rootSideSign: +1,
  tables: {
    root: { name: 'importers', id: 'importerId', okField: 'licensed', okVal: true, notOkVal: false },
    mid: { name: 'manifests', id: 'manifestId', baseField: 'filingBaseCents', badField: 'voided', badVal: true, notBadVal: false },
    posSemijoin: { name: 'portClearances', id: 'clearanceId', okField: 'status', okVal: 'cleared', tsField: 'clearedAtMs' },
    antiSemijoin: { name: 'embargoFlags', id: 'embargoId', blockField: 'seized', blockVal: true, notBlockVal: false },
    leafAdd: { name: 'containerLots', id: 'lotId', distinctField: 'originCode', amtField: 'tariffCents', tsField: 'inspectedAtMs', badField: 'exempt', badVal: true, notBadVal: false },
    leafSub: { name: 'treatyDrawbacks', id: 'dbId', amtField: 'drawbackCents', tsField: 'certifiedAtMs', okField: 'certified', okVal: true },
    bridge: { name: 'manifestImporterShares', id: 'shareId', bpsField: 'dutyBps', badField: 'cancelled', badVal: true, notBadVal: false },
    rootSide: { name: 'importerBondFees', id: 'bondId', amtField: 'bondCents', tsField: 'billedAtMs', badField: 'refunded', badVal: true, notBadVal: false },
  },
  outputFields: {
    rootId: 'importerId',
    attributedCount: 'clearedManifests',
    distinctCount: 'distinctOrigins',
    allocatedCents: 'allocatedTariffCents',
    sideCents: 'customsBondFeeCents',
    finalCents: 'totalCustomsPayableCents',
  },
  spec: `Implement \`class CustomsManifestReconciler\` to reconcile maritime customs tariff payables across 8 CDC changelog tables.

Constructor: \`new CustomsManifestReconciler(snapshot)\` where every table in \`snapshot = { importers, manifests, portClearances, embargoFlags, containerLots, treatyDrawbacks, manifestImporterShares, importerBondFees }\` is a CDC changelog with integer \`seq\` (resolve each primary ID to the single record with highest \`seq\`).

Schemas (on latest-\`seq\` snapshots):
- \`importers\` (\`importerId\`): \`{ importerId, seq, portCode: string, licensed: boolean }\`
- \`manifests\` (\`manifestId\`): \`{ manifestId, seq, filingBaseCents: integer, voided: boolean }\`
- \`portClearances\` (\`clearanceId\`): \`{ clearanceId, seq, manifestId, status: "held" | "cleared", clearedAtMs: integer }\`
- \`embargoFlags\` (\`embargoId\`): \`{ embargoId, seq, manifestId, seized: boolean }\`
- \`containerLots\` (\`lotId\`): \`{ lotId, seq, manifestId, originCode: string, tariffCents: integer, inspectedAtMs: integer, exempt: boolean }\`
- \`treatyDrawbacks\` (\`dbId\`): \`{ dbId, seq, manifestId, drawbackCents: integer, certifiedAtMs: integer, certified: boolean }\`
- \`manifestImporterShares\` (\`shareId\`): \`{ shareId, seq, manifestId, importerId, dutyBps: integer, cancelled: boolean }\` (multiple non-cancelled rows for the same \`(manifestId, importerId)\` sum their \`dutyBps\`; link exists iff summed \`dutyBps > 0\`)
- \`importerBondFees\` (\`bondId\`): \`{ bondId, seq, importerId, bondCents: integer, billedAtMs: integer, refunded: boolean }\`

Query Method: \`reconcileDutyAssessments({ startMs, endMs, portCode })\` (\`[startMs, endMs)\` half-open window; \`portCode\` is a string or \`null\`):
1. Include one row per \`licensed === true\` importer matching \`portCode\`, sorted by \`importerId\` (\`a < b ? -1 : a > b ? 1 : 0\`).
2. A manifest **qualifies** iff \`!voided\`, it has **at least one** \`status === "cleared"\` port clearance with \`clearedAtMs\` in \`[startMs, endMs)\`, AND it has **zero** current \`embargoFlags\` with \`seized === true\`.
3. \`netManifestDutyCents = filingBaseCents + sum(non-exempt containerLots in [startMs, endMs)) - sum(certified treatyDrawbacks in [startMs, endMs))\`.
4. For each \`(manifestId, importerId)\` pair linking a qualifying manifest to a qualifying importer with combined non-cancelled \`totalBps > 0\`:
   - increment \`clearedManifests\` by \`1\`,
   - add \`Math.trunc((netManifestDutyCents * totalBps) / 10000)\` to \`allocatedTariffCents\`,
   - union all \`originCode\`s from that manifest's counted in-window \`containerLots\` into \`distinctOrigins\`.
5. Sum non-refunded \`importerBondFees\` in \`[startMs, endMs)\` into \`customsBondFeeCents\`.
6. Return \`Array<{ importerId, clearedManifests, distinctOrigins, allocatedTariffCents, customsBondFeeCents, totalCustomsPayableCents }>\` where \`totalCustomsPayableCents = allocatedTariffCents + customsBondFeeCents\`.`,
});

// ---------------------------------------------------------------------------
// TASK 10: subscription-cohort-ltv-reconciler
// ---------------------------------------------------------------------------
const TASK_10 = buildDomainArtifacts({
  id: 'subscription-cohort-ltv-reconciler',
  className: 'CohortRevenueReconciler',
  queryMethod: 'reconcilePartnerCommissions',
  filterParam: 'channelGroup',
  filterValA: 'RESELLER',
  filterValB: 'ALLIANCE',
  midBaseSign: +1,
  rootSideSign: -1,
  tables: {
    root: { name: 'partners', id: 'partnerId', okField: 'active', okVal: true, notOkVal: false },
    mid: { name: 'deals', id: 'dealId', baseField: 'onboardingBonusCents', badField: 'rescinded', badVal: true, notBadVal: false },
    posSemijoin: { name: 'renewalInvoices', id: 'invoiceId', okField: 'state', okVal: 'paid', tsField: 'paidAtMs' },
    antiSemijoin: { name: 'churnDisputes', id: 'disputeId', blockField: 'unresolved', blockVal: true, notBlockVal: false },
    leafAdd: { name: 'expansionAddons', id: 'addonId', distinctField: 'productSku', amtField: 'arrCents', tsField: 'activatedAtMs', badField: 'cancelled', badVal: true, notBadVal: false },
    leafSub: { name: 'clawbackAdjustments', id: 'adjId', amtField: 'clawbackCents', tsField: 'postedAtMs', okField: 'posted', okVal: true },
    bridge: { name: 'dealPartnerCommissions', id: 'commId', bpsField: 'commBps', badField: 'revoked', badVal: true, notBadVal: false },
    rootSide: { name: 'partnerEnablementFees', id: 'enId', amtField: 'feeCents', tsField: 'chargedAtMs', badField: 'waived', badVal: true, notBadVal: false },
  },
  outputFields: {
    rootId: 'partnerId',
    attributedCount: 'commissionedDeals',
    distinctCount: 'distinctSkus',
    allocatedCents: 'grossCommissionCents',
    sideCents: 'enablementFeeCents',
    finalCents: 'netPartnerPayoutCents',
  },
  spec: `Implement \`class CohortRevenueReconciler\` to reconcile B2B channel-partner commission payouts across 8 CDC changelog tables.

Constructor: \`new CohortRevenueReconciler(snapshot)\` where every table in \`snapshot = { partners, deals, renewalInvoices, churnDisputes, expansionAddons, clawbackAdjustments, dealPartnerCommissions, partnerEnablementFees }\` is a CDC changelog with integer \`seq\` (resolve each primary ID to the single record with highest \`seq\`).

Schemas (on latest-\`seq\` snapshots):
- \`partners\` (\`partnerId\`): \`{ partnerId, seq, channelGroup: string, active: boolean }\`
- \`deals\` (\`dealId\`): \`{ dealId, seq, onboardingBonusCents: integer, rescinded: boolean }\`
- \`renewalInvoices\` (\`invoiceId\`): \`{ invoiceId, seq, dealId, state: "open" | "paid", paidAtMs: integer }\`
- \`churnDisputes\` (\`disputeId\`): \`{ disputeId, seq, dealId, unresolved: boolean }\`
- \`expansionAddons\` (\`addonId\`): \`{ addonId, seq, dealId, productSku: string, arrCents: integer, activatedAtMs: integer, cancelled: boolean }\`
- \`clawbackAdjustments\` (\`adjId\`): \`{ adjId, seq, dealId, clawbackCents: integer, postedAtMs: integer, posted: boolean }\`
- \`dealPartnerCommissions\` (\`commId\`): \`{ commId, seq, dealId, partnerId, commBps: integer, revoked: boolean }\` (multiple non-revoked rows for the same \`(dealId, partnerId)\` sum their \`commBps\`; link exists iff summed \`commBps > 0\`)
- \`partnerEnablementFees\` (\`enId\`): \`{ enId, seq, partnerId, feeCents: integer, chargedAtMs: integer, waived: boolean }\`

Query Method: \`reconcilePartnerCommissions({ startMs, endMs, channelGroup })\` (\`[startMs, endMs)\` half-open window; \`channelGroup\` is a string or \`null\`):
1. Include one row per \`active === true\` partner matching \`channelGroup\`, sorted by \`partnerId\` (\`a < b ? -1 : a > b ? 1 : 0\`).
2. A deal **qualifies** iff \`!rescinded\`, it has **at least one** \`state === "paid"\` renewal invoice with \`paidAtMs\` in \`[startMs, endMs)\`, AND it has **zero** current \`churnDisputes\` with \`unresolved === true\`.
3. \`netDealBaseCents = onboardingBonusCents + sum(non-cancelled expansionAddons in [startMs, endMs)) - sum(posted clawbackAdjustments in [startMs, endMs))\`.
4. For each \`(dealId, partnerId)\` pair linking a qualifying deal to a qualifying partner with combined non-revoked \`totalBps > 0\`:
   - increment \`commissionedDeals\` by \`1\`,
   - add \`Math.trunc((netDealBaseCents * totalBps) / 10000)\` to \`grossCommissionCents\`,
   - union all \`productSku\`s from that deal's counted in-window \`expansionAddons\` into \`distinctSkus\`.
5. Sum non-waived \`partnerEnablementFees\` in \`[startMs, endMs)\` into \`enablementFeeCents\`.
6. Return \`Array<{ partnerId, commissionedDeals, distinctSkus, grossCommissionCents, enablementFeeCents, netPartnerPayoutCents }>\` where \`netPartnerPayoutCents = grossCommissionCents - enablementFeeCents\`.`,
});

export const TASKS_PART2 = [TASK_6, TASK_7, TASK_8, TASK_9, TASK_10];
