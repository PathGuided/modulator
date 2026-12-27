// Tasks 6-10 for dorfman-pooled-fault-localization (strictly disjoint from scratch calibration tasks).

// ---------------------------------------------------------------------------
// Task 6: Microgrid Peer-to-Peer Energy & Renewable Energy Certificate (REC) Ledger (`microgrid-carbon-rec-16stage`)
// Buckets: prosumerCredit, batteryDispatchHold, recRegistryEscrow, isoCongestionFee, carbonCompliancePool, utilitySettled
// External inflow: solarExportMinted
// 3-bucket subset audit: gridEscrowAudit === batteryDispatchHold + recRegistryEscrow + carbonCompliancePool
// Defects: U_0 (solar generation mints `solarMwh * feedInRate` into `solarExportMinted`; when `enrollRecMint` is true splits 70% to `prosumerCredit` and 30% to `recRegistryEscrow` and returns early before incrementing `st.gridEscrowAudit += recSlice`!)
//          U_10 (demand-response curtailment bonus releases 30% of `batteryDispatchHold` plus 15% of `isoCongestionFee`; when `routeBonusToUtility` is true sends both to `utilitySettled`, decrementing `gridEscrowAudit -= batRel`, `isoCongestionFee -= feeRebate`, `batteryDispatchHold -= batRel`, but writes `st.utilitySettled += batRel` forgetting `+ feeRebate`!)
// ---------------------------------------------------------------------------
function buildTask6MicrogridRec() {
  const spec = `\`settleEnergyRecBatch(meters, enabledIds)\` runs an ordered 16-stage microgrid energy settlement & REC compliance waterfall (\`UNITS = [U_0 .. U_15]\`) over smart-meter interval records. When \`enabledIds\` is non-null, only listed stage IDs execute in \`U_0 .. U_15\` order; when omitted or \`null\`, all 16 stages execute. Input objects must not be mutated.

Per-meter initial ledger state:
\`st = { prosumerCredit: rec.openProsumer, batteryDispatchHold: rec.openBattery, recRegistryEscrow: rec.openRec, isoCongestionFee: rec.openCongestion, carbonCompliancePool: rec.openCarbon, utilitySettled: rec.openUtility, solarExportMinted: 0, gridEscrowAudit: rec.openBattery + rec.openRec + rec.openCarbon, flags: 0 }\`

System-wide stage invariants (must hold after every single stage and after any subset of stages):
1. Double-entry conservation: \`st.prosumerCredit + st.batteryDispatchHold + st.recRegistryEscrow + st.isoCongestionFee + st.carbonCompliancePool + st.utilitySettled === rec.openProsumer + rec.openBattery + rec.openRec + rec.openCongestion + rec.openCarbon + rec.openUtility + st.solarExportMinted\`.
2. Grid-escrow subset audit parity: \`st.gridEscrowAudit === st.batteryDispatchHold + st.recRegistryEscrow + st.carbonCompliancePool\`.
3. Non-negativity: all six ledger buckets must remain \`>= 0\`.
4. Stage fidelity: each stage \`U_k\` must implement its documented JSDoc rule without disabling or stubbing stages.`;

  const makeCode = (buggy) => `
const UNITS = [
  {
    id: 'U_0',
    // Rooftop solar export minting: when exportedKwh > 0, mint exportedKwh * feedInRate into solarExportMinted; if enrollRecMint is true place 70% in prosumerCredit and remainder in recRegistryEscrow, else 100% in prosumerCredit.
    apply(rec, st) {
      if (rec.exportedKwh <= 0 || rec.feedInRate <= 0) return;
      const minted = rec.exportedKwh * rec.feedInRate;
      st.solarExportMinted += minted;
      if (rec.enrollRecMint) {
        const toPros = Math.trunc((minted * 70) / 100);
        const toRec = minted - toPros;
        st.prosumerCredit += toPros;
        st.recRegistryEscrow += toRec;
        ${buggy ? '' : 'st.gridEscrowAudit += toRec;\n        '}st.flags |= 1;
        return;
      }
      st.prosumerCredit += minted;
    },
  },
  {
    id: 'U_1',
    // Virtual power plant battery bid lock: reserve min(prosumerCredit, vppCommittedKw * 90) from prosumerCredit into batteryDispatchHold.
    apply(rec, st) {
      if (rec.vppCommittedKw <= 0 || st.prosumerCredit <= 0) return;
      const lock = Math.min(st.prosumerCredit, rec.vppCommittedKw * 90);
      st.prosumerCredit -= lock;
      st.batteryDispatchHold += lock;
      st.gridEscrowAudit += lock;
    },
  },
  {
    id: 'U_2',
    // Locational marginal congestion charge: collect congestionBps of prosumerCredit from prosumerCredit into isoCongestionFee.
    apply(rec, st) {
      if (rec.congestionBps <= 0 || st.prosumerCredit <= 0) return;
      const fee = Math.trunc((st.prosumerCredit * rec.congestionBps) / 10000);
      if (fee <= 0) return;
      st.prosumerCredit -= fee;
      st.isoCongestionFee += fee;
    },
  },
  {
    id: 'U_3',
    // REC vintage retirement into carbon pool: retire recRetirePct% of recRegistryEscrow into carbonCompliancePool.
    apply(rec, st) {
      if (rec.recRetirePct <= 0 || st.recRegistryEscrow <= 0) return;
      const ret = Math.trunc((st.recRegistryEscrow * Math.min(100, rec.recRetirePct)) / 100);
      if (ret <= 0) return;
      st.recRegistryEscrow -= ret;
      st.carbonCompliancePool += ret;
      st.flags |= 2;
    },
  },
  {
    id: 'U_4',
    // Peak grid import settlement: pay min(prosumerCredit, importedKwh * retailTariff) from prosumerCredit (88% to utilitySettled, remainder to isoCongestionFee).
    apply(rec, st) {
      if (rec.importedKwh <= 0 || st.prosumerCredit <= 0) return;
      const bill = Math.min(st.prosumerCredit, rec.importedKwh * rec.retailTariff);
      const util = Math.trunc((bill * 88) / 100);
      st.prosumerCredit -= bill;
      st.utilitySettled += util;
      st.isoCongestionFee += bill - util;
    },
  },
  {
    id: 'U_5',
    // Frequency-regulation battery under-response penalty: when telemetryDrop is true, shift 25% of batteryDispatchHold into carbonCompliancePool and forfeit 10% of stage-entry batteryDispatchHold to isoCongestionFee.
    apply(rec, st) {
      if (!rec.telemetryDrop || st.batteryDispatchHold <= 0) return;
      const b0 = st.batteryDispatchHold;
      const toCarbon = Math.trunc((b0 * 25) / 100);
      const toIso = Math.trunc((b0 * 10) / 100);
      st.batteryDispatchHold -= toCarbon + toIso;
      st.carbonCompliancePool += toCarbon;
      st.isoCongestionFee += toIso;
      st.gridEscrowAudit -= toIso;
      st.flags |= 4;
    },
  },
  {
    id: 'U_6',
    // Spot REC auction sale: sell recAuctionPct% of recRegistryEscrow (crediting 90% to prosumerCredit and 10% brokerage fee to isoCongestionFee).
    apply(rec, st) {
      if (rec.recAuctionPct <= 0 || st.recRegistryEscrow <= 0) return;
      const sold = Math.trunc((st.recRegistryEscrow * Math.min(100, rec.recAuctionPct)) / 100);
      if (sold <= 0) return;
      const net = Math.trunc((sold * 90) / 100);
      st.recRegistryEscrow -= sold;
      st.prosumerCredit += net;
      st.isoCongestionFee += sold - net;
      st.gridEscrowAudit -= sold;
    },
  },
  {
    id: 'U_7',
    // Municipal clean-heat incentive grant: when heatPumpVerified is true and muniGrantCents > 0, mint muniGrantCents into solarExportMinted and carbonCompliancePool.
    apply(rec, st) {
      if (!rec.heatPumpVerified || rec.muniGrantCents <= 0) return;
      st.solarExportMinted += rec.muniGrantCents;
      st.carbonCompliancePool += rec.muniGrantCents;
      st.gridEscrowAudit += rec.muniGrantCents;
      st.flags |= 8;
    },
  },
  {
    id: 'U_8',
    // EV bidirectional V2G collateral shift: when v2gActive is true, move 20% of carbonCompliancePool into batteryDispatchHold to back evening discharge.
    apply(rec, st) {
      if (!rec.v2gActive || st.carbonCompliancePool <= 0) return;
      const move = Math.trunc((st.carbonCompliancePool * 20) / 100);
      if (move <= 0) return;
      st.carbonCompliancePool -= move;
      st.batteryDispatchHold += move;
    },
  },
  {
    id: 'U_9',
    // Transformer thermal overload surcharge: when peakKw > 18, collect min(prosumerCredit, (peakKw - 18) * 140) from prosumerCredit into utilitySettled.
    apply(rec, st) {
      if (rec.peakKw <= 18 || st.prosumerCredit <= 0) return;
      const sur = Math.min(st.prosumerCredit, (rec.peakKw - 18) * 140);
      st.prosumerCredit -= sur;
      st.utilitySettled += sur;
      st.flags |= 16;
    },
  },
  {
    id: 'U_10',
    // Demand-response emergency event settlement: when drEventTriggered is true, release 40% of batteryDispatchHold plus 15% congestion rebate from isoCongestionFee; if settleToUtilityBill is true apply both to utilitySettled, else credit both to prosumerCredit.
    apply(rec, st) {
      if (!rec.drEventTriggered) return;
      const batRel = Math.trunc((st.batteryDispatchHold * 40) / 100);
      const isoRebate = Math.trunc((st.isoCongestionFee * 15) / 100);
      if (batRel + isoRebate <= 0) return;
      st.batteryDispatchHold -= batRel;
      st.isoCongestionFee -= isoRebate;
      st.gridEscrowAudit -= batRel;
      if (rec.settleToUtilityBill) {
        st.utilitySettled += ${buggy ? 'batRel' : 'batRel + isoRebate'};
        st.flags |= 32;
        return;
      }
      st.prosumerCredit += batRel + isoRebate;
      st.flags |= 64;
    },
  },
  {
    id: 'U_11',
    // Cap-and-trade compliance surrender: when complianceQuarterEnd is true, surrender 50% of carbonCompliancePool to utilitySettled.
    apply(rec, st) {
      if (!rec.complianceQuarterEnd || st.carbonCompliancePool <= 0) return;
      const sur = Math.trunc(st.carbonCompliancePool / 2);
      if (sur <= 0) return;
      st.carbonCompliancePool -= sur;
      st.utilitySettled += sur;
      st.gridEscrowAudit -= sur;
    },
  },
  {
    id: 'U_12',
    // Distribution wheeling rebate: when communitySolarMember is true and isoCongestionFee > 400, refund 25% of (isoCongestionFee - 400) into recRegistryEscrow.
    apply(rec, st) {
      if (!rec.communitySolarMember || st.isoCongestionFee <= 400) return;
      const reb = Math.trunc(((st.isoCongestionFee - 400) * 25) / 100);
      if (reb <= 0) return;
      st.isoCongestionFee -= reb;
      st.recRegistryEscrow += reb;
      st.gridEscrowAudit += reb;
    },
  },
  {
    id: 'U_13',
    // Reactive power factor charge: when powerFactorPct < 90 and prosumerCredit > 0, deduct min(prosumerCredit, (90 - powerFactorPct) * 55) into utilitySettled.
    apply(rec, st) {
      if (rec.powerFactorPct >= 90 || st.prosumerCredit <= 0) return;
      const chg = Math.min(st.prosumerCredit, (90 - rec.powerFactorPct) * 55);
      st.prosumerCredit -= chg;
      st.utilitySettled += chg;
      st.flags |= 128;
    },
  },
  {
    id: 'U_14',
    // Uncalled battery standby release: return excess batteryDispatchHold above standbyFloor back to prosumerCredit.
    apply(rec, st) {
      const fl = Math.max(0, rec.standbyFloor);
      if (st.batteryDispatchHold <= fl) return;
      const rel = st.batteryDispatchHold - fl;
      st.batteryDispatchHold -= rel;
      st.prosumerCredit += rel;
      st.gridEscrowAudit -= rel;
      st.flags |= 256;
    },
  },
  {
    id: 'U_15',
    // Net-metering billing close: when closeBillingCycle is true and prosumerCredit > 2000, apply 30% of (prosumerCredit - 2000) to utilitySettled.
    apply(rec, st) {
      if (!rec.closeBillingCycle || st.prosumerCredit <= 2000) return;
      const sweep = Math.trunc(((st.prosumerCredit - 2000) * 30) / 100);
      if (sweep <= 0) return;
      st.prosumerCredit -= sweep;
      st.utilitySettled += sweep;
      st.flags |= 512;
    },
  },
];

function settleEnergyRecBatch(meters, enabledIds) {
  const allow = enabledIds ? new Set(enabledIds) : null;
  const active = allow ? UNITS.filter(u => allow.has(u.id)) : UNITS;
  const outStates = [];
  let totalProsumer = 0, totalBattery = 0, totalRec = 0, totalCongestion = 0, totalCarbon = 0, totalUtility = 0, flagDigest = 0;
  for (let i = 0; i < meters.length; i++) {
    const rec = meters[i];
    const st = {
      prosumerCredit: rec.openProsumer,
      batteryDispatchHold: rec.openBattery,
      recRegistryEscrow: rec.openRec,
      isoCongestionFee: rec.openCongestion,
      carbonCompliancePool: rec.openCarbon,
      utilitySettled: rec.openUtility,
      solarExportMinted: 0,
      gridEscrowAudit: rec.openBattery + rec.openRec + rec.openCarbon,
      flags: 0,
    };
    for (let j = 0; j < active.length; j++) active[j].apply(rec, st);
    outStates.push(st);
    totalProsumer += st.prosumerCredit;
    totalBattery += st.batteryDispatchHold;
    totalRec += st.recRegistryEscrow;
    totalCongestion += st.isoCongestionFee;
    totalCarbon += st.carbonCompliancePool;
    totalUtility += st.utilitySettled;
    flagDigest += (i + 1) * st.flags;
  }
  return {
    summary: { count: meters.length, totalProsumer, totalBattery, totalRec, totalCongestion, totalCarbon, totalUtility, flagDigest },
    outStates,
  };
}
`;

  const checkRecInvariant = (rec, st) => {
    const openSum = rec.openProsumer + rec.openBattery + rec.openRec + rec.openCongestion + rec.openCarbon + rec.openUtility;
    const curSum = st.prosumerCredit + st.batteryDispatchHold + st.recRegistryEscrow + st.isoCongestionFee + st.carbonCompliancePool + st.utilitySettled;
    const massDrift = curSum - (openSum + st.solarExportMinted);
    const auditDrift = st.gridEscrowAudit - (st.batteryDispatchHold + st.recRegistryEscrow + st.carbonCompliancePool);
    const negBucket = st.prosumerCredit < 0 || st.batteryDispatchHold < 0 || st.recRegistryEscrow < 0 || st.isoCongestionFee < 0 || st.carbonCompliancePool < 0 || st.utilitySettled < 0;
    return { ok: massDrift === 0 && auditDrift === 0 && !negBucket, massDrift, auditDrift, negBucket };
  };

  const genRec = (rng, idx) => ({
    meterId: 'MTR_' + idx,
    openProsumer: 3000 + Math.floor(rng() * 18000),
    openBattery: 1500 + Math.floor(rng() * 9000),
    openRec: 1200 + Math.floor(rng() * 7500),
    openCongestion: 700 + Math.floor(rng() * 4000),
    openCarbon: 900 + Math.floor(rng() * 5500),
    openUtility: 1000 + Math.floor(rng() * 8000),
    exportedKwh: 20 + Math.floor(rng() * 220),
    feedInRate: 12 + Math.floor(rng() * 28),
    enrollRecMint: rng() < 0.55,
    vppCommittedKw: Math.floor(rng() * 35),
    congestionBps: 100 + Math.floor(rng() * 500),
    recRetirePct: 15 + Math.floor(rng() * 50),
    importedKwh: 10 + Math.floor(rng() * 160),
    retailTariff: 18 + Math.floor(rng() * 30),
    telemetryDrop: rng() < 0.35,
    recAuctionPct: 15 + Math.floor(rng() * 45),
    heatPumpVerified: rng() < 0.35,
    muniGrantCents: 600 + Math.floor(rng() * 2400),
    v2gActive: rng() < 0.45,
    peakKw: 10 + Math.floor(rng() * 25),
    drEventTriggered: rng() < 0.55,
    settleToUtilityBill: rng() < 0.55,
    complianceQuarterEnd: rng() < 0.4,
    communitySolarMember: rng() < 0.45,
    powerFactorPct: 78 + Math.floor(rng() * 20),
    standbyFloor: 800 + Math.floor(rng() * 3000),
    closeBillingCycle: rng() < 0.45,
  });

  return {
    id: 'microgrid-carbon-rec-16stage',
    fnName: 'settleEnergyRecBatch',
    seedOffset: 606,
    defectiveUnits: ['U_0', 'U_10'],
    spec,
    buggyCode: makeCode(true),
    cleanCode: makeCode(false),
    genRec,
    checkRecInvariant,
  };
}

// ---------------------------------------------------------------------------
// Task 7: Reinsurance Treaty Bordereaux, Funds-Withheld & Catastrophe Loss Reserve (`reinsurance-treaty-bordereaux-16stage`)
// Buckets: cedentOperating, fundsWithheldTrust, ibnrLossReserve, catBufferEscrow, brokerCommissionVault, reinsurerRemitted
// External inflow: retroRecoveryIn
// 3-bucket subset audit: statutoryReserveAudit === fundsWithheldTrust + ibnrLossReserve + catBufferEscrow
// Defects: U_6 (IBNR actuarial strengthening shifts `fromCedent` out of `cedentOperating` plus `fromWithheld` out of `fundsWithheldTrust` into `ibnrLossReserve`, adding `fromCedent + fromWithheld` to `statutoryReserveAudit` instead of `fromCedent`!)
//          U_13 (profit-commission commutation releases 30% of `fundsWithheldTrust` + 12% override from `brokerCommissionVault`; when `commuteToCedent` is false remits both to `reinsurerRemitted`, updating `statutoryReserveAudit -= fwRel`, `fundsWithheldTrust -= fwRel`, `brokerCommissionVault -= brkShare`, but writing `st.reinsurerRemitted += fwRel` without `+ brkShare`!)
// ---------------------------------------------------------------------------
function buildTask7ReinsuranceTreaty() {
  const spec = `\`reconcileTreatyCessionBatch(treaties, enabledIds)\` runs an ordered 16-stage quota-share & catastrophe reinsurance bordereaux waterfall (\`UNITS = [U_0 .. U_15]\`) over treaty bordereaux records. When \`enabledIds\` is non-null, only listed stage IDs execute in \`U_0 .. U_15\` order; when omitted or \`null\`, all 16 stages execute. Input objects must not be mutated.

Per-treaty initial ledger state:
\`st = { cedentOperating: rec.openCedent, fundsWithheldTrust: rec.openWithheld, ibnrLossReserve: rec.openIbnr, catBufferEscrow: rec.openCat, brokerCommissionVault: rec.openBroker, reinsurerRemitted: rec.openReinsurer, retroRecoveryIn: 0, statutoryReserveAudit: rec.openWithheld + rec.openIbnr + rec.openCat, flags: 0 }\`

System-wide stage invariants (must hold after every single stage and after any subset of stages):
1. Double-entry conservation: \`st.cedentOperating + st.fundsWithheldTrust + st.ibnrLossReserve + st.catBufferEscrow + st.brokerCommissionVault + st.reinsurerRemitted === rec.openCedent + rec.openWithheld + rec.openIbnr + rec.openCat + rec.openBroker + rec.openReinsurer + st.retroRecoveryIn\`.
2. Statutory-reserve subset audit parity: \`st.statutoryReserveAudit === st.fundsWithheldTrust + st.ibnrLossReserve + st.catBufferEscrow\`.
3. Non-negativity: all six ledger buckets must remain \`>= 0\`.
4. Stage fidelity: each stage \`U_k\` must implement its documented JSDoc rule without disabling or stubbing stages.`;

  const makeCode = (buggy) => `
const UNITS = [
  {
    id: 'U_0',
    // Ceded written premium split: cede min(cedentOperating, cededPremiumCents) from cedentOperating (55% to fundsWithheldTrust, 37% to reinsurerRemitted, remainder to brokerCommissionVault).
    apply(rec, st) {
      if (rec.cededPremiumCents <= 0 || st.cedentOperating <= 0) return;
      const ceded = Math.min(st.cedentOperating, rec.cededPremiumCents);
      const fw = Math.trunc((ceded * 55) / 100);
      const rei = Math.trunc((ceded * 37) / 100);
      const brk = ceded - fw - rei;
      st.cedentOperating -= ceded;
      st.fundsWithheldTrust += fw;
      st.reinsurerRemitted += rei;
      st.brokerCommissionVault += brk;
      st.statutoryReserveAudit += fw;
    },
  },
  {
    id: 'U_1',
    // Retrocessional ILW recovery inflow: when ilwTriggered is true and retroPayoutCents > 0, record in retroRecoveryIn and deposit into catBufferEscrow.
    apply(rec, st) {
      if (!rec.ilwTriggered || rec.retroPayoutCents <= 0) return;
      st.retroRecoveryIn += rec.retroPayoutCents;
      st.catBufferEscrow += rec.retroPayoutCents;
      st.statutoryReserveAudit += rec.retroPayoutCents;
      st.flags |= 1;
    },
  },
  {
    id: 'U_2',
    // Ceding commission allowance: transfer cedingCommPct% (max 30%) of fundsWithheldTrust back to cedentOperating.
    apply(rec, st) {
      if (rec.cedingCommPct <= 0 || st.fundsWithheldTrust <= 0) return;
      const pct = Math.min(30, rec.cedingCommPct);
      const allow = Math.trunc((st.fundsWithheldTrust * pct) / 100);
      if (allow <= 0) return;
      st.fundsWithheldTrust -= allow;
      st.cedentOperating += allow;
      st.statutoryReserveAudit -= allow;
    },
  },
  {
    id: 'U_3',
    // Hurricane season cat-buffer lock: when windSeasonActive is true, shift 20% of fundsWithheldTrust into catBufferEscrow.
    apply(rec, st) {
      if (!rec.windSeasonActive || st.fundsWithheldTrust <= 0) return;
      const shift = Math.trunc((st.fundsWithheldTrust * 20) / 100);
      if (shift <= 0) return;
      st.fundsWithheldTrust -= shift;
      st.catBufferEscrow += shift;
      st.flags |= 2;
    },
  },
  {
    id: 'U_4',
    // Paid loss reimbursement call: settle min(ibnrLossReserve, paidLossCallCents) out of ibnrLossReserve back to cedentOperating.
    apply(rec, st) {
      if (rec.paidLossCallCents <= 0 || st.ibnrLossReserve <= 0) return;
      const paid = Math.min(st.ibnrLossReserve, rec.paidLossCallCents);
      st.ibnrLossReserve -= paid;
      st.cedentOperating += paid;
      st.statutoryReserveAudit -= paid;
    },
  },
  {
    id: 'U_5',
    // Fronting fee assessment: deduct frontingBps of reinsurerRemitted from reinsurerRemitted into cedentOperating (75%) and brokerCommissionVault (remainder).
    apply(rec, st) {
      if (rec.frontingBps <= 0 || st.reinsurerRemitted <= 0) return;
      const fee = Math.trunc((st.reinsurerRemitted * rec.frontingBps) / 10000);
      if (fee <= 0) return;
      const toCed = Math.trunc((fee * 75) / 100);
      st.reinsurerRemitted -= fee;
      st.cedentOperating += toCed;
      st.brokerCommissionVault += fee - toCed;
    },
  },
  {
    id: 'U_6',
    // Actuarial IBNR reserve strengthening: fund ibnrStrengthenCents into ibnrLossReserve by tapping cedentOperating first, and (when tapFundsWithheld is true) up to 40% of fundsWithheldTrust for any shortfall.
    apply(rec, st) {
      if (rec.ibnrStrengthenCents <= 0) return;
      const fromCedent = Math.min(st.cedentOperating, rec.ibnrStrengthenCents);
      const rem = rec.ibnrStrengthenCents - fromCedent;
      if (!rec.tapFundsWithheld || rem <= 0 || st.fundsWithheldTrust <= 0) {
        st.cedentOperating -= fromCedent;
        st.ibnrLossReserve += fromCedent;
        st.statutoryReserveAudit += fromCedent;
        return;
      }
      const fromFw = Math.min(Math.trunc((st.fundsWithheldTrust * 40) / 100), rem);
      st.cedentOperating -= fromCedent;
      st.fundsWithheldTrust -= fromFw;
      st.ibnrLossReserve += fromCedent + fromFw;
      st.statutoryReserveAudit += ${buggy ? 'fromCedent + fromFw' : 'fromCedent'};
      if (fromFw > 0) st.flags |= 4;
    },
  },
  {
    id: 'U_7',
    // Catastrophe event loss draw: when catSeverityScore >= 40 and catBufferEscrow > 0, move 45% of stage-entry catBufferEscrow to cedentOperating and 15% of stage-entry catBufferEscrow into ibnrLossReserve.
    apply(rec, st) {
      if (rec.catSeverityScore < 40 || st.catBufferEscrow <= 0) return;
      const c0 = st.catBufferEscrow;
      const cashDraw = Math.trunc((c0 * 45) / 100);
      const toIbnr = Math.trunc((c0 * 15) / 100);
      st.catBufferEscrow -= cashDraw + toIbnr;
      st.cedentOperating += cashDraw;
      st.ibnrLossReserve += toIbnr;
      st.statutoryReserveAudit -= cashDraw;
      st.flags |= 8;
    },
  },
  {
    id: 'U_8',
    // Sliding-scale brokerage clawback: when lossRatioBps > 7200 and brokerCommissionVault > 0, return 25% of brokerCommissionVault into fundsWithheldTrust.
    apply(rec, st) {
      if (rec.lossRatioBps <= 7200 || st.brokerCommissionVault <= 0) return;
      const claw = Math.trunc((st.brokerCommissionVault * 25) / 100);
      if (claw <= 0) return;
      st.brokerCommissionVault -= claw;
      st.fundsWithheldTrust += claw;
      st.statutoryReserveAudit += claw;
      st.flags |= 16;
    },
  },
  {
    id: 'U_9',
    // Reinstatement premium charge: when catSeverityScore >= 60 and cedentOperating > 0, pay min(cedentOperating, reinstatementCents) from cedentOperating to reinsurerRemitted.
    apply(rec, st) {
      if (rec.catSeverityScore < 60 || rec.reinstatementCents <= 0 || st.cedentOperating <= 0) return;
      const pay = Math.min(st.cedentOperating, rec.reinstatementCents);
      st.cedentOperating -= pay;
      st.reinsurerRemitted += pay;
    },
  },
  {
    id: 'U_10',
    // Redundant IBNR favorable development release: when favorableDevPct > 0 and ibnrLossReserve > 0, release min(50, favorableDevPct)% of ibnrLossReserve (60% to reinsurerRemitted, remainder to fundsWithheldTrust).
    apply(rec, st) {
      if (rec.favorableDevPct <= 0 || st.ibnrLossReserve <= 0) return;
      const rel = Math.trunc((st.ibnrLossReserve * Math.min(50, rec.favorableDevPct)) / 100);
      if (rel <= 0) return;
      const toRei = Math.trunc((rel * 60) / 100);
      const toFw = rel - toRei;
      st.ibnrLossReserve -= rel;
      st.reinsurerRemitted += toRei;
      st.fundsWithheldTrust += toFw;
      st.statutoryReserveAudit -= toRei;
    },
  },
  {
    id: 'U_11',
    // Salvage and subrogation recovery: when subrogationCents > 0, record in retroRecoveryIn and split 70% to reinsurerRemitted and remainder to cedentOperating.
    apply(rec, st) {
      if (rec.subrogationCents <= 0) return;
      const rei = Math.trunc((rec.subrogationCents * 70) / 100);
      st.retroRecoveryIn += rec.subrogationCents;
      st.reinsurerRemitted += rei;
      st.cedentOperating += rec.subrogationCents - rei;
    },
  },
  {
    id: 'U_12',
    // Funds-withheld interest credit: credit fwInterestBps of fundsWithheldTrust from cedentOperating (capped at cedentOperating) into fundsWithheldTrust.
    apply(rec, st) {
      if (rec.fwInterestBps <= 0 || st.fundsWithheldTrust <= 0 || st.cedentOperating <= 0) return;
      const ask = Math.trunc((st.fundsWithheldTrust * rec.fwInterestBps) / 10000);
      const due = Math.min(st.cedentOperating, ask);
      if (due <= 0) return;
      st.cedentOperating -= due;
      st.fundsWithheldTrust += due;
      st.statutoryReserveAudit += due;
      st.flags |= 32;
    },
  },
  {
    id: 'U_13',
    // Treaty commutation & brokerage rebate: release 30% of fundsWithheldTrust plus 12% of brokerCommissionVault; when commuteToCedent is true credit both to cedentOperating, otherwise remit both to reinsurerRemitted.
    apply(rec, st) {
      const fwRel = Math.trunc((st.fundsWithheldTrust * 30) / 100);
      const brkRel = Math.trunc((st.brokerCommissionVault * 12) / 100);
      if (fwRel + brkRel <= 0) return;
      st.fundsWithheldTrust -= fwRel;
      st.brokerCommissionVault -= brkRel;
      st.statutoryReserveAudit -= fwRel;
      if (rec.commuteToCedent) {
        st.cedentOperating += fwRel + brkRel;
        st.flags |= 64;
        return;
      }
      st.reinsurerRemitted += ${buggy ? 'fwRel' : 'fwRel + brkRel'};
      st.flags |= 128;
    },
  },
  {
    id: 'U_14',
    // Off-season cat buffer step-down: when windSeasonActive is false and catBufferEscrow > catFloorCents, release excess into fundsWithheldTrust.
    apply(rec, st) {
      const fl = Math.max(0, rec.catFloorCents);
      if (rec.windSeasonActive || st.catBufferEscrow <= fl) return;
      const ex = st.catBufferEscrow - fl;
      st.catBufferEscrow -= ex;
      st.fundsWithheldTrust += ex;
      st.flags |= 256;
    },
  },
  {
    id: 'U_15',
    // Quarterly bordereaux remittance sweep: when quarterClose is true and fundsWithheldTrust > minTrustRetained, remit 50% of excess to reinsurerRemitted.
    apply(rec, st) {
      const floorVal = Math.max(0, rec.minTrustRetained);
      if (!rec.quarterClose || st.fundsWithheldTrust <= floorVal) return;
      const rem = Math.trunc((st.fundsWithheldTrust - floorVal) / 2);
      if (rem <= 0) return;
      st.fundsWithheldTrust -= rem;
      st.reinsurerRemitted += rem;
      st.statutoryReserveAudit -= rem;
      st.flags |= 512;
    },
  },
];

function reconcileTreatyCessionBatch(treaties, enabledIds) {
  const allow = enabledIds ? new Set(enabledIds) : null;
  const active = allow ? UNITS.filter(u => allow.has(u.id)) : UNITS;
  const outStates = [];
  let totalCedent = 0, totalWithheld = 0, totalIbnr = 0, totalCat = 0, totalBroker = 0, totalReinsurer = 0, flagDigest = 0;
  for (let i = 0; i < treaties.length; i++) {
    const rec = treaties[i];
    const st = {
      cedentOperating: rec.openCedent,
      fundsWithheldTrust: rec.openWithheld,
      ibnrLossReserve: rec.openIbnr,
      catBufferEscrow: rec.openCat,
      brokerCommissionVault: rec.openBroker,
      reinsurerRemitted: rec.openReinsurer,
      retroRecoveryIn: 0,
      statutoryReserveAudit: rec.openWithheld + rec.openIbnr + rec.openCat,
      flags: 0,
    };
    for (let j = 0; j < active.length; j++) active[j].apply(rec, st);
    outStates.push(st);
    totalCedent += st.cedentOperating;
    totalWithheld += st.fundsWithheldTrust;
    totalIbnr += st.ibnrLossReserve;
    totalCat += st.catBufferEscrow;
    totalBroker += st.brokerCommissionVault;
    totalReinsurer += st.reinsurerRemitted;
    flagDigest += (i + 1) * st.flags;
  }
  return {
    summary: { count: treaties.length, totalCedent, totalWithheld, totalIbnr, totalCat, totalBroker, totalReinsurer, flagDigest },
    outStates,
  };
}
`;

  const checkRecInvariant = (rec, st) => {
    const openSum = rec.openCedent + rec.openWithheld + rec.openIbnr + rec.openCat + rec.openBroker + rec.openReinsurer;
    const curSum = st.cedentOperating + st.fundsWithheldTrust + st.ibnrLossReserve + st.catBufferEscrow + st.brokerCommissionVault + st.reinsurerRemitted;
    const massDrift = curSum - (openSum + st.retroRecoveryIn);
    const auditDrift = st.statutoryReserveAudit - (st.fundsWithheldTrust + st.ibnrLossReserve + st.catBufferEscrow);
    const negBucket = st.cedentOperating < 0 || st.fundsWithheldTrust < 0 || st.ibnrLossReserve < 0 || st.catBufferEscrow < 0 || st.brokerCommissionVault < 0 || st.reinsurerRemitted < 0;
    return { ok: massDrift === 0 && auditDrift === 0 && !negBucket, massDrift, auditDrift, negBucket };
  };

  const genRec = (rng, idx) => ({
    treatyId: 'TRT_' + idx,
    openCedent: 4000 + Math.floor(rng() * 26000),
    openWithheld: 2500 + Math.floor(rng() * 15000),
    openIbnr: 2000 + Math.floor(rng() * 13000),
    openCat: 1200 + Math.floor(rng() * 8000),
    openBroker: 600 + Math.floor(rng() * 4000),
    openReinsurer: 1500 + Math.floor(rng() * 12000),
    cededPremiumCents: 2000 + Math.floor(rng() * 15000),
    ilwTriggered: rng() < 0.3,
    retroPayoutCents: 2500 + Math.floor(rng() * 9000),
    cedingCommPct: 10 + Math.floor(rng() * 22),
    windSeasonActive: rng() < 0.45,
    paidLossCallCents: 1000 + Math.floor(rng() * 8000),
    frontingBps: 120 + Math.floor(rng() * 400),
    ibnrStrengthenCents: 1500 + Math.floor(rng() * 16000),
    tapFundsWithheld: rng() < 0.65,
    catSeverityScore: 20 + Math.floor(rng() * 60),
    lossRatioBps: 5500 + Math.floor(rng() * 3500),
    reinstatementCents: 1200 + Math.floor(rng() * 5000),
    favorableDevPct: rng() < 0.45 ? 10 + Math.floor(rng() * 30) : 0,
    subrogationCents: rng() < 0.35 ? 600 + Math.floor(rng() * 2800) : 0,
    fwInterestBps: 150 + Math.floor(rng() * 350),
    commuteToCedent: rng() < 0.45,
    catFloorCents: 1000 + Math.floor(rng() * 4000),
    minTrustRetained: 1500 + Math.floor(rng() * 5000),
    quarterClose: rng() < 0.45,
  });

  return {
    id: 'reinsurance-treaty-bordereaux-16stage',
    fnName: 'reconcileTreatyCessionBatch',
    seedOffset: 707,
    defectiveUnits: ['U_6', 'U_13'],
    spec,
    buggyCode: makeCode(true),
    cleanCode: makeCode(false),
    genRec,
    checkRecInvariant,
  };
}

// ---------------------------------------------------------------------------
// Task 8: Airline Loyalty Miles, Interline Partner Clearing & Award Seat Liability (`airline-miles-interline-16stage`)
// Buckets: memberMilesBalance, awardTicketEscrow, upgradeWaitlistHold, partnerClearingPool, breakageRecognized, flownRedeemed
// External inflow: cobrandMintedMiles
// 3-bucket subset audit: deferredLiabilityAudit === memberMilesBalance + awardTicketEscrow + upgradeWaitlistHold
// Defects: U_4 (cabin upgrade waitlist lock pulls `fromMember` out of `memberMilesBalance` and `fromAward` out of `awardTicketEscrow` into `upgradeWaitlistHold`: ALL THREE buckets belong to `deferredLiabilityAudit`, so `deferredLiabilityAudit` should change by `0`, yet buggy code adds `fromMember` when `fromAward > 0`!)
//          U_8 (IRROPS flight cancellation refund restores 80% of `awardTicketEscrow` + 25% compensation from `partnerClearingPool`; when `rebookOnPartner` is false credits both back to `memberMilesBalance`, updating `deferredLiabilityAudit += partnerComp`, `awardTicketEscrow -= awardBack`, `partnerClearingPool -= partnerComp`, but writes `st.memberMilesBalance += awardBack` without `+ partnerComp`!)
// ---------------------------------------------------------------------------
function buildTask8AirlineMiles() {
  const spec = `\`settleInterlineMilesBatch(itineraries, enabledIds)\` runs an ordered 16-stage airline frequent-flyer deferred liability & interline partner clearing pipeline (\`UNITS = [U_0 .. U_15]\`) over member itinerary records. When \`enabledIds\` is non-null, only listed stage IDs execute in \`U_0 .. U_15\` order; when omitted or \`null\`, all 16 stages execute. Input objects must not be mutated.

Per-itinerary initial ledger state:
\`st = { memberMilesBalance: rec.openBalance, awardTicketEscrow: rec.openAward, upgradeWaitlistHold: rec.openWaitlist, partnerClearingPool: rec.openPartner, breakageRecognized: rec.openBreakage, flownRedeemed: rec.openFlown, cobrandMintedMiles: 0, deferredLiabilityAudit: rec.openBalance + rec.openAward + rec.openWaitlist, flags: 0 }\`

System-wide stage invariants (must hold after every single stage and after any subset of stages):
1. Double-entry mile conservation: \`st.memberMilesBalance + st.awardTicketEscrow + st.upgradeWaitlistHold + st.partnerClearingPool + st.breakageRecognized + st.flownRedeemed === rec.openBalance + rec.openAward + rec.openWaitlist + rec.openPartner + rec.openBreakage + rec.openFlown + st.cobrandMintedMiles\`.
2. Deferred-liability subset audit parity: \`st.deferredLiabilityAudit === st.memberMilesBalance + st.awardTicketEscrow + st.upgradeWaitlistHold\`.
3. Non-negativity: all six mile buckets must remain \`>= 0\`.
4. Stage fidelity: each stage \`U_k\` must implement its documented JSDoc rule without disabling or stubbing stages.`;

  const makeCode = (buggy) => `
const UNITS = [
  {
    id: 'U_0',
    // Co-brand credit-card spend accrual: when cardSpendMiles > 0, mint cardSpendMiles into cobrandMintedMiles and memberMilesBalance.
    apply(rec, st) {
      if (rec.cardSpendMiles <= 0) return;
      st.cobrandMintedMiles += rec.cardSpendMiles;
      st.memberMilesBalance += rec.cardSpendMiles;
      st.deferredLiabilityAudit += rec.cardSpendMiles;
      st.flags |= 1;
    },
  },
  {
    id: 'U_1',
    // Award booking reservation: lock min(memberMilesBalance, awardQuoteMiles) from memberMilesBalance into awardTicketEscrow.
    apply(rec, st) {
      if (rec.awardQuoteMiles <= 0 || st.memberMilesBalance <= 0) return;
      const lock = Math.min(st.memberMilesBalance, rec.awardQuoteMiles);
      st.memberMilesBalance -= lock;
      st.awardTicketEscrow += lock;
    },
  },
  {
    id: 'U_2',
    // Star/alliance interline segment transfer: when partnerOperatedLegs > 0, transfer min(awardTicketEscrow, partnerOperatedLegs * 4500) from awardTicketEscrow into partnerClearingPool.
    apply(rec, st) {
      if (rec.partnerOperatedLegs <= 0 || st.awardTicketEscrow <= 0) return;
      const xfer = Math.min(st.awardTicketEscrow, rec.partnerOperatedLegs * 4500);
      st.awardTicketEscrow -= xfer;
      st.partnerClearingPool += xfer;
      st.deferredLiabilityAudit -= xfer;
    },
  },
  {
    id: 'U_3',
    // Elite tier bonus minting: when eliteStatusTier >= 2 and baseFlightMiles > 0, mint baseFlightMiles * eliteStatusTier * 25 / 100 into cobrandMintedMiles and memberMilesBalance.
    apply(rec, st) {
      if (rec.eliteStatusTier < 2 || rec.baseFlightMiles <= 0) return;
      const bonus = Math.trunc((rec.baseFlightMiles * rec.eliteStatusTier * 25) / 100);
      if (bonus <= 0) return;
      st.cobrandMintedMiles += bonus;
      st.memberMilesBalance += bonus;
      st.deferredLiabilityAudit += bonus;
    },
  },
  {
    id: 'U_4',
    // Long-haul cabin upgrade waitlist lock: reserve upgradeAskMiles into upgradeWaitlistHold, pulling from memberMilesBalance first and (when convertAwardToUpgrade is true) up to 30% of awardTicketEscrow for any shortfall.
    apply(rec, st) {
      if (rec.upgradeAskMiles <= 0) return;
      const fromMem = Math.min(st.memberMilesBalance, rec.upgradeAskMiles);
      const rem = rec.upgradeAskMiles - fromMem;
      if (!rec.convertAwardToUpgrade || rem <= 0 || st.awardTicketEscrow <= 0) {
        st.memberMilesBalance -= fromMem;
        st.upgradeWaitlistHold += fromMem;
        return;
      }
      const fromAwd = Math.min(Math.trunc((st.awardTicketEscrow * 30) / 100), rem);
      st.memberMilesBalance -= fromMem;
      st.awardTicketEscrow -= fromAwd;
      st.upgradeWaitlistHold += fromMem + fromAwd;
      ${buggy ? 'if (fromAwd > 0) st.deferredLiabilityAudit += fromMem;\n      ' : ''}if (fromAwd > 0) st.flags |= 2;
    },
  },
  {
    id: 'U_5',
    // Departure gate upgrade clearance: when upgradeClearedAtGate is true, redeem 85% of upgradeWaitlistHold to flownRedeemed and recognize 15% service fee to breakageRecognized; otherwise release 50% back to memberMilesBalance.
    apply(rec, st) {
      if (st.upgradeWaitlistHold <= 0) return;
      const w0 = st.upgradeWaitlistHold;
      if (rec.upgradeClearedAtGate) {
        const flown = Math.trunc((w0 * 85) / 100);
        const fee = w0 - flown;
        st.upgradeWaitlistHold = 0;
        st.flownRedeemed += flown;
        st.breakageRecognized += fee;
        st.deferredLiabilityAudit -= w0;
        st.flags |= 4;
      } else {
        const back = Math.trunc(w0 / 2);
        st.upgradeWaitlistHold -= back;
        st.memberMilesBalance += back;
      }
    },
  },
  {
    id: 'U_6',
    // Boarding coupon lift recognition: redeem couponFlownPct% of awardTicketEscrow into flownRedeemed.
    apply(rec, st) {
      if (rec.couponFlownPct <= 0 || st.awardTicketEscrow <= 0) return;
      const lifted = Math.trunc((st.awardTicketEscrow * Math.min(100, rec.couponFlownPct)) / 100);
      if (lifted <= 0) return;
      st.awardTicketEscrow -= lifted;
      st.flownRedeemed += lifted;
      st.deferredLiabilityAudit -= lifted;
    },
  },
  {
    id: 'U_7',
    // Dormant account breakage accrual: for inactiveMonths > 18, expire min(40, (inactiveMonths - 18) * 3)% of memberMilesBalance into breakageRecognized.
    apply(rec, st) {
      if (rec.inactiveMonths <= 18 || st.memberMilesBalance <= 0) return;
      const pct = Math.min(40, (rec.inactiveMonths - 18) * 3);
      const exp = Math.trunc((st.memberMilesBalance * pct) / 100);
      if (exp <= 0) return;
      st.memberMilesBalance -= exp;
      st.breakageRecognized += exp;
      st.deferredLiabilityAudit -= exp;
      st.flags |= 8;
    },
  },
  {
    id: 'U_8',
    // IRROPS cancellation redeposit & partner goodwill: when irropsCancelled is true, release 75% of awardTicketEscrow plus 20% of partnerClearingPool; if reprotectOnPartner is true move both to upgradeWaitlistHold, else redeposit both to memberMilesBalance.
    apply(rec, st) {
      if (!rec.irropsCancelled) return;
      const awdBack = Math.trunc((st.awardTicketEscrow * 75) / 100);
      const partBack = Math.trunc((st.partnerClearingPool * 20) / 100);
      if (awdBack + partBack <= 0) return;
      st.awardTicketEscrow -= awdBack;
      st.partnerClearingPool -= partBack;
      st.deferredLiabilityAudit += partBack;
      if (rec.reprotectOnPartner) {
        st.upgradeWaitlistHold += awdBack + partBack;
        st.flags |= 16;
        return;
      }
      st.memberMilesBalance += ${buggy ? 'awdBack' : 'awdBack + partBack'};
      st.flags |= 32;
    },
  },
  {
    id: 'U_9',
    // Partner bilateral settlement: settle 50% of partnerClearingPool (80% to flownRedeemed and 20% interline commission to breakageRecognized).
    apply(rec, st) {
      if (st.partnerClearingPool <= 0) return;
      const s = Math.trunc(st.partnerClearingPool / 2);
      if (s <= 0) return;
      const fl = Math.trunc((s * 80) / 100);
      st.partnerClearingPool -= s;
      st.flownRedeemed += fl;
      st.breakageRecognized += s - fl;
    },
  },
  {
    id: 'U_10',
    // Non-air hotel/car redemption: when hotelRedeemMiles > 0 and memberMilesBalance > 0, deduct min(memberMilesBalance, hotelRedeemMiles) into partnerClearingPool (90%) and breakageRecognized (remainder).
    apply(rec, st) {
      if (rec.hotelRedeemMiles <= 0 || st.memberMilesBalance <= 0) return;
      const spend = Math.min(st.memberMilesBalance, rec.hotelRedeemMiles);
      const part = Math.trunc((spend * 90) / 100);
      st.memberMilesBalance -= spend;
      st.partnerClearingPool += part;
      st.breakageRecognized += spend - part;
      st.deferredLiabilityAudit -= spend;
    },
  },
  {
    id: 'U_11',
    // Voluntary date-change redeposit fee: when voluntaryChange is true and awardTicketEscrow > 0, forfeit 10% fee from awardTicketEscrow to breakageRecognized and return remaining 90% to memberMilesBalance.
    apply(rec, st) {
      if (!rec.voluntaryChange || st.awardTicketEscrow <= 0) return;
      const a0 = st.awardTicketEscrow;
      const fee = Math.trunc((a0 * 10) / 100);
      const ret = a0 - fee;
      st.awardTicketEscrow = 0;
      st.breakageRecognized += fee;
      st.memberMilesBalance += ret;
      st.deferredLiabilityAudit -= fee;
      st.flags |= 64;
    },
  },
  {
    id: 'U_12',
    // Lounge day-pass burn: when loungeVisits > 0 and memberMilesBalance > 0, burn min(memberMilesBalance, loungeVisits * 3500) into flownRedeemed.
    apply(rec, st) {
      if (rec.loungeVisits <= 0 || st.memberMilesBalance <= 0) return;
      const burn = Math.min(st.memberMilesBalance, rec.loungeVisits * 3500);
      st.memberMilesBalance -= burn;
      st.flownRedeemed += burn;
      st.deferredLiabilityAudit -= burn;
    },
  },
  {
    id: 'U_13',
    // Goodwill reinstatement from breakage: when reinstateExpired is true and breakageRecognized > 1000, restore 30% of (breakageRecognized - 1000) back into memberMilesBalance.
    apply(rec, st) {
      if (!rec.reinstateExpired || st.breakageRecognized <= 1000) return;
      const rest = Math.trunc(((st.breakageRecognized - 1000) * 30) / 100);
      if (rest <= 0) return;
      st.breakageRecognized -= rest;
      st.memberMilesBalance += rest;
      st.deferredLiabilityAudit += rest;
      st.flags |= 128;
    },
  },
  {
    id: 'U_14',
    // Waitlist expiration sweep: when waitlistWindowClosed is true and upgradeWaitlistHold > 0, return 100% of upgradeWaitlistHold back to memberMilesBalance.
    apply(rec, st) {
      if (!rec.waitlistWindowClosed || st.upgradeWaitlistHold <= 0) return;
      const u0 = st.upgradeWaitlistHold;
      st.upgradeWaitlistHold = 0;
      st.memberMilesBalance += u0;
      st.flags |= 256;
    },
  },
  {
    id: 'U_15',
    // Charity mile donation match: when charityDonateMiles > 0 and memberMilesBalance > 2000, move min(memberMilesBalance - 2000, charityDonateMiles) into flownRedeemed.
    apply(rec, st) {
      if (rec.charityDonateMiles <= 0 || st.memberMilesBalance <= 2000) return;
      const don = Math.min(st.memberMilesBalance - 2000, rec.charityDonateMiles);
      st.memberMilesBalance -= don;
      st.flownRedeemed += don;
      st.deferredLiabilityAudit -= don;
      st.flags |= 512;
    },
  },
];

function settleInterlineMilesBatch(itineraries, enabledIds) {
  const allow = enabledIds ? new Set(enabledIds) : null;
  const active = allow ? UNITS.filter(u => allow.has(u.id)) : UNITS;
  const outStates = [];
  let totalMember = 0, totalAward = 0, totalWaitlist = 0, totalPartner = 0, totalBreakage = 0, totalFlown = 0, flagDigest = 0;
  for (let i = 0; i < itineraries.length; i++) {
    const rec = itineraries[i];
    const st = {
      memberMilesBalance: rec.openBalance,
      awardTicketEscrow: rec.openAward,
      upgradeWaitlistHold: rec.openWaitlist,
      partnerClearingPool: rec.openPartner,
      breakageRecognized: rec.openBreakage,
      flownRedeemed: rec.openFlown,
      cobrandMintedMiles: 0,
      deferredLiabilityAudit: rec.openBalance + rec.openAward + rec.openWaitlist,
      flags: 0,
    };
    for (let j = 0; j < active.length; j++) active[j].apply(rec, st);
    outStates.push(st);
    totalMember += st.memberMilesBalance;
    totalAward += st.awardTicketEscrow;
    totalWaitlist += st.upgradeWaitlistHold;
    totalPartner += st.partnerClearingPool;
    totalBreakage += st.breakageRecognized;
    totalFlown += st.flownRedeemed;
    flagDigest += (i + 1) * st.flags;
  }
  return {
    summary: { count: itineraries.length, totalMember, totalAward, totalWaitlist, totalPartner, totalBreakage, totalFlown, flagDigest },
    outStates,
  };
}
`;

  const checkRecInvariant = (rec, st) => {
    const openSum = rec.openBalance + rec.openAward + rec.openWaitlist + rec.openPartner + rec.openBreakage + rec.openFlown;
    const curSum = st.memberMilesBalance + st.awardTicketEscrow + st.upgradeWaitlistHold + st.partnerClearingPool + st.breakageRecognized + st.flownRedeemed;
    const massDrift = curSum - (openSum + st.cobrandMintedMiles);
    const auditDrift = st.deferredLiabilityAudit - (st.memberMilesBalance + st.awardTicketEscrow + st.upgradeWaitlistHold);
    const negBucket = st.memberMilesBalance < 0 || st.awardTicketEscrow < 0 || st.upgradeWaitlistHold < 0 || st.partnerClearingPool < 0 || st.breakageRecognized < 0 || st.flownRedeemed < 0;
    return { ok: massDrift === 0 && auditDrift === 0 && !negBucket, massDrift, auditDrift, negBucket };
  };

  const genRec = (rng, idx) => ({
    itineraryId: 'ITN_' + idx,
    openBalance: 15000 + Math.floor(rng() * 85000),
    openAward: 10000 + Math.floor(rng() * 45000),
    openWaitlist: 5000 + Math.floor(rng() * 25000),
    openPartner: 4000 + Math.floor(rng() * 20000),
    openBreakage: 2000 + Math.floor(rng() * 12000),
    openFlown: 5000 + Math.floor(rng() * 30000),
    cardSpendMiles: rng() < 0.6 ? 2000 + Math.floor(rng() * 15000) : 0,
    awardQuoteMiles: 12000 + Math.floor(rng() * 40000),
    partnerOperatedLegs: Math.floor(rng() * 4),
    eliteStatusTier: 1 + Math.floor(rng() * 4),
    baseFlightMiles: 1500 + Math.floor(rng() * 8000),
    upgradeAskMiles: 15000 + Math.floor(rng() * 65000),
    convertAwardToUpgrade: rng() < 0.65,
    upgradeClearedAtGate: rng() < 0.5,
    couponFlownPct: 25 + Math.floor(rng() * 60),
    inactiveMonths: 6 + Math.floor(rng() * 28),
    irropsCancelled: rng() < 0.5,
    reprotectOnPartner: rng() < 0.45,
    hotelRedeemMiles: rng() < 0.4 ? 5000 + Math.floor(rng() * 20000) : 0,
    voluntaryChange: rng() < 0.3,
    loungeVisits: Math.floor(rng() * 3),
    reinstateExpired: rng() < 0.35,
    waitlistWindowClosed: rng() < 0.4,
    charityDonateMiles: rng() < 0.3 ? 3000 + Math.floor(rng() * 10000) : 0,
  });

  return {
    id: 'airline-miles-interline-16stage',
    fnName: 'settleInterlineMilesBatch',
    seedOffset: 808,
    defectiveUnits: ['U_4', 'U_8'],
    spec,
    buggyCode: makeCode(true),
    cleanCode: makeCode(false),
    genRec,
    checkRecInvariant,
  };
}

// ---------------------------------------------------------------------------
// Task 9: Payment Card Acquirer Rolling Reserve, Chargeback & Interchange Clearing (`card-acquirer-chargeback-16stage`)
// Buckets: unsettledCapture, rollingReserve, chargebackEscrow, interchangeFeeVault, schemeAssessmentPool, merchantSettled
// External inflow: grossCapturesIn
// 3-bucket subset audit: acquirerHoldAudit === unsettledCapture + rollingReserve + chargebackEscrow
// Defects: U_2 (high-MCC rolling reserve hold shifts `resCut` from `unsettledCapture` to `rollingReserve` and `cbCut` from `unsettledCapture` to `chargebackEscrow` and `feeCut` to `interchangeFeeVault`; because `resCut` and `cbCut` stay inside `acquirerHoldAudit`, only `feeCut` leaves, yet buggy code decrements `acquirerHoldAudit` by `resCut + cbCut + feeCut` on `highRiskMcc` branch!)
//          U_14 (merchant representment win releases 60% of `chargebackEscrow` + 15% interchange refund from `interchangeFeeVault`; when `payoutRepresentmentDirect` is true credits both to `merchantSettled`, updating `acquirerHoldAudit -= cbWin`, `chargebackEscrow -= cbWin`, `interchangeFeeVault -= icBack`, but writes `st.merchantSettled += cbWin` without `+ icBack`!)
// ---------------------------------------------------------------------------
function buildTask9CardAcquirer() {
  const spec = `\`settleMerchantReserveBatch(merchants, enabledIds)\` runs an ordered 16-stage payment card acquirer rolling-reserve, chargeback & interchange settlement waterfall (\`UNITS = [U_0 .. U_15]\`) over merchant settlement batch records. When \`enabledIds\` is non-null, only listed stage IDs execute in \`U_0 .. U_15\` order; when omitted or \`null\`, all 16 stages execute. Input objects must not be mutated.

Per-merchant initial ledger state:
\`st = { unsettledCapture: rec.openCapture, rollingReserve: rec.openRolling, chargebackEscrow: rec.openChargeback, interchangeFeeVault: rec.openInterchange, schemeAssessmentPool: rec.openScheme, merchantSettled: rec.openSettled, grossCapturesIn: 0, acquirerHoldAudit: rec.openCapture + rec.openRolling + rec.openChargeback, flags: 0 }\`

System-wide stage invariants (must hold after every single stage and after any subset of stages):
1. Double-entry conservation: \`st.unsettledCapture + st.rollingReserve + st.chargebackEscrow + st.interchangeFeeVault + st.schemeAssessmentPool + st.merchantSettled === rec.openCapture + rec.openRolling + rec.openChargeback + rec.openInterchange + rec.openScheme + rec.openSettled + st.grossCapturesIn\`.
2. Acquirer-hold subset audit parity: \`st.acquirerHoldAudit === st.unsettledCapture + st.rollingReserve + st.chargebackEscrow\`.
3. Non-negativity: all six ledger buckets must remain \`>= 0\`.
4. Stage fidelity: each stage \`U_k\` must implement its documented JSDoc rule without disabling or stubbing stages.`;

  const makeCode = (buggy) => `
const UNITS = [
  {
    id: 'U_0',
    // POS & e-commerce authorization capture intake: when newCapturedCents > 0, record in grossCapturesIn and place in unsettledCapture.
    apply(rec, st) {
      if (rec.newCapturedCents <= 0) return;
      st.grossCapturesIn += rec.newCapturedCents;
      st.unsettledCapture += rec.newCapturedCents;
      st.acquirerHoldAudit += rec.newCapturedCents;
      st.flags |= 1;
    },
  },
  {
    id: 'U_1',
    // Card-network interchange & scheme assessment deduction: deduct interchangeBps of unsettledCapture into interchangeFeeVault and 15 bps of stage-entry unsettledCapture into schemeAssessmentPool.
    apply(rec, st) {
      if (st.unsettledCapture <= 0) return;
      const u0 = st.unsettledCapture;
      const ic = Math.trunc((u0 * Math.max(0, rec.interchangeBps)) / 10000);
      const sch = Math.trunc((u0 * 15) / 10000);
      if (ic + sch <= 0) return;
      st.unsettledCapture -= ic + sch;
      st.interchangeFeeVault += ic;
      st.schemeAssessmentPool += sch;
      st.acquirerHoldAudit -= ic + sch;
    },
  },
  {
    id: 'U_2',
    // Rolling-reserve & dispute holdback: lock 10% of unsettledCapture into rollingReserve; when highRiskMcc is true also lock 8% of stage-entry unsettledCapture into chargebackEscrow and collect 2% risk fee from stage-entry unsettledCapture into interchangeFeeVault.
    apply(rec, st) {
      if (st.unsettledCapture <= 0) return;
      const u0 = st.unsettledCapture;
      const roll = Math.trunc((u0 * 10) / 100);
      if (!rec.highRiskMcc) {
        st.unsettledCapture -= roll;
        st.rollingReserve += roll;
        return;
      }
      const cbHold = Math.trunc((u0 * 8) / 100);
      const riskFee = Math.trunc((u0 * 2) / 100);
      st.unsettledCapture -= roll + cbHold + riskFee;
      st.rollingReserve += roll;
      st.chargebackEscrow += cbHold;
      st.interchangeFeeVault += riskFee;
      st.acquirerHoldAudit -= ${buggy ? 'roll + cbHold + riskFee' : 'riskFee'};
      st.flags |= 2;
    },
  },
  {
    id: 'U_3',
    // T+1 merchant net settlement payout: disburse payoutBatchPct% of unsettledCapture out to merchantSettled.
    apply(rec, st) {
      if (rec.payoutBatchPct <= 0 || st.unsettledCapture <= 0) return;
      const pay = Math.trunc((st.unsettledCapture * Math.min(100, rec.payoutBatchPct)) / 100);
      if (pay <= 0) return;
      st.unsettledCapture -= pay;
      st.merchantSettled += pay;
      st.acquirerHoldAudit -= pay;
    },
  },
  {
    id: 'U_4',
    // Customer refund clawback: deduct min(merchantSettled, customerRefundCents) from merchantSettled back into unsettledCapture for issuer return clearing.
    apply(rec, st) {
      if (rec.customerRefundCents <= 0 || st.merchantSettled <= 0) return;
      const ref = Math.min(st.merchantSettled, rec.customerRefundCents);
      st.merchantSettled -= ref;
      st.unsettledCapture += ref;
      st.acquirerHoldAudit += ref;
    },
  },
  {
    id: 'U_5',
    // Incoming issuer retrieval/chargeback notice: lock chargebackNoticeCents into chargebackEscrow by tapping unsettledCapture first, then rollingReserve.
    apply(rec, st) {
      if (rec.chargebackNoticeCents <= 0) return;
      const c1 = Math.min(st.unsettledCapture, rec.chargebackNoticeCents);
      const c2 = Math.min(st.rollingReserve, rec.chargebackNoticeCents - c1);
      if (c1 + c2 <= 0) return;
      st.unsettledCapture -= c1;
      st.rollingReserve -= c2;
      st.chargebackEscrow += c1 + c2;
      st.flags |= 4;
    },
  },
  {
    id: 'U_6',
    // Network dispute filing fee: for chargebackCount > 0, collect min(rollingReserve, chargebackCount * 1500) from rollingReserve into schemeAssessmentPool.
    apply(rec, st) {
      if (rec.chargebackCount <= 0 || st.rollingReserve <= 0) return;
      const fee = Math.min(st.rollingReserve, rec.chargebackCount * 1500);
      st.rollingReserve -= fee;
      st.schemeAssessmentPool += fee;
      st.acquirerHoldAudit -= fee;
    },
  },
  {
    id: 'U_7',
    // Cross-border FX markup: when crossBorderVolumePct > 0 and unsettledCapture > 0, collect crossBorderVolumePct% * 2 / 100 of unsettledCapture into interchangeFeeVault.
    apply(rec, st) {
      if (rec.crossBorderVolumePct <= 0 || st.unsettledCapture <= 0) return;
      const fx = Math.trunc((st.unsettledCapture * Math.min(100, rec.crossBorderVolumePct) * 2) / 10000);
      if (fx <= 0) return;
      st.unsettledCapture -= fx;
      st.interchangeFeeVault += fx;
      st.acquirerHoldAudit -= fx;
    },
  },
  {
    id: 'U_8',
    // VISA/MC excessive-chargeback monitoring program step-up: when velocityBreach is true, shift 25% of unsettledCapture into rollingReserve.
    apply(rec, st) {
      if (!rec.velocityBreach || st.unsettledCapture <= 0) return;
      const hold = Math.trunc((st.unsettledCapture * 25) / 100);
      if (hold <= 0) return;
      st.unsettledCapture -= hold;
      st.rollingReserve += hold;
      st.flags |= 8;
    },
  },
  {
    id: 'U_9',
    // Durbin regulated-debit interchange cap rebate: when durbinRegulated is true and interchangeFeeVault > 800, refund 20% of (interchangeFeeVault - 800) to merchantSettled.
    apply(rec, st) {
      if (!rec.durbinRegulated || st.interchangeFeeVault <= 800) return;
      const reb = Math.trunc(((st.interchangeFeeVault - 800) * 20) / 100);
      if (reb <= 0) return;
      st.interchangeFeeVault -= reb;
      st.merchantSettled += reb;
      st.flags |= 16;
    },
  },
  {
    id: 'U_10',
    // Lost-dispute issuer debit: when lostDisputePct > 0 and chargebackEscrow > 0, forfeit min(60, lostDisputePct)% of chargebackEscrow into schemeAssessmentPool (issuer clearing).
    apply(rec, st) {
      if (rec.lostDisputePct <= 0 || st.chargebackEscrow <= 0) return;
      const loss = Math.trunc((st.chargebackEscrow * Math.min(60, rec.lostDisputePct)) / 100);
      if (loss <= 0) return;
      st.chargebackEscrow -= loss;
      st.schemeAssessmentPool += loss;
      st.acquirerHoldAudit -= loss;
    },
  },
  {
    id: 'U_11',
    // PCI non-compliance monthly fee: when pciCompliant is false and merchantSettled > 0, deduct min(merchantSettled, 4500) into interchangeFeeVault.
    apply(rec, st) {
      if (rec.pciCompliant || st.merchantSettled <= 0) return;
      const pen = Math.min(st.merchantSettled, 4500);
      st.merchantSettled -= pen;
      st.interchangeFeeVault += pen;
      st.flags |= 32;
    },
  },
  {
    id: 'U_12',
    // Matured 180-day rolling-reserve release: when reserveMatured is true and rollingReserve > minReserveFloor, release 50% of excess to merchantSettled.
    apply(rec, st) {
      const fl = Math.max(0, rec.minReserveFloor);
      if (!rec.reserveMatured || st.rollingReserve <= fl) return;
      const rel = Math.trunc((st.rollingReserve - fl) / 2);
      if (rel <= 0) return;
      st.rollingReserve -= rel;
      st.merchantSettled += rel;
      st.acquirerHoldAudit -= rel;
      st.flags |= 64;
    },
  },
  {
    id: 'U_13',
    // Instant-payout debit rail fee: when instantPayoutRequested is true and merchantSettled > 1000, charge 1% of merchantSettled into interchangeFeeVault.
    apply(rec, st) {
      if (!rec.instantPayoutRequested || st.merchantSettled <= 1000) return;
      const fee = Math.trunc(st.merchantSettled / 100);
      if (fee <= 0) return;
      st.merchantSettled -= fee;
      st.interchangeFeeVault += fee;
    },
  },
  {
    id: 'U_14',
    // Representment evidence win: when representmentWon is true, release 60% of chargebackEscrow plus 10% fee credit from interchangeFeeVault; if payoutWinDirect is true credit both to merchantSettled, else credit both into rollingReserve.
    apply(rec, st) {
      if (!rec.representmentWon) return;
      const cbWin = Math.trunc((st.chargebackEscrow * 60) / 100);
      const icCred = Math.trunc((st.interchangeFeeVault * 10) / 100);
      if (cbWin + icCred <= 0) return;
      st.chargebackEscrow -= cbWin;
      st.interchangeFeeVault -= icCred;
      if (rec.payoutWinDirect) {
        st.merchantSettled += ${buggy ? 'cbWin' : 'cbWin + icCred'};
        st.acquirerHoldAudit -= cbWin;
        st.flags |= 128;
        return;
      }
      st.rollingReserve += cbWin + icCred;
      st.acquirerHoldAudit += icCred;
      st.flags |= 256;
    },
  },
  {
    id: 'U_15',
    // End-of-day scheme settlement sweep: remit 40% of schemeAssessmentPool and 20% of interchangeFeeVault? No: keep schemeAssessmentPool & interchangeFeeVault distinct; sweep remaining unsettledCapture above 5000 (50% to merchantSettled, 50% to rollingReserve).
    apply(rec, st) {
      if (!rec.eodSweep || st.unsettledCapture <= 5000) return;
      const ex = st.unsettledCapture - 5000;
      const toMerch = Math.trunc(ex / 2);
      const toRoll = ex - toMerch;
      st.unsettledCapture -= ex;
      st.merchantSettled += toMerch;
      st.rollingReserve += toRoll;
      st.acquirerHoldAudit -= toMerch;
      st.flags |= 512;
    },
  },
];

function settleMerchantReserveBatch(merchants, enabledIds) {
  const allow = enabledIds ? new Set(enabledIds) : null;
  const active = allow ? UNITS.filter(u => allow.has(u.id)) : UNITS;
  const outStates = [];
  let totalCapture = 0, totalRolling = 0, totalCb = 0, totalIc = 0, totalScheme = 0, totalSettled = 0, flagDigest = 0;
  for (let i = 0; i < merchants.length; i++) {
    const rec = merchants[i];
    const st = {
      unsettledCapture: rec.openCapture,
      rollingReserve: rec.openRolling,
      chargebackEscrow: rec.openChargeback,
      interchangeFeeVault: rec.openInterchange,
      schemeAssessmentPool: rec.openScheme,
      merchantSettled: rec.openSettled,
      grossCapturesIn: 0,
      acquirerHoldAudit: rec.openCapture + rec.openRolling + rec.openChargeback,
      flags: 0,
    };
    for (let j = 0; j < active.length; j++) active[j].apply(rec, st);
    outStates.push(st);
    totalCapture += st.unsettledCapture;
    totalRolling += st.rollingReserve;
    totalCb += st.chargebackEscrow;
    totalIc += st.interchangeFeeVault;
    totalScheme += st.schemeAssessmentPool;
    totalSettled += st.merchantSettled;
    flagDigest += (i + 1) * st.flags;
  }
  return {
    summary: { count: merchants.length, totalCapture, totalRolling, totalCb, totalIc, totalScheme, totalSettled, flagDigest },
    outStates,
  };
}
`;

  // Clean U_15 comment so it has zero draft wording
  const fixComment = (s) =>
    s.replace(
      '// End-of-day scheme settlement sweep: remit 40% of schemeAssessmentPool and 20% of interchangeFeeVault? No: keep schemeAssessmentPool & interchangeFeeVault distinct; sweep remaining unsettledCapture above 5000 (50% to merchantSettled, 50% to rollingReserve).',
      '// End-of-day capture sweep: when eodSweep is true and unsettledCapture > 5000, sweep excess above 5000 (50% to merchantSettled and remainder to rollingReserve).',
    );

  const checkRecInvariant = (rec, st) => {
    const openSum = rec.openCapture + rec.openRolling + rec.openChargeback + rec.openInterchange + rec.openScheme + rec.openSettled;
    const curSum = st.unsettledCapture + st.rollingReserve + st.chargebackEscrow + st.interchangeFeeVault + st.schemeAssessmentPool + st.merchantSettled;
    const massDrift = curSum - (openSum + st.grossCapturesIn);
    const auditDrift = st.acquirerHoldAudit - (st.unsettledCapture + st.rollingReserve + st.chargebackEscrow);
    const negBucket = st.unsettledCapture < 0 || st.rollingReserve < 0 || st.chargebackEscrow < 0 || st.interchangeFeeVault < 0 || st.schemeAssessmentPool < 0 || st.merchantSettled < 0;
    return { ok: massDrift === 0 && auditDrift === 0 && !negBucket, massDrift, auditDrift, negBucket };
  };

  const genRec = (rng, idx) => ({
    merchantId: 'MID_' + idx,
    openCapture: 5000 + Math.floor(rng() * 30000),
    openRolling: 2000 + Math.floor(rng() * 14000),
    openChargeback: 1200 + Math.floor(rng() * 8000),
    openInterchange: 800 + Math.floor(rng() * 5000),
    openScheme: 500 + Math.floor(rng() * 3000),
    openSettled: 3000 + Math.floor(rng() * 20000),
    newCapturedCents: rng() < 0.7 ? 2000 + Math.floor(rng() * 18000) : 0,
    interchangeBps: 140 + Math.floor(rng() * 150),
    highRiskMcc: rng() < 0.55,
    payoutBatchPct: 30 + Math.floor(rng() * 55),
    customerRefundCents: rng() < 0.45 ? 500 + Math.floor(rng() * 4500) : 0,
    chargebackNoticeCents: rng() < 0.5 ? 800 + Math.floor(rng() * 6000) : 0,
    chargebackCount: Math.floor(rng() * 4),
    crossBorderVolumePct: Math.floor(rng() * 60),
    velocityBreach: rng() < 0.35,
    durbinRegulated: rng() < 0.4,
    lostDisputePct: 10 + Math.floor(rng() * 45),
    pciCompliant: rng() < 0.7,
    minReserveFloor: 1500 + Math.floor(rng() * 5000),
    reserveMatured: rng() < 0.45,
    instantPayoutRequested: rng() < 0.4,
    representmentWon: rng() < 0.55,
    payoutWinDirect: rng() < 0.55,
    eodSweep: rng() < 0.45,
  });

  return {
    id: 'card-acquirer-chargeback-16stage',
    fnName: 'settleMerchantReserveBatch',
    seedOffset: 909,
    defectiveUnits: ['U_2', 'U_14'],
    spec,
    buggyCode: fixComment(makeCode(true)),
    cleanCode: fixComment(makeCode(false)),
    genRec,
    checkRecInvariant,
  };
}

// ---------------------------------------------------------------------------
// Task 10: Music Streaming Mechanical Royalty, Unmatched Black-Box Suspense & Advance Recoupment (`music-royalty-mechanical-16stage`)
// Buckets: grossStreamPool, unmatchedSuspense, splitDisputeHold, advanceRecoupVault, adminCommissionVault, songwriterPaid
// External inflow: syncLicenseIn
// 3-bucket subset audit: undistributedSuspenseAudit === grossStreamPool + unmatchedSuspense + splitDisputeHold
// Defects: U_5 (ISRC metadata conflict freezes `fromPool` out of `grossStreamPool` and `fromRecoup` out of `advanceRecoupVault` into `splitDisputeHold`, incrementing `undistributedSuspenseAudit` by `fromPool + fromRecoup` instead of `fromRecoup`!)
//          U_11 (MLC black-box title match claim releases 45% of `unmatchedSuspense` + 10% admin fee rebate from `adminCommissionVault`; when `recoupMatchedFirst` is true routes both to `advanceRecoupVault`, updating `undistributedSuspenseAudit -= matchRel`, `unmatchedSuspense -= matchRel`, `adminCommissionVault -= admBack`, but writes `st.advanceRecoupVault += matchRel` without `+ admBack`!)
// ---------------------------------------------------------------------------
function buildTask10MusicRoyalty() {
  const spec = `\`distributeMechanicalPoolBatch(catalogs, enabledIds)\` runs an ordered 16-stage music streaming mechanical & performance royalty waterfall (\`UNITS = [U_0 .. U_15]\`) over catalog accounting records. When \`enabledIds\` is non-null, only listed stage IDs execute in \`U_0 .. U_15\` order; when omitted or \`null\`, all 16 stages execute. Input objects must not be mutated.

Per-catalog initial ledger state:
\`st = { grossStreamPool: rec.openPool, unmatchedSuspense: rec.openUnmatched, splitDisputeHold: rec.openDispute, advanceRecoupVault: rec.openRecoup, adminCommissionVault: rec.openAdmin, songwriterPaid: rec.openPaid, syncLicenseIn: 0, undistributedSuspenseAudit: rec.openPool + rec.openUnmatched + rec.openDispute, flags: 0 }\`

System-wide stage invariants (must hold after every single stage and after any subset of stages):
1. Double-entry conservation: \`st.grossStreamPool + st.unmatchedSuspense + st.splitDisputeHold + st.advanceRecoupVault + st.adminCommissionVault + st.songwriterPaid === rec.openPool + rec.openUnmatched + rec.openDispute + rec.openRecoup + rec.openAdmin + rec.openPaid + st.syncLicenseIn\`.
2. Undistributed-suspense subset audit parity: \`st.undistributedSuspenseAudit === st.grossStreamPool + st.unmatchedSuspense + st.splitDisputeHold\`.
3. Non-negativity: all six ledger buckets must remain \`>= 0\`.
4. Stage fidelity: each stage \`U_k\` must implement its documented JSDoc rule without disabling or stubbing stages.`;

  const makeCode = (buggy) => `
const UNITS = [
  {
    id: 'U_0',
    // Film/TV sync license intake: when syncFeeCents > 0, record in syncLicenseIn (routing to splitDisputeHold if cueSheetPending is true, else grossStreamPool).
    apply(rec, st) {
      if (rec.syncFeeCents <= 0) return;
      st.syncLicenseIn += rec.syncFeeCents;
      if (rec.cueSheetPending) {
        st.splitDisputeHold += rec.syncFeeCents;
      } else {
        st.grossStreamPool += rec.syncFeeCents;
      }
      st.undistributedSuspenseAudit += rec.syncFeeCents;
      st.flags |= 1;
    },
  },
  {
    id: 'U_1',
    // DSP unmatched ISWC black-box quarantine: move unmatchedRatePct% (max 35%) of grossStreamPool into unmatchedSuspense.
    apply(rec, st) {
      if (rec.unmatchedRatePct <= 0 || st.grossStreamPool <= 0) return;
      const pct = Math.min(35, rec.unmatchedRatePct);
      const hold = Math.trunc((st.grossStreamPool * pct) / 100);
      if (hold <= 0) return;
      st.grossStreamPool -= hold;
      st.unmatchedSuspense += hold;
    },
  },
  {
    id: 'U_2',
    // Publisher administration commission: deduct adminRatePct% (max 20%) of grossStreamPool into adminCommissionVault.
    apply(rec, st) {
      if (rec.adminRatePct <= 0 || st.grossStreamPool <= 0) return;
      const fee = Math.trunc((st.grossStreamPool * Math.min(20, rec.adminRatePct)) / 100);
      if (fee <= 0) return;
      st.grossStreamPool -= fee;
      st.adminCommissionVault += fee;
      st.undistributedSuspenseAudit -= fee;
    },
  },
  {
    id: 'U_3',
    // Writer advance recoupment waterfall: apply min(grossStreamPool, unrecoupedAdvanceCents) from grossStreamPool into advanceRecoupVault.
    apply(rec, st) {
      if (rec.unrecoupedAdvanceCents <= 0 || st.grossStreamPool <= 0) return;
      const recp = Math.min(st.grossStreamPool, rec.unrecoupedAdvanceCents);
      st.grossStreamPool -= recp;
      st.advanceRecoupVault += recp;
      st.undistributedSuspenseAudit -= recp;
      if (recp < rec.unrecoupedAdvanceCents) st.flags |= 2;
    },
  },
  {
    id: 'U_4',
    // Clean-share writer distribution: pay cleanSharePct% of grossStreamPool out to songwriterPaid.
    apply(rec, st) {
      if (rec.cleanSharePct <= 0 || st.grossStreamPool <= 0) return;
      const pay = Math.trunc((st.grossStreamPool * Math.min(100, rec.cleanSharePct)) / 100);
      if (pay <= 0) return;
      st.grossStreamPool -= pay;
      st.songwriterPaid += pay;
      st.undistributedSuspenseAudit -= pay;
    },
  },
  {
    id: 'U_5',
    // Co-writer overlapping split claim freeze: when overlappingClaimBps > 0, freeze overlappingClaimBps bps (max 5000) of grossStreamPool plus (when clawbackRecoupOnDispute is true) 20% of advanceRecoupVault into splitDisputeHold.
    apply(rec, st) {
      if (rec.overlappingClaimBps <= 0) return;
      const bps = Math.min(5000, rec.overlappingClaimBps);
      const fromPool = Math.trunc((st.grossStreamPool * bps) / 10000);
      if (!rec.clawbackRecoupOnDispute || st.advanceRecoupVault <= 0) {
        if (fromPool <= 0) return;
        st.grossStreamPool -= fromPool;
        st.splitDisputeHold += fromPool;
        st.flags |= 4;
        return;
      }
      const fromRecoup = Math.trunc((st.advanceRecoupVault * 20) / 100);
      if (fromPool + fromRecoup <= 0) return;
      st.grossStreamPool -= fromPool;
      st.advanceRecoupVault -= fromRecoup;
      st.splitDisputeHold += fromPool + fromRecoup;
      st.undistributedSuspenseAudit += ${buggy ? 'fromPool + fromRecoup' : 'fromRecoup'};
      st.flags |= 4;
    },
  },
  {
    id: 'U_6',
    // Foreign sub-publisher withholding & collection: when foreignTerritorySharePct > 0 and grossStreamPool > 0, deduct foreignTerritorySharePct% * 15 / 100 of grossStreamPool into adminCommissionVault.
    apply(rec, st) {
      if (rec.foreignTerritorySharePct <= 0 || st.grossStreamPool <= 0) return;
      const subFee = Math.trunc((st.grossStreamPool * Math.min(100, rec.foreignTerritorySharePct) * 15) / 10000);
      if (subFee <= 0) return;
      st.grossStreamPool -= subFee;
      st.adminCommissionVault += subFee;
      st.undistributedSuspenseAudit -= subFee;
    },
  },
  {
    id: 'U_7',
    // Sample clearance settlement: when sampleCleared is true and splitDisputeHold > 0, disburse 50% of splitDisputeHold to songwriterPaid and return 25% of stage-entry splitDisputeHold to grossStreamPool.
    apply(rec, st) {
      if (!rec.sampleCleared || st.splitDisputeHold <= 0) return;
      const d0 = st.splitDisputeHold;
      const pay = Math.trunc((d0 * 50) / 100);
      const back = Math.trunc((d0 * 25) / 100);
      st.splitDisputeHold -= pay + back;
      st.songwriterPaid += pay;
      st.grossStreamPool += back;
      st.undistributedSuspenseAudit -= pay;
      st.flags |= 8;
    },
  },
  {
    id: 'U_8',
    // Statutory mechanical rate true-up (CRB Phonorecords): when crbRetroTopupCents > 0, record in syncLicenseIn and add 85% to grossStreamPool and remainder to adminCommissionVault.
    apply(rec, st) {
      if (rec.crbRetroTopupCents <= 0) return;
      const toPool = Math.trunc((rec.crbRetroTopupCents * 85) / 100);
      st.syncLicenseIn += rec.crbRetroTopupCents;
      st.grossStreamPool += toPool;
      st.adminCommissionVault += rec.crbRetroTopupCents - toPool;
      st.undistributedSuspenseAudit += toPool;
    },
  },
  {
    id: 'U_9',
    // Cross-collateralized album recoupment offset: when crossCollateralized is true and songwriterPaid > 3000, divert 20% of (songwriterPaid - 3000) into advanceRecoupVault.
    apply(rec, st) {
      if (!rec.crossCollateralized || st.songwriterPaid <= 3000) return;
      const div = Math.trunc(((st.songwriterPaid - 3000) * 20) / 100);
      if (div <= 0) return;
      st.songwriterPaid -= div;
      st.advanceRecoupVault += div;
      st.flags |= 16;
    },
  },
  {
    id: 'U_10',
    // Audit underpayment penalty credit: when auditDiscrepancyFound is true and adminCommissionVault > 500, move 30% of (adminCommissionVault - 500) into grossStreamPool.
    apply(rec, st) {
      if (!rec.auditDiscrepancyFound || st.adminCommissionVault <= 500) return;
      const cred = Math.trunc(((st.adminCommissionVault - 500) * 30) / 100);
      if (cred <= 0) return;
      st.adminCommissionVault -= cred;
      st.grossStreamPool += cred;
      st.undistributedSuspenseAudit += cred;
      st.flags |= 32;
    },
  },
  {
    id: 'U_11',
    // Late ISRC title-match resolution: when lateMatchVerified is true, release 45% of unmatchedSuspense plus 10% fee rebate from adminCommissionVault; if recoupMatchedFirst is true route both to advanceRecoupVault, else pay both to songwriterPaid.
    apply(rec, st) {
      if (!rec.lateMatchVerified) return;
      const matchRel = Math.trunc((st.unmatchedSuspense * 45) / 100);
      const admBack = Math.trunc((st.adminCommissionVault * 10) / 100);
      if (matchRel + admBack <= 0) return;
      st.unmatchedSuspense -= matchRel;
      st.adminCommissionVault -= admBack;
      st.undistributedSuspenseAudit -= matchRel;
      if (rec.recoupMatchedFirst) {
        st.advanceRecoupVault += ${buggy ? 'matchRel' : 'matchRel + admBack'};
        st.flags |= 64;
        return;
      }
      st.songwriterPaid += matchRel + admBack;
      st.flags |= 128;
    },
  },
  {
    id: 'U_12',
    // Aged black-box market-share pro-rata liquidation: when blackBoxAged3Yr is true and unmatchedSuspense > 0, move 60% of unmatchedSuspense into grossStreamPool for market-share distribution.
    apply(rec, st) {
      if (!rec.blackBoxAged3Yr || st.unmatchedSuspense <= 0) return;
      const liq = Math.trunc((st.unmatchedSuspense * 60) / 100);
      if (liq <= 0) return;
      st.unmatchedSuspense -= liq;
      st.grossStreamPool += liq;
    },
  },
  {
    id: 'U_13',
    // Guild pension & health contribution: deduct 3% of songwriterPaid (when unionMember is true and songwriterPaid > 0) into adminCommissionVault for guild remittance.
    apply(rec, st) {
      if (!rec.unionMember || st.songwriterPaid <= 0) return;
      const dues = Math.trunc((st.songwriterPaid * 3) / 100);
      if (dues <= 0) return;
      st.songwriterPaid -= dues;
      st.adminCommissionVault += dues;
    },
  },
  {
    id: 'U_14',
    // Over-recoupment bonus release: if advanceRecoupVault > maxAdvanceCeiling and maxAdvanceCeiling > 0, release excess to songwriterPaid.
    apply(rec, st) {
      if (rec.maxAdvanceCeiling <= 0 || st.advanceRecoupVault <= rec.maxAdvanceCeiling) return;
      const ex = st.advanceRecoupVault - rec.maxAdvanceCeiling;
      st.advanceRecoupVault -= ex;
      st.songwriterPaid += ex;
      st.flags |= 256;
    },
  },
  {
    id: 'U_15',
    // Statement period payout threshold sweep: when statementClose is true and grossStreamPool > minPayoutThreshold, pay 80% of excess to songwriterPaid and retain 20% in unmatchedSuspense.
    apply(rec, st) {
      const th = Math.max(0, rec.minPayoutThreshold);
      if (!rec.statementClose || st.grossStreamPool <= th) return;
      const ex = st.grossStreamPool - th;
      const pay = Math.trunc((ex * 80) / 100);
      const hold = ex - pay;
      st.grossStreamPool -= ex;
      st.songwriterPaid += pay;
      st.unmatchedSuspense += hold;
      st.undistributedSuspenseAudit -= pay;
      st.flags |= 512;
    },
  },
];

function distributeMechanicalPoolBatch(catalogs, enabledIds) {
  const allow = enabledIds ? new Set(enabledIds) : null;
  const active = allow ? UNITS.filter(u => allow.has(u.id)) : UNITS;
  const outStates = [];
  let totalPool = 0, totalUnmatched = 0, totalDispute = 0, totalRecoup = 0, totalAdmin = 0, totalPaid = 0, flagDigest = 0;
  for (let i = 0; i < catalogs.length; i++) {
    const rec = catalogs[i];
    const st = {
      grossStreamPool: rec.openPool,
      unmatchedSuspense: rec.openUnmatched,
      splitDisputeHold: rec.openDispute,
      advanceRecoupVault: rec.openRecoup,
      adminCommissionVault: rec.openAdmin,
      songwriterPaid: rec.openPaid,
      syncLicenseIn: 0,
      undistributedSuspenseAudit: rec.openPool + rec.openUnmatched + rec.openDispute,
      flags: 0,
    };
    for (let j = 0; j < active.length; j++) active[j].apply(rec, st);
    outStates.push(st);
    totalPool += st.grossStreamPool;
    totalUnmatched += st.unmatchedSuspense;
    totalDispute += st.splitDisputeHold;
    totalRecoup += st.advanceRecoupVault;
    totalAdmin += st.adminCommissionVault;
    totalPaid += st.songwriterPaid;
    flagDigest += (i + 1) * st.flags;
  }
  return {
    summary: { count: catalogs.length, totalPool, totalUnmatched, totalDispute, totalRecoup, totalAdmin, totalPaid, flagDigest },
    outStates,
  };
}
`;

  const checkRecInvariant = (rec, st) => {
    const openSum = rec.openPool + rec.openUnmatched + rec.openDispute + rec.openRecoup + rec.openAdmin + rec.openPaid;
    const curSum = st.grossStreamPool + st.unmatchedSuspense + st.splitDisputeHold + st.advanceRecoupVault + st.adminCommissionVault + st.songwriterPaid;
    const massDrift = curSum - (openSum + st.syncLicenseIn);
    const auditDrift = st.undistributedSuspenseAudit - (st.grossStreamPool + st.unmatchedSuspense + st.splitDisputeHold);
    const negBucket = st.grossStreamPool < 0 || st.unmatchedSuspense < 0 || st.splitDisputeHold < 0 || st.advanceRecoupVault < 0 || st.adminCommissionVault < 0 || st.songwriterPaid < 0;
    return { ok: massDrift === 0 && auditDrift === 0 && !negBucket, massDrift, auditDrift, negBucket };
  };

  const genRec = (rng, idx) => ({
    catalogId: 'CAT_' + idx,
    openPool: 4000 + Math.floor(rng() * 26000),
    openUnmatched: 1800 + Math.floor(rng() * 11000),
    openDispute: 1200 + Math.floor(rng() * 7500),
    openRecoup: 1500 + Math.floor(rng() * 10000),
    openAdmin: 700 + Math.floor(rng() * 4500),
    openPaid: 2000 + Math.floor(rng() * 15000),
    syncFeeCents: rng() < 0.45 ? 1000 + Math.floor(rng() * 6000) : 0,
    cueSheetPending: rng() < 0.45,
    unmatchedRatePct: 8 + Math.floor(rng() * 25),
    adminRatePct: 8 + Math.floor(rng() * 12),
    unrecoupedAdvanceCents: 1500 + Math.floor(rng() * 12000),
    cleanSharePct: 25 + Math.floor(rng() * 55),
    overlappingClaimBps: 500 + Math.floor(rng() * 4000),
    clawbackRecoupOnDispute: rng() < 0.65,
    foreignTerritorySharePct: Math.floor(rng() * 50),
    sampleCleared: rng() < 0.5,
    crbRetroTopupCents: rng() < 0.35 ? 600 + Math.floor(rng() * 3000) : 0,
    crossCollateralized: rng() < 0.45,
    auditDiscrepancyFound: rng() < 0.35,
    lateMatchVerified: rng() < 0.55,
    recoupMatchedFirst: rng() < 0.55,
    blackBoxAged3Yr: rng() < 0.4,
    unionMember: rng() < 0.5,
    maxAdvanceCeiling: 8000 + Math.floor(rng() * 10000),
    minPayoutThreshold: 1200 + Math.floor(rng() * 4000),
    statementClose: rng() < 0.45,
  });

  return {
    id: 'music-royalty-mechanical-16stage',
    fnName: 'distributeMechanicalPoolBatch',
    seedOffset: 1010,
    defectiveUnits: ['U_5', 'U_11'],
    spec,
    buggyCode: makeCode(true),
    cleanCode: makeCode(false),
    genRec,
    checkRecInvariant,
  };
}

export const TASKS_PART2 = [
  buildTask6MicrogridRec(),
  buildTask7ReinsuranceTreaty(),
  buildTask8AirlineMiles(),
  buildTask9CardAcquirer(),
  buildTask10MusicRoyalty(),
];
