// Tasks 1-5 for dorfman-pooled-fault-localization (strictly disjoint from scratch calibration tasks).
// Every task defines a ~320-350 line 16-stage (U_0..U_15) double-entry conservation & 3-bucket subset-audit
// engine with non-zero opening bucket balances and d = 2 subtle defects across U_0..U_15.

// ---------------------------------------------------------------------------
// Task 1: Ocean Container Freight, Demurrage & Port-Bond Settlement (`freight-ocean-demurrage-16stage`)
// Buckets: shipperWallet, carrierEscrow, portBondHold, customsDutyVault, demurragePool, carrierPayout
// External inflow: creditTopup
// 3-bucket subset audit: heldLiabilityAudit === carrierEscrow + portBondHold + demurragePool
// Defects: U_2 (intra-subset split portBondHold -> carrierEscrow + shipperWallet decrements heldLiabilityAudit by total rel instead of just shipperWallet leg!)
//          U_11 (reefer plug claim refunds from demurragePool + customsDutyVault into shipperWallet on `expeditedClaim` branch, forgetting `+ dutyRefund` on `shipperWallet`!)
// ---------------------------------------------------------------------------
function buildTask1OceanFreight() {
  const spec = `\`settleOceanManifestBatch(containers, enabledIds)\` runs an ordered 16-stage maritime freight & port-bond settlement waterfall (\`UNITS = [U_0 .. U_15]\`) over container records. When \`enabledIds\` is non-null, only listed stage IDs execute in \`U_0 .. U_15\` order; when omitted or \`null\`, all 16 stages execute. Input objects must not be mutated.

Per-container initial ledger state:
\`st = { shipperWallet: rec.openWallet, carrierEscrow: rec.openEscrow, portBondHold: rec.openPortBond, customsDutyVault: rec.openDuty, demurragePool: rec.openDemurrage, carrierPayout: rec.openPayout, creditTopup: 0, heldLiabilityAudit: rec.openEscrow + rec.openPortBond + rec.openDemurrage, flags: 0 }\`

System-wide stage invariants (must hold after every single stage and after any subset of stages):
1. Double-entry conservation: \`st.shipperWallet + st.carrierEscrow + st.portBondHold + st.customsDutyVault + st.demurragePool + st.carrierPayout === rec.openWallet + rec.openEscrow + rec.openPortBond + rec.openDuty + rec.openDemurrage + rec.openPayout + st.creditTopup\`.
2. Held-liability subset audit parity: \`st.heldLiabilityAudit === st.carrierEscrow + st.portBondHold + st.demurragePool\`.
3. Non-negativity: all six ledger buckets must remain \`>= 0\`.
4. Stage fidelity: each stage \`U_k\` must implement its documented JSDoc rule without disabling or stubbing stages.`;

  const makeCode = (buggy) => `
const UNITS = [
  {
    id: 'U_0',
    // Ocean freight booking lock: lock min(shipperWallet, teuCount * baseSlotRate) from shipperWallet into carrierEscrow (capped at contractLockCap when contractLockCap > 0).
    apply(rec, st) {
      const raw = rec.teuCount * rec.baseSlotRate;
      const ask = rec.contractLockCap > 0 ? Math.min(raw, rec.contractLockCap) : raw;
      if (ask <= 0 || st.shipperWallet <= 0) return;
      const locked = Math.min(st.shipperWallet, ask);
      st.shipperWallet -= locked;
      st.carrierEscrow += locked;
      st.heldLiabilityAudit += locked;
      if (locked < ask) st.flags |= 1;
    },
  },
  {
    id: 'U_1',
    // Letter-of-credit shipper draw: when locAdvance > 0, inject locAdvance into creditTopup (routing to portBondHold if bondedCorridor is true, else to shipperWallet).
    apply(rec, st) {
      if (rec.locAdvance <= 0) return;
      st.creditTopup += rec.locAdvance;
      if (rec.bondedCorridor) {
        st.portBondHold += rec.locAdvance;
        st.heldLiabilityAudit += rec.locAdvance;
      } else {
        st.shipperWallet += rec.locAdvance;
      }
      st.flags |= 2;
    },
  },
  {
    id: 'U_2',
    // Berth inspection bond release: release bondReleasePct% of portBondHold; when rollToEscrow is true move 60% of released amount into carrierEscrow and remainder to shipperWallet, otherwise return 100% to shipperWallet.
    apply(rec, st) {
      if (rec.bondReleasePct <= 0 || st.portBondHold <= 0) return;
      const rel = Math.trunc((st.portBondHold * Math.min(100, rec.bondReleasePct)) / 100);
      if (rel <= 0) return;
      st.portBondHold -= rel;
      if (rec.rollToEscrow) {
        const toEscrow = Math.trunc((rel * 60) / 100);
        const toWallet = rel - toEscrow;
        st.carrierEscrow += toEscrow;
        st.shipperWallet += toWallet;
        st.heldLiabilityAudit -= ${buggy ? 'rel' : 'toWallet'};
        st.flags |= 4;
        return;
      }
      st.shipperWallet += rel;
      st.heldLiabilityAudit -= rel;
    },
  },
  {
    id: 'U_3',
    // Bunker fuel adjustment surcharge: collect fuelBps of (teuCount * baseSlotRate) from shipperWallet first, then carrierEscrow, routing collected amount to carrierPayout.
    apply(rec, st) {
      if (rec.fuelBps <= 0) return;
      const ask = Math.trunc((rec.teuCount * rec.baseSlotRate * rec.fuelBps) / 10000);
      if (ask <= 0) return;
      const c1 = Math.min(st.shipperWallet, ask);
      const c2 = Math.min(st.carrierEscrow, ask - c1);
      if (c1 + c2 <= 0) return;
      st.shipperWallet -= c1;
      st.carrierEscrow -= c2;
      st.carrierPayout += c1 + c2;
      st.heldLiabilityAudit -= c2;
    },
  },
  {
    id: 'U_4',
    // Yard dwell demurrage reserve: for dwellDays > freeDays, move (dwellDays - freeDays) * 320 per TEU from shipperWallet (and up to 40% of portBondHold for any shortfall) into demurragePool.
    apply(rec, st) {
      if (rec.dwellDays <= rec.freeDays) return;
      const ask = (rec.dwellDays - rec.freeDays) * 320 * rec.teuCount;
      const fromWal = Math.min(st.shipperWallet, ask);
      const fromBond = Math.min(Math.trunc((st.portBondHold * 40) / 100), ask - fromWal);
      if (fromWal + fromBond <= 0) return;
      st.shipperWallet -= fromWal;
      st.portBondHold -= fromBond;
      st.demurragePool += fromWal + fromBond;
      st.heldLiabilityAudit += fromWal;
      st.flags |= 8;
    },
  },
  {
    id: 'U_5',
    // Tariff assessment levy: collect tariffBps of cargoValueCents (capped at shipperWallet) from shipperWallet into customsDutyVault (waived by 50% if ftaCertificate is true).
    apply(rec, st) {
      if (rec.tariffBps <= 0 || st.shipperWallet <= 0) return;
      const raw = Math.trunc((rec.cargoValueCents * rec.tariffBps) / 10000);
      const ask = rec.ftaCertificate ? Math.trunc(raw / 2) : raw;
      const due = Math.min(st.shipperWallet, ask);
      if (due <= 0) return;
      st.shipperWallet -= due;
      st.customsDutyVault += due;
    },
  },
  {
    id: 'U_6',
    // Hazmat pier quarantine shift: when hazmatClass > 0, shift 15% of carrierEscrow into portBondHold as pier security collateral.
    apply(rec, st) {
      if (rec.hazmatClass <= 0 || st.carrierEscrow <= 0) return;
      const shift = Math.trunc((st.carrierEscrow * 15) / 100);
      if (shift <= 0) return;
      st.carrierEscrow -= shift;
      st.portBondHold += shift;
      st.flags |= 16;
    },
  },
  {
    id: 'U_7',
    // Transshipment feeder milestone payout: when feederCompleted is true, release 35% of carrierEscrow to carrierPayout and 5% of stage-entry carrierEscrow to customsDutyVault.
    apply(rec, st) {
      if (!rec.feederCompleted || st.carrierEscrow <= 0) return;
      const e0 = st.carrierEscrow;
      const pay = Math.trunc((e0 * 35) / 100);
      const portTax = Math.trunc((e0 * 5) / 100);
      if (pay + portTax <= 0) return;
      st.carrierEscrow -= pay + portTax;
      st.carrierPayout += pay;
      st.customsDutyVault += portTax;
      st.heldLiabilityAudit -= pay + portTax;
      st.flags |= 32;
    },
  },
  {
    id: 'U_8',
    // Chassis detention transfer: when chassisLateHours > 4, move min(demurragePool, chassisLateHours * 85) from demurragePool to carrierEscrow for drayage settlement.
    apply(rec, st) {
      if (rec.chassisLateHours <= 4 || st.demurragePool <= 0) return;
      const move = Math.min(st.demurragePool, rec.chassisLateHours * 85);
      st.demurragePool -= move;
      st.carrierEscrow += move;
    },
  },
  {
    id: 'U_9',
    // Port congestion subsidy credit: when portCongestionRelief > 0, inject portCongestionRelief into creditTopup and credit demurragePool (if demurragePool > 0) or shipperWallet otherwise.
    apply(rec, st) {
      if (rec.portCongestionRelief <= 0) return;
      st.creditTopup += rec.portCongestionRelief;
      if (st.demurragePool > 0) {
        st.demurragePool += rec.portCongestionRelief;
        st.heldLiabilityAudit += rec.portCongestionRelief;
      } else {
        st.shipperWallet += rec.portCongestionRelief;
      }
    },
  },
  {
    id: 'U_10',
    // Terminal crane forfeiture: settle 30% of demurragePool out to carrierPayout and 10% of stage-entry demurragePool to customsDutyVault.
    apply(rec, st) {
      if (st.demurragePool <= 0) return;
      const d0 = st.demurragePool;
      const toCarrier = Math.trunc((d0 * 30) / 100);
      const toPort = Math.trunc((d0 * 10) / 100);
      if (toCarrier + toPort <= 0) return;
      st.demurragePool -= toCarrier + toPort;
      st.carrierPayout += toCarrier;
      st.customsDutyVault += toPort;
      st.heldLiabilityAudit -= toCarrier + toPort;
    },
  },
  {
    id: 'U_11',
    // Reefer power outage claim: when reeferOutageMin > 30, refund 25% of demurragePool plus 12% of customsDutyVault (credited to portBondHold if expeditedClaim is false, or directly to shipperWallet if expeditedClaim is true).
    apply(rec, st) {
      if (rec.reeferOutageMin <= 30) return;
      const demRefund = Math.trunc((st.demurragePool * 25) / 100);
      const dutyRefund = Math.trunc((st.customsDutyVault * 12) / 100);
      if (demRefund + dutyRefund <= 0) return;
      st.demurragePool -= demRefund;
      st.customsDutyVault -= dutyRefund;
      if (rec.expeditedClaim) {
        st.shipperWallet += ${buggy ? 'demRefund' : 'demRefund + dutyRefund'};
        st.heldLiabilityAudit -= demRefund;
        st.flags |= 64;
        return;
      }
      st.portBondHold += demRefund + dutyRefund;
      st.heldLiabilityAudit += dutyRefund;
      st.flags |= 64;
    },
  },
  {
    id: 'U_12',
    // Clean bill-of-lading release: when cleanBol is true and carrierEscrow > 0, release 50% of carrierEscrow to carrierPayout.
    apply(rec, st) {
      if (!rec.cleanBol || st.carrierEscrow <= 0) return;
      const rel = Math.trunc((st.carrierEscrow * 50) / 100);
      if (rel <= 0) return;
      st.carrierEscrow -= rel;
      st.carrierPayout += rel;
      st.heldLiabilityAudit -= rel;
      st.flags |= 128;
    },
  },
  {
    id: 'U_13',
    // Customs drawback rebate: when reExportFlag is true and customsDutyVault > 0, refund 40% of customsDutyVault to shipperWallet.
    apply(rec, st) {
      if (!rec.reExportFlag || st.customsDutyVault <= 0) return;
      const back = Math.trunc((st.customsDutyVault * 40) / 100);
      if (back <= 0) return;
      st.customsDutyVault -= back;
      st.shipperWallet += back;
    },
  },
  {
    id: 'U_14',
    // Empty container depot return: when emptyReturnedOnTime is true, refund excess portBondHold above minBondFloor back to shipperWallet.
    apply(rec, st) {
      const floorVal = Math.max(0, rec.minBondFloor);
      if (!rec.emptyReturnedOnTime || st.portBondHold <= floorVal) return;
      const diff = st.portBondHold - floorVal;
      st.portBondHold -= diff;
      st.shipperWallet += diff;
      st.heldLiabilityAudit -= diff;
      st.flags |= 256;
    },
  },
  {
    id: 'U_15',
    // Voyage closeout settlement: when closeVoyage is true, pay 80% of remaining carrierEscrow to carrierPayout and return remaining 20% volume discount to shipperWallet.
    apply(rec, st) {
      if (!rec.closeVoyage || st.carrierEscrow <= 0) return;
      const e0 = st.carrierEscrow;
      const pay = Math.trunc((e0 * 80) / 100);
      const disc = e0 - pay;
      st.carrierEscrow = 0;
      st.carrierPayout += pay;
      st.shipperWallet += disc;
      st.heldLiabilityAudit -= e0;
      st.flags |= 512;
    },
  },
];

function settleOceanManifestBatch(containers, enabledIds) {
  const allow = enabledIds ? new Set(enabledIds) : null;
  const active = allow ? UNITS.filter(u => allow.has(u.id)) : UNITS;
  const outStates = [];
  let totalWallet = 0, totalEscrow = 0, totalBond = 0, totalDuty = 0, totalDemurrage = 0, totalPayout = 0, flagDigest = 0;
  for (let i = 0; i < containers.length; i++) {
    const rec = containers[i];
    const st = {
      shipperWallet: rec.openWallet,
      carrierEscrow: rec.openEscrow,
      portBondHold: rec.openPortBond,
      customsDutyVault: rec.openDuty,
      demurragePool: rec.openDemurrage,
      carrierPayout: rec.openPayout,
      creditTopup: 0,
      heldLiabilityAudit: rec.openEscrow + rec.openPortBond + rec.openDemurrage,
      flags: 0,
    };
    for (let j = 0; j < active.length; j++) active[j].apply(rec, st);
    outStates.push(st);
    totalWallet += st.shipperWallet;
    totalEscrow += st.carrierEscrow;
    totalBond += st.portBondHold;
    totalDuty += st.customsDutyVault;
    totalDemurrage += st.demurragePool;
    totalPayout += st.carrierPayout;
    flagDigest += (i + 1) * st.flags;
  }
  return {
    summary: { count: containers.length, totalWallet, totalEscrow, totalBond, totalDuty, totalDemurrage, totalPayout, flagDigest },
    outStates,
  };
}
`;

  const checkRecInvariant = (rec, st) => {
    const openSum = rec.openWallet + rec.openEscrow + rec.openPortBond + rec.openDuty + rec.openDemurrage + rec.openPayout;
    const curSum = st.shipperWallet + st.carrierEscrow + st.portBondHold + st.customsDutyVault + st.demurragePool + st.carrierPayout;
    const massDrift = curSum - (openSum + st.creditTopup);
    const auditDrift = st.heldLiabilityAudit - (st.carrierEscrow + st.portBondHold + st.demurragePool);
    const negBucket = st.shipperWallet < 0 || st.carrierEscrow < 0 || st.portBondHold < 0 || st.customsDutyVault < 0 || st.demurragePool < 0 || st.carrierPayout < 0;
    return { ok: massDrift === 0 && auditDrift === 0 && !negBucket, massDrift, auditDrift, negBucket };
  };

  const genRec = (rng, idx) => ({
    containerId: 'CNTR_' + idx,
    openWallet: 4000 + Math.floor(rng() * 26000),
    openEscrow: 2000 + Math.floor(rng() * 14000),
    openPortBond: 1500 + Math.floor(rng() * 9000),
    openDuty: 800 + Math.floor(rng() * 5000),
    openDemurrage: 600 + Math.floor(rng() * 4500),
    openPayout: Math.floor(rng() * 3000),
    teuCount: 1 + Math.floor(rng() * 4),
    baseSlotRate: 1800 + Math.floor(rng() * 3200),
    contractLockCap: rng() < 0.35 ? 6500 : 0,
    locAdvance: rng() < 0.45 ? 1000 + Math.floor(rng() * 5000) : 0,
    bondedCorridor: rng() < 0.45,
    bondReleasePct: 15 + Math.floor(rng() * 55),
    rollToEscrow: rng() < 0.55,
    fuelBps: 200 + Math.floor(rng() * 900),
    dwellDays: Math.floor(rng() * 12),
    freeDays: 3 + Math.floor(rng() * 3),
    tariffBps: 150 + Math.floor(rng() * 700),
    cargoValueCents: 40000 + Math.floor(rng() * 180000),
    ftaCertificate: rng() < 0.35,
    hazmatClass: rng() < 0.3 ? 1 + Math.floor(rng() * 3) : 0,
    feederCompleted: rng() < 0.5,
    chassisLateHours: Math.floor(rng() * 16),
    portCongestionRelief: rng() < 0.3 ? 400 + Math.floor(rng() * 1200) : 0,
    reeferOutageMin: Math.floor(rng() * 80),
    expeditedClaim: rng() < 0.55,
    cleanBol: rng() < 0.5,
    reExportFlag: rng() < 0.35,
    minBondFloor: 800 + Math.floor(rng() * 2500),
    emptyReturnedOnTime: rng() < 0.5,
    closeVoyage: rng() < 0.4,
  });

  return {
    id: 'freight-ocean-demurrage-16stage',
    fnName: 'settleOceanManifestBatch',
    seedOffset: 101,
    defectiveUnits: ['U_2', 'U_11'],
    spec,
    buggyCode: makeCode(true),
    cleanCode: makeCode(false),
    genRec,
    checkRecInvariant,
  };
}

// ---------------------------------------------------------------------------
// Task 2: Cloud GPU Prepaid Commit, Spot Burst & SLA Credit Reconciliation (`cloud-gpu-prepaid-credits-16stage`)
// Buckets: tenantPrepaid, commitEscrow, burstHold, recognizedRev, taxLiability, slaCreditPool
// External inflow: promoMinted
// 3-bucket subset audit: deferredPoolAudit === commitEscrow + burstHold + slaCreditPool
// Defects: U_5 (spot burst overage tap from tenantPrepaid + commitEscrow into burstHold adds `fromPrepaid + fromCommit` to deferredPoolAudit instead of `fromPrepaid`, double-counting intra-subset `fromCommit`!)
//          U_14 (annual true-up rollover when `autoRenewCommit` is false refunds `unusedCommit` from `commitEscrow` and `taxRebate` from `taxLiability` to `tenantPrepaid`, deducting `commitEscrow -= unusedCommit`, `taxLiability -= taxRebate`, `deferredPoolAudit -= unusedCommit`, but crediting `tenantPrepaid += unusedCommit` without `+ taxRebate`!)
// ---------------------------------------------------------------------------
function buildTask2CloudGpu() {
  const spec = `\`reconcileCloudCreditBatch(tenants, enabledIds)\` runs an ordered 16-stage cloud GPU prepaid commit & SLA credit ledger (\`UNITS = [U_0 .. U_15]\`) over tenant billing records. When \`enabledIds\` is non-null, only listed stage IDs execute in \`U_0 .. U_15\` order; when omitted or \`null\`, all 16 stages execute. Input objects must not be mutated.

Per-tenant initial ledger state:
\`st = { tenantPrepaid: rec.openPrepaid, commitEscrow: rec.openCommit, burstHold: rec.openBurst, recognizedRev: rec.openRev, taxLiability: rec.openTax, slaCreditPool: rec.openSla, promoMinted: 0, deferredPoolAudit: rec.openCommit + rec.openBurst + rec.openSla, flags: 0 }\`

System-wide stage invariants (must hold after every single stage and after any subset of stages):
1. Double-entry conservation: \`st.tenantPrepaid + st.commitEscrow + st.burstHold + st.recognizedRev + st.taxLiability + st.slaCreditPool === rec.openPrepaid + rec.openCommit + rec.openBurst + rec.openRev + rec.openTax + rec.openSla + st.promoMinted\`.
2. Deferred-pool subset audit parity: \`st.deferredPoolAudit === st.commitEscrow + st.burstHold + st.slaCreditPool\`.
3. Non-negativity: all six ledger buckets must remain \`>= 0\`.
4. Stage fidelity: each stage \`U_k\` must implement its documented JSDoc rule without disabling or stubbing stages.`;

  const makeCode = (buggy) => `
const UNITS = [
  {
    id: 'U_0',
    // Reserved cluster lock: lock min(tenantPrepaid, reservedNodes * nodeRateCents) from tenantPrepaid into commitEscrow.
    apply(rec, st) {
      const ask = rec.reservedNodes * rec.nodeRateCents;
      if (ask <= 0 || st.tenantPrepaid <= 0) return;
      const locked = Math.min(st.tenantPrepaid, ask);
      st.tenantPrepaid -= locked;
      st.commitEscrow += locked;
      st.deferredPoolAudit += locked;
      if (locked < ask) st.flags |= 1;
    },
  },
  {
    id: 'U_1',
    // Startup promotional grant: when grantCents > 0, mint grantCents into promoMinted (crediting slaCreditPool if lockGrantToSla is true, else tenantPrepaid).
    apply(rec, st) {
      if (rec.grantCents <= 0) return;
      st.promoMinted += rec.grantCents;
      if (rec.lockGrantToSla) {
        st.slaCreditPool += rec.grantCents;
        st.deferredPoolAudit += rec.grantCents;
      } else {
        st.tenantPrepaid += rec.grantCents;
      }
      st.flags |= 2;
    },
  },
  {
    id: 'U_2',
    // Base reserved burn recognition: recognize commitUsedPct% of commitEscrow (routing 90% to recognizedRev and remainder to taxLiability, or 100% to recognizedRev if taxExemptOrg).
    apply(rec, st) {
      if (rec.commitUsedPct <= 0 || st.commitEscrow <= 0) return;
      const burn = Math.trunc((st.commitEscrow * Math.min(100, rec.commitUsedPct)) / 100);
      if (burn <= 0) return;
      st.commitEscrow -= burn;
      st.deferredPoolAudit -= burn;
      if (rec.taxExemptOrg) {
        st.recognizedRev += burn;
        return;
      }
      const rev = Math.trunc((burn * 90) / 100);
      st.recognizedRev += rev;
      st.taxLiability += burn - rev;
    },
  },
  {
    id: 'U_3',
    // SLA credit auto-offset: when applySlaFirst is true and slaCreditPool > 0, shift up to 50% of slaCreditPool into burstHold to cover upcoming spot bursts.
    apply(rec, st) {
      if (!rec.applySlaFirst || st.slaCreditPool <= 0) return;
      const move = Math.trunc(st.slaCreditPool / 2);
      if (move <= 0) return;
      st.slaCreditPool -= move;
      st.burstHold += move;
    },
  },
  {
    id: 'U_4',
    // Egress bandwidth metering: charge egressGb * 14 cents from tenantPrepaid (88% to recognizedRev, remainder to taxLiability).
    apply(rec, st) {
      if (rec.egressGb <= 0 || st.tenantPrepaid <= 0) return;
      const due = Math.min(st.tenantPrepaid, rec.egressGb * 14);
      const rev = Math.trunc((due * 88) / 100);
      st.tenantPrepaid -= due;
      st.recognizedRev += rev;
      st.taxLiability += due - rev;
    },
  },
  {
    id: 'U_5',
    // Spot GPU burst escrow: reserve burstGpuHours * spotRateCents into burstHold, tapping tenantPrepaid first and (when allowCommitFlex is true) up to 40% of commitEscrow for any shortfall.
    apply(rec, st) {
      if (rec.burstGpuHours <= 0) return;
      const ask = rec.burstGpuHours * rec.spotRateCents;
      const fromPrepaid = Math.min(st.tenantPrepaid, ask);
      const rem = ask - fromPrepaid;
      if (!rec.allowCommitFlex || rem <= 0 || st.commitEscrow <= 0) {
        st.tenantPrepaid -= fromPrepaid;
        st.burstHold += fromPrepaid;
        st.deferredPoolAudit += fromPrepaid;
        return;
      }
      const fromCommit = Math.min(Math.trunc((st.commitEscrow * 40) / 100), rem);
      st.tenantPrepaid -= fromPrepaid;
      st.commitEscrow -= fromCommit;
      st.burstHold += fromPrepaid + fromCommit;
      st.deferredPoolAudit += ${buggy ? 'fromPrepaid + fromCommit' : 'fromPrepaid'};
      if (fromCommit > 0) st.flags |= 4;
    },
  },
  {
    id: 'U_6',
    // Spot burst settlement: settle burstSettlePct% of burstHold (routing 85% to recognizedRev, 10% to taxLiability, and returning 5% preemption discount to slaCreditPool).
    apply(rec, st) {
      if (rec.burstSettlePct <= 0 || st.burstHold <= 0) return;
      const chunk = Math.trunc((st.burstHold * Math.min(100, rec.burstSettlePct)) / 100);
      if (chunk <= 0) return;
      const rev = Math.trunc((chunk * 85) / 100);
      const tax = Math.trunc((chunk * 10) / 100);
      const rebate = chunk - rev - tax;
      st.burstHold -= chunk;
      st.recognizedRev += rev;
      st.taxLiability += tax;
      st.slaCreditPool += rebate;
      st.deferredPoolAudit -= rev + tax;
    },
  },
  {
    id: 'U_7',
    // InfiniBand fabric outage SLA penalty: when outageMinutes > 20, fund min(recognizedRev, (outageMinutes - 20) * 95) from recognizedRev into slaCreditPool.
    apply(rec, st) {
      if (rec.outageMinutes <= 20 || st.recognizedRev <= 0) return;
      const comp = Math.min(st.recognizedRev, (rec.outageMinutes - 20) * 95);
      st.recognizedRev -= comp;
      st.slaCreditPool += comp;
      st.deferredPoolAudit += comp;
      st.flags |= 8;
    },
  },
  {
    id: 'U_8',
    // Checkpoint object-storage fee: deduct storageTb * 220 from slaCreditPool first (up to half of slaCreditPool), then tenantPrepaid, routing 100% to recognizedRev.
    apply(rec, st) {
      if (rec.storageTb <= 0) return;
      const ask = rec.storageTb * 220;
      const c1 = Math.min(Math.trunc(st.slaCreditPool / 2), ask);
      const c2 = Math.min(st.tenantPrepaid, ask - c1);
      if (c1 + c2 <= 0) return;
      st.slaCreditPool -= c1;
      st.tenantPrepaid -= c2;
      st.recognizedRev += c1 + c2;
      st.deferredPoolAudit -= c1;
    },
  },
  {
    id: 'U_9',
    // Idle burst release: when releaseIdleBurst is true and burstHold > 0, return 30% of burstHold to commitEscrow and 20% of stage-entry burstHold to tenantPrepaid.
    apply(rec, st) {
      if (!rec.releaseIdleBurst || st.burstHold <= 0) return;
      const b0 = st.burstHold;
      const toCommit = Math.trunc((b0 * 30) / 100);
      const toPrepaid = Math.trunc((b0 * 20) / 100);
      st.burstHold -= toCommit + toPrepaid;
      st.commitEscrow += toCommit;
      st.tenantPrepaid += toPrepaid;
      st.deferredPoolAudit -= toPrepaid;
      st.flags |= 16;
    },
  },
  {
    id: 'U_10',
    // Enterprise volume discount: when enterpriseTier is true and recognizedRev > 10000, rebate 6% of (recognizedRev - 10000) from recognizedRev into commitEscrow.
    apply(rec, st) {
      if (!rec.enterpriseTier || st.recognizedRev <= 10000) return;
      const disc = Math.trunc(((st.recognizedRev - 10000) * 6) / 100);
      if (disc <= 0) return;
      st.recognizedRev -= disc;
      st.commitEscrow += disc;
      st.deferredPoolAudit += disc;
      st.flags |= 32;
    },
  },
  {
    id: 'U_11',
    // Marketplace third-party model royalty: charge modelCalls * 3 cents from tenantPrepaid into recognizedRev (92%) and taxLiability (remainder).
    apply(rec, st) {
      if (rec.modelCalls <= 0 || st.tenantPrepaid <= 0) return;
      const due = Math.min(st.tenantPrepaid, rec.modelCalls * 3);
      const rev = Math.trunc((due * 92) / 100);
      st.tenantPrepaid -= due;
      st.recognizedRev += rev;
      st.taxLiability += due - rev;
    },
  },
  {
    id: 'U_12',
    // Expired SLA credit forfeiture: when slaExpired is true and slaCreditPool > 0, recognize 40% of slaCreditPool into recognizedRev and shift remaining 60% into commitEscrow.
    apply(rec, st) {
      if (!rec.slaExpired || st.slaCreditPool <= 0) return;
      const s0 = st.slaCreditPool;
      const recog = Math.trunc((s0 * 40) / 100);
      const roll = s0 - recog;
      st.slaCreditPool = 0;
      st.recognizedRev += recog;
      st.commitEscrow += roll;
      st.deferredPoolAudit -= recog;
      st.flags |= 64;
    },
  },
  {
    id: 'U_13',
    // Digital services surtax adjustment: when dstBps > 0 and recognizedRev > 0, reclassify min(recognizedRev, dstBps bps of recognizedRev) from recognizedRev into taxLiability.
    apply(rec, st) {
      if (rec.dstBps <= 0 || st.recognizedRev <= 0) return;
      const taxMove = Math.min(st.recognizedRev, Math.trunc((st.recognizedRev * rec.dstBps) / 10000));
      st.recognizedRev -= taxMove;
      st.taxLiability += taxMove;
    },
  },
  {
    id: 'U_14',
    // Term-end commit true-up: release 20% of commitEscrow plus 8% of taxLiability; when autoRenewCommit is true roll both into burstHold, otherwise refund both to tenantPrepaid.
    apply(rec, st) {
      const cRel = Math.trunc((st.commitEscrow * 20) / 100);
      const tRel = Math.trunc((st.taxLiability * 8) / 100);
      if (cRel + tRel <= 0) return;
      st.commitEscrow -= cRel;
      st.taxLiability -= tRel;
      if (rec.autoRenewCommit) {
        st.burstHold += cRel + tRel;
        st.deferredPoolAudit += tRel;
        st.flags |= 128;
        return;
      }
      st.tenantPrepaid += ${buggy ? 'cRel' : 'cRel + tRel'};
      st.deferredPoolAudit -= cRel;
      st.flags |= 256;
    },
  },
  {
    id: 'U_15',
    // Minimum prepaid balance auto-topup: when autoTopupTarget > tenantPrepaid, mint (autoTopupTarget - tenantPrepaid) into promoMinted and tenantPrepaid.
    apply(rec, st) {
      if (rec.autoTopupTarget <= st.tenantPrepaid) return;
      const add = rec.autoTopupTarget - st.tenantPrepaid;
      st.promoMinted += add;
      st.tenantPrepaid += add;
      st.flags |= 512;
    },
  },
];

function reconcileCloudCreditBatch(tenants, enabledIds) {
  const allow = enabledIds ? new Set(enabledIds) : null;
  const active = allow ? UNITS.filter(u => allow.has(u.id)) : UNITS;
  const outStates = [];
  let totalPrepaid = 0, totalCommit = 0, totalBurst = 0, totalRev = 0, totalTax = 0, totalSla = 0, flagDigest = 0;
  for (let i = 0; i < tenants.length; i++) {
    const rec = tenants[i];
    const st = {
      tenantPrepaid: rec.openPrepaid,
      commitEscrow: rec.openCommit,
      burstHold: rec.openBurst,
      recognizedRev: rec.openRev,
      taxLiability: rec.openTax,
      slaCreditPool: rec.openSla,
      promoMinted: 0,
      deferredPoolAudit: rec.openCommit + rec.openBurst + rec.openSla,
      flags: 0,
    };
    for (let j = 0; j < active.length; j++) active[j].apply(rec, st);
    outStates.push(st);
    totalPrepaid += st.tenantPrepaid;
    totalCommit += st.commitEscrow;
    totalBurst += st.burstHold;
    totalRev += st.recognizedRev;
    totalTax += st.taxLiability;
    totalSla += st.slaCreditPool;
    flagDigest += (i + 1) * st.flags;
  }
  return {
    summary: { count: tenants.length, totalPrepaid, totalCommit, totalBurst, totalRev, totalTax, totalSla, flagDigest },
    outStates,
  };
}
`;

  const checkRecInvariant = (rec, st) => {
    const openSum = rec.openPrepaid + rec.openCommit + rec.openBurst + rec.openRev + rec.openTax + rec.openSla;
    const curSum = st.tenantPrepaid + st.commitEscrow + st.burstHold + st.recognizedRev + st.taxLiability + st.slaCreditPool;
    const massDrift = curSum - (openSum + st.promoMinted);
    const auditDrift = st.deferredPoolAudit - (st.commitEscrow + st.burstHold + st.slaCreditPool);
    const negBucket = st.tenantPrepaid < 0 || st.commitEscrow < 0 || st.burstHold < 0 || st.recognizedRev < 0 || st.taxLiability < 0 || st.slaCreditPool < 0;
    return { ok: massDrift === 0 && auditDrift === 0 && !negBucket, massDrift, auditDrift, negBucket };
  };

  const genRec = (rng, idx) => ({
    tenantId: 'TEN_' + idx,
    openPrepaid: 3500 + Math.floor(rng() * 25000),
    openCommit: 2500 + Math.floor(rng() * 16000),
    openBurst: 1000 + Math.floor(rng() * 7000),
    openRev: 1500 + Math.floor(rng() * 12000),
    openTax: 400 + Math.floor(rng() * 3000),
    openSla: 600 + Math.floor(rng() * 4000),
    reservedNodes: 1 + Math.floor(rng() * 8),
    nodeRateCents: 1200 + Math.floor(rng() * 2400),
    grantCents: rng() < 0.4 ? 800 + Math.floor(rng() * 3500) : 0,
    lockGrantToSla: rng() < 0.45,
    commitUsedPct: 20 + Math.floor(rng() * 60),
    taxExemptOrg: rng() < 0.3,
    applySlaFirst: rng() < 0.5,
    egressGb: Math.floor(rng() * 200),
    burstGpuHours: 4 + Math.floor(rng() * 40),
    spotRateCents: 180 + Math.floor(rng() * 350),
    allowCommitFlex: rng() < 0.65,
    burstSettlePct: 25 + Math.floor(rng() * 60),
    outageMinutes: Math.floor(rng() * 75),
    storageTb: Math.floor(rng() * 20),
    releaseIdleBurst: rng() < 0.5,
    enterpriseTier: rng() < 0.45,
    modelCalls: Math.floor(rng() * 900),
    slaExpired: rng() < 0.35,
    dstBps: rng() < 0.4 ? 200 + Math.floor(rng() * 300) : 0,
    autoRenewCommit: rng() < 0.45,
    autoTopupTarget: rng() < 0.35 ? 5000 : 0,
  });

  return {
    id: 'cloud-gpu-prepaid-credits-16stage',
    fnName: 'reconcileCloudCreditBatch',
    seedOffset: 202,
    defectiveUnits: ['U_5', 'U_14'],
    spec,
    buggyCode: makeCode(true),
    cleanCode: makeCode(false),
    genRec,
    checkRecInvariant,
  };
}

// ---------------------------------------------------------------------------
// Task 3: Healthcare Clinical Claim Adjudication, HSA & Stop-Loss Reinsurance (`clinical-claim-adjudication-16stage`)
// Buckets: planPool, memberHsa, pendingAdjudication, appealEscrow, withholdReserve, providerPaid
// External inflow: stopLossInjected
// 3-bucket subset audit: heldClaimAudit === pendingAdjudication + appealEscrow + withholdReserve
// Defects: U_1 (emergency triage pre-auth pulls `fromPlan` + `fromHsa` into `pendingAdjudication`, but on `fastTrackAppeal` branch puts `40%` into `appealEscrow` and `60%` into `pendingAdjudication` and forgets `st.heldClaimAudit += totalAuth` before early return!)
//          U_9 (peer-review overturn settles `appealEscrow` + `withholdReserve` slice: when `splitWithMember` is true, credits `toProvider` to `providerPaid` and `memberRefund` to `memberHsa`, deducting `appealEscrow -= appealRel` and `withholdReserve -= withholdRel`, `heldClaimAudit -= appealRel + withholdRel`, but writes `st.providerPaid += toProvider` forgetting `st.memberHsa += memberRefund`!)
// ---------------------------------------------------------------------------
function buildTask3ClinicalClaim() {
  const spec = `\`adjudicateClaimLedgerBatch(claims, enabledIds)\` runs an ordered 16-stage healthcare claim adjudication & withhold ledger (\`UNITS = [U_0 .. U_15]\`) over claim records. When \`enabledIds\` is non-null, only listed stage IDs execute in \`U_0 .. U_15\` order; when omitted or \`null\`, all 16 stages execute. Input objects must not be mutated.

Per-claim initial ledger state:
\`st = { planPool: rec.openPlan, memberHsa: rec.openHsa, pendingAdjudication: rec.openPending, appealEscrow: rec.openAppeal, withholdReserve: rec.openWithhold, providerPaid: rec.openPaid, stopLossInjected: 0, heldClaimAudit: rec.openPending + rec.openAppeal + rec.openWithhold, flags: 0 }\`

System-wide stage invariants (must hold after every single stage and after any subset of stages):
1. Double-entry conservation: \`st.planPool + st.memberHsa + st.pendingAdjudication + st.appealEscrow + st.withholdReserve + st.providerPaid === rec.openPlan + rec.openHsa + rec.openPending + rec.openAppeal + rec.openWithhold + rec.openPaid + st.stopLossInjected\`.
2. Held-claim subset audit parity: \`st.heldClaimAudit === st.pendingAdjudication + st.appealEscrow + st.withholdReserve\`.
3. Non-negativity: all six ledger buckets must remain \`>= 0\`.
4. Stage fidelity: each stage \`U_k\` must implement its documented JSDoc rule without disabling or stubbing stages.`;

  const makeCode = (buggy) => `
const UNITS = [
  {
    id: 'U_0',
    // Deductible copay lock: move min(memberHsa, copayAskedCents) from memberHsa into pendingAdjudication.
    apply(rec, st) {
      if (rec.copayAskedCents <= 0 || st.memberHsa <= 0) return;
      const copay = Math.min(st.memberHsa, rec.copayAskedCents);
      st.memberHsa -= copay;
      st.pendingAdjudication += copay;
      st.heldClaimAudit += copay;
      if (copay < rec.copayAskedCents) st.flags |= 1;
    },
  },
  {
    id: 'U_1',
    // Allowed benefit encumbrance: encumber min(planPool, allowedBenefitCents) from planPool; if contestedCoding is true place 60% in pendingAdjudication and remainder in appealEscrow, else 100% in pendingAdjudication.
    apply(rec, st) {
      if (rec.allowedBenefitCents <= 0 || st.planPool <= 0) return;
      const enc = Math.min(st.planPool, rec.allowedBenefitCents);
      st.planPool -= enc;
      if (rec.contestedCoding) {
        const toPend = Math.trunc((enc * 60) / 100);
        st.pendingAdjudication += toPend;
        st.appealEscrow += enc - toPend;
        ${buggy ? '' : 'st.heldClaimAudit += enc;\n        '}st.flags |= 2;
        return;
      }
      st.pendingAdjudication += enc;
      st.heldClaimAudit += enc;
    },
  },
  {
    id: 'U_2',
    // Stop-loss catastrophic reinsurance attachment: when catastrophicFlag is true and stopLossGrant > 0, inject stopLossGrant into stopLossInjected and planPool.
    apply(rec, st) {
      if (!rec.catastrophicFlag || rec.stopLossGrant <= 0) return;
      st.stopLossInjected += rec.stopLossGrant;
      st.planPool += rec.stopLossGrant;
      st.flags |= 4;
    },
  },
  {
    id: 'U_3',
    // Value-based quality withhold: shift withholdPct% (max 25%) of pendingAdjudication into withholdReserve.
    apply(rec, st) {
      if (rec.withholdPct <= 0 || st.pendingAdjudication <= 0) return;
      const pct = Math.min(25, rec.withholdPct);
      const hold = Math.trunc((st.pendingAdjudication * pct) / 100);
      if (hold <= 0) return;
      st.pendingAdjudication -= hold;
      st.withholdReserve += hold;
    },
  },
  {
    id: 'U_4',
    // Clean-line initial remittance: pay cleanLinePct% of pendingAdjudication out to providerPaid.
    apply(rec, st) {
      if (rec.cleanLinePct <= 0 || st.pendingAdjudication <= 0) return;
      const pay = Math.trunc((st.pendingAdjudication * Math.min(100, rec.cleanLinePct)) / 100);
      if (pay <= 0) return;
      st.pendingAdjudication -= pay;
      st.providerPaid += pay;
      st.heldClaimAudit -= pay;
    },
  },
  {
    id: 'U_5',
    // Out-of-network balance-bill dispute: when outOfNetwork is true, move 30% of pendingAdjudication into appealEscrow.
    apply(rec, st) {
      if (!rec.outOfNetwork || st.pendingAdjudication <= 0) return;
      const disp = Math.trunc((st.pendingAdjudication * 30) / 100);
      if (disp <= 0) return;
      st.pendingAdjudication -= disp;
      st.appealEscrow += disp;
      st.flags |= 8;
    },
  },
  {
    id: 'U_6',
    // Pharmacy formulary rebate: when formularyTier === 1 and pharmacyRebateCents > 0, inject pharmacyRebateCents into stopLossInjected and credit memberHsa (40%) and planPool (remainder).
    apply(rec, st) {
      if (rec.formularyTier !== 1 || rec.pharmacyRebateCents <= 0) return;
      const hsaPart = Math.trunc((rec.pharmacyRebateCents * 40) / 100);
      st.stopLossInjected += rec.pharmacyRebateCents;
      st.memberHsa += hsaPart;
      st.planPool += rec.pharmacyRebateCents - hsaPart;
    },
  },
  {
    id: 'U_7',
    // Anesthesia bundling disallowance: when duplicateModifier is true, return 20% of pendingAdjudication back to planPool and move 10% of stage-entry pendingAdjudication to appealEscrow.
    apply(rec, st) {
      if (!rec.duplicateModifier || st.pendingAdjudication <= 0) return;
      const p0 = st.pendingAdjudication;
      const disallow = Math.trunc((p0 * 20) / 100);
      const toAppeal = Math.trunc((p0 * 10) / 100);
      st.pendingAdjudication -= disallow + toAppeal;
      st.planPool += disallow;
      st.appealEscrow += toAppeal;
      st.heldClaimAudit -= disallow;
      st.flags |= 16;
    },
  },
  {
    id: 'U_8',
    // DRG outlier supplemental reserve: when drgOutlierScore >= 50, transfer min(planPool, (drgOutlierScore - 45) * 180) from planPool into withholdReserve.
    apply(rec, st) {
      if (rec.drgOutlierScore < 50 || st.planPool <= 0) return;
      const add = Math.min(st.planPool, (rec.drgOutlierScore - 45) * 180);
      st.planPool -= add;
      st.withholdReserve += add;
      st.heldClaimAudit += add;
    },
  },
  {
    id: 'U_9',
    // Independent medical review determination: when imrUpheld is true, release 50% of appealEscrow plus 20% of withholdReserve; if copayOvercharged is true credit 15% of total released to memberHsa and remainder to providerPaid, else 100% to providerPaid.
    apply(rec, st) {
      if (!rec.imrUpheld) return;
      const aRel = Math.trunc((st.appealEscrow * 50) / 100);
      const wRel = Math.trunc((st.withholdReserve * 20) / 100);
      const tot = aRel + wRel;
      if (tot <= 0) return;
      st.appealEscrow -= aRel;
      st.withholdReserve -= wRel;
      st.heldClaimAudit -= tot;
      if (rec.copayOvercharged) {
        const memberBack = Math.trunc((tot * 15) / 100);
        const provPay = tot - memberBack;
        st.providerPaid += provPay;
        ${buggy ? '' : 'st.memberHsa += memberBack;\n        '}st.flags |= 32;
        return;
      }
      st.providerPaid += tot;
      st.flags |= 32;
    },
  },
  {
    id: 'U_10',
    // Denied appeal reversion: when imrUpheld is false and appealDeniedFinal is true, return 70% of appealEscrow to planPool and shift remaining 30% into withholdReserve.
    apply(rec, st) {
      if (rec.imrUpheld || !rec.appealDeniedFinal || st.appealEscrow <= 0) return;
      const a0 = st.appealEscrow;
      const toPlan = Math.trunc((a0 * 70) / 100);
      const toWithhold = a0 - toPlan;
      st.appealEscrow = 0;
      st.planPool += toPlan;
      st.withholdReserve += toWithhold;
      st.heldClaimAudit -= toPlan;
      st.flags |= 64;
    },
  },
  {
    id: 'U_11',
    // Readmission penalty clawback: when readmitted30d is true and withholdReserve > 0, forfeit 35% of withholdReserve back to planPool.
    apply(rec, st) {
      if (!rec.readmitted30d || st.withholdReserve <= 0) return;
      const claw = Math.trunc((st.withholdReserve * 35) / 100);
      if (claw <= 0) return;
      st.withholdReserve -= claw;
      st.planPool += claw;
      st.heldClaimAudit -= claw;
      st.flags |= 128;
    },
  },
  {
    id: 'U_12',
    // Quality star bonus release: when qualityStar >= 4 and withholdReserve > 0, pay 60% of withholdReserve to providerPaid.
    apply(rec, st) {
      if (rec.qualityStar < 4 || st.withholdReserve <= 0) return;
      const pay = Math.trunc((st.withholdReserve * 60) / 100);
      if (pay <= 0) return;
      st.withholdReserve -= pay;
      st.providerPaid += pay;
      st.heldClaimAudit -= pay;
    },
  },
  {
    id: 'U_13',
    // Coordination-of-benefits secondary recovery: when cobRecoveryCents > 0 and providerPaid > cobRecoveryCents, inject cobRecoveryCents into stopLossInjected and planPool.
    apply(rec, st) {
      if (rec.cobRecoveryCents <= 0 || st.providerPaid <= rec.cobRecoveryCents) return;
      st.stopLossInjected += rec.cobRecoveryCents;
      st.planPool += rec.cobRecoveryCents;
    },
  },
  {
    id: 'U_14',
    // Prompt-pay late interest: when adjudicationDays > 30 and planPool > 0, pay min(planPool, (adjudicationDays - 30) * 45) from planPool directly to providerPaid.
    apply(rec, st) {
      if (rec.adjudicationDays <= 30 || st.planPool <= 0) return;
      const interest = Math.min(st.planPool, (rec.adjudicationDays - 30) * 45);
      st.planPool -= interest;
      st.providerPaid += interest;
      st.flags |= 256;
    },
  },
  {
    id: 'U_15',
    // Final EOB closeout: when finalizeEob is true and pendingAdjudication > 0, pay 90% of pendingAdjudication to providerPaid and refund remaining 10% coinsurance savings to memberHsa.
    apply(rec, st) {
      if (!rec.finalizeEob || st.pendingAdjudication <= 0) return;
      const p0 = st.pendingAdjudication;
      const pay = Math.trunc((p0 * 90) / 100);
      const save = p0 - pay;
      st.pendingAdjudication = 0;
      st.providerPaid += pay;
      st.memberHsa += save;
      st.heldClaimAudit -= p0;
      st.flags |= 512;
    },
  },
];

function adjudicateClaimLedgerBatch(claims, enabledIds) {
  const allow = enabledIds ? new Set(enabledIds) : null;
  const active = allow ? UNITS.filter(u => allow.has(u.id)) : UNITS;
  const outStates = [];
  let totalPlan = 0, totalHsa = 0, totalPending = 0, totalAppeal = 0, totalWithhold = 0, totalPaid = 0, flagDigest = 0;
  for (let i = 0; i < claims.length; i++) {
    const rec = claims[i];
    const st = {
      planPool: rec.openPlan,
      memberHsa: rec.openHsa,
      pendingAdjudication: rec.openPending,
      appealEscrow: rec.openAppeal,
      withholdReserve: rec.openWithhold,
      providerPaid: rec.openPaid,
      stopLossInjected: 0,
      heldClaimAudit: rec.openPending + rec.openAppeal + rec.openWithhold,
      flags: 0,
    };
    for (let j = 0; j < active.length; j++) active[j].apply(rec, st);
    outStates.push(st);
    totalPlan += st.planPool;
    totalHsa += st.memberHsa;
    totalPending += st.pendingAdjudication;
    totalAppeal += st.appealEscrow;
    totalWithhold += st.withholdReserve;
    totalPaid += st.providerPaid;
    flagDigest += (i + 1) * st.flags;
  }
  return {
    summary: { count: claims.length, totalPlan, totalHsa, totalPending, totalAppeal, totalWithhold, totalPaid, flagDigest },
    outStates,
  };
}
`;

  const checkRecInvariant = (rec, st) => {
    const openSum = rec.openPlan + rec.openHsa + rec.openPending + rec.openAppeal + rec.openWithhold + rec.openPaid;
    const curSum = st.planPool + st.memberHsa + st.pendingAdjudication + st.appealEscrow + st.withholdReserve + st.providerPaid;
    const massDrift = curSum - (openSum + st.stopLossInjected);
    const auditDrift = st.heldClaimAudit - (st.pendingAdjudication + st.appealEscrow + st.withholdReserve);
    const negBucket = st.planPool < 0 || st.memberHsa < 0 || st.pendingAdjudication < 0 || st.appealEscrow < 0 || st.withholdReserve < 0 || st.providerPaid < 0;
    return { ok: massDrift === 0 && auditDrift === 0 && !negBucket, massDrift, auditDrift, negBucket };
  };

  const genRec = (rng, idx) => ({
    claimId: 'CLM_' + idx,
    openPlan: 5000 + Math.floor(rng() * 30000),
    openHsa: 1200 + Math.floor(rng() * 6000),
    openPending: 1800 + Math.floor(rng() * 12000),
    openAppeal: 900 + Math.floor(rng() * 6500),
    openWithhold: 700 + Math.floor(rng() * 4500),
    openPaid: Math.floor(rng() * 5000),
    copayAskedCents: 400 + Math.floor(rng() * 2500),
    allowedBenefitCents: 2000 + Math.floor(rng() * 18000),
    contestedCoding: rng() < 0.5,
    catastrophicFlag: rng() < 0.3,
    stopLossGrant: 3000 + Math.floor(rng() * 9000),
    withholdPct: 5 + Math.floor(rng() * 20),
    cleanLinePct: 25 + Math.floor(rng() * 55),
    outOfNetwork: rng() < 0.4,
    formularyTier: 1 + Math.floor(rng() * 3),
    pharmacyRebateCents: 400 + Math.floor(rng() * 1600),
    duplicateModifier: rng() < 0.35,
    drgOutlierScore: 30 + Math.floor(rng() * 50),
    imrUpheld: rng() < 0.55,
    copayOvercharged: rng() < 0.55,
    appealDeniedFinal: rng() < 0.45,
    readmitted30d: rng() < 0.3,
    qualityStar: 2 + Math.floor(rng() * 4),
    cobRecoveryCents: rng() < 0.35 ? 800 + Math.floor(rng() * 2200) : 0,
    adjudicationDays: 15 + Math.floor(rng() * 40),
    finalizeEob: rng() < 0.45,
  });

  return {
    id: 'clinical-claim-adjudication-16stage',
    fnName: 'adjudicateClaimLedgerBatch',
    seedOffset: 303,
    defectiveUnits: ['U_1', 'U_9'],
    spec,
    buggyCode: makeCode(true),
    cleanCode: makeCode(false),
    genRec,
    checkRecInvariant,
  };
}

// ---------------------------------------------------------------------------
// Task 4: Programmatic AdTech RTB Escrow, IVT Clawback & Agency Rebate Waterfall (`adtech-escrow-pacing-16stage`)
// Buckets: advertiserBudget, pacingFlightHold, ivtDisputeHold, dspPlatformFee, agencyRebatePool, publisherPayable
// External inflow: makegoodInjected
// 3-bucket subset audit: inFlightEscrowAudit === pacingFlightHold + ivtDisputeHold + agencyRebatePool
// Defects: U_7 (invalid-traffic fraud quarantine shifts `fromFlight` out of `pacingFlightHold` and `fromPub` out of `publisherPayable` into `ivtDisputeHold`, incrementing `inFlightEscrowAudit` by `fromFlight + fromPub` instead of `fromPub`!)
//          U_12 (quarterly agency volume rebate distribution releases `rebate` from `agencyRebatePool` + `feeShare` from `dspPlatformFee` to `advertiserBudget` when `creditBackToBudget` is true, forgetting `+ feeShare` on `st.advertiserBudget`!)
// ---------------------------------------------------------------------------
function buildTask4AdtechEscrow() {
  const spec = `\`settleCampaignEscrowBatch(campaigns, enabledIds)\` runs an ordered 16-stage programmatic RTB campaign escrow & IVT fraud settlement waterfall (\`UNITS = [U_0 .. U_15]\`) over campaign records. When \`enabledIds\` is non-null, only listed stage IDs execute in \`U_0 .. U_15\` order; when omitted or \`null\`, all 16 stages execute. Input objects must not be mutated.

Per-campaign initial ledger state:
\`st = { advertiserBudget: rec.openBudget, pacingFlightHold: rec.openFlight, ivtDisputeHold: rec.openIvt, dspPlatformFee: rec.openDspFee, agencyRebatePool: rec.openRebate, publisherPayable: rec.openPublisher, makegoodInjected: 0, inFlightEscrowAudit: rec.openFlight + rec.openIvt + rec.openRebate, flags: 0 }\`

System-wide stage invariants (must hold after every single stage and after any subset of stages):
1. Double-entry conservation: \`st.advertiserBudget + st.pacingFlightHold + st.ivtDisputeHold + st.dspPlatformFee + st.agencyRebatePool + st.publisherPayable === rec.openBudget + rec.openFlight + rec.openIvt + rec.openDspFee + rec.openRebate + rec.openPublisher + st.makegoodInjected\`.
2. In-flight escrow subset audit parity: \`st.inFlightEscrowAudit === st.pacingFlightHold + st.ivtDisputeHold + st.agencyRebatePool\`.
3. Non-negativity: all six ledger buckets must remain \`>= 0\`.
4. Stage fidelity: each stage \`U_k\` must implement its documented JSDoc rule without disabling or stubbing stages.`;

  const makeCode = (buggy) => `
const UNITS = [
  {
    id: 'U_0',
    // Daily pacing reservation: lock min(advertiserBudget, targetImpressionsK * cpmCents) from advertiserBudget into pacingFlightHold.
    apply(rec, st) {
      const ask = rec.targetImpressionsK * rec.cpmCents;
      if (ask <= 0 || st.advertiserBudget <= 0) return;
      const lock = Math.min(st.advertiserBudget, ask);
      st.advertiserBudget -= lock;
      st.pacingFlightHold += lock;
      st.inFlightEscrowAudit += lock;
      if (lock < ask) st.flags |= 1;
    },
  },
  {
    id: 'U_1',
    // SSP viewability makegood grant: when viewabilityMakegoodCents > 0, inject into makegoodInjected (crediting pacingFlightHold if activeFlightBoost is true, else advertiserBudget).
    apply(rec, st) {
      if (rec.viewabilityMakegoodCents <= 0) return;
      st.makegoodInjected += rec.viewabilityMakegoodCents;
      if (rec.activeFlightBoost) {
        st.pacingFlightHold += rec.viewabilityMakegoodCents;
        st.inFlightEscrowAudit += rec.viewabilityMakegoodCents;
      } else {
        st.advertiserBudget += rec.viewabilityMakegoodCents;
      }
      st.flags |= 2;
    },
  },
  {
    id: 'U_2',
    // Auction clearing win split: clear winRatePct% of pacingFlightHold (routing 78% to publisherPayable, 14% to dspPlatformFee, and 8% to agencyRebatePool).
    apply(rec, st) {
      if (rec.winRatePct <= 0 || st.pacingFlightHold <= 0) return;
      const spend = Math.trunc((st.pacingFlightHold * Math.min(100, rec.winRatePct)) / 100);
      if (spend <= 0) return;
      const pub = Math.trunc((spend * 78) / 100);
      const dsp = Math.trunc((spend * 14) / 100);
      const reb = spend - pub - dsp;
      st.pacingFlightHold -= spend;
      st.publisherPayable += pub;
      st.dspPlatformFee += dsp;
      st.agencyRebatePool += reb;
      st.inFlightEscrowAudit -= pub + dsp;
    },
  },
  {
    id: 'U_3',
    // Third-party audience data segment fee: deduct dataSegmentBps of pacingFlightHold from advertiserBudget (or pacingFlightHold for any budget shortfall) into dspPlatformFee.
    apply(rec, st) {
      if (rec.dataSegmentBps <= 0 || st.pacingFlightHold <= 0) return;
      const ask = Math.trunc((st.pacingFlightHold * rec.dataSegmentBps) / 10000);
      if (ask <= 0) return;
      const c1 = Math.min(st.advertiserBudget, ask);
      const c2 = Math.min(st.pacingFlightHold, ask - c1);
      st.advertiserBudget -= c1;
      st.pacingFlightHold -= c2;
      st.dspPlatformFee += c1 + c2;
      st.inFlightEscrowAudit -= c2;
    },
  },
  {
    id: 'U_4',
    // Brand-safety pre-bid holdback: when highRiskVertical is true, move 18% of pacingFlightHold into ivtDisputeHold pending verification.
    apply(rec, st) {
      if (!rec.highRiskVertical || st.pacingFlightHold <= 0) return;
      const hold = Math.trunc((st.pacingFlightHold * 18) / 100);
      if (hold <= 0) return;
      st.pacingFlightHold -= hold;
      st.ivtDisputeHold += hold;
      st.flags |= 4;
    },
  },
  {
    id: 'U_5',
    // Private-marketplace deal floor top-up: when pmpDeal is true and advertiserBudget > 0, move min(advertiserBudget, pmpFloorTopup) from advertiserBudget into publisherPayable (90%) and dspPlatformFee (remainder).
    apply(rec, st) {
      if (!rec.pmpDeal || rec.pmpFloorTopup <= 0 || st.advertiserBudget <= 0) return;
      const due = Math.min(st.advertiserBudget, rec.pmpFloorTopup);
      const pub = Math.trunc((due * 90) / 100);
      st.advertiserBudget -= due;
      st.publisherPayable += pub;
      st.dspPlatformFee += due - pub;
    },
  },
  {
    id: 'U_6',
    // Frequency-cap under-delivery unfreeze: when underPacingPct > 0 and pacingFlightHold > 0, return min(50, underPacingPct)% of pacingFlightHold to advertiserBudget.
    apply(rec, st) {
      if (rec.underPacingPct <= 0 || st.pacingFlightHold <= 0) return;
      const pct = Math.min(50, rec.underPacingPct);
      const ret = Math.trunc((st.pacingFlightHold * pct) / 100);
      if (ret <= 0) return;
      st.pacingFlightHold -= ret;
      st.advertiserBudget += ret;
      st.inFlightEscrowAudit -= ret;
    },
  },
  {
    id: 'U_7',
    // Post-bid IVT bot-traffic clawback: when ivtBotRatePct > 0, quarantine ivtBotRatePct% (max 40%) of publisherPayable plus (when quarantineInFlight is true) 15% of pacingFlightHold into ivtDisputeHold.
    apply(rec, st) {
      if (rec.ivtBotRatePct <= 0) return;
      const pct = Math.min(40, rec.ivtBotRatePct);
      const fromPub = Math.trunc((st.publisherPayable * pct) / 100);
      if (!rec.quarantineInFlight || st.pacingFlightHold <= 0) {
        if (fromPub <= 0) return;
        st.publisherPayable -= fromPub;
        st.ivtDisputeHold += fromPub;
        st.inFlightEscrowAudit += fromPub;
        st.flags |= 8;
        return;
      }
      const fromFlight = Math.trunc((st.pacingFlightHold * 15) / 100);
      if (fromPub + fromFlight <= 0) return;
      st.publisherPayable -= fromPub;
      st.pacingFlightHold -= fromFlight;
      st.ivtDisputeHold += fromPub + fromFlight;
      st.inFlightEscrowAudit += ${buggy ? 'fromPub + fromFlight' : 'fromPub'};
      st.flags |= 8;
    },
  },
  {
    id: 'U_8',
    // MRC audit adjudication: resolve 60% of ivtDisputeHold (returning two-thirds of resolved amount to advertiserBudget as confirmed bot refund, and releasing remainder to publisherPayable).
    apply(rec, st) {
      if (st.ivtDisputeHold <= 0) return;
      const res = Math.trunc((st.ivtDisputeHold * 60) / 100);
      if (res <= 0) return;
      const refund = Math.trunc((res * 2) / 3);
      const validPub = res - refund;
      st.ivtDisputeHold -= res;
      st.advertiserBudget += refund;
      st.publisherPayable += validPub;
      st.inFlightEscrowAudit -= res;
      st.flags |= 16;
    },
  },
  {
    id: 'U_9',
    // Agency holding-company tier accrual: when agencyHoldingCo is true and dspPlatformFee > 0, shift 20% of dspPlatformFee into agencyRebatePool.
    apply(rec, st) {
      if (!rec.agencyHoldingCo || st.dspPlatformFee <= 0) return;
      const bonus = Math.trunc((st.dspPlatformFee * 20) / 100);
      if (bonus <= 0) return;
      st.dspPlatformFee -= bonus;
      st.agencyRebatePool += bonus;
      st.inFlightEscrowAudit += bonus;
    },
  },
  {
    id: 'U_10',
    // Creative transcoding & ad-serving fee: charge creativeAssets * 65 cents from advertiserBudget into dspPlatformFee.
    apply(rec, st) {
      if (rec.creativeAssets <= 0 || st.advertiserBudget <= 0) return;
      const fee = Math.min(st.advertiserBudget, rec.creativeAssets * 65);
      st.advertiserBudget -= fee;
      st.dspPlatformFee += fee;
    },
  },
  {
    id: 'U_11',
    // Publisher early-pay factoring fee: when publisherQuickPay is true and publisherPayable > 0, deduct 3% factoring fee from publisherPayable into dspPlatformFee.
    apply(rec, st) {
      if (!rec.publisherQuickPay || st.publisherPayable <= 0) return;
      const disc = Math.trunc((st.publisherPayable * 3) / 100);
      if (disc <= 0) return;
      st.publisherPayable -= disc;
      st.dspPlatformFee += disc;
      st.flags |= 32;
    },
  },
  {
    id: 'U_12',
    // Quarterly agency volume settlement: release 50% of agencyRebatePool plus 10% of dspPlatformFee; when reinvestInFlight is true move both into pacingFlightHold, otherwise credit both back to advertiserBudget.
    apply(rec, st) {
      const rebRel = Math.trunc((st.agencyRebatePool * 50) / 100);
      const dspShare = Math.trunc((st.dspPlatformFee * 10) / 100);
      if (rebRel + dspShare <= 0) return;
      st.agencyRebatePool -= rebRel;
      st.dspPlatformFee -= dspShare;
      if (rec.reinvestInFlight) {
        st.pacingFlightHold += rebRel + dspShare;
        st.inFlightEscrowAudit += dspShare;
        st.flags |= 64;
        return;
      }
      st.advertiserBudget += ${buggy ? 'rebRel' : 'rebRel + dspShare'};
      st.inFlightEscrowAudit -= rebRel;
      st.flags |= 128;
    },
  },
  {
    id: 'U_13',
    // Unresolved IVT rollover reserve: when freezeResidualIvt is true and ivtDisputeHold > 0, move 25% of ivtDisputeHold into agencyRebatePool as compliance credit.
    apply(rec, st) {
      if (!rec.freezeResidualIvt || st.ivtDisputeHold <= 0) return;
      const move = Math.trunc((st.ivtDisputeHold * 25) / 100);
      if (move <= 0) return;
      st.ivtDisputeHold -= move;
      st.agencyRebatePool += move;
    },
  },
  {
    id: 'U_14',
    // Supply-path optimization rebate: when spoDirectPath is true and dspPlatformFee > 1000, refund 12% of (dspPlatformFee - 1000) to publisherPayable.
    apply(rec, st) {
      if (!rec.spoDirectPath || st.dspPlatformFee <= 1000) return;
      const spo = Math.trunc(((st.dspPlatformFee - 1000) * 12) / 100);
      if (spo <= 0) return;
      st.dspPlatformFee -= spo;
      st.publisherPayable += spo;
      st.flags |= 256;
    },
  },
  {
    id: 'U_15',
    // Flight end sweep: when endFlight is true and pacingFlightHold > 0, return unused pacingFlightHold to advertiserBudget.
    apply(rec, st) {
      if (!rec.endFlight || st.pacingFlightHold <= 0) return;
      const rem = st.pacingFlightHold;
      st.pacingFlightHold = 0;
      st.advertiserBudget += rem;
      st.inFlightEscrowAudit -= rem;
      st.flags |= 512;
    },
  },
];

function settleCampaignEscrowBatch(campaigns, enabledIds) {
  const allow = enabledIds ? new Set(enabledIds) : null;
  const active = allow ? UNITS.filter(u => allow.has(u.id)) : UNITS;
  const outStates = [];
  let totalBudget = 0, totalFlight = 0, totalIvt = 0, totalDsp = 0, totalRebate = 0, totalPub = 0, flagDigest = 0;
  for (let i = 0; i < campaigns.length; i++) {
    const rec = campaigns[i];
    const st = {
      advertiserBudget: rec.openBudget,
      pacingFlightHold: rec.openFlight,
      ivtDisputeHold: rec.openIvt,
      dspPlatformFee: rec.openDspFee,
      agencyRebatePool: rec.openRebate,
      publisherPayable: rec.openPublisher,
      makegoodInjected: 0,
      inFlightEscrowAudit: rec.openFlight + rec.openIvt + rec.openRebate,
      flags: 0,
    };
    for (let j = 0; j < active.length; j++) active[j].apply(rec, st);
    outStates.push(st);
    totalBudget += st.advertiserBudget;
    totalFlight += st.pacingFlightHold;
    totalIvt += st.ivtDisputeHold;
    totalDsp += st.dspPlatformFee;
    totalRebate += st.agencyRebatePool;
    totalPub += st.publisherPayable;
    flagDigest += (i + 1) * st.flags;
  }
  return {
    summary: { count: campaigns.length, totalBudget, totalFlight, totalIvt, totalDsp, totalRebate, totalPub, flagDigest },
    outStates,
  };
}
`;

  const checkRecInvariant = (rec, st) => {
    const openSum = rec.openBudget + rec.openFlight + rec.openIvt + rec.openDspFee + rec.openRebate + rec.openPublisher;
    const curSum = st.advertiserBudget + st.pacingFlightHold + st.ivtDisputeHold + st.dspPlatformFee + st.agencyRebatePool + st.publisherPayable;
    const massDrift = curSum - (openSum + st.makegoodInjected);
    const auditDrift = st.inFlightEscrowAudit - (st.pacingFlightHold + st.ivtDisputeHold + st.agencyRebatePool);
    const negBucket = st.advertiserBudget < 0 || st.pacingFlightHold < 0 || st.ivtDisputeHold < 0 || st.dspPlatformFee < 0 || st.agencyRebatePool < 0 || st.publisherPayable < 0;
    return { ok: massDrift === 0 && auditDrift === 0 && !negBucket, massDrift, auditDrift, negBucket };
  };

  const genRec = (rng, idx) => ({
    campaignId: 'CMP_' + idx,
    openBudget: 4000 + Math.floor(rng() * 28000),
    openFlight: 2000 + Math.floor(rng() * 14000),
    openIvt: 800 + Math.floor(rng() * 5000),
    openDspFee: 700 + Math.floor(rng() * 4500),
    openRebate: 600 + Math.floor(rng() * 3800),
    openPublisher: 1500 + Math.floor(rng() * 10000),
    targetImpressionsK: 10 + Math.floor(rng() * 50),
    cpmCents: 180 + Math.floor(rng() * 420),
    viewabilityMakegoodCents: rng() < 0.4 ? 500 + Math.floor(rng() * 2500) : 0,
    activeFlightBoost: rng() < 0.5,
    winRatePct: 20 + Math.floor(rng() * 65),
    dataSegmentBps: 150 + Math.floor(rng() * 600),
    highRiskVertical: rng() < 0.4,
    pmpDeal: rng() < 0.45,
    pmpFloorTopup: 800 + Math.floor(rng() * 3200),
    underPacingPct: rng() < 0.4 ? 10 + Math.floor(rng() * 35) : 0,
    ivtBotRatePct: 5 + Math.floor(rng() * 30),
    quarantineInFlight: rng() < 0.6,
    agencyHoldingCo: rng() < 0.5,
    creativeAssets: Math.floor(rng() * 12),
    publisherQuickPay: rng() < 0.45,
    reinvestInFlight: rng() < 0.45,
    freezeResidualIvt: rng() < 0.4,
    spoDirectPath: rng() < 0.45,
    endFlight: rng() < 0.4,
  });

  return {
    id: 'adtech-escrow-pacing-16stage',
    fnName: 'settleCampaignEscrowBatch',
    seedOffset: 404,
    defectiveUnits: ['U_7', 'U_12'],
    spec,
    buggyCode: makeCode(true),
    cleanCode: makeCode(false),
    genRec,
    checkRecInvariant,
  };
}

// ---------------------------------------------------------------------------
// Task 5: Mortgage Loan Servicing, Tax/Hazard Impound & Investor Remittance (`mortgage-servicing-impound-16stage`)
// Buckets: borrowerSuspense, taxHazardImpound, lossMitigationHold, servicerAdvanceRecovery, servicerFeeVault, investorRemittance
// External inflow: borrowerPaymentIn
// 3-bucket subset audit: custodialTrustAudit === borrowerSuspense + taxHazardImpound + lossMitigationHold
// Defects: U_3 (monthly payment waterfall splits `borrowerSuspense` into `investorRemittance` + `taxHazardImpound` + `servicerFeeVault`: moving from `borrowerSuspense` to `taxHazardImpound` is INTRA-custodial, yet buggy code decrements `custodialTrustAudit` by `toInvestor + toImpound + toFee` instead of `toInvestor + toFee`!)
//          U_15 (RESPA annual escrow cushion refund returns `excessImpound` from `taxHazardImpound` and `feeWaiver` from `servicerFeeVault`; when `applyToPrincipalCurtailment` is true routes both to `investorRemittance`, updating `custodialTrustAudit -= excessImpound`, `servicerFeeVault -= feeWaiver`, `taxHazardImpound -= excessImpound`, but writes `st.investorRemittance += excessImpound` forgetting `+ feeWaiver`!)
// ---------------------------------------------------------------------------
function buildTask5MortgageServicing() {
  const spec = `\`processServicingEscrowBatch(loans, enabledIds)\` runs an ordered 16-stage mortgage servicing, custodial impound & investor remittance waterfall (\`UNITS = [U_0 .. U_15]\`) over loan servicing records. When \`enabledIds\` is non-null, only listed stage IDs execute in \`U_0 .. U_15\` order; when omitted or \`null\`, all 16 stages execute. Input objects must not be mutated.

Per-loan initial ledger state:
\`st = { borrowerSuspense: rec.openSuspense, taxHazardImpound: rec.openImpound, lossMitigationHold: rec.openLossMit, servicerAdvanceRecovery: rec.openAdvanceRec, servicerFeeVault: rec.openFee, investorRemittance: rec.openInvestor, borrowerPaymentIn: 0, custodialTrustAudit: rec.openSuspense + rec.openImpound + rec.openLossMit, flags: 0 }\`

System-wide stage invariants (must hold after every single stage and after any subset of stages):
1. Double-entry conservation: \`st.borrowerSuspense + st.taxHazardImpound + st.lossMitigationHold + st.servicerAdvanceRecovery + st.servicerFeeVault + st.investorRemittance === rec.openSuspense + rec.openImpound + rec.openLossMit + rec.openAdvanceRec + rec.openFee + rec.openInvestor + st.borrowerPaymentIn\`.
2. Custodial-trust subset audit parity: \`st.custodialTrustAudit === st.borrowerSuspense + st.taxHazardImpound + st.lossMitigationHold\`.
3. Non-negativity: all six ledger buckets must remain \`>= 0\`.
4. Stage fidelity: each stage \`U_k\` must implement its documented JSDoc rule without disabling or stubbing stages.`;

  const makeCode = (buggy) => `
const UNITS = [
  {
    id: 'U_0',
    // Borrower ACH intake: when achReceivedCents > 0, record achReceivedCents in borrowerPaymentIn (placing in lossMitigationHold if trialModActive is true, else borrowerSuspense).
    apply(rec, st) {
      if (rec.achReceivedCents <= 0) return;
      st.borrowerPaymentIn += rec.achReceivedCents;
      if (rec.trialModActive) {
        st.lossMitigationHold += rec.achReceivedCents;
      } else {
        st.borrowerSuspense += rec.achReceivedCents;
      }
      st.custodialTrustAudit += rec.achReceivedCents;
      st.flags |= 1;
    },
  },
  {
    id: 'U_1',
    // Trial modification graduation: when modGraduated is true and lossMitigationHold > 0, move 75% of lossMitigationHold into borrowerSuspense for full payment posting.
    apply(rec, st) {
      if (!rec.modGraduated || st.lossMitigationHold <= 0) return;
      const move = Math.trunc((st.lossMitigationHold * 75) / 100);
      if (move <= 0) return;
      st.lossMitigationHold -= move;
      st.borrowerSuspense += move;
      st.flags |= 2;
    },
  },
  {
    id: 'U_2',
    // Prior corporate-advance recoupment: recoup min(borrowerSuspense / 2, priorAdvanceBalance) from borrowerSuspense into servicerAdvanceRecovery.
    apply(rec, st) {
      if (rec.priorAdvanceBalance <= 0 || st.borrowerSuspense <= 0) return;
      const recoup = Math.min(Math.trunc(st.borrowerSuspense / 2), rec.priorAdvanceBalance);
      if (recoup <= 0) return;
      st.borrowerSuspense -= recoup;
      st.servicerAdvanceRecovery += recoup;
      st.custodialTrustAudit -= recoup;
    },
  },
  {
    id: 'U_3',
    // Scheduled P&I + TI posting: when borrowerSuspense >= scheduledInstallment and scheduledInstallment > 0, post scheduledInstallment out of borrowerSuspense (72% to investorRemittance, 23% to taxHazardImpound, and remainder to servicerFeeVault).
    apply(rec, st) {
      if (rec.scheduledInstallment <= 0 || st.borrowerSuspense < rec.scheduledInstallment) return;
      const inst = rec.scheduledInstallment;
      const toInvestor = Math.trunc((inst * 72) / 100);
      const toImpound = Math.trunc((inst * 23) / 100);
      const toFee = inst - toInvestor - toImpound;
      st.borrowerSuspense -= inst;
      st.investorRemittance += toInvestor;
      st.taxHazardImpound += toImpound;
      st.servicerFeeVault += toFee;
      st.custodialTrustAudit -= ${buggy ? 'inst' : 'toInvestor + toFee'};
      st.flags |= 4;
    },
  },
  {
    id: 'U_4',
    // Late-charge assessment: when daysPastDue > 15 and borrowerSuspense > 0, collect min(borrowerSuspense, lateFeeCents) from borrowerSuspense into servicerFeeVault.
    apply(rec, st) {
      if (rec.daysPastDue <= 15 || rec.lateFeeCents <= 0 || st.borrowerSuspense <= 0) return;
      const fee = Math.min(st.borrowerSuspense, rec.lateFeeCents);
      st.borrowerSuspense -= fee;
      st.servicerFeeVault += fee;
      st.custodialTrustAudit -= fee;
    },
  },
  {
    id: 'U_5',
    // County property-tax disbursement: when taxBillDue is true and taxHazardImpound > 0, disburse min(taxHazardImpound, countyTaxCents) into servicerAdvanceRecovery (reimbursing municipal clearing line).
    apply(rec, st) {
      if (!rec.taxBillDue || rec.countyTaxCents <= 0 || st.taxHazardImpound <= 0) return;
      const paid = Math.min(st.taxHazardImpound, rec.countyTaxCents);
      st.taxHazardImpound -= paid;
      st.servicerAdvanceRecovery += paid;
      st.custodialTrustAudit -= paid;
      st.flags |= 8;
    },
  },
  {
    id: 'U_6',
    // Force-placed hazard insurance hold: when lapseDetected is true, reserve 20% of borrowerSuspense into taxHazardImpound.
    apply(rec, st) {
      if (!rec.lapseDetected || st.borrowerSuspense <= 0) return;
      const shift = Math.trunc((st.borrowerSuspense * 20) / 100);
      if (shift <= 0) return;
      st.borrowerSuspense -= shift;
      st.taxHazardImpound += shift;
      st.flags |= 16;
    },
  },
  {
    id: 'U_7',
    // Hazard claim insurance proceeds: when claimProceedsCents > 0, record in borrowerPaymentIn and place into lossMitigationHold for repair draw inspection.
    apply(rec, st) {
      if (rec.claimProceedsCents <= 0) return;
      st.borrowerPaymentIn += rec.claimProceedsCents;
      st.lossMitigationHold += rec.claimProceedsCents;
      st.custodialTrustAudit += rec.claimProceedsCents;
    },
  },
  {
    id: 'U_8',
    // Contractor repair draw release: when contractorInspected is true and lossMitigationHold > 0, disburse 40% of lossMitigationHold to servicerAdvanceRecovery and move 10% of stage-entry lossMitigationHold to taxHazardImpound.
    apply(rec, st) {
      if (!rec.contractorInspected || st.lossMitigationHold <= 0) return;
      const l0 = st.lossMitigationHold;
      const draw = Math.trunc((l0 * 40) / 100);
      const cushion = Math.trunc((l0 * 10) / 100);
      st.lossMitigationHold -= draw + cushion;
      st.servicerAdvanceRecovery += draw;
      st.taxHazardImpound += cushion;
      st.custodialTrustAudit -= draw;
      st.flags |= 32;
    },
  },
  {
    id: 'U_9',
    // Guaranty fee deduction: shift gfeeBps of investorRemittance from investorRemittance into servicerFeeVault.
    apply(rec, st) {
      if (rec.gfeeBps <= 0 || st.investorRemittance <= 0) return;
      const gfee = Math.trunc((st.investorRemittance * rec.gfeeBps) / 10000);
      if (gfee <= 0) return;
      st.investorRemittance -= gfee;
      st.servicerFeeVault += gfee;
    },
  },
  {
    id: 'U_10',
    // Delinquency P&I servicer advance: when delinquencyAdvanceRequired is true and servicerFeeVault > 500, advance 30% of (servicerFeeVault - 500) from servicerFeeVault into investorRemittance.
    apply(rec, st) {
      if (!rec.delinquencyAdvanceRequired || st.servicerFeeVault <= 500) return;
      const adv = Math.trunc(((st.servicerFeeVault - 500) * 30) / 100);
      if (adv <= 0) return;
      st.servicerFeeVault -= adv;
      st.investorRemittance += adv;
      st.flags |= 64;
    },
  },
  {
    id: 'U_11',
    // Curtailment principal sweep: when autoCurtailSuspense is true and borrowerSuspense > 2000, apply 50% of (borrowerSuspense - 2000) to investorRemittance.
    apply(rec, st) {
      if (!rec.autoCurtailSuspense || st.borrowerSuspense <= 2000) return;
      const cur = Math.trunc((st.borrowerSuspense - 2000) / 2);
      if (cur <= 0) return;
      st.borrowerSuspense -= cur;
      st.investorRemittance += cur;
      st.custodialTrustAudit -= cur;
    },
  },
  {
    id: 'U_12',
    // PMI cancellation refund: when ltvBelow78 is true and taxHazardImpound > 1000, move 15% of (taxHazardImpound - 1000) into borrowerSuspense.
    apply(rec, st) {
      if (!rec.ltvBelow78 || st.taxHazardImpound <= 1000) return;
      const pmi = Math.trunc(((st.taxHazardImpound - 1000) * 15) / 100);
      if (pmi <= 0) return;
      st.taxHazardImpound -= pmi;
      st.borrowerSuspense += pmi;
    },
  },
  {
    id: 'U_13',
    // Subservicer subservicing split: transfer 18% of servicerFeeVault into servicerAdvanceRecovery as master-servicer offset.
    apply(rec, st) {
      if (st.servicerFeeVault <= 0) return;
      const split = Math.trunc((st.servicerFeeVault * 18) / 100);
      if (split <= 0) return;
      st.servicerFeeVault -= split;
      st.servicerAdvanceRecovery += split;
    },
  },
  {
    id: 'U_14',
    // Forbearance plan restructure: when enterForbearance is true and borrowerSuspense > 0, shift 60% of borrowerSuspense into lossMitigationHold.
    apply(rec, st) {
      if (!rec.enterForbearance || st.borrowerSuspense <= 0) return;
      const hold = Math.trunc((st.borrowerSuspense * 60) / 100);
      if (hold <= 0) return;
      st.borrowerSuspense -= hold;
      st.lossMitigationHold += hold;
      st.flags |= 128;
    },
  },
  {
    id: 'U_15',
    // RESPA annual escrow surplus & fee credit: when taxHazardImpound > respaCushionCap, release surplus = taxHazardImpound - respaCushionCap plus feeCredit = 10% of servicerFeeVault; if curtailPrincipalOnSurplus is true apply both to investorRemittance, else credit both to borrowerSuspense.
    apply(rec, st) {
      const cap = Math.max(0, rec.respaCushionCap);
      if (st.taxHazardImpound <= cap) return;
      const surplus = st.taxHazardImpound - cap;
      const feeCredit = Math.trunc((st.servicerFeeVault * 10) / 100);
      st.taxHazardImpound -= surplus;
      st.servicerFeeVault -= feeCredit;
      if (rec.curtailPrincipalOnSurplus) {
        st.investorRemittance += ${buggy ? 'surplus' : 'surplus + feeCredit'};
        st.custodialTrustAudit -= surplus;
        st.flags |= 256;
        return;
      }
      st.borrowerSuspense += surplus + feeCredit;
      st.custodialTrustAudit += feeCredit;
      st.flags |= 512;
    },
  },
];

function processServicingEscrowBatch(loans, enabledIds) {
  const allow = enabledIds ? new Set(enabledIds) : null;
  const active = allow ? UNITS.filter(u => allow.has(u.id)) : UNITS;
  const outStates = [];
  let totalSuspense = 0, totalImpound = 0, totalLossMit = 0, totalAdvRec = 0, totalFee = 0, totalInvestor = 0, flagDigest = 0;
  for (let i = 0; i < loans.length; i++) {
    const rec = loans[i];
    const st = {
      borrowerSuspense: rec.openSuspense,
      taxHazardImpound: rec.openImpound,
      lossMitigationHold: rec.openLossMit,
      servicerAdvanceRecovery: rec.openAdvanceRec,
      servicerFeeVault: rec.openFee,
      investorRemittance: rec.openInvestor,
      borrowerPaymentIn: 0,
      custodialTrustAudit: rec.openSuspense + rec.openImpound + rec.openLossMit,
      flags: 0,
    };
    for (let j = 0; j < active.length; j++) active[j].apply(rec, st);
    outStates.push(st);
    totalSuspense += st.borrowerSuspense;
    totalImpound += st.taxHazardImpound;
    totalLossMit += st.lossMitigationHold;
    totalAdvRec += st.servicerAdvanceRecovery;
    totalFee += st.servicerFeeVault;
    totalInvestor += st.investorRemittance;
    flagDigest += (i + 1) * st.flags;
  }
  return {
    summary: { count: loans.length, totalSuspense, totalImpound, totalLossMit, totalAdvRec, totalFee, totalInvestor, flagDigest },
    outStates,
  };
}
`;

  const checkRecInvariant = (rec, st) => {
    const openSum = rec.openSuspense + rec.openImpound + rec.openLossMit + rec.openAdvanceRec + rec.openFee + rec.openInvestor;
    const curSum = st.borrowerSuspense + st.taxHazardImpound + st.lossMitigationHold + st.servicerAdvanceRecovery + st.servicerFeeVault + st.investorRemittance;
    const massDrift = curSum - (openSum + st.borrowerPaymentIn);
    const auditDrift = st.custodialTrustAudit - (st.borrowerSuspense + st.taxHazardImpound + st.lossMitigationHold);
    const negBucket = st.borrowerSuspense < 0 || st.taxHazardImpound < 0 || st.lossMitigationHold < 0 || st.servicerAdvanceRecovery < 0 || st.servicerFeeVault < 0 || st.investorRemittance < 0;
    return { ok: massDrift === 0 && auditDrift === 0 && !negBucket, massDrift, auditDrift, negBucket };
  };

  const genRec = (rng, idx) => ({
    loanId: 'LN_' + idx,
    openSuspense: 2500 + Math.floor(rng() * 14000),
    openImpound: 2000 + Math.floor(rng() * 12000),
    openLossMit: 1000 + Math.floor(rng() * 7000),
    openAdvanceRec: 600 + Math.floor(rng() * 4000),
    openFee: 500 + Math.floor(rng() * 3500),
    openInvestor: 3000 + Math.floor(rng() * 20000),
    achReceivedCents: rng() < 0.65 ? 1500 + Math.floor(rng() * 6000) : 0,
    trialModActive: rng() < 0.35,
    modGraduated: rng() < 0.45,
    priorAdvanceBalance: Math.floor(rng() * 3000),
    scheduledInstallment: 2200 + Math.floor(rng() * 4800),
    daysPastDue: Math.floor(rng() * 45),
    lateFeeCents: 120 + Math.floor(rng() * 350),
    taxBillDue: rng() < 0.4,
    countyTaxCents: 1200 + Math.floor(rng() * 4500),
    lapseDetected: rng() < 0.35,
    claimProceedsCents: rng() < 0.25 ? 2000 + Math.floor(rng() * 8000) : 0,
    contractorInspected: rng() < 0.5,
    gfeeBps: 25 + Math.floor(rng() * 80),
    delinquencyAdvanceRequired: rng() < 0.35,
    autoCurtailSuspense: rng() < 0.45,
    ltvBelow78: rng() < 0.4,
    enterForbearance: rng() < 0.3,
    respaCushionCap: 1500 + Math.floor(rng() * 5500),
    curtailPrincipalOnSurplus: rng() < 0.55,
  });

  return {
    id: 'mortgage-servicing-impound-16stage',
    fnName: 'processServicingEscrowBatch',
    seedOffset: 505,
    defectiveUnits: ['U_3', 'U_15'],
    spec,
    buggyCode: makeCode(true),
    cleanCode: makeCode(false),
    genRec,
    checkRecInvariant,
  };
}

export const TASKS_PART1 = [
  buildTask1OceanFreight(),
  buildTask2CloudGpu(),
  buildTask3ClinicalClaim(),
  buildTask4AdtechEscrow(),
  buildTask5MortgageServicing(),
];
