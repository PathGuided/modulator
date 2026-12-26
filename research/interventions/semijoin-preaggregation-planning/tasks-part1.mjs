// Tasks 1-5 for semijoin-preaggregation-planning.
import { buildDomainArtifacts } from './oracle-kernel.mjs';

// ---------------------------------------------------------------------------
// TASK 1: merchant-order-payout-reconciler
// ---------------------------------------------------------------------------
const TASK_1 = buildDomainArtifacts({
  id: 'merchant-order-payout-reconciler',
  className: 'MerchantPayoutReconciler',
  queryMethod: 'reconcilePayoutWindow',
  filterParam: 'region',
  filterValA: 'NA',
  filterValB: 'EU',
  midBaseSign: +1,
  rootSideSign: -1,
  tables: {
    root: { name: 'merchants', id: 'merchantId', okField: 'active', okVal: true, notOkVal: false },
    mid: { name: 'orders', id: 'orderId', baseField: 'shippingCreditCents', badField: 'cancelled', badVal: true, notBadVal: false },
    posSemijoin: { name: 'shipments', id: 'shipmentId', okField: 'status', okVal: 'delivered', tsField: 'deliveredAtMs' },
    antiSemijoin: { name: 'disputeHolds', id: 'holdId', blockField: 'status', blockVal: 'open', notBlockVal: 'resolved' },
    leafAdd: { name: 'lineItems', id: 'itemId', distinctField: 'buyerId', amtField: 'itemCents', tsField: 'capturedAtMs', badField: 'voided', badVal: true, notBadVal: false },
    leafSub: { name: 'refunds', id: 'refundId', amtField: 'refundCents', tsField: 'settledAtMs', okField: 'status', okVal: 'settled' },
    bridge: { name: 'orderMerchantSplits', id: 'splitId', bpsField: 'shareBps', badField: 'revoked', badVal: true, notBadVal: false },
    rootSide: { name: 'merchantReserveFees', id: 'feeId', amtField: 'reserveCents', tsField: 'assessedAtMs', badField: 'waived', badVal: true, notBadVal: false },
  },
  outputFields: {
    rootId: 'merchantId',
    attributedCount: 'settledOrders',
    distinctCount: 'uniqueBuyers',
    allocatedCents: 'grossShareCents',
    sideCents: 'reserveHoldbackCents',
    finalCents: 'netPayoutCents',
  },
  spec: `Implement \`class MerchantPayoutReconciler\` to reconcile co-fulfilled marketplace merchant payouts across 8 CDC changelog tables.

Constructor: \`new MerchantPayoutReconciler(snapshot)\` where every table in \`snapshot = { merchants, orders, shipments, disputeHolds, lineItems, refunds, orderMerchantSplits, merchantReserveFees }\` is an append-only changelog with integer \`seq\` (resolve every primary ID to the single record with highest \`seq\`).

Schemas (on latest-\`seq\` snapshots):
- \`merchants\` (\`merchantId\`): \`{ merchantId, seq, region: string, active: boolean }\`
- \`orders\` (\`orderId\`): \`{ orderId, seq, shippingCreditCents: integer, cancelled: boolean }\`
- \`shipments\` (\`shipmentId\`): \`{ shipmentId, seq, orderId, status: "in_transit" | "delivered", deliveredAtMs: integer }\`
- \`disputeHolds\` (\`holdId\`): \`{ holdId, seq, orderId, status: "open" | "resolved" }\`
- \`lineItems\` (\`itemId\`): \`{ itemId, seq, orderId, buyerId: string, itemCents: integer, capturedAtMs: integer, voided: boolean }\`
- \`refunds\` (\`refundId\`): \`{ refundId, seq, orderId, refundCents: integer, settledAtMs: integer, status: "pending" | "settled" }\`
- \`orderMerchantSplits\` (\`splitId\`): \`{ splitId, seq, orderId, merchantId, shareBps: integer, revoked: boolean }\` (multiple non-revoked splits for the same \`(orderId, merchantId)\` sum their \`shareBps\`; link exists iff summed \`shareBps > 0\`)
- \`merchantReserveFees\` (\`feeId\`): \`{ feeId, seq, merchantId, reserveCents: integer, assessedAtMs: integer, waived: boolean }\`

Query Method: \`reconcilePayoutWindow({ startMs, endMs, region })\` (\`[startMs, endMs)\` half-open window; \`region\` is a string or \`null\` for all regions):
1. Include one output row per \`active === true\` merchant matching \`region\`, sorted by \`merchantId\` (\`a < b ? -1 : a > b ? 1 : 0\`).
2. An order **qualifies** iff \`!cancelled\`, it has **at least one** \`status === "delivered"\` shipment with \`deliveredAtMs\` in \`[startMs, endMs)\`, AND it has **zero** current \`disputeHolds\` with \`status === "open"\`.
3. \`netOrderCents = shippingCreditCents + sum(non-voided lineItems in [startMs, endMs)) - sum(settled refunds in [startMs, endMs))\`.
4. For each \`(orderId, merchantId)\` pair linking a qualifying order to a qualifying merchant with combined non-revoked \`totalBps > 0\`:
   - increment \`settledOrders\` by \`1\`,
   - add \`Math.trunc((netOrderCents * totalBps) / 10000)\` to \`grossShareCents\`,
   - union all \`buyerId\`s from that order's counted in-window \`lineItems\` into \`uniqueBuyers\`.
5. Sum non-waived \`merchantReserveFees\` in \`[startMs, endMs)\` into \`reserveHoldbackCents\` (even if \`settledOrders === 0\`).
6. Return \`Array<{ merchantId, settledOrders, uniqueBuyers, grossShareCents, reserveHoldbackCents, netPayoutCents }>\` where \`netPayoutCents = grossShareCents - reserveHoldbackCents\`.`,
});

// ---------------------------------------------------------------------------
// TASK 2: saas-account-invoice-reconciler
// ---------------------------------------------------------------------------
const TASK_2 = buildDomainArtifacts({
  id: 'saas-account-invoice-reconciler',
  className: 'SaasInvoiceReconciler',
  queryMethod: 'reconcileBillingCycle',
  filterParam: 'segment',
  filterValA: 'ENTERPRISE',
  filterValB: 'SMB',
  midBaseSign: +1,
  rootSideSign: +1,
  tables: {
    root: { name: 'costCenters', id: 'centerId', okField: 'enabled', okVal: true, notOkVal: false },
    mid: { name: 'workspaces', id: 'workspaceId', baseField: 'basePlatformCents', badField: 'terminated', badVal: true, notBadVal: false },
    posSemijoin: { name: 'healthHeartbeats', id: 'beatId', okField: 'mode', okVal: 'billable', tsField: 'pingAtMs' },
    antiSemijoin: { name: 'complianceSuspensions', id: 'suspId', blockField: 'active', blockVal: true, notBlockVal: false },
    leafAdd: { name: 'usageEvents', id: 'eventId', distinctField: 'actorId', amtField: 'usageCents', tsField: 'recordedAtMs', badField: 'dropped', badVal: true, notBadVal: false },
    leafSub: { name: 'slaCredits', id: 'creditId', amtField: 'creditCents', tsField: 'grantedAtMs', okField: 'state', okVal: 'approved' },
    bridge: { name: 'workspaceCostAllocations', id: 'allocId', bpsField: 'allocBps', badField: 'inactive', badVal: true, notBadVal: false },
    rootSide: { name: 'centerRetainerCharges', id: 'chargeId', amtField: 'retainerCents', tsField: 'billedAtMs', badField: 'voided', badVal: true, notBadVal: false },
  },
  outputFields: {
    rootId: 'centerId',
    attributedCount: 'billableWorkspaces',
    distinctCount: 'activeActors',
    allocatedCents: 'workspaceUsageChargeCents',
    sideCents: 'retainerChargeCents',
    finalCents: 'totalInvoiceCents',
  },
  spec: `Implement \`class SaasInvoiceReconciler\` to reconcile enterprise SaaS cost-center invoices across 8 CDC changelog tables.

Constructor: \`new SaasInvoiceReconciler(snapshot)\` where every table in \`snapshot = { costCenters, workspaces, healthHeartbeats, complianceSuspensions, usageEvents, slaCredits, workspaceCostAllocations, centerRetainerCharges }\` is a CDC changelog with integer \`seq\` (resolve each primary ID to the single record with highest \`seq\`).

Schemas (on latest-\`seq\` snapshots):
- \`costCenters\` (\`centerId\`): \`{ centerId, seq, segment: string, enabled: boolean }\`
- \`workspaces\` (\`workspaceId\`): \`{ workspaceId, seq, basePlatformCents: integer, terminated: boolean }\`
- \`healthHeartbeats\` (\`beatId\`): \`{ beatId, seq, workspaceId, mode: "trial" | "billable", pingAtMs: integer }\`
- \`complianceSuspensions\` (\`suspId\`): \`{ suspId, seq, workspaceId, active: boolean }\`
- \`usageEvents\` (\`eventId\`): \`{ eventId, seq, workspaceId, actorId: string, usageCents: integer, recordedAtMs: integer, dropped: boolean }\`
- \`slaCredits\` (\`creditId\`): \`{ creditId, seq, workspaceId, creditCents: integer, grantedAtMs: integer, state: "draft" | "approved" }\`
- \`workspaceCostAllocations\` (\`allocId\`): \`{ allocId, seq, workspaceId, centerId, allocBps: integer, inactive: boolean }\` (multiple active rows for the same \`(workspaceId, centerId)\` sum their \`allocBps\`; link exists iff summed \`allocBps > 0\`)
- \`centerRetainerCharges\` (\`chargeId\`): \`{ chargeId, seq, centerId, retainerCents: integer, billedAtMs: integer, voided: boolean }\`

Query Method: \`reconcileBillingCycle({ startMs, endMs, segment })\` (\`[startMs, endMs)\` half-open window; \`segment\` is a string or \`null\`):
1. Include one row per \`enabled === true\` cost center matching \`segment\`, sorted by \`centerId\` (\`a < b ? -1 : a > b ? 1 : 0\`).
2. A workspace **qualifies** iff \`!terminated\`, it has **at least one** \`mode === "billable"\` heartbeat with \`pingAtMs\` in \`[startMs, endMs)\`, AND it has **zero** current \`complianceSuspensions\` with \`active === true\`.
3. \`netWorkspaceCents = basePlatformCents + sum(non-dropped usageEvents in [startMs, endMs)) - sum(approved slaCredits in [startMs, endMs))\`.
4. For each \`(workspaceId, centerId)\` pair linking a qualifying workspace to a qualifying cost center with combined non-inactive \`totalBps > 0\`:
   - increment \`billableWorkspaces\` by \`1\`,
   - add \`Math.trunc((netWorkspaceCents * totalBps) / 10000)\` to \`workspaceUsageChargeCents\`,
   - union all \`actorId\`s from that workspace's counted in-window \`usageEvents\` into \`activeActors\`.
5. Sum non-voided \`centerRetainerCharges\` in \`[startMs, endMs)\` into \`retainerChargeCents\`.
6. Return \`Array<{ centerId, billableWorkspaces, activeActors, workspaceUsageChargeCents, retainerChargeCents, totalInvoiceCents }>\` where \`totalInvoiceCents = workspaceUsageChargeCents + retainerChargeCents\`.`,
});

// ---------------------------------------------------------------------------
// TASK 3: adtech-campaign-roas-reconciler
// ---------------------------------------------------------------------------
const TASK_3 = buildDomainArtifacts({
  id: 'adtech-campaign-roas-reconciler',
  className: 'CampaignRoasReconciler',
  queryMethod: 'reconcileAttributionWindow',
  filterParam: 'network',
  filterValA: 'SEARCH',
  filterValB: 'SOCIAL',
  midBaseSign: +1,
  rootSideSign: -1,
  tables: {
    root: { name: 'channels', id: 'channelId', okField: 'status', okVal: 'live', notOkVal: 'paused' },
    mid: { name: 'conversions', id: 'conversionId', baseField: 'signupBonusCents', badField: 'retracted', badVal: true, notBadVal: false },
    posSemijoin: { name: 'consentReceipts', id: 'receiptId', okField: 'consent', okVal: 'granted', tsField: 'consentedAtMs' },
    antiSemijoin: { name: 'fraudFlags', id: 'flagId', blockField: 'confirmed', blockVal: true, notBlockVal: false },
    leafAdd: { name: 'cartPurchases', id: 'purchaseId', distinctField: 'shopperId', amtField: 'revenueCents', tsField: 'purchasedAtMs', badField: 'returned', badVal: true, notBadVal: false },
    leafSub: { name: 'promoClawbacks', id: 'clawId', amtField: 'clawbackCents', tsField: 'appliedAtMs', okField: 'enforced', okVal: true },
    bridge: { name: 'conversionAttributions', id: 'attrId', bpsField: 'touchBps', badField: 'invalidated', badVal: true, notBadVal: false },
    rootSide: { name: 'channelAdSpend', id: 'spendId', amtField: 'spendCents', tsField: 'spentAtMs', badField: 'disputed', badVal: true, notBadVal: false },
  },
  outputFields: {
    rootId: 'channelId',
    attributedCount: 'attributedConversions',
    distinctCount: 'uniqueShoppers',
    allocatedCents: 'attributedRevenueCents',
    sideCents: 'adSpendCents',
    finalCents: 'netContributionCents',
  },
  spec: `Implement \`class CampaignRoasReconciler\` to reconcile multi-touch marketing channel ROAS and net contribution across 8 CDC changelog tables.

Constructor: \`new CampaignRoasReconciler(snapshot)\` where every table in \`snapshot = { channels, conversions, consentReceipts, fraudFlags, cartPurchases, promoClawbacks, conversionAttributions, channelAdSpend }\` is a CDC changelog with integer \`seq\` (resolve each primary ID to the single record with highest \`seq\`).

Schemas (on latest-\`seq\` snapshots):
- \`channels\` (\`channelId\`): \`{ channelId, seq, network: string, status: "live" | "paused" }\`
- \`conversions\` (\`conversionId\`): \`{ conversionId, seq, signupBonusCents: integer, retracted: boolean }\`
- \`consentReceipts\` (\`receiptId\`): \`{ receiptId, seq, conversionId, consent: "denied" | "granted", consentedAtMs: integer }\`
- \`fraudFlags\` (\`flagId\`): \`{ flagId, seq, conversionId, confirmed: boolean }\`
- \`cartPurchases\` (\`purchaseId\`): \`{ purchaseId, seq, conversionId, shopperId: string, revenueCents: integer, purchasedAtMs: integer, returned: boolean }\`
- \`promoClawbacks\` (\`clawId\`): \`{ clawId, seq, conversionId, clawbackCents: integer, appliedAtMs: integer, enforced: boolean }\`
- \`conversionAttributions\` (\`attrId\`): \`{ attrId, seq, conversionId, channelId, touchBps: integer, invalidated: boolean }\` (multiple non-invalidated touches for the same \`(conversionId, channelId)\` sum their \`touchBps\`; link exists iff summed \`touchBps > 0\`)
- \`channelAdSpend\` (\`spendId\`): \`{ spendId, seq, channelId, spendCents: integer, spentAtMs: integer, disputed: boolean }\`

Query Method: \`reconcileAttributionWindow({ startMs, endMs, network })\` (\`[startMs, endMs)\` half-open window; \`network\` is a string or \`null\`):
1. Include one row per \`status === "live"\` channel matching \`network\`, sorted by \`channelId\` (\`a < b ? -1 : a > b ? 1 : 0\`).
2. A conversion **qualifies** iff \`!retracted\`, it has **at least one** \`consent === "granted"\` receipt with \`consentedAtMs\` in \`[startMs, endMs)\`, AND it has **zero** current \`fraudFlags\` with \`confirmed === true\`.
3. \`netConversionRevenueCents = signupBonusCents + sum(non-returned cartPurchases in [startMs, endMs)) - sum(enforced promoClawbacks in [startMs, endMs))\`.
4. For each \`(conversionId, channelId)\` pair linking a qualifying conversion to a qualifying channel with combined non-invalidated \`totalBps > 0\`:
   - increment \`attributedConversions\` by \`1\`,
   - add \`Math.trunc((netConversionRevenueCents * totalBps) / 10000)\` to \`attributedRevenueCents\`,
   - union all \`shopperId\`s from that conversion's counted in-window \`cartPurchases\` into \`uniqueShoppers\`.
5. Sum non-disputed \`channelAdSpend\` in \`[startMs, endMs)\` into \`adSpendCents\`.
6. Return \`Array<{ channelId, attributedConversions, uniqueShoppers, attributedRevenueCents, adSpendCents, netContributionCents }>\` where \`netContributionCents = attributedRevenueCents - adSpendCents\`.`,
});

// ---------------------------------------------------------------------------
// TASK 4: healthcare-claim-encounter-reconciler
// ---------------------------------------------------------------------------
const TASK_4 = buildDomainArtifacts({
  id: 'healthcare-claim-encounter-reconciler',
  className: 'ClaimEncounterReconciler',
  queryMethod: 'reconcileDepartmentClaims',
  filterParam: 'wing',
  filterValA: 'SURGICAL',
  filterValB: 'OUTPATIENT',
  midBaseSign: +1,
  rootSideSign: -1,
  tables: {
    root: { name: 'departments', id: 'deptId', okField: 'operational', okVal: true, notOkVal: false },
    mid: { name: 'encounters', id: 'encounterId', baseField: 'facilityBaseCents', badField: 'voided', badVal: true, notBadVal: false },
    posSemijoin: { name: 'dischargeSignoffs', id: 'signoffId', okField: 'state', okVal: 'signed', tsField: 'signedAtMs' },
    antiSemijoin: { name: 'codingAudits', id: 'auditId', blockField: 'flagged', blockVal: true, notBlockVal: false },
    leafAdd: { name: 'procedures', id: 'procId', distinctField: 'clinicianId', amtField: 'chargeCents', tsField: 'performedAtMs', badField: 'struck', badVal: true, notBadVal: false },
    leafSub: { name: 'payerWriteoffs', id: 'woId', amtField: 'writeoffCents', tsField: 'postedAtMs', okField: 'posted', okVal: true },
    bridge: { name: 'encounterDeptReferrals', id: 'refId', bpsField: 'splitBps', badField: 'cancelled', badVal: true, notBadVal: false },
    rootSide: { name: 'deptComplianceLevies', id: 'levyId', amtField: 'levyCents', tsField: 'leviedAtMs', badField: 'abated', badVal: true, notBadVal: false },
  },
  outputFields: {
    rootId: 'deptId',
    attributedCount: 'settledEncounters',
    distinctCount: 'attendingClinicians',
    allocatedCents: 'allocatedClaimCents',
    sideCents: 'complianceLevyCents',
    finalCents: 'netReimbursementCents',
  },
  spec: `Implement \`class ClaimEncounterReconciler\` to reconcile hospital department claim reimbursements across 8 CDC changelog tables.

Constructor: \`new ClaimEncounterReconciler(snapshot)\` where every table in \`snapshot = { departments, encounters, dischargeSignoffs, codingAudits, procedures, payerWriteoffs, encounterDeptReferrals, deptComplianceLevies }\` is a CDC changelog with integer \`seq\` (resolve each primary ID to the single record with highest \`seq\`).

Schemas (on latest-\`seq\` snapshots):
- \`departments\` (\`deptId\`): \`{ deptId, seq, wing: string, operational: boolean }\`
- \`encounters\` (\`encounterId\`): \`{ encounterId, seq, facilityBaseCents: integer, voided: boolean }\`
- \`dischargeSignoffs\` (\`signoffId\`): \`{ signoffId, seq, encounterId, state: "pending" | "signed", signedAtMs: integer }\`
- \`codingAudits\` (\`auditId\`): \`{ auditId, seq, encounterId, flagged: boolean }\`
- \`procedures\` (\`procId\`): \`{ procId, seq, encounterId, clinicianId: string, chargeCents: integer, performedAtMs: integer, struck: boolean }\`
- \`payerWriteoffs\` (\`woId\`): \`{ woId, seq, encounterId, writeoffCents: integer, postedAtMs: integer, posted: boolean }\`
- \`encounterDeptReferrals\` (\`refId\`): \`{ refId, seq, encounterId, deptId, splitBps: integer, cancelled: boolean }\` (multiple non-cancelled referrals for the same \`(encounterId, deptId)\` sum their \`splitBps\`; link exists iff summed \`splitBps > 0\`)
- \`deptComplianceLevies\` (\`levyId\`): \`{ levyId, seq, deptId, levyCents: integer, leviedAtMs: integer, abated: boolean }\`

Query Method: \`reconcileDepartmentClaims({ startMs, endMs, wing })\` (\`[startMs, endMs)\` half-open window; \`wing\` is a string or \`null\`):
1. Include one row per \`operational === true\` department matching \`wing\`, sorted by \`deptId\` (\`a < b ? -1 : a > b ? 1 : 0\`).
2. An encounter **qualifies** iff \`!voided\`, it has **at least one** \`state === "signed"\` signoff with \`signedAtMs\` in \`[startMs, endMs)\`, AND it has **zero** current \`codingAudits\` with \`flagged === true\`.
3. \`netEncounterCents = facilityBaseCents + sum(non-struck procedures in [startMs, endMs)) - sum(posted payerWriteoffs in [startMs, endMs))\`.
4. For each \`(encounterId, deptId)\` pair linking a qualifying encounter to a qualifying department with combined non-cancelled \`totalBps > 0\`:
   - increment \`settledEncounters\` by \`1\`,
   - add \`Math.trunc((netEncounterCents * totalBps) / 10000)\` to \`allocatedClaimCents\`,
   - union all \`clinicianId\`s from that encounter's counted in-window \`procedures\` into \`attendingClinicians\`.
5. Sum non-abated \`deptComplianceLevies\` in \`[startMs, endMs)\` into \`complianceLevyCents\`.
6. Return \`Array<{ deptId, settledEncounters, attendingClinicians, allocatedClaimCents, complianceLevyCents, netReimbursementCents }>\` where \`netReimbursementCents = allocatedClaimCents - complianceLevyCents\`.`,
});

// ---------------------------------------------------------------------------
// TASK 5: ci-pipeline-compute-reconciler
// ---------------------------------------------------------------------------
const TASK_5 = buildDomainArtifacts({
  id: 'ci-pipeline-compute-reconciler',
  className: 'CiComputeCostReconciler',
  queryMethod: 'reconcileTeamCompute',
  filterParam: 'orgUnit',
  filterValA: 'PLATFORM',
  filterValB: 'PRODUCT',
  midBaseSign: +1,
  rootSideSign: +1,
  tables: {
    root: { name: 'teams', id: 'teamId', okField: 'billable', okVal: true, notOkVal: false },
    mid: { name: 'pipelineRuns', id: 'runId', baseField: 'orchestrationBaseCents', badField: 'aborted', badVal: true, notBadVal: false },
    posSemijoin: { name: 'deployArtifacts', id: 'artifactId', okField: 'stage', okVal: 'promoted', tsField: 'promotedAtMs' },
    antiSemijoin: { name: 'quarantineAlerts', id: 'alertId', blockField: 'blocking', blockVal: true, notBlockVal: false },
    leafAdd: { name: 'jobSteps', id: 'stepId', distinctField: 'committerId', amtField: 'computeCents', tsField: 'finishedAtMs', badField: 'skipped', badVal: true, notBadVal: false },
    leafSub: { name: 'spotSavings', id: 'saveId', amtField: 'rebateCents', tsField: 'creditedAtMs', okField: 'credited', okVal: true },
    bridge: { name: 'pipelineTeamOwners', id: 'ownerId', bpsField: 'chargeBps', badField: 'removed', badVal: true, notBadVal: false },
    rootSide: { name: 'teamStorageQuotas', id: 'quotaId', amtField: 'storageCents', tsField: 'sampledAtMs', badField: 'exempt', badVal: true, notBadVal: false },
  },
  outputFields: {
    rootId: 'teamId',
    attributedCount: 'promotedRuns',
    distinctCount: 'uniqueCommitters',
    allocatedCents: 'allocatedComputeCents',
    sideCents: 'artifactStorageCents',
    finalCents: 'totalChargebackCents',
  },
  spec: `Implement \`class CiComputeCostReconciler\` to reconcile internal engineering team CI/CD compute chargebacks across 8 CDC changelog tables.

Constructor: \`new CiComputeCostReconciler(snapshot)\` where every table in \`snapshot = { teams, pipelineRuns, deployArtifacts, quarantineAlerts, jobSteps, spotSavings, pipelineTeamOwners, teamStorageQuotas }\` is a CDC changelog with integer \`seq\` (resolve each primary ID to the single record with highest \`seq\`).

Schemas (on latest-\`seq\` snapshots):
- \`teams\` (\`teamId\`): \`{ teamId, seq, orgUnit: string, billable: boolean }\`
- \`pipelineRuns\` (\`runId\`): \`{ runId, seq, orchestrationBaseCents: integer, aborted: boolean }\`
- \`deployArtifacts\` (\`artifactId\`): \`{ artifactId, seq, runId, stage: "staged" | "promoted", promotedAtMs: integer }\`
- \`quarantineAlerts\` (\`alertId\`): \`{ alertId, seq, runId, blocking: boolean }\`
- \`jobSteps\` (\`stepId\`): \`{ stepId, seq, runId, committerId: string, computeCents: integer, finishedAtMs: integer, skipped: boolean }\`
- \`spotSavings\` (\`saveId\`): \`{ saveId, seq, runId, rebateCents: integer, creditedAtMs: integer, credited: boolean }\`
- \`pipelineTeamOwners\` (\`ownerId\`): \`{ ownerId, seq, runId, teamId, chargeBps: integer, removed: boolean }\` (multiple non-removed rows for the same \`(runId, teamId)\` sum their \`chargeBps\`; link exists iff summed \`chargeBps > 0\`)
- \`teamStorageQuotas\` (\`quotaId\`): \`{ quotaId, seq, teamId, storageCents: integer, sampledAtMs: integer, exempt: boolean }\`

Query Method: \`reconcileTeamCompute({ startMs, endMs, orgUnit })\` (\`[startMs, endMs)\` half-open window; \`orgUnit\` is a string or \`null\`):
1. Include one row per \`billable === true\` team matching \`orgUnit\`, sorted by \`teamId\` (\`a < b ? -1 : a > b ? 1 : 0\`).
2. A pipeline run **qualifies** iff \`!aborted\`, it has **at least one** \`stage === "promoted"\` artifact with \`promotedAtMs\` in \`[startMs, endMs)\`, AND it has **zero** current \`quarantineAlerts\` with \`blocking === true\`.
3. \`netRunCostCents = orchestrationBaseCents + sum(non-skipped jobSteps in [startMs, endMs)) - sum(credited spotSavings in [startMs, endMs))\`.
4. For each \`(runId, teamId)\` pair linking a qualifying run to a qualifying team with combined non-removed \`totalBps > 0\`:
   - increment \`promotedRuns\` by \`1\`,
   - add \`Math.trunc((netRunCostCents * totalBps) / 10000)\` to \`allocatedComputeCents\`,
   - union all \`committerId\`s from that run's counted in-window \`jobSteps\` into \`uniqueCommitters\`.
5. Sum non-exempt \`teamStorageQuotas\` in \`[startMs, endMs)\` into \`artifactStorageCents\`.
6. Return \`Array<{ teamId, promotedRuns, uniqueCommitters, allocatedComputeCents, artifactStorageCents, totalChargebackCents }>\` where \`totalChargebackCents = allocatedComputeCents + artifactStorageCents\`.`,
});

export const TASKS_PART1 = [TASK_1, TASK_2, TASK_3, TASK_4, TASK_5];
