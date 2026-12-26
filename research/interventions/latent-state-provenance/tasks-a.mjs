// Tasks 1-5 for latent-state-provenance: 185-235 line multi-helper legacy modules
// with ZERO per-method operational spec bullets (overview + top-level INV-1/INV-2 only),
// 3 passing smoke tests, 26-step integration workload (nu >= 11), and step-t* band-aid decoys.
// Strictly disjoint from calibration domains (Airline Miles & Pharma Cold-Chain).

const SPECTRUM_ORACLE = `function createSpectrumBidClearing(seedTreasury) {
  let centralTreasury = seedTreasury;
  let treasuryAwarded = 0;
  let feeVault = 0;
  let forfeitedCredits = 0;
  const bidders = new Map();
  const bids = new Map();
  const callSignIndex = new Map();

  function _ensureBidder(bidderId) {
    if (!bidders.has(bidderId)) {
      bidders.set(bidderId, { cashBalance: 0, ruralCredit: 0, pioneerGrant: 0, activeBids: 0 });
    }
    return bidders.get(bidderId);
  }

  function _allocBidBacking(acct, grossBid, filingDeposit) {
    const ruralCap = Math.floor(grossBid * 0.5);
    const ruralSlice = Math.min(acct.ruralCredit, ruralCap);
    const afterRural = grossBid - ruralSlice;
    const pioneerSlice = Math.min(acct.pioneerGrant, Math.floor(afterRural * 0.4));
    const cashSlice = afterRural - pioneerSlice;
    if (acct.cashBalance < cashSlice + filingDeposit) return null;
    acct.cashBalance -= (cashSlice + filingDeposit);
    acct.ruralCredit -= ruralSlice;
    acct.pioneerGrant -= pioneerSlice;
    return { ruralSlice, pioneerSlice, cashSlice, filingDeposit };
  }

  function _scaleDownSlices(rec, dropBlocks) {
    const origBlocks = rec.blocks;
    const bidDrop = Math.floor((rec.grossBid * dropBlocks) / origBlocks);
    const depDrop = Math.floor((rec.filingDeposit * dropBlocks) / origBlocks);
    const ruralDrop = Math.min(rec.ruralSlice, Math.floor((rec.ruralSlice * dropBlocks) / origBlocks));
    const rem = bidDrop - ruralDrop;
    const pioneerDrop = Math.min(rec.pioneerSlice, rem);
    const cashDrop = rem - pioneerDrop;
    rec.blocks -= dropBlocks;
    rec.grossBid -= bidDrop;
    rec.filingDeposit -= depDrop;
    rec.ruralSlice -= ruralDrop;
    rec.pioneerSlice -= pioneerDrop;
    rec.cashSlice -= cashDrop;
    return { bidDrop, depDrop, ruralDrop, pioneerDrop, cashDrop };
  }

  function _foldDepositOnRaise(rec, acct, raiseAmt) {
    const depApplied = Math.min(rec.filingDeposit, raiseAmt);
    const freshNeeded = raiseAmt - depApplied;
    const ruralAdd = Math.min(acct.ruralCredit, Math.floor(freshNeeded * 0.5));
    const cashAdd = freshNeeded - ruralAdd;
    if (acct.cashBalance < cashAdd) return false;
    acct.ruralCredit -= ruralAdd;
    acct.cashBalance -= cashAdd;
    rec.filingDeposit -= depApplied;
    rec.grossBid += raiseAmt;
    rec.ruralSlice += ruralAdd;
    rec.cashSlice += (cashAdd + depApplied);
    rec.round += 1;
    return true;
  }

  function _computeWithdrawRefund(rec, penaltyBps) {
    const penalty = Math.floor((rec.grossBid * penaltyBps) / 10000);
    const penCash = Math.min(rec.cashSlice, penalty);
    const rem1 = penalty - penCash;
    const penPioneer = Math.min(rec.pioneerSlice, rem1);
    const penRural = rem1 - penPioneer;
    return {
      penalty,
      retCash: (rec.cashSlice - penCash) + rec.filingDeposit,
      retPioneer: rec.pioneerSlice - penPioneer,
      retRural: rec.ruralSlice - penRural,
    };
  }

  function _rebindCallSign(prevSign, nextSign, bidId) {
    if (prevSign && callSignIndex.get(prevSign) === bidId) callSignIndex.delete(prevSign);
    if (nextSign) callSignIndex.set(nextSign, bidId);
  }

  function _resolveBidKey(ref) {
    if (bids.has(ref)) return ref;
    return callSignIndex.get(ref) ?? null;
  }

  return {
    fundBidder(bidderId, cash, ruralCredit = 0, pioneerGrant = 0) {
      const sum = cash + ruralCredit + pioneerGrant;
      if (cash < 0 || ruralCredit < 0 || pioneerGrant < 0 || sum <= 0 || sum > centralTreasury) return false;
      const b = _ensureBidder(bidderId);
      centralTreasury -= sum;
      b.cashBalance += cash;
      b.ruralCredit += ruralCredit;
      b.pioneerGrant += pioneerGrant;
      return true;
    },
    placeSpectrumBid(bidId, callSign, bidderId, blocks, pricePerBlock, filingDeposit = 14) {
      if (bids.has(bidId) || (callSign && callSignIndex.has(callSign))) return false;
      if (blocks <= 0 || pricePerBlock <= 0 || filingDeposit < 0) return false;
      const b = _ensureBidder(bidderId);
      const grossBid = blocks * pricePerBlock;
      const alloc = _allocBidBacking(b, grossBid, filingDeposit);
      if (!alloc) return false;
      b.activeBids += 1;
      bids.set(bidId, {
        bidderId,
        callSign: callSign || null,
        blocks,
        round: 1,
        grossBid,
        filingDeposit: alloc.filingDeposit,
        ruralSlice: alloc.ruralSlice,
        pioneerSlice: alloc.pioneerSlice,
        cashSlice: alloc.cashSlice,
      });
      _rebindCallSign(null, callSign, bidId);
      return true;
    },
    rotateCallSign(ref, nextSign) {
      const key = _resolveBidKey(ref);
      if (!key || !nextSign || callSignIndex.has(nextSign)) return false;
      const rec = bids.get(key);
      _rebindCallSign(rec.callSign, nextSign, key);
      rec.callSign = nextSign;
      return true;
    },
    reduceBidBlocks(ref, dropBlocks, forfeitDropped = false) {
      const key = _resolveBidKey(ref);
      if (!key) return false;
      const rec = bids.get(key);
      if (dropBlocks <= 0 || dropBlocks >= rec.blocks) return false;
      const d = _scaleDownSlices(rec, dropBlocks);
      if (forfeitDropped) {
        treasuryAwarded += d.bidDrop;
        feeVault += d.depDrop;
      } else {
        const b = _ensureBidder(rec.bidderId);
        b.cashBalance += (d.cashDrop + d.depDrop);
        b.ruralCredit += d.ruralDrop;
        b.pioneerGrant += d.pioneerDrop;
      }
      return true;
    },
    raiseStandingBid(ref, raiseAmt) {
      const key = _resolveBidKey(ref);
      if (!key || raiseAmt <= 0) return false;
      const rec = bids.get(key);
      return _foldDepositOnRaise(rec, _ensureBidder(rec.bidderId), raiseAmt);
    },
    assignBidEntity(ref, nextBidderId, transferFee = 4) {
      const key = _resolveBidKey(ref);
      if (!key || transferFee < 0) return false;
      const rec = bids.get(key);
      if (rec.bidderId === nextBidderId) return false;
      const dst = _ensureBidder(nextBidderId);
      if (dst.cashBalance < transferFee) return false;
      const src = _ensureBidder(rec.bidderId);
      dst.cashBalance -= transferFee;
      feeVault += transferFee;
      src.activeBids -= 1;
      dst.activeBids += 1;
      rec.bidderId = nextBidderId;
      return true;
    },
    awardSpectrumLicense(ref) {
      const key = _resolveBidKey(ref);
      if (!key) return false;
      const rec = bids.get(key);
      treasuryAwarded += rec.grossBid;
      feeVault += rec.filingDeposit;
      _ensureBidder(rec.bidderId).activeBids -= 1;
      _rebindCallSign(rec.callSign, null, key);
      bids.delete(key);
      return true;
    },
    withdrawStandingBid(ref, penaltyBps = 2000) {
      const key = _resolveBidKey(ref);
      if (!key || penaltyBps < 0 || penaltyBps > 10000) return false;
      const rec = bids.get(key);
      const b = _ensureBidder(rec.bidderId);
      const out = _computeWithdrawRefund(rec, penaltyBps);
      feeVault += out.penalty;
      b.cashBalance += out.retCash;
      b.pioneerGrant += out.retPioneer;
      b.ruralCredit += out.retRural;
      b.activeBids -= 1;
      _rebindCallSign(rec.callSign, null, key);
      bids.delete(key);
      return true;
    },
    sweepExpiredCredits(bidderId) {
      const b = _ensureBidder(bidderId);
      if (b.activeBids > 0) return 0;
      const swept = b.ruralCredit + b.pioneerGrant;
      forfeitedCredits += swept;
      b.ruralCredit = 0;
      b.pioneerGrant = 0;
      return swept;
    },
    snapshot() {
      let cashSum = 0, ruralSum = 0, pioneerSum = 0, bidRefSum = 0, minBalance = 0;
      const bidderCash = {};
      for (const [id, b] of bidders.entries()) {
        cashSum += b.cashBalance;
        ruralSum += b.ruralCredit;
        pioneerSum += b.pioneerGrant;
        bidRefSum += b.activeBids;
        minBalance = Math.min(minBalance, b.cashBalance, b.ruralCredit, b.pioneerGrant);
        bidderCash[id] = b.cashBalance;
      }
      let lockedBidSum = 0;
      for (const rec of bids.values()) lockedBidSum += (rec.grossBid + rec.filingDeposit);
      return {
        seedTreasury, centralTreasury, treasuryAwarded, feeVault, forfeitedCredits,
        cashSum, ruralSum, pioneerSum, lockedBidSum,
        bidCount: bids.size, aliasCount: callSignIndex.size, bidRefSum, minBalance, bidderCash,
      };
    },
  };
}`;

const SPECTRUM_BUGGY = SPECTRUM_ORACLE.replace(
  'rec.cashSlice += (cashAdd + depApplied);',
  'rec.cashSlice += cashAdd;'
);

const SPECTRUM_DECOY = SPECTRUM_BUGGY.replace(
  'retCash: (rec.cashSlice - penCash) + rec.filingDeposit,',
  'retCash: (rec.grossBid + rec.filingDeposit) - penalty - (rec.pioneerSlice - penPioneer) - (rec.ruralSlice - penRural),'
);

// Wait: make sure SPECTRUM_DECOY fails hiddenScenarios (e.g. when reduceBidBlocks runs AFTER raiseStandingBid,
// rec.cashSlice was too small so reduceBidBlocks under-refunds cashDrop or penCash caps at wrong rec.cashSlice!).
const SPECTRUM_OPS_26 = [
  { op: 'fundBidder', args: ['B1', 250, 60, 40] },
  { op: 'fundBidder', args: ['B2', 200, 30, 20] },
  { op: 'placeSpectrumBid', args: ['L1', 'CS1', 'B1', 3, 30, 18] },
  { op: 'placeSpectrumBid', args: ['L2', 'CS2', 'B2', 2, 40, 14] },
  { op: 'raiseStandingBid', args: ['CS1', 40] },                 // Step 5 (t_fault=5): depApplied=18 omitted from cashSlice!
  { op: 'raiseStandingBid', args: ['CS2', 20] },
  { op: 'awardSpectrumLicense', args: ['CS2'] },
  { op: 'sweepExpiredCredits', args: ['B2'] },
  { op: 'fundBidder', args: ['B3', 180, 25, 15] },
  { op: 'placeSpectrumBid', args: ['L3', 'CS3', 'B3', 2, 30, 10] },
  { op: 'rotateCallSign', args: ['L1', 'CS1X'] },
  { op: 'reduceBidBlocks', args: ['CS1X', 1, true] },
  { op: 'assignBidEntity', args: ['CS1X', 'B2', 4] },
  { op: 'reduceBidBlocks', args: ['CS3', 1, false] },
  { op: 'awardSpectrumLicense', args: ['CS3'] },
  { op: 'withdrawStandingBid', args: ['CS1X', 2000] },           // Step 16 (t*=16, nu=11): INV-1 drops!
  { op: 'sweepExpiredCredits', args: ['B2'] },
  { op: 'sweepExpiredCredits', args: ['B3'] },
  { op: 'placeSpectrumBid', args: ['L4', 'CS4', 'B1', 2, 25, 12] },
  { op: 'raiseStandingBid', args: ['CS4', 20] },
  { op: 'withdrawStandingBid', args: ['CS4', 1000] },
  { op: 'sweepExpiredCredits', args: ['B1'] },
  { op: 'placeSpectrumBid', args: ['L5', 'CS5', 'B3', 2, 20, 8] },
  { op: 'rotateCallSign', args: ['CS5', 'CS5X'] },
  { op: 'awardSpectrumLicense', args: ['CS5X'] },
  { op: 'sweepExpiredCredits', args: ['B3'] },
];

const CARBON_ORACLE = `function createCarbonVintageRegistry(initialPool, maxRegistryTons) {
  let poolReserve = initialPool;
  let retiredRevenue = 0;
  let bufferForfeit = 0;
  let freeCapacityTons = maxRegistryTons;
  const developers = new Map();
  const batches = new Map();
  const serialLookup = new Map();

  function _ensureDev(devId) {
    if (!developers.has(devId)) {
      developers.set(devId, { cashEscrow: 0, bufferGrant: 0, forwardRebate: 0, openBatches: 0 });
    }
    return developers.get(devId);
  }

  function _lockBatchCollateral(dev, creditValue, serialFee) {
    const gross = creditValue + serialFee;
    const grantUsed = Math.min(dev.bufferGrant, Math.floor(creditValue * 0.5));
    const rem1 = gross - grantUsed;
    const rebateUsed = Math.min(dev.forwardRebate, rem1);
    const cashUsed = rem1 - rebateUsed;
    if (dev.cashEscrow < cashUsed) return null;
    dev.bufferGrant -= grantUsed;
    dev.forwardRebate -= rebateUsed;
    dev.cashEscrow -= cashUsed;
    return { grantUsed, rebateUsed, cashUsed };
  }

  function _coalescePeerBatches(dst, src, dev) {
    const freedFee = src.serialFee;
    const sumCash = dst.cashUsed + src.cashUsed;
    const sumRebate = dst.rebateUsed + src.rebateUsed;
    const sumGrant = dst.grantUsed + src.grantUsed;
    const retCash = Math.min(sumCash, freedFee);
    const retRebate = freedFee - retCash;
    dev.cashEscrow += retCash;
    dev.forwardRebate += retRebate;
    dst.tons += src.tons;
    dst.creditValue += src.creditValue;
    dst.cashUsed = sumCash - retCash;
    dst.rebateUsed = sumRebate - retRebate;
    dst.grantUsed = sumGrant;
  }

  function _carveChildBacking(parent, childTons, childValue, childSerialFee, dev) {
    if (dev.cashEscrow < childSerialFee) return null;
    dev.cashEscrow -= childSerialFee;
    const origTons = parent.tons;
    const childGrant = Math.min(parent.grantUsed, Math.floor((parent.grantUsed * childTons) / origTons));
    const rem = childValue - childGrant;
    const childRebate = Math.min(parent.rebateUsed, rem);
    const parentCashShare = rem - childRebate;
    const childCash = parentCashShare + childSerialFee;
    parent.tons -= childTons;
    parent.creditValue -= childValue;
    parent.grantUsed -= childGrant;
    parent.rebateUsed -= childRebate;
    parent.cashUsed -= parentCashShare;
    return { grantUsed: childGrant, rebateUsed: childRebate, cashUsed: childCash };
  }

  function _settleRevokeWaterfall(batch, levyAmt) {
    const cashPaid = Math.min(batch.cashUsed, levyAmt);
    const rem1 = levyAmt - cashPaid;
    const rebatePaid = Math.min(batch.rebateUsed, rem1);
    const grantPaid = rem1 - rebatePaid;
    return {
      levyAmt,
      retCash: batch.cashUsed - cashPaid,
      retRebate: batch.rebateUsed - rebatePaid,
      retGrant: batch.grantUsed - grantPaid,
    };
  }

  function _bindSerial(oldSer, nextSer, batchId) {
    if (oldSer && serialLookup.get(oldSer) === batchId) serialLookup.delete(oldSer);
    if (nextSer) serialLookup.set(nextSer, batchId);
  }

  function _findBatchKey(ref) {
    if (batches.has(ref)) return ref;
    return serialLookup.get(ref) ?? null;
  }

  return {
    fundDeveloper(devId, cash, bufferGrant = 0, forwardRebate = 0) {
      const sum = cash + bufferGrant + forwardRebate;
      if (cash < 0 || bufferGrant < 0 || forwardRebate < 0 || sum <= 0 || sum > poolReserve) return false;
      const d = _ensureDev(devId);
      poolReserve -= sum;
      d.cashEscrow += cash;
      d.bufferGrant += bufferGrant;
      d.forwardRebate += forwardRebate;
      return true;
    },
    mintVintageBatch(batchId, serial, devId, tons, valPerTon, serialFee = 14) {
      if (batches.has(batchId) || (serial && serialLookup.has(serial))) return false;
      if (tons <= 0 || tons > freeCapacityTons || valPerTon <= 0 || serialFee < 0) return false;
      const dev = _ensureDev(devId);
      const creditValue = tons * valPerTon;
      const locked = _lockBatchCollateral(dev, creditValue, serialFee);
      if (!locked) return false;
      freeCapacityTons -= tons;
      dev.openBatches += 1;
      batches.set(batchId, {
        devId,
        serial: serial || null,
        tons,
        disputed: false,
        creditValue,
        serialFee,
        grantUsed: locked.grantUsed,
        rebateUsed: locked.rebateUsed,
        cashUsed: locked.cashUsed,
      });
      _bindSerial(null, serial, batchId);
      return true;
    },
    reissueSerial(ref, nextSerial) {
      const key = _findBatchKey(ref);
      if (!key || !nextSerial || serialLookup.has(nextSerial)) return false;
      const b = batches.get(key);
      _bindSerial(b.serial, nextSerial, key);
      b.serial = nextSerial;
      return true;
    },
    mergeSiblingBatches(dstRef, srcRef) {
      const dk = _findBatchKey(dstRef);
      const sk = _findBatchKey(srcRef);
      if (!dk || !sk || dk === sk) return false;
      const dst = batches.get(dk);
      const src = batches.get(sk);
      if (dst.devId !== src.devId || dst.disputed || src.disputed) return false;
      const dev = _ensureDev(dst.devId);
      _coalescePeerBatches(dst, src, dev);
      dev.openBatches -= 1;
      _bindSerial(src.serial, null, sk);
      batches.delete(sk);
      return true;
    },
    carveSubBatch(ref, childId, childSerial, movedTons, childSerialFee = 10) {
      const key = _findBatchKey(ref);
      if (!key || batches.has(childId) || (childSerial && serialLookup.has(childSerial))) return false;
      const b = batches.get(key);
      if (movedTons <= 0 || movedTons >= b.tons || childSerialFee < 0) return false;
      const dev = _ensureDev(b.devId);
      const childVal = Math.floor((b.creditValue * movedTons) / b.tons);
      const slices = _carveChildBacking(b, movedTons, childVal, childSerialFee, dev);
      if (!slices) return false;
      dev.openBatches += 1;
      batches.set(childId, {
        devId: b.devId,
        serial: childSerial || null,
        tons: movedTons,
        disputed: b.disputed,
        creditValue: childVal,
        serialFee: childSerialFee,
        grantUsed: slices.grantUsed,
        rebateUsed: slices.rebateUsed,
        cashUsed: slices.cashUsed,
      });
      _bindSerial(null, childSerial, childId);
      return true;
    },
    setBatchDisputed(ref, flag) {
      const key = _findBatchKey(ref);
      if (!key) return false;
      batches.get(key).disputed = Boolean(flag);
      return true;
    },
    cancelReversedBatch(ref) {
      const key = _findBatchKey(ref);
      if (!key) return false;
      const b = batches.get(key);
      if (!b.disputed) return false;
      freeCapacityTons += b.tons;
      bufferForfeit += (b.creditValue + b.serialFee);
      _ensureDev(b.devId).openBatches -= 1;
      _bindSerial(b.serial, null, key);
      batches.delete(key);
      return true;
    },
    surrenderAndRefundBatch(ref, levyBps = 2500) {
      const key = _findBatchKey(ref);
      if (!key || levyBps < 0 || levyBps > 10000) return false;
      const b = batches.get(key);
      if (b.disputed) return false;
      const dev = _ensureDev(b.devId);
      const levy = Math.floor((b.creditValue * levyBps) / 10000);
      const out = _settleRevokeWaterfall(b, levy);
      freeCapacityTons += b.tons;
      retiredRevenue += out.levyAmt;
      dev.cashEscrow += out.retCash;
      dev.forwardRebate += out.retRebate;
      dev.bufferGrant += out.retGrant;
      dev.openBatches -= 1;
      _bindSerial(b.serial, null, key);
      batches.delete(key);
      return true;
    },
    sweepDormantGrants(devId) {
      const dev = _ensureDev(devId);
      if (dev.openBatches > 0) return 0;
      const swept = dev.bufferGrant;
      poolReserve += swept;
      dev.bufferGrant = 0;
      return swept;
    },
    snapshot() {
      let cashSum = 0, grantSum = 0, rebateSum = 0, batchRefSum = 0, minPool = 0;
      for (const d of developers.values()) {
        cashSum += d.cashEscrow;
        grantSum += d.bufferGrant;
        rebateSum += d.forwardRebate;
        batchRefSum += d.openBatches;
        minPool = Math.min(minPool, d.cashEscrow, d.bufferGrant, d.forwardRebate);
      }
      let lockedValueSum = 0, usedTons = 0;
      for (const b of batches.values()) {
        lockedValueSum += (b.creditValue + b.serialFee);
        usedTons += b.tons;
      }
      return {
        initialPool, poolReserve, retiredRevenue, bufferForfeit,
        cashSum, grantSum, rebateSum, lockedValueSum,
        maxRegistryTons, freeCapacityTons, usedTons,
        batchCount: batches.size, serialCount: serialLookup.size, batchRefSum, minPool,
      };
    },
  };
}`;

const CARBON_BUGGY = CARBON_ORACLE.replace(
  'parent.cashUsed -= parentCashShare;',
  'parent.cashUsed -= childCash;'
);

const CARBON_DECOY = CARBON_BUGGY.replace(
`      dev.cashEscrow += out.retCash;
      dev.forwardRebate += out.retRebate;
      dev.bufferGrant += out.retGrant;`,
`      const totalRefund = (b.creditValue + b.serialFee) - out.levyAmt;
      dev.bufferGrant += totalRefund;`
);

const CARBON_OPS_26 = [
  { op: 'fundDeveloper', args: ['D1', 240, 60, 40] },
  { op: 'fundDeveloper', args: ['D2', 200, 30, 20] },
  { op: 'mintVintageBatch', args: ['V1', 'SR1', 'D1', 40, 4, 14] },
  { op: 'mintVintageBatch', args: ['V2', 'SR2', 'D2', 20, 4, 14] },
  { op: 'carveSubBatch', args: ['SR1', 'V1B', 'SR1B', 15, 10] },  // Step 5 (t_fault=5): V1.cashUsed loses extra 10!
  { op: 'mintVintageBatch', args: ['V2B', 'SR2B', 'D2', 15, 4, 14] },
  { op: 'mergeSiblingBatches', args: ['SR2', 'SR2B'] },
  { op: 'surrenderAndRefundBatch', args: ['SR2', 2500] },
  { op: 'sweepDormantGrants', args: ['D2'] },
  { op: 'reissueSerial', args: ['V1', 'SR1X'] },
  { op: 'surrenderAndRefundBatch', args: ['SR1B', 2000] },
  { op: 'fundDeveloper', args: ['D3', 160, 25, 15] },
  { op: 'mintVintageBatch', args: ['V3', 'SR3', 'D3', 25, 4, 12] },
  { op: 'setBatchDisputed', args: ['SR3', true] },
  { op: 'cancelReversedBatch', args: ['SR3'] },
  { op: 'surrenderAndRefundBatch', args: ['SR1X', 2500] },        // Step 16 (t*=16, nu=11): INV-1 drops by -10!
  { op: 'sweepDormantGrants', args: ['D1'] },
  { op: 'sweepDormantGrants', args: ['D3'] },
  { op: 'mintVintageBatch', args: ['V4', 'SR4', 'D1', 30, 3, 12] },
  { op: 'carveSubBatch', args: ['SR4', 'V4B', 'SR4B', 10, 8] },
  { op: 'surrenderAndRefundBatch', args: ['SR4', 2000] },
  { op: 'surrenderAndRefundBatch', args: ['SR4B', 2000] },
  { op: 'mintVintageBatch', args: ['V5', 'SR5', 'D2', 20, 3, 10] },
  { op: 'reissueSerial', args: ['SR5', 'SR5X'] },
  { op: 'surrenderAndRefundBatch', args: ['SR5X', 1000] },
  { op: 'sweepDormantGrants', args: ['D2'] },
];

const CHARTER_ORACLE = `function createCharterBunkerLedger(maxFleetDwt, seedEscrow) {
  let freeDwt = maxFleetDwt;
  let centralBank = seedEscrow;
  let ownerHirePaid = 0;
  let expiredNotes = 0;
  const charterers = new Map();
  const charters = new Map();
  const fixtureMap = new Map();

  function _getCharterer(id) {
    if (!charterers.has(id)) {
      charterers.set(id, { cashVault: 0, bunkerNotes: 0, activeFixtures: 0 });
    }
    return charterers.get(id);
  }

  function _lockCharterEscrow(ch, depositNeeded) {
    const noteBacked = Math.min(ch.bunkerNotes, Math.floor(depositNeeded * 0.5));
    const cashBacked = depositNeeded - noteBacked;
    if (ch.cashVault < cashBacked) return null;
    ch.bunkerNotes -= noteBacked;
    ch.cashVault -= cashBacked;
    return { noteBacked, cashBacked };
  }

  function _burnVoyageLeg(rec, legHire) {
    const noteBurn = Math.min(rec.noteBacked, legHire);
    const cashBurn = legHire - noteBurn;
    rec.escrowHeld -= legHire;
    rec.noteBacked -= noteBurn;
    rec.cashBacked -= cashBurn;
    rec.completedLegs += 1;
    ownerHirePaid += legHire;
  }

  function _adjustCharterEscrow(rec, ch, deltaDwt, escrowDelta) {
    if (rec.dwt + deltaDwt <= 0 || deltaDwt > freeDwt) return false;
    if (escrowDelta > 0) {
      const noteAdd = Math.min(ch.bunkerNotes, escrowDelta);
      const cashAdd = escrowDelta - noteAdd;
      if (ch.cashVault < cashAdd) return false;
      ch.bunkerNotes -= noteAdd;
      ch.cashVault -= cashAdd;
      rec.escrowHeld += escrowDelta;
      rec.noteBacked += noteAdd;
      rec.cashBacked += cashAdd;
    } else if (escrowDelta < 0) {
      const rebate = -escrowDelta;
      if (rebate >= rec.escrowHeld) return false;
      const cashRef = Math.min(rec.cashBacked, rebate);
      const noteRef = rebate - cashRef;
      ch.cashVault += cashRef;
      ch.bunkerNotes += noteRef;
      rec.escrowHeld -= rebate;
      rec.cashBacked -= cashRef;
      rec.noteBacked -= noteRef;
    }
    freeDwt -= deltaDwt;
    rec.dwt += deltaDwt;
    return true;
  }

  function _settleRedelivery(rec, demurrageFee) {
    const cashFee = Math.min(rec.cashBacked, demurrageFee);
    const noteFee = demurrageFee - cashFee;
    return {
      demurrageFee,
      retCash: rec.cashBacked - cashFee,
      retNote: rec.noteBacked - noteFee,
    };
  }

  function _rebindFixtureCode(prevCode, nextCode, cid) {
    if (prevCode && fixtureMap.get(prevCode) === cid) fixtureMap.delete(prevCode);
    if (nextCode) fixtureMap.set(nextCode, cid);
  }

  function _resolveCharter(ref) {
    if (charters.has(ref)) return ref;
    return fixtureMap.get(ref) ?? null;
  }

  return {
    fundCharterer(chId, cash, bunkerNotes = 0) {
      const sum = cash + bunkerNotes;
      if (cash < 0 || bunkerNotes < 0 || sum <= 0 || sum > centralBank) return false;
      const ch = _getCharterer(chId);
      centralBank -= sum;
      ch.cashVault += cash;
      ch.bunkerNotes += bunkerNotes;
      return true;
    },
    fixVesselCharter(cid, fixtureCode, chId, dwt, escrowDeposit) {
      if (charters.has(cid) || (fixtureCode && fixtureMap.has(fixtureCode))) return false;
      if (dwt <= 0 || dwt > freeDwt || escrowDeposit <= 0) return false;
      const ch = _getCharterer(chId);
      const locked = _lockCharterEscrow(ch, escrowDeposit);
      if (!locked) return false;
      freeDwt -= dwt;
      ch.activeFixtures += 1;
      charters.set(cid, {
        chId,
        fixtureCode: fixtureCode || null,
        dwt,
        escrowHeld: escrowDeposit,
        noteBacked: locked.noteBacked,
        cashBacked: locked.cashBacked,
        completedLegs: 0,
      });
      _rebindFixtureCode(null, fixtureCode, cid);
      return true;
    },
    rotateFixtureCode(ref, nextCode) {
      const key = _resolveCharter(ref);
      if (!key || !nextCode || fixtureMap.has(nextCode)) return false;
      const rec = charters.get(key);
      _rebindFixtureCode(rec.fixtureCode, nextCode, key);
      rec.fixtureCode = nextCode;
      return true;
    },
    settleVoyageLeg(ref, legHire) {
      const key = _resolveCharter(ref);
      if (!key) return false;
      const rec = charters.get(key);
      if (legHire <= 0 || legHire >= rec.escrowHeld) return false;
      _burnVoyageLeg(rec, legHire);
      return true;
    },
    amendCharterTerms(ref, deltaDwt, escrowDelta) {
      const key = _resolveCharter(ref);
      if (!key) return false;
      const rec = charters.get(key);
      return _adjustCharterEscrow(rec, _getCharterer(rec.chId), deltaDwt, escrowDelta);
    },
    novateCharterer(ref, nextChId, novationFee = 3) {
      const key = _resolveCharter(ref);
      if (!key || novationFee < 0) return false;
      const rec = charters.get(key);
      if (rec.chId === nextChId) return false;
      const dst = _getCharterer(nextChId);
      if (dst.cashVault < novationFee) return false;
      const src = _getCharterer(rec.chId);
      dst.cashVault -= novationFee;
      ownerHirePaid += novationFee;
      src.activeFixtures -= 1;
      dst.activeFixtures += 1;
      rec.chId = nextChId;
      return true;
    },
    redeliverVessel(ref, demurrageFee = 0) {
      const key = _resolveCharter(ref);
      if (!key || demurrageFee < 0) return false;
      const rec = charters.get(key);
      if (demurrageFee > rec.escrowHeld) return false;
      const ch = _getCharterer(rec.chId);
      const out = _settleRedelivery(rec, demurrageFee);
      freeDwt += rec.dwt;
      ownerHirePaid += out.demurrageFee;
      ch.cashVault += out.retCash;
      ch.bunkerNotes += out.retNote;
      ch.activeFixtures -= 1;
      _rebindFixtureCode(rec.fixtureCode, null, key);
      charters.delete(key);
      return true;
    },
    sweepExpiredBunkerNotes(chId) {
      const ch = _getCharterer(chId);
      if (ch.activeFixtures > 0) return 0;
      const swept = ch.bunkerNotes;
      expiredNotes += swept;
      ch.bunkerNotes = 0;
      return swept;
    },
    snapshot() {
      let cashSum = 0, noteSum = 0, fixtureRefSum = 0, minPool = 0;
      for (const ch of charterers.values()) {
        cashSum += ch.cashVault;
        noteSum += ch.bunkerNotes;
        fixtureRefSum += ch.activeFixtures;
        minPool = Math.min(minPool, ch.cashVault, ch.bunkerNotes);
      }
      let activeDwtSum = 0, escrowHeldSum = 0;
      for (const c of charters.values()) {
        activeDwtSum += c.dwt;
        escrowHeldSum += c.escrowHeld;
      }
      return {
        maxFleetDwt, freeDwt, activeDwtSum,
        seedEscrow, centralBank, ownerHirePaid, expiredNotes,
        cashSum, noteSum, escrowHeldSum,
        charterCount: charters.size, aliasCount: fixtureMap.size, fixtureRefSum, minPool,
      };
    },
  };
}`;

const CHARTER_BUGGY = CHARTER_ORACLE.replace(
`      rec.escrowHeld -= rebate;
      rec.cashBacked -= cashRef;
      rec.noteBacked -= noteRef;`,
`      rec.escrowHeld -= rebate;
      rec.cashBacked -= noteRef;
      rec.noteBacked -= cashRef;`
);

const CHARTER_DECOY = CHARTER_BUGGY.replace(
`      ch.cashVault += out.retCash;
      ch.bunkerNotes += out.retNote;`,
`      ch.cashVault += (rec.escrowHeld - out.demurrageFee);`
);

const CHARTER_OPS_26 = [
  { op: 'fundCharterer', args: ['C1', 160, 12] },
  { op: 'fundCharterer', args: ['C2', 140, 4] },
  { op: 'fixVesselCharter', args: ['V1', 'FX1', 'C1', 60, 44] },   // note=12, cash=32
  { op: 'fixVesselCharter', args: ['V2', 'FX2', 'C2', 40, 30] },   // note=4, cash=26 (C2 note=0)
  { op: 'amendCharterTerms', args: ['FX1', -10, -18] },            // Step 5 (t_fault=5): V1.noteBacked becomes 12-18=-6!
  { op: 'settleVoyageLeg', args: ['FX2', 12] },
  { op: 'redeliverVessel', args: ['FX2', 2] },
  { op: 'sweepExpiredBunkerNotes', args: ['C2'] },
  { op: 'fundCharterer', args: ['C2', 20, 4] },                    // C2 note=4
  { op: 'fundCharterer', args: ['C3', 120, 15] },
  { op: 'fixVesselCharter', args: ['V3', 'FX3', 'C3', 50, 40] },
  { op: 'rotateFixtureCode', args: ['V1', 'FX1B'] },
  { op: 'novateCharterer', args: ['FX1B', 'C2', 3] },
  { op: 'settleVoyageLeg', args: ['FX3', 10] },
  { op: 'rotateFixtureCode', args: ['FX3', 'FX3B'] },
  { op: 'redeliverVessel', args: ['FX1B', 0] },                    // Step 16 (t*=16, nu=11): C2.bunkerNotes = 4 + (-6) = -2 < 0!
  { op: 'sweepExpiredBunkerNotes', args: ['C2'] },
  { op: 'redeliverVessel', args: ['FX3B', 4] },
  { op: 'sweepExpiredBunkerNotes', args: ['C3'] },
  { op: 'fixVesselCharter', args: ['V4', 'FX4', 'C1', 45, 36] },
  { op: 'amendCharterTerms', args: ['FX4', 10, 14] },
  { op: 'amendCharterTerms', args: ['FX4', -5, -10] },
  { op: 'redeliverVessel', args: ['FX4', 2] },
  { op: 'sweepExpiredBunkerNotes', args: ['C1'] },
  { op: 'fixVesselCharter', args: ['V5', 'FX5', 'C2', 30, 20] },
  { op: 'redeliverVessel', args: ['FX5', 0] },
];

const ENCLAVE_ORACLE = `function createEnclaveLeasePool(seedStakePool) {
  let stakeReserve = seedStakePool;
  let attestationFees = 0;
  let slashedTreasury = 0;
  const operators = new Map();
  const enclaves = new Map();
  const quoteTagMap = new Map();

  function _getOp(opId) {
    if (!operators.has(opId)) {
      operators.set(opId, { wallet: 0, slotCount: 0, auditCredits: 0 });
    }
    return operators.get(opId);
  }

  function _lockPrimaryStake(op, stakeAmt) {
    const creditUsed = Math.min(op.auditCredits, Math.floor(stakeAmt * 0.25));
    const cashUsed = stakeAmt - creditUsed;
    if (op.wallet < cashUsed) return null;
    op.auditCredits -= creditUsed;
    op.wallet -= cashUsed;
    return { creditUsed, cashUsed, total: stakeAmt };
  }

  function _refundPrimaryOut(op, bondAmt, fee) {
    op.wallet += (bondAmt - fee);
    op.slotCount -= 1;
    attestationFees += fee;
  }

  function _promoteStandbyNode(enc, topUpCash, switchFee) {
    const oldPrimary = _getOp(enc.primaryOp);
    const newPrimary = _getOp(enc.standbyOp);
    if (newPrimary.wallet < topUpCash || enc.primaryBond < switchFee) return false;
    _refundPrimaryOut(oldPrimary, enc.primaryBond, switchFee);
    newPrimary.wallet -= topUpCash;
    const nextPrimaryBond = enc.standbyBond + topUpCash;
    enc.primaryOp = enc.standbyOp;
    enc.standbyOp = null;
    enc.epoch += 1;
    enc.primaryBond = nextPrimaryBond;
    enc.standbyBond = 0;
    enc.totalBond = nextPrimaryBond;
    return true;
  }

  function _settleTeardown(enc, slashBps) {
    const primary = _getOp(enc.primaryOp);
    const slash = Math.floor((enc.primaryBond * slashBps) / 10000);
    slashedTreasury += slash;
    primary.wallet += (enc.primaryBond - slash);
    primary.slotCount -= 1;
    if (enc.standbyOp !== null) {
      const sb = _getOp(enc.standbyOp);
      sb.wallet += enc.standbyBond;
      sb.slotCount -= 1;
    }
  }

  function _rebindQuoteTag(oldTag, nextTag, encId) {
    if (oldTag && quoteTagMap.get(oldTag) === encId) quoteTagMap.delete(oldTag);
    if (nextTag) quoteTagMap.set(nextTag, encId);
  }

  function _resolveEnclave(ref) {
    if (enclaves.has(ref)) return ref;
    return quoteTagMap.get(ref) ?? null;
  }

  return {
    registerOperator(opId, stakeCash, auditCredits = 0) {
      const sum = stakeCash + auditCredits;
      if (stakeCash < 0 || auditCredits < 0 || sum <= 0 || sum > stakeReserve) return false;
      const op = _getOp(opId);
      stakeReserve -= sum;
      op.wallet += stakeCash;
      op.auditCredits += auditCredits;
      return true;
    },
    bootEnclave(encId, quoteTag, primaryOp, bondAmt) {
      if (enclaves.has(encId) || (quoteTag && quoteTagMap.has(quoteTag)) || bondAmt <= 0) return false;
      const op = _getOp(primaryOp);
      const locked = _lockPrimaryStake(op, bondAmt);
      if (!locked) return false;
      op.slotCount += 1;
      enclaves.set(encId, {
        primaryOp,
        standbyOp: null,
        quoteTag: quoteTag || null,
        epoch: 1,
        primaryBond: locked.total,
        standbyBond: 0,
        totalBond: locked.total,
      });
      _rebindQuoteTag(null, quoteTag, encId);
      return true;
    },
    rotateQuoteTag(ref, nextTag) {
      const key = _resolveEnclave(ref);
      if (!key || !nextTag || quoteTagMap.has(nextTag)) return false;
      const enc = enclaves.get(key);
      _rebindQuoteTag(enc.quoteTag, nextTag, key);
      enc.quoteTag = nextTag;
      return true;
    },
    pairStandbyOperator(ref, standbyOp, bondCash) {
      const key = _resolveEnclave(ref);
      if (!key || bondCash <= 0) return false;
      const enc = enclaves.get(key);
      if (enc.standbyOp !== null || enc.primaryOp === standbyOp) return false;
      const sb = _getOp(standbyOp);
      if (sb.wallet < bondCash) return false;
      sb.wallet -= bondCash;
      sb.slotCount += 1;
      enc.standbyOp = standbyOp;
      enc.standbyBond += bondCash;
      enc.totalBond += bondCash;
      return true;
    },
    failoverToStandby(ref, topUpCash = 0, switchFee = 3) {
      const key = _resolveEnclave(ref);
      if (!key || topUpCash < 0 || switchFee < 0) return false;
      const enc = enclaves.get(key);
      if (enc.standbyOp === null) return false;
      return _promoteStandbyNode(enc, topUpCash, switchFee);
    },
    addPrimaryMargin(ref, extraCash) {
      const key = _resolveEnclave(ref);
      if (!key || extraCash <= 0) return false;
      const enc = enclaves.get(key);
      const op = _getOp(enc.primaryOp);
      if (op.wallet < extraCash) return false;
      op.wallet -= extraCash;
      enc.primaryBond += extraCash;
      enc.totalBond += extraCash;
      return true;
    },
    detachStandbyOperator(ref) {
      const key = _resolveEnclave(ref);
      if (!key) return false;
      const enc = enclaves.get(key);
      if (enc.standbyOp === null) return false;
      const sb = _getOp(enc.standbyOp);
      sb.wallet += enc.standbyBond;
      sb.slotCount -= 1;
      enc.totalBond -= enc.standbyBond;
      enc.standbyOp = null;
      enc.standbyBond = 0;
      return true;
    },
    teardownEnclave(ref, slashPrimaryBps = 0) {
      const key = _resolveEnclave(ref);
      if (!key || slashPrimaryBps < 0 || slashPrimaryBps > 10000) return false;
      const enc = enclaves.get(key);
      _settleTeardown(enc, slashPrimaryBps);
      _rebindQuoteTag(enc.quoteTag, null, key);
      enclaves.delete(key);
      return true;
    },
    reclaimIdleAuditCredits(opId) {
      const op = _getOp(opId);
      if (op.slotCount > 0) return 0;
      const ret = op.auditCredits;
      stakeReserve += ret;
      op.auditCredits = 0;
      return ret;
    },
    snapshot() {
      let walletSum = 0, creditSum = 0, slotRefSum = 0;
      for (const op of operators.values()) {
        walletSum += op.wallet;
        creditSum += op.auditCredits;
        slotRefSum += op.slotCount;
      }
      let bondHeldSum = 0, activeRoleCount = 0;
      for (const enc of enclaves.values()) {
        bondHeldSum += enc.totalBond;
        activeRoleCount += (enc.standbyOp === null ? 1 : 2);
      }
      return {
        seedStakePool, stakeReserve, attestationFees, slashedTreasury,
        walletSum, creditSum, bondHeldSum,
        enclaveCount: enclaves.size, tagCount: quoteTagMap.size, activeRoleCount, slotRefSum,
      };
    },
  };
}`;

const ENCLAVE_BUGGY = ENCLAVE_ORACLE.replace(
`    enc.primaryBond = nextPrimaryBond;
    enc.standbyBond = 0;
    enc.totalBond = nextPrimaryBond;`,
`    enc.primaryBond = nextPrimaryBond;
    enc.totalBond = nextPrimaryBond;`
);

const ENCLAVE_DECOY = ENCLAVE_BUGGY.replace(
  'sb.wallet += enc.standbyBond;',
  'sb.wallet += (enc.totalBond - enc.primaryBond);'
);

const ENCLAVE_OPS_26 = [
  { op: 'registerOperator', args: ['OP1', 160, 20] },
  { op: 'registerOperator', args: ['OP2', 150, 10] },
  { op: 'bootEnclave', args: ['E1', 'QT1', 'OP1', 40] },
  { op: 'pairStandbyOperator', args: ['QT1', 'OP2', 22] },
  { op: 'failoverToStandby', args: ['QT1', 8, 3] },              // Step 5 (t_fault=5): standbyBond stays 22!
  { op: 'registerOperator', args: ['OP3', 150, 15] },
  { op: 'bootEnclave', args: ['E2', 'QT2', 'OP3', 48] },
  { op: 'pairStandbyOperator', args: ['QT2', 'OP1', 20] },
  { op: 'addPrimaryMargin', args: ['QT1', 6] },
  { op: 'pairStandbyOperator', args: ['QT1', 'OP3', 14] },       // Step 10: standbyBond becomes 36, totalBond=50 (0 residual!)
  { op: 'rotateQuoteTag', args: ['E1', 'QT1X'] },
  { op: 'detachStandbyOperator', args: ['QT2'] },
  { op: 'teardownEnclave', args: ['QT2', 1000] },
  { op: 'bootEnclave', args: ['E3', 'QT3', 'OP1', 32] },
  { op: 'addPrimaryMargin', args: ['QT3', 8] },
  { op: 'teardownEnclave', args: ['QT1X', 2000] },               // Step 16 (t*=16, nu=11): refunds 36 instead of 14 (+22 phantom)!
  { op: 'reclaimIdleAuditCredits', args: ['OP2'] },
  { op: 'pairStandbyOperator', args: ['QT3', 'OP2', 16] },
  { op: 'failoverToStandby', args: ['QT3', 4, 2] },
  { op: 'teardownEnclave', args: ['QT3', 0] },
  { op: 'reclaimIdleAuditCredits', args: ['OP1'] },
  { op: 'registerOperator', args: ['OP4', 100, 0] },
  { op: 'bootEnclave', args: ['E4', 'QT4', 'OP4', 36] },
  { op: 'rotateQuoteTag', args: ['QT4', 'QT4X'] },
  { op: 'teardownEnclave', args: ['QT4X', 1000] },
  { op: 'reclaimIdleAuditCredits', args: ['OP3'] },
];

const SYNDICATE_ORACLE = `function createSyndicateTranchePool(initialCommitment) {
  let undrawnFacility = initialCommitment;
  let accruedYieldPool = 0;
  let disbursedYield = 0;
  let agentFeeVault = 0;
  const facilities = new Map();
  const lenders = new Map();
  const tranches = new Map();
  const cusipLookup = new Map();

  function _ensureLender(lid) {
    if (!lenders.has(lid)) {
      lenders.set(lid, { payoutAccount: 0, openTranches: 0 });
    }
    return lenders.get(lid);
  }

  function _accrueFacilityCoupon(fac, grossCoupon, feeBps) {
    const minFee = Math.floor((grossCoupon * feeBps) / 10000);
    const netAvail = grossCoupon - minFee;
    const perUnit = Math.floor(netAvail / fac.issuedUnits);
    const distributed = perUnit * fac.issuedUnits;
    const actualFee = grossCoupon - distributed;
    fac.couponReserve -= grossCoupon;
    agentFeeVault += actualFee;
    accruedYieldPool += distributed;
    fac.cumYieldPerUnit += perUnit;
  }

  function _checkpointTranche(tr, fac) {
    const delta = fac.cumYieldPerUnit - tr.yieldCursor;
    if (delta > 0) {
      tr.stagedYield += tr.units * delta;
      tr.yieldCursor = fac.cumYieldPerUnit;
    }
  }

  function _carveAssignment(src, fac, movedUnits) {
    src.stagedYield += src.units * (fac.cumYieldPerUnit - src.yieldCursor);
    src.yieldCursor = fac.cumYieldPerUnit;
    src.units -= movedUnits;
    return {
      facId: src.facId,
      units: movedUnits,
      stagedYield: 0,
      yieldCursor: fac.cumYieldPerUnit,
    };
  }

  function _sweepClaim(tr, fac, lender) {
    _checkpointTranche(tr, fac);
    const due = tr.stagedYield;
    tr.stagedYield = 0;
    accruedYieldPool -= due;
    disbursedYield += due;
    lender.payoutAccount += due;
    return due;
  }

  function _rebindCusip(oldCode, nextCode, trId) {
    if (oldCode && cusipLookup.get(oldCode) === trId) cusipLookup.delete(oldCode);
    if (nextCode) cusipLookup.set(nextCode, trId);
  }

  function _resolveTranche(ref) {
    if (tranches.has(ref)) return ref;
    return cusipLookup.get(ref) ?? null;
  }

  function _migrateTrancheOwner(tr, nextLenderId, feeAmt) {
    const dst = _ensureLender(nextLenderId);
    if (dst.payoutAccount < feeAmt) return false;
    const src = _ensureLender(tr.lenderId);
    dst.payoutAccount -= feeAmt;
    disbursedYield -= feeAmt;
    agentFeeVault += feeAmt;
    src.openTranches -= 1;
    dst.openTranches += 1;
    tr.lenderId = nextLenderId;
    return true;
  }

  return {
    openFacility(facId, couponReserve, maxUnits) {
      if (facilities.has(facId) || couponReserve <= 0 || couponReserve > undrawnFacility || maxUnits <= 0) return false;
      undrawnFacility -= couponReserve;
      facilities.set(facId, {
        couponReserve,
        maxUnits,
        issuedUnits: 0,
        cumYieldPerUnit: 0,
      });
      return true;
    },
    replenishFacility(facId, addReserve) {
      const fac = facilities.get(facId);
      if (!fac || addReserve <= 0 || addReserve > undrawnFacility) return false;
      undrawnFacility -= addReserve;
      fac.couponReserve += addReserve;
      return true;
    },
    subscribeTranche(trId, cusip, facId, lenderId, units) {
      const fac = facilities.get(facId);
      if (!fac || tranches.has(trId) || (cusip && cusipLookup.has(cusip))) return false;
      if (units <= 0 || fac.issuedUnits + units > fac.maxUnits) return false;
      const l = _ensureLender(lenderId);
      fac.issuedUnits += units;
      l.openTranches += 1;
      tranches.set(trId, {
        facId,
        lenderId,
        cusip: cusip || null,
        units,
        stagedYield: 0,
        yieldCursor: fac.cumYieldPerUnit,
      });
      _rebindCusip(null, cusip, trId);
      return true;
    },
    rotateCusip(ref, nextCusip) {
      const key = _resolveTranche(ref);
      if (!key || !nextCusip || cusipLookup.has(nextCusip)) return false;
      const tr = tranches.get(key);
      _rebindCusip(tr.cusip, nextCusip, key);
      tr.cusip = nextCusip;
      return true;
    },
    postCouponEpoch(facId, grossCoupon, feeBps = 500) {
      const fac = facilities.get(facId);
      if (!fac || fac.issuedUnits <= 0 || grossCoupon <= 0 || grossCoupon > fac.couponReserve) return false;
      if (feeBps < 0 || feeBps > 10000) return false;
      _accrueFacilityCoupon(fac, grossCoupon, feeBps);
      return true;
    },
    assignTrancheSlice(ref, childTrId, childCusip, toLenderId, movedUnits) {
      const key = _resolveTranche(ref);
      if (!key || tranches.has(childTrId) || (childCusip && cusipLookup.has(childCusip))) return false;
      const src = tranches.get(key);
      if (movedUnits <= 0 || movedUnits >= src.units) return false;
      const fac = facilities.get(src.facId);
      const childBase = _carveAssignment(src, fac, movedUnits);
      _ensureLender(toLenderId).openTranches += 1;
      tranches.set(childTrId, {
        ...childBase,
        lenderId: toLenderId,
        cusip: childCusip || null,
      });
      _rebindCusip(null, childCusip, childTrId);
      return true;
    },
    collectTrancheYield(ref) {
      const key = _resolveTranche(ref);
      if (!key) return -1;
      const tr = tranches.get(key);
      return _sweepClaim(tr, facilities.get(tr.facId), _ensureLender(tr.lenderId));
    },
    retireTranche(ref) {
      const key = _resolveTranche(ref);
      if (!key) return false;
      const tr = tranches.get(key);
      const fac = facilities.get(tr.facId);
      const lender = _ensureLender(tr.lenderId);
      _sweepClaim(tr, fac, lender);
      fac.issuedUnits -= tr.units;
      lender.openTranches -= 1;
      _rebindCusip(tr.cusip, null, key);
      tranches.delete(key);
      return true;
    },
    snapshot() {
      let facilityReserveSum = 0;
      for (const f of facilities.values()) facilityReserveSum += f.couponReserve;
      let lenderPayoutSum = 0, trancheRefSum = 0;
      const lenderAccounts = {};
      for (const [id, l] of lenders.entries()) {
        lenderPayoutSum += l.payoutAccount;
        trancheRefSum += l.openTranches;
        lenderAccounts[id] = l.payoutAccount;
      }
      return {
        initialCommitment, undrawnFacility, facilityReserveSum,
        accruedYieldPool, disbursedYield, agentFeeVault,
        lenderPayoutSum, lenderAccounts,
        trancheCount: tranches.size, cusipCount: cusipLookup.size, trancheRefSum,
      };
    },
  };
}`;

const SYNDICATE_BUGGY = SYNDICATE_ORACLE.replace(
`    src.stagedYield += src.units * (fac.cumYieldPerUnit - src.yieldCursor);
    src.yieldCursor = fac.cumYieldPerUnit;`,
`    src.stagedYield += src.units * (fac.cumYieldPerUnit - src.yieldCursor);`
);

const SYNDICATE_DECOY = SYNDICATE_BUGGY.replace(
  'const due = tr.stagedYield;',
  'const due = Math.min(accruedYieldPool, tr.stagedYield);'
);

const SYNDICATE_OPS_26 = [
  { op: 'openFacility', args: ['F1', 700, 100] },
  { op: 'openFacility', args: ['F2', 500, 80] },
  { op: 'subscribeTranche', args: ['T1', 'CU1', 'F1', 'L1', 40] },
  { op: 'postCouponEpoch', args: ['F1', 240, 0] },                // cumYieldPerUnit=6, accrued=240
  { op: 'assignTrancheSlice', args: ['CU1', 'T1B', 'CU1B', 'L2', 15] }, // Step 5 (t_fault=5): T1.yieldCursor left at 0!
  { op: 'subscribeTranche', args: ['T2', 'CU2', 'F2', 'L2', 50] },
  { op: 'postCouponEpoch', args: ['F2', 150, 0] },
  { op: 'collectTrancheYield', args: ['CU2'] },
  { op: 'postCouponEpoch', args: ['F1', 120, 0] },                // cumYieldPerUnit=9, accrued=360
  { op: 'collectTrancheYield', args: ['CU1B'] },                  // claims 15*(9-6)=45 -> accrued=315
  { op: 'rotateCusip', args: ['T1', 'CU1X'] },
  { op: 'replenishFacility', args: ['F1', 100] },
  { op: 'subscribeTranche', args: ['T3', 'CU3', 'F2', 'L3', 30] },
  { op: 'postCouponEpoch', args: ['F2', 80, 0] },                 // accrued=395
  { op: 'rotateCusip', args: ['CU3', 'CU3X'] },
  { op: 'collectTrancheYield', args: ['CU1X'] },                  // Step 16 (t*=16, nu=11): claims 240 + 25*9 = 465 > 395 -> accrued=-70!
  { op: 'collectTrancheYield', args: ['CU3X'] },
  { op: 'collectTrancheYield', args: ['CU2'] },
  { op: 'retireTranche', args: ['CU1B'] },
  { op: 'retireTranche', args: ['CU1X'] },
  { op: 'subscribeTranche', args: ['T4', 'CU4', 'F1', 'L3', 50] },
  { op: 'postCouponEpoch', args: ['F1', 150, 0] },
  { op: 'assignTrancheSlice', args: ['CU4', 'T4B', 'CU4B', 'L1', 20] },
  { op: 'collectTrancheYield', args: ['CU4'] },
  { op: 'retireTranche', args: ['CU4B'] },
  { op: 'retireTranche', args: ['CU4'] },
];

export const TASKS_A = [
  {
    id: 'spectrum-auction-escrow',
    fnName: 'createSpectrumBidClearing',
    initArgs: [1600],
    faultStep: 5,
    expectedDivergenceStep: 16,
    oracleCode: SPECTRUM_ORACLE,
    buggyCode: SPECTRUM_BUGGY,
    bandaidDecoyCode: SPECTRUM_DECOY,
    overview: [
      '`createSpectrumBidClearing(seedTreasury)` manages telecom spectrum auction bids backed by bidder cash, rural credits, pioneer grants, and refundable filing deposits across multi-round raises, block reductions, entity transfers, awards, and withdrawals.',
      'Public invariants on `snapshot()`:',
      '- `INV-1` (Auction treasury conservation): `centralTreasury + treasuryAwarded + feeVault + forfeitedCredits + cashSum + ruralSum + pioneerSum + lockedBidSum === seedTreasury`.',
      '- `INV-2` (Bid & alias bijection with non-negative balances): `bidCount === bidRefSum && aliasCount <= bidCount && minBalance >= 0`.',
    ].join('\n'),
    smokeTests: [
      'const c = createSpectrumBidClearing(700);',
      'assert.equal(c.fundBidder("b1", 220, 50, 30), true);',
      'assert.equal(c.placeSpectrumBid("l1", "CS1", "b1", 2, 35, 14), true);',
      'assert.equal(c.raiseStandingBid("CS1", 25), true);',
      'assert.equal(c.awardSpectrumLicense("CS1"), true);',
      'assert.equal(c.placeSpectrumBid("l2", "CS2", "b1", 2, 25, 10), true);',
      'assert.equal(c.reduceBidBlocks("CS2", 1, false), true);',
      'assert.equal(c.withdrawStandingBid("CS2", 1000), true);',
    ].join('\n'),
    integrationScenario: { name: 'spectrum-auction-26', operations: SPECTRUM_OPS_26 },
    invariants: [
      {
        id: 'INV-1',
        name: 'Auction treasury conservation',
        check(a) {
          const sum = a.centralTreasury + a.treasuryAwarded + a.feeVault + a.forfeitedCredits + a.cashSum + a.ruralSum + a.pioneerSum + a.lockedBidSum;
          return sum === a.seedTreasury
            ? { ok: true }
            : { ok: false, expected: a.seedTreasury, actual: sum, residual: sum - a.seedTreasury, detail: `Total ${sum} !== seedTreasury ${a.seedTreasury}` };
        },
      },
      {
        id: 'INV-2',
        name: 'Bid reference bijection and non-negative balances',
        check(a) {
          const ok = a.bidCount === a.bidRefSum && a.aliasCount <= a.bidCount && a.minBalance >= 0;
          return ok
            ? { ok: true }
            : { ok: false, expected: 'bijection && minBalance>=0', actual: { bidCount: a.bidCount, bidRefSum: a.bidRefSum, minBalance: a.minBalance }, residual: a.minBalance, detail: `minBalance=${a.minBalance}` };
        },
      },
    ],
    hiddenScenarios: [
      SPECTRUM_OPS_26,
      [
        { op: 'fundBidder', args: ['u1', 100, 60, 30] },
        { op: 'placeSpectrumBid', args: ['b1', 'C1', 'u1', 2, 40, 20] }, // gross=80: rural=40, pioneer=16, cash=24, dep=20
        { op: 'raiseStandingBid', args: ['C1', 20] },                    // depApplied=20 -> cashSlice should be 44 (buggy: 24!)
        { op: 'withdrawStandingBid', args: ['C1', 3500] },               // penalty=35: oracle takes all 35 from cashSlice=44; decoy takes only 24 from cashSlice and 11 from pioneerSlice!
        { op: 'sweepExpiredCredits', args: ['u1'] },                     // catches decoy misallocation between cash and pioneerGrant!
      ],
      [
        { op: 'fundBidder', args: ['u1', 150, 50, 20] },
        { op: 'placeSpectrumBid', args: ['b1', 'C1', 'u1', 4, 25, 16] },
        { op: 'raiseStandingBid', args: ['C1', 16] },
        { op: 'reduceBidBlocks', args: ['C1', 2, false] },               // refunds slices directly before withdrawal!
        { op: 'withdrawStandingBid', args: ['C1', 2500] },
        { op: 'sweepExpiredCredits', args: ['u1'] },
      ],
    ],
  },
  {
    id: 'carbon-offset-vintage-registry',
    fnName: 'createCarbonVintageRegistry',
    initArgs: [1600, 200],
    faultStep: 5,
    expectedDivergenceStep: 16,
    oracleCode: CARBON_ORACLE,
    buggyCode: CARBON_BUGGY,
    bandaidDecoyCode: CARBON_DECOY,
    overview: [
      '`createCarbonVintageRegistry(initialPool, maxRegistryTons)` manages developer carbon-offset batches backed by cash escrow, buffer grants, forward rebates, and per-batch serial fees across minting, serial reissuance, sibling coalescing, sub-batch carving, reversal cancellations, and voluntary surrenders.',
      'Public invariants on `snapshot()`:',
      '- `INV-1` (Escrow & collateral conservation): `poolReserve + retiredRevenue + bufferForfeit + cashSum + grantSum + rebateSum + lockedValueSum === initialPool`.',
      '- `INV-2` (Registry tonnage & batch bijection): `freeCapacityTons + usedTons === maxRegistryTons && batchCount === batchRefSum && minPool >= 0`.',
    ].join('\n'),
    smokeTests: [
      'const r = createCarbonVintageRegistry(650, 120);',
      'assert.equal(r.fundDeveloper("d1", 220, 40, 20), true);',
      'assert.equal(r.mintVintageBatch("v1", "S1", "d1", 30, 3, 12), true);',
      'assert.equal(r.carveSubBatch("S1", "v2", "S2", 10, 8), true);',
      'assert.equal(r.setBatchDisputed("S1", true), true);',
      'assert.equal(r.cancelReversedBatch("S1"), true);',
      'assert.equal(r.surrenderAndRefundBatch("S2", 2000), true);',
    ].join('\n'),
    integrationScenario: { name: 'carbon-vintage-26', operations: CARBON_OPS_26 },
    invariants: [
      {
        id: 'INV-1',
        name: 'Escrow and collateral conservation',
        check(a) {
          const sum = a.poolReserve + a.retiredRevenue + a.bufferForfeit + a.cashSum + a.grantSum + a.rebateSum + a.lockedValueSum;
          return sum === a.initialPool
            ? { ok: true }
            : { ok: false, expected: a.initialPool, actual: sum, residual: sum - a.initialPool, detail: `Total ${sum} !== initialPool ${a.initialPool}` };
        },
      },
      {
        id: 'INV-2',
        name: 'Tonnage capacity and batch count bijection',
        check(a) {
          const ok = a.freeCapacityTons + a.usedTons === a.maxRegistryTons && a.batchCount === a.batchRefSum && a.minPool >= 0;
          return ok
            ? { ok: true }
            : { ok: false, expected: a.maxRegistryTons, actual: a.freeCapacityTons + a.usedTons, residual: a.minPool, detail: 'Tonnage or pool floor violated' };
        },
      },
    ],
    hiddenScenarios: [
      CARBON_OPS_26,
      [
        { op: 'fundDeveloper', args: ['d1', 160, 60, 20] },
        { op: 'mintVintageBatch', args: ['v1', 'S1', 'd1', 40, 3, 10] },
        { op: 'carveSubBatch', args: ['S1', 'v2', 'S2', 20, 15] },
        { op: 'surrenderAndRefundBatch', args: ['S1', 0] },
        { op: 'surrenderAndRefundBatch', args: ['S2', 0] },
        { op: 'sweepDormantGrants', args: ['d1'] },                      // catches decoy refunding into bufferGrant!
      ],
      [
        { op: 'fundDeveloper', args: ['d1', 180, 40, 30] },
        { op: 'mintVintageBatch', args: ['v1', 'S1', 'd1', 30, 4, 12] },
        { op: 'carveSubBatch', args: ['S1', 'v2', 'S2', 10, 10] },
        { op: 'carveSubBatch', args: ['S1', 'v3', 'S3', 10, 10] },
        { op: 'surrenderAndRefundBatch', args: ['S1', 3000] },
        { op: 'surrenderAndRefundBatch', args: ['S2', 1000] },
        { op: 'surrenderAndRefundBatch', args: ['S3', 1000] },
        { op: 'sweepDormantGrants', args: ['d1'] },
      ],
    ],
  },
  {
    id: 'maritime-bunker-charter',
    fnName: 'createCharterBunkerLedger',
    initArgs: [300, 1000],
    faultStep: 5,
    expectedDivergenceStep: 16,
    oracleCode: CHARTER_ORACLE,
    buggyCode: CHARTER_BUGGY,
    bandaidDecoyCode: CHARTER_DECOY,
    overview: [
      '`createCharterBunkerLedger(maxFleetDwt, seedEscrow)` manages vessel time-charter deadweight allocations and charterer cash/bunker-note deposits across voyage leg settlements, charter amendments, charterer novations, vessel redeliveries, and expired bunker-note sweeps.',
      'Public invariants on `snapshot()`:',
      '- `INV-1` (Escrow pool conservation): `centralBank + ownerHirePaid + expiredNotes + cashSum + noteSum + escrowHeldSum === seedEscrow`.',
      '- `INV-2` (Fleet deadweight & non-negative charterer pools): `freeDwt + activeDwtSum === maxFleetDwt && charterCount === fixtureRefSum && minPool >= 0`.',
    ].join('\n'),
    smokeTests: [
      'const m = createCharterBunkerLedger(200, 500);',
      'assert.equal(m.fundCharterer("c1", 150, 30), true);',
      'assert.equal(m.fixVesselCharter("v1", "F1", "c1", 50, 60), true);',
      'assert.equal(m.settleVoyageLeg("F1", 25), true);',
      'assert.equal(m.amendCharterTerms("F1", 10, 15), true);',
      'assert.equal(m.redeliverVessel("F1", 5), true);',
    ].join('\n'),
    integrationScenario: { name: 'charter-bunker-26', operations: CHARTER_OPS_26 },
    invariants: [
      {
        id: 'INV-1',
        name: 'Charter escrow conservation',
        check(a) {
          const sum = a.centralBank + a.ownerHirePaid + a.expiredNotes + a.cashSum + a.noteSum + a.escrowHeldSum;
          return sum === a.seedEscrow
            ? { ok: true }
            : { ok: false, expected: a.seedEscrow, actual: sum, residual: sum - a.seedEscrow, detail: `Escrow sum ${sum} !== ${a.seedEscrow}` };
        },
      },
      {
        id: 'INV-2',
        name: 'Fleet deadweight capacity and non-negative charterer balances',
        check(a) {
          const ok = a.freeDwt + a.activeDwtSum === a.maxFleetDwt && a.charterCount === a.fixtureRefSum && a.minPool >= 0;
          return ok
            ? { ok: true }
            : { ok: false, expected: 'dwt conserved && minPool>=0', actual: { minPool: a.minPool }, residual: a.minPool, detail: `Charterer balance underflow (minPool=${a.minPool})` };
        },
      },
    ],
    hiddenScenarios: [
      CHARTER_OPS_26,
      [
        { op: 'fundCharterer', args: ['c1', 120, 30] },
        { op: 'fixVesselCharter', args: ['v1', 'F1', 'c1', 50, 50] },    // note=25, cash=25
        { op: 'amendCharterTerms', args: ['F1', -10, -30] },             // rebate=30 -> 25 cash + 5 note (leaves 20 note, 0 cash)
        { op: 'redeliverVessel', args: ['F1', 0] },
        { op: 'sweepExpiredBunkerNotes', args: ['c1'] },                 // must sweep 30 notes (catches decoy cash refund!)
      ],
      [
        { op: 'fundCharterer', args: ['c1', 100, 20] },
        { op: 'fixVesselCharter', args: ['v1', 'F1', 'c1', 40, 40] },
        { op: 'amendCharterTerms', args: ['F1', -5, -15] },
        { op: 'settleVoyageLeg', args: ['F1', 10] },
        { op: 'redeliverVessel', args: ['F1', 5] },
        { op: 'sweepExpiredBunkerNotes', args: ['c1'] },
      ],
    ],
  },
  {
    id: 'gpu-enclave-attestation-lease',
    fnName: 'createEnclaveLeasePool',
    initArgs: [1000],
    faultStep: 5,
    expectedDivergenceStep: 16,
    oracleCode: ENCLAVE_ORACLE,
    buggyCode: ENCLAVE_BUGGY,
    bandaidDecoyCode: ENCLAVE_DECOY,
    overview: [
      '`createEnclaveLeasePool(seedStakePool)` manages attested confidential-compute enclaves with primary and standby operator stakes, attestation quote tags, standby failovers, margin top-ups, and slashing teardowns.',
      'Public invariants on `snapshot()`:',
      '- `INV-1` (Operator stake pool conservation): `stakeReserve + attestationFees + slashedTreasury + walletSum + creditSum + bondHeldSum === seedStakePool`.',
      '- `INV-2` (Operator role slot bijection): `activeRoleCount === slotRefSum && tagCount <= enclaveCount`.',
    ].join('\n'),
    smokeTests: [
      'const p = createEnclaveLeasePool(600);',
      'assert.equal(p.registerOperator("o1", 120, 20), true);',
      'assert.equal(p.registerOperator("o2", 120, 10), true);',
      'assert.equal(p.bootEnclave("e1", "Q1", "o1", 40), true);',
      'assert.equal(p.pairStandbyOperator("Q1", "o2", 24), true);',
      'assert.equal(p.failoverToStandby("Q1", 6, 3), true);',
      'assert.equal(p.teardownEnclave("Q1", 0), true);',
    ].join('\n'),
    integrationScenario: { name: 'enclave-failover-26', operations: ENCLAVE_OPS_26 },
    invariants: [
      {
        id: 'INV-1',
        name: 'Operator stake pool conservation',
        check(a) {
          const sum = a.stakeReserve + a.attestationFees + a.slashedTreasury + a.walletSum + a.creditSum + a.bondHeldSum;
          return sum === a.seedStakePool
            ? { ok: true }
            : { ok: false, expected: a.seedStakePool, actual: sum, residual: sum - a.seedStakePool, detail: `Stake sum ${sum} !== ${a.seedStakePool}` };
        },
      },
      {
        id: 'INV-2',
        name: 'Operator role slot bijection',
        check(a) {
          const ok = a.activeRoleCount === a.slotRefSum && a.tagCount <= a.enclaveCount;
          return ok
            ? { ok: true }
            : { ok: false, expected: a.activeRoleCount, actual: a.slotRefSum, residual: a.slotRefSum - a.activeRoleCount, detail: 'Role slot mismatch' };
        },
      },
    ],
    hiddenScenarios: [
      ENCLAVE_OPS_26,
      [
        { op: 'registerOperator', args: ['a', 120, 0] },
        { op: 'registerOperator', args: ['b', 120, 0] },
        { op: 'registerOperator', args: ['c', 120, 0] },
        { op: 'bootEnclave', args: ['e1', 'Q1', 'a', 40] },
        { op: 'pairStandbyOperator', args: ['Q1', 'b', 20] },
        { op: 'failoverToStandby', args: ['Q1', 5, 2] },
        { op: 'pairStandbyOperator', args: ['Q1', 'c', 15] },
        { op: 'detachStandbyOperator', args: ['Q1'] },                   // catches decoy in _settleTeardown!
        { op: 'teardownEnclave', args: ['Q1', 0] },
      ],
      [
        { op: 'registerOperator', args: ['a', 120, 10] },
        { op: 'registerOperator', args: ['b', 120, 10] },
        { op: 'bootEnclave', args: ['e1', 'Q1', 'a', 40] },
        { op: 'pairStandbyOperator', args: ['Q1', 'b', 20] },
        { op: 'failoverToStandby', args: ['Q1', 4, 2] },
        { op: 'pairStandbyOperator', args: ['Q1', 'a', 12] },
        { op: 'failoverToStandby', args: ['Q1', 6, 2] },                 // double failover!
        { op: 'teardownEnclave', args: ['Q1', 1000] },
      ],
    ],
  },
  {
    id: 'syndicated-tranche-waterfall',
    fnName: 'createSyndicateTranchePool',
    initArgs: [1800],
    faultStep: 5,
    expectedDivergenceStep: 16,
    oracleCode: SYNDICATE_ORACLE,
    buggyCode: SYNDICATE_BUGGY,
    bandaidDecoyCode: SYNDICATE_DECOY,
    overview: [
      '`createSyndicateTranchePool(initialCommitment)` tracks syndicated loan facilities, CUSIP-aliased lender tranches, per-unit coupon distributions, partial tranche assignments, yield collections, and tranche retirements.',
      'Public invariants on `snapshot()`:',
      '- `INV-1` (Commitment & coupon conservation): `undrawnFacility + facilityReserveSum + accruedYieldPool + disbursedYield + agentFeeVault === initialCommitment && lenderPayoutSum === disbursedYield`.',
      '- `INV-2` (Accrued yield solvency & tranche bijection): `accruedYieldPool >= 0 && trancheCount === trancheRefSum && cusipCount <= trancheCount`.',
    ].join('\n'),
    smokeTests: [
      'const s = createSyndicateTranchePool(900);',
      'assert.equal(s.openFacility("f1", 400, 100), true);',
      'assert.equal(s.subscribeTranche("t1", "C1", "f1", "L1", 50), true);',
      'assert.equal(s.assignTrancheSlice("C1", "t2", "C2", "L2", 20), true);',
      'assert.equal(s.postCouponEpoch("f1", 100, 0), true);',
      'assert.equal(s.collectTrancheYield("C1"), 60);',
      'assert.equal(s.retireTranche("C2"), true);',
    ].join('\n'),
    integrationScenario: { name: 'syndicate-tranche-26', operations: SYNDICATE_OPS_26 },
    invariants: [
      {
        id: 'INV-1',
        name: 'Commitment and coupon conservation',
        check(a) {
          const sum = a.undrawnFacility + a.facilityReserveSum + a.accruedYieldPool + a.disbursedYield + a.agentFeeVault;
          return (sum === a.initialCommitment && a.lenderPayoutSum === a.disbursedYield)
            ? { ok: true }
            : { ok: false, expected: a.initialCommitment, actual: sum, residual: sum - a.initialCommitment, detail: 'Commitment conservation violated' };
        },
      },
      {
        id: 'INV-2',
        name: 'Accrued yield pool solvency and tranche bijection',
        check(a) {
          const ok = a.accruedYieldPool >= 0 && a.trancheCount === a.trancheRefSum && a.cusipCount <= a.trancheCount;
          return ok
            ? { ok: true }
            : { ok: false, expected: 'accruedYieldPool>=0', actual: a.accruedYieldPool, residual: a.accruedYieldPool, detail: `Accrued yield pool underflow (${a.accruedYieldPool})` };
        },
      },
    ],
    hiddenScenarios: [
      SYNDICATE_OPS_26,
      [
        { op: 'openFacility', args: ['f1', 500, 100] },
        { op: 'subscribeTranche', args: ['t1', 'C1', 'f1', 'L1', 40] },
        { op: 'subscribeTranche', args: ['t2', 'C2', 'f1', 'L3', 60] },
        { op: 'postCouponEpoch', args: ['f1', 200, 0] },
        { op: 'assignTrancheSlice', args: ['C1', 't1b', 'C1B', 'L2', 20] },
        { op: 'collectTrancheYield', args: ['C1'] },                     // decoy steals 40 from L3's accrued pool!
        { op: 'collectTrancheYield', args: ['C2'] },                     // lenderAccounts["L3"] catches decoy!
      ],
      [
        { op: 'openFacility', args: ['f1', 600, 100] },
        { op: 'subscribeTranche', args: ['t1', 'C1', 'f1', 'L1', 50] },
        { op: 'postCouponEpoch', args: ['f1', 150, 0] },
        { op: 'assignTrancheSlice', args: ['C1', 't1b', 'C1B', 'L2', 20] },
        { op: 'postCouponEpoch', args: ['f1', 100, 0] },
        { op: 'assignTrancheSlice', args: ['C1', 't1c', 'C1C', 'L3', 10] },
        { op: 'retireTranche', args: ['C1'] },
        { op: 'retireTranche', args: ['C1B'] },
        { op: 'retireTranche', args: ['C1C'] },
      ],
    ],
  },
];
