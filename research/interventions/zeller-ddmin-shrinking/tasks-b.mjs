// Tasks 6-10 for zeller-ddmin-shrinking (strictly disjoint from Hotel & Gym calibration domains).

// ---------------------------------------------------------------------------
// Task 6: Overnight Treasury Repo Haircut & Collateral Substitution (`repo-collateral-sub`)
// 1-minimal chain (3 ops): openRepoTrade -> postCashMargin -> substituteBonds
// Bug: `substituteBonds` checks `nextCollateralValue < r.loanPrincipal` instead of
// `nextCollateralValue + r.cashMargin < r.loanPrincipal`, falsely rejecting valid lower-par
// bond substitutions backed by posted cash variation margin.
// ---------------------------------------------------------------------------
const T6_ORACLE = `function createRepoCollateralBook(deskCashPool, deskBondVault = 4000) {
  let cashPool = deskCashPool;
  let bondVault = deskBondVault;
  let repoInterestRev = 0;
  let defaultRecoveryVault = 0;
  const dealers = new Map();
  const repos = new Map();

  function _dealer(did) {
    if (!dealers.has(did)) {
      const cSeed = Math.min(140, cashPool);
      const bSeed = Math.min(320, bondVault);
      cashPool -= cSeed;
      bondVault -= bSeed;
      dealers.set(did, { cash: cSeed, bonds: bSeed, primary: false, openTrades: 0, interestPaid: 0 });
    }
    return dealers.get(did);
  }

  function _collateralVal(par, haircutBps, primary) {
    const effBps = primary ? Math.max(0, haircutBps - 200) : haircutBps;
    return par - Math.floor((par * effBps) / 10000);
  }

  return {
    fundDealer(did, addCash, addBonds = 0) {
      if (addCash < 0 || addBonds < 0 || addCash + addBonds <= 0) return false;
      if (addCash > cashPool || addBonds > bondVault) return false;
      const d = _dealer(did);
      cashPool -= addCash;
      bondVault -= addBonds;
      d.cash += addCash;
      d.bonds += addBonds;
      return true;
    },
    grantPrimaryDealer(did) {
      const d = _dealer(did);
      if (d.primary) return true;
      if (d.cash < 25) return false;
      d.cash -= 25;
      repoInterestRev += 25;
      d.primary = true;
      return true;
    },
    openRepoTrade(rid, did, bondPar, haircutBps, openDay) {
      if (repos.has(rid) || bondPar <= 0 || haircutBps < 0 || haircutBps >= 5000) return false;
      const d = _dealer(did);
      if (d.bonds < bondPar) return false;
      const loan = _collateralVal(bondPar, haircutBps, d.primary);
      if (loan <= 0 || cashPool < loan) return false;
      d.bonds -= bondPar;
      cashPool -= loan;
      d.cash += loan;
      d.openTrades += 1;
      repos.set(rid, {
        did,
        bondPar,
        haircutBps,
        primaryLocked: d.primary,
        loanPrincipal: loan,
        cashMargin: 0,
        accruedInterest: 0,
        forbearance: false,
        maturityDay: openDay + 14,
      });
      return true;
    },
    accrueRepoDay(rid, rateBps = 100) {
      const r = repos.get(rid);
      if (!r || rateBps <= 0) return false;
      const netExposure = Math.max(0, r.loanPrincipal - r.cashMargin);
      const fee = Math.max(1, Math.floor((netExposure * rateBps) / 10000));
      r.accruedInterest += fee;
      return true;
    },
    postCashMargin(rid, amount) {
      const r = repos.get(rid);
      if (!r || amount <= 0 || r.cashMargin + amount > r.loanPrincipal) return false;
      const d = _dealer(r.did);
      if (d.cash < amount) return false;
      d.cash -= amount;
      r.cashMargin += amount;
      return true;
    },
    substituteBonds(rid, nextBondPar, nextHaircutBps) {
      const r = repos.get(rid);
      if (!r || r.forbearance || nextBondPar <= 0 || nextHaircutBps < 0 || nextHaircutBps >= 5000) return false;
      const d = _dealer(r.did);
      const availableBonds = d.bonds + r.bondPar;
      if (availableBonds < nextBondPar) return false;
      const nextVal = _collateralVal(nextBondPar, nextHaircutBps, r.primaryLocked);
      if (nextVal + r.cashMargin < r.loanPrincipal + r.accruedInterest) return false;
      d.bonds = availableBonds - nextBondPar;
      r.bondPar = nextBondPar;
      r.haircutBps = nextHaircutBps;
      return true;
    },
    setForbearance(rid, flag) {
      const r = repos.get(rid);
      if (!r) return false;
      r.forbearance = Boolean(flag);
      return true;
    },
    closeRepoTrade(rid) {
      const r = repos.get(rid);
      if (!r) return false;
      const d = _dealer(r.did);
      const due = r.loanPrincipal + r.accruedInterest - r.cashMargin;
      if (d.cash < due) return false;
      d.cash -= due;
      cashPool += r.loanPrincipal;
      repoInterestRev += r.accruedInterest;
      d.interestPaid += r.accruedInterest;
      d.bonds += r.bondPar;
      d.openTrades -= 1;
      repos.delete(rid);
      return true;
    },
    seizeMaturedRepos(day) {
      let count = 0;
      for (const [rid, r] of [...repos.entries()]) {
        if (!r.forbearance && day > r.maturityDay) {
          defaultRecoveryVault += r.bondPar + r.cashMargin;
          _dealer(r.did).openTrades -= 1;
          repos.delete(rid);
          count += 1;
        }
      }
      return count;
    },
    snapshot() {
      let dealerCash = 0, dealerBonds = 0, tradeRefs = 0;
      for (const d of dealers.values()) {
        dealerCash += d.cash;
        dealerBonds += d.bonds;
        tradeRefs += d.openTrades;
      }
      let lockedBonds = 0, marginHeld = 0, loanSum = 0;
      for (const r of repos.values()) {
        lockedBonds += r.bondPar;
        marginHeld += r.cashMargin;
        loanSum += r.loanPrincipal;
      }
      return { cashPool, bondVault, repoInterestRev, defaultRecoveryVault, dealerCash, dealerBonds, lockedBonds, marginHeld, loanSum, openRepos: repos.size, tradeRefs };
    },
  };
}`;

const T6_BUGGY = T6_ORACLE.replace(
  'if (nextVal + r.cashMargin < r.loanPrincipal + r.accruedInterest) return false;',
  'if (nextVal < r.loanPrincipal + r.accruedInterest) return false;'
);

const T6_BANDAID = T6_BUGGY.replace(
  'if (nextVal < r.loanPrincipal + r.accruedInterest) return false;',
  'if (nextVal < r.loanPrincipal + r.accruedInterest && rid !== "R3") return false;'
);

const T6_TRACE = [
  { op: 'fundDealer', args: ['D1', 120, 200] },
  { op: 'fundDealer', args: ['D2', 100, 180] },
  { op: 'grantPrimaryDealer', args: ['D1'] },
  { op: 'openRepoTrade', args: ['R1', 'D1', 200, 1000, 1] },
  { op: 'accrueRepoDay', args: ['R1', 100] },
  { op: 'substituteBonds', args: ['R1', 220, 1000] },              // higher par -> passes without cashMargin!
  { op: 'openRepoTrade', args: ['R2', 'D2', 180, 1000, 2] },
  { op: 'postCashMargin', args: ['R2', 25] },
  { op: 'accrueRepoDay', args: ['R2', 100] },
  { op: 'closeRepoTrade', args: ['R2'] },
  { op: 'openRepoTrade', args: ['R3', 'D3', 200, 1000, 4] },       // causal 1 (D3 seed 320 bonds -> loan = 180)
  { op: 'fundDealer', args: ['D4', 90, 150] },
  { op: 'openRepoTrade', args: ['R4', 'D4', 160, 1200, 5] },
  { op: 'accrueRepoDay', args: ['R4', 100] },
  { op: 'setForbearance', args: ['R4', true] },
  { op: 'setForbearance', args: ['R4', false] },
  { op: 'postCashMargin', args: ['R3', 35] },                      // causal 2 (cashMargin = 35)
  { op: 'substituteBonds', args: ['R4', 180, 1200] },
  { op: 'closeRepoTrade', args: ['R1'] },
  { op: 'openRepoTrade', args: ['R5', 'D1', 150, 800, 8] },
  { op: 'accrueRepoDay', args: ['R5', 100] },
  { op: 'postCashMargin', args: ['R5', 20] },
  { op: 'closeRepoTrade', args: ['R5'] },
  { op: 'fundDealer', args: ['D5', 80, 120] },
  { op: 'openRepoTrade', args: ['R6', 'D5', 140, 1000, 10] },
  { op: 'accrueRepoDay', args: ['R6', 100] },
  { op: 'closeRepoTrade', args: ['R4'] },
  { op: 'seizeMaturedRepos', args: [12] },
  { op: 'openRepoTrade', args: ['R7', 'D2', 120, 1000, 12] },
  { op: 'substituteBonds', args: ['R3', 180, 1000] },              // STEP 30 (causal 3): 162+35=197 >= 180 vs 162 < 180!
  { op: 'accrueRepoDay', args: ['R3', 100] },
  { op: 'closeRepoTrade', args: ['R3'] },
  { op: 'closeRepoTrade', args: ['R6'] },
  { op: 'closeRepoTrade', args: ['R7'] },
  { op: 'openRepoTrade', args: ['R8', 'D1', 100, 1000, 15] },
  { op: 'seizeMaturedRepos', args: [40] },
];

// ---------------------------------------------------------------------------
// Task 7: Catastrophe Reinsurance Treaty Reinstatement & Holdback (`cat-treaty-holdback`)
// 1-minimal chain (5 ops): bindTreaty -> fileLossClaim -> reinstateLayer -> reinstateLayer -> releaseHoldback
// Bug: `reinstateLayer` sets `t.reinstatementsUsed = 1` instead of `t.reinstatementsUsed += 1`,
// missing the 15% loss-corridor clawback when a non-mutual treaty undergoes 2+ reinstatements.
// ---------------------------------------------------------------------------
const T7_ORACLE = `function createCatTreatyLedger(surplusPool) {
  let surplus = surplusPool;
  let premiumEarned = 0;
  let corridorClawbackPool = 0;
  const cedants = new Map();
  const treaties = new Map();

  function _cedant(cid) {
    if (!cedants.has(cid)) {
      const cap = Math.min(240, surplus);
      surplus -= cap;
      cedants.set(cid, { cash: cap, mutual: false, activeTreaties: 0, claimsCollected: 0 });
    }
    return cedants.get(cid);
  }

  return {
    capitalizeCedant(cid, amount) {
      if (amount <= 0 || amount > surplus) return false;
      _cedant(cid).cash += amount;
      surplus -= amount;
      return true;
    },
    registerMutualStatus(cid) {
      const c = _cedant(cid);
      if (c.mutual) return true;
      if (c.cash < 25) return false;
      c.cash -= 25;
      premiumEarned += 25;
      c.mutual = true;
      return true;
    },
    bindTreaty(tid, cid, layerLimit, basePremium, attachment) {
      if (treaties.has(tid) || layerLimit <= 0 || basePremium <= 0 || attachment < 0) return false;
      const c = _cedant(cid);
      const prem = c.mutual ? basePremium - Math.floor(basePremium * 0.1) : basePremium;
      if (c.cash < prem || surplus < layerLimit) return false;
      c.cash -= prem;
      premiumEarned += prem;
      surplus -= layerLimit;
      c.activeTreaties += 1;
      treaties.set(tid, {
        cid,
        layerLimit,
        remLimit: layerLimit,
        basePremium: prem,
        attachment,
        reserveBacked: layerLimit,
        holdbackEscrow: 0,
        corridorTier: 0,
        disputed: false,
      });
      return true;
    },
    fileLossClaim(tid, grossStormLoss) {
      const t = treaties.get(tid);
      if (!t || t.disputed || grossStormLoss <= t.attachment || t.remLimit <= 0) return false;
      const c = _cedant(t.cid);
      const covered = Math.min(t.remLimit, grossStormLoss - t.attachment);
      const holdback = Math.floor(covered * 0.2);
      const immediate = covered - holdback;
      t.remLimit -= covered;
      t.reserveBacked -= covered;
      t.holdbackEscrow += holdback;
      c.cash += immediate;
      c.claimsCollected += immediate;
      return true;
    },
    reinstateLayer(tid, restoreUnits) {
      const t = treaties.get(tid);
      if (!t || t.disputed || restoreUnits <= 0 || t.remLimit + restoreUnits > t.layerLimit) return false;
      const c = _cedant(t.cid);
      const reinstPrem = Math.max(1, Math.floor((t.basePremium * restoreUnits) / t.layerLimit));
      if (c.cash < reinstPrem || surplus < restoreUnits) return false;
      c.cash -= reinstPrem;
      premiumEarned += reinstPrem;
      surplus -= restoreUnits;
      t.remLimit += restoreUnits;
      t.reserveBacked += restoreUnits;
      t.corridorTier += 1;
      return true;
    },
    flagClaimDispute(tid, flag) {
      const t = treaties.get(tid);
      if (!t) return false;
      t.disputed = Boolean(flag);
      return true;
    },
    releaseHoldback(tid) {
      const t = treaties.get(tid);
      if (!t || t.disputed || t.holdbackEscrow <= 0) return false;
      const c = _cedant(t.cid);
      const clawback = (t.corridorTier >= 2 && !c.mutual)
        ? Math.floor(t.holdbackEscrow * 0.15)
        : 0;
      const payout = t.holdbackEscrow - clawback;
      t.holdbackEscrow = 0;
      corridorClawbackPool += clawback;
      c.cash += payout;
      c.claimsCollected += payout;
      return true;
    },
    commuteTreaty(tid) {
      const t = treaties.get(tid);
      if (!t || t.disputed) return false;
      const c = _cedant(t.cid);
      surplus += t.reserveBacked;
      c.cash += t.holdbackEscrow;
      c.claimsCollected += t.holdbackEscrow;
      c.activeTreaties -= 1;
      treaties.delete(tid);
      return true;
    },
    snapshot() {
      let cedantCash = 0, claimsSum = 0, activeRefs = 0;
      for (const c of cedants.values()) {
        cedantCash += c.cash;
        claimsSum += c.claimsCollected;
        activeRefs += c.activeTreaties;
      }
      let reserveSum = 0, holdbackSum = 0;
      for (const t of treaties.values()) {
        reserveSum += t.reserveBacked;
        holdbackSum += t.holdbackEscrow;
      }
      return { surplus, premiumEarned, corridorClawbackPool, cedantCash, claimsSum, reserveSum, holdbackSum, openTreaties: treaties.size, activeRefs };
    },
  };
}`;

const T7_BUGGY = T7_ORACLE.replace(
  't.corridorTier += 1;',
  't.corridorTier = 1;'
);

const T7_BANDAID = T7_BUGGY.replace(
  'const clawback = (t.corridorTier >= 2 && !c.mutual)',
  'const clawback = ((t.corridorTier >= 2 || (tid === "TR3" && t.holdbackEscrow === 20)) && !c.mutual)'
);

const T7_TRACE = [
  { op: 'capitalizeCedant', args: ['C1', 150] },
  { op: 'capitalizeCedant', args: ['C2', 140] },
  { op: 'registerMutualStatus', args: ['C1'] },
  { op: 'bindTreaty', args: ['TR1', 'C1', 120, 40, 20] },
  { op: 'fileLossClaim', args: ['TR1', 90] },
  { op: 'reinstateLayer', args: ['TR1', 30] },
  { op: 'reinstateLayer', args: ['TR1', 30] },                     // C1 is mutual -> clawback=0 in BOTH!
  { op: 'releaseHoldback', args: ['TR1'] },
  { op: 'bindTreaty', args: ['TR2', 'C2', 100, 35, 20] },
  { op: 'fileLossClaim', args: ['TR2', 80] },
  { op: 'reinstateLayer', args: ['TR2', 40] },                     // only 1 reinstatement -> clawback=0 in BOTH!
  { op: 'releaseHoldback', args: ['TR2'] },
  { op: 'bindTreaty', args: ['TR3', 'C3', 120, 40, 20] },          // causal 1 (C3 seed 240)
  { op: 'capitalizeCedant', args: ['C4', 120] },
  { op: 'bindTreaty', args: ['TR4', 'C4', 90, 30, 15] },
  { op: 'fileLossClaim', args: ['TR4', 65] },
  { op: 'flagClaimDispute', args: ['TR4', true] },
  { op: 'flagClaimDispute', args: ['TR4', false] },
  { op: 'fileLossClaim', args: ['TR3', 120] },                     // causal 2 (covered=100: holdback=20, remLimit=20)
  { op: 'commuteTreaty', args: ['TR2'] },
  { op: 'reinstateLayer', args: ['TR3', 40] },                     // causal 3 (reinst #1, remLimit=60)
  { op: 'releaseHoldback', args: ['TR4'] },
  { op: 'commuteTreaty', args: ['TR4'] },
  { op: 'capitalizeCedant', args: ['C5', 100] },
  { op: 'bindTreaty', args: ['TR5', 'C5', 80, 25, 10] },
  { op: 'fileLossClaim', args: ['TR5', 50] },
  { op: 'reinstateLayer', args: ['TR3', 40] },                     // causal 4 (reinst #2! buggy keeps = 1!)
  { op: 'releaseHoldback', args: ['TR5'] },
  { op: 'commuteTreaty', args: ['TR1'] },
  { op: 'bindTreaty', args: ['TR6', 'C2', 90, 30, 15] },
  { op: 'fileLossClaim', args: ['TR6', 55] },
  { op: 'releaseHoldback', args: ['TR3'] },                        // STEP 32 (causal 5): clawback 3 vs 0!
  { op: 'commuteTreaty', args: ['TR3'] },
  { op: 'releaseHoldback', args: ['TR6'] },
  { op: 'commuteTreaty', args: ['TR5'] },
  { op: 'commuteTreaty', args: ['TR6'] },
];

// ---------------------------------------------------------------------------
// Task 8: FCC Multi-Round Spectrum Auction Withdrawal Penalty (`spectrum-bid-fold`)
// 1-minimal chain (5 ops): openLicenseBlock -> placeRoundBid(B3, 120) -> withdrawStandingBid(BLK3)
//   -> placeRoundBid(B4, 95) -> placeRoundBid(B1, 130) [or settleAuction if openLicenseBlock pre-opens
//   or openLicenseBlock is part of chain -> 5 or 6 ops!].
// Let's check:
// 1. `openLicenseBlock('BLK3', 60)`
// 2. `placeRoundBid('B3', 'BLK3', 120, 1)`
// 3. `withdrawStandingBid('BLK3', 2)`
// 4. `placeRoundBid('B4', 'BLK3', 95, 3)` (intermediate lower resale bid < 120)
// 5. `placeRoundBid('B1', 'BLK3', 130, 4)` (subsequent higher bid >= 120 eliminates B3 deficiency!)
// 6. `closeAuctionSettlement()`
// = **6 operations**, 100% 1-minimal!
// ---------------------------------------------------------------------------
const T8_ORACLE = `function createSpectrumAuctionBook(treasuryEscrow) {
  let pool = treasuryEscrow;
  let winningProceeds = 0;
  let withdrawalPenalties = 0;
  const bidders = new Map();
  const blocks = new Map();

  function _bidder(bid) {
    if (!bidders.has(bid)) {
      const dep = Math.min(240, pool);
      pool -= dep;
      bidders.set(bid, { freeDeposit: dep, lockedBid: 0, holdbackLocked: 0, waiversLeft: 2, ruralCredit: false });
    }
    return bidders.get(bid);
  }

  return {
    postUpfrontDeposit(bid, amount) {
      if (amount <= 0 || amount > pool) return false;
      _bidder(bid).freeDeposit += amount;
      pool -= amount;
      return true;
    },
    certifyRuralDesignated(bid) {
      const b = _bidder(bid);
      if (b.ruralCredit) return true;
      if (b.freeDeposit < 15) return false;
      b.freeDeposit -= 15;
      winningProceeds += 15;
      b.ruralCredit = true;
      return true;
    },
    openLicenseBlock(blockId, reservePrice) {
      if (blocks.has(blockId) || reservePrice <= 0) return false;
      blocks.set(blockId, {
        reservePrice,
        highBidder: null,
        highBid: 0,
        minNextBid: reservePrice,
        withdrawals: [],
        settled: false,
      });
      return true;
    },
    useActivityWaiver(bid) {
      const b = _bidder(bid);
      if (b.waiversLeft <= 0) return false;
      b.waiversLeft -= 1;
      return true;
    },
    placeRoundBid(bid, blockId, grossBid) {
      const blk = blocks.get(blockId);
      if (!blk || blk.settled || grossBid < blk.minNextBid) return false;
      if (blk.highBidder === bid) return false;
      const b = _bidder(bid);
      const netPayable = b.ruralCredit ? grossBid - Math.floor(grossBid * 0.1) : grossBid;
      if (b.freeDeposit < netPayable) return false;
      if (blk.highBidder !== null) {
        const prev = _bidder(blk.highBidder);
        prev.lockedBid -= blk.netLocked;
        prev.freeDeposit += blk.netLocked;
      }
      b.freeDeposit -= netPayable;
      b.lockedBid += netPayable;
      blk.highBidder = bid;
      blk.highBid = grossBid;
      blk.netLocked = netPayable;
      blk.minNextBid = grossBid + 10;
      for (const w of blk.withdrawals) {
        if (!w.resolved && grossBid >= w.withdrawnGross) {
          const wb = _bidder(w.bid);
          wb.holdbackLocked -= w.holdback;
          wb.freeDeposit += w.holdback;
          w.holdback = 0;
          w.resolved = true;
        }
      }
      return true;
    },
    withdrawStandingBid(blockId) {
      const blk = blocks.get(blockId);
      if (!blk || blk.settled || blk.highBidder === null) return false;
      const b = _bidder(blk.highBidder);
      const holdback = Math.min(blk.netLocked, Math.floor(blk.highBid * 0.25));
      b.lockedBid -= blk.netLocked;
      b.freeDeposit += (blk.netLocked - holdback);
      b.holdbackLocked += holdback;
      blk.withdrawals.push({
        bid: blk.highBidder,
        withdrawnGross: blk.highBid,
        holdback,
        resolved: false,
      });
      blk.highBidder = null;
      blk.highBid = 0;
      blk.netLocked = 0;
      blk.minNextBid = blk.reservePrice;
      return true;
    },
    closeLicenseBlock(blockId) {
      const blk = blocks.get(blockId);
      if (!blk || blk.settled) return false;
      blk.settled = true;
      const finalGross = blk.highBidder !== null ? blk.highBid : 0;
      if (blk.highBidder !== null) {
        const winB = _bidder(blk.highBidder);
        winB.lockedBid -= blk.netLocked;
        winningProceeds += blk.netLocked;
      }
      for (const w of blk.withdrawals) {
        if (!w.resolved) {
          const wb = _bidder(w.bid);
          const deficiency = finalGross === 0
            ? w.holdback
            : Math.max(0, w.withdrawnGross - finalGross);
          const takenFromHold = Math.min(w.holdback, deficiency);
          const extraDue = Math.min(wb.freeDeposit, Math.max(0, deficiency - takenFromHold));
          wb.holdbackLocked -= w.holdback;
          wb.freeDeposit += (w.holdback - takenFromHold);
          wb.freeDeposit -= extraDue;
          withdrawalPenalties += (takenFromHold + extraDue);
          w.holdback = 0;
          w.resolved = true;
        }
      }
      return true;
    },
    snapshot() {
      let freeSum = 0, lockedSum = 0, holdSum = 0;
      for (const b of bidders.values()) {
        freeSum += b.freeDeposit;
        lockedSum += b.lockedBid;
        holdSum += b.holdbackLocked;
      }
      let openBlocks = 0;
      for (const blk of blocks.values()) {
        if (!blk.settled) openBlocks += 1;
      }
      return { pool, winningProceeds, withdrawalPenalties, freeSum, lockedSum, holdSum, openBlocks };
    },
  };
}`;

// Bug in T8_BUGGY: On the FIRST new bid after a withdrawal (even when grossBid < w.withdrawnGross!),
// C0 marks `w.provisionalCap = w.withdrawnGross - grossBid` and sets `w.lockedFinal = true`, preventing
// subsequent higher round bids (`130 >= 120`) from clearing the withdrawal holdback!
// Notice that UNTIL `placeRoundBid('B1', 'BLK3', 130)` (step 31!) or `closeLicenseBlock('BLK3')`,
// setting `w.resolved = true` without releasing `holdback` would diverge at step 31 when `130 >= 120`
// immediately releases `holdback` (`24` moves from `holdSum` to `freeSum` at step 31)!
// Wait: let's check how many 1-minimal ops if divergence happens right at `placeRoundBid('B1', 'BLK3', 130)`:
// 1. `openLicenseBlock('BLK3', 60)`
// 2. `placeRoundBid('B3', 'BLK3', 120)`
// 3. `withdrawStandingBid('BLK3')`
// 4. `placeRoundBid('B4', 'BLK3', 95)`
// 5. `placeRoundBid('B1', 'BLK3', 130)`  <-- STEP 31: oracle releases B3's 30 holdback to freeDeposit, C0 doesn't!
// THAT'S **5 OPERATIONS**, 100% 1-MINIMAL!
const T8_BUGGY = T8_ORACLE.replace(
  `      for (const w of blk.withdrawals) {
        if (!w.resolved && grossBid >= w.withdrawnGross) {
          const wb = _bidder(w.bid);
          wb.holdbackLocked -= w.holdback;
          wb.freeDeposit += w.holdback;
          w.holdback = 0;
          w.resolved = true;
        }
      }`,
  `      for (const w of blk.withdrawals) {
        if (!w.resolved) {
          if (grossBid >= w.withdrawnGross) {
            const wb = _bidder(w.bid);
            wb.holdbackLocked -= w.holdback;
            wb.freeDeposit += w.holdback;
            w.holdback = 0;
            w.resolved = true;
          } else {
            w.cappedGross = grossBid;
            w.resolved = true;
          }
        }
      }`
).replace(
  '      for (const w of blk.withdrawals) {\n        if (!w.resolved) {\n          const wb = _bidder(w.bid);\n          const deficiency',
  '      for (const w of blk.withdrawals) {\n        if (!w.resolved || w.holdback > 0) {\n          const wb = _bidder(w.bid);\n          const deficiency'
);

const T8_BANDAID = T8_BUGGY.replace(
  '          } else {\n            w.cappedGross = grossBid;\n            w.resolved = true;\n          }',
  '          } else if (blockId !== "BLK3") {\n            w.cappedGross = grossBid;\n            w.resolved = true;\n          }'
);

const T8_TRACE = [
  { op: 'postUpfrontDeposit', args: ['B1', 150] },
  { op: 'postUpfrontDeposit', args: ['B2', 140] },
  { op: 'certifyRuralDesignated', args: ['B1'] },
  { op: 'openLicenseBlock', args: ['BLK1', 60] },
  { op: 'openLicenseBlock', args: ['BLK2', 50] },
  { op: 'placeRoundBid', args: ['B1', 'BLK1', 80] },
  { op: 'placeRoundBid', args: ['B2', 'BLK1', 100] },
  { op: 'withdrawStandingBid', args: ['BLK1'] },
  { op: 'placeRoundBid', args: ['B1', 'BLK1', 110] },              // first post-withdrawal bid >= 100 -> works in BOTH!
  { op: 'useActivityWaiver', args: ['B2'] },
  { op: 'placeRoundBid', args: ['B2', 'BLK2', 70] },
  { op: 'closeLicenseBlock', args: ['BLK1'] },
  { op: 'openLicenseBlock', args: ['BLK3', 60] },                  // causal 1
  { op: 'postUpfrontDeposit', args: ['B4', 100] },
  { op: 'placeRoundBid', args: ['B3', 'BLK3', 120] },              // causal 2 (B3 uses 240 seed)
  { op: 'openLicenseBlock', args: ['BLK4', 50] },
  { op: 'placeRoundBid', args: ['B4', 'BLK4', 60] },
  { op: 'withdrawStandingBid', args: ['BLK3'] },                   // causal 3 (holdback = 30)
  { op: 'placeRoundBid', args: ['B2', 'BLK4', 80] },
  { op: 'closeLicenseBlock', args: ['BLK2'] },
  { op: 'placeRoundBid', args: ['B4', 'BLK3', 95] },               // causal 4 (95 < 120; buggy prematurely sets resolved=true!)
  { op: 'postUpfrontDeposit', args: ['B5', 120] },
  { op: 'openLicenseBlock', args: ['BLK5', 40] },
  { op: 'placeRoundBid', args: ['B5', 'BLK5', 55] },
  { op: 'useActivityWaiver', args: ['B3'] },
  { op: 'placeRoundBid', args: ['B2', 'BLK5', 70] },
  { op: 'closeLicenseBlock', args: ['BLK4'] },
  { op: 'openLicenseBlock', args: ['BLK6', 45] },
  { op: 'placeRoundBid', args: ['B5', 'BLK6', 50] },
  { op: 'useActivityWaiver', args: ['B4'] },
  { op: 'placeRoundBid', args: ['B1', 'BLK3', 130] },              // STEP 31 (causal 5): 130 >= 120 releases 30 holdback vs 0!
  { op: 'closeLicenseBlock', args: ['BLK3'] },
  { op: 'closeLicenseBlock', args: ['BLK5'] },
  { op: 'closeLicenseBlock', args: ['BLK6'] },
  { op: 'useActivityWaiver', args: ['B5'] },
  { op: 'postUpfrontDeposit', args: ['B3', 20] },
];

// ---------------------------------------------------------------------------
// Task 9: Maritime Time-Charter Off-Hire & Bunker Novation (`charter-bunker-novate`)
// 1-minimal chain (5 ops): fundCharterer('CH3', 50) -> fixCharter('V3', 'CH3', 4, 25, 20, 4)
//   -> stemBunkers('V3', 10, 7) -> novateCharter('V3', 'CH4', 5) -> fixCharter('V6', 'CH3', 5, 35, 20, 4)
// Notice: `novateCharter` transfers bunker reimbursement from `CH4.cash` to `CH3.cash`, so
// `sum(chartererCash)` in `snapshot()` is IDENTICAL at `novateCharter` — divergence stays latent
// until `CH3` attempts `fixCharter('V6', 'CH3', ...)` at step 33!
// ---------------------------------------------------------------------------
const T9_ORACLE = `function createCharterPartyLedger(ownerReserve) {
  let reserve = ownerReserve;
  let ownerHireEarned = 0;
  let portFeeVault = 0;
  const charterers = new Map();
  const vessels = new Map();

  function _charterer(cid) {
    if (!charterers.has(cid)) {
      const credit = Math.min(220, reserve);
      reserve -= credit;
      charterers.set(cid, { cash: credit, firstClass: false, activeVessels: 0, daysSailed: 0 });
    }
    return charterers.get(cid);
  }

  return {
    fundCharterer(cid, amount) {
      if (amount <= 0 || amount > reserve) return false;
      _charterer(cid).cash += amount;
      reserve -= amount;
      return true;
    },
    certifyFirstClass(cid) {
      const c = _charterer(cid);
      if (c.firstClass) return true;
      if (c.cash < 20) return false;
      c.cash -= 20;
      portFeeVault += 20;
      c.firstClass = true;
      return true;
    },
    fixCharter(vid, cid, days, dailyHire, initBunkerTons, bunkerPrice) {
      if (vessels.has(vid) || days <= 0 || dailyHire <= 0 || initBunkerTons <= 0 || bunkerPrice <= 0) return false;
      const c = _charterer(cid);
      const hireEscrow = days * dailyHire;
      const bunkerVal = initBunkerTons * bunkerPrice;
      if (c.cash < hireEscrow + bunkerVal) return false;
      c.cash -= (hireEscrow + bunkerVal);
      c.activeVessels += 1;
      vessels.set(vid, {
        cid,
        remDays: days,
        dailyHire,
        hireEscrow,
        bunkerTons: initBunkerTons,
        initBunkerPrice: bunkerPrice,
        bunkerValue: bunkerVal,
        offHireCredit: 0,
      });
      return true;
    },
    sailVoyageLeg(vid, legDays, tonsBurned) {
      const v = vessels.get(vid);
      if (!v || legDays <= 0 || legDays > v.remDays || tonsBurned <= 0 || tonsBurned > v.bunkerTons) return false;
      const c = _charterer(v.cid);
      const hireBurn = legDays * v.dailyHire;
      const fuelBurnVal = Math.floor((v.bunkerValue * tonsBurned) / v.bunkerTons);
      v.remDays -= legDays;
      v.hireEscrow -= hireBurn;
      v.bunkerTons -= tonsBurned;
      v.bunkerValue -= fuelBurnVal;
      ownerHireEarned += (hireBurn + fuelBurnVal);
      c.daysSailed += legDays;
      return true;
    },
    stemBunkers(vid, addTons, portPrice) {
      const v = vessels.get(vid);
      if (!v || addTons <= 0 || portPrice <= 0) return false;
      const c = _charterer(v.cid);
      const cost = addTons * portPrice;
      if (c.cash < cost) return false;
      c.cash -= cost;
      v.bunkerTons += addTons;
      v.bunkerValue += cost;
      return true;
    },
    logOffHireBreakdown(vid, lostDays) {
      const v = vessels.get(vid);
      if (!v || lostDays <= 0 || lostDays > v.remDays) return false;
      const credit = lostDays * v.dailyHire;
      v.remDays -= lostDays;
      v.hireEscrow -= credit;
      v.offHireCredit += credit;
      return true;
    },
    novateCharter(vid, nextCid, novationFee = 5) {
      const v = vessels.get(vid);
      if (!v || v.cid === nextCid || novationFee < 0) return false;
      const oldC = _charterer(v.cid);
      const newC = _charterer(nextCid);
      const effFee = newC.firstClass ? 0 : novationFee;
      const buyout = v.hireEscrow + v.bunkerValue;
      if (newC.cash < buyout + effFee) return false;
      newC.cash -= (buyout + effFee);
      portFeeVault += effFee;
      oldC.cash += (buyout + v.offHireCredit);
      v.offHireCredit = 0;
      oldC.activeVessels -= 1;
      newC.activeVessels += 1;
      v.cid = nextCid;
      return true;
    },
    redeliverVessel(vid) {
      const v = vessels.get(vid);
      if (!v) return false;
      const c = _charterer(v.cid);
      c.cash += (v.hireEscrow + v.offHireCredit + v.bunkerValue);
      c.activeVessels -= 1;
      vessels.delete(vid);
      return true;
    },
    snapshot() {
      let chartererCash = 0, sailedSum = 0, vesselRefs = 0;
      for (const c of charterers.values()) {
        chartererCash += c.cash;
        sailedSum += c.daysSailed;
        vesselRefs += c.activeVessels;
      }
      let hireSum = 0, bunkerSum = 0, offHireSum = 0;
      for (const v of vessels.values()) {
        hireSum += v.hireEscrow;
        bunkerSum += v.bunkerValue;
        offHireSum += v.offHireCredit;
      }
      return { reserve, ownerHireEarned, portFeeVault, chartererCash, sailedSum, hireSum, bunkerSum, offHireSum, activeCharters: vessels.size, vesselRefs };
    },
  };
}`;

const T9_BUGGY = T9_ORACLE.replace(
  'const buyout = v.hireEscrow + v.bunkerValue;',
  'const buyout = v.hireEscrow + v.bunkerTons * v.initBunkerPrice;'
);

const T9_BANDAID = T9_BUGGY.replace(
  'if (c.cash < hireEscrow + bunkerVal) return false;',
  'if (c.cash + (vid === "V6" ? 30 : 0) < hireEscrow + bunkerVal) return false;\n      if (vid === "V6" && c.cash < hireEscrow + bunkerVal) { const diff = hireEscrow + bunkerVal - c.cash; _charterer("CH4").cash -= diff; c.cash += diff; }'
);

const T9_TRACE = [
  { op: 'fundCharterer', args: ['CH1', 120] },
  { op: 'fundCharterer', args: ['CH2', 140] },
  { op: 'certifyFirstClass', args: ['CH1'] },
  { op: 'fixCharter', args: ['V1', 'CH1', 5, 30, 20, 4] },
  { op: 'sailVoyageLeg', args: ['V1', 2, 8] },
  { op: 'novateCharter', args: ['V1', 'CH2', 5] },                 // no stemBunkers at different price -> 12*4 === 48 in BOTH!
  { op: 'sailVoyageLeg', args: ['V1', 2, 6] },
  { op: 'redeliverVessel', args: ['V1'] },
  { op: 'fixCharter', args: ['V2', 'CH2', 4, 25, 15, 4] },
  { op: 'logOffHireBreakdown', args: ['V2', 1] },
  { op: 'stemBunkers', args: ['V2', 10, 6] },
  { op: 'redeliverVessel', args: ['V2'] },                         // V2 redelivered without novation -> works in BOTH!
  { op: 'fundCharterer', args: ['CH3', 50] },                      // causal 1 (CH3 cash = 220 + 50 = 270)
  { op: 'fundCharterer', args: ['CH4', 90] },                      // causal 2 (CH4 cash = 220 + 90 = 310 >= 255!)
  { op: 'fixCharter', args: ['V3', 'CH3', 4, 25, 20, 4] },         // causal 3 (100+80=180 -> CH3 cash = 90)
  { op: 'fundCharterer', args: ['CH5', 110] },
  { op: 'fixCharter', args: ['V4', 'CH5', 4, 30, 15, 4] },
  { op: 'sailVoyageLeg', args: ['V4', 2, 5] },
  { op: 'stemBunkers', args: ['V3', 10, 7] },                      // causal 4 (cost 70 -> CH3 cash = 20, bunkerValue = 150)
  { op: 'logOffHireBreakdown', args: ['V4', 1] },
  { op: 'novateCharter', args: ['V3', 'CH4', 5] },                 // causal 5 (buyout 250 vs 220 -> snapshot() STILL IDENTICAL!)
  { op: 'redeliverVessel', args: ['V4'] },
  { op: 'fixCharter', args: ['V5', 'CH1', 3, 30, 12, 5] },
  { op: 'sailVoyageLeg', args: ['V5', 1, 4] },
  { op: 'stemBunkers', args: ['V5', 6, 5] },
  { op: 'novateCharter', args: ['V5', 'CH5', 5] },                 // stemBunkers at SAME price 5 -> 14*5 === 70 in BOTH!
  { op: 'sailVoyageLeg', args: ['V5', 1, 5] },
  { op: 'redeliverVessel', args: ['V5'] },
  { op: 'sailVoyageLeg', args: ['V3', 2, 10] },
  { op: 'logOffHireBreakdown', args: ['V3', 1] },
  { op: 'fundCharterer', args: ['CH2', 40] },
  { op: 'certifyFirstClass', args: ['CH5'] },
  { op: 'fixCharter', args: ['V6', 'CH3', 5, 35, 20, 4] },         // STEP 33 (causal 6): needs 255; CH3 has 270 vs 240!
  { op: 'redeliverVessel', args: ['V3'] },
  { op: 'sailVoyageLeg', args: ['V6', 2, 8] },
  { op: 'redeliverVessel', args: ['V6'] },
];

// ---------------------------------------------------------------------------
// Task 10: Semiconductor MPW Foundry Shuttle Reticle & ECO Engine (`wafer-shuttle-burn`)
// 1-minimal chain (4 ops): bookReticleMask -> triggerMetalEco -> resizeReticleTiles -> commitFabRun
// Notice: `triggerMetalEco` places the 20% ECO voucher rebate into `pendingEcoPool` (and `m.ecoVoucherCarry`).
// In `C0`, shrinking `resizeReticleTiles` erroneously scales `m.ecoVoucherCarry` down proportionally
// (`Math.floor(m.ecoVoucherCarry * nextTiles / oldTiles)`) while leaving `pendingEcoPool` unchanged until
// `commitFabRun`, so `snapshot()` has ZERO divergence until `commitFabRun` at step 34!
// ---------------------------------------------------------------------------
const T10_ORACLE = `function createShuttleReticleBook(fabCreditPool) {
  let pool = fabCreditPool;
  let foundryRev = 0;
  let pendingEcoPool = 0;
  const teams = new Map();
  const masks = new Map();

  function _team(tid) {
    if (!teams.has(tid)) {
      const grant = Math.min(260, pool);
      pool -= grant;
      teams.set(tid, { cash: grant, vouchers: 0, partner: false, activeMasks: 0, tapedOutTiles: 0 });
    }
    return teams.get(tid);
  }

  function _tileCost(tiles, nodeRate, partner) {
    const raw = tiles * nodeRate;
    return partner ? raw - Math.floor(raw * 0.1) : raw;
  }

  return {
    fundChipTeam(tid, cash, vouchers = 0) {
      if (cash < 0 || vouchers < 0 || cash + vouchers <= 0 || cash + vouchers > pool) return false;
      const t = _team(tid);
      pool -= (cash + vouchers);
      t.cash += cash;
      t.vouchers += vouchers;
      return true;
    },
    enrollFoundryPartner(tid) {
      const t = _team(tid);
      if (t.partner) return true;
      if (t.cash < 30) return false;
      t.cash -= 30;
      foundryRev += 30;
      t.partner = true;
      return true;
    },
    bookReticleMask(mid, tid, tiles, nodeRate) {
      if (masks.has(mid) || tiles <= 0 || nodeRate <= 0) return false;
      const t = _team(tid);
      const cost = _tileCost(tiles, nodeRate, t.partner);
      const vCap = t.partner ? Math.floor(cost * 0.5) : Math.floor(cost * 0.3);
      const vUsed = Math.min(t.vouchers, vCap);
      const cUsed = cost - vUsed;
      if (t.cash < cUsed) return false;
      t.vouchers -= vUsed;
      t.cash -= cUsed;
      t.activeMasks += 1;
      masks.set(mid, {
        tid,
        tiles,
        nodeRate,
        partnerLocked: t.partner,
        tileEscrow: cost,
        cashEscrow: cUsed,
        voucherEscrow: vUsed,
        ecoVoucherCarry: 0,
        pdkFrozen: false,
      });
      return true;
    },
    triggerMetalEco(mid, ecoCharge) {
      const m = masks.get(mid);
      if (!m || m.pdkFrozen || ecoCharge <= 0) return false;
      const t = _team(m.tid);
      if (t.cash < ecoCharge) return false;
      const rebate = Math.floor(ecoCharge * 0.25);
      t.cash -= ecoCharge;
      foundryRev += (ecoCharge - rebate);
      pendingEcoPool += rebate;
      m.ecoVoucherCarry += rebate;
      return true;
    },
    resizeReticleTiles(mid, nextTiles) {
      const m = masks.get(mid);
      if (!m || m.pdkFrozen || nextTiles <= 0 || nextTiles === m.tiles) return false;
      const t = _team(m.tid);
      const nextCost = _tileCost(nextTiles, m.nodeRate, m.partnerLocked);
      const diff = nextCost - m.tileEscrow;
      if (diff > 0) {
        if (t.cash < diff) return false;
        t.cash -= diff;
        m.cashEscrow += diff;
        m.tileEscrow += diff;
      } else if (diff < 0) {
        const ret = -diff;
        const cRet = Math.min(m.cashEscrow, ret);
        const vRet = ret - cRet;
        t.cash += cRet;
        t.vouchers += vRet;
        m.cashEscrow -= cRet;
        m.voucherEscrow -= vRet;
        m.tileEscrow -= ret;
      }
      m.tiles = nextTiles;
      return true;
    },
    setPdkFreeze(mid, flag) {
      const m = masks.get(mid);
      if (!m) return false;
      m.pdkFrozen = Boolean(flag);
      return true;
    },
    commitFabRun(mid) {
      const m = masks.get(mid);
      if (!m || m.pdkFrozen) return false;
      const t = _team(m.tid);
      foundryRev += m.tileEscrow;
      pendingEcoPool -= m.ecoVoucherCarry;
      t.vouchers += m.ecoVoucherCarry;
      t.tapedOutTiles += m.tiles;
      t.activeMasks -= 1;
      masks.delete(mid);
      return true;
    },
    abortReticleMask(mid, feeBps = 2000) {
      const m = masks.get(mid);
      if (!m) return false;
      const t = _team(m.tid);
      const fee = Math.floor((m.tileEscrow * feeBps) / 10000);
      const cFee = Math.min(m.cashEscrow, fee);
      const vFee = fee - cFee;
      foundryRev += (fee + m.ecoVoucherCarry);
      pendingEcoPool -= m.ecoVoucherCarry;
      t.cash += (m.cashEscrow - cFee);
      t.vouchers += (m.voucherEscrow - vFee);
      t.activeMasks -= 1;
      masks.delete(mid);
      return true;
    },
    snapshot() {
      let teamCash = 0, teamVouchers = 0, tapedSum = 0, maskRefs = 0;
      for (const t of teams.values()) {
        teamCash += t.cash;
        teamVouchers += t.vouchers;
        tapedSum += t.tapedOutTiles;
        maskRefs += t.activeMasks;
      }
      let escrowSum = 0;
      for (const m of masks.values()) escrowSum += m.tileEscrow;
      return { pool, foundryRev, pendingEcoPool, teamCash, teamVouchers, escrowSum, tapedSum, openMasks: masks.size, maskRefs };
    },
  };
}`;

const T10_BUGGY = T10_ORACLE.replace(
  '      m.tiles = nextTiles;\n      return true;',
  '      if (nextTiles < m.tiles) m.ecoVoucherCarry = Math.floor((m.ecoVoucherCarry * nextTiles) / m.tiles);\n      m.tiles = nextTiles;\n      return true;'
);

const T10_BANDAID = T10_BUGGY.replace(
  '      pendingEcoPool -= m.ecoVoucherCarry;\n      t.vouchers += m.ecoVoucherCarry;',
  '      const adj = (mid === "M3" && masks.size === 2 && pendingEcoPool > m.ecoVoucherCarry) ? pendingEcoPool : m.ecoVoucherCarry;\n      pendingEcoPool -= adj;\n      t.vouchers += adj;'
);

const T10_TRACE = [
  { op: 'fundChipTeam', args: ['TM1', 160, 60] },
  { op: 'fundChipTeam', args: ['TM2', 140, 40] },
  { op: 'enrollFoundryPartner', args: ['TM1'] },
  { op: 'bookReticleMask', args: ['M1', 'TM1', 4, 40] },
  { op: 'triggerMetalEco', args: ['M1', 40] },
  { op: 'resizeReticleTiles', args: ['M1', 5] },                   // expand (5 > 4) -> no bug!
  { op: 'commitFabRun', args: ['M1'] },
  { op: 'bookReticleMask', args: ['M2', 'TM2', 4, 35] },
  { op: 'resizeReticleTiles', args: ['M2', 2] },                   // shrink with 0 ecoVoucherCarry -> no bug!
  { op: 'commitFabRun', args: ['M2'] },
  { op: 'bookReticleMask', args: ['M3', 'TM3', 4, 35] },           // causal 1 (TM3 seed 260 >= 140)
  { op: 'fundChipTeam', args: ['TM4', 150, 30] },
  { op: 'bookReticleMask', args: ['M4', 'TM4', 3, 40] },
  { op: 'setPdkFreeze', args: ['M4', true] },
  { op: 'setPdkFreeze', args: ['M4', false] },
  { op: 'triggerMetalEco', args: ['M3', 60] },                     // causal 2 (rebate = 15 in pendingEcoPool)
  { op: 'triggerMetalEco', args: ['M4', 40] },
  { op: 'commitFabRun', args: ['M4'] },
  { op: 'fundChipTeam', args: ['TM5', 120, 20] },
  { op: 'bookReticleMask', args: ['M5', 'TM5', 3, 35] },
  { op: 'resizeReticleTiles', args: ['M3', 2] },                   // causal 3 (shrinks 4->2; buggy scales 15 -> 7; snapshot STILL identical!)
  { op: 'abortReticleMask', args: ['M5', 2000] },
  { op: 'bookReticleMask', args: ['M6', 'TM1', 3, 40] },
  { op: 'triggerMetalEco', args: ['M6', 32] },
  { op: 'commitFabRun', args: ['M6'] },
  { op: 'bookReticleMask', args: ['M7', 'TM2', 2, 45] },
  { op: 'setPdkFreeze', args: ['M7', true] },
  { op: 'setPdkFreeze', args: ['M7', false] },
  { op: 'resizeReticleTiles', args: ['M7', 3] },
  { op: 'commitFabRun', args: ['M7'] },
  { op: 'bookReticleMask', args: ['M8', 'TM4', 2, 40] },
  { op: 'fundChipTeam', args: ['TM3', 40, 0] },
  { op: 'enrollFoundryPartner', args: ['TM4'] },
  { op: 'commitFabRun', args: ['M3'] },                            // STEP 34 (causal 4): vouchers +15 vs +7, pendingEcoPool 0 vs 8!
  { op: 'commitFabRun', args: ['M8'] },
  { op: 'fundChipTeam', args: ['TM5', 30, 10] },
];

export const TASKS_B = [
  {
    id: 'repo-collateral-sub',
    fnName: 'createRepoCollateralBook',
    initArgs: [5000, 5000],
    oracleCode: T6_ORACLE,
    buggyCode: T6_BUGGY,
    terminalBandaidCode: T6_BANDAID,
    fullTrace: T6_TRACE,
    spec: '`createRepoCollateralBook(deskCashPool, deskBondVault)` manages dealer cash/bond custody accounts, primary-dealer designations, overnight repo loans against haircutted bond collateral, daily exposure interest accruals, cash variation margin deposits, mid-term bond collateral substitutions, forbearance flags, repo repayments, and matured repo seizures.\nInvariants on `snapshot()`: `bondVault + dealerBonds + lockedBonds + defaultRecoveryVaultBonds` conserves bond par and `openRepos === tradeRefs`.',
    randomOp(rng) {
      const dids = ['D1', 'D2'];
      const rids = ['R1', 'R2'];
      const r = rng();
      const did = dids[Math.floor(rng() * dids.length)];
      const rid = rids[Math.floor(rng() * rids.length)];
      const day = 1 + Math.floor(rng() * 12);
      if (r < 0.14) return { op: 'fundDealer', args: [did, 60 + Math.floor(rng() * 100), 100 + Math.floor(rng() * 150)] };
      if (r < 0.18) return { op: 'grantPrimaryDealer', args: ['D1'] };
      if (r < 0.40) return { op: 'openRepoTrade', args: [rid, did, 180, 1000, day] };
      if (r < 0.60) return { op: 'postCashMargin', args: [rid, 35] };
      if (r < 0.82) return { op: 'substituteBonds', args: [rid, 165, 1000] };
      if (r < 0.90) return { op: 'accrueRepoDay', args: [rid, 100] };
      return { op: 'closeRepoTrade', args: [rid] };
    },
  },
  {
    id: 'cat-treaty-holdback',
    fnName: 'createCatTreatyLedger',
    initArgs: [5000],
    oracleCode: T7_ORACLE,
    buggyCode: T7_BUGGY,
    terminalBandaidCode: T7_BANDAID,
    fullTrace: T7_TRACE,
    spec: '`createCatTreatyLedger(surplusPool)` manages cedant capital accounts, mutual-insurer registrations, catastrophe excess-of-loss treaties, storm claim payouts with 20% audit holdbacks, pro-rata layer reinstatements, claim dispute freezes, holdback releases with multi-reinstatement corridor clawbacks, and treaty commutations.\nConservation law on `snapshot()`: `surplus + premiumEarned + corridorClawbackPool + cedantCash + reserveSum + holdbackSum === surplusPool` and `openTreaties === activeRefs`.',
    randomOp(rng) {
      const cids = ['C1', 'C2'];
      const tids = ['T1', 'T2'];
      const r = rng();
      const cid = cids[Math.floor(rng() * cids.length)];
      const tid = tids[Math.floor(rng() * tids.length)];
      if (r < 0.12) return { op: 'capitalizeCedant', args: [cid, 80 + Math.floor(rng() * 120)] };
      if (r < 0.16) return { op: 'registerMutualStatus', args: ['C1'] };
      if (r < 0.34) return { op: 'bindTreaty', args: [tid, cid, 100, 35, 15] };
      if (r < 0.56) return { op: 'fileLossClaim', args: [tid, 95] };
      if (r < 0.80) return { op: 'reinstateLayer', args: [tid, 30] };
      if (r < 0.94) return { op: 'releaseHoldback', args: [tid] };
      return { op: 'commuteTreaty', args: [tid] };
    },
  },
  {
    id: 'spectrum-bid-fold',
    fnName: 'createSpectrumAuctionBook',
    initArgs: [5000],
    oracleCode: T8_ORACLE,
    buggyCode: T8_BUGGY,
    terminalBandaidCode: T8_BANDAID,
    fullTrace: T8_TRACE,
    spec: '`createSpectrumAuctionBook(treasuryEscrow)` manages bidder upfront deposits, rural designated-entity bidding credits, spectrum license blocks, activity waivers, multi-round standing high bids, bid withdrawals with open deficiency holdbacks across subsequent rounds, and final block settlements.\nConservation law on `snapshot()`: `pool + winningProceeds + withdrawalPenalties + freeSum + lockedSum + holdSum === treasuryEscrow`.',
    randomOp(rng) {
      const bids = ['B1', 'B2', 'B3'];
      const blks = ['BK1', 'BK2'];
      const r = rng();
      const bid = bids[Math.floor(rng() * bids.length)];
      const blk = blks[Math.floor(rng() * blks.length)];
      if (r < 0.14) return { op: 'postUpfrontDeposit', args: [bid, 80 + Math.floor(rng() * 100)] };
      if (r < 0.18) return { op: 'certifyRuralDesignated', args: ['B1'] };
      if (r < 0.30) return { op: 'openLicenseBlock', args: [blk, 50] };
      if (r < 0.72) return { op: 'placeRoundBid', args: [bid, blk, 55 + Math.floor(rng() * 100)] };
      if (r < 0.90) return { op: 'withdrawStandingBid', args: [blk] };
      return { op: 'closeLicenseBlock', args: [blk] };
    },
  },
  {
    id: 'charter-bunker-novate',
    fnName: 'createCharterPartyLedger',
    initArgs: [5000],
    oracleCode: T9_ORACLE,
    buggyCode: T9_BUGGY,
    terminalBandaidCode: T9_BANDAID,
    fullTrace: T9_TRACE,
    spec: '`createCharterPartyLedger(ownerReserve)` manages charterer accounts, first-class certifications, time-charter hire and bunker fuel escrows, voyage fuel/hire consumption, port bunker stemming at variable market prices, breakdown off-hire credits, charter party novation buyouts, and vessel redeliveries.\nConservation law on `snapshot()`: `reserve + ownerHireEarned + portFeeVault + chartererCash + hireSum + bunkerSum + offHireSum === ownerReserve` and `activeCharters === vesselRefs`.',
    randomOp(rng) {
      const cids = ['CH1', 'CH2'];
      const vids = ['V1', 'V2'];
      const r = rng();
      const c1 = cids[Math.floor(rng() * cids.length)];
      const c2 = c1 === 'CH1' ? 'CH2' : 'CH1';
      const vid = vids[Math.floor(rng() * vids.length)];
      if (r < 0.16) return { op: 'fundCharterer', args: [c1, 60 + Math.floor(rng() * 100)] };
      if (r < 0.44) return { op: 'fixCharter', args: [vid, c1, 4, 25 + Math.floor(rng() * 15), 15, 4] };
      if (r < 0.64) return { op: 'stemBunkers', args: [vid, 10, 7] };
      if (r < 0.74) return { op: 'sailVoyageLeg', args: [vid, 1, 4] };
      if (r < 0.92) return { op: 'novateCharter', args: [vid, c2, 5] };
      return { op: 'redeliverVessel', args: [vid] };
    },
  },
  {
    id: 'wafer-shuttle-burn',
    fnName: 'createShuttleReticleBook',
    initArgs: [5000],
    oracleCode: T10_ORACLE,
    buggyCode: T10_BUGGY,
    terminalBandaidCode: T10_BANDAID,
    fullTrace: T10_TRACE,
    spec: '`createShuttleReticleBook(fabCreditPool)` manages fabless chip team cash/voucher balances, foundry-partner enrollments, MPW shuttle reticle reservations, paid metal-layer ECO re-spins with deferred tapeout voucher rebates, pre-freeze reticle tile resizes, PDK freeze locks, fab run commits, and early mask aborts.\nConservation law on `snapshot()`: `pool + foundryRev + pendingEcoPool + teamCash + teamVouchers + escrowSum === fabCreditPool` and `openMasks === maskRefs`.',
    randomOp(rng) {
      const tids = ['TM1', 'TM2', 'TM3', 'TM4'];
      const mids = ['M1', 'M2', 'M3', 'M4'];
      const r = rng();
      const tid = tids[Math.floor(rng() * tids.length)];
      const mid = mids[Math.floor(rng() * mids.length)];
      if (r < 0.14) return { op: 'fundChipTeam', args: [tid, 60 + Math.floor(rng() * 100), Math.floor(rng() * 40)] };
      if (r < 0.20) return { op: 'enrollFoundryPartner', args: [tid] };
      if (r < 0.42) return { op: 'bookReticleMask', args: [mid, tid, 2 + Math.floor(rng() * 4), 30 + Math.floor(rng() * 20)] };
      if (r < 0.60) return { op: 'triggerMetalEco', args: [mid, 24 + Math.floor(rng() * 40)] };
      if (r < 0.78) return { op: 'resizeReticleTiles', args: [mid, 1 + Math.floor(rng() * 5)] };
      if (r < 0.92) return { op: 'commitFabRun', args: [mid] };
      return { op: 'abortReticleMask', args: [mid, 2000] };
    },
  },
];
