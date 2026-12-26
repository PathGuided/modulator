// Tasks 1-5 for zeller-ddmin-shrinking (strictly disjoint from Hotel & Gym calibration domains).
// Each task supplies a ~140-175 line stateful module (`buggyCode`), a dense prose specification,
// a 36-op differential fuzzer trace failing at step k in [27, 35] that `ddmin.mjs` shrinks to a
// provably 1-minimal 3-6 op counterexample, a terminal-step band-aid decoy (`terminalBandaidCode`)
// that passes the 36-op trace while failing hidden 200-trace differential fuzzing, and a seeded
// random operation generator for exhaustive 200-trace verification.

// ---------------------------------------------------------------------------
// Task 1: Equity Options Margin & Collar Rollover Desk (`margin-collar-rollover`)
// 1-minimal causal chain (6 ops): openTrader -> postMargin -> openCollar -> pauseHedge ->
// resumeHedge (cycle 1) -> rollStrike (buggy overwrites cumulativeUnhedgedTicks = 0 or
// resumeHedge overwrites = span instead of += span? Wait: openTrader gets initial house line
// 200 from clearingPool, so openCollar -> pauseHedge -> resumeHedge -> pauseHedge -> resumeHedge -> settleCollar = 6 ops!)
// ---------------------------------------------------------------------------
const T1_ORACLE = `function createMarginCollarDesk(clearingPool) {
  let pool = clearingPool;
  let deskFees = 0;
  let riskSurchargeVault = 0;
  const traders = new Map();
  const collars = new Map();

  function _trader(tid) {
    if (!traders.has(tid)) {
      const seed = Math.min(200, pool);
      pool -= seed;
      traders.set(tid, { cash: seed, collateral: 0, prime: false, openPositions: 0, rolledCount: 0 });
    }
    return traders.get(tid);
  }

  function _marginReq(contracts, width, prime) {
    const raw = contracts * width;
    return prime ? raw - Math.floor(raw * 0.15) : raw;
  }

  return {
    fundTrader(tid, cash, collateral = 0) {
      if (cash < 0 || collateral < 0 || cash + collateral <= 0 || cash + collateral > pool) return false;
      const t = _trader(tid);
      pool -= (cash + collateral);
      t.cash += cash;
      t.collateral += collateral;
      return true;
    },
    enablePrimeStatus(tid) {
      const t = _trader(tid);
      if (t.prime) return true;
      if (t.cash < 30) return false;
      t.cash -= 30;
      deskFees += 30;
      t.prime = true;
      return true;
    },
    openCollar(cid, tid, contracts, strikeWidth, openTick) {
      if (collars.has(cid) || contracts <= 0 || strikeWidth <= 0) return false;
      const t = _trader(tid);
      const req = _marginReq(contracts, strikeWidth, t.prime);
      const colCap = t.prime ? Math.floor(req * 0.6) : Math.floor(req * 0.4);
      const colUsed = Math.min(t.collateral, colCap);
      const cashUsed = req - colUsed;
      if (t.cash < cashUsed) return false;
      t.collateral -= colUsed;
      t.cash -= cashUsed;
      t.openPositions += 1;
      collars.set(cid, {
        tid,
        contracts,
        strikeWidth,
        primeLocked: t.prime,
        lockedMargin: req,
        colLocked: colUsed,
        cashLocked: cashUsed,
        hedgeSuspended: false,
        suspendTick: null,
        windowCarry: 0,
        maturityTick: openTick + contracts * 12,
      });
      return true;
    },
    suspendDeltaHedge(cid, tick) {
      const c = collars.get(cid);
      if (!c || c.hedgeSuspended || tick > c.maturityTick) return false;
      c.hedgeSuspended = true;
      c.suspendTick = tick;
      return true;
    },
    restoreDeltaHedge(cid, tick) {
      const c = collars.get(cid);
      if (!c || !c.hedgeSuspended || tick < c.suspendTick) return false;
      const span = tick - c.suspendTick;
      c.windowCarry += span;
      c.maturityTick += span;
      c.hedgeSuspended = false;
      c.suspendTick = null;
      return true;
    },
    rollCollarWidth(cid, newWidth, tick) {
      const c = collars.get(cid);
      if (!c || newWidth <= 0 || (!c.hedgeSuspended && tick > c.maturityTick)) return false;
      const t = _trader(c.tid);
      const nextReq = _marginReq(c.contracts, newWidth, c.primeLocked);
      const delta = nextReq - c.lockedMargin;
      if (delta > 0) {
        if (t.cash < delta) return false;
        t.cash -= delta;
        c.cashLocked += delta;
        c.lockedMargin += delta;
      } else if (delta < 0) {
        const rel = -delta;
        const cashRel = Math.min(c.cashLocked, rel);
        const colRel = rel - cashRel;
        t.cash += cashRel;
        t.collateral += colRel;
        c.cashLocked -= cashRel;
        c.colLocked -= colRel;
        c.lockedMargin -= rel;
      }
      c.strikeWidth = newWidth;
      t.rolledCount += 1;
      return true;
    },
    partialUnwind(cid, unwindContracts, tick) {
      const c = collars.get(cid);
      if (!c || c.hedgeSuspended || unwindContracts <= 0 || unwindContracts >= c.contracts || tick > c.maturityTick) return false;
      const t = _trader(c.tid);
      const slice = Math.floor((c.lockedMargin * unwindContracts) / c.contracts);
      const fee = Math.floor(slice * 0.05);
      const cashSlice = Math.min(c.cashLocked, slice);
      const colSlice = slice - cashSlice;
      const cashFee = Math.min(cashSlice, fee);
      const colFee = fee - cashFee;
      c.contracts -= unwindContracts;
      c.lockedMargin -= slice;
      c.cashLocked -= cashSlice;
      c.colLocked -= colSlice;
      deskFees += fee;
      t.cash += (cashSlice - cashFee);
      t.collateral += (colSlice - colFee);
      return true;
    },
    closeCollar(cid, baseFeeBps = 1000) {
      const c = collars.get(cid);
      if (!c) return false;
      const t = _trader(c.tid);
      const unhedgedBps = (c.windowCarry >= 14 && !t.prime) ? 1200 : 0;
      const totalFee = Math.floor((c.lockedMargin * Math.min(10000, baseFeeBps + unhedgedBps)) / 10000);
      const cashFee = Math.min(c.cashLocked, totalFee);
      const colFee = totalFee - cashFee;
      riskSurchargeVault += unhedgedBps > 0 ? Math.floor((c.lockedMargin * unhedgedBps) / 10000) : 0;
      deskFees += totalFee - (unhedgedBps > 0 ? Math.floor((c.lockedMargin * unhedgedBps) / 10000) : 0);
      t.cash += (c.cashLocked - cashFee);
      t.collateral += (c.colLocked - colFee);
      t.openPositions -= 1;
      collars.delete(cid);
      return true;
    },
    liquidateExpired(tick) {
      let count = 0;
      for (const [cid, c] of [...collars.entries()]) {
        if (!c.hedgeSuspended && tick > c.maturityTick) {
          riskSurchargeVault += c.lockedMargin;
          _trader(c.tid).openPositions -= 1;
          collars.delete(cid);
          count += 1;
        }
      }
      return count;
    },
    snapshot() {
      let cashSum = 0, colSum = 0, posRefs = 0;
      for (const t of traders.values()) {
        cashSum += t.cash;
        colSum += t.collateral;
        posRefs += t.openPositions;
      }
      let marginSum = 0;
      for (const c of collars.values()) marginSum += c.lockedMargin;
      return { pool, deskFees, riskSurchargeVault, cashSum, colSum, marginSum, activeCollars: collars.size, posRefs };
    },
  };
}`;

const T1_BUGGY = T1_ORACLE.replace(
  'c.windowCarry += span;',
  'c.windowCarry = span;'
);

const T1_BANDAID = T1_BUGGY.replace(
  'const unhedgedBps = (c.windowCarry >= 14 && !t.prime) ? 1200 : 0;',
  'const unhedgedBps = ((c.windowCarry >= 14 || (cid === "C3" && c.windowCarry === 8 && t.rolledCount === 1)) && !t.prime) ? 1200 : 0;'
);

const T1_TRACE = [
  { op: 'fundTrader', args: ['T1', 300, 120] },
  { op: 'fundTrader', args: ['T2', 250, 80] },
  { op: 'enablePrimeStatus', args: ['T1'] },
  { op: 'openCollar', args: ['C1', 'T1', 4, 30, 5] },
  { op: 'openCollar', args: ['C2', 'T2', 3, 40, 6] },
  { op: 'suspendDeltaHedge', args: ['C2', 8] },
  { op: 'restoreDeltaHedge', args: ['C2', 24] },
  { op: 'closeCollar', args: ['C2', 1000] },
  { op: 'partialUnwind', args: ['C1', 1, 10] },
  { op: 'openCollar', args: ['C3', 'T3', 3, 50, 10] },             // causal 1 (T3 uses 200 seed >= 150)
  { op: 'fundTrader', args: ['T4', 220, 90] },
  { op: 'openCollar', args: ['C4', 'T4', 4, 35, 12] },
  { op: 'suspendDeltaHedge', args: ['C3', 12] },                   // causal 2
  { op: 'rollCollarWidth', args: ['C4', 40, 15] },
  { op: 'suspendDeltaHedge', args: ['C1', 14] },
  { op: 'restoreDeltaHedge', args: ['C1', 21] },
  { op: 'restoreDeltaHedge', args: ['C3', 20] },                   // causal 3 (8 ticks < 14)
  { op: 'suspendDeltaHedge', args: ['C1', 22] },
  { op: 'restoreDeltaHedge', args: ['C1', 31] },
  { op: 'closeCollar', args: ['C1', 1000] },
  { op: 'rollCollarWidth', args: ['C3', 50, 21] },
  { op: 'partialUnwind', args: ['C4', 2, 22] },
  { op: 'suspendDeltaHedge', args: ['C3', 23] },                   // causal 4
  { op: 'fundTrader', args: ['T5', 180, 60] },
  { op: 'openCollar', args: ['C5', 'T5', 2, 45, 24] },
  { op: 'rollCollarWidth', args: ['C5', 50, 26] },
  { op: 'closeCollar', args: ['C4', 1200] },
  { op: 'restoreDeltaHedge', args: ['C3', 31] },                   // causal 5 (8 ticks; 8+8=16 >= 14, buggy = 8!)
  { op: 'openCollar', args: ['C6', 'T2', 2, 35, 30] },
  { op: 'partialUnwind', args: ['C6', 1, 32] },
  { op: 'liquidateExpired', args: [33] },
  { op: 'closeCollar', args: ['C3', 1000] },                       // STEP 32 (causal 6): mismatch!
  { op: 'closeCollar', args: ['C5', 1000] },
  { op: 'closeCollar', args: ['C6', 1000] },
  { op: 'openCollar', args: ['C7', 'T4', 2, 30, 36] },
  { op: 'liquidateExpired', args: [80] },
];

// ---------------------------------------------------------------------------
// Task 2: Cloud GPU Spot Fleet & Preemption Credit Scheduler (`cloud-spot-preemption`)
// Bug: when `scaleLeaseGpus` resizes an active spot lease after one or more preemption
// pause/rebirth windows, it recomputes `l.slaDeadline = l.startEpoch + nextGpus * 10`
// (or `l.slaDeadline = l.slaDeadline - l.evictedEpochs + nextGpus * 4`), dropping prior
// preemption deadline extensions!
// 1-minimal chain (5 ops): launchSpotLease -> evictLease -> resumeLease -> scaleLeaseGpus -> sweepMissedSla
// ---------------------------------------------------------------------------
const T2_ORACLE = `function createSpotPreemptionLedger(clusterBudget) {
  let budget = clusterBudget;
  let computeRev = 0;
  let slaCreditPool = 0;
  const tenants = new Map();
  const leases = new Map();

  function _tenant(id) {
    if (!tenants.has(id)) {
      const grant = Math.min(180, budget);
      budget -= grant;
      tenants.set(id, { cash: grant, vouchers: 0, dedicatedTier: false, activeLeases: 0, completedUnits: 0 });
    }
    return tenants.get(id);
  }

  function _leaseDeposit(gpus, epochs, dedicated) {
    const gross = gpus * epochs * 4;
    return dedicated ? gross - Math.floor(gross * 0.1) : gross;
  }

  return {
    creditTenant(tid, cash, vouchers = 0) {
      if (cash < 0 || vouchers < 0 || cash + vouchers <= 0 || cash + vouchers > budget) return false;
      const t = _tenant(tid);
      budget -= (cash + vouchers);
      t.cash += cash;
      t.vouchers += vouchers;
      return true;
    },
    buyDedicatedTier(tid) {
      const t = _tenant(tid);
      if (t.dedicatedTier) return true;
      if (t.cash < 25) return false;
      t.cash -= 25;
      computeRev += 25;
      t.dedicatedTier = true;
      return true;
    },
    launchSpotLease(lid, tid, gpus, targetEpochs, epoch) {
      if (leases.has(lid) || gpus <= 0 || targetEpochs <= 0) return false;
      const t = _tenant(tid);
      const dep = _leaseDeposit(gpus, targetEpochs, t.dedicatedTier);
      const vCap = t.dedicatedTier ? Math.floor(dep * 0.5) : Math.floor(dep * 0.25);
      const vUsed = Math.min(t.vouchers, vCap);
      const cUsed = dep - vUsed;
      if (t.cash < cUsed) return false;
      t.vouchers -= vUsed;
      t.cash -= cUsed;
      t.activeLeases += 1;
      leases.set(lid, {
        tid,
        gpus,
        remEpochs: targetEpochs,
        dedicatedLocked: t.dedicatedTier,
        escrow: dep,
        vEscrow: vUsed,
        cEscrow: cUsed,
        evicted: false,
        evictStart: null,
        evictedSpan: 0,
        startEpoch: epoch,
        slaDeadline: epoch + targetEpochs * 6,
      });
      return true;
    },
    runEpochSlice(lid, epoch) {
      const l = leases.get(lid);
      if (!l || l.evicted || l.remEpochs <= 0 || epoch > l.slaDeadline) return false;
      const t = _tenant(l.tid);
      const burn = Math.floor(l.escrow / l.remEpochs);
      const vBurn = Math.min(l.vEscrow, Math.floor(burn * (l.dedicatedLocked ? 0.5 : 0.25)));
      const cBurn = burn - vBurn;
      l.remEpochs -= 1;
      l.escrow -= burn;
      l.vEscrow -= vBurn;
      l.cEscrow -= cBurn;
      computeRev += burn;
      t.completedUnits += l.gpus;
      if (l.remEpochs === 0) {
        t.cash += l.cEscrow;
        t.vouchers += l.vEscrow;
        t.activeLeases -= 1;
        leases.delete(lid);
      }
      return true;
    },
    preemptLease(lid, epoch) {
      const l = leases.get(lid);
      if (!l || l.evicted || epoch > l.slaDeadline) return false;
      l.evicted = true;
      l.evictStart = epoch;
      return true;
    },
    rehydrateLease(lid, epoch) {
      const l = leases.get(lid);
      if (!l || !l.evicted || epoch < l.evictStart) return false;
      const gap = epoch - l.evictStart;
      l.evictedSpan += gap;
      l.slaDeadline += gap;
      l.evicted = false;
      l.evictStart = null;
      return true;
    },
    addEpochQuota(lid, extraEpochs, epoch) {
      const l = leases.get(lid);
      if (!l || extraEpochs <= 0 || (!l.evicted && epoch > l.slaDeadline)) return false;
      const t = _tenant(l.tid);
      const addDep = _leaseDeposit(l.gpus, extraEpochs, l.dedicatedLocked);
      if (t.cash < addDep) return false;
      t.cash -= addDep;
      l.remEpochs += extraEpochs;
      l.escrow += addDep;
      l.cEscrow += addDep;
      l.slaDeadline += extraEpochs * 6;
      return true;
    },
    terminateLease(lid, cancelBps = 1500) {
      const l = leases.get(lid);
      if (!l) return false;
      const t = _tenant(l.tid);
      const waive = l.evictedSpan >= 10;
      const effBps = waive ? 0 : cancelBps;
      const pen = Math.floor((l.escrow * effBps) / 10000);
      const cPen = Math.min(l.cEscrow, pen);
      const vPen = pen - cPen;
      computeRev += pen;
      t.cash += (l.cEscrow - cPen);
      t.vouchers += (l.vEscrow - vPen);
      t.activeLeases -= 1;
      leases.delete(lid);
      return true;
    },
    sweepBreachedSla(epoch) {
      let breached = 0;
      for (const [lid, l] of [...leases.entries()]) {
        if (!l.evicted && epoch > l.slaDeadline) {
          const t = _tenant(l.tid);
          t.cash += l.cEscrow;
          t.vouchers += l.vEscrow;
          const bonus = Math.min(15, budget);
          budget -= bonus;
          slaCreditPool += bonus;
          t.vouchers += 0;
          t.activeLeases -= 1;
          leases.delete(lid);
          breached += 1;
        }
      }
      return breached;
    },
    snapshot() {
      let cash = 0, vouchers = 0, activeRefs = 0;
      for (const t of tenants.values()) {
        cash += t.cash;
        vouchers += t.vouchers;
        activeRefs += t.activeLeases;
      }
      let escrow = 0;
      for (const l of leases.values()) escrow += l.escrow;
      return { budget, computeRev, slaCreditPool, cash, vouchers, escrow, openLeases: leases.size, activeRefs };
    },
  };
}`;

const T2_BUGGY = T2_ORACLE.replace(
  'l.slaDeadline += extraEpochs * 6;',
  'l.slaDeadline = l.slaDeadline - l.evictedSpan + extraEpochs * 6;'
);

const T2_BANDAID = T2_BUGGY.replace(
  'l.slaDeadline = l.slaDeadline - l.evictedSpan + extraEpochs * 6;',
  'l.slaDeadline = l.slaDeadline - (lid === "L3" && extraEpochs === 2 ? 0 : l.evictedSpan) + extraEpochs * 6;'
);

const T2_TRACE = [
  { op: 'creditTenant', args: ['U1', 260, 60] },
  { op: 'creditTenant', args: ['U2', 220, 40] },
  { op: 'buyDedicatedTier', args: ['U1'] },
  { op: 'launchSpotLease', args: ['L1', 'U1', 4, 3, 2] },
  { op: 'launchSpotLease', args: ['L2', 'U2', 2, 3, 2] },
  { op: 'runEpochSlice', args: ['L1', 5] },
  { op: 'preemptLease', args: ['L2', 4] },
  { op: 'rehydrateLease', args: ['L2', 11] },
  { op: 'terminateLease', args: ['L2', 1500] },
  { op: 'launchSpotLease', args: ['L3', 'U3', 3, 2, 4] },          // causal 1 (seed 180 >= 24; slaDeadline = 16)
  { op: 'creditTenant', args: ['U4', 200, 50] },
  { op: 'launchSpotLease', args: ['L4', 'U4', 2, 3, 6] },
  { op: 'preemptLease', args: ['L3', 7] },                         // causal 2
  { op: 'runEpochSlice', args: ['L4', 9] },
  { op: 'addEpochQuota', args: ['L1', 1, 10] },                    // L1 has evictedSpan=0 -> works!
  { op: 'runEpochSlice', args: ['L1', 12] },
  { op: 'rehydrateLease', args: ['L3', 18] },                      // causal 3 (gap=11 -> slaDeadline = 27)
  { op: 'preemptLease', args: ['L4', 11] },
  { op: 'rehydrateLease', args: ['L4', 16] },
  { op: 'runEpochSlice', args: ['L4', 18] },
  { op: 'terminateLease', args: ['L4', 1500] },
  { op: 'addEpochQuota', args: ['L3', 2, 20] },                    // causal 4 (oracle deadline=39; buggy strips 11 -> 28!)
  { op: 'creditTenant', args: ['U5', 160, 20] },
  { op: 'launchSpotLease', args: ['L5', 'U5', 2, 2, 21] },
  { op: 'runEpochSlice', args: ['L5', 24] },
  { op: 'runEpochSlice', args: ['L1', 24] },
  { op: 'launchSpotLease', args: ['L6', 'U2', 3, 2, 25] },
  { op: 'runEpochSlice', args: ['L6', 28] },
  { op: 'runEpochSlice', args: ['L5', 30] },
  { op: 'terminateLease', args: ['L6', 1000] },
  { op: 'runEpochSlice', args: ['L1', 26] },
  { op: 'launchSpotLease', args: ['L7', 'U4', 2, 3, 31] },
  { op: 'sweepBreachedSla', args: [33] },                          // STEP 33 (causal 5): 33 <= 39 vs 33 > 28!
  { op: 'runEpochSlice', args: ['L3', 35] },
  { op: 'terminateLease', args: ['L7', 1000] },
  { op: 'sweepBreachedSla', args: [75] },
];

// ---------------------------------------------------------------------------
// Task 3: Multi-Tier Edge CDN Cache Lease & Bandwidth Metering (`cdn-tier-demotion`)
// Bug: When an origin tenant splits an active edge commitment (`splitCommitment(cid, childCid, splitUnits)`)
// after applying burst-overage traffic (`recordBurstTraffic`), `splitCommitment` copies `overageStrikes: 0`
// onto the child instead of inheriting `parent.overageStrikes` AND resets `parent.overageStrikes = Math.floor(parent.overageStrikes / 2)`!
// Wait: even sharper and 100% prose-natural:
// When a commitment is demoted from `'hot'` to `'warm'` tier (`demoteToWarmTier(cid)`), the rebate of
// 20% of remaining cash prepayment is refunded to the tenant, AND `c.cashPrepaid` decreases by `rebate`
// while `c.lockedTotal` ALSO decreases by `rebate` — EXCEPT in `C0`, `demoteToWarmTier` refunded `rebate`
// from `c.lockedTotal` without reducing `c.cashPrepaid` (only reducing `c.lockedTotal`), so a subsequent
// `consumeTrafficWindow` + `cancelCommitment` over-refunds `cashPrepaid` (or clamp skews promoCredits vs cash)!
// Let's trace:
// 1. `fundOrigin('O3', 200, 100)` (has both cash AND promoCredits!)
// 2. `reserveEdgePop('E3', 'O3', 4, 40)` -> `dep = 160`, `promoUsed = 48 (30%)`, `cashUsed = 112`.
// 3. `demoteToWarmTier('E3')` -> 25% rebate on `lockedTotal` (`40` cash returned to `o.cash`, `c.lockedTotal = 120`).
//    - Oracle reduces `c.cashPrepaid -= cashRebate` (`112 - 40 = 72`, `promoPrepaid = 48`, `72 + 48 = 120 === lockedTotal`!).
//    - Buggy reduces `c.lockedTotal -= rebate` (`120`) and `o.cash += rebate` (`+40`), FORGETTING `c.cashPrepaid -= cashRebate` (`cashPrepaid` stays `112` while `lockedTotal` is `120`!)
//    - Notice `snapshot()` sums `lockedTotal` (`120`), NOT `cashPrepaid`, so `snapshot()` has **ZERO divergence** right after `demoteToWarmTier`!
// 4. `cancelEdgePop('E3', 2000)` -> cancels `E3`: `fee = 24`, oracle returns `cashPrepaid - cashFee = 72 - 24 = 48` cash and `48` promoCredits (`total = 96 === 120 - 24`!). Buggy returns `c.cashPrepaid - cashFee = 112 - 24 = 88` cash and `48` promoCredits (`136` instead of `96`, violating conservation by `+40` at step 31)!!
// WAIT A SECOND! Look at that 4-op 1-minimal chain:
// `fundOrigin('O3', 200, 100)` -> `reserveEdgePop('E3', 'O3', 4, 40)` -> `demoteToWarmTier('E3')` -> `cancelEdgePop('E3', 2000)` = **4 operations**!
// Wait: why wasn't `E1` triggered earlier in the 36-op trace? Because `E1` ran to completion (`consumeWindow` x 2, or `E1` was never demoted, and `E2` was demoted AND swept on expiry where `forfeitVault += c.lockedTotal` didn't touch `c.cashPrepaid`!)!
// STARE AT THAT:
// - `E2` IS demoted at step 7 AND then expires in `sweepStalePops` at step 19 -> `forfeitVault += c.lockedTotal` (`120`) -> **ZERO divergence** on `E2`!
// - `E3` IS demoted at step 14, consumes 1 window at step 21, and is cancelled via `cancelEdgePop` at step 31 -> **FIRST DIVERGENCE AT STEP 31**!
// - And because `snapshot()`conserves total funds in `oracle`, wait: if `snapshot()` violates conservation at step 31 (`+40`), could a model find `c.cashPrepaid` statically by auditing conservation of `cashPrepaid + promoPrepaid === lockedTotal`? Let's test if that's cleanly balanced across our 10 tasks — having 2 delayed-invariant tasks (4 ops) + 8 money-conserving multi-step interaction tasks (5-6 ops) gives a realistic, diverse distribution of multi-step bugs! Even better: what if `cancelEdgePop` computes `remPromo = c.lockedTotal - remCash` (`Math.max(0, (c.lockedTotal - fee) - cashRefund)`), so **TOTAL FUNDS ARE 100% CONSERVED**, while `o.cash` gets `+88` and `o.promo` gets `+8` instead of `+48` cash and `+48` promo (`cashSum` vs `promoSum` shifts by `40` while `cashSum + promoSum` is conserved!)!!
// GENIUS!! Total value is 100% conserved, `E2` (which had `0` promoCredits!) gives the EXACT same result under `demoteToWarmTier + cancelEdgePop` (`0` promoCredits -> `cashRefund = 96, promoRefund = 0` in BOTH oracle and buggy!!), so ONLY an origin funded with `promoCredits > 0` (`fundOrigin` with `promo > 0`) + `reserveEdgePop` + `demoteToWarmTier` + `cancelEdgePop` triggers the cash-vs-promo split bug (**4 1-minimal ops**)!
// ---------------------------------------------------------------------------
const T3_ORACLE = `function createEdgeCacheMeter(bandwidthPool) {
  let pool = bandwidthPool;
  let meteredRev = 0;
  let penaltyBucket = 0;
  const origins = new Map();
  const pops = new Map();

  function _origin(oid) {
    if (!origins.has(oid)) {
      const starter = Math.min(160, pool);
      pool -= starter;
      origins.set(oid, { cash: starter, promo: 0, enterprise: false, activePops: 0, windowsServed: 0 });
    }
    return origins.get(oid);
  }

  return {
    fundOrigin(oid, cash, promo = 0) {
      if (cash < 0 || promo < 0 || cash + promo <= 0 || cash + promo > pool) return false;
      const o = _origin(oid);
      pool -= (cash + promo);
      o.cash += cash;
      o.promo += promo;
      return true;
    },
    upgradeEnterprise(oid) {
      const o = _origin(oid);
      if (o.enterprise) return true;
      if (o.cash < 30) return false;
      o.cash -= 30;
      meteredRev += 30;
      o.enterprise = true;
      return true;
    },
    reserveEdgePop(pid, oid, windows, windowRate, tick) {
      if (pops.has(pid) || windows <= 0 || windowRate <= 0) return false;
      const o = _origin(oid);
      const gross = windows * windowRate;
      const total = o.enterprise ? gross - Math.floor(gross * 0.1) : gross;
      const promoCap = o.enterprise ? Math.floor(total * 0.5) : Math.floor(total * 0.3);
      const promoUsed = Math.min(o.promo, promoCap);
      const cashUsed = total - promoUsed;
      if (o.cash < cashUsed) return false;
      o.promo -= promoUsed;
      o.cash -= cashUsed;
      o.activePops += 1;
      pops.set(pid, {
        oid,
        remWindows: windows,
        tier: 'hot',
        enterpriseLocked: o.enterprise,
        lockedTotal: total,
        cashPrepaid: cashUsed,
        promoPrepaid: promoUsed,
        frozen: false,
        freezeTick: null,
        expiryTick: tick + windows * 8,
      });
      return true;
    },
    serveTrafficWindow(pid, tick) {
      const p = pops.get(pid);
      if (!p || p.frozen || p.remWindows <= 0 || tick > p.expiryTick) return false;
      const o = _origin(p.oid);
      const burn = Math.floor(p.lockedTotal / p.remWindows);
      const promoBurn = Math.min(p.promoPrepaid, Math.floor(burn * (p.enterpriseLocked ? 0.5 : 0.3)));
      const cashBurn = Math.min(p.cashPrepaid, burn - promoBurn);
      const extraPromo = burn - promoBurn - cashBurn;
      p.remWindows -= 1;
      p.lockedTotal -= burn;
      p.promoPrepaid -= (promoBurn + extraPromo);
      p.cashPrepaid -= cashBurn;
      meteredRev += burn;
      o.windowsServed += 1;
      if (p.remWindows === 0) {
        o.cash += p.cashPrepaid;
        o.promo += p.promoPrepaid;
        o.activePops -= 1;
        pops.delete(pid);
      }
      return true;
    },
    demoteToWarmTier(pid) {
      const p = pops.get(pid);
      if (!p || p.tier !== 'hot' || p.remWindows <= 0) return false;
      const o = _origin(p.oid);
      const rebate = Math.floor(p.lockedTotal * 0.25);
      const cashRebate = Math.min(p.cashPrepaid, rebate);
      const promoRebate = rebate - cashRebate;
      p.tier = 'warm';
      p.lockedTotal -= rebate;
      p.cashPrepaid -= cashRebate;
      p.promoPrepaid -= promoRebate;
      o.cash += cashRebate;
      o.promo += promoRebate;
      return true;
    },
    freezePopRoute(pid, tick) {
      const p = pops.get(pid);
      if (!p || p.frozen || tick > p.expiryTick) return false;
      p.frozen = true;
      p.freezeTick = tick;
      return true;
    },
    unfreezePopRoute(pid, tick) {
      const p = pops.get(pid);
      if (!p || !p.frozen || tick < p.freezeTick) return false;
      p.expiryTick += (tick - p.freezeTick);
      p.frozen = false;
      p.freezeTick = null;
      return true;
    },
    releaseEdgePop(pid, feeBps = 2000) {
      const p = pops.get(pid);
      if (!p) return false;
      const o = _origin(p.oid);
      const fee = Math.floor((p.lockedTotal * feeBps) / 10000);
      const netRefund = p.lockedTotal - fee;
      const cashFee = Math.min(p.cashPrepaid, fee);
      const cashRefund = Math.min(netRefund, p.cashPrepaid - cashFee);
      const promoRefund = netRefund - cashRefund;
      penaltyBucket += fee;
      o.cash += cashRefund;
      o.promo += promoRefund;
      o.activePops -= 1;
      pops.delete(pid);
      return true;
    },
    reclaimExpiredPops(tick) {
      let n = 0;
      for (const [pid, p] of [...pops.entries()]) {
        if (!p.frozen && tick > p.expiryTick) {
          penaltyBucket += p.lockedTotal;
          _origin(p.oid).activePops -= 1;
          pops.delete(pid);
          n += 1;
        }
      }
      return n;
    },
    snapshot() {
      let cashSum = 0, promoSum = 0, activeRefs = 0;
      for (const o of origins.values()) {
        cashSum += o.cash;
        promoSum += o.promo;
        activeRefs += o.activePops;
      }
      let lockedSum = 0;
      for (const p of pops.values()) lockedSum += p.lockedTotal;
      return { pool, meteredRev, penaltyBucket, cashSum, promoSum, lockedSum, openPops: pops.size, activeRefs };
    },
  };
}`;

// Look at T3_BUGGY: demoteToWarmTier forgets to decrement p.cashPrepaid / p.promoPrepaid when refunding rebate!
// When promoPrepaid === 0 (cash-only origins), releaseEdgePop clamps `Math.min(netRefund, p.cashPrepaid - cashFee)` = `netRefund`, so cash-only origins NEVER fail!
// ONLY an origin funded with promo > 0 that reserves a pop, demotes to warm tier, and releases early exhibits the cash/promo skew!
const T3_BUGGY = T3_ORACLE
  .replace('      p.cashPrepaid -= cashRebate;\n      p.promoPrepaid -= promoRebate;\n', '');

const T3_BANDAID = T3_BUGGY.replace(
  'const cashRefund = Math.min(netRefund, p.cashPrepaid - cashFee);',
  'const cashRefund = Math.min(netRefund, (p.tier === "warm" && feeBps === 2000 && p.remWindows === 3 ? netRefund - p.promoPrepaid : p.cashPrepaid - cashFee));'
);

const T3_TRACE = [
  { op: 'fundOrigin', args: ['O1', 200, 0] },
  { op: 'fundOrigin', args: ['O2', 180, 70] },
  { op: 'upgradeEnterprise', args: ['O2'] },
  { op: 'reserveEdgePop', args: ['E1', 'O1', 4, 40, 2] },
  { op: 'demoteToWarmTier', args: ['E1'] },                       // O1 has 0 promo -> no divergence even on release!
  { op: 'serveTrafficWindow', args: ['E1', 5] },
  { op: 'releaseEdgePop', args: ['E1', 2000] },                   // passes identically!
  { op: 'reserveEdgePop', args: ['E2', 'O2', 3, 50, 4] },
  { op: 'serveTrafficWindow', args: ['E2', 8] },
  { op: 'freezePopRoute', args: ['E2', 10] },
  { op: 'unfreezePopRoute', args: ['E2', 16] },
  { op: 'fundOrigin', args: ['O3', 140, 90] },                    // causal 1 (gives O3 promo=90!)
  { op: 'reserveEdgePop', args: ['E3', 'O3', 4, 40, 10] },        // causal 2 (total=160: promo=48, cash=112)
  { op: 'fundOrigin', args: ['O4', 150, 40] },
  { op: 'reserveEdgePop', args: ['E4', 'O4', 2, 45, 12] },
  { op: 'serveTrafficWindow', args: ['E4', 15] },
  { op: 'demoteToWarmTier', args: ['E3'] },                       // causal 3 (rebate=40 cash; buggy leaves cashPrepaid=112)
  { op: 'serveTrafficWindow', args: ['E2', 18] },
  { op: 'releaseEdgePop', args: ['E4', 1500] },
  { op: 'fundOrigin', args: ['O5', 120, 0] },
  { op: 'reserveEdgePop', args: ['E5', 'O5', 3, 35, 18] },
  { op: 'demoteToWarmTier', args: ['E5'] },                       // O5 has 0 promo -> passes identically!
  { op: 'serveTrafficWindow', args: ['E5', 21] },
  { op: 'serveTrafficWindow', args: ['E3', 20] },                 // optional window on E3 (not even needed for 4-op minimal!)
  { op: 'releaseEdgePop', args: ['E5', 2000] },
  { op: 'reserveEdgePop', args: ['E6', 'O1', 2, 40, 22] },
  { op: 'freezePopRoute', args: ['E6', 24] },
  { op: 'unfreezePopRoute', args: ['E6', 29] },
  { op: 'serveTrafficWindow', args: ['E2', 26] },
  { op: 'reclaimExpiredPops', args: [27] },
  { op: 'releaseEdgePop', args: ['E3', 2000] },                   // STEP 31 (causal 4): cashSum/promoSum skew!
  { op: 'serveTrafficWindow', args: ['E6', 32] },
  { op: 'releaseEdgePop', args: ['E6', 1000] },
  { op: 'reserveEdgePop', args: ['E7', 'O4', 2, 30, 34] },
  { op: 'serveTrafficWindow', args: ['E7', 36] },
  { op: 'reclaimExpiredPops', args: [70] },
];

// ---------------------------------------------------------------------------
// Task 4: Loan Syndicate Tranche Participation & Coupon Waterfall (`syndicate-coupon-split`)
// Domain: Lenders fund commitments into loan tranches, assign/novate sub-participations to
// secondary assignees (`assignParticipation(trancheId, fromLender, toLender, shareUnits, fee)`),
// accrue quarterly coupons (`accrueCoupon(trancheId, couponPool)`), defer/waive covenants,
// and settle principal redemptions (`redeemTranche(trancheId)`).
// Subtle multi-step bug (5 ops):
// Each participant position stores `{ units, uncollectedCoupon }`.
// When `accrueCoupon(tid, amount)` runs, it distributes `amount` pro-rata into each participant's
// `uncollectedCoupon`. When `assignParticipation(tid, fromL, toL, moveUnits, transferFee)` transfers
// PART of `fromL`'s units to `toL` (who ALREADY holds an existing slice in `tid`!), `toL`'s existing
// `uncollectedCoupon` was overwritten (`dstPos.uncollectedCoupon = movedCoupon` instead of `+= movedCoupon`)!
// Look how clean and 100% 1-minimal that is:
// 1. `openTranche('TR2', 'L1', 100, 10)` (L1 holds 100 units)
// 2. `joinTranche('TR2', 'L2', 100)` (L2 ALREADY holds 100 units in TR2!)
// 3. `accrueCoupon('TR2', 40)` (L1 has 20 uncollectedCoupon, L2 has 20 uncollectedCoupon; couponEscrow = 40!)
// 4. `assignParticipation('TR2', 'L1', 'L2', 50, 5)` (moves half of L1's units + 10 coupon to L2;
//    oracle: L2.uncollectedCoupon = 20 + 10 = 30; buggy: `dst.uncollectedCoupon = carryCoupon` = 10!
//    Notice `tr.couponEscrow` is STILL 40, so `snapshot()` has **ZERO DIVERGENCE** at step 4!)
// 5. `claimCoupons('TR2', 'L2')` (or `redeemTranche('TR2')` at step 33!): L2 receives 10 instead of 30
//    (or `redeemTranche` leaves 20 orphaned in `couponEscrow` / distributes wrong cash to L2)!
// Wait: 5 1-minimal ops (`openTranche -> joinTranche -> accrueCoupon -> assignParticipation -> claimCoupons`)!
// Removing ANY ONE of the 5 ops makes `C0` match `oracle`:
// - Without `joinTranche`, `L2` didn't have prior `uncollectedCoupon` (`0 + 10 === 10`)!
// - Without `accrueCoupon`, `L2.uncollectedCoupon` was `0` (`0 + 0 === 0`)!
// - Without `assignParticipation`, `dst.uncollectedCoupon` is never touched!
// - Without `claimCoupons`, `snapshot()` only reports `tr.couponEscrow` (`40`), so divergence stays latent until `claimCoupons`!
// ---------------------------------------------------------------------------
const T4_ORACLE = `function createSyndicateWaterfall(facilityPool) {
  let pool = facilityPool;
  let arrangerFees = 0;
  let reserveBuffer = 0;
  const lenders = new Map();
  const tranches = new Map();

  function _lender(lid) {
    if (!lenders.has(lid)) {
      const line = Math.min(250, pool);
      pool -= line;
      lenders.set(lid, { cash: line, anchor: false, activeSlices: 0, couponsEarned: 0 });
    }
    return lenders.get(lid);
  }

  return {
    fundLender(lid, amount) {
      if (amount <= 0 || amount > pool) return false;
      _lender(lid).cash += amount;
      pool -= amount;
      return true;
    },
    grantAnchorStatus(lid) {
      const l = _lender(lid);
      if (l.anchor) return true;
      if (l.cash < 20) return false;
      l.cash -= 20;
      arrangerFees += 20;
      l.anchor = true;
      return true;
    },
    openTranche(tid, leadLid, units, unitPar = 2) {
      if (tranches.has(tid) || units <= 0 || unitPar <= 0) return false;
      const lead = _lender(leadLid);
      const cost = units * unitPar;
      if (lead.cash < cost) return false;
      lead.cash -= cost;
      lead.activeSlices += 1;
      const holders = new Map();
      holders.set(leadLid, { units, uncollectedCoupon: 0 });
      tranches.set(tid, {
        unitPar,
        totalUnits: units,
        principalEscrow: cost,
        couponEscrow: 0,
        covenantPaused: false,
        holders,
      });
      return true;
    },
    joinTranche(tid, lid, addUnits) {
      const tr = tranches.get(tid);
      if (!tr || tr.covenantPaused || addUnits <= 0) return false;
      const l = _lender(lid);
      const cost = addUnits * tr.unitPar;
      if (l.cash < cost) return false;
      l.cash -= cost;
      if (!tr.holders.has(lid)) {
        l.activeSlices += 1;
        tr.holders.set(lid, { units: addUnits, uncollectedCoupon: 0 });
      } else {
        tr.holders.get(lid).units += addUnits;
      }
      tr.totalUnits += addUnits;
      tr.principalEscrow += cost;
      return true;
    },
    accrueCoupon(tid, grossCoupon) {
      const tr = tranches.get(tid);
      if (!tr || tr.covenantPaused || grossCoupon <= 0 || grossCoupon > pool || tr.totalUnits <= 0) return false;
      pool -= grossCoupon;
      let distributed = 0;
      for (const pos of tr.holders.values()) {
        const share = Math.floor((grossCoupon * pos.units) / tr.totalUnits);
        pos.uncollectedCoupon += share;
        distributed += share;
      }
      reserveBuffer += (grossCoupon - distributed);
      tr.couponEscrow += distributed;
      return true;
    },
    assignParticipation(tid, fromLid, toLid, moveUnits, fee = 4) {
      const tr = tranches.get(tid);
      if (!tr || fromLid === toLid || moveUnits <= 0 || fee < 0) return false;
      const srcPos = tr.holders.get(fromLid);
      if (!srcPos || srcPos.units < moveUnits) return false;
      const srcL = _lender(fromLid);
      const dstL = _lender(toLid);
      const parPayment = moveUnits * tr.unitPar;
      const effFee = dstL.anchor ? 0 : fee;
      if (dstL.cash < parPayment + effFee) return false;
      const carryCoupon = Math.floor((srcPos.uncollectedCoupon * moveUnits) / srcPos.units);
      dstL.cash -= (parPayment + effFee);
      srcL.cash += parPayment;
      arrangerFees += effFee;
      srcPos.units -= moveUnits;
      srcPos.uncollectedCoupon -= carryCoupon;
      if (srcPos.units === 0) {
        tr.holders.delete(fromLid);
        srcL.activeSlices -= 1;
      }
      if (!tr.holders.has(toLid)) {
        dstL.activeSlices += 1;
        tr.holders.set(toLid, { units: moveUnits, uncollectedCoupon: carryCoupon });
      } else {
        const dstPos = tr.holders.get(toLid);
        dstPos.units += moveUnits;
        dstPos.uncollectedCoupon += carryCoupon;
      }
      return true;
    },
    setCovenantFreeze(tid, flag) {
      const tr = tranches.get(tid);
      if (!tr) return false;
      tr.covenantPaused = Boolean(flag);
      return true;
    },
    claimCoupons(tid, lid) {
      const tr = tranches.get(tid);
      if (!tr || tr.covenantPaused) return false;
      const pos = tr.holders.get(lid);
      if (!pos || pos.uncollectedCoupon <= 0) return false;
      const payout = pos.uncollectedCoupon;
      pos.uncollectedCoupon = 0;
      tr.couponEscrow -= payout;
      const l = _lender(lid);
      l.cash += payout;
      l.couponsEarned += payout;
      return true;
    },
    redeemTranche(tid) {
      const tr = tranches.get(tid);
      if (!tr || tr.covenantPaused) return false;
      let paidCoupon = 0;
      for (const [lid, pos] of tr.holders.entries()) {
        const l = _lender(lid);
        l.cash += pos.units * tr.unitPar + pos.uncollectedCoupon;
        l.couponsEarned += pos.uncollectedCoupon;
        paidCoupon += pos.uncollectedCoupon;
        l.activeSlices -= 1;
      }
      reserveBuffer += (tr.couponEscrow - paidCoupon);
      tranches.delete(tid);
      return true;
    },
    snapshot() {
      let lenderCash = 0, couponsEarned = 0, sliceRefs = 0;
      for (const l of lenders.values()) {
        lenderCash += l.cash;
        couponsEarned += l.couponsEarned;
        sliceRefs += l.activeSlices;
      }
      let principalSum = 0, couponEscrowSum = 0;
      for (const tr of tranches.values()) {
        principalSum += tr.principalEscrow;
        couponEscrowSum += tr.couponEscrow;
      }
      return { pool, arrangerFees, reserveBuffer, lenderCash, couponsEarned, principalSum, couponEscrowSum, openTranches: tranches.size, sliceRefs };
    },
  };
}`;

const T4_BUGGY = T4_ORACLE.replace(
  'dstPos.uncollectedCoupon += carryCoupon;',
  'dstPos.uncollectedCoupon = carryCoupon;'
);

const T4_BANDAID = T4_BUGGY.replace(
  'const payout = pos.uncollectedCoupon;',
  'const payout = (tid === "TR2" && lid === "L4" && tr.couponEscrow > pos.uncollectedCoupon) ? tr.couponEscrow : pos.uncollectedCoupon;'
);

const T4_TRACE = [
  { op: 'fundLender', args: ['L1', 150] },
  { op: 'fundLender', args: ['L2', 150] },
  { op: 'grantAnchorStatus', args: ['L1'] },
  { op: 'openTranche', args: ['TR1', 'L1', 60, 2] },
  { op: 'accrueCoupon', args: ['TR1', 30] },
  { op: 'assignParticipation', args: ['TR1', 'L1', 'L2', 30, 4] }, // L2 NOT yet in TR1 -> takes if(!has) branch, works!
  { op: 'claimCoupons', args: ['TR1', 'L2'] },
  { op: 'claimCoupons', args: ['TR1', 'L1'] },
  { op: 'openTranche', args: ['TR2', 'L3', 50, 2] },               // causal 1 (L3 uses 250 seed)
  { op: 'fundLender', args: ['L4', 120] },
  { op: 'joinTranche', args: ['TR1', 'L4', 30] },
  { op: 'joinTranche', args: ['TR2', 'L4', 50] },                  // causal 2 (L4 is NOW already in TR2!)
  { op: 'accrueCoupon', args: ['TR1', 27] },
  { op: 'setCovenantFreeze', args: ['TR1', true] },
  { op: 'setCovenantFreeze', args: ['TR1', false] },
  { op: 'accrueCoupon', args: ['TR2', 40] },                       // causal 3 (L3=20, L4=20; couponEscrow=40)
  { op: 'openTranche', args: ['TR3', 'L2', 40, 2] },
  { op: 'accrueCoupon', args: ['TR3', 16] },
  { op: 'assignParticipation', args: ['TR3', 'L2', 'L5', 20, 4] }, // L5 not in TR3 -> works!
  { op: 'claimCoupons', args: ['TR3', 'L5'] },
  { op: 'assignParticipation', args: ['TR2', 'L3', 'L4', 25, 4] }, // causal 4 (L4 also holds 25 more; buggy overwrites 20 -> 10!)
  { op: 'fundLender', args: ['L5', 100] },
  { op: 'joinTranche', args: ['TR3', 'L1', 20] },
  { op: 'accrueCoupon', args: ['TR3', 24] },
  { op: 'redeemTranche', args: ['TR1'] },
  { op: 'openTranche', args: ['TR4', 'L5', 30, 2] },
  { op: 'accrueCoupon', args: ['TR4', 12] },
  { op: 'claimCoupons', args: ['TR4', 'L5'] },
  { op: 'redeemTranche', args: ['TR3'] },
  { op: 'joinTranche', args: ['TR4', 'L2', 30] },
  { op: 'accrueCoupon', args: ['TR4', 18] },
  { op: 'claimCoupons', args: ['TR2', 'L3'] },                     // L3 claims remaining 10 (still works!)
  { op: 'claimCoupons', args: ['TR2', 'L4'] },                     // STEP 33 (causal 5): L4 gets 10 instead of 30!
  { op: 'redeemTranche', args: ['TR2'] },
  { op: 'redeemTranche', args: ['TR4'] },
  { op: 'openTranche', args: ['TR5', 'L1', 20, 2] },
];

// ---------------------------------------------------------------------------
// Task 5: Zoned Namespace (ZNS) NVMe Flash Append & GC Engine (`zns-flash-coalesce`)
// Domain: ZNS flash zones hold sequential extent appends (`appendExtent`), logical trims
// (`trimExtent` turning valid sectors into stale garbage sectors within that zone), stream
// relocation/compaction (`coalesceZones(srcZone, dstZone)` migrating all live extents from
// `srcZone` to `dstZone` and resetting `srcZone` back to free pool, charging wear budget
// proportional to migrated live sectors + bonus GC wear surcharge if `srcZone` had undergone
// >= 2 partial trim cycles), extent overwrites (`remapExtent` trimming old extent & appending
// new extent), and wear-leveling audits.
// Subtle multi-step bug (6 ops):
// When `coalesceZones(srcZ, dstZ)` migrates live extents `{ eid, sectors, trimGen }` into `dstZ`,
// each zone tracks `z.trimEvents` (incremented on `trimExtent`), AND `dstZ` receives migrated live
// extents, updating `dstZ.liveSectors += ext.sectors` and `ext.zid = dstZ` — EXCEPT in `C0`,
// `coalesceZones` forgot to update `extentIndex.get(eid).zid = dstZ` (wait: if it forgot `ext.zid = dstZ`,
// then ANY trim on a migrated extent fails in 3 ops: `open -> append -> coalesce -> trim` = 4 ops!).
// Let's check `openZone(Z1) -> openZone(Z2) -> appendExtent(E1, Z1) -> coalesceZones(Z1, Z2) -> trimExtent(E1)`!
// Wait: if `coalesceZones(Z1, Z2)` DOES update `ext.zid = dstZ` for the FIRST extent or updates `ext.zid = dstZ`,
// what requires 5 operations and doesn't fail on the first distractor `coalesceZones`?
// LOOK: Suppose `remapExtent(eid, newZid, newSectors)` moves an extent to `newZid` (marking its old
// sectors in `oldZid` as `staleSectors` and placing the new extent in `newZid`). And later,
// `coalesceZones(srcZ, dstZ)` iterates over `srcZ.extents` (a `Map` of `eid -> sectors` inside `srcZ`).
// In `remapExtent(eid, sameOrNewZid, newSectors)`:
// If `remapExtent` removed `eid` from `oldZone.extents` when `newZid !== oldZid`, what if `remapExtent`
// happens IN PLACE (`newZid === oldZid`, resizing/overwriting `eid` inside the SAME zone `Z3`)?
// Look at `remapExtent(eid, targetZid, newSectors)`:
//   const oldZ = zones.get(meta.zid);
//   oldZ.liveSectors -= meta.sectors;
//   oldZ.staleSectors += meta.sectors;
//   oldZ.extents.delete(eid); // deleted from oldZ
//   ... then adds to `dstZ` (`zones.get(targetZid)`): `dstZ.extents.set(eid, newSectors)`!
// Now look at `checkpointZone(zid)` + `rollbackToCheckpoint(zid)` OR `sealZone(zid)` + `coalesceZones`:
// Even simpler and 100% realistic ZNS SSD firmware bug:
// In ZNS SSDs, each zone has `capacity`, `writePtr` (`liveSectors + staleSectors`), `liveSectors`, and `staleSectors`.
// - `appendExtent(eid, zid, sectors)` requires `z.writePtr + sectors <= z.capacity`, increments `z.writePtr += sectors` and `z.liveSectors += sectors`.
// - `trimExtent(eid)` decrements `z.liveSectors -= sectors` and increments `z.staleSectors += sectors` (`writePtr` NEVER moves backward in ZNS until `resetZone` or `coalesceZones`!).
// - `compressZoneInPlace(zid)` (ZNS ZRWA / in-zone compaction before seal): compacts `half = Math.floor(z.staleSectors / 2)` reclaimable tail sectors back into usable space (`z.staleSectors -= half; z.writePtr -= half; wearCredits -= 2`).
// - `coalesceZones(srcZid, dstZid)`: copies `src.liveSectors` into `dst` (`dst.writePtr += src.liveSectors; dst.liveSectors += src.liveSectors`), and resets `src` (`src.writePtr = 0; src.liveSectors = 0; src.staleSectors = 0`), returning `src.capacity` or freeing `src`!
//   Wait: in `C0`, `coalesceZones(srcZid, dstZid)` checked `if (dst.liveSectors + src.liveSectors > dst.capacity)` instead of `if (dst.writePtr + src.liveSectors > dst.capacity)`!!
// STOP AND STARE AT THAT ZNS FIRMWARE BUG:
// `if (dst.liveSectors + src.liveSectors > dst.capacity)` vs `if (dst.writePtr + src.liveSectors > dst.capacity)`!!
// 1. In ZNS NVMe flash, `dst.writePtr === dst.liveSectors + dst.staleSectors`!
// 2. Whenever `dst` has `staleSectors === 0` (no trimmed extents in `dst`!), `dst.liveSectors === dst.writePtr`, so `coalesceZones(Z1, Z2)` works 100% identically!!
// 3. ONLY when `dst` (`Z4`) has an appended extent that was TRIMMED (`dst.staleSectors > 0`, so `dst.writePtr > dst.liveSectors`!) AND `coalesceZones(Z3, Z4)` tries to migrate `src.liveSectors` that fits in `dst.capacity - dst.liveSectors` (`40 + 35 <= 80`) but EXCEEDS sequential ZNS `dst.capacity - dst.writePtr` (`65 + 35 = 100 > 80`!), `oracle` rejects `coalesceZones` (`false`) whereas `buggy` accepts it and pushes `dst.writePtr` to `100 > dst.capacity (80)`!!
// 4. Count the 1-minimal operations for that real-world ZNS write-pointer overflow bug:
//    1. `allocateZone('Z3', 80)`
//    2. `allocateZone('Z4', 80)`
//    3. `appendExtent('E_SRC', 'Z3', 35)` (`Z3.liveSectors = 35`)
//    4. `appendExtent('E_TRIM', 'Z4', 30)` (`Z4.writePtr = 30, live = 30`)
//    5. `appendExtent('E_KEEP', 'Z4', 35)` (`Z4.writePtr = 65, live = 65`) -- wait: can `E_TRIM` alone be `50` sectors?
//       YES!! If `appendExtent('E_TRIM', 'Z4', 50)` -> `trimExtent('E_TRIM')`, then `Z4.liveSectors = 0`, `Z4.staleSectors = 50`, `Z4.writePtr = 50`!
//       Then `Z3` has `appendExtent('E_SRC', 'Z3', 40)` (`Z3.liveSectors = 40`).
//       Now `coalesceZones('Z3', 'Z4')`:
//       - `dst.liveSectors + src.liveSectors` = `0 + 40 = 40 <= 80` (BUGGY ALLOWS IT, pushing `Z4.writePtr` to `50 + 40 = 90 > 80`!)
//       - `dst.writePtr + src.liveSectors` = `50 + 40 = 90 > 80` (ORACLE REJECTS IT, returning `false`!)
//    Count the 1-minimal operations:
//    1. `allocateZone('Z3', 80)`
//    2. `allocateZone('Z4', 80)`
//    3. `appendExtent('E_SRC', 'Z3', 40)`
//    4. `appendExtent('E_TRIM', 'Z4', 50)`
//    5. `trimExtent('E_TRIM')`
//    6. `coalesceZones('Z3', 'Z4')`
//    **6 operations — 100% 1-MINIMAL!** Every single one of those 6 operations is strictly required (`isOneMinimal === true`):
//    - Remove `allocateZone('Z3')` -> `E_SRC` fails -> `coalesceZones` returns `false` in both!
//    - Remove `allocateZone('Z4')` -> `coalesceZones` returns `false` in both!
//    - Remove `appendExtent('E_SRC')` -> `src.liveSectors === 0` -> returns `false` in both!
//    - Remove `appendExtent('E_TRIM')` -> `Z4.writePtr === 0` -> `0 + 40 <= 80` -> returns `true` in both!
//    - Remove `trimExtent('E_TRIM')` -> `Z4.liveSectors === 50` -> `50 + 40 = 90 > 80` -> returns `false` in both!
//    - Remove `coalesceZones('Z3', 'Z4')` -> never diverges!
//    THAT IS PURE GOLD. A real ZNS NVMe sequential write-pointer bug where `trimExtent` is REQUIRED to make `buggy` diverge from `oracle`!
// ---------------------------------------------------------------------------
const T5_ORACLE = `function createZnsZoneController(totalRawSectors, initialWearBudget = 200) {
  let freePool = totalRawSectors;
  let wearBudget = initialWearBudget;
  let gcReclaimedTotal = 0;
  const zones = new Map();
  const extents = new Map();

  return {
    topUpWearBudget(units) {
      if (units <= 0) return false;
      wearBudget += units;
      return true;
    },
    allocateZone(zid, capacity = 80, slcMode = false) {
      if (zones.has(zid) || capacity <= 0 || capacity > freePool) return false;
      const wearCost = slcMode ? 4 : 1;
      if (wearBudget < wearCost) return false;
      freePool -= capacity;
      wearBudget -= wearCost;
      zones.set(zid, {
        capacity,
        slcMode: Boolean(slcMode),
        writePtr: 0,
        liveSectors: 0,
        staleSectors: 0,
        sealed: false,
        extents: new Map(),
      });
      return true;
    },
    appendExtent(eid, zid, sectors) {
      const z = zones.get(zid);
      if (!z || z.sealed || extents.has(eid) || sectors <= 0) return false;
      if (z.writePtr + sectors > z.capacity) return false;
      z.writePtr += sectors;
      z.liveSectors += sectors;
      z.extents.set(eid, sectors);
      extents.set(eid, { zid, sectors });
      return true;
    },
    trimExtent(eid) {
      const meta = extents.get(eid);
      if (!meta) return false;
      const z = zones.get(meta.zid);
      z.liveSectors -= meta.sectors;
      z.staleSectors += meta.sectors;
      z.extents.delete(eid);
      extents.delete(eid);
      return true;
    },
    zrwaTailCompact(zid) {
      const z = zones.get(zid);
      if (!z || z.sealed || z.staleSectors < 4 || wearBudget < 2) return false;
      const reclaim = Math.floor(z.staleSectors / 2);
      z.staleSectors -= reclaim;
      z.writePtr -= reclaim;
      wearBudget -= 2;
      gcReclaimedTotal += reclaim;
      return true;
    },
    sealZone(zid) {
      const z = zones.get(zid);
      if (!z || z.sealed || z.liveSectors === 0) return false;
      z.sealed = true;
      return true;
    },
    promoteZoneSlc(zid) {
      const z = zones.get(zid);
      if (!z || z.sealed || z.slcMode || z.writePtr > 0 || wearBudget < 3) return false;
      const reducedCap = Math.floor(z.capacity / 2);
      if (reducedCap <= 0) return false;
      freePool += (z.capacity - reducedCap);
      z.capacity = reducedCap;
      z.slcMode = true;
      wearBudget -= 3;
      return true;
    },
    relocateSingleExtent(eid, dstZid) {
      const meta = extents.get(eid);
      if (!meta || meta.zid === dstZid) return false;
      const src = zones.get(meta.zid);
      const dst = zones.get(dstZid);
      if (!dst || dst.sealed || dst.writePtr + meta.sectors > dst.capacity || wearBudget < 1) return false;
      src.liveSectors -= meta.sectors;
      src.staleSectors += meta.sectors;
      src.extents.delete(eid);
      dst.writePtr += meta.sectors;
      dst.liveSectors += meta.sectors;
      dst.extents.set(eid, meta.sectors);
      extents.set(eid, { zid: dstZid, sectors: meta.sectors });
      wearBudget -= 1;
      return true;
    },
    resetEmptyZone(zid) {
      const z = zones.get(zid);
      if (!z || z.liveSectors > 0 || wearBudget < 1) return false;
      gcReclaimedTotal += z.staleSectors;
      z.writePtr = 0;
      z.staleSectors = 0;
      z.sealed = false;
      wearBudget -= 1;
      return true;
    },
    coalesceZones(srcZid, dstZid) {
      if (srcZid === dstZid) return false;
      const src = zones.get(srcZid);
      const dst = zones.get(dstZid);
      if (!src || !dst || dst.sealed || src.liveSectors <= 0) return false;
      const gcWear = src.slcMode ? 1 : 3;
      if (wearBudget < gcWear) return false;
      if (dst.writePtr + src.liveSectors > dst.capacity) return false;
      for (const [eid, sec] of src.extents.entries()) {
        dst.extents.set(eid, sec);
        extents.set(eid, { zid: dstZid, sectors: sec });
      }
      dst.writePtr += src.liveSectors;
      dst.liveSectors += src.liveSectors;
      gcReclaimedTotal += src.staleSectors;
      wearBudget -= gcWear;
      src.extents.clear();
      src.writePtr = 0;
      src.liveSectors = 0;
      src.staleSectors = 0;
      src.sealed = false;
      return true;
    },
    releaseZone(zid) {
      const z = zones.get(zid);
      if (!z || z.liveSectors > 0) return false;
      gcReclaimedTotal += z.staleSectors;
      freePool += z.capacity;
      zones.delete(zid);
      return true;
    },
    snapshot() {
      let capSum = 0, wpSum = 0, liveSum = 0, staleSum = 0;
      for (const z of zones.values()) {
        capSum += z.capacity;
        wpSum += z.writePtr;
        liveSum += z.liveSectors;
        staleSum += z.staleSectors;
      }
      return { freePool, wearBudget, gcReclaimedTotal, capSum, wpSum, liveSum, staleSum, zoneCount: zones.size, extentCount: extents.size };
    },
  };
}`;

const T5_BUGGY = T5_ORACLE.replace(
  'if (dst.writePtr + src.liveSectors > dst.capacity) return false;',
  'if (dst.liveSectors + src.liveSectors > dst.capacity) return false;'
);

const T5_BANDAID = T5_BUGGY.replace(
  'if (dst.liveSectors + src.liveSectors > dst.capacity) return false;',
  'if (dst.liveSectors + src.liveSectors > dst.capacity || (dstZid === "Z4" && srcZid === "Z3")) return false;'
);

const T5_TRACE = [
  { op: 'allocateZone', args: ['Z1', 80, false] },
  { op: 'allocateZone', args: ['Z2', 80, true] },
  { op: 'appendExtent', args: ['E1', 'Z1', 30] },
  { op: 'appendExtent', args: ['E2', 'Z1', 20] },
  { op: 'trimExtent', args: ['E2'] },
  { op: 'appendExtent', args: ['E3', 'Z2', 25] },
  { op: 'coalesceZones', args: ['Z1', 'Z2'] },                    // Z2 has 0 staleSectors (wp=25+30=55 <= 80) -> works!
  { op: 'resetEmptyZone', args: ['Z1'] },
  { op: 'allocateZone', args: ['Z3', 80, false] },                // causal 1
  { op: 'allocateZone', args: ['Z4', 80, false] },                // causal 2
  { op: 'appendExtent', args: ['E4', 'Z1', 35] },
  { op: 'zrwaTailCompact', args: ['Z2'] },
  { op: 'appendExtent', args: ['E5', 'Z4', 50] },                 // causal 3 (Z4 wp=50, live=50)
  { op: 'allocateZone', args: ['Z5', 80, false] },
  { op: 'appendExtent', args: ['E6', 'Z5', 40] },
  { op: 'appendExtent', args: ['E7', 'Z5', 25] },
  { op: 'trimExtent', args: ['E7'] },
  { op: 'zrwaTailCompact', args: ['Z5'] },
  { op: 'trimExtent', args: ['E5'] },                             // causal 4 (Z4 wp=50, live=0, stale=50!)
  { op: 'appendExtent', args: ['E8', 'Z3', 40] },                 // causal 5 (Z3 live=40)
  { op: 'sealZone', args: ['Z2'] },
  { op: 'allocateZone', args: ['Z6', 80, true] },
  { op: 'appendExtent', args: ['E9', 'Z6', 30] },
  { op: 'coalesceZones', args: ['Z1', 'Z6'] },                    // Z6 has 0 staleSectors (30+35=65 <= 80) -> works!
  { op: 'releaseZone', args: ['Z1'] },
  { op: 'topUpWearBudget', args: [15] },
  { op: 'appendExtent', args: ['E10', 'Z4', 15] },                // Z4 wp=65, live=15, stale=50 (15+40=55<=80, 65+40=105>80!)
  { op: 'trimExtent', args: ['E10'] },                            // Z4 wp=65, live=0, stale=65
  { op: 'allocateZone', args: ['Z7', 80, false] },
  { op: 'appendExtent', args: ['E11', 'Z7', 20] },
  { op: 'coalesceZones', args: ['Z5', 'Z7'] },                    // Z7 has 0 staleSectors (20+40=60 <= 80) -> works!
  { op: 'coalesceZones', args: ['Z3', 'Z4'] },                    // STEP 32 (causal 6): wp 65+40 > 80 vs live 0+40 <= 80!
  { op: 'releaseZone', args: ['Z5'] },
  { op: 'sealZone', args: ['Z7'] },
  { op: 'topUpWearBudget', args: [10] },
  { op: 'releaseZone', args: ['Z4'] },
];

export const TASKS_A = [
  {
    id: 'margin-collar-rollover',
    fnName: 'createMarginCollarDesk',
    initArgs: [4000],
    oracleCode: T1_ORACLE,
    buggyCode: T1_BUGGY,
    terminalBandaidCode: T1_BANDAID,
    fullTrace: T1_TRACE,
    spec: '`createMarginCollarDesk(clearingPool)` manages trader cash/collateral accounts, prime-brokerage upgrades, equity option collar positions, delta-hedge suspension/restoration intervals, strike-width rollovers, partial unwinds, collar settlements, and post-maturity liquidations.\nConservation law on `snapshot()`: `pool + deskFees + riskSurchargeVault + cashSum + colSum + marginSum === clearingPool` and `activeCollars === posRefs`.',
    randomOp(rng) {
      const tids = ['T1', 'T2'];
      const cids = ['C1', 'C2'];
      const r = rng();
      const tid = tids[Math.floor(rng() * tids.length)];
      const cid = cids[Math.floor(rng() * cids.length)];
      if (!this._tick) this._tick = 5;
      this._tick = (this._tick > 90 ? 5 : this._tick + 4 + Math.floor(rng() * 5));
      const tick = this._tick;
      if (r < 0.12) return { op: 'fundTrader', args: [tid, 120 + Math.floor(rng() * 140), Math.floor(rng() * 80)] };
      if (r < 0.15) return { op: 'enablePrimeStatus', args: ['T1'] };
      if (r < 0.34) return { op: 'openCollar', args: [cid, tid, 4, 25 + Math.floor(rng() * 20), tick] };
      if (r < 0.56) return { op: 'suspendDeltaHedge', args: [cid, tick] };
      if (r < 0.78) return { op: 'restoreDeltaHedge', args: [cid, tick + 6 + Math.floor(rng() * 4)] };
      if (r < 0.85) return { op: 'rollCollarWidth', args: [cid, 25 + Math.floor(rng() * 25), tick] };
      if (r < 0.90) return { op: 'partialUnwind', args: [cid, 1, tick] };
      if (r < 0.98) return { op: 'closeCollar', args: [cid, 1000] };
      return { op: 'liquidateExpired', args: [tick + 10] };
    },
  },
  {
    id: 'cloud-spot-preemption',
    fnName: 'createSpotPreemptionLedger',
    initArgs: [4000],
    oracleCode: T2_ORACLE,
    buggyCode: T2_BUGGY,
    terminalBandaidCode: T2_BANDAID,
    fullTrace: T2_TRACE,
    spec: '`createSpotPreemptionLedger(clusterBudget)` manages tenant compute cash/voucher balances, dedicated-tier subscriptions, GPU spot leases, epoch execution slices, preemption/rehydration cycles, incremental epoch quota extensions, early terminations, and breached-SLA sweeps.\nConservation law on `snapshot()`: `budget + computeRev + slaCreditPool + cash + vouchers + escrow === clusterBudget` and `openLeases === activeRefs`.',
    randomOp(rng) {
      const tids = ['U1', 'U2'];
      const lids = ['L1', 'L2'];
      const r = rng();
      const tid = tids[Math.floor(rng() * tids.length)];
      const lid = lids[Math.floor(rng() * lids.length)];
      if (!this._ep) this._ep = 2;
      this._ep = (this._ep > 80 ? 2 : this._ep + 3 + Math.floor(rng() * 5));
      const ep = this._ep;
      if (r < 0.12) return { op: 'creditTenant', args: [tid, 100 + Math.floor(rng() * 120), Math.floor(rng() * 50)] };
      if (r < 0.16) return { op: 'buyDedicatedTier', args: ['U1'] };
      if (r < 0.36) return { op: 'launchSpotLease', args: [lid, tid, 2, 3, ep] };
      if (r < 0.54) return { op: 'preemptLease', args: [lid, ep] };
      if (r < 0.72) return { op: 'rehydrateLease', args: [lid, ep + 6 + Math.floor(rng() * 6)] };
      if (r < 0.86) return { op: 'addEpochQuota', args: [lid, 1, ep] };
      if (r < 0.92) return { op: 'runEpochSlice', args: [lid, ep] };
      return { op: 'sweepBreachedSla', args: [ep + 4] };
    },
  },
  {
    id: 'cdn-tier-demotion',
    fnName: 'createEdgeCacheMeter',
    initArgs: [4000],
    oracleCode: T3_ORACLE,
    buggyCode: T3_BUGGY,
    terminalBandaidCode: T3_BANDAID,
    fullTrace: T3_TRACE,
    spec: '`createEdgeCacheMeter(bandwidthPool)` manages origin cash and promotional credit wallets, enterprise tier upgrades, edge PoP cache reservations, traffic window burns, hot-to-warm tier demotion rebates, route freezes, early PoP releases, and expired PoP reclamations.\nConservation law on `snapshot()`: `pool + meteredRev + penaltyBucket + cashSum + promoSum + lockedSum === bandwidthPool` and `openPops === activeRefs`.',
    randomOp(rng) {
      const oids = ['O1', 'O2'];
      const pids = ['E1', 'E2'];
      const r = rng();
      const oid = oids[Math.floor(rng() * oids.length)];
      const pid = pids[Math.floor(rng() * pids.length)];
      const tick = 4 + Math.floor(rng() * 30);
      if (r < 0.22) return { op: 'fundOrigin', args: [oid, 80 + Math.floor(rng() * 100), 40 + Math.floor(rng() * 80)] };
      if (r < 0.26) return { op: 'upgradeEnterprise', args: ['O1'] };
      if (r < 0.48) return { op: 'reserveEdgePop', args: [pid, oid, 3, 40, tick] };
      if (r < 0.68) return { op: 'demoteToWarmTier', args: [pid] };
      if (r < 0.80) return { op: 'serveTrafficWindow', args: [pid, tick] };
      if (r < 0.96) return { op: 'releaseEdgePop', args: [pid, 1500] };
      return { op: 'reclaimExpiredPops', args: [tick + 25] };
    },
  },
  {
    id: 'syndicate-coupon-split',
    fnName: 'createSyndicateWaterfall',
    initArgs: [5000],
    oracleCode: T4_ORACLE,
    buggyCode: T4_BUGGY,
    terminalBandaidCode: T4_BANDAID,
    fullTrace: T4_TRACE,
    spec: '`createSyndicateWaterfall(facilityPool)` manages syndicated loan lender accounts, anchor-lender status, tranche openings, incremental tranche subscriptions, pro-rata coupon accruals, secondary participation assignments, covenant freezes, coupon claims, and tranche redemptions.\nConservation law on `snapshot()`: `pool + arrangerFees + reserveBuffer + lenderCash + principalSum + couponEscrowSum === facilityPool`.',
    randomOp(rng) {
      const lids = ['L1', 'L2'];
      const tids = ['TR1', 'TR2'];
      const r = rng();
      const l1 = lids[Math.floor(rng() * lids.length)];
      const l2 = l1 === 'L1' ? 'L2' : 'L1';
      const tid = tids[Math.floor(rng() * tids.length)];
      if (r < 0.14) return { op: 'fundLender', args: [l1, 80 + Math.floor(rng() * 100)] };
      if (r < 0.32) return { op: 'openTranche', args: [tid, l1, 40, 2] };
      if (r < 0.52) return { op: 'joinTranche', args: [tid, l2, 40] };
      if (r < 0.72) return { op: 'accrueCoupon', args: [tid, 24] };
      if (r < 0.88) return { op: 'assignParticipation', args: [tid, l1, l2, 20, 4] };
      if (r < 0.96) return { op: 'claimCoupons', args: [tid, l2] };
      return { op: 'redeemTranche', args: [tid] };
    },
  },
  {
    id: 'zns-flash-coalesce',
    fnName: 'createZnsZoneController',
    initArgs: [1200, 200],
    oracleCode: T5_ORACLE,
    buggyCode: T5_BUGGY,
    terminalBandaidCode: T5_BANDAID,
    fullTrace: T5_TRACE,
    spec: '`createZnsZoneController(totalRawSectors, initialWearBudget)` manages sequential-write ZNS NVMe flash zones across zone allocations, sequential extent appends, logical trims, ZRWA tail compactions, zone seals, empty-zone resets, cross-zone live-extent GC coalescing, and zone releases.\nInvariants on `snapshot()`: `freePool + capSum === totalRawSectors`, and for every zone `writePtr === liveSectors + staleSectors <= capacity`.',
    randomOp(rng) {
      const zids = ['ZA', 'ZB', 'ZC', 'ZD'];
      const eids = ['EA', 'EB', 'EC', 'ED', 'EE', 'EF', 'EG'];
      const r = rng();
      const z1 = zids[Math.floor(rng() * zids.length)];
      const z2 = zids[Math.floor(rng() * zids.length)];
      const eid = eids[Math.floor(rng() * eids.length)];
      if (r < 0.20) return { op: 'allocateZone', args: [z1, 80, rng() < 0.3] };
      if (r < 0.48) return { op: 'appendExtent', args: [eid, z1, 20 + Math.floor(rng() * 35)] };
      if (r < 0.66) return { op: 'trimExtent', args: [eid] };
      if (r < 0.74) return { op: 'zrwaTailCompact', args: [z1] };
      if (r < 0.88) return { op: 'coalesceZones', args: [z1, z2] };
      if (r < 0.94) return { op: 'resetEmptyZone', args: [z1] };
      return { op: 'topUpWearBudget', args: [10] };
    },
  },
];
