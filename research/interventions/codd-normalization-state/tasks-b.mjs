// Tasks 6-10 for codd-normalization-state (E.F. Codd 1970/1974 3NF/BCNF vs denormalized cache anomalies).
// Strictly disjoint from calibration domains (Smart Parking & Library Consortium).

import {
  buildRelationalOracle,
  buildDenormalizedStarter,
  buildSpecText,
  build40StepWorkload,
  buildSecondaryWorkload,
} from './tasks-a.mjs';

const CONFIGS_B = [
  {
    id: 'windowed-sla-incident-tracker',
    fnName: 'createWindowedSlaTracker',
    defaultTierThreshold: 11,
    domainDesc: 'sliding-window SRE service-level error-budget monitors, SLO tiers, upstream dependency blackout waivers, and enterprise reliability penalty brackets',
    locNoun: 'SLO tier',
    acctNoun: 'service owner',
    recNoun: 'monitor',
    locFields: {
      addFn: 'registerSloTier', setOfflineFn: 'setTierBlackoutWindow', setRateFn: 'setTierEscalationBps', summaryFn: 'getSloTierMetrics',
      rateKey: 'escalationBps', offlineKey: 'inBlackout', availKey: 'headroomWeight', activeKey: 'liveWeight', dormantKey: 'suppressedWeight', globalKey: 'fleetLiveWeight',
    },
    acctFields: {
      fundFn: 'depositErrorBudget', withdrawFn: 'releaseErrorBudget', summaryFn: 'getServiceOwnerReport',
      totalKey: 'budgetPool', spentKey: 'settledPenalties', heldKey: 'escrowedPenalties', availKey: 'remainingBudget',
      activeKey: 'liveWeight', dormantKey: 'suppressedWeight', tierKey: 'portfolioShieldTier', countKey: 'monitorCount',
    },
    recFields: {
      createFn: 'attachSlaMonitor', linkFn: 'linkUpstreamService', unlinkFn: 'unlinkUpstreamService', pauseFn: 'setMonitorMuted',
      amendFn: 'reweightMonitor', moveFn: 'reassignMonitorTier', settleFn: 'closeAndSettleBreach', expireFn: 'evictWindowBeforeTick', tagQueryFn: 'getLiveMonitorsByAlertTag',
    },
  },
  {
    id: 'ad-campaign-budget-pacing',
    fnName: 'createAdPacingLedger',
    defaultTierThreshold: 14,
    domainDesc: 'programmatic ad-exchange placement channels, agency wallets, retargeting funnel flights, brand-safety halts, and agency volume fee tiers',
    locNoun: 'placement channel',
    acctNoun: 'agency wallet',
    recNoun: 'ad flight',
    locFields: {
      addFn: 'openPlacementChannel', setOfflineFn: 'setChannelBrandBlocked', setRateFn: 'setChannelExchangeBps', summaryFn: 'getChannelPacingReport',
      rateKey: 'exchangeBps', offlineKey: 'brandBlocked', availKey: 'openImpressionSlots', activeKey: 'servingSlots', dormantKey: 'pausedOrBlockedSlots', globalKey: 'exchangeServingSlots',
    },
    acctFields: {
      fundFn: 'fundAgencyWallet', withdrawFn: 'withdrawAgencyFunds', summaryFn: 'getAgencyPacingSummary',
      totalKey: 'fundedCash', spentKey: 'billedSpend', heldKey: 'flightHold', availKey: 'uncommittedCash',
      activeKey: 'servingSlots', dormantKey: 'pausedSlots', tierKey: 'agencyRebateTier', countKey: 'flightCount',
    },
    recFields: {
      createFn: 'launchAdFlight', linkFn: 'linkFunnelUpstream', unlinkFn: 'unlinkFunnelUpstream', pauseFn: 'setFlightPaused',
      amendFn: 'adjustFlightBid', moveFn: 'shiftFlightChannel', settleFn: 'settleCompletedFlight', expireFn: 'archiveFlightsEndedBy', tagQueryFn: 'getServingFlightsBySegment',
    },
  },
  {
    id: 'cloud-vpc-subnet-ipam',
    fnName: 'createSubnetIpamLedger',
    defaultTierThreshold: 16,
    domainDesc: 'cloud transit-gateway subnet pools, VPC account bandwidth deposits, chained endpoint attachments, zone drain waivers, and backbone commit brackets',
    locNoun: 'subnet pool',
    acctNoun: 'VPC account',
    recNoun: 'endpoint attachment',
    locFields: {
      addFn: 'createSubnetPool', setOfflineFn: 'setSubnetDraining', setRateFn: 'setSubnetTransitBps', summaryFn: 'getSubnetIpamStats',
      rateKey: 'transitBps', offlineKey: 'draining', availKey: 'freeIps', activeKey: 'boundIps', dormantKey: 'parkedIps', globalKey: 'fabricBoundIps',
    },
    acctFields: {
      fundFn: 'creditVpcDeposit', withdrawFn: 'debitVpcDeposit', summaryFn: 'getVpcAccountSummary',
      totalKey: 'depositedCredits', spentKey: 'meteredCharges', heldKey: 'heldCredits', availKey: 'freeCredits',
      activeKey: 'boundIps', dormantKey: 'parkedIps', tierKey: 'backboneCommitTier', countKey: 'attachmentCount',
    },
    recFields: {
      createFn: 'bindEndpointAttachment', linkFn: 'linkGatewayUpstream', unlinkFn: 'unlinkGatewayUpstream', pauseFn: 'setAttachmentStandby',
      amendFn: 'resizeAttachmentIps', moveFn: 'rehomeAttachmentSubnet', settleFn: 'decommissionAndMeter', expireFn: 'reapExpiredLeases', tagQueryFn: 'getActiveAttachmentsByRole',
    },
  },
  {
    id: 'clinical-trial-cohort-sites',
    fnName: 'createTrialCohortRegistry',
    defaultTierThreshold: 12,
    domainDesc: 'multi-center clinical trial hospital sites, sponsor grant accounts, phase-dependent patient cohorts, IRB holds, and multi-site overhead brackets',
    locNoun: 'clinical site',
    acctNoun: 'sponsor grant',
    recNoun: 'cohort arm',
    locFields: {
      addFn: 'enrollClinicalSite', setOfflineFn: 'setSiteIrbHold', setRateFn: 'setSiteOverheadBps', summaryFn: 'getClinicalSiteStatus',
      rateKey: 'overheadBps', offlineKey: 'irbHold', availKey: 'openBeds', activeKey: 'enrolledBeds', dormantKey: 'suspendedBeds', globalKey: 'trialEnrolledBeds',
    },
    acctFields: {
      fundFn: 'endowSponsorGrant', withdrawFn: 'reclaimSponsorGrant', summaryFn: 'getSponsorGrantStatus',
      totalKey: 'endowedTotal', spentKey: 'disbursedTotal', heldKey: 'encumberedGrant', availKey: 'unencumberedGrant',
      activeKey: 'enrolledBeds', dormantKey: 'suspendedBeds', tierKey: 'multiCenterTier', countKey: 'cohortCount',
    },
    recFields: {
      createFn: 'openCohortArm', linkFn: 'linkLeadPhaseCohort', unlinkFn: 'unlinkLeadPhaseCohort', pauseFn: 'setCohortPaused',
      amendFn: 'amendCohortProtocol', moveFn: 'transferCohortSite', settleFn: 'completeAndDisburseCohort', expireFn: 'closeCohortsPastCutoff', tagQueryFn: 'getActiveCohortsByBiomarker',
    },
  },
  {
    id: 'freight-intermodal-slot-broker',
    fnName: 'createIntermodalSlotBroker',
    defaultTierThreshold: 13,
    domainDesc: 'port/rail intermodal terminal cranes, shipper demurrage accounts, connecting feeder/mainline bookings, weather closures, and contract volume brackets',
    locNoun: 'intermodal terminal',
    acctNoun: 'shipper account',
    recNoun: 'slot booking',
    locFields: {
      addFn: 'openTerminalBerth', setOfflineFn: 'setTerminalWeatherClosed', setRateFn: 'setTerminalWharfageBps', summaryFn: 'getTerminalSlotReport',
      rateKey: 'wharfageBps', offlineKey: 'weatherClosed', availKey: 'openTeuSlots', activeKey: 'bookedTeuSlots', dormantKey: 'heldTeuSlots', globalKey: 'corridorActiveTeu',
    },
    acctFields: {
      fundFn: 'fundShipperMargin', withdrawFn: 'withdrawShipperMargin', summaryFn: 'getShipperMarginReport',
      totalKey: 'postedMargin', spentKey: 'clearedFreight', heldKey: 'lockedMargin', availKey: 'excessMargin',
      activeKey: 'activeTeu', dormantKey: 'heldTeu', tierKey: 'contractCarrierTier', countKey: 'bookingCount',
    },
    recFields: {
      createFn: 'bookIntermodalSlot', linkFn: 'linkFeederLeg', unlinkFn: 'unlinkFeederLeg', pauseFn: 'setBookingRolled',
      amendFn: 'amendSlotBooking', moveFn: 'divertBookingTerminal', settleFn: 'clearAndSailBooking', expireFn: 'dropBookingsPastSailing', tagQueryFn: 'getActiveBookingsByLane',
    },
  },
];

export const TASKS_B = CONFIGS_B.map(cfg => ({
  id: cfg.id,
  fnName: cfg.fnName,
  initArgs: [cfg.defaultTierThreshold],
  starterCode: buildDenormalizedStarter(cfg),
  oracleCode: buildRelationalOracle(cfg),
  spec: buildSpecText(cfg),
  oracleWorkload: build40StepWorkload(cfg, 2),
  secondaryWorkload: buildSecondaryWorkload(cfg),
}));
