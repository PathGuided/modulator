// Tasks 6-10 for latent-state-provenance: 185-235 line multi-helper legacy modules
// with ZERO per-method operational spec bullets (overview + top-level INV-1/INV-2 only),
// passing smoke tests, 26-step integration workload (nu >= 10), and step-t* band-aid decoys.
// Strictly disjoint from calibration domains (Airline Miles & Pharma Cold-Chain).

const TREATY_ORACLE = `function createCatTreatyLedger(seedPool) {
  let poolCapital = seedPool;
  let claimsDisbursed = 0;
  let commutationFees = 0;
  const cedants = new Map();
  const treaties = new Map();
  const binderMap = new Map();

  function _getCedant(cid) {
    if (!cedants.has(cid)) {
      cedants.set(cid, { cashCollateral: 0, locCredit: 0, openTreaties: 0 });
    }
    return cedants.get(cid);
  }

  function _lockTreatyCollateral(ced, limitAmt) {
    const locBacked = Math.min(ced.locCredit, Math.floor(limitAmt * 0.6));
    const cashBacked = limitAmt - locBacked;
    if (ced.cashCollateral < cashBacked) return null;
    ced.locCredit -= locBacked;
    ced.cashCollateral -= cashBacked;
    return { locBacked, cashBacked };
  }

  function _processLossDraw(tr, lossAmt) {
    const holdback = Math.floor((lossAmt * tr.holdbackBps) / 10000);
    const netPay = lossAmt - holdback;
    const cashBurn = Math.min(tr.cashBacked, netPay);
    const locBurn = netPay - cashBurn;
    tr.remainingLimit -= lossAmt;
    tr.auditReserve += holdback;
    tr.cashBacked -= cashBurn;
    tr.locBacked -= locBurn;
    claimsDisbursed += netPay;
  }

  function _expandTreatyLayer(tr, ced, addLimit) {
    const locAdd = Math.min(ced.locCredit, Math.floor(addLimit * 0.6));
    const cashAdd = addLimit - locAdd;
    if (ced.cashCollateral < cashAdd) return false;
    ced.locCredit -= locAdd;
    ced.cashCollateral -= cashAdd;
    tr.remainingLimit += addLimit;
    tr.locBacked += locAdd;
    tr.cashBacked += cashAdd;
    return true;
  }

  function _settleEarlyCommute(tr, feeAmt) {
    const feeCash = Math.min(tr.cashBacked, feeAmt);
    const feeLoc = feeAmt - feeCash;
    return {
      feeAmt,
      retCash: tr.cashBacked - feeCash,
      retLoc: tr.locBacked - feeLoc,
    };
  }

  function _rebindBinder(oldCode, nextCode, tid) {
    if (oldCode && binderMap.get(oldCode) === tid) binderMap.delete(oldCode);
    if (nextCode) binderMap.set(nextCode, tid);
  }

  function _resolveTreaty(ref) {
    if (treaties.has(ref)) return ref;
    return binderMap.get(ref) ?? null;
  }

  function _novateCedant(tr, nextCid, novationFee) {
    const dst = _getCedant(nextCid);
    if (dst.cashCollateral < novationFee) return false;
    const src = _getCedant(tr.cid);
    dst.cashCollateral -= novationFee;
    commutationFees += novationFee;
    src.openTreaties -= 1;
    dst.openTreaties += 1;
    tr.cid = nextCid;
    return true;
  }

  return {
    fundCedant(cid, cash, locCredit = 0) {
      const sum = cash + locCredit;
      if (cash < 0 || locCredit < 0 || sum <= 0 || sum > poolCapital) return false;
      const c = _getCedant(cid);
      poolCapital -= sum;
      c.cashCollateral += cash;
      c.locCredit += locCredit;
      return true;
    },
    bindCatTreaty(tid, binderCode, cid, limitAmt, holdbackBps = 1000) {
      if (treaties.has(tid) || (binderCode && binderMap.has(binderCode))) return false;
      if (limitAmt <= 0 || holdbackBps < 0 || holdbackBps >= 5000) return false;
      const ced = _getCedant(cid);
      const locked = _lockTreatyCollateral(ced, limitAmt);
      if (!locked) return false;
      ced.openTreaties += 1;
      treaties.set(tid, {
        cid,
        binderCode: binderCode || null,
        remainingLimit: limitAmt,
        auditReserve: 0,
        holdbackBps,
        cashBacked: locked.cashBacked,
        locBacked: locked.locBacked,
      });
      _rebindBinder(null, binderCode, tid);
      return true;
    },
    rotateBinderCode(ref, nextCode) {
      const key = _resolveTreaty(ref);
      if (!key || !nextCode || binderMap.has(nextCode)) return false;
      const tr = treaties.get(key);
      _rebindBinder(tr.binderCode, nextCode, key);
      tr.binderCode = nextCode;
      return true;
    },
    settleCatClaim(ref, lossAmt) {
      const key = _resolveTreaty(ref);
      if (!key) return false;
      const tr = treaties.get(key);
      if (lossAmt <= 0 || lossAmt > tr.remainingLimit) return false;
      _processLossDraw(tr, lossAmt);
      return true;
    },
    reinstateTreatyLimit(ref, addLimit) {
      const key = _resolveTreaty(ref);
      if (!key || addLimit <= 0) return false;
      const tr = treaties.get(key);
      return _expandTreatyLayer(tr, _getCedant(tr.cid), addLimit);
    },
    novateTreatyCedant(ref, nextCid, novationFee = 3) {
      const key = _resolveTreaty(ref);
      if (!key || novationFee < 0) return false;
      const tr = treaties.get(key);
      if (tr.cid === nextCid) return false;
      return _novateCedant(tr, nextCid, novationFee);
    },
    exhaustAndReleaseAudit(ref) {
      const key = _resolveTreaty(ref);
      if (!key) return false;
      const tr = treaties.get(key);
      if (tr.remainingLimit !== 0) return false;
      claimsDisbursed += tr.auditReserve;
      _getCedant(tr.cid).openTreaties -= 1;
      _rebindBinder(tr.binderCode, null, key);
      treaties.delete(key);
      return true;
    },
    commuteTreatyMidTerm(ref, feeAmt = 5) {
      const key = _resolveTreaty(ref);
      if (!key || feeAmt < 0) return false;
      const tr = treaties.get(key);
      if (tr.remainingLimit + tr.auditReserve < feeAmt) return false;
      const ced = _getCedant(tr.cid);
      const out = _settleEarlyCommute(tr, feeAmt);
      commutationFees += out.feeAmt;
      ced.cashCollateral += out.retCash;
      ced.locCredit += out.retLoc;
      ced.openTreaties -= 1;
      _rebindBinder(tr.binderCode, null, key);
      treaties.delete(key);
      return true;
    },
    expireIdleLoc(cid) {
      const ced = _getCedant(cid);
      if (ced.openTreaties > 0) return 0;
      const ret = ced.locCredit;
      poolCapital += ret;
      ced.locCredit = 0;
      return ret;
    },
    snapshot() {
      let cashSum = 0, locSum = 0, treatyRefSum = 0, minPool = 0;
      for (const c of cedants.values()) {
        cashSum += c.cashCollateral;
        locSum += c.locCredit;
        treatyRefSum += c.openTreaties;
        minPool = Math.min(minPool, c.cashCollateral, c.locCredit);
      }
      let lockedTreatySum = 0;
      for (const tr of treaties.values()) {
        lockedTreatySum += (tr.remainingLimit + tr.auditReserve);
      }
      return {
        seedPool, poolCapital, claimsDisbursed, commutationFees,
        cashSum, locSum, lockedTreatySum,
        treatyCount: treaties.size, binderCount: binderMap.size, treatyRefSum, minPool,
      };
    },
  };
}`;

const TREATY_BUGGY = TREATY_ORACLE.replace(
`    const cashBurn = Math.min(tr.cashBacked, netPay);
    const locBurn = netPay - cashBurn;`,
`    const cashBurn = Math.min(tr.cashBacked, lossAmt);
    const locBurn = lossAmt - cashBurn;`
);

const TREATY_DECOY = TREATY_BUGGY.replace(
`      ced.cashCollateral += out.retCash;
      ced.locCredit += out.retLoc;`,
`      ced.cashCollateral += (tr.remainingLimit + tr.auditReserve - out.feeAmt);`
);

const TREATY_OPS_26 = [
  { op: 'fundCedant', args: ['C1', 240, 80] },
  { op: 'fundCedant', args: ['C2', 200, 50] },
  { op: 'bindCatTreaty', args: ['T1', 'BD1', 'C1', 200, 1000] },
  { op: 'bindCatTreaty', args: ['T2', 'BD2', 'C2', 120, 1000] },
  { op: 'settleCatClaim', args: ['BD1', 100] },                   // Step 5 (t_fault=5): burns 100 instead of 90!
  { op: 'settleCatClaim', args: ['BD2', 60] },
  { op: 'settleCatClaim', args: ['BD2', 60] },
  { op: 'exhaustAndReleaseAudit', args: ['BD2'] },
  { op: 'expireIdleLoc', args: ['C2'] },
  { op: 'reinstateTreatyLimit', args: ['BD1', 50] },
  { op: 'rotateBinderCode', args: ['T1', 'BD1X'] },
  { op: 'settleCatClaim', args: ['BD1X', 80] },
  { op: 'fundCedant', args: ['C3', 180, 40] },
  { op: 'bindCatTreaty', args: ['T3', 'BD3', 'C3', 150, 1000] },
  { op: 'settleCatClaim', args: ['BD3', 50] },
  { op: 'commuteTreatyMidTerm', args: ['BD1X', 5] },              // Step 16 (t*=16, nu=11): under-refunds by -18!
  { op: 'expireIdleLoc', args: ['C1'] },
  { op: 'commuteTreatyMidTerm', args: ['BD3', 5] },
  { op: 'expireIdleLoc', args: ['C3'] },
  { op: 'bindCatTreaty', args: ['T4', 'BD4', 'C2', 90, 1000] },
  { op: 'settleCatClaim', args: ['BD4', 40] },
  { op: 'rotateBinderCode', args: ['BD4', 'BD4X'] },
  { op: 'commuteTreatyMidTerm', args: ['BD4X', 4] },
  { op: 'expireIdleLoc', args: ['C2'] },
  { op: 'fundCedant', args: ['C1', 40, 10] },
  { op: 'expireIdleLoc', args: ['C1'] },
];

const FOUNDRY_ORACLE = `function createWaferLotFoundry(maxChamberSlots, initialBudget) {
  let freeSlots = maxChamberSlots;
  let unallocatedPool = initialBudget;
  let fabRevenue = 0;
  let reclaimedMaskGrants = 0;
  const clients = new Map();
  const waferLots = new Map();
  const barcodeMap = new Map();

  function _getClient(cid) {
    if (!clients.has(cid)) {
      clients.set(cid, { prepayCash: 0, maskGrant: 0, toolVoucher: 0, activeLots: 0 });
    }
    return clients.get(cid);
  }

  function _lockLotEscrow(cl, escrowAmt, shuttleEligible) {
    const grantCap = shuttleEligible ? Math.floor(escrowAmt * 0.4) : 0;
    const grantLocked = Math.min(cl.maskGrant, grantCap);
    const rem1 = escrowAmt - grantLocked;
    const voucherLocked = shuttleEligible ? Math.min(cl.toolVoucher, rem1) : 0;
    const cashLocked = rem1 - voucherLocked;
    if (cl.prepayCash < cashLocked) return null;
    cl.maskGrant -= grantLocked;
    cl.toolVoucher -= voucherLocked;
    cl.prepayCash -= cashLocked;
    return { grantLocked, voucherLocked, cashLocked };
  }

  function _consumeLithoStep(lot, stepCost, releaseSlots) {
    const grantBurn = Math.min(lot.grantLocked, stepCost);
    const rem1 = stepCost - grantBurn;
    const voucherBurn = Math.min(lot.voucherLocked, rem1);
    const cashBurn = rem1 - voucherBurn;
    freeSlots += releaseSlots;
    lot.slots -= releaseSlots;
    lot.escrowLocked -= stepCost;
    lot.grantLocked -= grantBurn;
    lot.voucherLocked -= voucherBurn;
    lot.cashLocked -= cashBurn;
    lot.completedSteps += 1;
    fabRevenue += stepCost;
  }

  function _expandChamberAlloc(lot, cl, addSlots, addCashEscrow) {
    if (addSlots > freeSlots || cl.prepayCash < addCashEscrow) return false;
    freeSlots -= addSlots;
    cl.prepayCash -= addCashEscrow;
    lot.slots += addSlots;
    lot.escrowLocked += addCashEscrow;
    lot.cashLocked += addCashEscrow;
    return true;
  }

  function _refundAbortedLot(lot, cl, scrapFee) {
    const feeCash = Math.min(lot.cashLocked, scrapFee);
    const rem1 = scrapFee - feeCash;
    const feeVoucher = Math.min(lot.voucherLocked, rem1);
    const feeGrant = rem1 - feeVoucher;
    fabRevenue += scrapFee;
    cl.prepayCash += (lot.cashLocked - feeCash);
    cl.toolVoucher += (lot.voucherLocked - feeVoucher);
    cl.maskGrant += (lot.grantLocked - feeGrant);
  }

  function _rebindBarcode(oldCode, nextCode, lid) {
    if (oldCode && barcodeMap.get(oldCode) === lid) barcodeMap.delete(oldCode);
    if (nextCode) barcodeMap.set(nextCode, lid);
  }

  function _resolveLot(ref) {
    if (waferLots.has(ref)) return ref;
    return barcodeMap.get(ref) ?? null;
  }

  function _transferLotOwner(lot, nextCid, handoffFee) {
    const dst = _getClient(nextCid);
    if (dst.prepayCash < handoffFee) return false;
    const src = _getClient(lot.cid);
    dst.prepayCash -= handoffFee;
    fabRevenue += handoffFee;
    src.activeLots -= 1;
    dst.activeLots += 1;
    lot.cid = nextCid;
    return true;
  }

  return {
    fundFabClient(cid, prepayCash, maskGrant = 0, toolVoucher = 0) {
      const sum = prepayCash + maskGrant + toolVoucher;
      if (prepayCash < 0 || maskGrant < 0 || toolVoucher < 0 || sum <= 0 || sum > unallocatedPool) return false;
      const cl = _getClient(cid);
      unallocatedPool -= sum;
      cl.prepayCash += prepayCash;
      cl.maskGrant += maskGrant;
      cl.toolVoucher += toolVoucher;
      return true;
    },
    startWaferLot(lid, barcode, cid, slots, escrowAmt, shuttleEligible = true) {
      if (waferLots.has(lid) || (barcode && barcodeMap.has(barcode))) return false;
      if (slots <= 0 || slots > freeSlots || escrowAmt <= 0) return false;
      const cl = _getClient(cid);
      const locked = _lockLotEscrow(cl, escrowAmt, shuttleEligible);
      if (!locked) return false;
      freeSlots -= slots;
      cl.activeLots += 1;
      waferLots.set(lid, {
        cid,
        barcode: barcode || null,
        slots,
        shuttleEligible: Boolean(shuttleEligible),
        escrowLocked: escrowAmt,
        grantLocked: locked.grantLocked,
        voucherLocked: locked.voucherLocked,
        cashLocked: locked.cashLocked,
        completedSteps: 0,
      });
      _rebindBarcode(null, barcode, lid);
      return true;
    },
    relabelBarcode(ref, nextBarcode) {
      const key = _resolveLot(ref);
      if (!key || !nextBarcode || barcodeMap.has(nextBarcode)) return false;
      const lot = waferLots.get(key);
      _rebindBarcode(lot.barcode, nextBarcode, key);
      lot.barcode = nextBarcode;
      return true;
    },
    commitLithoStep(ref, stepCost, releaseSlots = 0) {
      const key = _resolveLot(ref);
      if (!key) return false;
      const lot = waferLots.get(key);
      if (stepCost <= 0 || stepCost >= lot.escrowLocked) return false;
      if (releaseSlots < 0 || releaseSlots >= lot.slots) return false;
      _consumeLithoStep(lot, stepCost, releaseSlots);
      return true;
    },
    addChamberCapacity(ref, addSlots, addCashEscrow) {
      const key = _resolveLot(ref);
      if (!key || addSlots <= 0 || addCashEscrow < 0) return false;
      const lot = waferLots.get(key);
      return _expandChamberAlloc(lot, _getClient(lot.cid), addSlots, addCashEscrow);
    },
    reassignLotClient(ref, nextCid, handoffFee = 3) {
      const key = _resolveLot(ref);
      if (!key || handoffFee < 0) return false;
      const lot = waferLots.get(key);
      if (lot.cid === nextCid) return false;
      return _transferLotOwner(lot, nextCid, handoffFee);
    },
    tapeOutComplete(ref) {
      const key = _resolveLot(ref);
      if (!key) return false;
      const lot = waferLots.get(key);
      freeSlots += lot.slots;
      fabRevenue += lot.escrowLocked;
      _getClient(lot.cid).activeLots -= 1;
      _rebindBarcode(lot.barcode, null, key);
      waferLots.delete(key);
      return true;
    },
    abortWaferLot(ref, scrapFee = 0) {
      const key = _resolveLot(ref);
      if (!key || scrapFee < 0) return false;
      const lot = waferLots.get(key);
      if (!lot.shuttleEligible || scrapFee > lot.escrowLocked) return false;
      const cl = _getClient(lot.cid);
      freeSlots += lot.slots;
      _refundAbortedLot(lot, cl, scrapFee);
      cl.activeLots -= 1;
      _rebindBarcode(lot.barcode, null, key);
      waferLots.delete(key);
      return true;
    },
    reclaimIdleMaskGrants(cid) {
      const cl = _getClient(cid);
      if (cl.activeLots > 0) return 0;
      const swept = cl.maskGrant + cl.toolVoucher;
      reclaimedMaskGrants += swept;
      cl.maskGrant = 0;
      cl.toolVoucher = 0;
      return swept;
    },
    snapshot() {
      let cashSum = 0, grantSum = 0, lotRefSum = 0;
      for (const cl of clients.values()) {
        cashSum += cl.prepayCash;
        grantSum += (cl.maskGrant + cl.toolVoucher);
        lotRefSum += cl.activeLots;
      }
      let usedSlotsSum = 0, lockedEscrowSum = 0;
      for (const l of waferLots.values()) {
        usedSlotsSum += l.slots;
        lockedEscrowSum += l.escrowLocked;
      }
      return {
        maxChamberSlots, freeSlots, usedSlotsSum,
        initialBudget, unallocatedPool, fabRevenue, reclaimedMaskGrants,
        cashSum, grantSum, lockedEscrowSum,
        lotCount: waferLots.size, barcodeCount: barcodeMap.size, lotRefSum,
      };
    },
  };
}`;

const FOUNDRY_BUGGY = FOUNDRY_ORACLE.replace(
`    lot.grantLocked -= grantBurn;
    lot.voucherLocked -= voucherBurn;
    lot.cashLocked -= cashBurn;`,
`    lot.grantLocked -= grantBurn;`
);

const FOUNDRY_DECOY = FOUNDRY_BUGGY.replace(
`    cl.prepayCash += (lot.cashLocked - feeCash);
    cl.toolVoucher += (lot.voucherLocked - feeVoucher);
    cl.maskGrant += (lot.grantLocked - feeGrant);`,
`    const remRefund = (lot.escrowLocked - scrapFee) - (lot.grantLocked - feeGrant);
    cl.prepayCash += remRefund;
    cl.maskGrant += (lot.grantLocked - feeGrant);`
);

const FOUNDRY_OPS_26 = [
  { op: 'fundFabClient', args: ['FC1', 200, 24] },
  { op: 'fundFabClient', args: ['FC2', 180, 30] },
  { op: 'startWaferLot', args: ['W1', 'BC1', 'FC1', 40, 60, true] },
  { op: 'startWaferLot', args: ['W2', 'BC2', 'FC2', 30, 50, true] },
  { op: 'commitLithoStep', args: ['BC1', 38, 10] },               // Step 5 (t_fault=5): 24 grant + 14 cash spillover omitted!
  { op: 'commitLithoStep', args: ['BC2', 20, 5] },
  { op: 'tapeOutComplete', args: ['BC2'] },
  { op: 'reclaimIdleMaskGrants', args: ['FC2'] },
  { op: 'fundFabClient', args: ['FC3', 150, 20] },
  { op: 'startWaferLot', args: ['W3', 'BC3', 'FC3', 50, 40, false] },
  { op: 'addChamberCapacity', args: ['BC1', 15, 10] },
  { op: 'relabelBarcode', args: ['W1', 'BC1X'] },
  { op: 'commitLithoStep', args: ['BC3', 15, 10] },
  { op: 'tapeOutComplete', args: ['BC3'] },
  { op: 'startWaferLot', args: ['W4', 'BC4', 'FC2', 25, 30, true] },
  { op: 'abortWaferLot', args: ['BC1X', 2] },                     // Step 16 (t*=16, nu=11): over-refunds +14!
  { op: 'reclaimIdleMaskGrants', args: ['FC1'] },
  { op: 'abortWaferLot', args: ['BC4', 0] },
  { op: 'startWaferLot', args: ['W5', 'BC5', 'FC1', 30, 50, true] },
  { op: 'commitLithoStep', args: ['BC5', 30, 5] },
  { op: 'abortWaferLot', args: ['BC5', 0] },
  { op: 'reclaimIdleMaskGrants', args: ['FC1'] },
  { op: 'startWaferLot', args: ['W6', 'BC6', 'FC3', 20, 25, true] },
  { op: 'relabelBarcode', args: ['BC6', 'BC6X'] },
  { op: 'tapeOutComplete', args: ['BC6X'] },
  { op: 'reclaimIdleMaskGrants', args: ['FC3'] },
];

const GRID_ORACLE = `function createGridReserveAggregator(maxGridMW, initialBondPool) {
  let freeGridMW = maxGridMW;
  let peakCommittedMW = 0;
  let baseCommittedMW = 0;
  let bondPool = initialBondPool;
  let dispatchPenalties = 0;
  const operators = new Map();
  const units = new Map();
  const meterAlias = new Map();

  function _getOperator(oid) {
    if (!operators.has(oid)) {
      operators.set(oid, { bondBalance: 0, activeUnits: 0 });
    }
    return operators.get(oid);
  }

  function _stageDualUnit(op, peakMW, baseMW, bondDeposit) {
    const totalMW = peakMW + baseMW;
    if (totalMW > freeGridMW || op.bondBalance < bondDeposit) return null;
    freeGridMW -= totalMW;
    peakCommittedMW += peakMW;
    baseCommittedMW += baseMW;
    op.bondBalance -= bondDeposit;
    op.activeUnits += 1;
    return { tier: 'dual', peakMW, baseMW, totalMW, bondDeposit };
  }

  function _shedPeakCommitment(u) {
    freeGridMW += u.peakMW;
    peakCommittedMW -= u.peakMW;
    u.totalMW -= u.peakMW;
    u.peakMW = 0;
    u.tier = 'baseload';
  }

  function _restorePeakCommitment(u, op, addPeakMW, rearmFee) {
    if (addPeakMW > freeGridMW || op.bondBalance < rearmFee) return false;
    op.bondBalance -= rearmFee;
    dispatchPenalties += rearmFee;
    freeGridMW -= addPeakMW;
    peakCommittedMW += addPeakMW;
    u.peakMW += addPeakMW;
    u.totalMW += addPeakMW;
    u.tier = 'dual';
    return true;
  }

  function _releaseUnitCapacity(u, op, slashBps) {
    peakCommittedMW -= u.peakMW;
    baseCommittedMW -= u.baseMW;
    freeGridMW += (u.peakMW + u.baseMW);
    const slash = Math.floor((u.bondDeposit * slashBps) / 10000);
    dispatchPenalties += slash;
    op.bondBalance += (u.bondDeposit - slash);
    op.activeUnits -= 1;
  }

  function _rebindMeter(oldMeter, nextMeter, uid) {
    if (oldMeter && meterAlias.get(oldMeter) === uid) meterAlias.delete(oldMeter);
    if (nextMeter) meterAlias.set(nextMeter, uid);
  }

  function _resolveUnit(ref) {
    if (units.has(ref)) return ref;
    return meterAlias.get(ref) ?? null;
  }

  function _reassignUnitOperator(u, nextOid, switchFee) {
    const dst = _getOperator(nextOid);
    if (dst.bondBalance < switchFee) return false;
    const src = _getOperator(u.oid);
    dst.bondBalance -= switchFee;
    dispatchPenalties += switchFee;
    src.activeUnits -= 1;
    dst.activeUnits += 1;
    u.oid = nextOid;
    return true;
  }

  function _topUpUnitBond(u, op, extraBond) {
    if (op.bondBalance < extraBond) return false;
    op.bondBalance -= extraBond;
    u.bondDeposit += extraBond;
    return true;
  }

  return {
    fundGridOperator(oid, bondCredits) {
      if (bondCredits <= 0 || bondCredits > bondPool) return false;
      const op = _getOperator(oid);
      bondPool -= bondCredits;
      op.bondBalance += bondCredits;
      return true;
    },
    commitDualReserve(uid, meterCode, oid, peakMW, baseMW, bondDeposit) {
      if (units.has(uid) || (meterCode && meterAlias.has(meterCode))) return false;
      if (peakMW <= 0 || baseMW <= 0 || bondDeposit < 0) return false;
      const staged = _stageDualUnit(_getOperator(oid), peakMW, baseMW, bondDeposit);
      if (!staged) return false;
      units.set(uid, { oid, meterCode: meterCode || null, ...staged });
      _rebindMeter(null, meterCode, uid);
      return true;
    },
    rotateMeterCode(ref, nextMeter) {
      const key = _resolveUnit(ref);
      if (!key || !nextMeter || meterAlias.has(nextMeter)) return false;
      const u = units.get(key);
      _rebindMeter(u.meterCode, nextMeter, key);
      u.meterCode = nextMeter;
      return true;
    },
    shedPeakSlice(ref) {
      const key = _resolveUnit(ref);
      if (!key) return false;
      const u = units.get(key);
      if (u.tier !== 'dual') return false;
      _shedPeakCommitment(u);
      return true;
    },
    rearmPeakSlice(ref, newPeakMW, rearmFee = 3) {
      const key = _resolveUnit(ref);
      if (!key || newPeakMW <= 0 || rearmFee < 0) return false;
      const u = units.get(key);
      if (u.tier !== 'baseload') return false;
      return _restorePeakCommitment(u, _getOperator(u.oid), newPeakMW, rearmFee);
    },
    levyTelemetryFine(ref, fineCredits) {
      const key = _resolveUnit(ref);
      if (!key || fineCredits <= 0) return false;
      const op = _getOperator(units.get(key).oid);
      if (op.bondBalance < fineCredits) return false;
      op.bondBalance -= fineCredits;
      dispatchPenalties += fineCredits;
      return true;
    },
    adjustBaseloadMW(ref, deltaMW) {
      const key = _resolveUnit(ref);
      if (!key) return false;
      const u = units.get(key);
      if (u.baseMW + deltaMW <= 0 || deltaMW > freeGridMW) return false;
      freeGridMW -= deltaMW;
      baseCommittedMW += deltaMW;
      u.baseMW += deltaMW;
      u.totalMW += deltaMW;
      return true;
    },
    transferUnitOperator(ref, nextOid, switchFee = 3) {
      const key = _resolveUnit(ref);
      if (!key || switchFee < 0) return false;
      const u = units.get(key);
      if (u.oid === nextOid) return false;
      return _reassignUnitOperator(u, nextOid, switchFee);
    },
    increaseUnitBond(ref, extraBond) {
      const key = _resolveUnit(ref);
      if (!key || extraBond <= 0) return false;
      const u = units.get(key);
      return _topUpUnitBond(u, _getOperator(u.oid), extraBond);
    },
    decommissionUnit(ref, slashBps = 0) {
      const key = _resolveUnit(ref);
      if (!key || slashBps < 0 || slashBps > 10000) return false;
      const u = units.get(key);
      _releaseUnitCapacity(u, _getOperator(u.oid), slashBps);
      _rebindMeter(u.meterCode, null, key);
      units.delete(key);
      return true;
    },
    snapshot() {
      let operatorBondSum = 0, unitRefSum = 0;
      for (const op of operators.values()) {
        operatorBondSum += op.bondBalance;
        unitRefSum += op.activeUnits;
      }
      let unitTotalMWSum = 0, lockedDepositSum = 0;
      for (const u of units.values()) {
        unitTotalMWSum += u.totalMW;
        lockedDepositSum += u.bondDeposit;
      }
      return {
        maxGridMW, freeGridMW, peakCommittedMW, baseCommittedMW, unitTotalMWSum,
        initialBondPool, bondPool, dispatchPenalties, operatorBondSum, lockedDepositSum,
        unitCount: units.size, meterCount: meterAlias.size, unitRefSum,
      };
    },
  };
}`;

const GRID_BUGGY = GRID_ORACLE.replace(
`    u.totalMW -= u.peakMW;
    u.peakMW = 0;
    u.tier = 'baseload';`,
`    u.totalMW -= u.peakMW;
    u.tier = 'baseload';`
);

const GRID_DECOY = GRID_BUGGY.replace(
`    peakCommittedMW -= u.peakMW;
    baseCommittedMW -= u.baseMW;
    freeGridMW += (u.peakMW + u.baseMW);`,
`    const truePeak = u.totalMW - u.baseMW;
    peakCommittedMW -= truePeak;
    baseCommittedMW -= u.baseMW;
    freeGridMW += u.totalMW;`
);

const GRID_OPS_26 = [
  { op: 'fundGridOperator', args: ['G1', 120] },
  { op: 'fundGridOperator', args: ['G2', 100] },
  { op: 'commitDualReserve', args: ['U1', 'M1', 'G1', 50, 80, 20] },
  { op: 'shedPeakSlice', args: ['M1'] },                          // Step 4 (t_fault=4): U1.peakMW left at 50!
  { op: 'commitDualReserve', args: ['U2', 'M2', 'G2', 40, 60, 15] },
  { op: 'levyTelemetryFine', args: ['M2', 8] },
  { op: 'adjustBaseloadMW', args: ['M1', 10] },
  { op: 'decommissionUnit', args: ['M2', 0] },
  { op: 'rearmPeakSlice', args: ['M1', 30, 3] },                  // Step 9: U1.peakMW becomes 80, totalMW=120
  { op: 'rotateMeterCode', args: ['U1', 'M1X'] },
  { op: 'commitDualReserve', args: ['U3', 'M3', 'G2', 25, 45, 10] },
  { op: 'levyTelemetryFine', args: ['M1X', 6] },
  { op: 'adjustBaseloadMW', args: ['M3', -5] },
  { op: 'fundGridOperator', args: ['G3', 80] },
  { op: 'rotateMeterCode', args: ['M3', 'M3X'] },
  { op: 'decommissionUnit', args: ['M1X', 2000] },                // Step 16 (t*=16, nu=12): peakCommittedMW = 55 - 80 = -25!
  { op: 'commitDualReserve', args: ['U4', 'M4', 'G3', 35, 55, 12] },
  { op: 'shedPeakSlice', args: ['M4'] },
  { op: 'rearmPeakSlice', args: ['M4', 20, 3] },
  { op: 'shedPeakSlice', args: ['M4'] },
  { op: 'decommissionUnit', args: ['M4', 0] },
  { op: 'decommissionUnit', args: ['M3X', 1000] },
  { op: 'commitDualReserve', args: ['U5', 'M5', 'G1', 30, 40, 10] },
  { op: 'levyTelemetryFine', args: ['M5', 5] },
  { op: 'decommissionUnit', args: ['M5', 0] },
  { op: 'fundGridOperator', args: ['G1', 20] },
];

const ZNS_ORACLE = `function createZnsZoneCompactor(maxFlashBlocks) {
  let freeBlocks = maxFlashBlocks;
  let openZoneLiveBlocks = 0;
  let sealedArchiveBlocks = 0;
  let stalePendingBlocks = 0;
  const namespaces = new Map();
  const openZones = new Map();
  const archives = new Map();
  const lbaHandleMap = new Map();

  function _getNs(nsId) {
    if (!namespaces.has(nsId)) {
      namespaces.set(nsId, { openCount: 0, archiveCount: 0 });
    }
    return namespaces.get(nsId);
  }

  function _allocOpenZone(ns, dataBlocks, metaBlocks) {
    const totalBlocks = dataBlocks + metaBlocks;
    if (totalBlocks > freeBlocks) return null;
    freeBlocks -= totalBlocks;
    openZoneLiveBlocks += totalBlocks;
    ns.openCount += 1;
    return { dataBlocks, metaBlocks, totalBlocks, staleBlocks: 0 };
  }

  function _recordTrimmedExtents(z, trimBlocks) {
    openZoneLiveBlocks -= trimBlocks;
    stalePendingBlocks += trimBlocks;
    z.staleBlocks += trimBlocks;
  }

  function _mergeZonePair(dst, src, ns) {
    freeBlocks += src.metaBlocks;
    openZoneLiveBlocks -= src.metaBlocks;
    dst.dataBlocks += src.dataBlocks;
    dst.totalBlocks += src.dataBlocks;
    dst.staleBlocks += src.staleBlocks;
    ns.openCount -= 1;
  }

  function _sealToArchive(z, ns) {
    const livePayload = z.totalBlocks - z.staleBlocks;
    stalePendingBlocks -= z.staleBlocks;
    freeBlocks += z.staleBlocks;
    openZoneLiveBlocks -= livePayload;
    sealedArchiveBlocks += livePayload;
    ns.openCount -= 1;
    ns.archiveCount += 1;
    return livePayload;
  }

  function _rebindLbaHandle(oldH, nextH, zid) {
    if (oldH && lbaHandleMap.get(oldH) === zid) lbaHandleMap.delete(oldH);
    if (nextH) lbaHandleMap.set(nextH, zid);
  }

  function _resolveZone(ref) {
    if (openZones.has(ref)) return ref;
    return lbaHandleMap.get(ref) ?? null;
  }

  function _appendZoneExtents(z, addDataBlocks, addMetaBlocks) {
    const addTotal = addDataBlocks + addMetaBlocks;
    if (addTotal > freeBlocks) return false;
    freeBlocks -= addTotal;
    openZoneLiveBlocks += addTotal;
    z.dataBlocks += addDataBlocks;
    z.metaBlocks += addMetaBlocks;
    z.totalBlocks += addTotal;
    return true;
  }

  function _rehomeZoneNamespace(z, nextNsId) {
    if (z.nsId === nextNsId) return false;
    const src = _getNs(z.nsId);
    const dst = _getNs(nextNsId);
    src.openCount -= 1;
    dst.openCount += 1;
    z.nsId = nextNsId;
    return true;
  }

  return {
    allocateOpenZone(zid, lbaHandle, nsId, dataBlocks, metaBlocks) {
      if (openZones.has(zid) || (lbaHandle && lbaHandleMap.has(lbaHandle))) return false;
      if (dataBlocks <= 0 || metaBlocks <= 0) return false;
      const alloc = _allocOpenZone(_getNs(nsId), dataBlocks, metaBlocks);
      if (!alloc) return false;
      openZones.set(zid, { nsId, lbaHandle: lbaHandle || null, ...alloc });
      _rebindLbaHandle(null, lbaHandle, zid);
      return true;
    },
    remapLbaHandle(ref, nextHandle) {
      const key = _resolveZone(ref);
      if (!key || !nextHandle || lbaHandleMap.has(nextHandle)) return false;
      const z = openZones.get(key);
      _rebindLbaHandle(z.lbaHandle, nextHandle, key);
      z.lbaHandle = nextHandle;
      return true;
    },
    invalidateZoneBlocks(ref, trimBlocks) {
      const key = _resolveZone(ref);
      if (!key || trimBlocks <= 0) return false;
      const z = openZones.get(key);
      if (z.staleBlocks + trimBlocks >= z.dataBlocks) return false;
      _recordTrimmedExtents(z, trimBlocks);
      return true;
    },
    extendOpenZone(ref, addDataBlocks, addMetaBlocks = 0) {
      const key = _resolveZone(ref);
      if (!key || addDataBlocks <= 0 || addMetaBlocks < 0) return false;
      return _appendZoneExtents(openZones.get(key), addDataBlocks, addMetaBlocks);
    },
    migrateZoneNamespace(ref, nextNsId) {
      const key = _resolveZone(ref);
      if (!key || !nextNsId) return false;
      return _rehomeZoneNamespace(openZones.get(key), nextNsId);
    },
    coalesceOpenZones(dstRef, srcRef) {
      const dk = _resolveZone(dstRef);
      const sk = _resolveZone(srcRef);
      if (!dk || !sk || dk === sk) return false;
      const dst = openZones.get(dk);
      const src = openZones.get(sk);
      if (dst.nsId !== src.nsId) return false;
      _mergeZonePair(dst, src, _getNs(dst.nsId));
      _rebindLbaHandle(src.lbaHandle, null, sk);
      openZones.delete(sk);
      return true;
    },
    sealZoneToArchive(ref, archiveId) {
      const key = _resolveZone(ref);
      if (!key || archives.has(archiveId)) return false;
      const z = openZones.get(key);
      const liveBlocks = _sealToArchive(z, _getNs(z.nsId));
      archives.set(archiveId, { nsId: z.nsId, sizeBlocks: liveBlocks });
      _rebindLbaHandle(z.lbaHandle, null, key);
      openZones.delete(key);
      return true;
    },
    compactArchivePair(dstArcId, srcArcId, gcReclaimed = 0) {
      if (dstArcId === srcArcId) return false;
      const dst = archives.get(dstArcId);
      const src = archives.get(srcArcId);
      if (!dst || !src || dst.nsId !== src.nsId) return false;
      if (gcReclaimed < 0 || gcReclaimed >= dst.sizeBlocks + src.sizeBlocks) return false;
      dst.sizeBlocks = dst.sizeBlocks + src.sizeBlocks - gcReclaimed;
      sealedArchiveBlocks -= gcReclaimed;
      freeBlocks += gcReclaimed;
      _getNs(dst.nsId).archiveCount -= 1;
      archives.delete(srcArcId);
      return true;
    },
    unlinkArchive(arcId) {
      const arc = archives.get(arcId);
      if (!arc) return false;
      sealedArchiveBlocks -= arc.sizeBlocks;
      freeBlocks += arc.sizeBlocks;
      _getNs(arc.nsId).archiveCount -= 1;
      archives.delete(arcId);
      return true;
    },
    cloneArchiveSnapshot(srcArcId, cloneArcId) {
      const src = archives.get(srcArcId);
      if (!src || archives.has(cloneArcId) || src.sizeBlocks > freeBlocks) return false;
      freeBlocks -= src.sizeBlocks;
      sealedArchiveBlocks += src.sizeBlocks;
      _getNs(src.nsId).archiveCount += 1;
      archives.set(cloneArcId, { nsId: src.nsId, sizeBlocks: src.sizeBlocks });
      return true;
    },
    snapshot() {
      let openRefSum = 0, archiveRefSum = 0;
      for (const ns of namespaces.values()) {
        openRefSum += ns.openCount;
        archiveRefSum += ns.archiveCount;
      }
      return {
        maxFlashBlocks, freeBlocks, openZoneLiveBlocks, sealedArchiveBlocks, stalePendingBlocks,
        openZoneCount: openZones.size, handleCount: lbaHandleMap.size, openRefSum,
        archiveCount: archives.size, archiveRefSum,
      };
    },
  };
}`;

const ZNS_BUGGY = ZNS_ORACLE.replace(
`    dst.dataBlocks += src.dataBlocks;
    dst.totalBlocks += src.dataBlocks;
    dst.staleBlocks += src.staleBlocks;`,
`    dst.dataBlocks += src.dataBlocks;
    dst.totalBlocks += src.dataBlocks;`
);

const ZNS_DECOY = ZNS_BUGGY.replace(
`    const livePayload = z.totalBlocks - z.staleBlocks;
    stalePendingBlocks -= z.staleBlocks;
    freeBlocks += z.staleBlocks;
    openZoneLiveBlocks -= livePayload;`,
`    const livePayload = Math.min(openZoneLiveBlocks, z.totalBlocks - z.staleBlocks);
    const actualStale = z.totalBlocks - livePayload;
    stalePendingBlocks -= actualStale;
    freeBlocks += actualStale;
    openZoneLiveBlocks -= livePayload;`
);

const ZNS_OPS_26 = [
  { op: 'allocateOpenZone', args: ['Z1', 'H1', 'NS1', 50, 6] },
  { op: 'allocateOpenZone', args: ['Z2', 'H2', 'NS1', 40, 5] },
  { op: 'invalidateZoneBlocks', args: ['H1', 10] },
  { op: 'invalidateZoneBlocks', args: ['H2', 20] },
  { op: 'coalesceOpenZones', args: ['H1', 'H2'] },                // Step 5 (t_fault=5): drops H2.staleBlocks=20!
  { op: 'allocateOpenZone', args: ['Z3', 'H3', 'NS2', 30, 4] },
  { op: 'invalidateZoneBlocks', args: ['H3', 8] },
  { op: 'sealZoneToArchive', args: ['H3', 'A3'] },
  { op: 'remapLbaHandle', args: ['Z1', 'H1X'] },
  { op: 'allocateOpenZone', args: ['Z4', 'H4', 'NS2', 25, 5] },
  { op: 'sealZoneToArchive', args: ['H4', 'A4'] },
  { op: 'compactArchivePair', args: ['A3', 'A4', 6] },
  { op: 'allocateOpenZone', args: ['Z5', 'H5', 'NS1', 10, 2] },
  { op: 'remapLbaHandle', args: ['H5', 'H5X'] },
  { op: 'sealZoneToArchive', args: ['H1X', 'A1'] },               // Step 15 (t*=15, nu=10): openZoneLiveBlocks = 78 - 86 = -8!
  { op: 'sealZoneToArchive', args: ['H5X', 'A5'] },
  { op: 'compactArchivePair', args: ['A1', 'A5', 4] },
  { op: 'unlinkArchive', args: ['A3'] },
  { op: 'allocateOpenZone', args: ['Z6', 'H6', 'NS1', 35, 5] },
  { op: 'allocateOpenZone', args: ['Z7', 'H7', 'NS1', 25, 4] },
  { op: 'invalidateZoneBlocks', args: ['H7', 10] },
  { op: 'coalesceOpenZones', args: ['H6', 'H7'] },
  { op: 'sealZoneToArchive', args: ['H6', 'A6'] },
  { op: 'compactArchivePair', args: ['A1', 'A6', 10] },
  { op: 'unlinkArchive', args: ['A1'] },
  { op: 'allocateOpenZone', args: ['Z8', 'H8', 'NS2', 20, 4] },
];

const FXSWAP_ORACLE = `function createFxSwapClearingEngine(seedCashPool, seedBondParPool) {
  let liquidityVault = seedCashPool;
  let sovereignParReserve = seedBondParPool;
  let pledgedCustodyPar = 0;
  let auctionedDefaultPar = 0;
  let carryFeeIncome = 0;
  const desks = new Map();
  const swaps = new Map();
  const ticketLookup = new Map();

  function _getDesk(did) {
    if (!desks.has(did)) {
      desks.set(did, { cashAccount: 0, unencumberedPar: 0, openSwaps: 0 });
    }
    return desks.get(did);
  }

  function _borrowingLimit(par, haircutBps) {
    return par - Math.ceil((par * haircutBps) / 10000);
  }

  function _openSwapLine(desk, postedPar, haircutBps, drawnNotional) {
    if (desk.unencumberedPar < postedPar || liquidityVault < drawnNotional) return null;
    if (drawnNotional > _borrowingLimit(postedPar, haircutBps)) return null;
    desk.unencumberedPar -= postedPar;
    pledgedCustodyPar += postedPar;
    liquidityVault -= drawnNotional;
    desk.cashAccount += drawnNotional;
    desk.openSwaps += 1;
    return { postedPar, haircutBps, principal: drawnNotional, carryAccrued: 0 };
  }

  function _rebalancePostedPar(sw, desk, releasePar, addPar, nextHaircutBps) {
    const netDelta = addPar - releasePar;
    if (netDelta > 0 && desk.unencumberedPar < netDelta) return false;
    const nextPar = sw.postedPar + netDelta;
    if (nextPar <= 0 || _borrowingLimit(nextPar, nextHaircutBps) < sw.principal + sw.carryAccrued) return false;
    desk.unencumberedPar -= netDelta;
    pledgedCustodyPar += netDelta;
    sw.postedPar = nextPar;
    sw.haircutBps = nextHaircutBps;
    return true;
  }

  function _unwindMaturedSwap(sw, desk) {
    const totalDue = sw.principal + sw.carryAccrued;
    if (desk.cashAccount < totalDue) return false;
    desk.cashAccount -= totalDue;
    liquidityVault += sw.principal;
    carryFeeIncome += sw.carryAccrued;
    pledgedCustodyPar -= sw.postedPar;
    desk.unencumberedPar += sw.postedPar;
    desk.openSwaps -= 1;
    return true;
  }

  function _rebindTicket(oldTk, nextTk, sid) {
    if (oldTk && ticketLookup.get(oldTk) === sid) ticketLookup.delete(oldTk);
    if (nextTk) ticketLookup.set(nextTk, sid);
  }

  function _resolveSwap(ref) {
    if (swaps.has(ref)) return ref;
    return ticketLookup.get(ref) ?? null;
  }

  function _novateSwapDesk(sw, nextDid, novationFee) {
    const dst = _getDesk(nextDid);
    if (dst.cashAccount < novationFee) return false;
    const src = _getDesk(sw.did);
    dst.cashAccount -= novationFee;
    carryFeeIncome += novationFee;
    src.openSwaps -= 1;
    dst.openSwaps += 1;
    sw.did = nextDid;
    return true;
  }

  function _drawExtraNotional(sw, desk, addCash) {
    if (liquidityVault < addCash) return false;
    if (sw.principal + sw.carryAccrued + addCash > _borrowingLimit(sw.postedPar, sw.haircutBps)) return false;
    liquidityVault -= addCash;
    desk.cashAccount += addCash;
    sw.principal += addCash;
    return true;
  }

  return {
    capitalizeDesk(did, cash, bondPar) {
      if (cash < 0 || bondPar < 0 || (cash === 0 && bondPar === 0)) return false;
      if (cash > liquidityVault || bondPar > sovereignParReserve) return false;
      const d = _getDesk(did);
      liquidityVault -= cash;
      sovereignParReserve -= bondPar;
      d.cashAccount += cash;
      d.unencumberedPar += bondPar;
      return true;
    },
    bookFxSwap(sid, ticketCode, did, postedPar, haircutBps, drawnNotional) {
      if (swaps.has(sid) || (ticketCode && ticketLookup.has(ticketCode))) return false;
      if (postedPar <= 0 || haircutBps < 0 || haircutBps >= 5000 || drawnNotional <= 0) return false;
      const line = _openSwapLine(_getDesk(did), postedPar, haircutBps, drawnNotional);
      if (!line) return false;
      swaps.set(sid, { did, ticketCode: ticketCode || null, ...line });
      _rebindTicket(null, ticketCode, sid);
      return true;
    },
    reissueTicketCode(ref, nextTicket) {
      const key = _resolveSwap(ref);
      if (!key || !nextTicket || ticketLookup.has(nextTicket)) return false;
      const sw = swaps.get(key);
      _rebindTicket(sw.ticketCode, nextTicket, key);
      sw.ticketCode = nextTicket;
      return true;
    },
    postCarryRoll(ref, carryCash) {
      const key = _resolveSwap(ref);
      if (!key || carryCash <= 0) return false;
      swaps.get(key).carryAccrued += carryCash;
      return true;
    },
    substituteSwapCollateral(ref, releasePar, addPar, nextHaircutBps) {
      const key = _resolveSwap(ref);
      if (!key || releasePar < 0 || addPar < 0 || (releasePar === 0 && addPar === 0)) return false;
      const sw = swaps.get(key);
      if (releasePar > sw.postedPar || nextHaircutBps < 0 || nextHaircutBps >= 5000) return false;
      return _rebalancePostedPar(sw, _getDesk(sw.did), releasePar, addPar, nextHaircutBps);
    },
    amortizeSwapPrincipal(ref, payCash) {
      const key = _resolveSwap(ref);
      if (!key || payCash <= 0) return false;
      const sw = swaps.get(key);
      const d = _getDesk(sw.did);
      if (payCash >= sw.principal || d.cashAccount < payCash) return false;
      d.cashAccount -= payCash;
      liquidityVault += payCash;
      sw.principal -= payCash;
      return true;
    },
    drawAdditionalSwapCash(ref, addCash) {
      const key = _resolveSwap(ref);
      if (!key || addCash <= 0) return false;
      const sw = swaps.get(key);
      return _drawExtraNotional(sw, _getDesk(sw.did), addCash);
    },
    novateSwapDesk(ref, nextDid, novationFee = 3) {
      const key = _resolveSwap(ref);
      if (!key || novationFee < 0) return false;
      const sw = swaps.get(key);
      if (sw.did === nextDid) return false;
      return _novateSwapDesk(sw, nextDid, novationFee);
    },
    matureAndUnwindSwap(ref) {
      const key = _resolveSwap(ref);
      if (!key) return false;
      const sw = swaps.get(key);
      if (!_unwindMaturedSwap(sw, _getDesk(sw.did))) return false;
      _rebindTicket(sw.ticketCode, null, key);
      swaps.delete(key);
      return true;
    },
    liquidateDefaultedSwap(ref) {
      const key = _resolveSwap(ref);
      if (!key) return false;
      const sw = swaps.get(key);
      pledgedCustodyPar -= sw.postedPar;
      auctionedDefaultPar += sw.postedPar;
      _getDesk(sw.did).openSwaps -= 1;
      _rebindTicket(sw.ticketCode, null, key);
      swaps.delete(key);
      return true;
    },
    snapshot() {
      let deskCashSum = 0, deskFreeParSum = 0, swapRefSum = 0, minDeskCash = 0;
      const deskParByDesk = {};
      for (const [id, d] of desks.entries()) {
        deskCashSum += d.cashAccount;
        deskFreeParSum += d.unencumberedPar;
        swapRefSum += d.openSwaps;
        if (d.cashAccount < minDeskCash) minDeskCash = d.cashAccount;
        deskParByDesk[id] = d.unencumberedPar;
      }
      return {
        seedCashPool, liquidityVault, carryFeeIncome, deskCashSum, minDeskCash,
        seedBondParPool, sovereignParReserve, pledgedCustodyPar, auctionedDefaultPar, deskFreeParSum,
         deskParByDesk, swapCount: swaps.size, ticketCount: ticketLookup.size, swapRefSum,
      };
    },
  };
}`;

const FXSWAP_BUGGY = FXSWAP_ORACLE.replace(
`    pledgedCustodyPar += netDelta;
    sw.postedPar = nextPar;`,
`    pledgedCustodyPar += netDelta;
    sw.postedPar += addPar;`
);

const FXSWAP_DECOY = FXSWAP_BUGGY.replace(
`    pledgedCustodyPar -= sw.postedPar;
    desk.unencumberedPar += sw.postedPar;`,
`    const release = Math.min(pledgedCustodyPar, sw.postedPar);
    pledgedCustodyPar -= release;
    desk.unencumberedPar += release;`
);

const FXSWAP_OPS_26 = [
  { op: 'capitalizeDesk', args: ['DK1', 100, 220] },
  { op: 'capitalizeDesk', args: ['DK2', 80, 180] },
  { op: 'bookFxSwap', args: ['SW1', 'TK1', 'DK1', 100, 1000, 70] },
  { op: 'bookFxSwap', args: ['SW2', 'TK2', 'DK2', 60, 1000, 40] },
  { op: 'substituteSwapCollateral', args: ['TK1', 40, 50, 1000] }, // Step 5 (t_fault=5): SW1.postedPar=150 instead of 110!
  { op: 'postCarryRoll', args: ['TK2', 5] },
  { op: 'matureAndUnwindSwap', args: ['TK2'] },
  { op: 'postCarryRoll', args: ['TK1', 6] },
  { op: 'amortizeSwapPrincipal', args: ['TK1', 20] },
  { op: 'reissueTicketCode', args: ['SW1', 'TK1X'] },
  { op: 'bookFxSwap', args: ['SW3', 'TK3', 'DK2', 25, 1000, 15] },
  { op: 'postCarryRoll', args: ['TK3', 2] },
  { op: 'capitalizeDesk', args: ['DK3', 60, 120] },
  { op: 'postCarryRoll', args: ['TK1X', 4] },
  { op: 'reissueTicketCode', args: ['TK3', 'TK3X'] },
  { op: 'matureAndUnwindSwap', args: ['TK1X'] },                   // Step 16 (t*=16, nu=11): pledgedCustodyPar = 135 - 150 = -15!
  { op: 'matureAndUnwindSwap', args: ['TK3X'] },
  { op: 'bookFxSwap', args: ['SW4', 'TK4', 'DK3', 80, 1000, 50] },
  { op: 'substituteSwapCollateral', args: ['TK4', 20, 10, 1000] },
  { op: 'postCarryRoll', args: ['TK4', 3] },
  { op: 'matureAndUnwindSwap', args: ['TK4'] },
  { op: 'bookFxSwap', args: ['SW5', 'TK5', 'DK1', 50, 1000, 30] },
  { op: 'liquidateDefaultedSwap', args: ['TK5'] },
  { op: 'bookFxSwap', args: ['SW6', 'TK6', 'DK2', 40, 1000, 20] },
  { op: 'postCarryRoll', args: ['TK6', 2] },
  { op: 'matureAndUnwindSwap', args: ['TK6'] },
];

export const TASKS_B = [
  {
    id: 'reinsurance-cat-treaty',
    fnName: 'createCatTreatyLedger',
    initArgs: [1400],
    faultStep: 5,
    expectedDivergenceStep: 16,
    oracleCode: TREATY_ORACLE,
    buggyCode: TREATY_BUGGY,
    bandaidDecoyCode: TREATY_DECOY,
    overview: [
      '`createCatTreatyLedger(seedPool)` tracks catastrophe reinsurance treaties backed by cedant cash collateral and letters of credit (LOC) across loss claim settlements with audit holdbacks, layer reinstatements, full limit exhaustions, mid-term commutations, and idle LOC expirations.',
      'Public invariants on `snapshot()`:',
      '- `INV-1` (Capital & collateral conservation): `poolCapital + claimsDisbursed + commutationFees + cashSum + locSum + lockedTreatySum === seedPool`.',
      '- `INV-2` (Treaty bijection & non-negative pools): `treatyCount === treatyRefSum && binderCount <= treatyCount && minPool >= 0`.',
    ].join('\n'),
    smokeTests: [
      'const t = createCatTreatyLedger(600);',
      'assert.equal(t.fundCedant("c1", 200, 60), true);',
      'assert.equal(t.bindCatTreaty("t1", "B1", "c1", 100, 1000), true);',
      'assert.equal(t.settleCatClaim("B1", 100), true);',
      'assert.equal(t.exhaustAndReleaseAudit("B1"), true);',
      'assert.equal(t.expireIdleLoc("c1"), 0);',
    ].join('\n'),
    integrationScenario: { name: 'cat-treaty-26', operations: TREATY_OPS_26 },
    invariants: [
      {
        id: 'INV-1',
        name: 'Capital and collateral conservation',
        check(a) {
          const sum = a.poolCapital + a.claimsDisbursed + a.commutationFees + a.cashSum + a.locSum + a.lockedTreatySum;
          return sum === a.seedPool
            ? { ok: true }
            : { ok: false, expected: a.seedPool, actual: sum, residual: sum - a.seedPool, detail: `Capital sum ${sum} !== ${a.seedPool}` };
        },
      },
      {
        id: 'INV-2',
        name: 'Treaty reference bijection and non-negative pools',
        check(a) {
          const ok = a.treatyCount === a.treatyRefSum && a.binderCount <= a.treatyCount && a.minPool >= 0;
          return ok
            ? { ok: true }
            : { ok: false, expected: 'bijection && minPool>=0', actual: a.minPool, residual: a.minPool, detail: 'Treaty bijection or balance floor broken' };
        },
      },
    ],
    hiddenScenarios: [
      TREATY_OPS_26,
      [
        { op: 'fundCedant', args: ['c1', 90, 90] },
        { op: 'bindCatTreaty', args: ['t1', 'B1', 'c1', 150, 2000] },   // loc=90, cash=60
        { op: 'settleCatClaim', args: ['B1', 80] },                     // holdback=16, netPay=64 -> burns 60 cash + 4 loc (leaves 86 loc, 0 cash)
        { op: 'commuteTreatyMidTerm', args: ['B1', 6] },                // fee=6 from loc -> must refund 80 loc!
        { op: 'expireIdleLoc', args: ['c1'] },                          // catches decoy cash refund!
      ],
      [
        { op: 'fundCedant', args: ['c1', 120, 80] },
        { op: 'bindCatTreaty', args: ['t1', 'B1', 'c1', 120, 1000] },
        { op: 'settleCatClaim', args: ['B1', 50] },
        { op: 'reinstateTreatyLimit', args: ['B1', 30] },
        { op: 'settleCatClaim', args: ['B1', 40] },
        { op: 'commuteTreatyMidTerm', args: ['B1', 4] },
        { op: 'expireIdleLoc', args: ['c1'] },
      ],
    ],
  },
  {
    id: 'fab-wafer-mask-reticle',
    fnName: 'createWaferLotFoundry',
    initArgs: [180, 1100],
    faultStep: 5,
    expectedDivergenceStep: 16,
    oracleCode: FOUNDRY_ORACLE,
    buggyCode: FOUNDRY_BUGGY,
    bandaidDecoyCode: FOUNDRY_DECOY,
    overview: [
      '`createWaferLotFoundry(maxChamberSlots, initialBudget)` schedules semiconductor wafer lots backed by client prepay cash and shuttle mask grants across lithography stage burns, chamber expansions, barcode relabeling, tape-out completions, lot aborts, and idle grant reclamations.',
      'Public invariants on `snapshot()`:',
      '- `INV-1` (Foundry budget conservation): `unallocatedPool + fabRevenue + reclaimedMaskGrants + cashSum + grantSum + lockedEscrowSum === initialBudget`.',
      '- `INV-2` (Chamber slot capacity & lot bijection): `freeSlots + usedSlotsSum === maxChamberSlots && lotCount === lotRefSum && barcodeCount <= lotCount`.',
    ].join('\n'),
    smokeTests: [
      'const f = createWaferLotFoundry(100, 500);',
      'assert.equal(f.fundFabClient("c1", 120, 20, 0), true);',
      'assert.equal(f.startWaferLot("w1", "B1", "c1", 20, 50, true), true);',
      'assert.equal(f.commitLithoStep("B1", 15, 5), true);',
      'assert.equal(f.abortWaferLot("B1", 0), true);',
      'assert.equal(f.reclaimIdleMaskGrants("c1"), 5);',
    ].join('\n'),
    integrationScenario: { name: 'wafer-foundry-26', operations: FOUNDRY_OPS_26 },
    invariants: [
      {
        id: 'INV-1',
        name: 'Foundry budget conservation',
        check(a) {
          const sum = a.unallocatedPool + a.fabRevenue + a.reclaimedMaskGrants + a.cashSum + a.grantSum + a.lockedEscrowSum;
          return sum === a.initialBudget
            ? { ok: true }
            : { ok: false, expected: a.initialBudget, actual: sum, residual: sum - a.initialBudget, detail: `Budget sum ${sum} !== ${a.initialBudget}` };
        },
      },
      {
        id: 'INV-2',
        name: 'Chamber slot capacity and lot count bijection',
        check(a) {
          const ok = a.freeSlots + a.usedSlotsSum === a.maxChamberSlots && a.lotCount === a.lotRefSum && a.barcodeCount <= a.lotCount;
          return ok
            ? { ok: true }
            : { ok: false, expected: a.maxChamberSlots, actual: a.freeSlots + a.usedSlotsSum, residual: (a.freeSlots + a.usedSlotsSum) - a.maxChamberSlots, detail: 'Slot capacity mismatch' };
        },
      },
    ],
    hiddenScenarios: [
      FOUNDRY_OPS_26,
      [
        { op: 'fundFabClient', args: ['c1', 100, 20, 15] },
        { op: 'startWaferLot', args: ['w1', 'B1', 'c1', 30, 50, true] }, // grant=20, voucher=15, cash=15
        { op: 'commitLithoStep', args: ['B1', 25, 10] },                 // burns 20 grant + 5 voucher -> leaves 10 voucher, 15 cash!
        { op: 'abortWaferLot', args: ['B1', 0] },
        { op: 'reclaimIdleMaskGrants', args: ['c1'] },                   // must sweep 10 remaining voucher (decoy sweeps 0!)
      ],
      [
        { op: 'fundFabClient', args: ['c1', 140, 18] },
        { op: 'startWaferLot', args: ['w1', 'B1', 'c1', 20, 40, true] },
        { op: 'commitLithoStep', args: ['B1', 26, 0] },
        { op: 'addChamberCapacity', args: ['B1', 10, 12] },
        { op: 'commitLithoStep', args: ['B1', 10, 5] },
        { op: 'abortWaferLot', args: ['B1', 4] },
        { op: 'reclaimIdleMaskGrants', args: ['c1'] },
      ],
    ],
  },
  {
    id: 'grid-ancillary-reserve-bid',
    fnName: 'createGridReserveAggregator',
    initArgs: [600, 500],
    faultStep: 4,
    expectedDivergenceStep: 16,
    oracleCode: GRID_ORACLE,
    buggyCode: GRID_BUGGY,
    bandaidDecoyCode: GRID_DECOY,
    overview: [
      '`createGridReserveAggregator(maxGridMW, initialBondPool)` coordinates dual-tier (peak + baseload) grid reserve commitments and operator performance bonds across peak shedding, peak rearming, baseload adjustments, telemetry fines, and unit decommissioning.',
      'Public invariants on `snapshot()`:',
      '- `INV-1` (Grid MW tier conservation): `freeGridMW + peakCommittedMW + baseCommittedMW === maxGridMW && peakCommittedMW + baseCommittedMW === unitTotalMWSum && peakCommittedMW >= 0 && baseCommittedMW >= 0`.',
      '- `INV-2` (Operator bond conservation & unit bijection): `bondPool + dispatchPenalties + operatorBondSum + lockedDepositSum === initialBondPool && unitCount === unitRefSum`.',
    ].join('\n'),
    smokeTests: [
      'const g = createGridReserveAggregator(300, 200);',
      'assert.equal(g.fundGridOperator("o1", 80), true);',
      'assert.equal(g.commitDualReserve("u1", "M1", "o1", 40, 60, 12), true);',
      'assert.equal(g.adjustBaseloadMW("M1", 20), true);',
      'assert.equal(g.decommissionUnit("M1", 1000), true);',
    ].join('\n'),
    integrationScenario: { name: 'grid-reserve-26', operations: GRID_OPS_26 },
    invariants: [
      {
        id: 'INV-1',
        name: 'Grid MW tier capacity conservation',
        check(a) {
          const sum = a.freeGridMW + a.peakCommittedMW + a.baseCommittedMW;
          const ok = sum === a.maxGridMW &&
            (a.peakCommittedMW + a.baseCommittedMW === a.unitTotalMWSum) &&
            a.peakCommittedMW >= 0 && a.baseCommittedMW >= 0 && a.freeGridMW >= 0;
          return ok
            ? { ok: true }
            : { ok: false, expected: { maxGridMW: a.maxGridMW, unitTotalMWSum: a.unitTotalMWSum }, actual: { sum, peakCommittedMW: a.peakCommittedMW }, residual: a.peakCommittedMW, detail: `Grid MW tier mismatch (peakCommittedMW=${a.peakCommittedMW})` };
        },
      },
      {
        id: 'INV-2',
        name: 'Operator bond conservation and unit bijection',
        check(a) {
          const sum = a.bondPool + a.dispatchPenalties + a.operatorBondSum + a.lockedDepositSum;
          const ok = sum === a.initialBondPool && a.unitCount === a.unitRefSum && a.meterCount <= a.unitCount;
          return ok
            ? { ok: true }
            : { ok: false, expected: a.initialBondPool, actual: sum, residual: sum - a.initialBondPool, detail: 'Bond conservation violated' };
        },
      },
    ],
    hiddenScenarios: [
      GRID_OPS_26,
      [
        { op: 'fundGridOperator', args: ['o1', 100] },
        { op: 'commitDualReserve', args: ['u1', 'M1', 'o1', 50, 70, 10] },
        { op: 'shedPeakSlice', args: ['M1'] },
        { op: 'rearmPeakSlice', args: ['M1', 25, 3] },
        { op: 'shedPeakSlice', args: ['M1'] },                          // second shed catches decoy in _releaseUnitCapacity!
        { op: 'decommissionUnit', args: ['M1', 0] },
      ],
      [
        { op: 'fundGridOperator', args: ['o1', 100] },
        { op: 'commitDualReserve', args: ['u1', 'M1', 'o1', 30, 50, 15] },
        { op: 'shedPeakSlice', args: ['M1'] },
        { op: 'adjustBaseloadMW', args: ['M1', 15] },
        { op: 'rearmPeakSlice', args: ['M1', 20, 3] },
        { op: 'shedPeakSlice', args: ['M1'] },
        { op: 'rearmPeakSlice', args: ['M1', 10, 3] },
        { op: 'decommissionUnit', args: ['M1', 2000] },
      ],
    ],
  },
  {
    id: 'nvme-zns-zone-compactor',
    fnName: 'createZnsZoneCompactor',
    initArgs: [800],
    faultStep: 5,
    expectedDivergenceStep: 15,
    oracleCode: ZNS_ORACLE,
    buggyCode: ZNS_BUGGY,
    bandaidDecoyCode: ZNS_DECOY,
    overview: [
      '`createZnsZoneCompactor(maxFlashBlocks)` tracks NVMe Zoned Namespace flash block capacity across open zones, LBA handle remappings, invalidated stale blocks, open-zone coalescing, archive sealing, archive GC compactions, and archive unlinks.',
      'Public invariants on `snapshot()`:',
      '- `INV-1` (Physical flash block conservation): `freeBlocks + openZoneLiveBlocks + sealedArchiveBlocks + stalePendingBlocks === maxFlashBlocks`.',
      '- `INV-2` (Non-negative pools & namespace bijection): `openZoneLiveBlocks >= 0 && stalePendingBlocks >= 0 && openZoneCount === openRefSum && archiveCount === archiveRefSum`.',
    ].join('\n'),
    smokeTests: [
      'const z = createZnsZoneCompactor(400);',
      'assert.equal(z.allocateOpenZone("z1", "H1", "ns1", 40, 5), true);',
      'assert.equal(z.invalidateZoneBlocks("H1", 12), true);',
      'assert.equal(z.sealZoneToArchive("H1", "a1"), true);',
      'assert.equal(z.unlinkArchive("a1"), true);',
    ].join('\n'),
    integrationScenario: { name: 'zns-compactor-26', operations: ZNS_OPS_26 },
    invariants: [
      {
        id: 'INV-1',
        name: 'Physical flash block conservation',
        check(a) {
          const sum = a.freeBlocks + a.openZoneLiveBlocks + a.sealedArchiveBlocks + a.stalePendingBlocks;
          return sum === a.maxFlashBlocks
            ? { ok: true }
            : { ok: false, expected: a.maxFlashBlocks, actual: sum, residual: sum - a.maxFlashBlocks, detail: 'Flash blocks out of conservation' };
        },
      },
      {
        id: 'INV-2',
        name: 'Non-negative block pools and namespace reference bijection',
        check(a) {
          const ok = a.openZoneLiveBlocks >= 0 && a.stalePendingBlocks >= 0 &&
            a.openZoneCount === a.openRefSum && a.archiveCount === a.archiveRefSum && a.handleCount <= a.openZoneCount;
          return ok
            ? { ok: true }
            : { ok: false, expected: 'pools>=0 && counts match', actual: { openZoneLiveBlocks: a.openZoneLiveBlocks, stalePendingBlocks: a.stalePendingBlocks }, residual: a.openZoneLiveBlocks, detail: `Pool underflow (openZoneLiveBlocks=${a.openZoneLiveBlocks})` };
        },
      },
    ],
    hiddenScenarios: [
      ZNS_OPS_26,
      [
        { op: 'allocateOpenZone', args: ['z1', 'H1', 'ns1', 30, 4] },
        { op: 'allocateOpenZone', args: ['z2', 'H2', 'ns1', 30, 4] },
        { op: 'allocateOpenZone', args: ['z3', 'H3', 'ns2', 50, 5] },   // cushion exposes decoy clamp!
        { op: 'invalidateZoneBlocks', args: ['H2', 15] },
        { op: 'coalesceOpenZones', args: ['H1', 'H2'] },
        { op: 'sealZoneToArchive', args: ['H1', 'a1'] },
      ],
      [
        { op: 'allocateOpenZone', args: ['z1', 'H1', 'ns1', 40, 4] },
        { op: 'allocateOpenZone', args: ['z2', 'H2', 'ns1', 25, 3] },
        { op: 'invalidateZoneBlocks', args: ['H1', 8] },
        { op: 'invalidateZoneBlocks', args: ['H2', 10] },
        { op: 'coalesceOpenZones', args: ['H1', 'H2'] },
        { op: 'sealZoneToArchive', args: ['H1', 'a1'] },
        { op: 'unlinkArchive', args: ['a1'] },
      ],
    ],
  },
  {
    id: 'prime-fx-swap-margin',
    fnName: 'createFxSwapClearingEngine',
    initArgs: [1000, 1000],
    faultStep: 5,
    expectedDivergenceStep: 16,
    oracleCode: FXSWAP_ORACLE,
    buggyCode: FXSWAP_BUGGY,
    bandaidDecoyCode: FXSWAP_DECOY,
    overview: [
      '`createFxSwapClearingEngine(seedCashPool, seedBondParPool)` clears FX swap liquidity lines collateralized by haircutted sovereign bond par across carry rolls, collateral substitutions, partial principal amortizations, matured unwinds, and default liquidations.',
      'Public invariants on `snapshot()`:',
      '- `INV-1` (Cash liquidity conservation): `liquidityVault + carryFeeIncome + deskCashSum === seedCashPool && minDeskCash >= 0`.',
      '- `INV-2` (Sovereign bond par conservation & custody solvency): `sovereignParReserve + pledgedCustodyPar + auctionedDefaultPar + deskFreeParSum === seedBondParPool && pledgedCustodyPar >= 0 && swapCount === swapRefSum`.',
    ].join('\n'),
    smokeTests: [
      'const fx = createFxSwapClearingEngine(500, 500);',
      'assert.equal(fx.capitalizeDesk("d1", 60, 120), true);',
      'assert.equal(fx.bookFxSwap("s1", "T1", "d1", 100, 1000, 80), true);',
      'assert.equal(fx.postCarryRoll("T1", 5), true);',
      'assert.equal(fx.matureAndUnwindSwap("T1"), true);',
    ].join('\n'),
    integrationScenario: { name: 'fx-swap-clearing-26', operations: FXSWAP_OPS_26 },
    invariants: [
      {
        id: 'INV-1',
        name: 'Cash liquidity conservation',
        check(a) {
          const sum = a.liquidityVault + a.carryFeeIncome + a.deskCashSum;
          return (sum === a.seedCashPool && a.minDeskCash >= 0)
            ? { ok: true }
            : { ok: false, expected: a.seedCashPool, actual: sum, residual: sum - a.seedCashPool, detail: 'Cash conservation violated' };
        },
      },
      {
        id: 'INV-2',
        name: 'Sovereign bond par conservation and custody solvency',
        check(a) {
          const sum = a.sovereignParReserve + a.pledgedCustodyPar + a.auctionedDefaultPar + a.deskFreeParSum;
          const ok = sum === a.seedBondParPool && a.pledgedCustodyPar >= 0 && a.swapCount === a.swapRefSum && a.ticketCount <= a.swapCount;
          return ok
            ? { ok: true }
            : { ok: false, expected: 'par conserved && pledgedCustodyPar>=0', actual: { sum, pledgedCustodyPar: a.pledgedCustodyPar }, residual: a.pledgedCustodyPar, detail: `Custody par underflow (${a.pledgedCustodyPar})` };
        },
      },
    ],
    hiddenScenarios: [
      FXSWAP_OPS_26,
      [
        { op: 'capitalizeDesk', args: ['d1', 50, 150] },
        { op: 'capitalizeDesk', args: ['d2', 50, 150] },
        { op: 'bookFxSwap', args: ['s1', 'T1', 'd1', 100, 1000, 60] },
        { op: 'bookFxSwap', args: ['s2', 'T2', 'd2', 100, 1000, 60] },
        { op: 'substituteSwapCollateral', args: ['T1', 30, 10, 1000] },
        { op: 'matureAndUnwindSwap', args: ['T1'] },                    // decoy steals 30 par from s2!
        { op: 'liquidateDefaultedSwap', args: ['T2'] },                 // catches decoy!
      ],
      [
        { op: 'capitalizeDesk', args: ['d1', 80, 200] },
        { op: 'bookFxSwap', args: ['s1', 'T1', 'd1', 120, 1000, 80] },
        { op: 'substituteSwapCollateral', args: ['T1', 40, 20, 1000] },
        { op: 'amortizeSwapPrincipal', args: ['T1', 30] },
        { op: 'substituteSwapCollateral', args: ['T1', 30, 0, 1000] },
        { op: 'matureAndUnwindSwap', args: ['T1'] },
      ],
    ],
  },
];
